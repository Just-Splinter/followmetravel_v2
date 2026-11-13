import { Inject, Injectable, Logger, Optional } from "@nestjs/common";
import { createHash, createHmac, hkdfSync, timingSafeEqual } from "node:crypto";
import { AgencyService } from "../agency/agency";
import { AuditService } from "../audit/audit.service";
import { rolesOf } from "../auth/users";
import { ROLES, type Caller } from "../collections/policies";
import { ApiError, badRequest, forbidden, notFound } from "../common/errors";
import { uniqueId } from "../common/ids";
import { CONFIG, type Config } from "../config";
import { DbService } from "../db/db.service";
import { decryptSecret, deriveEncryptionKey, encryptSecret } from "../secrets/secrets.crypto";
import {
  STAFF_EVENTS,
  buildDigest,
  buildStaffNotification,
  effectivePref,
  eventDef,
  isStaffEvent,
  mapLimit,
  normalizeSubject,
  parsePrefs,
  parseSubscription,
  reservationChangeEvents,
  selectRecipients,
  shortUserAgent,
  type Audience,
  type Member,
  type NotificationContent,
  type Pref,
  type StaffEvent,
  type StaffEventPayload,
} from "./push.core";
import { generateVapidKeys, vapidKeysMatch, type VapidKeys } from "./push.crypto";
import { PushSender, type PushTarget, type SendOptions, type SendOutcome } from "./push.sender";

/** Envois simultanés au plus (tous services push confondus). */
export const SEND_CONCURRENCY = 8;
/** Appareils par membre au plus : au-delà, les plus anciens sont retirés. */
export const MAX_DEVICES_PER_USER = 10;
/** Échecs consécutifs (hors 404 / 410) au-delà desquels l'abonnement est retiré. */
export const MAX_CONSECUTIVE_FAILURES = 10;
const CACHE_TTL_MS = 30_000;
const ICON = "/logo-256.png";
const BADGE = "/pwa/badge-96.png";

interface VapidRow {
  publicKey: string;
  privateKeyEnc: string;
  createdAt: string;
  createdBy: string | null;
}

interface Vapid {
  keys: VapidKeys;
  createdAt: string;
  createdBy: string | null;
}

interface SubRow {
  id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
  user_id: string | null;
  audience: Audience;
  user_agent: string | null;
  created_at: Date;
  last_success_at: Date | null;
  last_failure_at: Date | null;
  failure_count: number;
}

/** Appareil tel que le voit son propriétaire : jamais l'endpoint ni les clés. */
export interface DeviceView {
  id: string;
  label: string;
  /** SHA-256 de l'endpoint (16 caractères) : le navigateur reconnaît « cet appareil ». */
  endpointHash: string;
  createdAt: string;
  lastSuccessAt: string | null;
  lastFailureAt: string | null;
  failing: boolean;
}

export const endpointHash = (endpoint: string) => createHash("sha256").update(endpoint).digest("hex").slice(0, 16);

const toDevice = (r: SubRow): DeviceView => ({
  id: r.id,
  label: r.user_agent || "Navigateur",
  endpointHash: endpointHash(r.endpoint),
  createdAt: r.created_at.toISOString(),
  lastSuccessAt: r.last_success_at?.toISOString() ?? null,
  lastFailureAt: r.last_failure_at?.toISOString() ?? null,
  failing: r.failure_count > 0,
});

/** Une livraison : un contenu, un message de l'historique, des membres. */
interface Delivery {
  messageId: string;
  content: NotificationContent;
  userIds: string[];
  opts: SendOptions;
}

/**
 * Notifications Web Push (VAPID, sans service tiers).
 *
 * Point d'entrée des autres modules : `notifyStaff(event, payload)` (et
 * `notifyStaffMany` pour une série). Il ne lève jamais, ne bloque pas
 * l'appelant (à appeler sans `await` : `void this.push?.notifyStaff(…)`),
 * applique les préférences de chaque membre et n'envoie que des textes sans
 * donnée sensible (voir push.core.ts).
 *
 * Module Réseaux (à brancher par son agent) :
 *   void this.push?.notifyStaff("social_post_pending", { postId, postTitle, actorId: caller.id });
 *   void this.push?.notifyStaff("social_publish_failed", { postId, postTitle, network, dedupeKey: `social-failed:${targetId}` });
 * puis passer leur `status` à "live" dans STAFF_EVENTS (push.core.ts).
 */
@Injectable()
export class PushService {
  private readonly logger = new Logger(PushService.name);
  private readonly key: Buffer;
  private readonly clickKey: Buffer;
  private cache: { vapid: Vapid; until: number } | null = null;
  private creating: Promise<Vapid> | null = null;
  now = () => Date.now();

  constructor(
    @Inject(CONFIG) private readonly config: Config,
    private readonly db: DbService,
    private readonly sender: PushSender,
    @Optional() private readonly agency?: AgencyService,
    @Optional() private readonly audit?: AuditService,
  ) {
    this.key = deriveEncryptionKey(config.secrets?.encryptionKey ?? "", config.cookie.secret);
    this.clickKey = Buffer.from(hkdfSync("sha256", this.key, "followmetravel/push", "push click token v1", 32));
  }

  /* ── Clés VAPID ───────────────────────────────────────────────────── */

  /** Clés VAPID, créées à la première utilisation (une seule fois, même avec plusieurs pods). */
  async vapid(): Promise<Vapid> {
    if (this.cache && this.cache.until > this.now()) return this.cache.vapid;
    const stored = await this.readVapid();
    if (stored) return this.remember(stored);
    if (!this.creating) {
      this.creating = this.createVapid(null).finally(() => (this.creating = null));
    }
    return this.creating;
  }

  async publicKey(): Promise<string> {
    return (await this.vapid()).keys.publicKey;
  }

  private remember(vapid: Vapid): Vapid {
    this.cache = { vapid, until: this.now() + CACHE_TTL_MS };
    return vapid;
  }

  private aad = (publicKey: string) => `push_vapid:${publicKey}`;

  private async readVapid(): Promise<Vapid | null> {
    const { rows } = await this.db.query<{ value: VapidRow }>("SELECT value FROM push_settings WHERE name = 'vapid'");
    const v = rows[0]?.value;
    if (!v?.publicKey || !v.privateKeyEnc) return null;
    try {
      const keys = { publicKey: v.publicKey, privateKey: decryptSecret(this.key, this.aad(v.publicKey), v.privateKeyEnc) };
      if (!vapidKeysMatch(keys)) throw new Error("clé privée et clé publique ne correspondent pas");
      return { keys, createdAt: v.createdAt, createdBy: v.createdBy ?? null };
    } catch (e) {
      // Clé de chiffrement du serveur changée : les abonnements existants ne
      // peuvent plus être signés — nouvelles clés, abonnements à refaire.
      this.logger.warn(`clés VAPID illisibles (${(e as Error).message}) : nouvelles clés générées, abonnements à refaire`);
      return this.replaceVapid("system");
    }
  }

  private serialize(keys: VapidKeys, by: string | null): VapidRow {
    return { publicKey: keys.publicKey, privateKeyEnc: encryptSecret(this.key, this.aad(keys.publicKey), keys.privateKey), createdAt: new Date(this.now()).toISOString(), createdBy: by };
  }

  private async createVapid(by: string | null): Promise<Vapid> {
    const keys = generateVapidKeys();
    await this.db.query(
      `INSERT INTO push_settings (name, value, updated_at, updated_by) VALUES ('vapid', $1::jsonb, now(), $2) ON CONFLICT (name) DO NOTHING`,
      [JSON.stringify(this.serialize(keys, by)), by],
    );
    // Un autre pod a pu créer les siennes au même moment : on relit.
    const stored = await this.readVapid();
    if (!stored) throw new ApiError(500, "push_keys_unavailable", "Clés de notification indisponibles.");
    this.logger.log("clés VAPID créées");
    return this.remember(stored);
  }

  /** Nouvelles clés : tous les abonnements (signés avec les anciennes) sont supprimés. */
  private async replaceVapid(by: string): Promise<Vapid> {
    const keys = generateVapidKeys();
    const row = this.serialize(keys, by);
    await this.db.query(
      `INSERT INTO push_settings (name, value, updated_at, updated_by) VALUES ('vapid', $1::jsonb, now(), $2)
       ON CONFLICT (name) DO UPDATE SET value = EXCLUDED.value, updated_at = EXCLUDED.updated_at, updated_by = EXCLUDED.updated_by`,
      [JSON.stringify(row), by],
    );
    await this.db.query("DELETE FROM push_subscriptions");
    return this.remember({ keys, createdAt: row.createdAt, createdBy: by });
  }

  /** Admin : « Régénérer les clés ». Renvoie le nombre d'abonnements supprimés. */
  async regenerateKeys(caller: Caller): Promise<{ publicKey: string; removed: number }> {
    const { rows } = await this.db.query<{ n: string }>("SELECT count(*) AS n FROM push_subscriptions");
    const removed = Number(rows[0]?.n ?? 0);
    const vapid = await this.replaceVapid(caller.name || caller.id);
    await this.audit?.record({
      caller,
      collection: "push",
      documentId: "vapid",
      action: "update",
      message: `Clés de notification régénérées — ${removed} abonnement${removed > 1 ? "s" : ""} à refaire`,
    });
    return { publicKey: vapid.keys.publicKey, removed };
  }

  /* ── Réglages ─────────────────────────────────────────────────────── */

  private async storedSubject(): Promise<string | null> {
    const { rows } = await this.db.query<{ value: { subject?: string } }>("SELECT value FROM push_settings WHERE name = 'config'");
    return normalizeSubject(rows[0]?.value?.subject) ?? null;
  }

  /** Contact par défaut : email de la fiche agence, sinon l'expéditeur des emails, sinon le site. */
  async defaultSubject(): Promise<string> {
    const agency = await this.agency?.get().catch(() => null);
    const fromMail = /<([^>]+)>/.exec(this.config.smtp?.from ?? "")?.[1] ?? this.config.smtp?.from;
    return normalizeSubject(agency?.email) ?? normalizeSubject(fromMail) ?? normalizeSubject(this.config.seo?.siteUrl) ?? "mailto:contact@followmetravel.ma";
  }

  async subject(): Promise<string> {
    return (await this.storedSubject()) ?? (await this.defaultSubject());
  }

  async adminSettings() {
    const [vapid, stored, fallback, counts, recent] = await Promise.all([
      this.vapid(),
      this.storedSubject(),
      this.defaultSubject(),
      this.db.query<{ audience: string; n: string; failing: string }>(
        "SELECT audience, count(*) AS n, count(*) FILTER (WHERE failure_count > 0) AS failing FROM push_subscriptions GROUP BY audience",
      ),
      this.db.query<{ n: string; sent: string; clicked: string }>(
        "SELECT count(*) AS n, coalesce(sum(sent_count), 0) AS sent, coalesce(sum(clicked_count), 0) AS clicked FROM push_messages WHERE created_at > now() - interval '30 days'",
      ),
    ]);
    const by = (a: string) => counts.rows.find((r) => r.audience === a);
    return {
      publicKey: vapid.keys.publicKey,
      keysCreatedAt: vapid.createdAt,
      keysCreatedBy: vapid.createdBy,
      subject: stored ?? fallback,
      subjectIsDefault: !stored,
      defaultSubject: fallback,
      subscriptions: {
        staff: Number(by("staff")?.n ?? 0),
        public: Number(by("public")?.n ?? 0),
        failing: counts.rows.reduce((s, r) => s + Number(r.failing), 0),
      },
      last30Days: { messages: Number(recent.rows[0]?.n ?? 0), delivered: Number(recent.rows[0]?.sent ?? 0), clicked: Number(recent.rows[0]?.clicked ?? 0) },
    };
  }

  /** `subject` vide : retour à la valeur par défaut. */
  async setSubject(raw: unknown, caller: Caller) {
    const empty = raw === null || raw === undefined || String(raw).trim() === "";
    const subject = empty ? null : normalizeSubject(raw);
    if (!empty && !subject) throw badRequest("Contact invalide : une adresse email ou une URL https:// est attendue.");
    if (subject) {
      await this.db.query(
        `INSERT INTO push_settings (name, value, updated_at, updated_by) VALUES ('config', $1::jsonb, now(), $2)
         ON CONFLICT (name) DO UPDATE SET value = push_settings.value || EXCLUDED.value, updated_at = now(), updated_by = EXCLUDED.updated_by`,
        [JSON.stringify({ subject }), caller.name || caller.id],
      );
    } else {
      await this.db.query("UPDATE push_settings SET value = value - 'subject', updated_at = now(), updated_by = $1 WHERE name = 'config'", [caller.name || caller.id]);
    }
    await this.audit?.record({ caller, collection: "push", documentId: "config", action: "update", message: `Contact des notifications : ${subject ?? "valeur par défaut"}` });
    return this.adminSettings();
  }

  /* ── Abonnements ──────────────────────────────────────────────────── */

  /**
   * Enregistre (ou met à jour) l'abonnement de ce navigateur. Un endpoint
   * déjà connu est repris par le compte qui s'abonne (dédoublonnage).
   *  - staff : réservé aux comptes de l'équipe connectés ;
   *  - public (phase 2) : consentement explicite exigé (loi 09-08).
   */
  async subscribe(caller: Caller | null, body: Record<string, unknown>, userAgent: unknown): Promise<DeviceView> {
    const audience: Audience = body?.audience === "public" ? "public" : "staff";
    if (audience === "staff" && !caller?.isStaff) throw forbidden("Notifications de l'équipe : connectez-vous avec un compte de l'équipe.");
    if (audience === "public" && body?.consent !== true) throw badRequest("Consentement requis pour recevoir des notifications.");
    const sub = parseSubscription(body?.subscription);
    if ("error" in sub) throw badRequest(sub.error);
    const lang = ["fr", "en", "ar"].includes(String(body?.lang)) ? String(body.lang) : "fr";
    const interests = audience === "public" && body?.interests && typeof body.interests === "object" && !Array.isArray(body.interests) ? body.interests : {};
    const vapid = await this.vapid();
    const { rows } = await this.db.query<SubRow>(
      `INSERT INTO push_subscriptions (id, endpoint, p256dh, auth, user_id, audience, lang, interests, user_agent, consent_at, vapid_key)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9, CASE WHEN $10 THEN now() END, $11)
       ON CONFLICT (endpoint) DO UPDATE SET p256dh = EXCLUDED.p256dh, auth = EXCLUDED.auth, user_id = EXCLUDED.user_id,
         audience = EXCLUDED.audience, lang = EXCLUDED.lang, interests = EXCLUDED.interests, user_agent = EXCLUDED.user_agent,
         consent_at = coalesce(EXCLUDED.consent_at, push_subscriptions.consent_at), vapid_key = EXCLUDED.vapid_key,
         failure_count = 0, last_error = NULL, updated_at = now()
       RETURNING id, endpoint, p256dh, auth, user_id, audience, user_agent, created_at, last_success_at, last_failure_at, failure_count`,
      [uniqueId(), sub.endpoint, sub.p256dh, sub.auth, caller?.id ?? null, audience, lang, JSON.stringify(interests), shortUserAgent(userAgent), audience === "public", vapid.keys.publicKey],
    );
    if (caller) await this.trimDevices(caller.id);
    return toDevice(rows[0]);
  }

  /** Garde les MAX_DEVICES_PER_USER appareils les plus récents d'un compte. */
  private async trimDevices(userId: string) {
    await this.db.query(
      `DELETE FROM push_subscriptions WHERE user_id = $1 AND id NOT IN (
         SELECT id FROM push_subscriptions WHERE user_id = $1 ORDER BY updated_at DESC LIMIT $2)`,
      [userId, MAX_DEVICES_PER_USER],
    );
  }

  /**
   * Renouvellement par le service worker (pushsubscriptionchange), sans
   * cookie : l'ancien abonnement prouve la possession par son secret `auth`.
   */
  async renew(body: Record<string, unknown>): Promise<{ renewed: boolean }> {
    const oldEndpoint = String(body?.oldEndpoint ?? "");
    const oldAuth = String(body?.oldAuth ?? "").replace(/=+$/, "");
    const sub = parseSubscription(body?.subscription);
    if ("error" in sub) throw badRequest(sub.error);
    const { rows } = await this.db.query<{ id: string; auth: string }>("SELECT id, auth FROM push_subscriptions WHERE endpoint = $1", [oldEndpoint]);
    const row = rows[0];
    const same = row && row.auth.length === oldAuth.length && timingSafeEqual(Buffer.from(row.auth), Buffer.from(oldAuth));
    if (!same) return { renewed: false };
    await this.db.query("DELETE FROM push_subscriptions WHERE endpoint = $1 AND id <> $2", [sub.endpoint, row.id]);
    await this.db.query(
      "UPDATE push_subscriptions SET endpoint = $2, p256dh = $3, auth = $4, failure_count = 0, last_error = NULL, updated_at = now() WHERE id = $1",
      [row.id, sub.endpoint, sub.p256dh, sub.auth],
    );
    return { renewed: true };
  }

  async devices(userId: string): Promise<DeviceView[]> {
    const { rows } = await this.db.query<SubRow>(
      `SELECT id, endpoint, p256dh, auth, user_id, audience, user_agent, created_at, last_success_at, last_failure_at, failure_count
       FROM push_subscriptions WHERE user_id = $1 AND audience = 'staff' ORDER BY created_at DESC`,
      [userId],
    );
    return rows.map(toDevice);
  }

  /** Désabonnement par endpoint (le navigateur qui le connaît) : toujours la même réponse. */
  async unsubscribeEndpoint(endpoint: unknown): Promise<{ removed: boolean }> {
    if (typeof endpoint !== "string" || !endpoint || endpoint.length > 1024) throw badRequest("Endpoint manquant.");
    const res = await this.db.query("DELETE FROM push_subscriptions WHERE endpoint = $1", [endpoint]);
    return { removed: (res.rowCount ?? 0) > 0 };
  }

  /** Retire un de ses appareils (liste « Mes notifications »). */
  async removeDevice(userId: string, id: string): Promise<{ removed: boolean }> {
    const res = await this.db.query("DELETE FROM push_subscriptions WHERE id = $1 AND user_id = $2", [id, userId]);
    if (!res.rowCount) throw notFound("push_device_not_found", "Appareil introuvable.");
    return { removed: true };
  }

  /* ── Préférences ──────────────────────────────────────────────────── */

  private member(caller: Caller): Member {
    return { id: caller.id, roles: caller.roles };
  }

  async prefs(caller: Caller) {
    const { rows } = await this.db.query<{ event: string; enabled: boolean; scope: string }>(
      "SELECT event, enabled, scope FROM push_prefs WHERE user_id = $1",
      [caller.id],
    );
    const saved = new Map(rows.map((r) => [r.event, { enabled: r.enabled, scope: r.scope as Pref["scope"] }]));
    return {
      events: STAFF_EVENTS.map((def) => {
        const pref = effectivePref(def, this.member(caller), saved.get(def.key));
        return {
          event: def.key,
          label: def.label,
          description: def.description,
          group: def.group,
          status: def.status,
          scoped: def.scoped,
          enabled: pref.enabled,
          scope: pref.scope,
          isDefault: !saved.has(def.key),
        };
      }),
    };
  }

  async savePrefs(caller: Caller, body: unknown) {
    const prefs = parsePrefs(body);
    if (!prefs.length) throw badRequest("Aucune préférence valide.");
    await this.db.query(
      `INSERT INTO push_prefs (user_id, event, enabled, scope, updated_at)
       SELECT $1, p.event, p.enabled, p.scope, now() FROM jsonb_to_recordset($2::jsonb) AS p(event text, enabled boolean, scope text)
       ON CONFLICT (user_id, event) DO UPDATE SET enabled = EXCLUDED.enabled, scope = EXCLUDED.scope, updated_at = now()`,
      [caller.id, JSON.stringify(prefs)],
    );
    return this.prefs(caller);
  }

  /* ── Notifications de l'équipe ────────────────────────────────────── */

  /**
   * Notifie les membres concernés par un événement. Jamais bloquant, ne lève
   * jamais : à appeler sans attendre (`void this.push?.notifyStaff(…)`).
   */
  async notifyStaff(event: StaffEvent, payload: StaffEventPayload = {}): Promise<void> {
    return this.notifyStaffMany(event, [payload]);
  }

  /**
   * Série d'événements du même type (ex. échéances en retard de la tâche du
   * matin) : un membre concerné par plusieurs reçoit une seule notification
   * récapitulative.
   */
  async notifyStaffMany(event: StaffEvent, payloads: StaffEventPayload[]): Promise<void> {
    try {
      if (!isStaffEvent(event) || !payloads.length) return;
      const def = eventDef(event);
      const members = await this.subscribedMembers();
      const prefs = await this.prefsFor(event);
      const perMember = new Map<string, { payload: StaffEventPayload; messageId: string }[]>();
      const messages: { id: string; userIds: string[]; content: NotificationContent }[] = [];

      for (const payload of payloads) {
        const userIds = members.length ? selectRecipients(event, payload, members, prefs) : [];
        const content = buildStaffNotification(event, payload);
        const id = await this.insertMessage("event", event, content, { userIds }, payload.dedupeKey ?? null, payload.actorId ?? null);
        if (!id) continue; // déjà notifié (même clé)
        messages.push({ id, userIds, content });
        for (const u of userIds) perMember.set(u, [...(perMember.get(u) ?? []), { payload, messageId: id }]);
      }
      if (!perMember.size) {
        await this.finishMessages(messages.map((m) => m.id));
        return;
      }

      const opts: SendOptions = { ttl: def.ttl, urgency: def.urgency, topic: event };
      const deliveries: Delivery[] = [];
      const single = new Map<string, string[]>();
      for (const [userId, items] of perMember) {
        if (items.length === 1) {
          single.set(items[0].messageId, [...(single.get(items[0].messageId) ?? []), userId]);
          continue;
        }
        const content = buildDigest(event, items.map((i) => i.payload));
        const id = await this.insertMessage("event", event, content, { userIds: [userId], digestOf: items.map((i) => i.messageId) }, null, null);
        if (id) deliveries.push({ messageId: id, content, userIds: [userId], opts: { ...opts, topic: `${event}-digest` } });
      }
      for (const m of messages) {
        const userIds = single.get(m.id);
        if (userIds?.length) deliveries.push({ messageId: m.id, content: m.content, userIds, opts });
      }
      await this.deliver(deliveries);
      // Messages repris dans un récapitulatif (ou sans destinataire) : clos ici.
      await this.finishMessages(messages.map((m) => m.id).filter((id) => !deliveries.some((d) => d.messageId === id)));
    } catch (e) {
      this.logger.warn(`notification ${event} non envoyée : ${(e as Error).message}`);
    }
  }

  /**
   * Événements déduits d'une mise à jour de réservation par l'API générique
   * (annulation par le client, paiement enregistré). Jamais bloquant.
   */
  notifyReservationChange(id: string, before: Record<string, unknown>, patch: Record<string, unknown>, caller: Caller | null): void {
    try {
      for (const { event, payload } of reservationChangeEvents(id, before, patch, caller)) void this.notifyStaff(event, payload);
    } catch (e) {
      this.logger.warn(`notification de réservation ignorée : ${(e as Error).message}`);
    }
  }

  /** « Envoyer un test » : à tous les appareils du membre. */
  async sendTest(caller: Caller) {
    const content: NotificationContent = {
      title: "Notification de test",
      body: "Les notifications de Follow Me Travel arrivent bien sur cet appareil.",
      url: "/dashboard/notifications",
      tag: `test:${caller.id}`,
    };
    const devices = await this.devices(caller.id);
    if (!devices.length) throw badRequest("Aucun appareil abonné : activez d'abord les notifications sur cet appareil.");
    const id = await this.insertMessage("test", null, content, { userIds: [caller.id] }, null, caller.id);
    const outcomes = await this.deliver([{ messageId: id!, content, userIds: [caller.id], opts: { ttl: 600, urgency: "high", topic: "test" } }]);
    return {
      devices: devices.length,
      sent: outcomes.filter((o) => o.result === "ok").length,
      failed: outcomes.filter((o) => o.result === "fail").length,
      removed: outcomes.filter((o) => o.result === "gone").length,
    };
  }

  /** Membres actifs de l'équipe qui ont au moins un appareil abonné. */
  private async subscribedMembers(): Promise<Member[]> {
    const { rows } = await this.db.query<{ id: string; labels: string[] }>(
      `SELECT DISTINCT u.id, u.labels FROM users u
       JOIN push_subscriptions s ON s.user_id = u.id AND s.audience = 'staff'
       WHERE u.status = true AND u.labels && $1::text[]`,
      [ROLES],
    );
    return rows.map((r) => ({ id: r.id, roles: rolesOf(r.labels ?? []) }));
  }

  private async prefsFor(event: StaffEvent): Promise<Map<string, Partial<Pref>>> {
    const { rows } = await this.db.query<{ user_id: string; enabled: boolean; scope: string }>(
      "SELECT user_id, enabled, scope FROM push_prefs WHERE event = $1",
      [event],
    );
    return new Map(rows.map((r) => [r.user_id, { enabled: r.enabled, scope: r.scope === "mine" ? "mine" : "all" }]));
  }

  /** Message de l'historique ; null si la clé de dédoublonnage existe déjà. */
  private async insertMessage(
    kind: "event" | "test",
    event: StaffEvent | null,
    content: NotificationContent,
    segment: Record<string, unknown>,
    dedupeKey: string | null,
    createdBy: string | null,
  ): Promise<string | null> {
    const id = uniqueId();
    const { rows } = await this.db.query<{ id: string }>(
      `INSERT INTO push_messages (id, kind, event, title, body, url, audience, segment, status, dedupe_key, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, 'staff', $7::jsonb, 'sending', $8, $9)
       ON CONFLICT (dedupe_key) DO NOTHING RETURNING id`,
      [id, kind, event, content.title, content.body, content.url, JSON.stringify(segment), dedupeKey, createdBy],
    );
    return rows[0]?.id ?? null;
  }

  /** Messages sans livraison propre (aucun destinataire, ou repris dans un récapitulatif) : clos. */
  private async finishMessages(ids: string[]) {
    if (!ids.length) return;
    await this.db.query("UPDATE push_messages SET status = 'sent', sent_at = now(), updated_at = now() WHERE id = ANY($1::text[])", [ids]);
  }

  /* ── Livraison ────────────────────────────────────────────────────── */

  /** Jeton du ping de clic : seul le serveur sait le calculer. */
  clickToken(messageId: string, subscriptionId: string): string {
    return createHmac("sha256", this.clickKey).update(`${messageId}.${subscriptionId}`).digest("base64url").slice(0, 22);
  }

  /** Contenu JSON lu par public/sw.js (événement push). */
  payloadFor(messageId: string, subscriptionId: string, content: NotificationContent): string {
    return JSON.stringify({
      v: 1,
      title: content.title,
      body: content.body,
      url: content.url,
      tag: content.tag,
      icon: ICON,
      badge: BADGE,
      lang: "fr",
      ts: this.now(),
      ping: { u: `${this.config.apiPublicUrl}/v1/push/clicks`, m: messageId, s: subscriptionId, t: this.clickToken(messageId, subscriptionId) },
    });
  }

  /**
   * Envoie chaque livraison à tous les appareils de ses membres (concurrence
   * limitée), puis met à jour les abonnements (succès, échecs, suppression
   * des expirés) et les compteurs des messages.
   */
  async deliver(deliveries: Delivery[]): Promise<SendOutcome[]> {
    const userIds = [...new Set(deliveries.flatMap((d) => d.userIds))];
    if (!userIds.length) return [];
    const { rows: subs } = await this.db.query<SubRow & PushTarget>(
      "SELECT id, endpoint, p256dh, auth, user_id FROM push_subscriptions WHERE audience = 'staff' AND user_id = ANY($1::text[])",
      [userIds],
    );
    const jobs = deliveries.flatMap((d) => subs.filter((s) => d.userIds.includes(s.user_id ?? "")).map((s) => ({ d, s })));
    const vapid = await this.vapid();
    const subject = await this.subject();
    const outcomes = await mapLimit(jobs, SEND_CONCURRENCY, ({ d, s }) =>
      this.sender.send(s, this.payloadFor(d.messageId, s.id, d.content), d.opts, vapid.keys, subject),
    );
    await this.recordOutcomes(outcomes);
    for (const d of deliveries) {
      const mine = outcomes.filter((_, i) => jobs[i].d === d);
      const sent = mine.filter((o) => o.result === "ok").length;
      await this.db.query(
        `UPDATE push_messages SET recipients = recipients + $2, sent_count = sent_count + $3, failed_count = failed_count + $4,
           status = CASE WHEN $3 > 0 OR $2 = 0 THEN 'sent' ELSE 'failed' END, sent_at = now(), updated_at = now() WHERE id = $1`,
        [d.messageId, mine.length, sent, mine.length - sent],
      );
    }
    return outcomes;
  }

  private async recordOutcomes(outcomes: SendOutcome[]) {
    const ok = outcomes.filter((o) => o.result === "ok").map((o) => o.id);
    const gone = outcomes.filter((o) => o.result === "gone").map((o) => o.id);
    const failed = outcomes.flatMap((o) => (o.result === "fail" ? [o] : []));
    if (ok.length) {
      await this.db.query(
        "UPDATE push_subscriptions SET last_success_at = now(), failure_count = 0, last_error = NULL WHERE id = ANY($1::text[])",
        [ok],
      );
    }
    if (gone.length) {
      await this.db.query("DELETE FROM push_subscriptions WHERE id = ANY($1::text[])", [gone]);
      this.logger.log(`push : ${gone.length} abonnement(s) expiré(s) supprimé(s)`);
    }
    for (const f of failed) {
      await this.db.query(
        "UPDATE push_subscriptions SET last_failure_at = now(), failure_count = failure_count + 1, last_error = $2 WHERE id = $1",
        [f.id, f.error.slice(0, 300)],
      );
    }
    if (failed.length) {
      await this.db.query("DELETE FROM push_subscriptions WHERE failure_count >= $1", [MAX_CONSECUTIVE_FAILURES]);
    }
  }

  /* ── Clics ────────────────────────────────────────────────────────── */

  /** Ping du service worker au clic : compté une fois par message et par appareil. */
  async recordClick(body: Record<string, unknown>): Promise<{ ok: true }> {
    const m = String(body?.m ?? "");
    const s = String(body?.s ?? "");
    const t = String(body?.t ?? "");
    const action = String(body?.a ?? "").slice(0, 40) || null;
    if (!/^[a-zA-Z0-9]{1,36}$/.test(m) || !/^[a-zA-Z0-9]{1,36}$/.test(s)) return { ok: true };
    const expected = this.clickToken(m, s);
    if (t.length !== expected.length || !timingSafeEqual(Buffer.from(t), Buffer.from(expected))) return { ok: true };
    const { rows } = await this.db.query<{ id: string }>(
      `INSERT INTO push_clicks (message_id, subscription_id, action) SELECT $1, $2, $3 WHERE EXISTS (SELECT 1 FROM push_messages WHERE id = $1)
       ON CONFLICT (message_id, subscription_id) DO NOTHING RETURNING id`,
      [m, s, action],
    );
    if (rows.length) await this.db.query("UPDATE push_messages SET clicked_count = clicked_count + 1 WHERE id = $1", [m]);
    return { ok: true };
  }
}

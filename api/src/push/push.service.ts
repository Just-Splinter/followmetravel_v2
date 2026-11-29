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
import {
  CLIENT_EVENTS,
  UNSUB_LABEL,
  buildClientNotification,
  clientChangeEvents,
  consentText,
  hasInterests,
  isClientEvent,
  langOf,
  mergeInterests,
  parseInterests,
  type ClientEvent,
  type ClientEventPayload,
  type Lang,
} from "./push.public";
import { PushSender, type PushTarget, type SendOptions, type SendOutcome } from "./push.sender";
import { ExpoPushService } from "./expo.service";
import { staffDigest, staffNotification } from "./push.i18n";

/** Envois simultanés au plus (tous services push confondus). */
export const SEND_CONCURRENCY = 8;
/** Appareils par membre au plus : au-delà, les plus anciens sont retirés. */
export const MAX_DEVICES_PER_USER = 10;
/** Échecs consécutifs (hors 404 / 410) au-delà desquels l'abonnement est retiré. */
export const MAX_CONSECUTIVE_FAILURES = 10;
const CACHE_TTL_MS = 30_000;
/** Symbole Asfari carré sur fond noir (logo-256.png est désormais le logo large). */
const ICON = "/pwa/icon-192.png";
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
  lang?: string;
  marketing?: boolean;
  interests?: unknown;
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

/** Un envoi : un message de l'historique, un appareil, son contenu. */
export interface DeliveryJob {
  messageId: string;
  target: PushTarget;
  content: NotificationContent;
  opts: SendOptions;
  lang?: Lang;
  image?: string | null;
  /** Notification d'offres : bouton « Se désabonner » (désinscription en un clic). */
  marketing?: boolean;
}

/** Une livraison : un contenu, un message de l'historique, des membres. */
interface Delivery {
  messageId: string;
  content: NotificationContent;
  userIds: string[];
  opts: SendOptions;
  /** Événement (historique et lien profond de l'app mobile). */
  event?: string;
  /** Même notification en arabe (appareils de l'app réglés en arabe). */
  contentAr?: NotificationContent;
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
 * Module Réseaux (branché) : SocialService.submit → "social_post_pending" ;
 * SocialPublisher (échec définitif d'une publication) → "social_publish_failed" ;
 * SocialAgentService (brouillons de la semaine, lancement automatique) → "social_drafts_ready".
 *
 * Clients (phase 2) : `notifyClient(userId, event, payload)` — notifications
 * de service de leurs dossiers (confirmation, documents, échéance, message).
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
    @Optional() private readonly expo?: ExpoPushService,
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
    return normalizeSubject(agency?.email) ?? normalizeSubject(fromMail) ?? normalizeSubject(this.config.seo?.siteUrl) ?? "mailto:contact@asfari.ma";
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
   *  - public : consentement explicite exigé (loi 09-08, texte conservé).
   *    Offres (marketing) : centres d'intérêt ajoutés à ceux déjà choisis sur
   *    ce navigateur. Client connecté : notifications de service de ses
   *    dossiers (user_id). Un navigateur de l'équipe reste « staff ».
   */
  async subscribe(caller: Caller | null, body: Record<string, unknown>, userAgent: unknown): Promise<DeviceView> {
    const audience: Audience = body?.audience === "public" ? "public" : "staff";
    if (audience === "staff" && !caller?.isStaff) throw forbidden("Notifications de l'équipe : connectez-vous avec un compte de l'équipe.");
    if (audience === "public" && body?.consent !== true) throw badRequest("Consentement requis pour recevoir des notifications.");
    const sub = parseSubscription(body?.subscription);
    if ("error" in sub) throw badRequest(sub.error);
    const lang = langOf(body?.lang);
    const wanted = audience === "public" ? parseInterests(body?.interests) : parseInterests(null);
    const wantsMarketing = audience === "public" && (body?.marketing === true || hasInterests(wanted));
    if (audience === "public" && !wantsMarketing && !caller) throw badRequest("Choisissez ce qui vous intéresse.");

    const { rows: found } = await this.db.query<SubRow>(
      "SELECT id, user_id, audience, marketing, interests FROM push_subscriptions WHERE endpoint = $1",
      [sub.endpoint],
    );
    const existing = found[0];
    const userId = caller?.id ?? (audience === "public" ? existing?.user_id ?? null : null);
    const keepStaff = existing?.audience === "staff" && audience === "public" && !!caller && existing.user_id === caller.id;
    const finalAudience: Audience = keepStaff ? "staff" : audience;
    const interests = mergeInterests(existing?.interests, wanted);
    const marketing = !!existing?.marketing || wantsMarketing;
    // Texte accepté : celui envoyé par l'encart ; le premier est gardé si un nouvel abonnement n'en envoie pas.
    const consent = audience === "public" ? consentText(body?.consentText) || (existing ? null : "consentement donné sur le site") : null;
    const vapid = await this.vapid();
    const { rows } = await this.db.query<SubRow>(
      `INSERT INTO push_subscriptions (id, endpoint, p256dh, auth, user_id, audience, lang, interests, user_agent, consent_at, vapid_key, marketing, consent_text)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9, CASE WHEN $10 THEN now() END, $11, $12, $13)
       ON CONFLICT (endpoint) DO UPDATE SET p256dh = EXCLUDED.p256dh, auth = EXCLUDED.auth, user_id = EXCLUDED.user_id,
         audience = EXCLUDED.audience, lang = EXCLUDED.lang, interests = EXCLUDED.interests, user_agent = EXCLUDED.user_agent,
         consent_at = coalesce(EXCLUDED.consent_at, push_subscriptions.consent_at), vapid_key = EXCLUDED.vapid_key,
         marketing = EXCLUDED.marketing, consent_text = coalesce(EXCLUDED.consent_text, push_subscriptions.consent_text),
         failure_count = 0, last_error = NULL, updated_at = now()
       RETURNING id, endpoint, p256dh, auth, user_id, audience, user_agent, created_at, last_success_at, last_failure_at, failure_count`,
      [uniqueId(), sub.endpoint, sub.p256dh, sub.auth, userId, finalAudience, lang, JSON.stringify(interests), shortUserAgent(userAgent), audience === "public", vapid.keys.publicKey, marketing, consent],
    );
    if (userId) await this.trimDevices(userId);
    return toDevice(rows[0]);
  }

  /** Ce navigateur (par son endpoint) : abonnement, offres, centres d'intérêt. */
  async lookup(endpoint: unknown) {
    if (typeof endpoint !== "string" || !endpoint || endpoint.length > 1024) throw badRequest("Endpoint manquant.");
    const { rows } = await this.db.query<SubRow>(
      "SELECT id, user_id, audience, marketing, interests, lang FROM push_subscriptions WHERE endpoint = $1",
      [endpoint],
    );
    const r = rows[0];
    if (!r) return { subscribed: false, marketing: false, interests: parseInterests(null), lang: "fr", linked: false, audience: null };
    return { subscribed: true, marketing: !!r.marketing, interests: parseInterests(r.interests), lang: langOf(r.lang), linked: !!r.user_id, audience: r.audience };
  }

  /**
   * Offres reçues par ce navigateur (gestion sur le site ou dans l'espace
   * client) : `{ endpoint, marketing, interests }`. Sans offres ni compte
   * client, l'abonnement est supprimé.
   */
  async updateMarketing(body: Record<string, unknown>) {
    const endpoint = body?.endpoint;
    if (typeof endpoint !== "string" || !endpoint || endpoint.length > 1024) throw badRequest("Endpoint manquant.");
    const interests = parseInterests(body?.interests);
    const marketing = body?.marketing === true;
    const { rows } = await this.db.query<SubRow>(
      `UPDATE push_subscriptions SET marketing = $2, interests = $3::jsonb, lang = coalesce($4, lang), updated_at = now()
       WHERE endpoint = $1 RETURNING id, user_id, audience`,
      [endpoint, marketing, JSON.stringify(marketing ? interests : parseInterests(null)), body?.lang ? langOf(body.lang) : null],
    );
    if (!rows[0]) throw notFound("push_subscription_not_found", "Abonnement introuvable.");
    if (!marketing && !rows[0].user_id && rows[0].audience === "public") {
      await this.db.query("DELETE FROM push_subscriptions WHERE id = $1", [rows[0].id]);
      return { subscribed: false, marketing: false };
    }
    return { subscribed: true, marketing };
  }

  /** Jeton du lien « Se désabonner » d'une notification d'offres. */
  unsubToken(subscriptionId: string): string {
    return createHmac("sha256", this.clickKey).update(`unsub.${subscriptionId}`).digest("base64url").slice(0, 22);
  }

  /** Désinscription en un clic (bouton de la notification) : plus aucune offre sur cet appareil. */
  async unsubscribeOneClick(body: Record<string, unknown>): Promise<{ unsubscribed: boolean }> {
    const s = String(body?.s ?? "");
    const t = String(body?.t ?? "");
    if (!/^[a-zA-Z0-9]{1,36}$/.test(s)) return { unsubscribed: false };
    const expected = this.unsubToken(s);
    if (t.length !== expected.length || !timingSafeEqual(Buffer.from(t), Buffer.from(expected))) return { unsubscribed: false };
    await this.db.query("UPDATE push_subscriptions SET marketing = false, interests = '{}'::jsonb, updated_at = now() WHERE id = $1", [s]);
    await this.db.query("DELETE FROM push_subscriptions WHERE id = $1 AND user_id IS NULL AND audience = 'public'", [s]);
    return { unsubscribed: true };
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

  /** Appareils du compte : ceux de l'équipe (staff), ou ceux d'un client (public). */
  async devices(userId: string, audience: Audience = "staff"): Promise<DeviceView[]> {
    const { rows } = await this.db.query<SubRow>(
      `SELECT id, endpoint, p256dh, auth, user_id, audience, user_agent, created_at, last_success_at, last_failure_at, failure_count
       FROM push_subscriptions WHERE user_id = $1 AND audience = '${audience === "staff" ? "staff" : "public"}' ORDER BY created_at DESC`,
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

  async prefs(caller: Caller, langRaw?: unknown) {
    const { rows } = await this.db.query<{ event: string; enabled: boolean; scope: string }>(
      "SELECT event, enabled, scope FROM push_prefs WHERE user_id = $1",
      [caller.id],
    );
    const saved = new Map(rows.map((r) => [r.event, { enabled: r.enabled, scope: r.scope as Pref["scope"] }]));
    // Client : notifications de service de ses dossiers, activées par défaut.
    if (!caller.isStaff) {
      const lang = langOf(langRaw);
      return {
        events: CLIENT_EVENTS.map((def) => ({
          event: def.key,
          label: def.label[lang],
          description: def.description[lang],
          group: "client",
          status: "live",
          scoped: false,
          enabled: saved.get(def.key)?.enabled ?? true,
          scope: "all",
          isDefault: !saved.has(def.key),
        })),
      };
    }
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

  async savePrefs(caller: Caller, body: unknown, langRaw?: unknown) {
    const prefs = caller.isStaff
      ? parsePrefs(body)
      : (Array.isArray((body as { prefs?: unknown })?.prefs) ? (body as { prefs: Record<string, unknown>[] }).prefs : [])
          .filter((r) => isClientEvent(r?.event) && typeof r.enabled === "boolean")
          .slice(0, 10)
          .map((r) => ({ event: r.event as string, enabled: r.enabled as boolean, scope: "all" }));
    if (!prefs.length) throw badRequest("Aucune préférence valide.");
    await this.db.query(
      `INSERT INTO push_prefs (user_id, event, enabled, scope, updated_at)
       SELECT $1, p.event, p.enabled, p.scope, now() FROM jsonb_to_recordset($2::jsonb) AS p(event text, enabled boolean, scope text)
       ON CONFLICT (user_id, event) DO UPDATE SET enabled = EXCLUDED.enabled, scope = EXCLUDED.scope, updated_at = now()`,
      [caller.id, JSON.stringify(prefs)],
    );
    return this.prefs(caller, langRaw);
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
      const messages: { id: string; userIds: string[]; content: NotificationContent; contentAr: NotificationContent }[] = [];

      for (const payload of payloads) {
        const userIds = members.length ? selectRecipients(event, payload, members, prefs) : [];
        const content = buildStaffNotification(event, payload);
        const id = await this.insertMessage("event", event, content, { userIds }, payload.dedupeKey ?? null, payload.actorId ?? null);
        if (!id) continue; // déjà notifié (même clé)
        messages.push({ id, userIds, content, contentAr: staffNotification(event, payload, "ar") });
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
        if (id) deliveries.push({ messageId: id, content, userIds: [userId], opts: { ...opts, topic: `${event}-digest` }, event, contentAr: staffDigest(event, items.map((i) => i.payload), "ar") });
      }
      for (const m of messages) {
        const userIds = single.get(m.id);
        if (userIds?.length) deliveries.push({ messageId: m.id, content: m.content, userIds, opts, event, contentAr: m.contentAr });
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
      for (const { userId, event, payload } of clientChangeEvents(id, before, patch, caller)) void this.notifyClient(userId, event, payload);
    } catch (e) {
      this.logger.warn(`notification de réservation ignorée : ${(e as Error).message}`);
    }
  }

  /* ── Notifications de service aux clients ─────────────────────────── */

  /**
   * Notification de service au client d'un dossier, sur ses appareils
   * (abonnés depuis son espace ou le site en étant connecté), dans la langue
   * de chaque appareil, sauf s'il l'a désactivée. Jamais bloquant, ne lève
   * jamais : `void this.push?.notifyClient(userId, event, payload)`.
   */
  async notifyClient(userId: string | null | undefined, event: ClientEvent, payload: ClientEventPayload = {}): Promise<void> {
    try {
      if (!userId || !isClientEvent(event)) return;
      const { rows: pref } = await this.db.query<{ enabled: boolean }>("SELECT enabled FROM push_prefs WHERE user_id = $1 AND event = $2", [userId, event]);
      if (pref[0] && !pref[0].enabled) return;
      const { rows: subs } = await this.db.query<SubRow & PushTarget>(
        "SELECT id, endpoint, p256dh, auth, user_id, lang FROM push_subscriptions WHERE user_id = $1 AND audience = 'public'",
        [userId],
      );
      if (!subs.length) return;
      const content = buildClientNotification(event, payload, "fr");
      const id = await this.insertMessage("service", null, content, { userIds: [userId], event }, payload.dedupeKey ?? null, null, "public");
      if (!id) return;
      const opts: SendOptions = { ttl: 2 * 86_400, urgency: "normal", topic: event };
      await this.deliverJobs(subs.map((s) => {
        const lang = langOf(s.lang);
        return { messageId: id, target: s, content: buildClientNotification(event, payload, lang), opts, lang };
      }));
    } catch (e) {
      this.logger.warn(`notification client ${event} non envoyée : ${(e as Error).message}`);
    }
  }

  /** « Envoyer un test » : à tous les appareils du membre. */
  async sendTest(caller: Caller) {
    const content: NotificationContent = {
      title: "Notification de test",
      body: "Les notifications d'Asfari Voyage arrivent bien sur cet appareil.",
      url: "/dashboard/notifications",
      tag: `test:${caller.id}`,
    };
    const devices = await this.devices(caller.id);
    if (!devices.length) throw badRequest("Aucun appareil abonné : activez d'abord les notifications sur cet appareil.");
    const id = await this.insertMessage("test", null, content, { userIds: [caller.id] }, null, caller.id);
    const outcomes = await this.deliver([{ messageId: id!, content, userIds: [caller.id], opts: { ttl: 600, urgency: "high", topic: "test" }, event: "test" }]);
    return {
      devices: devices.length,
      sent: outcomes.filter((o) => o.result === "ok").length,
      failed: outcomes.filter((o) => o.result === "fail").length,
      removed: outcomes.filter((o) => o.result === "gone").length,
    };
  }

  /**
   * Membres actifs de l'équipe joignables : un navigateur abonné, un jeton
   * Expo, ou l'app mobile connectée (historique des notifications de l'app).
   */
  private async subscribedMembers(): Promise<Member[]> {
    const { rows } = await this.db.query<{ id: string; labels: string[] }>(
      `SELECT DISTINCT u.id, u.labels FROM users u
       WHERE u.status = true AND u.labels && $1::text[] AND (
         EXISTS (SELECT 1 FROM push_subscriptions s WHERE s.user_id = u.id AND s.audience = 'staff')
         OR EXISTS (SELECT 1 FROM push_devices d WHERE d.user_id = u.id)
         OR EXISTS (SELECT 1 FROM sessions m WHERE m.user_id = u.id AND m.provider = 'mobile' AND m.revoked_at IS NULL AND m.expires_at > now()))`,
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
    kind: "event" | "test" | "service",
    event: StaffEvent | null,
    content: NotificationContent,
    segment: Record<string, unknown>,
    dedupeKey: string | null,
    createdBy: string | null,
    audience: Audience = "staff",
  ): Promise<string | null> {
    const id = uniqueId();
    const { rows } = await this.db.query<{ id: string }>(
      `INSERT INTO push_messages (id, kind, event, title, body, url, audience, segment, status, dedupe_key, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $10, $7::jsonb, 'sending', $8, $9)
       ON CONFLICT (dedupe_key) DO NOTHING RETURNING id`,
      [id, kind, event, content.title, content.body, content.url, JSON.stringify(segment), dedupeKey, createdBy, audience],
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

  /**
   * Contenu JSON lu par public/sw.js (événement push). Notification d'offres :
   * bouton « Se désabonner » vers /notifications?unsub=<id>.<jeton> (un clic).
   */
  payloadFor(messageId: string, subscriptionId: string, content: NotificationContent, extra: { lang?: Lang; image?: string | null; marketing?: boolean } = {}): string {
    const lang = extra.lang ?? "fr";
    return JSON.stringify({
      v: 1,
      title: content.title,
      body: content.body,
      url: content.url,
      tag: content.tag,
      icon: ICON,
      badge: BADGE,
      lang,
      ts: this.now(),
      ...(extra.image ? { image: extra.image } : {}),
      ...(extra.marketing
        ? { actions: [{ action: "unsub", title: UNSUB_LABEL[lang], url: `/notifications?unsub=${subscriptionId}.${this.unsubToken(subscriptionId)}` }] }
        : {}),
      ping: { u: `${this.config.apiPublicUrl}/v1/push/clicks`, m: messageId, s: subscriptionId, t: this.clickToken(messageId, subscriptionId) },
    });
  }

  /**
   * Envoie chaque livraison à tous les appareils de ses membres (équipe),
   * voir deliverJobs.
   */
  async deliver(deliveries: Delivery[]): Promise<SendOutcome[]> {
    const userIds = [...new Set(deliveries.flatMap((d) => d.userIds))];
    if (!userIds.length) return [];
    // App mobile : historique et notifications natives (Expo), sans attendre le Web Push.
    if (this.expo) {
      await this.expo.deliver(deliveries.map((d) => ({
        messageId: d.messageId, type: d.event ?? "event", title: d.content.title, body: d.content.body, webUrl: d.content.url,
        userIds: d.userIds, urgency: d.opts.urgency, ttl: d.opts.ttl,
        ...(d.contentAr ? { titleAr: d.contentAr.title, bodyAr: d.contentAr.body } : {}),
      })));
    }
    const { rows: subs } = await this.db.query<SubRow & PushTarget>(
      "SELECT id, endpoint, p256dh, auth, user_id FROM push_subscriptions WHERE audience = 'staff' AND user_id = ANY($1::text[])",
      [userIds],
    );
    const jobs: DeliveryJob[] = deliveries.flatMap((d) =>
      subs.filter((s) => d.userIds.includes(s.user_id ?? "")).map((s) => ({ messageId: d.messageId, target: s, content: d.content, opts: d.opts })),
    );
    const outcomes = await this.deliverJobs(jobs);
    // Livraison sans appareil : message clos, 0 destinataire.
    const empty = deliveries.filter((d) => !jobs.some((j) => j.messageId === d.messageId)).map((d) => d.messageId);
    for (const id of empty) await this.countMessage(id, 0, 0);
    return outcomes;
  }

  /**
   * Envoi d'une série (concurrence limitée), puis mise à jour des abonnements
   * (succès, échecs, suppression des expirés) et des compteurs des messages.
   */
  async deliverJobs(jobs: DeliveryJob[]): Promise<SendOutcome[]> {
    if (!jobs.length) return [];
    const vapid = await this.vapid();
    const subject = await this.subject();
    const outcomes = await mapLimit(jobs, SEND_CONCURRENCY, (j) =>
      this.sender.send(j.target, this.payloadFor(j.messageId, j.target.id, j.content, { lang: j.lang, image: j.image, marketing: j.marketing }), j.opts, vapid.keys, subject),
    );
    await this.recordOutcomes(outcomes);
    const byMessage = new Map<string, { total: number; sent: number }>();
    outcomes.forEach((o, i) => {
      const c = byMessage.get(jobs[i].messageId) ?? { total: 0, sent: 0 };
      c.total++;
      if (o.result === "ok") c.sent++;
      byMessage.set(jobs[i].messageId, c);
    });
    for (const [id, c] of byMessage) await this.countMessage(id, c.total, c.sent);
    return outcomes;
  }

  /** Compteurs d'un message après un envoi (une campagne en plusieurs lots les cumule). */
  private async countMessage(id: string, total: number, sent: number) {
    await this.db.query(
      `UPDATE push_messages SET recipients = recipients + $2, sent_count = sent_count + $3, failed_count = failed_count + $4,
         status = CASE WHEN kind = 'campaign' THEN status WHEN $3 > 0 OR $2 = 0 THEN 'sent' ELSE 'failed' END,
         sent_at = coalesce(sent_at, now()), updated_at = now() WHERE id = $1`,
      [id, total, sent, total - sent],
    );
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
    // « Se désabonner » n'est pas une ouverture : enregistré, pas compté.
    if (rows.length && action !== "unsub") await this.db.query("UPDATE push_messages SET clicked_count = clicked_count + 1 WHERE id = $1", [m]);
    return { ok: true };
  }
}

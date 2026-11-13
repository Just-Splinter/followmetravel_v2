import { Injectable, Logger, OnApplicationBootstrap, BeforeApplicationShutdown } from "@nestjs/common";
import { AuditService } from "../audit/audit.service";
import type { Caller } from "../collections/policies";
import { ApiError, badRequest, forbidden, notFound } from "../common/errors";
import { uniqueId } from "../common/ids";
import { DbService } from "../db/db.service";
import {
  campaignCode,
  campaignUrl,
  canCampaign,
  langOf,
  moroccoToUtc,
  parseCampaign,
  parseSegment,
  segmentWhere,
  utcToMorocco,
  type Segment,
} from "./push.public";
import { PushService, type DeliveryJob } from "./push.service";
import type { PushTarget } from "./push.sender";

const conflict = (message: string) => new ApiError(409, "push_campaign_conflict", message);

/** Lot d'abonnements lus puis envoyés à la fois. */
export const CAMPAIGN_BATCH = 500;
/** Une campagne restée « en cours d'envoi » plus longtemps (pod arrêté) est close en échec. */
const STUCK_MS = 30 * 60_000;
const TICK_MS = 60_000;
const CAMPAIGN_TTL = 3 * 86_400;

export const campaignSchedulerEnabled = (env: NodeJS.ProcessEnv = process.env) =>
  !env.VITEST && env.NODE_ENV !== "test" && env.PUSH_SCHEDULER !== "off";

interface CampaignRow {
  id: string;
  title: string;
  body: string;
  image: string | null;
  url: string | null;
  link_url: string | null;
  campaign: string | null;
  segment: Segment;
  status: string;
  scheduled_at: Date | null;
  sent_at: Date | null;
  recipients: number;
  sent_count: number;
  failed_count: number;
  clicked_count: number;
  created_by: string | null;
  created_by_name: string | null;
  approved_by: string | null;
  approved_at: Date | null;
  last_error: string | null;
  created_at: Date;
  updated_at: Date;
}

const COLUMNS = `id, title, body, image, url, link_url, campaign, segment, status, scheduled_at, sent_at, recipients, sent_count, failed_count,
  clicked_count, created_by, created_by_name, approved_by, approved_at, last_error, created_at, updated_at`;

export interface Attribution {
  visits: number;
  leads: number;
  reservations: number;
}

function view(r: CampaignRow, att?: Attribution) {
  return {
    id: r.id,
    title: r.title,
    body: r.body,
    image: r.image,
    linkPath: r.link_url,
    url: r.url,
    campaign: r.campaign,
    segment: r.segment,
    status: r.status,
    scheduledAt: r.scheduled_at?.toISOString() ?? null,
    scheduledLocal: utcToMorocco(r.scheduled_at),
    sentAt: r.sent_at?.toISOString() ?? null,
    stats: { recipients: r.recipients, sent: r.sent_count, failed: r.failed_count, clicked: r.clicked_count, ...(att ?? { visits: 0, leads: 0, reservations: 0 }) },
    createdBy: r.created_by_name || r.created_by,
    createdById: r.created_by,
    approvedBy: r.approved_by,
    approvedAt: r.approved_at?.toISOString() ?? null,
    lastError: r.last_error,
    createdAt: r.created_at.toISOString(),
    updatedAt: r.updated_at.toISOString(),
  };
}

/**
 * Campagnes de notifications push vers les visiteurs et clients abonnés
 * (dashboard « Notifications push ») :
 *  - un conseiller prépare (brouillon, soumission), l'administrateur valide
 *    et envoie, tout de suite ou à une heure donnée (heure du Maroc) ;
 *  - segments : abonnés aux offres, par destination, Omra, langue ; clients
 *    d'un départ (service) ;
 *  - lien mesuré (utm_source=push, utm_campaign=push-<id>) : visites, devis
 *    et réservations attribués par la session, comme les liens des Réseaux ;
 *  - envoi par lots, bouton « Se désabonner » sur chaque notification d'offres.
 */
@Injectable()
export class PushCampaignService implements OnApplicationBootstrap, BeforeApplicationShutdown {
  private readonly logger = new Logger(PushCampaignService.name);
  private timer: NodeJS.Timeout | null = null;
  private running: Promise<number> | null = null;
  now = () => Date.now();

  constructor(
    private readonly db: DbService,
    private readonly push: PushService,
    private readonly audit: AuditService,
  ) {}

  onApplicationBootstrap() {
    if (!campaignSchedulerEnabled()) return;
    this.timer = setInterval(() => void this.tick(), TICK_MS);
    this.timer.unref?.();
  }

  beforeApplicationShutdown() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /* ── Lecture ──────────────────────────────────────────────────────── */

  private async row(id: string): Promise<CampaignRow> {
    const { rows } = await this.db.query<CampaignRow>(`SELECT ${COLUMNS} FROM push_messages WHERE id = $1 AND kind = 'campaign'`, [id]);
    if (!rows[0]) throw notFound("push_campaign_not_found", "Campagne introuvable.");
    return rows[0];
  }

  async list() {
    const { rows } = await this.db.query<CampaignRow>(
      `SELECT ${COLUMNS} FROM push_messages WHERE kind = 'campaign' ORDER BY coalesce(scheduled_at, created_at) DESC LIMIT 100`,
    );
    const att = await this.attribution(rows.map((r) => r.campaign).filter((c): c is string => !!c));
    return { campaigns: rows.map((r) => view(r, att.get(r.campaign ?? ""))) };
  }

  async get(id: string) {
    const r = await this.row(id);
    const att = await this.attribution(r.campaign ? [r.campaign] : []);
    return view(r, att.get(r.campaign ?? ""));
  }

  /**
   * Visites, devis et réservations des sessions arrivées par le lien d'une
   * campagne (premier contact utm_source=push, utm_campaign=code) : même
   * calcul que les statistiques des Réseaux (équipe et dashboard exclus).
   */
  async attribution(codes: string[]): Promise<Map<string, Attribution>> {
    const out = new Map<string, Attribution>();
    if (!codes.length) return out;
    const { rows } = await this.db.query<{ campaign: string; visits: number; leads: number; reservations: number }>(
      `/* push:attribution */ WITH
       staff AS (
         SELECT id AS key FROM users WHERE labels && ARRAY['admin','agent','accounting']::text[]
         UNION SELECT lower(email) FROM users WHERE labels && ARRAY['admin','agent','accounting']::text[]
       ),
       ev AS (
         SELECT data->>'sessionId' AS sid, created_at, data->>'event' AS event, data->>'action' AS action,
                lower(COALESCE(data->>'source', '')) AS source, lower(COALESCE(data->>'campaign', '')) AS campaign
         FROM documents
         WHERE collection = 'events' AND created_at >= now() - interval '400 days'
           AND COALESCE(data->>'sessionId', '') <> ''
           AND COALESCE(data->>'page', '') NOT LIKE '/dashboard%'
           AND (data->>'userId' IS NULL OR lower(data->>'userId') NOT IN (SELECT key FROM staff))
       ),
       att AS (
         SELECT DISTINCT ON (sid) sid, source, campaign FROM ev WHERE source = 'push' ORDER BY sid, created_at
       )
       SELECT att.campaign, count(DISTINCT att.sid)::int AS visits,
              count(DISTINCT ev.sid) FILTER (WHERE ev.event = 'lead' AND COALESCE(ev.action, '') <> 'newsletter')::int AS leads,
              count(DISTINCT ev.sid) FILTER (WHERE ev.event IN ('payment', 'reservation_created')
                                              OR ev.event = 'booking_step' AND ev.action = 'success')::int AS reservations
       FROM att JOIN ev ON ev.sid = att.sid
       WHERE att.campaign = ANY($1::text[])
       GROUP BY 1`,
      [codes],
    );
    for (const r of rows) out.set(r.campaign, { visits: r.visits, leads: r.leads, reservations: r.reservations });
    return out;
  }

  /* ── Audience ─────────────────────────────────────────────────────── */

  async count(segmentRaw: unknown): Promise<{ subscribers: number }> {
    const seg = parseSegment(segmentRaw);
    if ("error" in seg) throw badRequest(seg.error);
    const { sql, params } = segmentWhere(seg);
    const { rows } = await this.db.query<{ n: number }>(`SELECT count(*)::int AS n FROM push_subscriptions s WHERE ${sql}`, params);
    return { subscribers: rows[0]?.n ?? 0 };
  }

  /** Nombre d'abonnés par segment : offres, langues, Omra, destinations, départs à venir. */
  async audience() {
    const [totals, dests, deps] = await Promise.all([
      this.db.query<{ marketing: number; service: number; omra: number; fr: number; en: number; ar: number }>(
        `SELECT count(*) FILTER (WHERE marketing)::int AS marketing,
                count(*) FILTER (WHERE user_id IS NOT NULL)::int AS service,
                count(*) FILTER (WHERE marketing AND (interests->>'omra')::boolean IS TRUE)::int AS omra,
                count(*) FILTER (WHERE marketing AND lang = 'fr')::int AS fr,
                count(*) FILTER (WHERE marketing AND lang = 'en')::int AS en,
                count(*) FILTER (WHERE marketing AND lang = 'ar')::int AS ar
         FROM push_subscriptions WHERE audience = 'public'`,
      ),
      this.db.query<{ id: string; n: number }>(
        `SELECT d AS id, count(*)::int AS n FROM push_subscriptions, jsonb_array_elements_text(coalesce(interests->'destinations', '[]'::jsonb)) AS d
         WHERE audience = 'public' AND marketing GROUP BY 1 ORDER BY 2 DESC LIMIT 100`,
      ),
      this.db.query<{ package_id: string; title: string; travel_start: string; n: number; clients: number }>(
        `SELECT r.data->>'packageId' AS package_id, max(r.data->>'packageTitle') AS title, r.data->>'travelStart' AS travel_start,
                count(DISTINCT s.id)::int AS n, count(DISTINCT r.data->>'userId')::int AS clients
         FROM documents r LEFT JOIN push_subscriptions s ON s.user_id = r.data->>'userId' AND s.audience = 'public'
         WHERE r.collection = 'reservations' AND r.data->>'status' = ANY($1::text[])
           AND r.data->>'travelStart' >= to_char(now(), 'YYYY-MM-DD') AND coalesce(r.data->>'packageId', '') <> ''
         GROUP BY 1, 3 ORDER BY 3 LIMIT 60`,
        [["pending", "confirmed", "paid"]],
      ),
    ]);
    const t = totals.rows[0] ?? { marketing: 0, service: 0, omra: 0, fr: 0, en: 0, ar: 0 };
    return {
      marketing: t.marketing,
      service: t.service,
      omra: t.omra,
      langs: { fr: t.fr, en: t.en, ar: t.ar },
      destinations: dests.rows.map((r) => ({ id: r.id, subscribers: r.n })),
      departures: deps.rows.map((r) => ({ packageId: r.package_id, title: r.title || "", travelStart: r.travel_start, subscribers: r.n, clients: r.clients })),
    };
  }

  /* ── Préparation (admin ou conseiller) ────────────────────────────── */

  private input(body: unknown) {
    const c = parseCampaign(body);
    if ("error" in c) throw badRequest(c.error);
    return c;
  }

  async create(body: unknown, caller: Caller) {
    const c = this.input(body);
    const id = uniqueId();
    const code = campaignCode(id);
    await this.db.query(
      `INSERT INTO push_messages (id, kind, title, body, image, url, link_url, campaign, audience, segment, status, created_by, created_by_name)
       VALUES ($1, 'campaign', $2, $3, $4, $5, $6, $7, 'public', $8::jsonb, 'draft', $9, $10)`,
      [id, c.title, c.body, c.image, campaignUrl(c.linkPath, code), c.linkPath, code, JSON.stringify(c.segment), caller.id, caller.name || caller.id],
    );
    await this.audit.record({ caller, collection: "push", documentId: `campaign:${id}`, action: "create", message: `Campagne push créée : « ${c.title} »` });
    return this.get(id);
  }

  private mayEdit(r: CampaignRow, caller: Caller) {
    if (!caller.isAdmin && r.created_by !== caller.id) throw forbidden("Seul l'auteur ou l'administrateur peut modifier cette campagne.");
    if (!caller.isAdmin && r.status === "scheduled") throw forbidden("Campagne validée : seul l'administrateur peut la modifier.");
  }

  async update(id: string, body: unknown, caller: Caller) {
    const r = await this.row(id);
    if (!canCampaign("edit", r.status)) throw conflict("Cette campagne est déjà envoyée.");
    this.mayEdit(r, caller);
    const c = this.input(body);
    const code = r.campaign || campaignCode(id);
    // Modifiée après validation : elle repasse en brouillon, à revalider.
    await this.db.query(
      `UPDATE push_messages SET title = $2, body = $3, image = $4, url = $5, link_url = $6, segment = $7::jsonb,
         status = CASE WHEN status = 'scheduled' THEN 'draft' ELSE status END,
         scheduled_at = CASE WHEN status = 'scheduled' THEN NULL ELSE scheduled_at END, updated_at = now()
       WHERE id = $1`,
      [id, c.title, c.body, c.image, campaignUrl(c.linkPath, code), c.linkPath, JSON.stringify(c.segment)],
    );
    return this.get(id);
  }

  async remove(id: string, caller: Caller) {
    const r = await this.row(id);
    if (!canCampaign("delete", r.status)) throw conflict("Seul un brouillon ou une campagne annulée peut être supprimé.");
    this.mayEdit(r, caller);
    await this.db.query("DELETE FROM push_messages WHERE id = $1 AND kind = 'campaign'", [id]);
    await this.audit.record({ caller, collection: "push", documentId: `campaign:${id}`, action: "delete", message: `Campagne push supprimée : « ${r.title} »` });
    return { deleted: true };
  }

  /** Conseiller : soumet le brouillon à l'administrateur. */
  async submit(id: string, caller: Caller) {
    const r = await this.row(id);
    if (!canCampaign("submit", r.status)) throw conflict("Seul un brouillon peut être soumis.");
    this.mayEdit(r, caller);
    await this.db.query("UPDATE push_messages SET status = 'pending', updated_at = now() WHERE id = $1", [id]);
    await this.audit.record({ caller, collection: "push", documentId: `campaign:${id}`, action: "update", message: `Campagne push soumise pour validation : « ${r.title} »` });
    return this.get(id);
  }

  /**
   * Admin : valide la campagne. `scheduledLocal` (heure du Maroc,
   * « AAAA-MM-JJTHH:mm ») : envoi programmé ; absent : envoi immédiat.
   */
  async approve(id: string, body: Record<string, unknown>, caller: Caller) {
    if (!caller.isAdmin) throw forbidden("Envoi des campagnes : réservé à l'administrateur.");
    const r = await this.row(id);
    if (!canCampaign("approve", r.status)) throw conflict("Cette campagne ne peut plus être validée.");
    const local = body?.scheduledLocal;
    let at: Date | null = null;
    if (local !== undefined && local !== null && local !== "") {
      at = moroccoToUtc(local);
      if (!at) throw badRequest("Date d'envoi invalide.");
      if (at.getTime() < this.now() - 60_000) throw badRequest("La date d'envoi est passée.");
    }
    const { count } = await this.countFor(r.segment);
    if (!count) throw badRequest("Aucun abonné dans ce segment.");
    await this.db.query(
      "UPDATE push_messages SET status = 'scheduled', scheduled_at = $2, approved_by = $3, approved_at = now(), updated_at = now() WHERE id = $1",
      [id, at ?? new Date(this.now()), caller.name || caller.id],
    );
    await this.audit.record({
      caller,
      collection: "push",
      documentId: `campaign:${id}`,
      action: "update",
      message: `Campagne push validée : « ${r.title} » — ${at ? `envoi programmé (${utcToMorocco(at).replace("T", " ")}, heure du Maroc)` : "envoi immédiat"}, ${count} abonné(s)`,
    });
    if (!at) void this.tick();
    return this.get(id);
  }

  async cancel(id: string, caller: Caller) {
    const r = await this.row(id);
    if (!canCampaign("cancel", r.status)) throw conflict("Cette campagne ne peut plus être annulée.");
    if (!caller.isAdmin && !(r.status === "pending" && r.created_by === caller.id)) throw forbidden();
    const { rows } = await this.db.query<{ id: string }>(
      "UPDATE push_messages SET status = 'cancelled', updated_at = now() WHERE id = $1 AND status = ANY($2::text[]) RETURNING id",
      [id, ["pending", "scheduled"]],
    );
    if (!rows[0]) throw conflict("L'envoi a déjà commencé.");
    await this.audit.record({ caller, collection: "push", documentId: `campaign:${id}`, action: "update", message: `Campagne push annulée : « ${r.title} »` });
    return this.get(id);
  }

  /** Aperçu réel : la campagne envoyée aux appareils de l'équipe de l'auteur (pas de comptage). */
  async test(id: string, caller: Caller) {
    const r = await this.row(id);
    const devices = await this.push.devices(caller.id, "staff");
    if (!devices.length) throw badRequest("Aucun appareil abonné : activez d'abord « Mes notifications » sur votre téléphone.");
    const { rows: subs } = await this.db.query<PushTarget>(
      "SELECT id, endpoint, p256dh, auth FROM push_subscriptions WHERE user_id = $1 AND audience = 'staff'",
      [caller.id],
    );
    const testId = uniqueId();
    await this.db.query(
      `INSERT INTO push_messages (id, kind, title, body, url, audience, segment, status, created_by)
       VALUES ($1, 'test', $2, $3, $4, 'staff', $5::jsonb, 'sending', $6)`,
      [testId, `[Test] ${r.title}`, r.body, r.link_url, JSON.stringify({ campaignTest: id }), caller.id],
    );
    const outcomes = await this.push.deliverJobs(subs.map((s) => ({
      messageId: testId,
      target: s,
      content: { title: `[Test] ${r.title}`, body: r.body, url: r.link_url || "/", tag: `campaign-test:${id}` },
      opts: { ttl: 600, urgency: "high" as const, topic: "campaign-test" },
      image: r.image,
    })));
    return { devices: subs.length, sent: outcomes.filter((o) => o.result === "ok").length };
  }

  /* ── Envoi ────────────────────────────────────────────────────────── */

  private async countFor(segment: unknown): Promise<{ count: number }> {
    const seg = parseSegment(segment);
    if ("error" in seg) return { count: 0 };
    const { sql, params } = segmentWhere(seg);
    const { rows } = await this.db.query<{ n: number }>(`SELECT count(*)::int AS n FROM push_subscriptions s WHERE ${sql}`, params);
    return { count: rows[0]?.n ?? 0 };
  }

  /** Un passage : campagnes dues (programmées et validées), une seule fois même avec plusieurs pods. */
  tick(): Promise<number> {
    // Un passage à la fois : un appel pendant un passage attend sa fin.
    if (this.running) return this.running.then(() => 0);
    this.running = this.pass().finally(() => (this.running = null));
    return this.running;
  }

  private async pass(): Promise<number> {
    let done = 0;
    try {
      await this.db.query(
        `UPDATE push_messages SET status = 'failed', last_error = 'Envoi interrompu (redémarrage du serveur) : vérifiez les compteurs avant de relancer.', updated_at = now()
         WHERE kind = 'campaign' AND status = 'sending' AND updated_at < $1`,
        [new Date(this.now() - STUCK_MS)],
      );
      for (;;) {
        const { rows } = await this.db.query<CampaignRow>(
          `UPDATE push_messages SET status = 'sending', updated_at = now()
           WHERE id = (SELECT id FROM push_messages WHERE kind = 'campaign' AND status = 'scheduled' AND scheduled_at <= $1
                       ORDER BY scheduled_at LIMIT 1 FOR UPDATE SKIP LOCKED)
           RETURNING ${COLUMNS}`,
          [new Date(this.now())],
        );
        if (!rows[0]) break;
        await this.send(rows[0]);
        done++;
      }
    } catch (e) {
      this.logger.warn(`campagnes push : ${(e as Error).message}`);
    }
    return done;
  }

  /** Envoi par lots de CAMPAIGN_BATCH abonnés, dans l'ordre des identifiants. */
  async send(r: CampaignRow): Promise<void> {
    try {
      const seg = parseSegment(r.segment);
      if ("error" in seg) throw new Error(seg.error);
      const { sql, params } = segmentWhere(seg, 3);
      const marketing = seg.kind !== "departure";
      let after = "";
      for (;;) {
        const { rows: subs } = await this.db.query<PushTarget & { lang: string }>(
          `SELECT s.id, s.endpoint, s.p256dh, s.auth, s.lang FROM push_subscriptions s
           WHERE s.id > $1 AND ${sql} ORDER BY s.id LIMIT $2`,
          [after, CAMPAIGN_BATCH, ...params],
        );
        if (!subs.length) break;
        after = subs[subs.length - 1].id;
        const jobs: DeliveryJob[] = subs.map((s) => ({
          messageId: r.id,
          target: s,
          content: { title: r.title, body: r.body, url: r.url || r.link_url || "/", tag: `campaign:${r.id}` },
          opts: { ttl: CAMPAIGN_TTL, urgency: marketing ? "low" : "normal" },
          lang: langOf(s.lang),
          image: r.image,
          marketing,
        }));
        await this.push.deliverJobs(jobs);
        await this.db.query("UPDATE push_messages SET updated_at = now() WHERE id = $1", [r.id]);
        if (subs.length < CAMPAIGN_BATCH) break;
      }
      await this.db.query("UPDATE push_messages SET status = 'sent', sent_at = coalesce(sent_at, now()), updated_at = now() WHERE id = $1", [r.id]);
      this.logger.log(`campagne push ${r.id} envoyée`);
    } catch (e) {
      await this.db.query("UPDATE push_messages SET status = 'failed', last_error = $2, updated_at = now() WHERE id = $1", [r.id, (e as Error).message.slice(0, 300)]);
      this.logger.warn(`campagne push ${r.id} en échec : ${(e as Error).message}`);
    }
  }
}

import { BeforeApplicationShutdown, Inject, Injectable, Logger, OnApplicationBootstrap } from "@nestjs/common";
import { badRequest, notFound } from "../common/errors";
import { uniqueId } from "../common/ids";
import { CONFIG, type Config } from "../config";
import { DbService } from "../db/db.service";
import type { Caller } from "../collections/policies";
import type { MobileSession } from "../auth/mobile-sessions";
import { EXPO_BATCH, EXPO_RECEIPTS_URL, EXPO_RECEIPT_BATCH, EXPO_SEND_URL, chunk, classifyExpo, deepLinkFor, expoMessage, isExpoToken, type ExpoMessage, type ExpoTicket } from "./expo";

/** Réponse brute de l'API Expo (status 0 : pas de réponse). */
export interface ExpoResponse {
  status: number;
  json: unknown;
}

const TIMEOUT_MS = 15_000;

/** Accès réseau à l'API Expo Push — remplacé dans les tests (aucun envoi réel). */
@Injectable()
export class ExpoTransport {
  async post(url: string, body: unknown, accessToken?: string): Promise<ExpoResponse> {
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: {
          Accept: "application/json",
          "Accept-Encoding": "gzip, deflate",
          "Content-Type": "application/json",
          ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      return { status: res.status, json: await res.json().catch(() => null) };
    } catch (e) {
      return { status: 0, json: { error: (e as Error).message } };
    }
  }
}

/** Une notification à remettre à des membres (même contenu pour tous). */
export interface NativeDelivery {
  messageId: string;
  /** Événement (reservation_new, payment_recorded…) ou « test ». */
  type: string;
  title: string;
  body: string;
  /** Lien du dashboard : traduit en lien profond fmtagence://… */
  webUrl: string;
  userIds: string[];
  urgency?: string;
  ttl?: number;
  /** Textes arabes (appareils réglés en arabe) ; absents : français partout. */
  titleAr?: string;
  bodyAr?: string;
}

interface DeviceRow {
  id: string;
  user_id: string;
  device_id: string;
  expo_token: string;
  locale?: string | null;
}

/** Vérification des reçus : pas avant 15 minutes (recommandation Expo), abandon après 24 h. */
const RECEIPT_DELAY_MS = 15 * 60_000;
const TICK_MS = 10 * 60_000;
const INBOX_DAYS = 30;
const INBOX_PAGE = 30;

export const expoSchedulerEnabled = (env: NodeJS.ProcessEnv = process.env) => !env.VITEST && env.NODE_ENV !== "test" && env.PUSH_SCHEDULER !== "off";

/**
 * Notifications natives (Expo) de l'équipe :
 *  - jetons Expo par appareil (enregistrés par l'app après connexion) ;
 *  - envoi des événements de l'équipe (PushService.deliver → ici), par lots
 *    de 100, tickets en erreur DeviceNotRegistered → jeton supprimé ;
 *  - reçus vérifiés plus tard (tâche toutes les 10 minutes, un seul pod par
 *    ticket grâce à SKIP LOCKED) ;
 *  - centre de notifications de l'app (historique 30 jours, lu / non lu).
 * Ne lève jamais pendant un envoi : une notification ratée ne bloque rien.
 */
@Injectable()
export class ExpoPushService implements OnApplicationBootstrap, BeforeApplicationShutdown {
  private readonly logger = new Logger(ExpoPushService.name);
  private timer: NodeJS.Timeout | null = null;
  now = () => Date.now();

  constructor(
    private readonly db: DbService,
    private readonly transport: ExpoTransport,
    @Inject(CONFIG) private readonly config: Config,
  ) {}

  onApplicationBootstrap() {
    if (!expoSchedulerEnabled()) return;
    this.timer = setInterval(() => void this.checkReceipts().catch((e: Error) => this.logger.warn(`reçus Expo : ${e.message}`)), TICK_MS);
    this.timer.unref?.();
  }

  beforeApplicationShutdown() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  private get accessToken() {
    return this.config.expo?.accessToken || undefined;
  }

  /* ── Jetons des appareils ─────────────────────────────────────────── */

  /** `{ deviceId, expoPushToken, locale }` — membre de l'équipe connecté à l'app. */
  async register(caller: Caller, session: MobileSession | null | undefined, body: Record<string, unknown>) {
    const token = body?.expoPushToken;
    if (!isExpoToken(token)) throw badRequest("Jeton Expo invalide (ExponentPushToken[…] attendu).", "expo_token_invalid");
    const deviceId = String(body?.deviceId ?? "").trim();
    if (!/^[A-Za-z0-9._:-]{8,64}$/.test(deviceId)) throw badRequest("deviceId invalide.", "device_invalid");
    if (session?.deviceId && session.deviceId !== deviceId) throw badRequest("deviceId différent de l'appareil de la session.", "device_mismatch");
    const locale = body?.locale === "ar" ? "ar" : "fr";
    // Un jeton déjà connu pour un autre compte ou appareil (téléphone repris) change de propriétaire.
    await this.db.query(`/* push:device-takeover */ DELETE FROM push_devices WHERE expo_token = $1 AND NOT (user_id = $2 AND device_id = $3)`, [token, caller.id, deviceId]);
    await this.db.query(
      `/* push:device-upsert */ INSERT INTO push_devices (id, user_id, device_id, expo_token, platform, locale)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (user_id, device_id) DO UPDATE SET expo_token = EXCLUDED.expo_token, platform = coalesce(EXCLUDED.platform, push_devices.platform),
         locale = EXCLUDED.locale, last_error = NULL, updated_at = now()`,
      [uniqueId(), caller.id, deviceId, token, typeof body?.platform === "string" ? body.platform.slice(0, 20) : null, locale],
    );
    return { registered: true, deviceId };
  }

  async unregister(caller: Caller, deviceId: string) {
    const res = await this.db.query(`/* push:device-remove */ DELETE FROM push_devices WHERE user_id = $1 AND device_id = $2`, [caller.id, deviceId]);
    if (!res.rowCount) throw notFound("push_device_not_found", "Appareil introuvable.");
    return { removed: true };
  }

  /* ── Envoi ────────────────────────────────────────────────────────── */

  /**
   * Remet chaque notification aux membres visés : historique de l'app (une
   * ligne par membre) puis envoi à leurs jetons Expo. Jamais bloquant.
   */
  async deliver(deliveries: NativeDelivery[]): Promise<{ sent: number; failed: number; removed: number }> {
    const stats = { sent: 0, failed: 0, removed: 0 };
    try {
      const items = deliveries.filter((d) => d.userIds.length);
      if (!items.length) return stats;
      const inbox = items.flatMap((d) => d.userIds.map((u) => ({ user_id: u, message_id: d.messageId, type: d.type, title: d.title, body: d.body, title_ar: d.titleAr ?? null, body_ar: d.bodyAr ?? null, url: deepLinkFor(d.type, d.webUrl) })));
      await this.db.query(
        `/* push:inbox-insert */ INSERT INTO push_inbox (user_id, message_id, type, title, body, title_ar, body_ar, url)
         SELECT r.user_id, r.message_id, r.type, r.title, r.body, r.title_ar, r.body_ar, r.url
         FROM jsonb_to_recordset($1::jsonb) AS r(user_id text, message_id text, type text, title text, body text, title_ar text, body_ar text, url text)
         ON CONFLICT (user_id, message_id) DO NOTHING`,
        [JSON.stringify(inbox)],
      );
      const userIds = [...new Set(items.flatMap((d) => d.userIds))];
      const { rows: devices } = await this.db.query<DeviceRow>(
        `/* push:devices-of */ SELECT id, user_id, device_id, expo_token, locale FROM push_devices WHERE user_id = ANY($1::text[])`,
        [userIds],
      );
      if (!devices.length) return stats;
      const jobs: { device: DeviceRow; message: ExpoMessage; messageId: string }[] = [];
      for (const d of items) {
        const url = deepLinkFor(d.type, d.webUrl);
        for (const device of devices.filter((x) => d.userIds.includes(x.user_id))) {
          // Langue de l'appareil (enregistrée avec le jeton) : arabe si disponible, sinon français.
          const ar = device.locale === "ar" && d.titleAr;
          jobs.push({ device, messageId: d.messageId, message: expoMessage(device.expo_token, { type: d.type, title: ar ? d.titleAr! : d.title, body: ar ? d.bodyAr ?? d.body : d.body, url, messageId: d.messageId, urgency: d.urgency, ttl: d.ttl }) });
        }
      }
      for (const batch of chunk(jobs, EXPO_BATCH)) {
        const res = await this.transport.post(EXPO_SEND_URL, batch.map((j) => j.message), this.accessToken);
        const tickets = Array.isArray((res.json as { data?: unknown })?.data) ? ((res.json as { data: ExpoTicket[] }).data) : null;
        if (res.status < 200 || res.status >= 300 || !tickets) {
          stats.failed += batch.length;
          await this.markFailed(batch.map((j) => j.device.id), `HTTP ${res.status || "—"}`);
          continue;
        }
        const gone: string[] = [];
        const ok: { ticket_id: string; device_id: string; message_id: string }[] = [];
        const failed: string[] = [];
        batch.forEach((j, i) => {
          const t = tickets[i];
          const kind = classifyExpo(t);
          if (kind === "ok") {
            stats.sent++;
            if (t?.id) ok.push({ ticket_id: t.id, device_id: j.device.id, message_id: j.messageId });
          } else if (kind === "gone") {
            stats.removed++;
            gone.push(j.device.id);
          } else {
            stats.failed++;
            failed.push(j.device.id);
          }
        });
        if (ok.length) {
          await this.db.query(
            `/* push:tickets-insert */ INSERT INTO push_expo_tickets (ticket_id, device_id, message_id)
             SELECT r.ticket_id, r.device_id, r.message_id FROM jsonb_to_recordset($1::jsonb) AS r(ticket_id text, device_id text, message_id text)
             ON CONFLICT (ticket_id) DO NOTHING`,
            [JSON.stringify(ok)],
          );
          await this.db.query(`/* push:devices-ok */ UPDATE push_devices SET last_success_at = now(), last_error = NULL WHERE id = ANY($1::text[])`, [[...new Set(ok.map((o) => o.device_id))]]);
        }
        if (gone.length) await this.removeDevices(gone);
        if (failed.length) await this.markFailed(failed, "envoi refusé par Expo");
      }
    } catch (e) {
      this.logger.warn(`notifications natives non envoyées : ${(e as Error).message}`);
    }
    return stats;
  }

  private async removeDevices(ids: string[]) {
    await this.db.query(`/* push:devices-gone */ DELETE FROM push_devices WHERE id = ANY($1::text[])`, [ids]);
    this.logger.log(`push natif : ${ids.length} jeton(s) Expo expiré(s) supprimé(s)`);
  }

  private async markFailed(ids: string[], error: string) {
    if (ids.length) await this.db.query(`/* push:devices-failed */ UPDATE push_devices SET last_error = $2 WHERE id = ANY($1::text[])`, [ids, error.slice(0, 300)]);
  }

  /**
   * Reçus des notifications envoyées il y a plus de 15 minutes : jetons
   * DeviceNotRegistered supprimés. Les tickets sont pris par un seul pod.
   */
  async checkReceipts(): Promise<{ checked: number; removed: number }> {
    const { rows } = await this.db.query<{ ticket_id: string; device_id: string }>(
      `/* push:tickets-claim */ UPDATE push_expo_tickets SET checked_at = $1
       WHERE ticket_id IN (SELECT ticket_id FROM push_expo_tickets WHERE checked_at IS NULL AND created_at < $2 ORDER BY created_at LIMIT $3 FOR UPDATE SKIP LOCKED)
       RETURNING ticket_id, device_id`,
      [new Date(this.now()), new Date(this.now() - RECEIPT_DELAY_MS), EXPO_RECEIPT_BATCH * 5],
    );
    let removed = 0;
    for (const batch of chunk(rows, EXPO_RECEIPT_BATCH)) {
      const res = await this.transport.post(EXPO_RECEIPTS_URL, { ids: batch.map((r) => r.ticket_id) }, this.accessToken);
      const receipts = ((res.json as { data?: Record<string, ExpoTicket> })?.data ?? {}) as Record<string, ExpoTicket>;
      const gone = [...new Set(batch.filter((r) => receipts[r.ticket_id] && classifyExpo(receipts[r.ticket_id]) === "gone").map((r) => r.device_id))];
      if (gone.length) {
        await this.removeDevices(gone);
        removed += gone.length;
      }
    }
    // Ménage : tickets vérifiés ou trop vieux, historique au-delà de 60 jours.
    await this.db.query(`/* push:tickets-purge */ DELETE FROM push_expo_tickets WHERE created_at < $1`, [new Date(this.now() - 2 * 86_400_000)]);
    await this.db.query(`/* push:inbox-purge */ DELETE FROM push_inbox WHERE created_at < $1`, [new Date(this.now() - 60 * 86_400_000)]);
    return { checked: rows.length, removed };
  }

  /* ── Centre de notifications ──────────────────────────────────────── */

  async inbox(userId: string, cursor?: string, lang: "fr" | "ar" = "fr") {
    const before = /^\d{1,18}$/.test(String(cursor ?? "")) ? String(cursor) : null;
    const { rows } = await this.db.query<{ id: string; type: string; title: string; body: string; title_ar: string | null; body_ar: string | null; url: string | null; created_at: Date; read_at: Date | null }>(
      `/* push:inbox-list */ SELECT id, type, title, body, title_ar, body_ar, url, created_at, read_at FROM push_inbox
       WHERE user_id = $1 AND created_at > $2 AND ($3::bigint IS NULL OR id < $3::bigint)
       ORDER BY id DESC LIMIT $4`,
      [userId, new Date(this.now() - INBOX_DAYS * 86_400_000), before, INBOX_PAGE + 1],
    );
    const page = rows.slice(0, INBOX_PAGE);
    return {
      items: page.map((r) => ({ id: String(r.id), type: r.type, title: lang === "ar" && r.title_ar ? r.title_ar : r.title, body: lang === "ar" && r.body_ar ? r.body_ar : r.body, url: r.url, createdAt: new Date(r.created_at).toISOString(), readAt: r.read_at ? new Date(r.read_at).toISOString() : null })),
      nextCursor: rows.length > INBOX_PAGE ? String(page[page.length - 1].id) : null,
    };
  }

  /** `{ ids: [...] }` ou `{ ids: "all" }`. */
  async markRead(userId: string, ids: unknown) {
    if (ids === "all") {
      const r = await this.db.query(`/* push:inbox-read-all */ UPDATE push_inbox SET read_at = $2 WHERE user_id = $1 AND read_at IS NULL`, [userId, new Date(this.now())]);
      return { updated: r.rowCount ?? 0 };
    }
    if (!Array.isArray(ids) || !ids.length || ids.length > 200 || !ids.every((x) => /^\d{1,18}$/.test(String(x)))) throw badRequest("ids : liste d'identifiants ou « all ».");
    const r = await this.db.query(
      `/* push:inbox-read */ UPDATE push_inbox SET read_at = $3 WHERE user_id = $1 AND id = ANY($2::bigint[]) AND read_at IS NULL`,
      [userId, ids.map(String), new Date(this.now())],
    );
    return { updated: r.rowCount ?? 0 };
  }
}

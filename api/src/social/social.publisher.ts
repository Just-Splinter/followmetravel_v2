import { BeforeApplicationShutdown, Injectable, Logger, OnApplicationBootstrap } from "@nestjs/common";
import { AuditService } from "../audit/audit.service";
import { DbService } from "../db/db.service";
import { GraphError, MetaGraphClient, type PostMetrics } from "./meta.graph";
import { DAY_MS, NETWORK_LABELS, isVideoUrl, retryDelay, scrub } from "./social.core";
import { SocialService, type AccountRow, type TargetRow } from "./social.service";
import { insertSql, run, selectSql, updateSql } from "./social.sql";

export const TICK_MS = 60_000;
export const METRICS_EVERY_MS = 6 * 60 * 60_000;
export const TOKENS_EVERY_MS = DAY_MS;
/** Cible restée « publishing » plus longtemps : processus interrompu. */
export const STALE_PUBLISHING_MS = 10 * 60_000;
export const METRICS_WINDOW_MS = 30 * DAY_MS;
const BATCH = 10;
/** Couverture du Reel : image prise à 1,5 s (scène d'ouverture, titre affiché). */
export const REEL_THUMB_OFFSET_MS = 1500;

export const INTERRUPTED_MESSAGE =
  "Publication interrompue (redémarrage de l'API) : vérifiez sur le réseau si le post est en ligne, puis marquez-le publié ou relancez la validation.";

/**
 * Verrou de publication : une cible ne passe en « publishing » qu'une fois.
 * La sous-requête verrouille les lignes (SKIP LOCKED : deux exécutions
 * simultanées ne prennent jamais la même cible) et la condition
 * `status = 'scheduled'` de l'UPDATE est revérifiée sur la ligne verrouillée.
 * $1 : maintenant, $2 : taille du lot.
 */
export const CLAIM_SQL = `/* social:claim */ UPDATE social_post_targets
  SET status = 'publishing', attempts = attempts + 1, locked_at = $1, updated_at = $1
  WHERE id IN (
    SELECT t.id FROM social_post_targets t JOIN social_posts p ON p.id = t.post_id
    WHERE t.status = 'scheduled' AND t.mode = 'auto'
      AND p.status IN ('scheduled', 'publishing')
      AND p.scheduled_at <= $1
      AND (t.next_attempt_at IS NULL OR t.next_attempt_at <= $1)
    ORDER BY p.scheduled_at, t.id
    LIMIT $2
    FOR UPDATE OF t SKIP LOCKED
  ) AND status = 'scheduled'
  RETURNING *`;

/** Planificateur désactivé pendant les tests (vitest) ou par SOCIAL_SCHEDULER=off. */
export function schedulerEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return !env.VITEST && env.NODE_ENV !== "test" && env.SOCIAL_SCHEDULER !== "off";
}

/**
 * Planificateur interne (replicas = 1) : toutes les 60 s, publie les cibles
 * automatiques arrivées à échéance ; toutes les 6 h, collecte les métriques
 * Meta des posts publiés depuis moins de 30 jours ; une fois par jour,
 * vérifie les jetons des comptes connectés. Une seule exécution à la fois
 * dans le processus, et le verrou SQL protège d'un second processus (pendant
 * un déploiement progressif, par ex.).
 */
@Injectable()
export class SocialPublisher implements OnApplicationBootstrap, BeforeApplicationShutdown {
  private readonly logger = new Logger(SocialPublisher.name);
  private timer: NodeJS.Timeout | null = null;
  private first: NodeJS.Timeout | null = null;
  private busy = false;
  private again = false;
  private lastMetricsAt = 0;
  private lastTokensAt = 0;
  /** Exécution en cours (attendue par les tests). */
  running: Promise<void> = Promise.resolve();
  now = () => Date.now();

  constructor(
    private readonly db: DbService,
    private readonly social: SocialService,
    private readonly graph: MetaGraphClient,
    private readonly audit: AuditService,
  ) {}

  onApplicationBootstrap() {
    if (!schedulerEnabled()) return;
    this.social.onDue = () => void this.tick();
    // Premier passage un peu après le démarrage (migrations faites, pod prêt).
    this.first = setTimeout(() => void this.tick(), 15_000);
    this.timer = setInterval(() => void this.tick(), TICK_MS);
    this.first.unref?.();
    this.timer.unref?.();
  }

  beforeApplicationShutdown() {
    if (this.timer) clearInterval(this.timer);
    if (this.first) clearTimeout(this.first);
    this.timer = this.first = null;
  }

  /** Un passage du planificateur ; si un passage est déjà en cours, un second est enchaîné. */
  tick(): Promise<void> {
    if (this.busy) {
      this.again = true;
      return this.running;
    }
    this.busy = true;
    this.running = (async () => {
      try {
        do {
          this.again = false;
          await this.recoverInterrupted();
          await this.publishDue();
        } while (this.again);
        const now = this.now();
        if (now - this.lastMetricsAt >= METRICS_EVERY_MS) {
          this.lastMetricsAt = now;
          await this.collectMetrics();
        }
        if (now - this.lastTokensAt >= TOKENS_EVERY_MS) {
          this.lastTokensAt = now;
          await this.checkTokens();
        }
      } catch (e) {
        this.logger.error(`planificateur Réseaux : ${scrub((e as Error).message)}`);
      } finally {
        this.busy = false;
      }
    })();
    return this.running;
  }

  /* ── Publication ──────────────────────────────────────────────────── */

  /** Cibles à échéance, passées atomiquement en « publishing ». */
  async claim(limit = BATCH): Promise<TargetRow[]> {
    const { rows } = await this.db.query<TargetRow>(CLAIM_SQL, [new Date(this.now()), limit]);
    return rows;
  }

  async publishDue(): Promise<number> {
    let total = 0;
    for (let round = 0; round < 5; round++) {
      const claimed = await this.claim();
      for (const postId of new Set(claimed.map((t) => t.post_id))) await this.social.refreshPostStatus(postId);
      for (const target of claimed) await this.publishTarget(target);
      total += claimed.length;
      if (claimed.length < BATCH) break;
    }
    return total;
  }

  /** Cible restée « publishing » (processus arrêté en pleine publication) : échec, jamais republiée d'office. */
  async recoverInterrupted() {
    const now = new Date(this.now());
    const rows = await run<TargetRow>(this.db, updateSql(
      "social_post_targets",
      { status: "failed", last_error: INTERRUPTED_MESSAGE, locked_at: null, updated_at: now },
      { status: "publishing", locked_at: { op: "<", value: new Date(now.getTime() - STALE_PUBLISHING_MS) } },
    ));
    for (const postId of new Set(rows.map((t) => t.post_id))) await this.social.refreshPostStatus(postId);
    for (const t of rows) {
      await this.audit.record({
        caller: null,
        collection: "social",
        documentId: `post:${t.post_id}`,
        action: "fail",
        message: `${NETWORK_LABELS[t.network]} : publication interrompue, à vérifier`,
      });
    }
  }

  private async account(t: TargetRow): Promise<AccountRow | null> {
    const byId = await this.social.accountById(t.account_id);
    if (byId && byId.network === t.network && byId.status === "connected") return byId;
    return this.social.connectedAccount(t.network);
  }

  /** Publie une cible déjà verrouillée (status « publishing », attempts incrémenté). */
  async publishTarget(t: TargetRow): Promise<void> {
    const label = NETWORK_LABELS[t.network];
    let account: AccountRow | null = null;
    let postTitle = t.post_id;
    try {
      const post = await this.social.postRow(t.post_id);
      postTitle = post.title;
      account = await this.account(t);
      if (!account) throw new GraphError("auth", `Aucun compte ${label} connecté : connectez-le dans Réseaux → Connexions, ou publiez à la main.`);
      const token = this.social.tokenOf(account);
      const version = await this.social.graphVersion();
      const media = post.media ?? [];
      // Une vidéo (MP4 du module Vidéos) : Reel Instagram / vidéo de Page Facebook.
      const video = media.length === 1 && isVideoUrl(media[0]) ? media[0] : null;
      let result;
      if (t.network === "facebook" && video) {
        result = await this.graph.publishFacebookVideo(version, account.external_id, token, { description: t.caption, videoUrl: video });
      } else if (t.network === "facebook") {
        const { link } = await this.social.exportTarget(t.id);
        result = await this.graph.publishFacebook(version, account.external_id, token, { message: t.caption, imageUrls: media, link });
      } else if (t.network === "instagram" && video) {
        result = await this.graph.publishInstagramReel(version, account.external_id, token, { caption: t.caption, videoUrl: video, thumbOffsetMs: REEL_THUMB_OFFSET_MS });
      } else if (t.network === "instagram") {
        result = await this.graph.publishInstagram(version, account.external_id, token, { caption: t.caption, imageUrls: media });
      } else {
        throw new GraphError("permission", `${label} : publication automatique pas encore disponible.`);
      }
      const now = new Date(this.now());
      await run(this.db, updateSql(
        "social_post_targets",
        {
          status: "published",
          external_post_id: result.id,
          external_url: result.url,
          published_at: now,
          account_id: account.id,
          last_error: null,
          next_attempt_at: null,
          locked_at: null,
          updated_at: now,
        },
        { id: t.id, status: "publishing" },
      ));
      await this.audit.record({
        caller: null,
        collection: "social",
        documentId: `post:${t.post_id}`,
        action: "publish",
        changes: { [t.network]: ["publishing", "published"] },
        message: `Publié sur ${label} : « ${postTitle} »${result.url ? ` (${result.url})` : ""}`,
      });
    } catch (e) {
      await this.failed(t, e, account, postTitle);
    }
    await this.social.refreshPostStatus(t.post_id).catch((e: Error) => this.logger.warn(`statut du post ${t.post_id} non recalculé : ${scrub(e.message)}`));
  }

  /** Échec : nouvel essai avec délai croissant, sauf jeton expiré ou permission manquante. */
  private async failed(t: TargetRow, error: unknown, account: AccountRow | null, postTitle: string) {
    const label = NETWORK_LABELS[t.network];
    const ge = error instanceof GraphError ? error : new GraphError("transient", `Erreur inattendue : ${scrub((error as Error)?.message)}`);
    const message = scrub(ge.message, 500);
    const now = this.now();
    if (ge.kind === "auth" && account) {
      await this.social.setAccountStatus(account.id, "expired", message);
      await this.audit.record({
        caller: null,
        collection: "social",
        documentId: `account:${account.id}`,
        action: "update",
        changes: { status: [account.status, "expired"] },
        message: `Compte ${label} expiré ou révoqué : ${account.name}`,
      });
    }
    const delay = ge.kind === "auth" || ge.kind === "permission" ? null : retryDelay(t.attempts);
    const nowDate = new Date(now);
    if (delay !== null) {
      const next = new Date(now + delay);
      await run(this.db, updateSql(
        "social_post_targets",
        { status: "scheduled", next_attempt_at: next, last_error: message, locked_at: null, updated_at: nowDate },
        { id: t.id, status: "publishing" },
      ));
      await this.audit.record({
        caller: null,
        collection: "social",
        documentId: `post:${t.post_id}`,
        action: "retry",
        message: `${label} : échec de la tentative ${t.attempts} pour « ${postTitle} », nouvel essai à ${next.toISOString()} — ${message}`,
      });
    } else {
      await run(this.db, updateSql(
        "social_post_targets",
        { status: "failed", next_attempt_at: null, last_error: message, locked_at: null, updated_at: nowDate },
        { id: t.id, status: "publishing" },
      ));
      await this.audit.record({
        caller: null,
        collection: "social",
        documentId: `post:${t.post_id}`,
        action: "fail",
        changes: { [t.network]: ["publishing", "failed"] },
        message: `${label} : publication de « ${postTitle} » en échec après ${t.attempts} tentative(s) — ${message}`,
      });
    }
  }

  /* ── Métriques ────────────────────────────────────────────────────── */

  async collectMetrics(): Promise<number> {
    const since = new Date(this.now() - METRICS_WINDOW_MS);
    const targets = await run<TargetRow>(this.db, selectSql("social_post_targets", {
      status: "published",
      mode: "auto",
      published_at: { op: ">=", value: since },
    }));
    if (!targets.length) return 0;
    const version = await this.social.graphVersion();
    const dead = new Set<string>();
    let saved = 0;
    for (const t of targets) {
      if (!t.external_post_id || (t.network !== "facebook" && t.network !== "instagram")) continue;
      const account = await this.account(t);
      if (!account || dead.has(account.id)) continue;
      let m: PostMetrics;
      try {
        const token = this.social.tokenOf(account);
        m = t.network === "facebook"
          ? await this.graph.facebookMetrics(version, t.external_post_id, token)
          : await this.graph.instagramMetrics(version, t.external_post_id, token);
      } catch (e) {
        if (e instanceof GraphError && e.kind === "auth") {
          dead.add(account.id);
          await this.social.setAccountStatus(account.id, "expired", scrub(e.message, 500));
        } else {
          this.logger.warn(`métriques ${t.network} ${t.id} : ${scrub((e as Error).message)}`);
        }
        continue;
      }
      await run(this.db, insertSql("social_metrics", { target_id: t.id, fetched_at: new Date(this.now()), ...m }));
      saved++;
    }
    return saved;
  }

  /* ── Jetons ───────────────────────────────────────────────────────── */

  async checkTokens(): Promise<void> {
    const app = await this.social.metaApp();
    if (!app) return;
    const accounts = (await this.social.accountRows()).filter((a) => a.status === "connected" && a.token_enc);
    for (const a of accounts) {
      const now = new Date(this.now());
      try {
        const info = await this.graph.debugToken(app, this.social.tokenOf(a));
        if (!info.isValid) {
          await this.social.setAccountStatus(a.id, "expired", "Jeton expiré ou révoqué : reconnectez le compte.", { checked_at: now });
          await this.audit.record({
            caller: null,
            collection: "social",
            documentId: `account:${a.id}`,
            action: "update",
            changes: { status: ["connected", "expired"] },
            message: `Compte ${NETWORK_LABELS[a.network]} expiré : ${a.name}`,
          });
        } else {
          await run(this.db, updateSql(
            "social_accounts",
            { token_expires_at: info.expiresAt, scopes: info.scopes.length ? info.scopes : a.scopes, checked_at: now, last_error: null, updated_at: now },
            { id: a.id },
          ));
        }
      } catch (e) {
        if (e instanceof GraphError && e.kind === "auth") {
          await this.social.setAccountStatus(a.id, "expired", scrub(e.message, 500), { checked_at: now });
        } else {
          this.logger.warn(`vérification du jeton ${a.network} impossible : ${scrub((e as Error).message)}`);
        }
      }
    }
  }
}

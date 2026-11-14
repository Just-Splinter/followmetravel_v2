import { BeforeApplicationShutdown, Injectable, Logger, OnApplicationBootstrap, Optional } from "@nestjs/common";
import { AuditService } from "../audit/audit.service";
import { DbService } from "../db/db.service";
import { PushService } from "../push/push.service";
import { GraphError, MetaGraphClient, type PostMetrics } from "./meta.graph";
import { PostizClient, type PostizConfig, type PostizPost } from "./postiz.client";
import { DAY_MS, NETWORK_LABELS, followDelay, isVideoUrl, postizSettings, retryDelay, scrub, tiktokOptionsOf, type Provider } from "./social.core";
import { INBOX_NOTICE, SocialService, TIKTOK_REFRESH_AHEAD_MS, type AccountRow, type PostRow, type TargetRow } from "./social.service";
import { insertSql, run, selectSql, updateSql } from "./social.sql";
import { TikTokClient, TikTokError, failReasonError, type DirectPostInfo, type StatusResult } from "./tiktok.client";

export const TICK_MS = 60_000;
export const METRICS_EVERY_MS = 6 * 60 * 60_000;
export const TOKENS_EVERY_MS = DAY_MS;
/** Cible restée « publishing » plus longtemps (sans suivi en cours) : processus interrompu. */
export const STALE_PUBLISHING_MS = 10 * 60_000;
export const METRICS_WINDOW_MS = 30 * DAY_MS;
const BATCH = 10;
/** Couverture du Reel : image prise à 1,5 s (scène d'ouverture, titre affiché). */
export const REEL_THUMB_OFFSET_MS = 1500;
/** Suivi d'un envoi TikTok en traitement : au-delà, échec « à vérifier » (jamais renvoyé : pas de doublon). */
export const TIKTOK_PROCESSING_MAX_MS = 60 * 60_000;
/** Brouillon dans l'app TikTok : suivi (publication depuis l'app) pendant 48 h. */
export const INBOX_FOLLOW_MS = 48 * 60 * 60_000;
/** Post Postiz encore en file : au-delà, échec « à vérifier dans Postiz ». */
export const POSTIZ_FOLLOW_MAX_MS = 6 * 60 * 60_000;
/** Postiz limite les requêtes : contrôles espacés d'au moins 2 min. */
const POSTIZ_MIN_DELAY_MS = 2 * 60_000;
/** Métriques Postiz : appels limités par collecte (limite de requêtes Postiz). */
const POSTIZ_METRICS_PER_RUN = 10;

export const INTERRUPTED_MESSAGE =
  "Publication interrompue (redémarrage de l'API) : vérifiez sur le réseau si le post est en ligne, puis marquez-le publié ou relancez la validation.";
export const INBOX_CAPTION_NOTE = "TikTok ne transmet pas la légende en mode brouillon : copiez-la depuis l'export dans l'app.";
export const UNAUDITED_NOTICE = "Application TikTok non auditée : vidéo publiée en privé (« Moi uniquement »). Demandez l'audit TikTok pour publier en public.";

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
 * Résultat d'un envoi :
 *  - published : en ligne ;
 *  - pending : accepté par le fournisseur (publish_id posé), statut suivi ;
 *  - inbox : brouillon déposé dans l'app TikTok (à finaliser par l'utilisateur).
 */
type Outcome =
  | { kind: "published"; id: string | null; url: string | null; notice?: string | null; publishId?: string | null }
  | { kind: "pending"; publishId: string; notice?: string | null }
  | { kind: "inbox"; publishId: string | null; notice: string; follow: boolean };

/**
 * Planificateur interne (replicas = 1) : toutes les 60 s, rafraîchit les
 * jetons TikTok qui vont expirer, publie les cibles automatiques arrivées à
 * échéance, suit les envois acceptés (TikTok, Postiz) et lance à l'heure
 * réglée la proposition hebdomadaire de l'Agent Réseaux (onTick) ; toutes les 6 h,
 * collecte les métriques des posts publiés depuis moins de 30 jours ; une
 * fois par jour, vérifie les jetons Meta. Une seule exécution à la fois dans
 * le processus, et les verrous SQL protègent d'un second processus (pendant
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
  /** TikTok : contrôles du statut juste après l'envoi (ensuite : suivi par le planificateur). */
  tiktokInlinePollMs = [2_000, 3_000, 5_000, 10_000];

  constructor(
    private readonly db: DbService,
    private readonly social: SocialService,
    private readonly graph: MetaGraphClient,
    private readonly audit: AuditService,
    private readonly tiktok: TikTokClient,
    private readonly postiz: PostizClient,
    /** Alertes push de l'équipe (publication en échec) — facultatif, jamais bloquant. */
    @Optional() private readonly push?: PushService,
  ) {}

  /**
   * Appelé à chaque passage : branché par SocialAgentService (lancement
   * automatique hebdomadaire de l'Agent Réseaux, verrou SQL par semaine).
   * Ne lève jamais, n'attend pas la fin de l'exécution lancée.
   */
  onTick: () => Promise<unknown> = async () => null;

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
        await this.refreshTikTokTokens();
        do {
          this.again = false;
          await this.recoverInterrupted();
          await this.publishDue();
        } while (this.again);
        await this.followUp();
        // Agent Réseaux : proposition automatique de la semaine (lancée sans attendre ; verrou SQL par semaine).
        await this.onTick();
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

  /**
   * Cible restée « publishing » (processus arrêté en pleine publication) :
   * échec, jamais republiée d'office. Les envois acceptés (publish_id posé)
   * sont suivis, pas récupérés ici.
   */
  async recoverInterrupted() {
    const now = new Date(this.now());
    const rows = await run<TargetRow>(this.db, updateSql(
      "social_post_targets",
      { status: "failed", last_error: INTERRUPTED_MESSAGE, locked_at: null, updated_at: now },
      { status: "publishing", publish_id: null, locked_at: { op: "<", value: new Date(now.getTime() - STALE_PUBLISHING_MS) } },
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

  /** Fournisseur figé à la validation (anciennes cibles automatiques : directes). */
  private providerOf(t: TargetRow): Provider {
    return t.provider === "postiz" ? "postiz" : "direct";
  }

  /** Publie une cible déjà verrouillée (status « publishing », attempts incrémenté). */
  async publishTarget(t: TargetRow): Promise<void> {
    const label = NETWORK_LABELS[t.network];
    let account: AccountRow | null = null;
    let postTitle = t.post_id;
    try {
      const post = await this.social.postRow(t.post_id);
      postTitle = post.title;
      let outcome: Outcome;
      if (this.providerOf(t) === "postiz") {
        outcome = await this.viaPostiz(t, post);
      } else {
        account = await this.account(t);
        if (!account) throw new GraphError("auth", `Aucun compte ${label} connecté : connectez-le dans Réseaux → Connexions, ou publiez à la main.`);
        outcome = t.network === "tiktok" ? await this.viaTikTok(t, post, account) : await this.viaMeta(t, post, account);
      }
      await this.settle(t, outcome, account, postTitle, "publishing");
    } catch (e) {
      await this.failed(t, e, account, postTitle);
    }
    await this.social.refreshPostStatus(t.post_id).catch((e: Error) => this.logger.warn(`statut du post ${t.post_id} non recalculé : ${scrub(e.message)}`));
  }

  private async viaMeta(t: TargetRow, post: PostRow, account: AccountRow): Promise<Outcome> {
    const label = NETWORK_LABELS[t.network];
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
      throw new GraphError("permission", `${label} : publication directe indisponible (choisissez Postiz ou « à la main »).`);
    }
    return { kind: "published", id: result.id, url: result.url };
  }

  /* ── TikTok (Content Posting API, envoi FILE_UPLOAD) ──────────────── */

  /**
   * - mode « inbox » : init inbox → envoi par morceaux → statut
   *   SEND_TO_USER_INBOX → cible « sent_to_inbox » (l'utilisateur finalise
   *   dans l'app ; publication détectée ensuite par le suivi) ;
   * - mode « direct » : creator_info à jour (visibilités, interactions,
   *   durée max) → init direct → envoi → statut jusqu'à PUBLISH_COMPLETE.
   *   Application non auditée : visibilité forcée SELF_ONLY.
   */
  private async viaTikTok(t: TargetRow, post: PostRow, account: AccountRow): Promise<Outcome> {
    const media = post.media ?? [];
    const video = media.length === 1 && isVideoUrl(media[0]) ? media[0] : null;
    if (!video) throw new GraphError("rejected", "TikTok : une vidéo créée dans Réseaux (bouton « Créer une vidéo ») est obligatoire.");
    const prefs = await this.social.tiktokPrefs();
    const scopes = account.scopes ?? [];
    const token = await this.social.tiktokToken(account);

    if (prefs.mode === "inbox") {
      if (scopes.length && !scopes.includes("video.upload")) {
        throw new GraphError("permission", "TikTok : autorisation video.upload manquante — reconnectez TikTok en acceptant toutes les autorisations.");
      }
      const file = await this.social.mediaFile(video);
      const init = await this.tiktok.initInbox(token, file.buffer.length);
      await this.tiktok.upload(init.uploadUrl, file.buffer);
      return this.afterUpload(t, account, token, init.publishId, null);
    }

    if (scopes.length && !scopes.includes("video.publish")) {
      throw new GraphError("permission", "TikTok : autorisation video.publish manquante — reconnectez TikTok en acceptant toutes les autorisations.");
    }
    const creator = await this.social.creatorInfoFor(account, true);
    const duration = await this.social.videoDuration(video);
    if (creator.maxVideoPostDurationSec && duration && duration > creator.maxVideoPostDurationSec) {
      throw new GraphError("rejected", `TikTok : vidéo de ${Math.round(duration)} s, ce compte accepte ${creator.maxVideoPostDurationSec} s au plus.`);
    }
    const o = tiktokOptionsOf(t.options);
    let notice: string | null = null;
    let privacy = o.privacyLevel;
    if (!prefs.audited) {
      if (o.brandContentToggle) throw new GraphError("rejected", "TikTok : application non auditée — publication privée uniquement, incompatible avec un « contenu de marque ».");
      privacy = "SELF_ONLY";
      notice = UNAUDITED_NOTICE;
    }
    if (!privacy) throw new GraphError("rejected", "TikTok : choisissez la visibilité de la vidéo dans l'éditeur (aucune valeur par défaut — exigence TikTok).");
    if (creator.privacyLevelOptions.length && !creator.privacyLevelOptions.includes(privacy)) {
      throw new GraphError("rejected", `TikTok : la visibilité « ${privacy} » n'est pas proposée pour ce compte (${creator.privacyLevelOptions.join(", ")}).`);
    }
    if (o.brandContentToggle && privacy === "SELF_ONLY") throw new GraphError("rejected", "TikTok : un contenu de marque ne peut pas être privé.");
    const info: DirectPostInfo = {
      title: t.caption,
      privacy_level: privacy,
      // Interaction désactivée dans les réglages du créateur : toujours désactivée.
      disable_comment: o.disableComment || creator.commentDisabled,
      disable_duet: o.disableDuet || creator.duetDisabled,
      disable_stitch: o.disableStitch || creator.stitchDisabled,
      brand_content_toggle: o.brandContentToggle,
      brand_organic_toggle: o.brandOrganicToggle,
      ...(o.videoCoverTimestampMs !== null ? { video_cover_timestamp_ms: o.videoCoverTimestampMs } : {}),
      ...(o.isAigc ? { is_aigc: true } : {}),
    };
    const file = await this.social.mediaFile(video);
    const init = await this.tiktok.initDirect(token, info, file.buffer.length);
    await this.tiktok.upload(init.uploadUrl, file.buffer);
    return this.afterUpload(t, account, token, init.publishId, notice);
  }

  /** Fichier reçu par TikTok : quelques contrôles rapides, puis suivi par le planificateur. */
  private async afterUpload(t: TargetRow, account: AccountRow, token: string, publishId: string, notice: string | null): Promise<Outcome> {
    for (const ms of this.tiktokInlinePollMs) {
      await this.tiktok.sleep(ms);
      let s: StatusResult;
      try {
        s = await this.tiktok.status(token, publishId);
      } catch (e) {
        // Fichier déjà envoyé : une erreur de lecture du statut ne doit jamais relancer l'envoi.
        this.logger.warn(`statut TikTok ${t.id} : ${scrub((e as Error).message)}`);
        break;
      }
      const out = this.tiktokOutcome(s, account, publishId, notice);
      if (out) return out;
    }
    return { kind: "pending", publishId, notice };
  }

  /** Statut TikTok → résultat (null : encore en traitement). FAILED : erreur classée. */
  private tiktokOutcome(s: StatusResult, account: AccountRow, publishId: string, notice: string | null): Outcome | null {
    if (s.status === "PUBLISH_COMPLETE") {
      const id = s.postIds[0] ?? null;
      const username = typeof account.meta?.username === "string" ? account.meta.username : null;
      return { kind: "published", id, url: id && username ? `https://www.tiktok.com/@${encodeURIComponent(username)}/video/${id}` : null, notice, publishId };
    }
    if (s.status === "SEND_TO_USER_INBOX") return { kind: "inbox", publishId, notice: `${INBOX_NOTICE} ${INBOX_CAPTION_NOTE}`, follow: true };
    if (s.status === "FAILED") throw failReasonError(s.failReason);
    return null;
  }

  /* ── Postiz ───────────────────────────────────────────────────────── */

  /**
   * Médias envoyés à Postiz (/upload, multipart, depuis MinIO), puis
   * POST /posts `type: "now"` : notre planificateur garde la main sur
   * l'heure, la validation humaine, l'annulation et les nouveaux essais ;
   * Postiz publie tout de suite et le statut est suivi (GET /posts).
   */
  private async viaPostiz(t: TargetRow, post: PostRow): Promise<Outcome> {
    const { cfg, integrationId, identifier } = await this.social.postizTargetFor(t.network);
    const prefs = await this.social.tiktokPrefs();
    const media = post.media ?? [];
    const o = tiktokOptionsOf(t.options);
    const image: Record<string, unknown>[] = [];
    for (const url of media) {
      const file = await this.social.mediaFile(url);
      const up = await this.postiz.upload(cfg, file);
      image.push({
        id: up.id,
        path: up.path,
        // Couverture : Instagram et TikTok (publication directe uniquement).
        ...(isVideoUrl(url) && t.network === "instagram" ? { thumbnailTimestamp: REEL_THUMB_OFFSET_MS } : {}),
        ...(isVideoUrl(url) && t.network === "tiktok" && prefs.mode === "direct" && o.videoCoverTimestampMs !== null ? { thumbnailTimestamp: o.videoCoverTimestampMs } : {}),
      });
    }
    const { link } = await this.social.exportTarget(t.id);
    const settings = postizSettings(identifier, { postTitle: post.title, options: t.options ?? {}, link, hasMedia: media.length > 0, tiktokMode: prefs.mode });
    const created = await this.postiz.createPost(cfg, {
      type: "now",
      date: new Date(this.now()).toISOString(),
      shortLink: false,
      tags: [],
      posts: [{ integration: { id: integrationId }, value: [{ content: t.caption, image }], settings }],
    });
    const postId = created[0]?.postId;
    if (!postId) throw new GraphError("invalid", "Postiz n'a pas renvoyé l'identifiant du post.");
    return { kind: "pending", publishId: postId };
  }

  /* ── Résultat d'un envoi ──────────────────────────────────────────── */

  private async settle(t: TargetRow, outcome: Outcome, account: AccountRow | null, postTitle: string, from: "publishing" | "sent_to_inbox") {
    const label = NETWORK_LABELS[t.network];
    const now = new Date(this.now());
    const via = this.providerOf(t) === "postiz" ? " via Postiz" : "";
    if (outcome.kind === "published") {
      const [row] = await run(this.db, updateSql(
        "social_post_targets",
        {
          status: "published",
          external_post_id: outcome.id,
          external_url: outcome.url,
          published_at: now,
          ...(account ? { account_id: account.id } : {}),
          ...(outcome.publishId ? { publish_id: outcome.publishId } : {}),
          notice: outcome.notice ?? null,
          last_error: null,
          next_attempt_at: null,
          locked_at: null,
          updated_at: now,
        },
        { id: t.id, status: from },
      ));
      if (!row) return;
      await this.audit.record({
        caller: null,
        collection: "social",
        documentId: `post:${t.post_id}`,
        action: "publish",
        changes: { [t.network]: [from, "published"] },
        message: `Publié sur ${label}${via} : « ${postTitle} »${outcome.url ? ` (${outcome.url})` : ""}${outcome.notice ? ` — ${outcome.notice}` : ""}`,
      });
      return;
    }
    if (outcome.kind === "pending") {
      await run(this.db, updateSql(
        "social_post_targets",
        {
          publish_id: outcome.publishId,
          sent_at: t.sent_at ?? now,
          notice: outcome.notice ?? null,
          next_attempt_at: new Date(now.getTime() + this.nextDelay(t, 0)),
          ...(account ? { account_id: account.id } : {}),
          last_error: null,
          updated_at: now,
        },
        { id: t.id, status: "publishing" },
      ));
      return;
    }
    const [row] = await run(this.db, updateSql(
      "social_post_targets",
      {
        status: "sent_to_inbox",
        publish_id: outcome.publishId,
        sent_at: now,
        notice: outcome.notice,
        next_attempt_at: outcome.follow ? new Date(now.getTime() + 15 * 60_000) : null,
        ...(account ? { account_id: account.id } : {}),
        last_error: null,
        locked_at: null,
        updated_at: now,
      },
      { id: t.id, status: from },
    ));
    if (!row) return;
    await this.audit.record({
      caller: null,
      collection: "social",
      documentId: `post:${t.post_id}`,
      action: "publish",
      changes: { [t.network]: [from, "sent_to_inbox"] },
      message: `${label}${via} : brouillon envoyé dans l'app TikTok pour « ${postTitle} » — à publier depuis l'app`,
    });
  }

  private nextDelay(t: TargetRow, elapsed: number): number {
    return this.providerOf(t) === "postiz" ? Math.max(POSTIZ_MIN_DELAY_MS, Math.round(elapsed / 2)) : followDelay(elapsed);
  }

  /* ── Suivi des envois acceptés ────────────────────────────────────── */

  /**
   * Envois acceptés (publish_id posé) dont le contrôle est dû : statut lu
   * chez TikTok ou Postiz (un seul appel Postiz pour tous). Jamais de nouvel
   * envoi tant que le fournisseur n'a pas signalé d'échec (pas de doublon).
   */
  async followUp(): Promise<number> {
    const now = this.now();
    const due = await run<TargetRow>(this.db, selectSql("social_post_targets", {
      status: ["publishing", "sent_to_inbox"],
      publish_id: { op: "<>", value: "" },
      next_attempt_at: { op: "<=", value: new Date(now) },
    }));
    const mine: TargetRow[] = [];
    for (const t of due) {
      // Verrou : un seul processus traite ce contrôle.
      const [row] = await run<TargetRow>(this.db, updateSql(
        "social_post_targets",
        { next_attempt_at: new Date(now + 5 * 60_000) },
        { id: t.id, status: t.status, next_attempt_at: t.next_attempt_at },
      ));
      if (row) mine.push({ ...t, next_attempt_at: row.next_attempt_at });
    }
    if (!mine.length) return 0;

    const postizTargets = mine.filter((t) => this.providerOf(t) === "postiz");
    let postizPosts: PostizPost[] | null = null;
    let postizCfg: PostizConfig | null = null;
    if (postizTargets.length) {
      try {
        postizCfg = await this.social.postizConfig();
        if (postizCfg) {
          const from = new Date(Math.min(...postizTargets.map((t) => new Date(t.sent_at ?? now).getTime())) - DAY_MS);
          postizPosts = await this.postiz.listPosts(postizCfg, from, new Date(now + DAY_MS));
        }
      } catch (e) {
        this.logger.warn(`suivi Postiz : ${scrub((e as Error).message)}`);
      }
    }

    for (const t of mine) {
      try {
        if (this.providerOf(t) === "postiz") await this.followPostiz(t, postizPosts);
        else await this.followTikTok(t);
      } catch (e) {
        this.logger.warn(`suivi ${t.network} ${t.id} : ${scrub((e as Error).message)}`);
      }
      await this.social.refreshPostStatus(t.post_id).catch(() => {});
    }
    return mine.length;
  }

  private async later(t: TargetRow) {
    const now = this.now();
    const elapsed = now - new Date(t.sent_at ?? now).getTime();
    await run(this.db, updateSql("social_post_targets", { next_attempt_at: new Date(now + this.nextDelay(t, elapsed)), updated_at: new Date(now) }, { id: t.id, status: t.status }));
  }

  private async giveUp(t: TargetRow, message: string) {
    const now = new Date(this.now());
    const title = (await this.social.postRow(t.post_id).catch(() => null))?.title ?? t.post_id;
    const [row] = await run(this.db, updateSql(
      "social_post_targets",
      { status: "failed", next_attempt_at: null, last_error: message, locked_at: null, updated_at: now },
      { id: t.id, status: t.status },
    ));
    if (!row) return;
    await this.audit.record({
      caller: null,
      collection: "social",
      documentId: `post:${t.post_id}`,
      action: "fail",
      changes: { [t.network]: [t.status, "failed"] },
      message: `${NETWORK_LABELS[t.network]} : « ${title} » — ${message}`,
    });
    void this.push?.notifyStaff("social_publish_failed", { postId: t.post_id, postTitle: title, network: NETWORK_LABELS[t.network], dedupeKey: `social-failed:${t.id}:${t.attempts ?? 0}` });
  }

  private async followTikTok(t: TargetRow) {
    const account = await this.account(t);
    if (!account) {
      if (t.status === "publishing") await this.giveUp(t, "Compte TikTok déconnecté pendant la publication : vérifiez dans l'app TikTok, puis marquez le post publié.");
      else await run(this.db, updateSql("social_post_targets", { next_attempt_at: null }, { id: t.id, status: t.status }));
      return;
    }
    const elapsed = this.now() - new Date(t.sent_at ?? this.now()).getTime();
    const title = (await this.social.postRow(t.post_id)).title;
    let s: StatusResult;
    try {
      s = await this.tiktok.status(await this.social.tiktokToken(account), String(t.publish_id));
    } catch (e) {
      if (e instanceof GraphError && e.kind === "auth") await this.social.setAccountStatus(account.id, "expired", scrub(e.message, 500));
      throw e instanceof GraphError ? e : new TikTokError("transient", scrub((e as Error)?.message));
    }
    let out: Outcome | null;
    try {
      out = this.tiktokOutcome(s, account, String(t.publish_id), t.notice ?? null);
    } catch (e) {
      // FAILED signalé par TikTok.
      if (t.status === "publishing") await this.failed(t, e, account, title);
      else await this.giveUp(t, `Brouillon TikTok abandonné : ${scrub((e as Error).message, 300)}`);
      return;
    }
    if (out?.kind === "published") return this.settle(t, out, account, title, t.status as "publishing" | "sent_to_inbox");
    if (out?.kind === "inbox" && t.status === "publishing") return this.settle(t, out, account, title, "publishing");
    // Toujours en traitement (ou toujours dans la boîte de réception).
    if (t.status === "publishing" && elapsed > TIKTOK_PROCESSING_MAX_MS) {
      return this.giveUp(t, "TikTok traite encore la vidéo après 1 h : vérifiez dans l'app TikTok, puis marquez le post publié (aucun nouvel envoi, pour éviter un doublon).");
    }
    if (t.status === "sent_to_inbox" && elapsed > INBOX_FOLLOW_MS) {
      await run(this.db, updateSql("social_post_targets", { next_attempt_at: null, updated_at: new Date(this.now()) }, { id: t.id, status: t.status }));
      return;
    }
    await this.later(t);
  }

  private async followPostiz(t: TargetRow, posts: PostizPost[] | null) {
    if (!posts) return this.later(t); // Postiz injoignable : plus tard
    const title = (await this.social.postRow(t.post_id)).title;
    const p = posts.find((x) => x.id === t.publish_id);
    const elapsed = this.now() - new Date(t.sent_at ?? this.now()).getTime();
    if (p?.state === "PUBLISHED") {
      const prefs = await this.social.tiktokPrefs();
      // TikTok « UPLOAD » : Postiz l'annonce publié, mais c'est un brouillon dans l'app.
      if (t.network === "tiktok" && prefs.mode === "inbox") {
        return this.settle(t, { kind: "inbox", publishId: t.publish_id ?? null, notice: `${INBOX_NOTICE} Envoyé via Postiz : à publier dans les 24 h, sinon TikTok l'efface.`, follow: false }, null, title, "publishing");
      }
      return this.settle(t, { kind: "published", id: t.publish_id ?? null, url: p.releaseURL }, null, title, "publishing");
    }
    if (p?.state === "ERROR") {
      return this.failed(t, new GraphError("invalid", `Postiz : la plateforme a refusé le post${p.error ? ` (${scrub(p.error, 240)})` : ""}.`), null, title);
    }
    if (elapsed > POSTIZ_FOLLOW_MAX_MS) {
      return this.giveUp(t, "Postiz n'a pas confirmé la publication après 6 h : vérifiez dans Postiz, puis marquez le post publié.");
    }
    await this.later(t);
  }

  /** Échec : nouvel essai avec délai croissant, sauf jeton expiré, permission manquante ou refus définitif. */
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
    const delay = ["auth", "permission", "rejected"].includes(ge.kind) ? null : retryDelay(t.attempts);
    const nowDate = new Date(now);
    if (delay !== null) {
      const next = new Date(now + delay);
      await run(this.db, updateSql(
        "social_post_targets",
        { status: "scheduled", next_attempt_at: next, last_error: message, locked_at: null, publish_id: null, sent_at: null, updated_at: nowDate },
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
        { status: "failed", next_attempt_at: null, last_error: message, locked_at: null, publish_id: null, updated_at: nowDate },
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
      void this.push?.notifyStaff("social_publish_failed", { postId: t.post_id, postTitle, network: label, dedupeKey: `social-failed:${t.id}:${t.attempts ?? 0}` });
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
    const dead = new Set<string>();
    let saved = 0;
    const save = async (t: TargetRow, m: PostMetrics) => {
      await run(this.db, insertSql("social_metrics", { target_id: t.id, fetched_at: new Date(this.now()), ...m }));
      saved++;
    };

    // Meta (publication directe).
    const meta = targets.filter((t) => this.providerOf(t) === "direct" && t.external_post_id && (t.network === "facebook" || t.network === "instagram"));
    const version = meta.length ? await this.social.graphVersion() : "";
    for (const t of meta) {
      const account = await this.account(t);
      if (!account || dead.has(account.id)) continue;
      let m: PostMetrics;
      try {
        const token = this.social.tokenOf(account);
        m = t.network === "facebook"
          ? await this.graph.facebookMetrics(version, t.external_post_id!, token)
          : await this.graph.instagramMetrics(version, t.external_post_id!, token);
      } catch (e) {
        if (e instanceof GraphError && e.kind === "auth") {
          dead.add(account.id);
          await this.social.setAccountStatus(account.id, "expired", scrub(e.message, 500));
        } else {
          this.logger.warn(`métriques ${t.network} ${t.id} : ${scrub((e as Error).message)}`);
        }
        continue;
      }
      await save(t, m);
    }

    // TikTok (publication directe) : scope video.list facultatif ; identifiant de vidéo
    // connu seulement une fois la vidéo publique et modérée (relu via le statut).
    const tiktok = targets.filter((t) => this.providerOf(t) === "direct" && t.network === "tiktok");
    if (tiktok.length) {
      const account = await this.social.connectedAccount("tiktok");
      if (account) {
        try {
          const token = await this.social.tiktokToken(account);
          for (const t of tiktok.filter((x) => !x.external_post_id && x.publish_id)) {
            const s = await this.tiktok.status(token, t.publish_id!).catch(() => null);
            const id = s?.postIds[0];
            if (!id) continue;
            const username = typeof account.meta?.username === "string" ? account.meta.username : null;
            t.external_post_id = id;
            await run(this.db, updateSql("social_post_targets", {
              external_post_id: id,
              ...(username && !t.external_url ? { external_url: `https://www.tiktok.com/@${encodeURIComponent(username)}/video/${id}` } : {}),
            }, { id: t.id }));
          }
          if ((account.scopes ?? []).includes("video.list")) {
            const withId = tiktok.filter((t) => t.external_post_id);
            const metrics = withId.length ? await this.tiktok.videoMetrics(token, withId.map((t) => t.external_post_id!)) : new Map();
            for (const t of withId) {
              const m = metrics.get(t.external_post_id!);
              if (m) await save(t, m);
            }
          }
        } catch (e) {
          if (e instanceof GraphError && e.kind === "auth") await this.social.setAccountStatus(account.id, "expired", scrub(e.message, 500));
          else this.logger.warn(`métriques TikTok : ${scrub((e as Error).message)}`);
        }
      }
    }

    // Postiz : analytics par post, en nombre limité (limite de requêtes).
    const viaPostiz = targets.filter((t) => this.providerOf(t) === "postiz" && t.publish_id).slice(0, POSTIZ_METRICS_PER_RUN);
    if (viaPostiz.length) {
      const cfg = await this.social.postizConfig();
      for (const t of cfg ? viaPostiz : []) {
        try {
          const m = await this.postiz.postMetrics(cfg!, t.publish_id!, 30);
          if (Object.values(m).some((v) => v !== null)) await save(t, m);
        } catch (e) {
          this.logger.warn(`métriques Postiz ${t.id} : ${scrub((e as Error).message)}`);
          if (e instanceof GraphError && (e.kind === "auth" || e.kind === "rate")) break;
        }
      }
    }
    return saved;
  }

  /* ── Jetons ───────────────────────────────────────────────────────── */

  /**
   * TikTok : jeton d'accès court (≈ 2 h) rafraîchi 30 min avant son
   * expiration ; refresh token renouvelé à chaque fois. Échec définitif :
   * compte « expired » (à reconnecter).
   */
  async refreshTikTokTokens(): Promise<number> {
    const soon = new Date(this.now() + TIKTOK_REFRESH_AHEAD_MS);
    const accounts = (await this.social.accountRows()).filter((a) =>
      a.network === "tiktok" && a.status === "connected" && a.token_enc && (!a.token_expires_at || new Date(a.token_expires_at) <= soon));
    let done = 0;
    for (const a of accounts) {
      try {
        if (await this.social.refreshTikTok(a)) done++;
      } catch (e) {
        this.logger.warn(`rafraîchissement du jeton TikTok impossible : ${scrub((e as Error).message)}`);
      }
    }
    return done;
  }

  /** Meta : validité quotidienne des jetons de Page (debug_token). */
  async checkTokens(): Promise<void> {
    const app = await this.social.metaApp();
    if (!app) return;
    const accounts = (await this.social.accountRows()).filter((a) => a.status === "connected" && a.token_enc && (a.network === "facebook" || a.network === "instagram"));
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

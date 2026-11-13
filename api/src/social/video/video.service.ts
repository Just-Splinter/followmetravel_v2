import { BeforeApplicationShutdown, Inject, Injectable, Logger, OnApplicationBootstrap } from "@nestjs/common";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AuditService } from "../../audit/audit.service";
import type { Caller } from "../../collections/policies";
import { DocumentsService } from "../../collections/documents.service";
import { ApiError, badRequest, notFound } from "../../common/errors";
import { uniqueId } from "../../common/ids";
import { Limiter } from "../../common/limiter";
import { CONFIG, type Config } from "../../config";
import { DbService } from "../../db/db.service";
import { SeoService } from "../../seo/seo.service";
import { StorageService } from "../../storage/storage.service";
import { mediaIdOf, normalizeLinkUrl, scrub } from "../social.core";
import { deleteSql, insertSql, run, selectSql, updateSql, type Queryable } from "../social.sql";
import { DIMENSIONS, VIDEO_LANGUAGES, prefillFromModel, validateVideoInput, type ArabicOverlay, type VideoLanguage, type VideoParams, type VideoStatus } from "./video.core";
import { RenderAbortedError, VideoRenderer, throwIfAborted } from "./video.renderer";

export const RENDER_TIMEOUT_MS = 5 * 60_000;
/** Rendus en attente ou en cours au plus (au-delà : 429). */
export const MAX_QUEUE = 5;
const MAX_IMAGE_BYTES = 25 * 1024 * 1024;
const MAX_AUDIO_BYTES = 15 * 1024 * 1024;
const PROGRESS_EVERY_MS = 1500;
const MAX_LIST = 50;

export const INTERRUPTED_VIDEO = "Rendu interrompu (redémarrage de l'API) : relancez la création de la vidéo.";

/** Requête de la base (marqueur reconnu par la base en mémoire des tests) : posts qui utilisent un média. */
export const USAGE_SQL = `/* social:video:usage */ SELECT id, title, status FROM social_posts WHERE $1 = ANY(media) AND status <> 'cancelled'`;

export interface VideoRow {
  id: string;
  post_id: string | null;
  status: VideoStatus;
  progress: number;
  engine: string;
  format: string;
  language: string;
  template: string;
  params: Partial<VideoParams>;
  video_url: string | null;
  thumbnail_url: string | null;
  duration: number | null;
  width: number | null;
  height: number | null;
  size_bytes: number | null;
  error: string | null;
  created_by: string | null;
  created_by_name: string | null;
  created_at: Date;
  started_at: Date | null;
  finished_at: Date | null;
  updated_at: Date;
}

const iso = (d: Date | null | undefined) => (d ? new Date(d).toISOString() : null);
const AUDIO_EXT: Record<string, string> = { "audio/mpeg": "mp3", "audio/mp4": "m4a", "audio/aac": "aac", "audio/wav": "wav" };
const parse = (raw: unknown): Record<string, any> => {
  try {
    return ((typeof raw === "string" ? JSON.parse(raw) : raw) as Record<string, any>) || {};
  } catch {
    return {};
  }
};

/**
 * Vidéos marketing (diaporamas) : file de rendus en mémoire, un rendu à la
 * fois (Limiter), suivi en base (social_videos), délai max 5 min, fichiers
 * temporaires sous /tmp toujours supprimés, résultat MP4 + vignette dans
 * MinIO. Photos et musique lues dans MinIO (réseau interne) après contrôle :
 * URL du stockage public (MEDIA_PUBLIC_URL) uniquement, comme les médias des posts.
 */
@Injectable()
export class VideoService implements OnApplicationBootstrap, BeforeApplicationShutdown {
  private readonly logger = new Logger(VideoService.name);
  private readonly limiter = new Limiter(1);
  private readonly jobs = new Map<string, { controller: AbortController; promise: Promise<void> }>();
  private readonly lastProgress = new Map<string, number>();
  /** Remplacés dans les tests. */
  tmpRoot = tmpdir();
  timeoutMs = RENDER_TIMEOUT_MS;
  now = () => Date.now();

  constructor(
    private readonly db: DbService,
    private readonly storage: StorageService,
    private readonly renderer: VideoRenderer,
    private readonly seo: SeoService,
    private readonly docs: DocumentsService,
    private readonly audit: AuditService,
    @Inject(CONFIG) private readonly config: Config,
  ) {}

  private get q(): Queryable {
    return this.db;
  }

  /** Rendus laissés en cours par un processus arrêté : échec (jamais relancés d'office : un rendu qui a fait tomber le pod recommencerait). */
  async onApplicationBootstrap() {
    try {
      await run(this.q, updateSql(
        "social_videos",
        { status: "failed", error: INTERRUPTED_VIDEO, finished_at: new Date(this.now()), updated_at: new Date(this.now()) },
        { status: ["queued", "rendering"] },
      ));
    } catch (e) {
      this.logger.warn(`reprise des rendus vidéo impossible : ${scrub((e as Error).message)}`);
    }
  }

  beforeApplicationShutdown() {
    for (const job of this.jobs.values()) job.controller.abort();
  }

  /** Tous les rendus en cours ou en attente terminés (tests). */
  async idle(): Promise<void> {
    while (this.jobs.size) await Promise.all([...this.jobs.values()].map((j) => j.promise));
  }

  /* ── Vues ─────────────────────────────────────────────────────────── */

  view(r: VideoRow) {
    const p = parse(r.params) as Partial<VideoParams>;
    return {
      id: r.id,
      postId: r.post_id,
      status: r.status,
      /** 0 à 100 (2 dès le début du rendu : jamais 1, lu comme une fraction par certains clients). */
      progress: r.progress,
      engine: r.engine,
      format: r.format,
      language: r.language,
      template: r.template,
      params: {
        engine: r.engine,
        format: r.format,
        language: r.language,
        template: r.template,
        images: p.images ?? [],
        texts: p.texts ?? null,
        durationPerImage: p.durationPerImage ?? null,
        musicUrl: p.musicUrl ?? null,
      },
      videoUrl: r.video_url,
      thumbnailUrl: r.thumbnail_url,
      /** Secondes. */
      duration: r.duration === null || r.duration === undefined ? null : Math.round(Number(r.duration) * 100) / 100,
      width: r.width,
      height: r.height,
      /** Octets. */
      size: r.size_bytes,
      error: r.error,
      createdBy: r.created_by,
      createdByName: r.created_by_name,
      createdAt: iso(r.created_at),
      startedAt: iso(r.started_at),
      finishedAt: iso(r.finished_at),
    };
  }

  private async row(id: string): Promise<VideoRow> {
    const [r] = await run<VideoRow>(this.q, selectSql("social_videos", { id: String(id ?? "") }));
    if (!r) throw notFound("social_video_not_found", "Vidéo introuvable.");
    return r;
  }

  async get(id: string) {
    return this.view(await this.row(id));
  }

  async list(postId?: string) {
    const where = postId ? { post_id: String(postId) } : {};
    const rows = await run<VideoRow>(this.q, selectSql("social_videos", where, { order: "created_at", desc: true, limit: MAX_LIST }));
    return { total: rows.length, videos: rows.map((r) => this.view(r)) };
  }

  /* ── Création ─────────────────────────────────────────────────────── */

  private async mimeOf(url: string): Promise<string> {
    const id = mediaIdOf(url, this.config.s3.publicUrl);
    if (!id) throw badRequest("Média hors du stockage du site.");
    try {
      const stat = await this.storage.stat(id);
      return String(stat.metaData?.["content-type"] ?? stat.metaData?.["Content-Type"] ?? "");
    } catch {
      throw badRequest(`Média introuvable dans le stockage : ${id.slice(0, 40)}`);
    }
  }

  /** POST /v1/social/videos → 202 { id, … } : rendu mis en file. */
  async create(body: unknown, caller: Caller) {
    const params = validateVideoInput(body, this.config.s3.publicUrl);
    if ("error" in params) throw badRequest(params.error);
    if (params.postId) {
      const [post] = await run(this.q, selectSql("social_posts", { id: params.postId }));
      if (!post) throw notFound("social_post_not_found", "Post introuvable.");
    }
    for (const url of new Set(params.images)) {
      if (!/^image\//.test(await this.mimeOf(url))) throw badRequest("Images : fichiers image attendus (JPEG, PNG, WebP, AVIF).");
    }
    if (params.musicUrl && !/^audio\//.test(await this.mimeOf(params.musicUrl))) throw badRequest("Musique : fichier audio attendu.");

    const active = await run(this.q, selectSql("social_videos", { status: ["queued", "rendering"] }));
    if (active.length >= MAX_QUEUE) {
      throw new ApiError(429, "social_video_queue_full", `${active.length} vidéos déjà en préparation : réessayez dans quelques minutes.`);
    }
    const id = uniqueId();
    const now = new Date(this.now());
    const { width, height } = DIMENSIONS[params.format];
    const [row] = await run<VideoRow>(this.q, insertSql("social_videos", {
      id,
      post_id: params.postId,
      status: "queued",
      progress: 0,
      engine: params.engine,
      format: params.format,
      language: params.language,
      template: params.template,
      params,
      width,
      height,
      created_by: caller.id,
      created_by_name: caller.name ?? null,
      created_at: now,
      updated_at: now,
    }));
    await this.audit.record({
      caller,
      collection: "social",
      documentId: `video:${id}`,
      action: "create",
      message: `Vidéo demandée : « ${params.texts.title} » (${params.format}, ${params.language}, ${params.images.length} images)`,
    });
    this.enqueue(id);
    return this.view(row);
  }

  private enqueue(id: string) {
    const controller = new AbortController();
    const promise = this.limiter
      .run(() => this.process(id, controller.signal))
      .catch((e: Error) => this.logger.error(`rendu vidéo ${id} : ${scrub(e.message)}`))
      .finally(() => {
        this.jobs.delete(id);
        this.lastProgress.delete(id);
      });
    this.jobs.set(id, { controller, promise });
  }

  private async setProgress(id: string, value: number) {
    const now = this.now();
    if (now - (this.lastProgress.get(id) ?? 0) < PROGRESS_EVERY_MS) return;
    this.lastProgress.set(id, now);
    await run(this.q, updateSql("social_videos", { progress: Math.max(2, Math.min(99, Math.round(value))), updated_at: new Date(now) }, { id, status: "rendering" })).catch(() => {});
  }

  /** Un rendu (appelé par la file, un à la fois). */
  async process(id: string, cancel: AbortSignal): Promise<void> {
    if (cancel.aborted) return;
    const now = () => new Date(this.now());
    const [started] = await run<VideoRow>(this.q, updateSql(
      "social_videos",
      { status: "rendering", progress: 2, started_at: now(), updated_at: now() },
      { id, status: "queued" },
    ));
    if (!started) return; // supprimée entre-temps
    // Interrompu par la suppression / l'arrêt de l'API (cancel) ou par le délai max.
    const abort = new AbortController();
    const onCancel = () => abort.abort(cancel.reason);
    cancel.addEventListener("abort", onCancel, { once: true });
    const timer = setTimeout(() => abort.abort(new DOMException("Délai dépassé", "TimeoutError")), this.timeoutMs);
    const signal = abort.signal;
    const uploaded: string[] = [];
    let dir: string | null = null;
    try {
      dir = await mkdtemp(join(this.tmpRoot, "fmt-video-"));
      const params = parse(started.params) as VideoParams;
      const images: Buffer[] = [];
      for (const url of params.images) {
        throwIfAborted(signal);
        const fileId = mediaIdOf(url, this.config.s3.publicUrl);
        if (!fileId) throw new Error("Image hors du stockage du site.");
        const { buffer, contentType } = await this.storage.getBuffer(fileId, MAX_IMAGE_BYTES);
        if (!/^image\//.test(contentType)) throw new Error("Une des images n'est pas un fichier image.");
        images.push(buffer);
      }
      let music: { buffer: Buffer; ext: string } | null = null;
      if (params.musicUrl) {
        const fileId = mediaIdOf(params.musicUrl, this.config.s3.publicUrl);
        if (!fileId) throw new Error("Musique hors du stockage du site.");
        const { buffer, contentType } = await this.storage.getBuffer(fileId, MAX_AUDIO_BYTES);
        if (!/^audio\//.test(contentType)) throw new Error("La musique n'est pas un fichier audio.");
        music = { buffer, ext: AUDIO_EXT[contentType] ?? "audio" };
      }
      await this.setProgress(id, 5);
      const result = await this.renderer.render({
        dir,
        params,
        images,
        music,
        signal,
        onProgress: (f) => void this.setProgress(id, 5 + f * 88),
      });
      images.length = 0;
      throwIfAborted(signal);
      const videoId = `video-${id}.mp4`;
      const thumbId = `video-${id}.jpg`;
      await this.storage.putFile(videoId, result.video, "video/mp4", `${id}.mp4`);
      uploaded.push(videoId);
      await this.storage.putFile(thumbId, result.thumbnail, "image/jpeg", `${id}.jpg`);
      uploaded.push(thumbId);
      const [done] = await run(this.q, updateSql(
        "social_videos",
        {
          status: "done",
          progress: 100,
          video_url: this.storage.publicUrl(videoId),
          thumbnail_url: this.storage.publicUrl(thumbId),
          duration: result.duration,
          width: result.width,
          height: result.height,
          size_bytes: result.size,
          error: null,
          finished_at: now(),
          updated_at: now(),
        },
        { id, status: "rendering" },
      ));
      if (!done) await this.removeObjects(uploaded); // supprimée pendant l'envoi
    } catch (e) {
      await this.removeObjects(uploaded);
      const message = e instanceof RenderAbortedError || (e as { status?: number })?.status ? (e as Error).message : `Rendu impossible : ${(e as Error)?.message ?? e}`;
      if (!(e instanceof RenderAbortedError && e.reason === "cancelled")) this.logger.warn(`rendu vidéo ${id} en échec : ${scrub(message)}`);
      await run(this.q, updateSql(
        "social_videos",
        { status: "failed", error: scrub(message, 500), finished_at: now(), updated_at: now() },
        { id, status: "rendering" },
      )).catch(() => {});
    } finally {
      clearTimeout(timer);
      cancel.removeEventListener("abort", onCancel);
      if (dir) await rm(dir, { recursive: true, force: true }).catch(() => {});
    }
  }

  private async removeObjects(ids: string[]) {
    for (const fileId of ids) await this.storage.remove(fileId).catch(() => {});
  }

  /* ── Suppression ──────────────────────────────────────────────────── */

  async remove(id: string, caller: Caller) {
    const r = await this.row(id);
    if (r.video_url) {
      const { rows } = await this.db.query<{ id: string; title: string; status: string }>(USAGE_SQL, [r.video_url]);
      if (rows.length) {
        throw new ApiError(409, "social_conflict", `Vidéo utilisée par le post « ${rows[0].title} » : retirez-la du post (ou annulez-le) avant de la supprimer.`);
      }
    }
    this.jobs.get(id)?.controller.abort();
    await run(this.q, deleteSql("social_videos", { id }));
    const objects = [r.video_url, r.thumbnail_url].map((u) => (u ? mediaIdOf(u, this.config.s3.publicUrl) : null)).filter((x): x is string => !!x);
    await this.removeObjects(objects);
    await this.audit.record({
      caller,
      collection: "social",
      documentId: `video:${id}`,
      action: "delete",
      message: `Vidéo supprimée : « ${parse(r.params)?.texts?.title ?? id} »`,
    });
    return { ok: true };
  }

  /* ── Pré-remplissage ──────────────────────────────────────────────── */

  /** POST /v1/social/videos/prefill { linkUrl, language? } → textes et photos depuis le catalogue réel. */
  async prefill(body: unknown) {
    const b = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
    const link = normalizeLinkUrl(b.linkUrl, this.config.seo.siteUrl);
    if (typeof link !== "string") throw badRequest(link.error);
    const language = (b.language ?? "fr") as VideoLanguage;
    if (!VIDEO_LANGUAGES.includes(language)) throw badRequest("Langue : fr ou ar.");
    let path = new URL(link).pathname;
    try {
      path = decodeURI(path);
    } catch {
      /* chemin laissé encodé */
    }
    const model = await this.seo.model();
    let ar: ArabicOverlay | null = null;
    const pkg = /^\/voyages\/([^/]+)/.exec(path);
    if (language === "ar" && pkg) ar = await this.arabicOf(decodeURIComponent(pkg[1]));
    const out = prefillFromModel(model, path, language, this.config.s3.publicUrl, ar);
    if (!out) {
      throw notFound("social_video_prefill_unknown", "Page non reconnue (fiche voyage, destination ou Omra publiée attendue) : saisissez les textes librement.");
    }
    return out;
  }

  /** Traductions arabes d'un package (data.i18n.ar), si l'équipe les a générées. */
  private async arabicOf(productId: string): Promise<ArabicOverlay | null> {
    try {
      const row = await this.docs.findRow("products", productId);
      const data = parse((row.data as Record<string, unknown>)?.data ?? row.data);
      const tr = data?.i18n?.ar;
      if (!tr || typeof tr !== "object") return null;
      const subtitle = [tr.durationLabel, tr.country].filter((x: unknown) => typeof x === "string" && x.trim()).join(" · ") || String(tr.tagline ?? "");
      return { title: typeof tr.destination === "string" ? tr.destination.trim() : undefined, subtitle: subtitle.trim() || undefined };
    } catch {
      return null;
    }
  }
}

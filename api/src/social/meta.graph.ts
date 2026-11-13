import { Injectable } from "@nestjs/common";
import { scrub } from "./social.core";

/**
 * Client de l'API Graph de Meta (Facebook + Instagram), sans dépendance.
 * Injectable et remplaçable : les tests bouchonnent `fetchImpl` et `sleep`,
 * aucun appel réel n'est fait hors production.
 *
 * Jetons : en en-tête Authorization (jamais dans une URL qu'un journal
 * pourrait recopier), sauf les échanges OAuth (/oauth/access_token) qui
 * exigent client_secret en paramètre — ces URL ne sont jamais journalisées.
 * Les erreurs ne recopient ni URL, ni jeton (voir scrub).
 */

export const GRAPH_HOST = "https://graph.facebook.com";
export const DIALOG_HOST = "https://www.facebook.com";
/** Envoi de vidéos de Page (POST /{page}/videos) : hôte vidéo de l'API Graph. */
export const GRAPH_VIDEO_HOST = "https://graph-video.facebook.com";
const TIMEOUT_MS = 20_000;

export const META_SCOPES = [
  "pages_show_list",
  "pages_read_engagement",
  "pages_manage_posts",
  "instagram_basic",
  "instagram_content_publish",
  "read_insights",
  "business_management",
];

export interface MetaApp {
  appId: string;
  appSecret: string;
  version: string;
}

/**
 * auth : jeton expiré / révoqué (codes 190, 102) → compte « expired », pas de nouvel essai.
 * permission : droit manquant (10, 200-299) → échec définitif.
 * rejected : contenu ou demande refusé pour de bon (TikTok : spam_risk,
 *   durée, format… ; Postiz : 400 / 404) → échec définitif.
 * rate / transient / invalid : nouvel essai.
 * Partagé par les clients Meta, TikTok et Postiz.
 */
export type GraphErrorKind = "auth" | "permission" | "rate" | "invalid" | "transient" | "rejected";

export class GraphError extends Error {
  constructor(
    readonly kind: GraphErrorKind,
    message: string,
    readonly status = 0,
    readonly code: number | null = null,
  ) {
    super(message);
    this.name = "GraphError";
  }
}

type Json = Record<string, any>;

/** Corps d'erreur Graph → erreur classée, message lisible (en français + celui de Meta, nettoyé). */
export function toGraphError(status: number, body: Json): GraphError {
  const err = body?.error ?? {};
  const code = Number.isFinite(Number(err.code)) ? Number(err.code) : null;
  const sub = Number(err.error_subcode) || null;
  const meta = scrub(err.error_user_msg || err.message || "", 220);
  const detail = meta ? ` (${meta})` : "";
  if (code === 190 || code === 102 || status === 401 || sub === 463 || sub === 460) {
    return new GraphError("auth", `Connexion Meta expirée ou révoquée : reconnectez le compte dans Réseaux → Connexions${detail}.`, status, code);
  }
  if (code === 10 || (code !== null && code >= 200 && code < 300) || status === 403) {
    return new GraphError("permission", `Permission Meta manquante pour cette action${detail}.`, status, code);
  }
  if (code === 4 || code === 17 || code === 32 || code === 613 || status === 429) {
    return new GraphError("rate", `Limite de requêtes Meta atteinte${detail}.`, status, code);
  }
  if (status >= 500 || code === 1 || code === 2) return new GraphError("transient", `Meta indisponible pour le moment${detail}.`, status, code);
  return new GraphError("invalid", `Meta a refusé la requête${detail}.`, status, code);
}

export interface MetaPage {
  id: string;
  name: string;
  accessToken: string;
  picture: string | null;
  tasks: string[];
  instagram: { id: string; username: string; picture: string | null } | null;
}

export interface TokenInfo {
  isValid: boolean;
  /** null : n'expire pas. */
  expiresAt: Date | null;
  scopes: string[];
}

export interface PublishResult {
  id: string;
  url: string | null;
}

export interface PostMetrics {
  impressions: number | null;
  reach: number | null;
  likes: number | null;
  comments: number | null;
  shares: number | null;
  saves: number | null;
  clicks: number | null;
}

export interface GraphCall {
  method: "GET" | "POST";
  path: string;
  query?: Record<string, string>;
  body?: Json;
  token?: string;
  /** Hôte (GRAPH_HOST par défaut). */
  host?: string;
}

@Injectable()
export class MetaGraphClient {
  /** Remplacés dans les tests. */
  fetchImpl: typeof fetch = (input, init) => fetch(input, init);
  sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
  /** Conteneur Instagram : essais de lecture du statut, et délai entre deux. */
  containerPolls = 6;
  containerPollMs = 3_000;
  /**
   * Conteneur Reels : traitement vidéo plus long, interrogé avec un délai
   * croissant (≈ 5 min au total) avant d'abandonner (nouvel essai plus tard).
   */
  videoPollDelaysMs = [5_000, 5_000, 10_000, 10_000, 15_000, 20_000, 25_000, 30_000, 30_000, 30_000, 40_000, 40_000, 40_000];

  /* ── Appel générique ──────────────────────────────────────────────── */

  async call<T = Json>(version: string, req: GraphCall): Promise<T> {
    const url = new URL(`${req.host ?? GRAPH_HOST}/${version}/${req.path.replace(/^\//, "")}`);
    for (const [k, v] of Object.entries(req.query ?? {})) url.searchParams.set(k, v);
    const headers: Record<string, string> = { Accept: "application/json" };
    if (req.token) headers.Authorization = `Bearer ${req.token}`;
    const init: RequestInit = { method: req.method, headers, signal: AbortSignal.timeout(TIMEOUT_MS) };
    if (req.body) {
      headers["Content-Type"] = "application/json";
      init.body = JSON.stringify(req.body);
    }
    let res: Response;
    try {
      res = await this.fetchImpl(url.toString(), init);
    } catch (e) {
      const name = (e as Error)?.name;
      const timedOut = name === "TimeoutError" || name === "AbortError";
      throw new GraphError("transient", timedOut ? "Meta n'a pas répondu à temps." : "Meta injoignable depuis l'API.");
    }
    const body = (await res.json().catch(() => ({}))) as Json;
    if (!res.ok || body?.error) throw toGraphError(res.status, body);
    return body as T;
  }

  /* ── Connexion (OAuth) ────────────────────────────────────────────── */

  authorizeUrl(app: Pick<MetaApp, "appId" | "version">, redirectUri: string, state: string): string {
    const url = new URL(`${DIALOG_HOST}/${app.version}/dialog/oauth`);
    url.search = new URLSearchParams({
      client_id: app.appId,
      redirect_uri: redirectUri,
      state,
      response_type: "code",
      scope: META_SCOPES.join(","),
    }).toString();
    return url.toString();
  }

  /** code → jeton utilisateur court → jeton utilisateur long (~60 jours). */
  async exchangeCode(app: MetaApp, code: string, redirectUri: string): Promise<{ token: string; expiresAt: Date | null }> {
    const short = await this.call<{ access_token?: string }>(app.version, {
      method: "GET",
      path: "oauth/access_token",
      query: { client_id: app.appId, client_secret: app.appSecret, redirect_uri: redirectUri, code },
    });
    if (!short.access_token) throw new GraphError("invalid", "Meta n'a pas renvoyé de jeton.");
    const long = await this.call<{ access_token?: string; expires_in?: number }>(app.version, {
      method: "GET",
      path: "oauth/access_token",
      query: { grant_type: "fb_exchange_token", client_id: app.appId, client_secret: app.appSecret, fb_exchange_token: short.access_token },
    });
    if (!long.access_token) throw new GraphError("invalid", "Meta n'a pas renvoyé de jeton longue durée.");
    const expiresIn = Number(long.expires_in) || 0;
    return { token: long.access_token, expiresAt: expiresIn > 0 ? new Date(Date.now() + expiresIn * 1000) : null };
  }

  /** Pages gérées par l'utilisateur, avec leur jeton de Page et le compte Instagram professionnel lié. */
  async pages(version: string, userToken: string): Promise<MetaPage[]> {
    const out: MetaPage[] = [];
    let after: string | undefined;
    for (let page = 0; page < 5; page++) {
      const res = await this.call<{ data?: Json[]; paging?: { cursors?: { after?: string }; next?: string } }>(version, {
        method: "GET",
        path: "me/accounts",
        token: userToken,
        query: {
          fields: "id,name,access_token,tasks,picture{url},instagram_business_account{id,username,profile_picture_url}",
          limit: "50",
          ...(after ? { after } : {}),
        },
      });
      for (const p of res.data ?? []) {
        if (!p?.id || !p?.access_token) continue;
        const ig = p.instagram_business_account;
        out.push({
          id: String(p.id),
          name: String(p.name ?? ""),
          accessToken: String(p.access_token),
          picture: p.picture?.data?.url ?? null,
          tasks: Array.isArray(p.tasks) ? p.tasks.map(String) : [],
          instagram: ig?.id ? { id: String(ig.id), username: String(ig.username ?? ""), picture: ig.profile_picture_url ?? null } : null,
        });
      }
      after = res.paging?.next ? res.paging?.cursors?.after : undefined;
      if (!after) break;
    }
    return out;
  }

  /** Validité et expiration d'un jeton (jeton d'application appId|appSecret). */
  async debugToken(app: MetaApp, token: string): Promise<TokenInfo> {
    const res = await this.call<{ data?: Json }>(app.version, {
      method: "GET",
      path: "debug_token",
      token: `${app.appId}|${app.appSecret}`,
      query: { input_token: token },
    });
    const d = res.data ?? {};
    const times = [Number(d.expires_at) || 0, Number(d.data_access_expires_at) || 0].filter((t) => t > 0);
    return {
      isValid: d.is_valid === true,
      expiresAt: times.length ? new Date(Math.min(...times) * 1000) : null,
      scopes: Array.isArray(d.scopes) ? d.scopes.map(String) : [],
    };
  }

  /* ── Publication Facebook ─────────────────────────────────────────── */

  /**
   * - sans image : POST /{page}/feed { message, link } ;
   * - une image : POST /{page}/photos { url, message, published: true } ;
   * - plusieurs : photos non publiées, puis POST /{page}/feed { message, attached_media }.
   */
  async publishFacebook(version: string, pageId: string, token: string, post: { message: string; imageUrls: string[]; link: string | null }): Promise<PublishResult> {
    const page = encodeURIComponent(pageId);
    let id: string;
    if (!post.imageUrls.length) {
      const res = await this.call<{ id?: string }>(version, {
        method: "POST",
        path: `${page}/feed`,
        token,
        body: { message: post.message, ...(post.link ? { link: post.link } : {}) },
      });
      id = String(res.id ?? "");
    } else if (post.imageUrls.length === 1) {
      const res = await this.call<{ id?: string; post_id?: string }>(version, {
        method: "POST",
        path: `${page}/photos`,
        token,
        body: { url: post.imageUrls[0], message: post.message, published: true },
      });
      id = String(res.post_id ?? res.id ?? "");
    } else {
      const media: string[] = [];
      for (const url of post.imageUrls) {
        const res = await this.call<{ id?: string }>(version, { method: "POST", path: `${page}/photos`, token, body: { url, published: false } });
        if (!res.id) throw new GraphError("invalid", "Meta n'a pas accepté une des photos.");
        media.push(String(res.id));
      }
      const res = await this.call<{ id?: string }>(version, {
        method: "POST",
        path: `${page}/feed`,
        token,
        body: { message: post.message, attached_media: media.map((media_fbid) => ({ media_fbid })) },
      });
      id = String(res.id ?? "");
    }
    if (!id) throw new GraphError("invalid", "Meta n'a pas renvoyé l'identifiant du post.");
    return { id, url: `https://www.facebook.com/${encodeURIComponent(id)}` };
  }

  /* ── Publication Instagram ────────────────────────────────────────── */

  /** Attend qu'un conteneur soit prêt (status_code FINISHED). Vidéo : délais croissants. */
  async waitContainer(version: string, containerId: string, token: string, kind: "image" | "video" = "image"): Promise<void> {
    const delays = kind === "video" ? this.videoPollDelaysMs : Array.from({ length: this.containerPolls }, () => this.containerPollMs);
    for (let i = 0; i < delays.length; i++) {
      const res = await this.call<{ status_code?: string; status?: string }>(version, {
        method: "GET",
        path: encodeURIComponent(containerId),
        token,
        query: { fields: "status_code,status" },
      });
      const code = String(res.status_code ?? "");
      if (code === "FINISHED" || code === "PUBLISHED") return;
      if (code === "ERROR" || code === "EXPIRED") {
        throw new GraphError(
          "invalid",
          kind === "video"
            ? `Instagram n'a pas pu traiter la vidéo (${scrub(res.status || code, 160)}) : MP4 H.264 public, 3 à 90 s, vertical 9:16 recommandé.`
            : `Instagram n'a pas pu traiter l'image (${scrub(res.status || code, 160)}) : JPEG public, ratio entre 4:5 et 1.91:1 attendu.`,
        );
      }
      await this.sleep(delays[i]);
    }
    throw new GraphError("transient", kind === "video" ? "Instagram traite encore la vidéo : nouvel essai plus tard." : "Instagram traite encore l'image : nouvel essai plus tard.");
  }

  /** Permalien d'un média publié ; une erreur ici ne doit surtout pas relancer la publication. */
  private async permalink(version: string, id: string, token: string): Promise<string | null> {
    try {
      const res = await this.call<{ permalink?: string }>(version, { method: "GET", path: encodeURIComponent(id), token, query: { fields: "permalink" } });
      return typeof res.permalink === "string" ? res.permalink : null;
    } catch {
      return null;
    }
  }

  /**
   * Reel : POST /{ig}/media { media_type: REELS, video_url, caption,
   * share_to_feed, thumb_offset } → statut FINISHED (délais croissants,
   * ≈ 5 min) → POST /{ig}/media_publish → permalien.
   */
  async publishInstagramReel(version: string, igUserId: string, token: string, post: { caption: string; videoUrl: string; thumbOffsetMs?: number }): Promise<PublishResult> {
    const ig = encodeURIComponent(igUserId);
    const res = await this.call<{ id?: string }>(version, {
      method: "POST",
      path: `${ig}/media`,
      token,
      body: {
        media_type: "REELS",
        video_url: post.videoUrl,
        caption: post.caption,
        share_to_feed: true,
        ...(post.thumbOffsetMs ? { thumb_offset: post.thumbOffsetMs } : {}),
      },
    });
    const creationId = String(res.id ?? "");
    if (!creationId) throw new GraphError("invalid", "Instagram n'a pas créé le conteneur du Reel.");
    await this.waitContainer(version, creationId, token, "video");
    const published = await this.call<{ id?: string }>(version, { method: "POST", path: `${ig}/media_publish`, token, body: { creation_id: creationId } });
    const id = String(published.id ?? "");
    if (!id) throw new GraphError("invalid", "Instagram n'a pas renvoyé l'identifiant du Reel.");
    return { id, url: await this.permalink(version, id, token) };
  }

  /**
   * Vidéo de Page Facebook : POST graph-video /{page}/videos { file_url,
   * description } (Facebook télécharge le MP4 depuis le stockage public).
   */
  async publishFacebookVideo(version: string, pageId: string, token: string, post: { description: string; videoUrl: string }): Promise<PublishResult> {
    const page = encodeURIComponent(pageId);
    const res = await this.call<{ id?: string }>(version, {
      method: "POST",
      host: GRAPH_VIDEO_HOST,
      path: `${page}/videos`,
      token,
      body: { file_url: post.videoUrl, description: post.description },
    });
    const id = String(res.id ?? "");
    if (!id) throw new GraphError("invalid", "Meta n'a pas renvoyé l'identifiant de la vidéo.");
    return { id, url: `https://www.facebook.com/${page}/videos/${encodeURIComponent(id)}` };
  }

  /**
   * - une image : POST /{ig}/media { image_url, caption } → statut FINISHED → POST /{ig}/media_publish ;
   * - plusieurs : un conteneur par image (is_carousel_item), puis
   *   POST /{ig}/media { media_type: CAROUSEL, children, caption } → statut → publication.
   */
  async publishInstagram(version: string, igUserId: string, token: string, post: { caption: string; imageUrls: string[] }): Promise<PublishResult> {
    const ig = encodeURIComponent(igUserId);
    if (!post.imageUrls.length) throw new GraphError("permission", "Instagram exige au moins une image.");
    let creationId: string;
    if (post.imageUrls.length === 1) {
      const res = await this.call<{ id?: string }>(version, {
        method: "POST",
        path: `${ig}/media`,
        token,
        body: { image_url: post.imageUrls[0], caption: post.caption },
      });
      creationId = String(res.id ?? "");
    } else {
      const children: string[] = [];
      for (const image_url of post.imageUrls.slice(0, 10)) {
        const res = await this.call<{ id?: string }>(version, { method: "POST", path: `${ig}/media`, token, body: { image_url, is_carousel_item: true } });
        if (!res.id) throw new GraphError("invalid", "Instagram n'a pas accepté une des images.");
        children.push(String(res.id));
      }
      for (const child of children) await this.waitContainer(version, child, token);
      const res = await this.call<{ id?: string }>(version, {
        method: "POST",
        path: `${ig}/media`,
        token,
        body: { media_type: "CAROUSEL", children: children.join(","), caption: post.caption },
      });
      creationId = String(res.id ?? "");
    }
    if (!creationId) throw new GraphError("invalid", "Instagram n'a pas créé le conteneur.");
    await this.waitContainer(version, creationId, token);
    const published = await this.call<{ id?: string }>(version, { method: "POST", path: `${ig}/media_publish`, token, body: { creation_id: creationId } });
    const id = String(published.id ?? "");
    if (!id) throw new GraphError("invalid", "Instagram n'a pas renvoyé l'identifiant du post.");
    // Publié : une erreur sur le permalien ne doit surtout pas relancer la publication.
    return { id, url: await this.permalink(version, id, token) };
  }

  /* ── Métriques ────────────────────────────────────────────────────── */

  /** Chaque mesure est facultative : Meta retire régulièrement des métriques, on garde ce qui répond. */
  async facebookMetrics(version: string, postId: string, token: string): Promise<PostMetrics> {
    const id = encodeURIComponent(postId);
    const m: PostMetrics = { impressions: null, reach: null, likes: null, comments: null, shares: null, saves: null, clicks: null };
    try {
      const res = await this.call<Json>(version, {
        method: "GET",
        path: id,
        token,
        query: { fields: "reactions.summary(total_count).limit(0),comments.summary(total_count).limit(0),shares" },
      });
      m.likes = numberOr(res.reactions?.summary?.total_count);
      m.comments = numberOr(res.comments?.summary?.total_count);
      m.shares = numberOr(res.shares?.count) ?? 0;
    } catch (e) {
      if (e instanceof GraphError && e.kind === "auth") throw e;
    }
    try {
      const res = await this.call<{ data?: Json[] }>(version, {
        method: "GET",
        path: `${id}/insights`,
        token,
        query: { metric: "post_impressions,post_impressions_unique,post_clicks" },
      });
      const v = insightValues(res.data);
      m.impressions = v.post_impressions ?? null;
      m.reach = v.post_impressions_unique ?? null;
      m.clicks = v.post_clicks ?? null;
    } catch (e) {
      if (e instanceof GraphError && e.kind === "auth") throw e;
    }
    return m;
  }

  async instagramMetrics(version: string, mediaId: string, token: string): Promise<PostMetrics> {
    const id = encodeURIComponent(mediaId);
    const m: PostMetrics = { impressions: null, reach: null, likes: null, comments: null, shares: null, saves: null, clicks: null };
    try {
      const res = await this.call<Json>(version, { method: "GET", path: id, token, query: { fields: "like_count,comments_count" } });
      m.likes = numberOr(res.like_count);
      m.comments = numberOr(res.comments_count);
    } catch (e) {
      if (e instanceof GraphError && e.kind === "auth") throw e;
    }
    try {
      const res = await this.call<{ data?: Json[] }>(version, { method: "GET", path: `${id}/insights`, token, query: { metric: "views,reach,shares,saved" } });
      const v = insightValues(res.data);
      m.impressions = v.views ?? null;
      m.reach = v.reach ?? null;
      m.shares = v.shares ?? null;
      m.saves = v.saved ?? null;
    } catch (e) {
      if (e instanceof GraphError && e.kind === "auth") throw e;
    }
    return m;
  }
}

function numberOr(v: unknown): number | null {
  const n = Number(v);
  return Number.isFinite(n) && v !== null && v !== undefined ? Math.round(n) : null;
}

/** { data: [{ name, values: [{ value }] | total_value: { value } }] } → { name: valeur } */
export function insightValues(data: Json[] | undefined): Record<string, number> {
  const out: Record<string, number> = {};
  for (const d of data ?? []) {
    const raw = d?.total_value?.value ?? d?.values?.[d.values.length - 1]?.value;
    const n = numberOr(raw);
    if (d?.name && n !== null) out[String(d.name)] = n;
  }
  return out;
}

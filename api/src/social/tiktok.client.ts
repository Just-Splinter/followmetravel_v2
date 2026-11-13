import { Injectable } from "@nestjs/common";
import { GraphError, type GraphErrorKind, type PostMetrics } from "./meta.graph";
import { chunkPlan, contentRange, isTikTokPrivacy, scrub, type TikTokPrivacy } from "./social.core";

/**
 * Client TikTok (Login Kit for Web + Content Posting API v2), sans dépendance.
 * Injectable et remplaçable : les tests bouchonnent `fetchImpl` ; aucun appel
 * réel hors production.
 *
 * Jetons : en en-tête Authorization (jamais dans une URL), sauf les échanges
 * OAuth (/v2/oauth/token/, /v2/oauth/revoke/) qui exigent client_secret dans
 * le corps (form-urlencoded) — corps jamais journalisés. Les erreurs ne
 * recopient ni URL, ni jeton (voir scrub).
 *
 * Documentation suivie (11/2026) :
 *  - https://developers.tiktok.com/doc/login-kit-web/
 *  - https://developers.tiktok.com/doc/oauth-user-access-token-management/
 *  - https://developers.tiktok.com/doc/content-posting-api-reference-direct-post
 *  - https://developers.tiktok.com/doc/content-posting-api-reference-upload-video
 *  - https://developers.tiktok.com/doc/content-posting-api-reference-get-video-status
 *  - https://developers.tiktok.com/doc/content-posting-api-reference-query-creator-info
 *  - https://developers.tiktok.com/doc/content-posting-api-media-transfer-guide
 *  - https://developers.tiktok.com/doc/tiktok-api-v2-video-query
 */

export const TIKTOK_AUTH_URL = "https://www.tiktok.com/v2/auth/authorize/";
export const TIKTOK_API = "https://open.tiktokapis.com";
/** video.list : facultatif (mesure), demandé seulement s'il est activé dans les réglages. */
export const TIKTOK_SCOPES = ["user.info.basic", "video.upload", "video.publish"];
const TIMEOUT_MS = 20_000;
const UPLOAD_TIMEOUT_MS = 120_000;

export interface TikTokApp {
  clientKey: string;
  clientSecret: string;
}

export interface TikTokTokens {
  accessToken: string;
  expiresAt: Date;
  refreshToken: string;
  refreshExpiresAt: Date;
  openId: string;
  scopes: string[];
}

export interface TikTokUser {
  openId: string;
  displayName: string;
  avatarUrl: string | null;
}

export interface CreatorInfo {
  avatarUrl: string | null;
  username: string | null;
  nickname: string | null;
  privacyLevelOptions: TikTokPrivacy[];
  commentDisabled: boolean;
  duetDisabled: boolean;
  stitchDisabled: boolean;
  maxVideoPostDurationSec: number | null;
}

export type PublishStatus = "PROCESSING_UPLOAD" | "PROCESSING_DOWNLOAD" | "SEND_TO_USER_INBOX" | "PUBLISH_COMPLETE" | "FAILED";

export interface StatusResult {
  status: PublishStatus | string;
  failReason: string | null;
  /** publicaly_available_post_id (orthographe de TikTok) : seulement si la vidéo est publique et modérée. */
  postIds: string[];
}

export interface DirectPostInfo {
  title: string;
  privacy_level: TikTokPrivacy;
  disable_comment: boolean;
  disable_duet: boolean;
  disable_stitch: boolean;
  video_cover_timestamp_ms?: number;
  brand_content_toggle: boolean;
  brand_organic_toggle: boolean;
  is_aigc?: boolean;
}

/** Erreur TikTok : classée (voir GraphErrorKind) ; `apiCode` = error.code / error (OAuth) de TikTok. */
export class TikTokError extends GraphError {
  constructor(kind: GraphErrorKind, message: string, status = 0, readonly apiCode: string | null = null) {
    super(kind, message, status, null);
    this.name = "TikTokError";
  }
}

type Json = Record<string, any>;

/** Messages français par code TikTok (Content Posting API, OAuth). */
const MESSAGES: Record<string, [GraphErrorKind, string]> = {
  access_token_invalid: ["auth", "Connexion TikTok expirée ou révoquée : reconnectez le compte dans Réseaux → Connexions."],
  invalid_grant: ["auth", "Connexion TikTok expirée ou révoquée : reconnectez le compte dans Réseaux → Connexions."],
  scope_not_authorized: ["permission", "Permission TikTok manquante (video.upload / video.publish) : reconnectez TikTok en acceptant toutes les autorisations."],
  scope_permission_missed: ["permission", "Permission TikTok manquante : vérifiez les scopes de l'application TikTok puis reconnectez le compte."],
  invalid_client: ["permission", "Client key ou client secret TikTok refusé : vérifiez-les dans Réseaux → Connexions."],
  unauthorized_client: ["permission", "Application TikTok non autorisée pour cette action (produits Login Kit / Content Posting API à ajouter)."],
  invalid_scope: ["permission", "Scope TikTok inconnu ou non accordé à l'application : vérifiez les scopes dans le portail développeur."],
  rate_limit_exceeded: ["rate", "Limite de requêtes TikTok atteinte : nouvel essai plus tard."],
  spam_risk_too_many_posts: ["rejected", "TikTok : limite quotidienne de publications par l'API atteinte pour ce compte. Réessayez demain ou publiez depuis l'app."],
  spam_risk_too_many_pending_share: ["rejected", "TikTok : 5 brouillons au plus en attente sur 24 h — publiez ou supprimez ceux de la boîte de réception de l'app."],
  spam_risk_user_banned_from_posting: ["rejected", "TikTok : ce compte n'est pas autorisé à publier pour le moment (restriction TikTok)."],
  spam_risk_text: ["rejected", "TikTok a refusé la légende (jugée à risque) : modifiez-la."],
  spam_risk: ["rejected", "TikTok a refusé la publication (jugée à risque)."],
  reached_active_user_cap: ["rejected", "TikTok : quota quotidien d'utilisateurs publiant via l'application atteint (application non auditée). Réessayez demain."],
  unaudited_client_can_only_post_to_private_accounts: ["rejected", "Application TikTok non auditée : elle ne peut publier que sur un compte TikTok privé. Passez le compte en privé ou demandez l'audit."],
  privacy_level_option_mismatch: ["rejected", "TikTok : la visibilité choisie n'est pas proposée pour ce compte — choisissez-en une autre dans l'éditeur."],
  url_ownership_unverified: ["rejected", "TikTok : domaine de la vidéo non vérifié (PULL_FROM_URL)."],
  invalid_param: ["rejected", "TikTok a refusé un paramètre de la publication."],
  invalid_params: ["rejected", "TikTok a refusé un paramètre de la publication."],
  invalid_file_upload: ["rejected", "TikTok a refusé le fichier vidéo (format, durée ou taille)."],
  invalid_publish_id: ["rejected", "Publication TikTok introuvable (publish_id inconnu)."],
  token_not_authorized_for_specified_publish_id: ["rejected", "Cette publication TikTok appartient à un autre compte."],
  invalid_request: ["rejected", "TikTok a refusé la requête."],
  unsupported_grant_type: ["rejected", "TikTok a refusé la requête."],
  access_denied: ["permission", "Autorisation TikTok refusée."],
  server_error: ["transient", "TikTok indisponible pour le moment."],
  temporarily_unavailable: ["transient", "TikTok indisponible pour le moment."],
  internal_error: ["transient", "TikTok indisponible pour le moment."],
};

/** Raisons d'échec (status/fetch : fail_reason) → erreur lisible. */
const FAIL_REASONS: Record<string, [GraphErrorKind, string]> = {
  file_format_check_failed: ["rejected", "TikTok : format de la vidéo refusé (MP4 H.264 attendu)."],
  duration_check_failed: ["rejected", "TikTok : durée de la vidéo refusée pour ce compte."],
  frame_rate_check_failed: ["rejected", "TikTok : fréquence d'images refusée (23 à 60 i/s)."],
  picture_size_check_failed: ["rejected", "TikTok : dimensions de la vidéo refusées (360 à 4096 px)."],
  internal: ["transient", "TikTok : erreur temporaire pendant le traitement de la vidéo."],
  video_pull_failed: ["transient", "TikTok n'a pas pu récupérer la vidéo."],
  publish_cancelled: ["rejected", "Publication TikTok annulée."],
  auth_removed: ["auth", "Accès TikTok retiré pendant la publication : reconnectez le compte."],
  spam_risk_too_many_posts: MESSAGES.spam_risk_too_many_posts,
  spam_risk_user_banned_from_posting: MESSAGES.spam_risk_user_banned_from_posting,
  spam_risk_text: MESSAGES.spam_risk_text,
  spam_risk: MESSAGES.spam_risk,
};

/** Corps d'erreur TikTok (API : { error: { code, message } } ; OAuth : { error, error_description }) → erreur classée. */
export function toTikTokError(status: number, body: Json): TikTokError {
  const apiCode = typeof body?.error === "string" ? body.error : typeof body?.error?.code === "string" ? body.error.code : null;
  const raw = typeof body?.error === "string" ? body.error_description : body?.error?.message;
  const detail = scrub(raw ?? "", 200);
  const known = apiCode ? MESSAGES[apiCode] : undefined;
  if (known) return new TikTokError(known[0], detail && known[0] === "rejected" ? `${known[1]} (${detail})` : known[1], status, apiCode);
  if (status === 401) return new TikTokError("auth", MESSAGES.access_token_invalid[1], status, apiCode);
  if (status === 429) return new TikTokError("rate", MESSAGES.rate_limit_exceeded[1], status, apiCode);
  if (status >= 500 || status === 0) return new TikTokError("transient", `TikTok indisponible pour le moment${detail ? ` (${detail})` : ""}.`, status, apiCode);
  if (status === 403) return new TikTokError("permission", `TikTok a refusé l'action${detail ? ` (${detail})` : ""}.`, status, apiCode);
  return new TikTokError("invalid", `TikTok a refusé la requête${detail ? ` (${detail})` : ""}.`, status, apiCode);
}

export function failReasonError(reason: string | null): TikTokError {
  const r = String(reason ?? "");
  const known = FAIL_REASONS[r];
  if (known) return new TikTokError(known[0], known[1], 0, r);
  return new TikTokError("invalid", `TikTok n'a pas pu publier la vidéo${r ? ` (${scrub(r, 80)})` : ""}.`, 0, r || null);
}

/** Identifiants numériques TikTok (int64 > 2^53) : relevés dans le texte brut, jamais via JSON.parse qui les arrondit. */
export function rawIdList(text: string, field: string): string[] {
  const m = new RegExp(`"${field}"\\s*:\\s*\\[([^\\]]*)\\]`).exec(text);
  if (!m) return [];
  return [...m[1].matchAll(/"?(\d{1,30})"?/g)].map((x) => x[1]);
}

@Injectable()
export class TikTokClient {
  /** Remplacés dans les tests. */
  fetchImpl: typeof fetch = (input, init) => fetch(input, init);
  sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

  /* ── Appels ───────────────────────────────────────────────────────── */

  private async send(url: string, init: RequestInit, timeout = TIMEOUT_MS): Promise<{ res: Response; text: string }> {
    let res: Response;
    try {
      res = await this.fetchImpl(url, { ...init, signal: AbortSignal.timeout(timeout) });
    } catch (e) {
      const name = (e as Error)?.name;
      throw new TikTokError("transient", name === "TimeoutError" || name === "AbortError" ? "TikTok n'a pas répondu à temps." : "TikTok injoignable depuis l'API.");
    }
    const text = await res.text().catch(() => "");
    return { res, text };
  }

  /**
   * API v2 (JSON) : succès = HTTP 2xx ET error.code « ok » (creator_info
   * renvoie certaines erreurs avec HTTP 200).
   */
  async api<T = Json>(method: "GET" | "POST", path: string, token: string, opts: { query?: Record<string, string>; body?: Json } = {}): Promise<{ data: T; text: string }> {
    const url = new URL(`${TIKTOK_API}${path}`);
    for (const [k, v] of Object.entries(opts.query ?? {})) url.searchParams.set(k, v);
    const headers: Record<string, string> = { Authorization: `Bearer ${token}`, Accept: "application/json" };
    const init: RequestInit = { method, headers };
    if (method === "POST") {
      headers["Content-Type"] = "application/json; charset=UTF-8";
      init.body = JSON.stringify(opts.body ?? {});
    }
    const { res, text } = await this.send(url.toString(), init);
    let body: Json = {};
    try {
      body = text ? JSON.parse(text) : {};
    } catch {
      body = {};
    }
    const code = body?.error?.code;
    if (!res.ok || (code && code !== "ok")) throw toTikTokError(res.status, body);
    return { data: (body?.data ?? {}) as T, text };
  }

  /** OAuth (form-urlencoded, client_secret dans le corps). */
  private async oauth(path: string, form: Record<string, string>): Promise<Json> {
    const { res, text } = await this.send(`${TIKTOK_API}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", "Cache-Control": "no-cache", Accept: "application/json" },
      body: new URLSearchParams(form).toString(),
    });
    let body: Json = {};
    try {
      body = text ? JSON.parse(text) : {};
    } catch {
      body = {};
    }
    if (!res.ok || typeof body?.error === "string" || (body?.error?.code && body.error.code !== "ok")) {
      const err = toTikTokError(res.status, body);
      // Un message de TikTok qui recopierait le secret, le code ou un jeton envoyés : masqués.
      for (const v of [form.client_secret, form.code, form.refresh_token, form.token]) {
        if (v && v.length >= 6) err.message = err.message.split(v).join("[masqué]");
      }
      throw err;
    }
    return body;
  }

  /* ── Connexion (Login Kit for Web) ────────────────────────────────── */

  authorizeUrl(clientKey: string, redirectUri: string, state: string, scopes: string[] = TIKTOK_SCOPES): string {
    const url = new URL(TIKTOK_AUTH_URL);
    url.search = new URLSearchParams({
      client_key: clientKey,
      scope: scopes.join(","),
      response_type: "code",
      redirect_uri: redirectUri,
      state,
    }).toString();
    return url.toString();
  }

  private tokens(body: Json, now: number): TikTokTokens {
    if (!body.access_token || !body.refresh_token || !body.open_id) throw new TikTokError("invalid", "TikTok n'a pas renvoyé de jeton.");
    const exp = Number(body.expires_in) || 0;
    const rexp = Number(body.refresh_expires_in) || 0;
    return {
      accessToken: String(body.access_token),
      // Durées restantes en secondes (2 h et 180 jours d'après la doc actuelle) : jamais codées en dur.
      expiresAt: new Date(now + Math.max(exp, 60) * 1000),
      refreshToken: String(body.refresh_token),
      refreshExpiresAt: new Date(now + Math.max(rexp, 60) * 1000),
      openId: String(body.open_id),
      scopes: String(body.scope ?? "").split(",").map((s) => s.trim()).filter(Boolean),
    };
  }

  async exchangeCode(app: TikTokApp, code: string, redirectUri: string, now = Date.now()): Promise<TikTokTokens> {
    const body = await this.oauth("/v2/oauth/token/", {
      client_key: app.clientKey,
      client_secret: app.clientSecret,
      code,
      grant_type: "authorization_code",
      redirect_uri: redirectUri,
    });
    return this.tokens(body, now);
  }

  /** Rafraîchissement : TikTok renvoie un NOUVEAU refresh_token (l'ancien cesse de fonctionner). */
  async refresh(app: TikTokApp, refreshToken: string, now = Date.now()): Promise<TikTokTokens> {
    const body = await this.oauth("/v2/oauth/token/", {
      client_key: app.clientKey,
      client_secret: app.clientSecret,
      grant_type: "refresh_token",
      refresh_token: refreshToken,
    });
    return this.tokens(body, now);
  }

  async revoke(app: TikTokApp, token: string): Promise<void> {
    await this.oauth("/v2/oauth/revoke/", { client_key: app.clientKey, client_secret: app.clientSecret, token });
  }

  async userInfo(token: string): Promise<TikTokUser> {
    const { data } = await this.api<{ user?: Json }>("GET", "/v2/user/info/", token, { query: { fields: "open_id,avatar_url,display_name" } });
    const u = data.user ?? {};
    if (!u.open_id) throw new TikTokError("invalid", "TikTok n'a pas renvoyé le profil.");
    return { openId: String(u.open_id), displayName: String(u.display_name ?? ""), avatarUrl: typeof u.avatar_url === "string" ? u.avatar_url : null };
  }

  /* ── Content Posting API ──────────────────────────────────────────── */

  async creatorInfo(token: string): Promise<CreatorInfo> {
    const { data } = await this.api<Json>("POST", "/v2/post/publish/creator_info/query/", token, { body: {} });
    return {
      avatarUrl: typeof data.creator_avatar_url === "string" ? data.creator_avatar_url : null,
      username: typeof data.creator_username === "string" ? data.creator_username : null,
      nickname: typeof data.creator_nickname === "string" ? data.creator_nickname : null,
      privacyLevelOptions: Array.isArray(data.privacy_level_options) ? data.privacy_level_options.map(String).filter(isTikTokPrivacy) : [],
      commentDisabled: data.comment_disabled === true,
      duetDisabled: data.duet_disabled === true,
      stitchDisabled: data.stitch_disabled === true,
      maxVideoPostDurationSec: Number.isFinite(Number(data.max_video_post_duration_sec)) && data.max_video_post_duration_sec !== null ? Number(data.max_video_post_duration_sec) : null,
    };
  }

  private initResult(data: Json): { publishId: string; uploadUrl: string } {
    const publishId = String(data.publish_id ?? "");
    const uploadUrl = String(data.upload_url ?? "");
    if (!publishId || !/^https:\/\//.test(uploadUrl)) throw new TikTokError("invalid", "TikTok n'a pas renvoyé d'adresse d'envoi.");
    return { publishId, uploadUrl };
  }

  /** Publication directe (video.publish), envoi FILE_UPLOAD. */
  async initDirect(token: string, postInfo: DirectPostInfo, size: number) {
    const plan = chunkPlan(size);
    const { data } = await this.api<Json>("POST", "/v2/post/publish/video/init/", token, {
      body: { post_info: postInfo, source_info: { source: "FILE_UPLOAD", video_size: plan.videoSize, chunk_size: plan.chunkSize, total_chunk_count: plan.totalChunkCount } },
    });
    return this.initResult(data);
  }

  /** Brouillon dans la boîte de réception de l'app TikTok (video.upload), envoi FILE_UPLOAD. Pas de légende transmise. */
  async initInbox(token: string, size: number) {
    const plan = chunkPlan(size);
    const { data } = await this.api<Json>("POST", "/v2/post/publish/inbox/video/init/", token, {
      body: { source_info: { source: "FILE_UPLOAD", video_size: plan.videoSize, chunk_size: plan.chunkSize, total_chunk_count: plan.totalChunkCount } },
    });
    return this.initResult(data);
  }

  /**
   * Envoi par morceaux, dans l'ordre : PUT upload_url avec Content-Type,
   * Content-Length et Content-Range « bytes début-fin/total ». 206 : morceau
   * reçu ; 201 : fichier complet. 403 : adresse expirée (1 h).
   */
  async upload(uploadUrl: string, video: Buffer): Promise<void> {
    const plan = chunkPlan(video.length);
    for (const range of plan.ranges) {
      const part = video.subarray(range[0], range[1] + 1);
      const { res, text } = await this.send(uploadUrl, {
        method: "PUT",
        headers: { "Content-Type": "video/mp4", "Content-Length": String(part.length), "Content-Range": contentRange(range, plan.videoSize) },
        body: new Uint8Array(part.buffer, part.byteOffset, part.length),
      }, UPLOAD_TIMEOUT_MS);
      if (res.status === 201 || res.status === 206 || res.status === 200) continue;
      let body: Json = {};
      try {
        body = text ? JSON.parse(text) : {};
      } catch {
        body = {};
      }
      if (res.status === 403) throw new TikTokError("transient", "TikTok : adresse d'envoi expirée, nouvel essai.", 403, body?.error?.code ?? null);
      throw toTikTokError(res.status, body);
    }
  }

  async status(token: string, publishId: string): Promise<StatusResult> {
    const { data, text } = await this.api<Json>("POST", "/v2/post/publish/status/fetch/", token, { body: { publish_id: publishId } });
    return {
      status: String(data.status ?? ""),
      failReason: typeof data.fail_reason === "string" && data.fail_reason ? data.fail_reason : null,
      postIds: rawIdList(text, "publicaly_available_post_id"),
    };
  }

  /** Mesure (scope video.list) : vues, j'aime, commentaires, partages, 20 vidéos par appel. */
  async videoMetrics(token: string, videoIds: string[]): Promise<Map<string, PostMetrics>> {
    const out = new Map<string, PostMetrics>();
    for (let i = 0; i < videoIds.length; i += 20) {
      const ids = videoIds.slice(i, i + 20);
      const { data } = await this.api<{ videos?: Json[] }>("POST", "/v2/video/query/", token, {
        query: { fields: "id,view_count,like_count,comment_count,share_count" },
        body: { filters: { video_ids: ids } },
      });
      for (const v of data.videos ?? []) {
        const n = (x: unknown) => (Number.isFinite(Number(x)) && x !== null && x !== undefined ? Math.round(Number(x)) : null);
        out.set(String(v.id), { impressions: n(v.view_count), reach: null, likes: n(v.like_count), comments: n(v.comment_count), shares: n(v.share_count), saves: null, clicks: null });
      }
    }
    return out;
  }
}

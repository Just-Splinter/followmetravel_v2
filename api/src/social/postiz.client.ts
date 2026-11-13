import { Injectable } from "@nestjs/common";
import { GraphError, type GraphErrorKind, type PostMetrics } from "./meta.graph";
import { metricOfPostizLabel, scrub } from "./social.core";

/**
 * Client de l'API publique Postiz (cloud https://api.postiz.com/public/v1 ou
 * instance auto-hébergée https://<domaine>/api/public/v1), sans dépendance.
 * Injectable et remplaçable : les tests bouchonnent `fetchImpl`.
 *
 * Clé API : en-tête `Authorization: <clé>` (sans « Bearer »), jamais dans
 * une URL ni dans un message d'erreur.
 *
 * Documentation suivie (11/2026) : https://docs.postiz.com/public-api
 * (integrations/list, is-connected, uploads/upload-file, posts/create,
 * posts/list, analytics/post, providers/*). Limites : création de posts
 * ≈ 100 / heure en cloud (90 auto-hébergé, API_LIMIT) — la spécification
 * OpenAPI annonce même 30 requêtes / heure : on appelle Postiz le moins
 * possible (listes en cache, un seul appel de suivi pour tous les posts) ;
 * corps de /posts limité à 50 Mo (médias envoyés d'abord par /upload).
 */

const TIMEOUT_MS = 30_000;
const UPLOAD_TIMEOUT_MS = 180_000;

export interface PostizConfig {
  baseUrl: string;
  apiKey: string;
}

export interface PostizIntegration {
  id: string;
  name: string;
  identifier: string;
  picture: string | null;
  disabled: boolean;
  /** Postiz signale un compte à reconnecter (champ facultatif selon les versions). */
  refreshNeeded: boolean;
  profile: string | null;
  customer: { id: string; name: string } | null;
}

export interface PostizMedia {
  id: string;
  path: string;
}

export interface PostizPost {
  id: string;
  state: "QUEUE" | "PUBLISHED" | "ERROR" | "DRAFT" | string;
  releaseURL: string | null;
  error: string | null;
  integrationId: string | null;
  publishDate: string | null;
}

type Json = Record<string, any>;

/** Statut HTTP Postiz → erreur classée, message lisible (jamais la clé). */
export function toPostizError(status: number, body: Json): GraphError {
  const raw = Array.isArray(body?.message) ? body.message.join(" ; ") : body?.message ?? body?.error ?? body?.msg ?? "";
  const detail = scrub(typeof raw === "string" ? raw : JSON.stringify(raw), 200);
  const d = detail ? ` (${detail})` : "";
  const err = (kind: GraphErrorKind, message: string) => new GraphError(kind, message, status, null);
  if (status === 401) return err("auth", `Clé API Postiz refusée : vérifiez-la dans Réseaux → Connexions${d}.`);
  if (status === 403) return err("permission", `Postiz : cette clé n'a pas accès à cette ressource${d}.`);
  if (status === 404) return err("rejected", `Postiz : compte ou post introuvable — vérifiez le compte Postiz choisi pour ce réseau${d}.`);
  if (status === 413) return err("rejected", `Postiz : envoi trop volumineux (50 Mo au plus)${d}.`);
  if (status === 429) return err("rate", `Limite de requêtes Postiz atteinte (environ 100 posts par heure)${d}.`);
  if (status >= 500 || status === 0) return err("transient", `Postiz indisponible pour le moment${d}.`);
  if (status === 400 || status === 422) return err("rejected", `Postiz a refusé le post${d}.`);
  return err("invalid", `Postiz a refusé la requête${d}.`);
}

@Injectable()
export class PostizClient {
  /** Remplacé dans les tests. */
  fetchImpl: typeof fetch = (input, init) => fetch(input, init);

  async call<T = Json>(
    cfg: PostizConfig,
    method: "GET" | "POST" | "DELETE",
    path: string,
    opts: { query?: Record<string, string>; json?: unknown; form?: FormData; timeout?: number } = {},
  ): Promise<T> {
    const url = new URL(`${cfg.baseUrl.replace(/\/+$/, "")}/${path.replace(/^\//, "")}`);
    for (const [k, v] of Object.entries(opts.query ?? {})) url.searchParams.set(k, v);
    const headers: Record<string, string> = { Authorization: cfg.apiKey, Accept: "application/json" };
    const init: RequestInit = { method, headers, signal: AbortSignal.timeout(opts.timeout ?? TIMEOUT_MS) };
    if (opts.json !== undefined) {
      headers["Content-Type"] = "application/json";
      init.body = JSON.stringify(opts.json);
    } else if (opts.form) {
      init.body = opts.form; // Content-Type multipart (avec boundary) posé par fetch
    }
    let res: Response;
    try {
      res = await this.fetchImpl(url.toString(), init);
    } catch (e) {
      const name = (e as Error)?.name;
      throw new GraphError("transient", name === "TimeoutError" || name === "AbortError" ? "Postiz n'a pas répondu à temps." : "Postiz injoignable depuis l'API.");
    }
    const text = await res.text().catch(() => "");
    let body: any = {};
    try {
      body = text ? JSON.parse(text) : {};
    } catch {
      body = {};
    }
    if (!res.ok) throw toPostizError(res.status, body && typeof body === "object" ? body : {});
    return body as T;
  }

  /** GET /is-connected : la clé est-elle valide ? */
  async isConnected(cfg: PostizConfig): Promise<boolean> {
    const res = await this.call<{ connected?: boolean }>(cfg, "GET", "is-connected");
    return res?.connected === true;
  }

  /** GET /integrations : comptes (« channels ») connectés côté Postiz. */
  async integrations(cfg: PostizConfig): Promise<PostizIntegration[]> {
    const res = await this.call<Json[] | { integrations?: Json[] }>(cfg, "GET", "integrations");
    const list = Array.isArray(res) ? res : Array.isArray(res?.integrations) ? res.integrations : [];
    return list
      .filter((i) => i && typeof i.id === "string")
      .map((i) => ({
        id: String(i.id),
        name: String(i.name ?? ""),
        identifier: String(i.identifier ?? i.providerIdentifier ?? ""),
        picture: typeof i.picture === "string" && i.picture ? i.picture : null,
        disabled: i.disabled === true,
        refreshNeeded: i.refreshNeeded === true || i.inBetweenSteps === true,
        profile: typeof i.profile === "string" && i.profile ? i.profile : null,
        customer: i.customer?.id ? { id: String(i.customer.id), name: String(i.customer.name ?? "") } : null,
      }));
  }

  /** POST /upload (multipart, champ `file`) : image ou MP4 → { id, path } à mettre dans `image[]`. */
  async upload(cfg: PostizConfig, file: { buffer: Buffer; filename: string; contentType: string }): Promise<PostizMedia> {
    const form = new FormData();
    form.append("file", new Blob([new Uint8Array(file.buffer)], { type: file.contentType }), file.filename);
    const res = await this.call<Json>(cfg, "POST", "upload", { form, timeout: UPLOAD_TIMEOUT_MS });
    if (!res?.id || !res?.path) throw new GraphError("invalid", "Postiz n'a pas accepté le média.");
    return { id: String(res.id), path: String(res.path) };
  }

  /** POST /posts → [{ postId, integration }]. */
  async createPost(cfg: PostizConfig, body: Json): Promise<{ postId: string; integration: string }[]> {
    const res = await this.call<Json[]>(cfg, "POST", "posts", { json: body });
    const list = Array.isArray(res) ? res : [];
    return list.filter((p) => p?.postId).map((p) => ({ postId: String(p.postId), integration: String(p.integration ?? "") }));
  }

  /** GET /posts?startDate=&endDate= : posts de la période (état QUEUE / PUBLISHED / ERROR, releaseURL). */
  async listPosts(cfg: PostizConfig, from: Date, to: Date): Promise<PostizPost[]> {
    const res = await this.call<{ posts?: Json[] } | Json[]>(cfg, "GET", "posts", { query: { startDate: from.toISOString(), endDate: to.toISOString() } });
    const list = Array.isArray(res) ? res : Array.isArray(res?.posts) ? res.posts : [];
    return list.filter((p) => p?.id).map((p) => ({
      id: String(p.id),
      state: String(p.state ?? ""),
      releaseURL: typeof p.releaseURL === "string" && p.releaseURL ? p.releaseURL : null,
      error: typeof p.error === "string" && p.error ? p.error : null,
      integrationId: p.integration?.id ? String(p.integration.id) : null,
      publishDate: typeof p.publishDate === "string" ? p.publishDate : null,
    }));
  }

  /** GET /analytics/post/{id}?date=<jours> : dernière valeur de chaque métrique reconnue. */
  async postMetrics(cfg: PostizConfig, postId: string, days = 30): Promise<PostMetrics> {
    const res = await this.call<Json[]>(cfg, "GET", `analytics/post/${encodeURIComponent(postId)}`, { query: { date: String(days) } });
    const m: PostMetrics = { impressions: null, reach: null, likes: null, comments: null, shares: null, saves: null, clicks: null };
    for (const serie of Array.isArray(res) ? res : []) {
      const col = metricOfPostizLabel(serie?.label);
      const data = Array.isArray(serie?.data) ? serie.data : [];
      const last = data[data.length - 1];
      const n = Number(last?.total);
      if (col && m[col] === null && Number.isFinite(n)) m[col] = Math.round(n);
    }
    return m;
  }
}

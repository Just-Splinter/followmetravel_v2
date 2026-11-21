import { describeNetworkError, isTimeoutError } from "../common/net-error";
import { wwebHeaders } from "./wweb.core";

/**
 * Client HTTP du worker WhatsApp Web (wweb/, Service ClusterIP interne).
 * Chaque requête est signée avec WWEB_SHARED_SECRET ; ni l'adresse du worker
 * ni le secret ne quittent l'API (le dashboard passe par /v1/chat-admin/wweb/*).
 * Isolé derrière WwebApi : les tests le remplacent par un faux worker.
 */

export interface WwebStatus {
  state: "disconnected" | "qr" | "authenticated" | "ready";
  /** starting | waiting_scan | syncing | connected | reconnecting | logged_out | qr_timeout | auth_failure | banned */
  phase: string;
  qr: { dataUrl: string; expiresAt: string } | null;
  me: { number: string; pushname: string } | null;
  lastError: string | null;
  lastActivityAt: string | null;
  since: string | null;
  nextRetryAt?: string | null;
  consecutiveFailures?: number;
}

/** Pièce jointe : PDF (document) ou image (photo), contenu en base64 côté worker. */
export interface WwebMedia {
  buffer: Buffer;
  mimetype: string;
  filename: string;
}

export type WwebSendResult = { ok: true; id: string; duplicate?: boolean } | { ok: false; status: number; code: string; message: string };

export interface WwebApi {
  status(): Promise<WwebStatus>;
  send(to: string, text: string, idempotencyKey: string, media?: WwebMedia | null): Promise<WwebSendResult>;
  logout(): Promise<{ ok: boolean }>;
  restart(): Promise<{ ok: boolean }>;
}

export class WwebHttpError extends Error {
  constructor(message: string, readonly status: number, readonly code: string) {
    super(message);
  }
}

type Json = Record<string, any>;

export class WwebClient implements WwebApi {
  private readonly base: string;

  constructor(private readonly cfg: { url: string; secret: string }) {
    this.base = cfg.url.replace(/\/$/, "");
  }

  private async call(method: "GET" | "POST", path: string, body: Json | null, timeoutMs: number): Promise<{ status: number; json: Json }> {
    const raw = body ? JSON.stringify(body) : "";
    let res: Response;
    try {
      res = await fetch(`${this.base}${path}`, {
        method,
        headers: { Accept: "application/json", ...(raw ? { "Content-Type": "application/json" } : {}), ...wwebHeaders(this.cfg.secret, method, path, raw) },
        ...(raw ? { body: raw } : {}),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (e) {
      throw new WwebHttpError(isTimeoutError(e) ? "le service WhatsApp Web ne répond pas (délai dépassé)" : `service WhatsApp Web injoignable (${describeNetworkError(e, [this.cfg.secret]).detail})`, 0, "network");
    }
    const json = (await res.json().catch(() => ({}))) as Json;
    return { status: res.status, json };
  }

  async status(): Promise<WwebStatus> {
    const { status, json } = await this.call("GET", "/status", null, 5_000);
    if (status !== 200) throw new WwebHttpError(String(json.message ?? `HTTP ${status}`), status, String(json.error ?? status));
    return json as WwebStatus;
  }

  async send(to: string, text: string, idempotencyKey: string, media: WwebMedia | null = null): Promise<WwebSendResult> {
    try {
      // Frappe simulée côté worker (4 s au plus) + WhatsApp (+ envoi du fichier) : délai large.
      const body = media
        ? { to, text, idempotencyKey, media: { data: media.buffer.toString("base64"), mimetype: media.mimetype, filename: media.filename } }
        : { to, text, idempotencyKey };
      const { status, json } = await this.call("POST", "/send", body, media ? 120_000 : 45_000);
      if (status === 200 && typeof json.id === "string" && json.id) return { ok: true, id: json.id, ...(json.duplicate ? { duplicate: true } : {}) };
      return { ok: false, status, code: String(json.error ?? (status === 200 ? "no_id" : status)), message: String(json.message ?? `HTTP ${status}`).slice(0, 300) };
    } catch (e) {
      const err = e as WwebHttpError;
      return { ok: false, status: err.status ?? 0, code: err.code ?? "network", message: err.message };
    }
  }

  async logout(): Promise<{ ok: boolean }> {
    const { status, json } = await this.call("POST", "/logout", {}, 40_000);
    if (status !== 200) throw new WwebHttpError(String(json.message ?? `HTTP ${status}`), status, String(json.error ?? status));
    return { ok: true };
  }

  async restart(): Promise<{ ok: boolean }> {
    const { status, json } = await this.call("POST", "/restart", {}, 10_000);
    if (status !== 202 && status !== 200) throw new WwebHttpError(String(json.message ?? `HTTP ${status}`), status, String(json.error ?? status));
    return { ok: true };
  }
}

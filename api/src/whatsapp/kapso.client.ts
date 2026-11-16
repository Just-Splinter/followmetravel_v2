import { Injectable, Logger } from "@nestjs/common";
import { describeNetworkError, isTimeoutError, scrubSecrets } from "../common/net-error";

/**
 * Client Kapso.ai — proxy compatible avec l'API WhatsApp Cloud de Meta
 * (https://docs.kapso.ai/api/meta/whatsapp). Un simple fetch : pas de
 * dépendance au SDK @kapso/whatsapp-cloud-api, mêmes routes que lui.
 * Isolé derrière l'interface KapsoApi : les tests le remplacent.
 *
 *   POST {base}/{phone_number_id}/messages            message libre ou modèle
 *   POST {base}/{phone_number_id}/marketing_messages  modèle MARKETING
 *   GET  {base}/{waba_id}/message_templates           modèles (synchro)
 *   GET  {base}/{phone_number_id}/conversations       réconciliation
 *   GET  {base}/{phone_number_id}/messages            réconciliation
 * Authentification : en-tête X-API-Key (clé du projet Kapso).
 */

export const KAPSO_BASE_URL = "https://api.kapso.ai/meta/whatsapp/v24.0";
const TIMEOUT_MS = 15_000;

type Json = Record<string, any>;

export interface KapsoConfig {
  apiKey: string;
  phoneNumberId: string;
  wabaId?: string;
}

export type Recipient = { to: string } | { recipient: string };

export type SendResult =
  | { ok: true; wamid: string; status: string }
  | { ok: false; status: number; code: string; message: string; retryAfter?: number };

export interface TemplatePayload {
  name: string;
  language: string;
  components?: Json[];
}

export interface Page<T> {
  data: T[];
  after: string | null;
}

export interface KapsoApi {
  sendText(cfg: KapsoConfig, to: Recipient, body: string): Promise<SendResult>;
  sendTemplate(cfg: KapsoConfig, to: Recipient, template: TemplatePayload, marketing?: boolean): Promise<SendResult>;
  listTemplates(cfg: KapsoConfig, after?: string | null): Promise<Page<Json>>;
  listMessages(cfg: KapsoConfig, q: { since: string; after?: string | null }): Promise<Page<Json>>;
  /** Vérification de la connexion (clé et numéro). */
  ping(cfg: KapsoConfig): Promise<{ ok: boolean; status: number; message: string }>;
}

export class KapsoHttpError extends Error {
  constructor(message: string, readonly status: number, readonly code: string, readonly retryAfter?: number) {
    super(message);
  }
}

@Injectable()
export class KapsoClient implements KapsoApi {
  private readonly logger = new Logger(KapsoClient.name);
  base = KAPSO_BASE_URL;

  async sendText(cfg: KapsoConfig, to: Recipient, body: string): Promise<SendResult> {
    return this.send(cfg, "messages", { messaging_product: "whatsapp", recipient_type: "individual", ...to, type: "text", text: { body: body.slice(0, 4096), preview_url: true } });
  }

  async sendTemplate(cfg: KapsoConfig, to: Recipient, t: TemplatePayload, marketing = false): Promise<SendResult> {
    const template = { name: t.name, language: { code: t.language }, ...(t.components?.length ? { components: t.components } : {}) };
    return this.send(cfg, marketing ? "marketing_messages" : "messages", { messaging_product: "whatsapp", recipient_type: "individual", ...to, type: "template", template });
  }

  async listTemplates(cfg: KapsoConfig, after?: string | null): Promise<Page<Json>> {
    if (!cfg.wabaId) throw new KapsoHttpError("identifiant du compte WhatsApp Business (WABA) manquant", 0, "config");
    const q = new URLSearchParams({ limit: "100", ...(after ? { after } : {}) });
    const json = await this.get(cfg, `${encodeURIComponent(cfg.wabaId)}/message_templates?${q}`);
    return { data: Array.isArray(json.data) ? json.data : [], after: json.paging?.cursors?.after ?? null };
  }

  async listMessages(cfg: KapsoConfig, q: { since: string; after?: string | null }): Promise<Page<Json>> {
    const params = new URLSearchParams({
      since: q.since,
      limit: "100",
      fields: "kapso(direction,status,processing_status,origin,phone_number,has_media,whatsapp_conversation_id,contact_name,content,media_url,media_data,transcript)",
      ...(q.after ? { after: q.after } : {}),
    });
    const json = await this.get(cfg, `${encodeURIComponent(cfg.phoneNumberId)}/messages?${params}`);
    return { data: Array.isArray(json.data) ? json.data : [], after: json.paging?.cursors?.after ?? null };
  }

  async ping(cfg: KapsoConfig): Promise<{ ok: boolean; status: number; message: string }> {
    if (!cfg.apiKey) return { ok: false, status: 0, message: "Aucune clé Kapso configurée." };
    if (!cfg.phoneNumberId) return { ok: false, status: 0, message: "Clé enregistrée : renseignez l'identifiant du numéro (Phone Number ID) dans WhatsApp → Automatisations pour tester la connexion." };
    try {
      await this.get(cfg, `${encodeURIComponent(cfg.phoneNumberId)}/conversations?limit=1`);
      return { ok: true, status: 200, message: "Connexion Kapso OK : clé et numéro acceptés." };
    } catch (e) {
      const err = e as KapsoHttpError;
      if (err.status === 401) return { ok: false, status: 401, message: "Clé refusée par Kapso : invalide ou révoquée." };
      if (err.status === 404) return { ok: false, status: 404, message: "Numéro introuvable chez Kapso : vérifiez le Phone Number ID." };
      if (err.status === 429) return { ok: false, status: 429, message: "Limite de requêtes Kapso atteinte : réessayez dans une minute." };
      return { ok: false, status: err.status || 0, message: `Kapso : ${err.message}` };
    }
  }

  /* ── HTTP ─────────────────────────────────────────────────────────── */

  private headers(cfg: KapsoConfig) {
    return { "X-API-Key": cfg.apiKey, "Content-Type": "application/json", Accept: "application/json" };
  }

  private async send(cfg: KapsoConfig, path: string, body: Json): Promise<SendResult> {
    if (!cfg.apiKey || !cfg.phoneNumberId) return { ok: false, status: 0, code: "config", message: "Kapso non configuré (clé ou numéro manquant)." };
    let res: Response;
    try {
      res = await fetch(`${this.base}/${encodeURIComponent(cfg.phoneNumberId)}/${path}`, {
        method: "POST",
        headers: this.headers(cfg),
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (e) {
      const message = isTimeoutError(e) ? "délai dépassé" : describeNetworkError(e, [cfg.apiKey]).detail;
      return { ok: false, status: 0, code: "network", message };
    }
    const json = (await res.json().catch(() => ({}))) as Json;
    if (res.ok) {
      const msg = Array.isArray(json.messages) ? json.messages[0] : null;
      if (msg?.id) return { ok: true, wamid: String(msg.id), status: String(msg.message_status ?? "accepted") };
      return { ok: false, status: res.status, code: "no_id", message: "réponse Kapso sans identifiant de message" };
    }
    return { ok: false, ...this.errorOf(res, json, cfg.apiKey) };
  }

  private async get(cfg: KapsoConfig, path: string): Promise<Json> {
    if (!cfg.apiKey) throw new KapsoHttpError("clé Kapso manquante", 0, "config");
    let res: Response;
    try {
      res = await fetch(`${this.base}/${path}`, { method: "GET", headers: this.headers(cfg), signal: AbortSignal.timeout(TIMEOUT_MS) });
    } catch (e) {
      throw new KapsoHttpError(isTimeoutError(e) ? "délai dépassé" : describeNetworkError(e, [cfg.apiKey]).detail, 0, "network");
    }
    const json = (await res.json().catch(() => ({}))) as Json;
    if (!res.ok) {
      const err = this.errorOf(res, json, cfg.apiKey);
      throw new KapsoHttpError(err.message, err.status, err.code, err.retryAfter);
    }
    return json;
  }

  /** Erreur Meta ({ error: { message, code } }) ou Kapso ({ error: "…", code: "…" }) → forme commune, sans secret. */
  private errorOf(res: Response, json: Json, key: string) {
    const retry = Number(res.headers.get("retry-after"));
    const e = json?.error;
    const code = String((typeof e === "object" ? e?.code : json?.code) ?? res.status);
    const message = scrubSecrets(typeof e === "object" ? (e?.message ?? `HTTP ${res.status}`) : (e ?? `HTTP ${res.status}`), [key], 300);
    if (res.status >= 500) this.logger.warn(`Kapso HTTP ${res.status} : ${message}`);
    return { status: res.status, code, message, ...(Number.isFinite(retry) && retry > 0 ? { retryAfter: retry } : {}) };
  }
}

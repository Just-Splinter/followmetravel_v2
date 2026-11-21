import { Injectable, OnModuleInit, Optional } from "@nestjs/common";
import { badRequest } from "../common/errors";
import { SecretsService } from "../secrets/secrets.service";
import { isCswOpen, waRecipient, type Origin } from "../chat/chat.core";
import { ChatStore, type ContactRow, type ConversationRow, type MessageRow } from "../chat/chat.store";
import { KapsoClient, type KapsoApi, type KapsoConfig, type SendResult } from "./kapso.client";
import { parseProvider, wwebWamid, type Provider } from "./wweb.core";
import type { WwebMedia } from "./wweb.client";
import { WwebTransport } from "./wweb.transport";

/**
 * Envoi des messages WhatsApp et enregistrement dans le fil, par le
 * fournisseur actif (un seul à la fois, réglage `connection.provider`) :
 *  - kapso (défaut) : API Cloud de Meta via Kapso. Message libre seulement
 *    dans la fenêtre de 24 h ; en dehors, un modèle approuvé ;
 *  - wweb : WhatsApp Web (worker wweb/, QR code du numéro de l'agence). Pas
 *    de modèle Meta ni de fenêtre de 24 h, mais un garde-fou : pas de message
 *    libre à un contact qui ne nous a jamais écrit (sauf dossier existant).
 * Chaque envoi est d'abord écrit « pending », puis reçoit son identifiant
 * (les statuts sent / delivered / read / failed arrivent par webhook ou par
 * les accusés du worker).
 */

export interface Connection {
  provider: Provider;
  phoneNumberId: string;
  wabaId: string;
  displayPhone: string;
  /** Interrupteur général des envois WhatsApp. */
  enabled: boolean;
}

export function parseConnection(raw: unknown): Connection {
  const r = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const id = (v: unknown) => String(v ?? "").replace(/[^\d]/g, "").slice(0, 40);
  return {
    provider: parseProvider(r.provider),
    phoneNumberId: id(r.phoneNumberId),
    wabaId: id(r.wabaId),
    displayPhone: String(r.displayPhone ?? "").replace(/[^\d+ ]/g, "").slice(0, 30),
    enabled: r.enabled === true,
  };
}

export interface SendMeta {
  origin: Origin;
  authorId?: string | null;
  authorName?: string | null;
  runId?: string | null;
}

/** Destinataire WhatsApp Web : numéro international (chiffres) ou identifiant LID. */
export function wwebRecipient(c: { phone_e164?: string | null; bsuid?: string | null }): string | null {
  if (c.phone_e164) return c.phone_e164.replace(/^\+/, "");
  if (c.bsuid?.startsWith("lid:")) return c.bsuid;
  return null;
}

@Injectable()
export class WhatsappSender implements OnModuleInit {
  constructor(
    private readonly store: ChatStore,
    private readonly secrets: SecretsService,
    @Optional() kapsoClient?: KapsoClient,
    @Optional() readonly wweb?: WwebTransport,
  ) {
    this.kapso = kapsoClient as KapsoApi;
  }

  /** Client Kapso (remplacé par un faux dans les tests). */
  kapso: KapsoApi;

  onModuleInit() {
    // Paramètres → Intégrations : test de la clé Kapso avec le numéro configuré.
    this.secrets.registerTester?.("KAPSO_API_KEY", async (key) => {
      const conn = await this.connection();
      return this.kapso.ping({ apiKey: key, phoneNumberId: conn.phoneNumberId, wabaId: conn.wabaId });
    });
    this.secrets.registerTester?.("KAPSO_WEBHOOK_SECRET", async (key) => ({
      ok: key.length >= 16,
      status: 0,
      message: key.length >= 16
        ? "Secret enregistré : il est vérifié sur chaque webhook reçu (signature X-Webhook-Signature). Envoyez un message de test au numéro pour le contrôler."
        : "Secret trop court : copiez le secret complet affiché par Kapso.",
    }));
  }

  async connection(): Promise<Connection> {
    return parseConnection((await this.store.settings()).connection);
  }

  async provider(): Promise<Provider> {
    return (await this.connection()).provider;
  }

  async config(): Promise<KapsoConfig & { enabled: boolean }> {
    const conn = await this.connection();
    return { apiKey: await this.secrets.get("KAPSO_API_KEY"), phoneNumberId: conn.phoneNumberId, wabaId: conn.wabaId, enabled: conn.enabled };
  }

  /** Prêt à envoyer : interrupteur général, puis clé et numéro (Kapso) ou worker configuré et envois non suspendus (WhatsApp Web). */
  async ready(): Promise<{ ok: boolean; reason?: string }> {
    const conn = await this.connection();
    if (conn.provider === "wweb") {
      if (!this.wweb?.configured()) return { ok: false, reason: "WhatsApp Web non configuré (WWEB_URL et WWEB_SHARED_SECRET de l'API)" };
      if (!conn.enabled) return { ok: false, reason: "envois WhatsApp désactivés" };
      const st = await this.wweb.state();
      if (st.paused) return { ok: false, reason: `envois WhatsApp Web suspendus : ${st.reason ?? "voir WhatsApp → Automatisations"}` };
      return { ok: true };
    }
    const c = await this.config();
    if (!c.apiKey) return { ok: false, reason: "clé Kapso absente (Paramètres → Intégrations)" };
    if (!c.phoneNumberId) return { ok: false, reason: "numéro WhatsApp non configuré" };
    if (!c.enabled) return { ok: false, reason: "envois WhatsApp désactivés" };
    return { ok: true };
  }

  /**
   * Réponse libre possible dans cette conversation ? Kapso : fenêtre de 24 h
   * ouverte. WhatsApp Web : le contact nous a déjà écrit, ou la conversation
   * est reliée à un dossier.
   */
  async canReplyFreely(conv: ConversationRow, contact: ContactRow | null, now = new Date()): Promise<{ ok: boolean; provider: Provider; message?: string; code?: string }> {
    const provider = await this.provider();
    if (provider === "wweb") {
      const ok = !!(contact?.last_inbound_at || conv.last_inbound_at || conv.reservation_id);
      return ok ? { ok, provider } : { ok, provider, code: "wa_never_wrote", message: "WhatsApp Web : ce contact ne nous a jamais écrit. Pour éviter le blocage du numéro, attendez son premier message (ou reliez la conversation à son dossier)." };
    }
    const ok = isCswOpen(conv, now);
    return ok ? { ok, provider } : { ok, provider, code: "wa_window_closed", message: "Fenêtre de 24 h fermée : seul un modèle WhatsApp approuvé peut être envoyé." };
  }

  private async record(conv: ConversationRow, m: Partial<MessageRow>, meta: SendMeta, result: SendResult): Promise<MessageRow> {
    const { message } = await this.store.insertMessage({
      conversation_id: conv.id,
      channel: "whatsapp",
      direction: "out",
      origin: meta.origin,
      author_id: meta.authorId ?? null,
      author_name: meta.authorName ?? null,
      agent_run_id: meta.runId ?? null,
      ...m,
      wamid: result.ok ? result.wamid : null,
      status: result.ok ? "pending" : "failed",
      error_code: result.ok ? null : result.code,
      error_title: result.ok ? null : result.message.slice(0, 300),
      sent_at: result.ok ? new Date() : null,
    });
    if (result.ok) {
      const now = new Date();
      const human = meta.origin === "human_dashboard";
      await this.store.updateConversation(conv.id, {
        last_outbound_at: now,
        last_message_at: now,
        ...(conv.first_response_at ? {} : { first_response_at: now }),
        ...(meta.origin === "agent" && !conv.first_agent_response_at ? { first_agent_response_at: now } : {}),
        ...(human && !conv.first_human_response_at ? { first_human_response_at: now } : {}),
      });
    }
    return message;
  }

  /** Message libre : fenêtre de 24 h ouverte (Kapso) ou contact connu (WhatsApp Web). */
  async sendText(conv: ConversationRow, contact: ContactRow, text: string, meta: SendMeta): Promise<MessageRow> {
    const can = await this.canReplyFreely(conv, contact);
    if (!can.ok) throw badRequest(can.message!, can.code);
    if (contact.blocked) throw badRequest("Contact bloqué.");
    if (can.provider === "wweb") {
      const ready = await this.ready();
      if (!ready.ok) throw badRequest(`WhatsApp indisponible : ${ready.reason}.`, "wa_unavailable");
      const { message, result } = await this.sendWweb(conv, contact, text, meta, `msg:${conv.id}:${Date.now()}:${Math.random().toString(36).slice(2, 8)}`);
      if (!result.ok) throw badRequest(`Message WhatsApp non envoyé : ${result.message}`, "wa_send_failed");
      return message;
    }
    const to = waRecipient(contact);
    if (!to) throw badRequest("Contact sans numéro ni identifiant WhatsApp.");
    const cfg = await this.config();
    const result = await this.kapso.sendText(cfg, to, text);
    const msg = await this.record(conv, { type: "text", body: text }, meta, result);
    if (!result.ok) throw badRequest(`Message WhatsApp non envoyé : ${result.message}`, "wa_send_failed");
    return msg;
  }

  /**
   * Envoi par WhatsApp Web (texte local d'une notification, ou réponse) ;
   * `idempotencyKey` : un renvoi (pod relancé, nouvel essai) ne double pas le message.
   */
  async sendWweb(
    conv: ConversationRow,
    contact: ContactRow,
    text: string,
    meta: SendMeta,
    idempotencyKey: string,
    extra: { category?: string | null; media?: WwebMedia | null } = {},
  ): Promise<{ message: MessageRow; result: SendResult }> {
    const to = wwebRecipient(contact);
    const failed = (code: string, message: string): SendResult => ({ ok: false, status: 0, code, message });
    const media = extra.media ?? null;
    // Fichier joint : un seul message WhatsApp (le texte devient la légende), noté avec le nom du fichier.
    const row: Partial<MessageRow> = media
      ? { type: media.mimetype === "application/pdf" ? "document" : "image", body: text, media_type: media.mimetype, media_name: media.filename, category: extra.category ?? null }
      : { type: "text", body: text, category: extra.category ?? null };
    if (!to || !this.wweb) {
      const result = failed(to ? "config" : "no_recipient", to ? "WhatsApp Web non configuré" : "contact sans numéro");
      return { message: await this.record(conv, row, meta, result), result };
    }
    const r = await this.wweb.send(to, text, idempotencyKey, media);
    const result: SendResult = r.ok ? { ok: true, wamid: wwebWamid(r.id), status: "sent" } : { ok: false, status: r.status, code: r.code, message: r.message };
    // Un renvoi idempotent déjà enregistré : même message (wamid unique).
    const message = await this.record(conv, row, meta, result);
    return { message, result };
  }

  /**
   * Fichier envoyé dans une conversation (programme, document du dossier) :
   * PDF en document, image en photo, `caption` en légende. WhatsApp Web
   * seulement : avec Kapso, un fichier hors fenêtre de 24 h demande un modèle
   * à en-tête document validé par Meta (pas encore pris en charge).
   */
  async sendFile(conv: ConversationRow, contact: ContactRow, file: WwebMedia, caption: string, meta: SendMeta): Promise<MessageRow> {
    const can = await this.canReplyFreely(conv, contact);
    if (can.provider !== "wweb") throw badRequest("Envoi de fichiers : disponible avec WhatsApp Web seulement pour le moment.", "wa_files_wweb_only");
    if (!can.ok) throw badRequest(can.message!, can.code);
    if (contact.blocked) throw badRequest("Contact bloqué.");
    const ready = await this.ready();
    if (!ready.ok) throw badRequest(`WhatsApp indisponible : ${ready.reason}.`, "wa_unavailable");
    const key = `file:${conv.id}:${Date.now()}:${Math.random().toString(36).slice(2, 8)}`;
    const { message, result } = await this.sendWweb(conv, contact, caption.trim().slice(0, 1000), meta, key, { media: file });
    if (!result.ok) throw badRequest(`Fichier non envoyé : ${result.message}`, "wa_send_failed");
    return message;
  }

  /** Modèle approuvé (hors fenêtre, notifications, relances). `preview` : texte rempli affiché dans le fil. */
  async sendTemplate(
    conv: ConversationRow,
    contact: ContactRow,
    t: { name: string; language: string; category: string; components: Record<string, unknown>[]; preview: string },
    meta: SendMeta,
  ): Promise<{ message: MessageRow; result: SendResult }> {
    const to = waRecipient(contact);
    if (!to) return { message: null as unknown as MessageRow, result: { ok: false, status: 0, code: "no_recipient", message: "contact sans numéro ni BSUID" } };
    const cfg = await this.config();
    const result = await this.kapso.sendTemplate(cfg, to, { name: t.name, language: t.language, components: t.components }, t.category === "MARKETING");
    const message = await this.record(conv, { type: "template", body: t.preview, template_name: t.name, category: t.category }, meta, result);
    return { message, result };
  }
}


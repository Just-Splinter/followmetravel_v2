import { Injectable, OnModuleInit, Optional } from "@nestjs/common";
import { badRequest } from "../common/errors";
import { SecretsService } from "../secrets/secrets.service";
import { isCswOpen, waRecipient, type Origin } from "../chat/chat.core";
import { ChatStore, type ContactRow, type ConversationRow, type MessageRow } from "../chat/chat.store";
import { KapsoClient, type KapsoApi, type KapsoConfig, type SendResult } from "./kapso.client";

/**
 * Envoi des messages WhatsApp (via Kapso) et enregistrement dans le fil.
 * Message libre : seulement dans la fenêtre de 24 h ; en dehors, un modèle
 * approuvé. Chaque envoi est d'abord écrit « pending », puis reçoit son
 * wamid (les statuts sent / delivered / read / failed arrivent par webhook).
 */

export interface Connection {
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

@Injectable()
export class WhatsappSender implements OnModuleInit {
  constructor(
    private readonly store: ChatStore,
    private readonly secrets: SecretsService,
    @Optional() kapsoClient?: KapsoClient,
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

  async config(): Promise<KapsoConfig & { enabled: boolean }> {
    const conn = await this.connection();
    return { apiKey: await this.secrets.get("KAPSO_API_KEY"), phoneNumberId: conn.phoneNumberId, wabaId: conn.wabaId, enabled: conn.enabled };
  }

  /** Prêt à envoyer : clé, numéro et interrupteur général. */
  async ready(): Promise<{ ok: boolean; reason?: string }> {
    const c = await this.config();
    if (!c.apiKey) return { ok: false, reason: "clé Kapso absente (Paramètres → Intégrations)" };
    if (!c.phoneNumberId) return { ok: false, reason: "numéro WhatsApp non configuré" };
    if (!c.enabled) return { ok: false, reason: "envois WhatsApp désactivés" };
    return { ok: true };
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

  /** Message libre (fenêtre de 24 h ouverte). */
  async sendText(conv: ConversationRow, contact: ContactRow, text: string, meta: SendMeta): Promise<MessageRow> {
    if (!isCswOpen(conv)) throw badRequest("Fenêtre de 24 h fermée : seul un modèle WhatsApp approuvé peut être envoyé.", "wa_window_closed");
    const to = waRecipient(contact);
    if (!to) throw badRequest("Contact sans numéro ni identifiant WhatsApp.");
    if (contact.blocked) throw badRequest("Contact bloqué.");
    const cfg = await this.config();
    const result = await this.kapso.sendText(cfg, to, text);
    const msg = await this.record(conv, { type: "text", body: text }, meta, result);
    if (!result.ok) throw badRequest(`Message WhatsApp non envoyé : ${result.message}`, "wa_send_failed");
    return msg;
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

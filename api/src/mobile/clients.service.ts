import { Injectable, Optional } from "@nestjs/common";
import { AuditService } from "../audit/audit.service";
import { ChatStore, type ContactRow } from "../chat/chat.store";
import type { Row } from "../collections/documents.service";
import type { Caller } from "../collections/policies";
import { badRequest, notFound } from "../common/errors";
import { DossiersService } from "./dossiers.service";
import { parseNotes } from "./dossiers.core";
import { MobileRepo } from "./mobile.repo";
import { phoneKey, toE164 } from "./rules";

export const CONSENT_KINDS = ["whatsapp_utility", "whatsapp_marketing", "email_marketing"] as const;
export type ConsentKind = (typeof CONSENT_KINDS)[number];
const ALIASES: Record<string, ConsentKind> = { email: "email_marketing", whatsapp: "whatsapp_utility", offers: "whatsapp_marketing" };

const iso = (d: unknown) => (d ? new Date(d as string).toISOString() : null);
const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);

/** Consentements (loi 09-08) : WhatsApp suivi du dossier, WhatsApp offres, email offres — date et source. */
export function consentsView(contact: ContactRow | null, client: Record<string, unknown> | null) {
  return {
    whatsappUtility: { granted: !!contact?.utility_opt_in_at && !contact?.utility_opt_out_at && !contact?.blocked, at: iso(contact?.utility_opt_in_at), source: contact?.utility_opt_in_source ?? null, withdrawnAt: iso(contact?.utility_opt_out_at) },
    whatsappMarketing: { granted: contact?.marketing_status === "opted_in" && !contact?.blocked, status: contact?.marketing_status ?? "unknown", at: iso(contact?.marketing_opt_in_at), source: contact?.marketing_opt_in_source ?? null },
    emailMarketing: { granted: client?.newsletter === true && !client?.emailOptOutAt, at: null as string | null, source: str(client?.source), withdrawnAt: str(client?.emailOptOutAt) },
  };
}

/** Fiche client (SPECS M14) : dossiers, paiements, avoirs, conversations, consentements. */
@Injectable()
export class ClientsService {
  now = () => Date.now();

  constructor(
    private readonly repo: MobileRepo,
    private readonly dossiers: DossiersService,
    private readonly audit: AuditService,
    @Optional() private readonly chat?: ChatStore,
  ) {}

  private async client(id: string): Promise<Row> {
    const row = await this.repo.findRowOrNull("clients", id);
    if (!row) throw notFound("document_not_found", "Client introuvable.");
    return row;
  }

  private async contactOf(d: Record<string, unknown>): Promise<ContactRow | null> {
    if (!this.chat) return null;
    const phone = toE164(d.phone);
    return phone ? this.chat.contactByPhone(phone) : null;
  }

  async detail(id: string) {
    const row = await this.client(id);
    const d = row.data;
    const email = str(d.email)?.toLowerCase() ?? null;
    const pk = phoneKey(d.phone);
    const idx = await this.dossiers.index();
    const mine = idx.items.filter((i) => i.summary.kind === "reservation" && ((email && i.email?.toLowerCase() === email) || (pk && phoneKey(i.summary.phone) === pk)));
    const reservationIds = mine.map((i) => i.summary.id);
    const full = await Promise.all(reservationIds.slice(0, 50).map((rid) => this.repo.findRowOrNull("reservations", rid)));
    const payments = mine.flatMap((i) => i.payments.map((p) => ({ reservationId: i.summary.id, ref: i.summary.ref, date: p.date, amount: p.amount, method: p.method === "check" ? "cheque" : p.method })))
      .sort((a, b) => b.date.localeCompare(a.date));
    const credits = full.flatMap((r) => {
      const c = r?.data.cancellation as Record<string, unknown> | undefined;
      return r && c && Number(c.creditAmount) > 0 ? [{ reservationId: r.id, ref: str(r.data.ref), amount: Number(c.creditAmount), expiresAt: str(c.creditExpiresAt) }] : [];
    });
    const contact = await this.contactOf(d);
    const conversations = await this.repo.conversationsOf({ phone: toE164(d.phone), email, userId: contact?.user_id ?? null, reservationIds });
    return {
      id: row.id,
      name: str(d.name) ?? email ?? "Client",
      email,
      phone: toE164(d.phone) ?? str(d.phone),
      source: str(d.source),
      createdAt: row.created_at.toISOString(),
      notes: parseNotes(d.notes),
      totalSpent: Math.round(payments.reduce((s, p) => s + p.amount, 0) * 100) / 100,
      dossiers: mine.map((i) => i.summary).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
      payments,
      credits,
      conversations: conversations.map((c) => ({ id: c.id, channel: c.channel, status: c.status, lastMessageAt: iso(c.last_message_at), unread: c.unread, summary: c.summary })),
      consents: consentsView(contact, d),
    };
  }

  /** Retrait d'un accord à la demande du client : journalisé et appliqué tout de suite aux envois. */
  async withdraw(id: string, kindRaw: string, caller: Caller) {
    const kind = (CONSENT_KINDS.includes(kindRaw as ConsentKind) ? kindRaw : ALIASES[kindRaw]) as ConsentKind | undefined;
    if (!kind) throw badRequest(`Consentement inconnu (${CONSENT_KINDS.join(", ")}).`);
    const row = await this.client(id);
    const now = new Date(this.now());
    const label = { whatsapp_utility: "suivi du dossier sur WhatsApp", whatsapp_marketing: "offres sur WhatsApp", email_marketing: "offres par email" }[kind];
    if (kind === "email_marketing") {
      await this.repo.patch("clients", id, { newsletter: false, emailOptOutAt: now.toISOString() });
      await this.audit.record({ caller, collection: "clients", documentId: id, action: "consent", message: `Retrait de l'accord « ${label} » (à la demande du client, saisi par ${caller.name ?? caller.id} depuis l'application)` });
    } else {
      const contact = await this.contactOf(row.data);
      if (!contact || !this.chat) throw notFound("consent_not_found", "Aucun accord WhatsApp enregistré pour ce numéro.");
      const patch = kind === "whatsapp_utility" ? { utility_opt_out_at: now } : { marketing_status: "opted_out" };
      await this.chat.updateContact(contact.id, patch);
      await this.audit.record({ caller, collection: "chat_contacts", documentId: contact.id, action: "consent", message: `Retrait de l'accord « ${label} » (client ${String(row.data.name ?? id)}, saisi par ${caller.name ?? caller.id} depuis l'application)` });
    }
    const fresh = await this.client(id);
    return { kind, withdrawnAt: now.toISOString(), consents: consentsView(await this.contactOf(fresh.data), fresh.data) };
  }

  /** Email d'offres bloqué pour ce client (accord retiré) ? */
  static emailMarketingBlocked(clientData: Record<string, unknown> | null | undefined): boolean {
    return !!clientData?.emailOptOutAt;
  }

  /** Pour les tests et les autres modules : retraits connus d'un email. */
  async emailBlocked(email: string): Promise<boolean> {
    const rows = await this.repo.clients();
    return rows.some((r) => str(r.data.email)?.toLowerCase() === email.toLowerCase() && ClientsService.emailMarketingBlocked(r.data));
  }
}

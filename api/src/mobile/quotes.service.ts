import { Inject, Injectable, Optional } from "@nestjs/common";
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { AuditService } from "../audit/audit.service";
import { isCswOpen } from "../chat/chat.core";
import { ChatService } from "../chat/chat.service";
import { ChatStore, type ContactRow, type ConversationRow } from "../chat/chat.store";
import type { Caller } from "../collections/policies";
import { badRequest, notFound } from "../common/errors";
import { uniqueId } from "../common/ids";
import { conflict } from "../common/mobile-errors";
import { CONFIG, type Config } from "../config";
import { isPackageRow } from "../finance/finance.service";
import { isOmraData } from "../reservations/omra";
import { parseJSON } from "../reservations/pricing";
import { EmailsService } from "../mail/emails.service";
import { PdfService } from "../pdf/pdf.service";
import { DossiersService } from "./dossiers.service";
import { MobileRepo, type QuoteRow } from "./mobile.repo";
import { toE164 } from "./rules";
import { priceQuote, quoteBookingUrl, type QuoteInput } from "./quote.core";

/** Lien du PDF d'un devis (envoyé au client) : signé, valable 30 jours. */
const PDF_LINK_DAYS = 30;

const money = (n: number) => `${Math.round(n).toLocaleString("fr-FR").replace(/ | /g, " ")} DH`;

/**
 * Devis en une minute (SPECS M4) : prix calculé par le serveur (mêmes
 * règles que la réservation en ligne), PDF (mise en page du devis des
 * dossiers), lien de réservation pré-rempli, envoi WhatsApp ou email.
 */
@Injectable()
export class QuotesService {
  now = () => Date.now();
  private readonly key: Buffer;

  constructor(
    private readonly repo: MobileRepo,
    private readonly audit: AuditService,
    private readonly dossiers: DossiersService,
    @Inject(CONFIG) private readonly config: Config,
    @Optional() private readonly pdf?: PdfService,
    @Optional() private readonly emails?: EmailsService,
    @Optional() private readonly chatStore?: ChatStore,
    @Optional() private readonly chat?: ChatService,
  ) {
    this.key = createHash("sha256").update(`${config.cookie.secret}|quote-pdf-link`).digest();
  }

  private sign(id: string, exp: number) {
    return createHmac("sha256", this.key).update(`${id}.${exp}`).digest("base64url").slice(0, 32);
  }

  pdfUrl(id: string) {
    const exp = Math.floor(this.now() / 1000) + PDF_LINK_DAYS * 86_400;
    return `${this.config.apiPublicUrl}/v1/quotes/${encodeURIComponent(id)}/pdf?exp=${exp}&t=${this.sign(id, exp)}`;
  }

  /** Lien signé valide (client sans compte) ? */
  validLink(id: string, exp: unknown, token: unknown): boolean {
    const e = Number(exp);
    if (!Number.isInteger(e) || e * 1000 < this.now() || typeof token !== "string") return false;
    const expected = this.sign(id, e);
    return token.length === expected.length && timingSafeEqual(Buffer.from(token), Buffer.from(expected));
  }

  private view(q: QuoteRow) {
    return {
      id: q.id,
      prospectId: q.prospect_id,
      packageId: q.package_id,
      departureFrom: q.departure_from,
      total: Number(q.total),
      lines: (q.data.lines ?? []) as unknown[],
      pdfUrl: this.pdfUrl(q.id),
      bookingUrl: q.booking_url,
      createdAt: q.created_at.toISOString(),
      sentAt: q.sent_at?.toISOString() ?? null,
      channel: q.sent_channel,
    };
  }

  async create(caller: Caller, body: Record<string, unknown>) {
    const packageId = String(body?.packageId ?? "");
    const pkg = packageId ? await this.repo.findRowOrNull("products", packageId) : null;
    if (!pkg || (!isPackageRow(pkg) && !isOmraData(parseJSON(pkg.data.data, {})))) throw notFound("document_not_found", "Voyage introuvable.");
    const prospectId = typeof body?.prospectId === "string" && body.prospectId ? body.prospectId : null;
    const prospect = prospectId ? await this.repo.findRowOrNull("clients", prospectId) : null;
    if (prospectId && !prospect) throw notFound("document_not_found", "Prospect introuvable.");
    const departureFrom = String(body?.departureFrom ?? "").trim();
    if (!departureFrom) throw badRequest("departureFrom obligatoire (date du départ).");
    const input: QuoteInput = {
      packageId, departureFrom,
      category: typeof body.category === "string" || typeof body.category === "number" ? body.category : null,
      hotels: body.hotels,
      rooms: Array.isArray(body.rooms) ? (body.rooms as QuoteInput["rooms"]) : [],
      children: Number(body.children) || 0,
      pax: Number(body.pax) || undefined,
      supplements: body.supplements,
    };
    const priced = priceQuote(pkg, input, new Date(this.now()));
    if (priced.closed) throw conflict(priced.omra ? "formula_closed" : "departure_closed", priced.omra ? "Cette formule Omra est fermée : plus proposée en devis." : "Ce départ est fermé à la réservation.");
    if (!priced.verified) throw badRequest(`Prix non calculable : ${priced.reason}.`, "price_unverified");
    const id = uniqueId();
    const bookingUrl = quoteBookingUrl(this.config.seo?.siteUrl ?? "https://www.followmetravel.ma", packageId, priced, id);
    const reservation = {
      ...priced.reservation,
      userName: prospect ? String(prospect.data.name ?? "") : String(body.clientName ?? "").slice(0, 120),
      userEmail: prospect ? String(prospect.data.email ?? "") : "",
      participants: prospect ? [{ fullName: String(prospect.data.name ?? ""), phone: String(prospect.data.phone ?? ""), email: String(prospect.data.email ?? "") }] : [],
    };
    const row = await this.repo.insertQuote({
      id, prospect_id: prospectId, package_id: packageId, departure_from: priced.travelStart ?? departureFrom, total: priced.total,
      data: { request: input, lines: priced.lines, reservation, omra: priced.omra },
      booking_url: bookingUrl, created_by: caller.id, created_by_name: caller.name ?? null,
    });
    await this.audit.record({ caller, collection: prospectId ? "clients" : "quotes", documentId: prospectId ?? id, action: "document", message: `Devis ${String(pkg.data.title ?? "")} : ${money(priced.total)} (${priced.pax} voyageur(s)) — application mobile` });
    return this.view(row);
  }

  async get(id: string) {
    const q = await this.repo.quote(id);
    if (!q) throw notFound("quote_not_found", "Devis introuvable.");
    return q;
  }

  async pdfOf(id: string) {
    if (!this.pdf) throw badRequest("PDF indisponible.");
    const q = await this.get(id);
    return this.pdf.renderQuote({ id: q.id, data: q.data.reservation ?? {}, createdAt: q.created_at });
  }

  /** `{ channel: "whatsapp" | "email", phone?, email? }` — coordonnées du prospect par défaut. */
  async send(id: string, caller: Caller, body: Record<string, unknown>) {
    const q = await this.get(id);
    const channel = body?.channel === "email" ? "email" : body?.channel === "whatsapp" ? "whatsapp" : null;
    if (!channel) throw badRequest("channel : whatsapp ou email.");
    const prospect = q.prospect_id ? await this.repo.findRowOrNull("clients", q.prospect_id) : null;
    const title = String(q.data.reservation?.packageTitle ?? "votre voyage");
    const name = String(prospect?.data.name ?? q.data.reservation?.userName ?? "").split(" ")[0];
    const pdfUrl = this.pdfUrl(q.id);
    let to: string;
    if (channel === "email") {
      to = String(body?.email ?? prospect?.data.email ?? "").trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) throw badRequest("Aucune adresse email pour ce prospect.", "no_recipient");
      if (!this.emails || !this.pdf) throw badRequest("Envoi d'emails indisponible.");
      const doc = await this.pdfOf(id);
      await this.emails.sendToClient({
        to, subject: `Votre devis — ${title}`, kind: "quote",
        paragraphs: [`Bonjour${name ? ` ${name}` : ""},`, `Voici votre devis pour ${title} : ${money(Number(q.total))}. Le détail est dans le PDF joint (sous réserve de disponibilité au moment de la réservation).`, "Pour réserver, il suffit de suivre le lien : le départ, la formule et l'hôtel sont déjà choisis."],
        link: q.booking_url ? { url: q.booking_url, label: "Réserver ce voyage" } : undefined,
        attachments: [{ filename: doc.filename, content: doc.buffer }],
      });
    } else {
      const phone = toE164(body?.phone ?? prospect?.data.phone);
      if (!phone) throw badRequest("Aucun numéro de téléphone pour ce prospect.", "no_recipient");
      to = phone;
      await this.sendWhatsapp(phone, caller, [
        `Bonjour${name ? ` ${name}` : ""},`,
        `Voici votre devis pour ${title} : ${money(Number(q.total))}.`,
        `Le détail (PDF) : ${pdfUrl}`,
        q.booking_url ? `Pour réserver (départ, formule et hôtel déjà choisis) : ${q.booking_url}` : "",
      ].filter(Boolean).join("\n"));
    }
    await this.repo.markQuoteSent(id, channel);
    await this.audit.record({ caller, collection: q.prospect_id ? "clients" : "quotes", documentId: q.prospect_id ?? id, action: channel === "email" ? "email" : "whatsapp", message: `Devis de ${money(Number(q.total))} envoyé par ${channel === "email" ? `email à ${to}` : "WhatsApp"}` });
    this.dossiers.invalidate();
    return { sent: true, channel, to, pdfUrl, bookingUrl: q.booking_url };
  }

  /**
   * Message WhatsApp libre dans la conversation du contact : seulement
   * dans la fenêtre de 24 h (sinon un modèle validé par Meta est nécessaire).
   */
  async sendWhatsapp(phone: string, caller: Caller, text: string) {
    if (!this.chatStore || !this.chat) throw badRequest("WhatsApp indisponible.");
    const contact = await this.chatStore.contactByPhone(phone);
    const conv = contact
      ? (await this.chatStore.query<ConversationRow>("SELECT * FROM chat_conversations WHERE contact_id = $1 AND channel = 'whatsapp' ORDER BY last_message_at DESC NULLS LAST LIMIT 1", [contact.id])).rows[0]
      : undefined;
    if (!contact || !conv || !isCswOpen(conv, new Date(this.now()))) {
      throw conflict("wa_window_closed", "Pas de conversation WhatsApp ouverte depuis moins de 24 h avec ce client : envoyez un modèle depuis Messages ou utilisez l'email.");
    }
    return this.chat.deliver(conv, contact as ContactRow, text, { origin: "human_dashboard", authorId: caller.id, authorName: caller.name ?? null });
  }
}

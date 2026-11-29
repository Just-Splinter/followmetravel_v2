import { Injectable } from "@nestjs/common";
import sharp from "sharp";
import { Agency, AgencyService, cancellationLines } from "../agency/agency";
import { DocumentsService, Row } from "../collections/documents.service";
import { DbService } from "../db/db.service";
import { badRequest, notFound } from "../common/errors";
import { Limiter } from "../common/limiter";
import { financeOf } from "../finance/schedule";
import { PackageData, lineItems, parseJSON } from "../reservations/pricing";
import { omraProgram, type OmraData } from "../reservations/omra";
import { addDays, todayIso, travelPeriod } from "../reservations/travel-dates";
import { GOLD, Layout, clean, frDate, money } from "./layout";
import { renderCgv } from "./cgv";
import { departureDetails, departureHotelIds, renderDepartureSections, reservationDeparture, type CatalogueHotel, type DepartureDetails } from "./departure";
import { FicheRenderer } from "./fiche";
import { hotelStays, type HotelStay } from "./stays";
import { amountInWords } from "./words";

export const DOCUMENT_TYPES = ["reservation", "facture", "cgv", "devis", "contrat", "programme", "recu", "voucher", "echeancier"] as const;
export type DocumentType = (typeof DOCUMENT_TYPES)[number];

export const DOCUMENT_LABELS: Record<DocumentType, string> = {
  reservation: "Fiche de réservation",
  cgv: "Conditions de vente",
  devis: "Devis",
  contrat: "Contrat de vente",
  programme: "Programme du voyage",
  facture: "Facture",
  recu: "Reçu de paiement",
  voucher: "Bon d'échange hôtel",
  echeancier: "Échéancier de paiement",
};

// Mémoire : le pod de l'API a un plafond fixe (infra/k8s/api.yaml). libvips
// garde par défaut un cache d'opérations et un fil par cœur ; inutile ici,
// où l'on convertit une photo par document.
sharp.cache(false);
sharp.concurrency(1);

/** PDF générés en même temps ; les suivants attendent (pics mémoire évités). */
const RENDER_CONCURRENCY = 2;
/** Photo source refusée au-delà (téléchargement et décodage). */
const MAX_PHOTO_BYTES = 15 * 1024 * 1024;
const MAX_PHOTO_PIXELS = 40_000_000;
/** Photos converties gardées en mémoire (une par destination, ~100 Ko chacune). */
const PHOTO_CACHE_SIZE = 24;
const PHOTO_CACHE_TTL = 3600_000;

const METHODS: Record<string, string> = {
  cash: "Espèces", transfer: "Virement", card: "Carte bancaire", check: "Chèque", credit: "Avoir", other: "Autre",
};

interface Participant {
  fullName?: string; civility?: string; phone?: string; email?: string; birthDate?: string;
  nationality?: string; passportNumber?: string; passportExpiry?: string;
}
interface Payment { id?: string; $id?: string; date?: string; amount?: number; method?: string; reference?: string; note?: string }
interface ResHotel { name?: string; hotelId?: string; rooms?: { type?: string; qty?: unknown }[]; pax?: unknown; stays?: unknown }

interface Context {
  r: Record<string, any>;
  row: Row;
  agency: Agency;
  pkg: PackageData & Record<string, any>;
  pkgTop: Record<string, any>;
  participants: Participant[];
  payments: Payment[];
  hotels: ResHotel[];
  finance: ReturnType<typeof financeOf>;
  /** Vols et hôtels par étape du départ (documents client). */
  departure?: DepartureDetails;
}

@Injectable()
export class PdfService {
  private readonly renders = new Limiter(RENDER_CONCURRENCY);
  private readonly photos = new Map<string, { value: Promise<Buffer | null>; until: number }>();

  constructor(
    private readonly docs: DocumentsService,
    private readonly agencyService: AgencyService,
    private readonly db: DbService,
  ) {}

  /** Lien vers l'espace client (validation / annulation) sur le site de l'agence. */
  static clientSpaceUrl(a: Agency) {
    const site = a.website ? (a.website.startsWith("http") ? a.website : `https://${a.website}`) : "";
    return `${site.replace(/\/$/, "")}/profil#reservations`;
  }

  private async agentName(userId: unknown): Promise<string | null> {
    if (!userId) return null;
    const { rows } = await this.db.query<{ name: string; email: string }>("SELECT name, email FROM users WHERE id = $1", [String(userId)]);
    return rows[0] ? rows[0].name || rows[0].email : null;
  }

  /**
   * Photo de la destination pour la fiche, convertie en JPEG 900 px (pdfkit
   * ne lit que JPEG/PNG ; les images du site sont souvent en WebP ou AVIF).
   */
  private photo(url: unknown): Promise<Buffer | null> {
    if (typeof url !== "string" || !/^https?:\/\//.test(url)) return Promise.resolve(null);
    // Même photo pour tous les documents d'un dossier (et d'un voyage) :
    // convertie une fois, pas à chaque PDF.
    const hit = this.photos.get(url);
    if (hit && hit.until > Date.now()) return hit.value;
    const value = this.convertPhoto(url);
    this.photos.delete(url);
    this.photos.set(url, { value, until: Date.now() + PHOTO_CACHE_TTL });
    while (this.photos.size > PHOTO_CACHE_SIZE) this.photos.delete(this.photos.keys().next().value!);
    return value;
  }

  private async convertPhoto(url: string): Promise<Buffer | null> {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(6000) });
      if (!res.ok) return null;
      if (Number(res.headers.get("content-length") || 0) > MAX_PHOTO_BYTES) return null;
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length > MAX_PHOTO_BYTES) return null;
      return await sharp(buf, { limitInputPixels: MAX_PHOTO_PIXELS, sequentialRead: true })
        .rotate()
        .resize({ width: 900, withoutEnlargement: true })
        .jpeg({ quality: 78 })
        .toBuffer();
    } catch {
      return null;
    }
  }

  private async reservation(c: Context) {
    return new FicheRenderer({
      r: c.r,
      agency: c.agency,
      pkg: c.pkg,
      participants: c.participants,
      payments: c.payments,
      hotels: c.hotels,
      finance: c.finance,
      agentName: await this.agentName(c.r.assignedTo),
      photo: await this.photo(c.pkg.heroBg),
      clientSpaceUrl: PdfService.clientSpaceUrl(c.agency),
      departure: c.departure,
    }).render();
  }

  private async context(reservationId: string): Promise<Context> {
    const row = await this.docs.findRow("reservations", reservationId);
    const r = row.data as Record<string, any>;
    const agency = await this.agencyService.get();
    const pkgRow = r.packageId ? await this.docs.findRow("products", String(r.packageId)).catch(() => null) : null;
    const pkg = parseJSON<PackageData & Record<string, any>>(pkgRow?.data.data, {});
    const finance = financeOf(r, row.created_at, agency, todayIso());
    const hotels = parseJSON<ResHotel[]>(r.hotels, []);
    return {
      r,
      row,
      agency,
      pkg,
      pkgTop: (pkgRow?.data ?? {}) as Record<string, any>,
      participants: parseJSON<Participant[]>(r.participants, []).filter((p) => p && (p.fullName || p.passportNumber)),
      payments: parseJSON<Payment[]>(r.payments, []),
      hotels: Array.isArray(hotels) ? hotels : [],
      finance,
      departure: await this.departure(pkg, r, finance.travel?.travelStart ?? null),
    };
  }

  /** Vols et étapes du départ du dossier, hôtels du catalogue résolus (nom, adresse, téléphone). */
  private async departure(pkg: PackageData & Record<string, any>, r: Record<string, any>, travelStart: string | null): Promise<DepartureDetails> {
    const dep = reservationDeparture(pkg, r, travelStart);
    const catalogue = new Map<string, CatalogueHotel>();
    for (const id of departureHotelIds(dep)) {
      const h = await this.docs.findRow("hotels", id).catch(() => null);
      if (h) catalogue.set(id, h.data as CatalogueHotel);
    }
    return departureDetails(pkg, dep, travelStart, catalogue);
  }

  private clientBlock(l: Layout, c: Context) {
    const lead = c.participants[0];
    l.section("Client");
    l.keyValues([
      ["Nom", c.r.userName || lead?.fullName],
      ["Téléphone", lead?.phone],
      ["Email", c.r.userEmail || lead?.email],
      ["Référence dossier", c.r.ref],
    ]);
  }

  private tripBlock(l: Layout, c: Context) {
    l.section("Voyage");
    l.keyValues([
      ["Voyage", c.r.packageTitle],
      ["Formule", c.r.category || "—"],
      ["Départ", frDate(c.finance.travel?.travelStart) + (c.r.dateFrom ? ` (${c.r.dateFrom})` : "")],
      ["Retour", frDate(c.finance.travel?.travelEnd) + (c.r.dateTo ? ` (${c.r.dateTo})` : "")],
      ["Voyageurs", String(c.r.totalPax ?? c.participants.length)],
      ["Durée", c.pkg.durationLabel || "—"],
    ]);
  }

  private priceTable(l: Layout, c: Context, withPayments: boolean) {
    const items = lineItems(c.r, c.pkg);
    const totals: [string, string][] = [["Total TTC", money(c.finance.total)]];
    if (withPayments) {
      totals.push(["Déjà réglé", money(c.finance.paid)], ["Reste à payer", money(c.finance.remaining)]);
    }
    l.table(
      [
        { header: "Désignation", width: 50 },
        { header: "Quantité", width: 22 },
        { header: "Prix unitaire", width: 14, align: "right" },
        { header: "Montant", width: 14, align: "right" },
      ],
      items.map((i) => [i.label, i.quantity, i.unit !== undefined ? money(i.unit) : "", money(i.amount)]),
      { totals },
    );
  }

  private scheduleTable(l: Layout, c: Context) {
    const STATUS: Record<string, string> = { paid: "Réglée", partial: "Partielle", overdue: "En retard", due: "À régler ce jour", upcoming: "À venir" };
    if (!c.finance.installments.length) return;
    l.table(
      [
        { header: "Échéance", width: 34 },
        { header: "Date limite", width: 18 },
        { header: "Montant", width: 16, align: "right" },
        { header: "Reste", width: 16, align: "right" },
        { header: "Statut", width: 16 },
      ],
      c.finance.installments.map((i) => [i.label, frDate(i.dueDate), money(i.amount), money(i.remaining), STATUS[i.status]]),
    );
  }

  private bankBlock(l: Layout, a: Agency) {
    if (!a.rib) return;
    l.paragraph(`Règlement par virement : ${a.bankName ? `${a.bankName} — ` : ""}RIB ${a.rib}. Merci d'indiquer la référence du dossier en libellé.`, { muted: true });
  }

  private travellersTable(l: Layout, c: Context) {
    if (!c.participants.length) {
      l.paragraph("Liste des voyageurs à compléter.", { muted: true });
      return;
    }
    l.table(
      [
        { header: "#", width: 5 },
        { header: "Nom complet", width: 35 },
        { header: "Naissance", width: 15 },
        { header: "Passeport", width: 22 },
        { header: "Expiration", width: 15 },
      ],
      c.participants.map((p, i) => [
        String(i + 1),
        [p.civility, p.fullName].filter(Boolean).join(" "),
        frDate(p.birthDate),
        p.passportNumber || "—",
        frDate(p.passportExpiry),
      ]),
    );
  }

  // ── Documents ───────────────────────────────────────────────────

  private async devis(c: Context) {
    const issued = c.row.created_at.toISOString().slice(0, 10);
    const l = new Layout(c.agency, "Devis", [
      { label: "N°", value: `D-${c.r.ref || c.row.id}` },
      { label: "Date", value: frDate(issued) },
      { label: "Valable jusqu'au", value: frDate(addDays(issued, 7)) },
    ]);
    this.clientBlock(l, c);
    this.tripBlock(l, c);
    l.section("Détail du prix");
    this.priceTable(l, c, false);
    l.section("Conditions de paiement");
    this.scheduleTable(l, c);
    this.bankBlock(l, c.agency);
    l.section("Conditions d'annulation");
    for (const line of cancellationLines(c.pkg.cancellationPolicy ?? c.agency.cancellationPolicy)) l.paragraph(`• ${line}`);
    l.paragraph("Devis établi sous réserve de disponibilité au moment de la confirmation. Les prix sont exprimés en dirhams marocains, toutes taxes comprises.", { muted: true });
    return l.finish();
  }

  private async contrat(c: Context) {
    const l = new Layout(c.agency, "Contrat de vente", [
      { label: "Dossier", value: c.r.ref || c.row.id },
      { label: "Date", value: frDate(todayIso()) },
    ]);
    const a = c.agency;
    l.section("Entre les soussignés");
    l.paragraph(
      `${a.legalName || a.tradeName}${a.licenceNumber ? `, agence de voyages titulaire de la licence n° ${a.licenceNumber}` : ""}${a.address ? `, sise ${a.address}${a.city ? `, ${a.city}` : ""}` : ""}${a.ice ? `, ICE ${a.ice}` : ""}, ci-après « l'Agence »,`,
    );
    l.paragraph(`et ${c.r.userName || c.participants[0]?.fullName || "le client"}${c.r.userEmail ? ` (${c.r.userEmail})` : ""}, agissant en son nom et pour le compte des voyageurs listés ci-dessous, ci-après « le Client ».`);
    this.tripBlock(l, c);
    l.section("Voyageurs");
    this.travellersTable(l, c);
    l.section("Prix et modalités de paiement");
    this.priceTable(l, c, true);
    this.scheduleTable(l, c);
    this.bankBlock(l, a);
    l.section("Conditions d'annulation");
    l.paragraph("Toute annulation doit être notifiée par écrit. Les frais suivants s'appliquent sur le prix total du voyage :");
    for (const line of cancellationLines(c.pkg.cancellationPolicy ?? a.cancellationPolicy)) l.paragraph(`• ${line}`);
    l.section("Conditions générales");
    l.paragraph(
      a.cgvText
        ? a.cgvText.replace(/[#*_`>]/g, "")
        : `Le présent contrat est soumis aux conditions générales de vente de l'Agence, consultables sur ${a.website || "le site de l'Agence"} (rubrique CGV), dont le Client reconnaît avoir pris connaissance. Le Client est responsable de la validité de ses documents de voyage (passeport valable au moins 6 mois après le retour, visas, vaccins).`,
    );
    l.signatures("Le Client", "L'Agence");
    return l.finish();
  }

  private async programme(c: Context) {
    const l = new Layout(c.agency, "Programme du voyage", [{ label: "Dossier", value: c.r.ref || c.row.id }]);
    const p = c.pkg;
    l.paragraph(`${c.r.packageTitle || ""}`, { bold: true, size: 14 });
    l.paragraph([p.tagline, p.durationLabel].filter(Boolean).join(" — "), { muted: true });
    this.tripBlock(l, c);
    const departure = c.departure ?? { flights: [], stays: [] };
    renderDepartureSections(l, departure);
    const days: { num?: string; title?: string; theme?: string; activities?: { label?: string; optional?: boolean }[] }[] = Array.isArray(p.days) ? p.days : [];
    if (days.length) {
      l.section(p.itineraryTitle ? `Itinéraire — ${p.itineraryTitle}` : "Itinéraire");
      for (const d of days) {
        l.paragraph(`Jour ${d.num ?? ""} · ${d.title ?? ""}${d.theme ? ` — ${d.theme}` : ""}`, { bold: true });
        const acts = (d.activities || []).map((x) => `${x.label}${x.optional ? " (en option)" : ""}`).filter(Boolean);
        if (acts.length) l.paragraph(acts.map((x) => `• ${x}`).join("\n"));
      }
    }
    const sections: { title?: string; badge?: string; items?: { text?: string }[] }[] = Array.isArray(p.sections) ? p.sections : [];
    for (const s of sections) {
      if (!s.items?.length) continue;
      l.section(s.title || "Inclus");
      if (s.badge) l.paragraph(s.badge, { muted: true });
      l.paragraph(s.items.map((i) => `• ${i.text ?? ""}`).join("\n"));
    }
    // Hébergement : étapes du départ (déjà listées ci-dessus), sinon la formule (voyage)
    // ou les séjours par ville (Omra).
    const category = (p.hotelCategories || []).find((cat) => cat.label === c.r.category);
    const stays = hotelStays(c.r, p, c.hotels, c.finance.travel);
    if (!departure.stays.length && category?.hotels?.length) {
      l.section(`Hébergement — formule ${category.label}`);
      l.table(
        [{ header: "Hôtel", width: 50 }, { header: "Ville", width: 25 }, { header: "Nuits", width: 12, align: "center" }, { header: "Catégorie", width: 13, align: "center" }],
        category.hotels.map((h) => [h.name || "", h.city || "", String(h.nights ?? ""), h.stars ? `${h.stars}*` : ""]),
      );
    } else if (!departure.stays.length && stays.length) {
      l.section("Hébergement");
      l.table(
        [{ header: "Hôtel", width: 40 }, { header: "Ville", width: 20 }, { header: "Dates", width: 28 }, { header: "Nuits", width: 12, align: "center" }],
        stays.map((s) => [`${s.name}${s.stars ? ` (${s.stars}*)` : ""}`, s.city || "—", s.checkIn ? `${frDate(s.checkIn)} → ${frDate(s.checkOut)}` : "—", s.nights ? String(s.nights) : "—"]),
      );
    }
    l.paragraph(`Contact pendant le voyage : ${(c.agency.phones || []).join(" · ")}${c.agency.whatsapp ? ` · WhatsApp ${c.agency.whatsapp}` : ""}`, { muted: true });
    return l.finish();
  }

  private async facture(c: Context) {
    // Avant émission (numéro définitif), la facture est une proforma : même
    // détail, avec l'état de paiement, pour l'envoyer dès la réservation.
    const proforma = !c.r.invoiceNumber;
    const l = new Layout(c.agency, proforma ? "Facture proforma" : "Facture", [
      { label: "N°", value: proforma ? `PRO-${c.r.ref || c.row.id}` : String(c.r.invoiceNumber) },
      { label: "Date", value: frDate(proforma ? todayIso() : String(c.r.invoiceDate || todayIso())) },
      { label: "Dossier", value: c.r.ref || c.row.id },
    ], { brand: GOLD.brand, brandFooter: "AGENCE DE VOYAGE ET TOURISME" });
    this.clientBlock(l, c);
    this.tripBlock(l, c);
    l.section("Détail");
    this.priceTable(l, c, true);
    l.callout(`Arrêtée la présente ${proforma ? "facture proforma" : "facture"} à la somme de ${amountInWords(c.finance.total)} TTC.`);
    l.section("État de paiement");
    const state = c.finance.remaining <= 0 ? "Payée" : c.finance.paid > 0 ? "Partiellement réglée" : "Non réglée";
    l.keyValues([
      ["Statut", state],
      ["Total TTC", money(c.finance.total)],
      ["Déjà réglé", money(c.finance.paid)],
      ["Reste à payer", money(c.finance.remaining)],
    ], 4);
    this.scheduleTable(l, c);
    if (c.payments.length) {
      l.section("Règlements reçus");
      l.table(
        [{ header: "Date", width: 18 }, { header: "Mode", width: 22 }, { header: "Référence", width: 40 }, { header: "Montant", width: 20, align: "right" }],
        c.payments.map((p) => [frDate(p.date), METHODS[p.method ?? ""] ?? p.method ?? "", p.reference || "", money(p.amount)]),
      );
    }
    this.bankBlock(l, c.agency);
    if (c.agency.invoiceMention) l.paragraph(c.agency.invoiceMention, { muted: true });
    if (proforma) l.paragraph("Document proforma : la facture définitive numérotée est émise par l'agence après règlement.", { muted: true });
    return l.finish();
  }

  private async recu(c: Context, paymentId?: string) {
    // Les paiements saisis avant le correctif n'ont que `$id` (id vide).
    const index = c.payments.findIndex((p) => (p.id || p.$id) === paymentId);
    if (!paymentId || index < 0) throw badRequest("Paiement introuvable (paramètre paymentId).");
    const p = c.payments[index];
    const paidUntil = c.payments.slice(0, index + 1).reduce((s, x) => s + (Number(x.amount) || 0), 0);
    const l = new Layout(c.agency, "Reçu de paiement", [
      { label: "N°", value: `R-${c.r.ref || c.row.id}-${index + 1}` },
      { label: "Date", value: frDate(p.date) },
    ]);
    this.clientBlock(l, c);
    l.section("Paiement");
    l.keyValues([
      ["Montant reçu", money(p.amount)],
      ["Mode de paiement", METHODS[p.method ?? ""] ?? p.method],
      ["Référence", p.reference || "—"],
      ["Pour le voyage", c.r.packageTitle],
    ]);
    l.callout(`Reçu la somme de ${amountInWords(Number(p.amount) || 0)}.`);
    l.keyValues([
      ["Total du dossier", money(c.finance.total)],
      ["Total réglé à cette date", money(paidUntil)],
      ["Reste à payer", money(Math.max(0, c.finance.total - paidUntil))],
    ], 3);
    if (p.note) l.paragraph(p.note, { muted: true });
    l.signatures("Le Client", "L'Agence");
    return l.finish();
  }

  private async voucher(c: Context, hotelIndex?: number) {
    if (!c.hotels.length) throw notFound("document_not_found", "Aucun hôtel sur ce dossier.");
    const list = hotelIndex === undefined ? c.hotels.map((h, i) => ({ h, i })) : [{ h: c.hotels[hotelIndex], i: hotelIndex }];
    if (list.some((x) => !x.h)) throw badRequest("Hôtel introuvable (paramètre hotel).");
    // Un voucher par hôtel et par ville (Omra : Makkah puis Madinah), dates enchaînées
    // depuis le départ, restauration de la formule (stays.ts).
    const all = hotelStays(c.r, c.pkg, c.hotels, c.finance.travel);
    const wanted = new Set(list.map((x) => x.i));
    const blocks: { s: HotelStay; n: number }[] = all.map((s, n) => ({ s, n })).filter((x) => wanted.has(x.s.hotelIndex));

    const l = new Layout(c.agency, "Bon d'échange hôtel", [{ label: "Dossier", value: c.r.ref || c.row.id }]);
    blocks.forEach(({ s, n }, k) => {
      if (k > 0) {
        l.doc.addPage();
        l.doc.y = l.doc.page.margins.top;
      }
      l.section(`Voucher ${n + 1} / ${all.length}`);
      l.keyValues([
        ["Hôtel", `${s.name}${s.stars ? ` (${s.stars}*)` : ""}`],
        ["Ville", s.city || "—"],
        ["Arrivée", frDate(s.checkIn)],
        ["Départ", frDate(s.checkOut)],
        ["Nuits", s.nights ? String(s.nights) : "—"],
        ["Régime", s.board || "Selon le programme du voyage"],
      ]);
      l.section("Chambres");
      l.paragraph(s.rooms.map((r) => `• ${Number(r.qty) || 0} × ${r.type}`).join("\n"));
      l.section("Occupants");
      this.travellersTable(l, c);
      l.callout(`Prestation réglée par ${c.agency.tradeName}. Merci de présenter ce bon à la réception de l'hôtel avec vos passeports.`);
      l.paragraph(`Assistance : ${(c.agency.phones || []).join(" · ")}${c.agency.whatsapp ? ` · WhatsApp ${c.agency.whatsapp}` : ""}`, { muted: true });
    });
    return l.finish();
  }

  private async echeancier(c: Context) {
    const l = new Layout(c.agency, "Échéancier de paiement", [
      { label: "Dossier", value: c.r.ref || c.row.id },
      { label: "Au", value: frDate(todayIso()) },
    ]);
    this.clientBlock(l, c);
    this.tripBlock(l, c);
    l.section("Échéances");
    this.scheduleTable(l, c);
    l.keyValues([
      ["Total du dossier", money(c.finance.total)],
      ["Déjà réglé", money(c.finance.paid)],
      ["Reste à payer", money(c.finance.remaining)],
    ], 3);
    this.bankBlock(l, c.agency);
    return l.finish();
  }

  /**
   * Devis de l'app mobile (POST /v1/quotes) : même mise en page que le devis
   * d'un dossier, à partir d'un dossier « fictif » (prix serveur, pas encore
   * de réservation).
   */
  renderQuote(quote: { id: string; data: Record<string, any>; createdAt: Date }) {
    return this.renders.run(async () => {
      const r: Record<string, any> = { ref: quote.id.slice(-8).toUpperCase(), ...quote.data };
      const agency = await this.agencyService.get();
      const pkgRow = r.packageId ? await this.docs.findRow("products", String(r.packageId)).catch(() => null) : null;
      const row = { collection: "quotes", id: quote.id, data: r, created_at: quote.createdAt, updated_at: quote.createdAt } as Row;
      const c: Context = {
        r, row, agency,
        pkg: parseJSON<PackageData & Record<string, any>>(pkgRow?.data.data, {}),
        pkgTop: (pkgRow?.data ?? {}) as Record<string, any>,
        participants: parseJSON<Participant[]>(r.participants, []).filter((p) => p && (p.fullName || p.phone)),
        payments: [],
        hotels: parseJSON<ResHotel[]>(r.hotels, []),
        finance: financeOf(r, quote.createdAt, agency, todayIso()),
      };
      const buffer = await this.devis(c);
      const filename = `Devis ${clean(r.ref)}.pdf`.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-zA-Z0-9 ._-]/g, "").replace(/\s+/g, "-");
      return { buffer, filename };
    });
  }

  /**
   * Programme d'un voyage ou d'une Omra du catalogue, sans dossier (envoyé sur
   * WhatsApp à un prospect quand aucune brochure partageable n'est rangée) :
   * itinéraire, inclus, hébergement, prochains départs. Aucun prix : ils se
   * calculent au devis (dates, voyageurs, formule).
   */
  renderPackageProgramme(packageId: string) {
    return this.renders.run(async () => {
      const row = await this.docs.findRow("products", packageId);
      const agency = await this.agencyService.get();
      const top = row.data as Record<string, any>;
      const blob = parseJSON<Record<string, any>>(top.data, {});
      const today = todayIso();
      const omra = blob.kind === "omra";
      const text = omra ? ((blob.text?.fr || blob.text?.ar || {}) as Record<string, any>) : {};
      const title = String((omra ? text.title : null) || top.title || blob.destination || "Programme").trim();
      const l = new Layout(agency, "Programme du voyage", [{ label: omra ? "Omra" : "Voyage", value: title }]);
      l.paragraph(title, { bold: true, size: 14 });
      const sub = omra ? [text.subtitle] : [blob.tagline, blob.durationLabel];
      if (sub.filter(Boolean).length) l.paragraph(sub.filter(Boolean).join(" — "), { muted: true });

      if (omra) {
        const prog = omraProgram(blob as OmraData);
        const next = prog.departures.filter((d) => d.start >= today && !d.closed).slice(0, 8);
        if (next.length) {
          l.section("Prochains départs");
          l.table(
            [{ header: "Départ", width: 30 }, { header: "Retour", width: 30 }, { header: "Séjours", width: 40 }],
            next.map((d) => [frDate(d.start), frDate(d.end), d.stays.map((s) => `${s.city} ${s.nights} n.`).join(" · ")]),
          );
        }
        const formulas = prog.formulas.filter((f) => !f.closed);
        if (formulas.length) {
          l.section("Hébergement");
          l.table(
            [{ header: "Makkah", width: 50 }, { header: "Madinah", width: 50 }],
            formulas.map((f) => [`${f.makkah.name}${f.makkah.stars ? ` (${f.makkah.stars}*)` : ""}`, `${f.madinah.name}${f.madinah.stars ? ` (${f.madinah.stars}*)` : ""}`]),
          );
        }
        const includes: string[] = (Array.isArray(text.includes) ? text.includes : []).map((x: unknown) => String(x ?? "").trim()).filter(Boolean);
        if (includes.length) {
          l.section("Inclus");
          l.paragraph(includes.map((x) => `• ${x}`).join("\n"));
        }
      } else {
        const p = blob as PackageData & Record<string, any>;
        // Dates JJ/MM du catalogue résolues comme ailleurs (année du prochain passage).
        const now = new Date();
        const next = (p.departureDates || [])
          .filter((d) => !d.closed)
          .map((d) => travelPeriod(d.from, d.to, now)?.travelStart ?? "")
          .filter((d) => d && d >= today)
          .sort()
          .slice(0, 8);
        if (next.length || p.durationLabel) {
          l.section("En bref");
          l.keyValues([
            ["Durée", p.durationLabel || "—"],
            ["Prochains départs", next.length ? next.map(frDate).join(" · ") : "sur demande"],
          ]);
        }
        const days: { num?: string; title?: string; theme?: string; activities?: { label?: string; optional?: boolean }[] }[] = Array.isArray(p.days) ? p.days : [];
        if (days.length) {
          l.section(p.itineraryTitle ? `Itinéraire — ${p.itineraryTitle}` : "Itinéraire");
          for (const d of days) {
            l.paragraph(`Jour ${d.num ?? ""} · ${d.title ?? ""}${d.theme ? ` — ${d.theme}` : ""}`, { bold: true });
            const acts = (d.activities || []).map((x) => `${x.label ?? ""}${x.optional ? " (en option)" : ""}`).filter((x) => x.trim());
            if (acts.length) l.paragraph(acts.map((x) => `• ${x}`).join("\n"));
          }
        }
        const sections: { title?: string; badge?: string; items?: { text?: string }[] }[] = Array.isArray(p.sections) ? p.sections : [];
        for (const s of sections) {
          if (!s.items?.length) continue;
          l.section(s.title || "Inclus");
          if (s.badge) l.paragraph(s.badge, { muted: true });
          l.paragraph(s.items.map((i) => `• ${i.text ?? ""}`).join("\n"));
        }
        for (const cat of (p.hotelCategories || []).filter((c) => c?.hotels?.length)) {
          l.section(`Hébergement — formule ${cat.label}`);
          l.table(
            [{ header: "Hôtel", width: 50 }, { header: "Ville", width: 25 }, { header: "Nuits", width: 12, align: "center" }, { header: "Catégorie", width: 13, align: "center" }],
            (cat.hotels ?? []).map((h) => [h.name || "", h.city || "", String(h.nights ?? ""), h.stars ? `${h.stars}*` : ""]),
          );
        }
      }
      l.paragraph("Prix et disponibilités : sur devis selon les dates, le nombre de voyageurs et la formule choisie.", { muted: true });
      l.paragraph(`Contact : ${(agency.phones || []).join(" · ")}${agency.whatsapp ? ` · WhatsApp ${agency.whatsapp}` : ""}`, { muted: true });
      const buffer = await l.finish();
      const filename = `Programme ${clean(title)}.pdf`.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-zA-Z0-9 ._-]/g, "").replace(/\s+/g, "-").slice(0, 120);
      return { buffer, filename, title };
    });
  }

  render(type: DocumentType, reservationId: string, opts: { paymentId?: string; hotel?: number } = {}) {
    return this.renders.run(() => this.renderNow(type, reservationId, opts));
  }

  private async renderNow(type: DocumentType, reservationId: string, opts: { paymentId?: string; hotel?: number }) {
    const c = await this.context(reservationId);
    const buffer =
      type === "reservation" ? await this.reservation(c)
      : type === "cgv" ? await renderCgv(c.agency, c.r, c.pkg.cancellationPolicy, c.finance.travel?.travelEnd)
      : type === "devis" ? await this.devis(c)
      : type === "contrat" ? await this.contrat(c)
      : type === "programme" ? await this.programme(c)
      : type === "facture" ? await this.facture(c)
      : type === "recu" ? await this.recu(c, opts.paymentId)
      : type === "voucher" ? await this.voucher(c, opts.hotel)
      : await this.echeancier(c);
    const suffix = type === "recu" ? `-${opts.paymentId}` : type === "voucher" && opts.hotel !== undefined ? `-${opts.hotel + 1}` : "";
    const filename = `${DOCUMENT_LABELS[type]} ${clean(c.r.ref || reservationId)}${suffix}.pdf`
      .normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-zA-Z0-9 ._-]/g, "").replace(/\s+/g, "-");
    return { buffer, filename, reservation: c.r };
  }
}

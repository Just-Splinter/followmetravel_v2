import { BeforeApplicationShutdown, Inject, Injectable, Logger, OnApplicationBootstrap, Optional } from "@nestjs/common";
import { AgencyService, cancellationLines, type Agency } from "../agency/agency";
import { defaultSchedule, depositPercentOf } from "../finance/schedule";
import { autoStatus } from "../reservations/status-sync";
import { AuditService } from "../audit/audit.service";
import { verifiedEmail, type UserRow } from "../auth/users";
import { ChatStore } from "../chat/chat.store";
import { toDocument, type Row } from "../collections/documents.service";
import type { Caller } from "../collections/policies";
import { ApiError, badRequest, notFound } from "../common/errors";
import { uniqueId } from "../common/ids";
import { CONFIG, type Config } from "../config";
import { EmailsService } from "../mail/emails.service";
import { participantsOf } from "../mobile/dossiers.core";
import { attachmentsOf } from "../mobile/documents.core";
import { toE164 } from "../mobile/rules";
import { DocumentType, PdfService } from "../pdf/pdf.service";
import { reservationPayload } from "../push/push.core";
import { PushService } from "../push/push.service";
import { assertPassports } from "../reservations/passport";
import { canonicalRoomType, parseJSON, unitPricesOf } from "../reservations/pricing";
import { verifyRecaptcha } from "../reservations/recaptcha";
import { generateRef } from "../reservations/reservations.service";
import { StorageService } from "../storage/storage.service";
import { BookingRepo, type Expect } from "./booking.repo";
import type { HotelMedia } from "./hotel-media";
import { RESENDABLE, bookingParams, clientDocumentTypes, dossierView, missingDocuments, offerOf, requestOf, requiredDocumentsOf, type Offer } from "./dossier";
import { dossierToken, dossierUrl, validDossierToken } from "./dossier-link";
import { BOOKING_FLOW, isFlowDossier, nextAction, proofsOf, stepOf, type BookingStep, type CancelReason, type PaymentProof } from "./lifecycle";
import { addOpeningMinutes, agencyDay, openingMinutesBetween, openingSchedule, stepDeadline } from "./opening-hours";
import { OMRA_REQUIRED_DOCUMENTS, isUploadKind, parseRequiredDocuments, uploadKindsFor, type RequiredDocument } from "./required-documents";
import {
  LIMITS,
  chosenSupplements,
  childBands,
  departureOn,
  heldRooms,
  omraFormulas,
  omraPlacesNeeded,
  omraQuote,
  packageForDeparture,
  parseAges,
  parseOptionKey,
  parsePlaces,
  soldPax,
  supplementOffers,
  tripCards,
  FAMILY_ROOM_KEY,
  FAMILY_ROOM_LABEL,
  wholeRoomType,
  type Combination,
  type DepartureInfo,
  type HotelCard,
  type OmraPlace,
  type Pkg,
  type StayOption,
} from "./stay";

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
const EMAIL = /^[^\s@<>",;]+@[^\s@<>",;]+\.[^\s@<>",;]+$/;
const PUBLISHED = ["active", "published"];
const NOT_PACKAGES = ["hero-slide", "site-contact", "email-settings", "agency"];
export const UPLOAD_MIME = /^(image\/(jpeg|png|webp)|application\/pdf)$/;
export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;
const PROOF_METHODS = ["transfer", "deposit", "wafacash", "cashplus", "agency", "other"];
const TICK_MS = 60_000;
/** Statuts « Payée » / « Terminée » automatiques : au plus toutes les 10 minutes. */
const STATUS_SYNC_MS = 10 * 60_000;
const CONSENT_TEXT = "J'accepte de recevoir le suivi de mon dossier sur WhatsApp.";

export const bookingSchedulerEnabled = (env: NodeJS.ProcessEnv = process.env) => !env.VITEST && env.NODE_ENV !== "test" && env.BOOKING_SCHEDULER !== "off";

const conflict = (type: string, message: string) => new ApiError(409, type, message);
const invalid = (message: string) => badRequest(message, "validation");
const int = (v: unknown) => (v === undefined || v === null || v === "" ? 0 : Number(v));
const hours = (v: unknown, fallback: number) => {
  if (v === undefined || v === null || v === "") return fallback;
  const n = Number(v);
  if (!Number.isFinite(n) || n <= 0 || n > 24 * 30) throw invalid("Délai en heures d'ouverture : entre 0 et 720.");
  return n;
};
const sameCombination = (a: Combination, b: Combination) => a.size === b.size && [...a].every(([t, q]) => b.get(t) === q);
const sameEmail = (a: unknown, b: unknown) => !!a && !!b && String(a).trim().toLowerCase() === String(b).trim().toLowerCase();

interface Party {
  adults: number;
  men: number;
  women: number;
  ages: number[];
}

/**
 * Parcours de réservation client (docs/parcours-reservation.md) :
 * pré-réservation sans compte, offre de l'équipe, acceptation, paiement,
 * confirmation, pièces des voyageurs ; tâche de fond des échéances.
 */
@Injectable()
export class BookingService implements OnApplicationBootstrap, BeforeApplicationShutdown {
  private readonly logger = new Logger(BookingService.name);
  private timer: NodeJS.Timeout | null = null;
  private busy = false;
  now = () => new Date();

  constructor(
    private readonly repo: BookingRepo,
    private readonly agencies: AgencyService,
    private readonly emails: EmailsService,
    private readonly audit: AuditService,
    @Inject(CONFIG) private readonly config: Config,
    @Optional() private readonly storage?: StorageService,
    @Optional() private readonly pdf?: PdfService,
    @Optional() private readonly push?: PushService,
    @Optional() private readonly chat?: ChatStore,
  ) {}

  onApplicationBootstrap() {
    if (!bookingSchedulerEnabled()) return;
    void this.agencies.get().then((a) => this.emails.seedDefaultTemplates(a.tradeName)).catch((e: Error) => this.logger.warn(`modèles d'e-mail par défaut non créés : ${e.message}`));
    this.timer = setInterval(() => void this.tick(), TICK_MS);
    this.timer.unref?.();
  }

  beforeApplicationShutdown() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  async tick() {
    if (this.busy) return;
    this.busy = true;
    try {
      await this.repo.tryLock("booking:lifecycle", () => this.runLifecycle());
    } catch (e) {
      this.logger.warn(`tâche du parcours de réservation en échec : ${(e as Error).message}`);
    } finally {
      this.busy = false;
    }
  }

  /* ── Outils ───────────────────────────────────────────────────────── */

  private site() {
    return this.config.seo.siteUrl.replace(/\/$/, "");
  }

  link(id: string) {
    return dossierUrl(this.site(), id, this.config.dossierLinkSecret);
  }

  private schedule(agency: Agency) {
    return openingSchedule(agency.openingHours, agency.closedDays);
  }

  private async loadPackage(id: string): Promise<{ pkg: Pkg; isOmra: boolean; title: string }> {
    const row = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,35}$/.test(id) ? await this.repo.findRow("products", id) : null;
    const blob = row ? parseJSON<Pkg>(row.data.data, {}) : null;
    if (!row || !blob || NOT_PACKAGES.includes(String(blob.kind ?? "")) || !PUBLISHED.includes(String(row.data.status ?? ""))) throw notFound("document_not_found", "Voyage introuvable.");
    const title = String(row.data.title ?? "");
    return { pkg: { ...blob, title, basePrice: blob.basePrice ?? row.data.basePrice }, isOmra: blob.kind === "omra", title };
  }

  private departure(pkg: Pkg, date: unknown, today: string): DepartureInfo {
    if (typeof date !== "string" || !ISO_DAY.test(date)) throw invalid("Date de départ AAAA-MM-JJ attendue.");
    const dep = departureOn(pkg, date, today);
    if (!dep || dep.date < today) throw invalid("Ce départ n'existe pas ou est passé.");
    if (dep.withoutTariff) throw conflict("departure_no_tariff", "Ce départ n'est pas encore en vente.");
    if (dep.closed) throw conflict("departure_closed", "Ce départ n'est plus ouvert à la réservation.");
    return dep;
  }

  private party(src: Record<string, unknown>, isOmra: boolean): Party {
    const ages = parseAges(src.children);
    if (!ages) throw invalid(`Âges des enfants : entiers de 0 à ${LIMITS.age} ans, ${LIMITS.children} enfants au plus.`);
    const [adults, men, women] = [int(src.adults), int(src.men), int(src.women)];
    const ok = (n: number) => Number.isInteger(n) && n >= 0 && n <= LIMITS.adults;
    if (isOmra ? !ok(men) || !ok(women) || men + women < 1 || men + women > LIMITS.adults : !ok(adults) || adults < 1) throw invalid(isOmra ? "Au moins un pèlerin adulte (hommes, femmes)." : "Au moins un adulte.");
    return { adults: isOmra ? men + women : adults, men, women, ages };
  }

  private requiredDocuments(pkg: Pkg & { requiredDocuments?: unknown }, agency: Agency, isOmra: boolean): RequiredDocument[] {
    return parseRequiredDocuments(pkg.requiredDocuments) ?? (isOmra ? OMRA_REQUIRED_DOCUMENTS : agency.requiredDocumentsDefault);
  }

  private balanceDays(pkg: Pkg & { balanceDaysBeforeDeparture?: unknown }, agency: Agency) {
    const n = Number(pkg.balanceDaysBeforeDeparture);
    return pkg.balanceDaysBeforeDeparture !== undefined && pkg.balanceDaysBeforeDeparture !== "" && Number.isInteger(n) && n >= 0 ? n : agency.balanceDaysBeforeDeparture;
  }

  /** Message d'une étape (e-mail + copie WhatsApp) : jamais bloquant, toujours tracé. */
  private async notify(trigger: string, row: Row, extra: Record<string, string> = {}) {
    try {
      const agency = await this.agencies.get();
      const params = { ...bookingParams(row.data, { agency, createdAt: row.created_at, dossierUrl: this.link(row.id), dashboardUrl: `${this.site()}/dashboard/reservations?open=${encodeURIComponent(row.id)}` }), ...extra };
      return await this.emails.sendForReservation(trigger, toDocument(row), params);
    } catch (e) {
      this.logger.warn(`message ${trigger} du dossier ${row.id} non envoyé : ${(e as Error).message}`);
      return { sent: false, reason: (e as Error).message };
    }
  }

  private record(row: Row | { id: string }, caller: Caller | null, action: string, message: string) {
    return this.audit.record({ caller, collection: "reservations", documentId: row.id, action, message });
  }

  /* ── Public : choix du séjour ─────────────────────────────────────── */

  private tripContext(pkg: Pkg, dep: DepartureInfo, party: Party, agency: Agency, rows: Row[], media?: Map<string, HotelMedia>, exceptId?: string) {
    // Voyage à périodes : les cartes et les prix sont ceux de la période du départ (tariffs.ts).
    return { pkg: packageForDeparture(pkg, dep), departure: dep, adults: party.adults, ages: party.ages, infantMaxAge: agency.infantMaxAge, infantPrice: agency.infantPrice, childBedFromAge: agency.childBedFromAge, held: heldRooms(rows, dep.date, exceptId), media, familyRoom: agency.familySuiteOnRequest };
  }

  async stayOptions(packageId: string, q: Record<string, unknown>) {
    const { pkg, isOmra } = await this.loadPackage(packageId);
    const today = agencyDay(this.now());
    const dep = this.departure(pkg, q.date, today);
    const party = this.party(q, isOmra);
    const agency = await this.agencies.get();
    const rows = await this.repo.activeRows(packageId);
    const remaining = dep.capacity === null ? null : Math.max(0, dep.capacity - soldPax(rows, dep.date));
    const total = party.adults + party.ages.length;
    const fits = remaining === null || total <= remaining;
    const bands = childBands(pkg, party.ages, agency.infantMaxAge, isOmra ? 0 : agency.childBedFromAge);
    const common = {
      packageId,
      kind: isOmra ? "omra" : "trip",
      departure: { date: dep.date, to: dep.to, remaining, supplement: dep.supplement, guaranteed: dep.guaranteed, closed: remaining === 0, label: (pkg as { showDepartureLabels?: boolean }).showDepartureLabels ? dep.label || null : null },
      pax: {
        ...(isOmra ? { men: party.men, women: party.women } : { adults: party.adults }),
        children: bands.filter((b) => b.band !== "bébé"),
        infants: bands.filter((b) => b.band === "bébé").length,
        total,
      },
      supplements: supplementOffers(pkg).map(({ id, label, pricePerPerson, mandatory, kind, description, includes, days, icon, iconData, iconColor }) => ({ id, label, pricePerPerson, mandatory, kind, description, includes, days, icon, iconData, iconColor })),
      // `full` : règlement en une fois (solde J-x déjà atteint), même échéancier que le dossier (finance/schedule).
      deposit: { percent: depositPercentOf(pkg) ?? agency.depositPercent, full: defaultSchedule(1000, today, dep.date, agency, { depositPercent: depositPercentOf(pkg), balanceDaysBeforeDeparture: this.balanceDays(pkg, agency), awaitingAcceptance: true }).length === 1 },
      balanceDaysBeforeDeparture: this.balanceDays(pkg, agency),
      requiredDocuments: this.requiredDocuments(pkg, agency, isOmra).map((d) => d.kind),
      // Barème d'annulation visible dès le choix (même pour tout le voyage) : package sinon agence.
      cancellation: cancellationLines((pkg as { cancellationPolicy?: unknown }).cancellationPolicy ?? agency.cancellationPolicy),
    };
    if (isOmra) return { ...common, mode: "omra", hotels: [], omra: this.omraOptions(pkg, dep, party, agency, remaining, fits, q.formulaId) };
    const ids = (pkg.hotelCategories || []).flatMap((c) => (c.hotels || []).map((h) => String(h.hotelId ?? ""))).filter(Boolean);
    const cards = fits ? tripCards(this.tripContext(pkg, dep, party, agency, rows, await this.repo.hotelMedia([...new Set(ids)]))) : [];
    return { ...common, mode: cards.some((c) => c.mode === "circuit") ? "circuit" : "sejour", hotels: cards.map(publicCard) };
  }

  private omraOptions(pkg: Pkg, dep: DepartureInfo, party: Party, agency: Agency, remaining: number | null, fits: boolean, formulaId: unknown) {
    const formulas = omraFormulas(pkg, dep);
    const chosen = formulas.find((f) => f.formulaId === formulaId) ?? formulas[0] ?? null;
    const need = omraPlacesNeeded(pkg, party.men, party.women, party.ages, agency.infantMaxAge);
    return {
      formulaId: chosen?.formulaId ?? null,
      formulas: formulas.map(({ formulaId: id, formula, itinerary, fromPrice }) => ({ formulaId: id, formula, itinerary, fromPrice })),
      placeTypes: chosen && fits
        ? (["quad", "triple", "double", "single"] as const).filter((k) => chosen.prices[k] > 0).map((type) => ({ type, pricePerPerson: chosen.prices[type], available: remaining, onRequest: false }))
        : [],
      wholeRoom: !!chosen && !!wholeRoomType(chosen.prices, need.beds),
      childPrice: Number(pkg.childPrice) || 0,
    };
  }

  /* ── Public : brouillon d'abandon ─────────────────────────────────── */

  /** Lien pour reprendre une réservation abandonnée (page /reserver avec le groupe pré-rempli). */
  private recoverUrl(data: Record<string, unknown>): string {
    const p = (data.prefill ?? {}) as Record<string, unknown>;
    const q = new URLSearchParams();
    if (p.date) q.set("date", String(p.date));
    if (Number(p.adults) > 0) q.set("adults", String(p.adults));
    if (Number(p.men) > 0) q.set("men", String(p.men));
    if (Number(p.women) > 0) q.set("women", String(p.women));
    if (Array.isArray(p.ages) && p.ages.length) q.set("ages", p.ages.join(","));
    if (p.hotelId) q.set("h", String(p.hotelId));
    if (p.formulaId) q.set("formula", String(p.formulaId));
    q.set("reprise", "1");
    return `${this.site()}/reserver/${encodeURIComponent(String(data.packageId ?? ""))}?${q.toString()}`;
  }

  /**
   * Enregistre un brouillon de pré-réservation (e-mail saisi mais demande non envoyée) pour la
   * relance d'abandon (docs/parcours-reservation.md ; réglage `abandonedRecovery`). Best-effort :
   * seul un e-mail valide et un voyage connu sont exigés, le reste sert à reconstruire le lien.
   */
  async saveDraft(body: Record<string, unknown>) {
    const contact = (body.contact ?? {}) as Record<string, unknown>;
    const email = String(contact.email ?? "").trim().toLowerCase().slice(0, 200);
    if (!EMAIL.test(email)) throw invalid("E-mail valide requis.");
    const { isOmra, title } = await this.loadPackage(String(body.packageId ?? ""));
    const agency = await this.agencies.get();
    if (!agency.abandonedRecovery) return { id: null, saved: false };
    const now = this.now();
    const draftId = /^[a-zA-Z0-9]{8,40}$/.test(String(body.draftId ?? "")) ? String(body.draftId) : uniqueId();
    const ages = parseAges(body.children) ?? [];
    const count = (v: unknown) => { const n = Math.floor(Number(v)); return Number.isFinite(n) && n > 0 ? Math.min(n, LIMITS.adults) : 0; };
    const prefill = {
      date: typeof body.date === "string" ? body.date : "",
      adults: count(body.adults), men: count(body.men), women: count(body.women),
      ages, hotelId: String(body.hotelId ?? "").slice(0, 60), formulaId: String(body.formulaId ?? "").slice(0, 60),
    };
    await this.repo.upsertDraft(draftId, {
      kind: isOmra ? "omra" : "trip",
      status: "pending",
      packageId: String(body.packageId ?? ""),
      packageTitle: title,
      email,
      name: String(contact.name ?? "").trim().slice(0, 120),
      prefill,
      recoverAt: addOpeningMinutes(now, agency.abandonedRecoveryHours * 60, this.schedule(agency)).toISOString(),
      updatedAt: now.toISOString(),
    });
    return { id: draftId, saved: true };
  }

  /* ── Public : pré-réservation ─────────────────────────────────────── */

  async create(body: Record<string, unknown>, user: UserRow | null) {
    const contact = (body.contact ?? {}) as Record<string, unknown>;
    const name = String(contact.name ?? "").trim().slice(0, 120);
    const phone = toE164(contact.phone);
    const email = String(contact.email ?? "").trim().toLowerCase().slice(0, 200);
    if (name.length < 2) throw invalid("Nom obligatoire.");
    if (!phone) throw invalid("Téléphone obligatoire (format international, ex. +212 6…).");
    if (!EMAIL.test(email)) throw invalid("E-mail obligatoire et valide.");
    const notes = String(body.notes ?? "").trim().slice(0, 1000);
    const needs = familyNeeds(body.needs);
    await verifyRecaptcha(this.config, body.recaptchaToken);

    const packageId = String(body.packageId ?? "");
    const { pkg, isOmra, title } = await this.loadPackage(packageId);
    const now = this.now();
    const dep = this.departure(pkg, body.date, agencyDay(now));
    const party = this.party(body, isOmra);
    const agency = await this.agencies.get();
    const totalPax = party.adults + party.ages.length;
    const supplements = chosenSupplements(pkg, body.supplements, totalPax);
    if ("error" in supplements) throw invalid(supplements.error);
    const supplementsTotal = supplements.reduce((s, l) => s + l.price, 0);
    const bands = childBands(pkg, party.ages, agency.infantMaxAge, isOmra ? 0 : agency.childBedFromAge);
    const places = isOmra ? parsePlaces(body.places) : null;
    if (isOmra && !places) throw invalid("Places : type (quad, triple, double, single), sexe (m, f) et nombre.");
    const id = uniqueId();
    const consent = body.whatsappConsent === true;
    // Attribution, comme POST /v1/reservations : lien envoyé depuis une conversation (chat du site,
    // WhatsApp) ou un devis de l'app mobile.
    const origin = await this.conversationSource(body.conversationId);
    const quoteId = typeof body.quoteId === "string" && /^[a-zA-Z0-9]{8,40}$/.test(body.quoteId) ? body.quoteId : null;

    const row = await this.repo.withDepartureLock(packageId, dep.date, async (tx) => {
      const rows = await tx.activeRows();
      if (dep.capacity !== null) {
        const left = Math.max(0, dep.capacity - soldPax(rows, dep.date));
        if (totalPax > left) throw conflict("departure_full", left ? `Plus que ${left} place(s) sur ce départ.` : "Ce départ est complet.");
      }
      const stay = isOmra
        ? this.omraStay(pkg, dep, party, places!, body.formulaId, body.wholeRoom === true, agency)
        : this.tripStay(pkg, dep, party, agency, rows, body.hotelId, body.optionKey, null);
      const total = stay.total + supplementsTotal;
      const data: Record<string, unknown> = {
        bookingFlow: BOOKING_FLOW,
        bookingStep: "review",
        status: "pending",
        ref: generateRef(),
        kind: isOmra ? "omra" : "trip",
        packageId,
        packageTitle: title,
        category: stay.formula,
        hotels: stay.hotels,
        dateFrom: dep.from,
        dateTo: dep.toRaw,
        travelStart: dep.date,
        travelEnd: dep.to,
        totalPax,
        party: { ...(isOmra ? { men: party.men, women: party.women } : { adults: party.adults }), children: bands.filter((b) => b.band !== "bébé"), infants: bands.filter((b) => b.band === "bébé").length, total: totalPax },
        participants: travelersFor(party, bands, { name, phone, email }),
        ...(isOmra ? { omraPlaces: stay.places, wholeRoom: stay.wholeRoom } : {}),
        request: { hotelId: stay.hotelId, hotelName: stay.hotelName, formula: stay.formula, optionKey: stay.optionKey, rooms: stay.rooms, total, onRequest: stay.onRequest, ...(stay.familyRoom ? { familyRoom: true } : {}) },
        // Chambre familiale sur devis : prix à mettre dans l'offre (offer exige un total).
        ...(stay.familyRoom ? { familyRoom: true } : {}),
        onRequest: stay.onRequest,
        supplements,
        departureSupplement: stay.departureSupplement,
        ...(dep.label ? { departureLabel: dep.label } : {}),
        infants: bands.filter((b) => b.band === "bébé").length,
        infantPrice: agency.infantPrice,
        // Prix unitaires du jour : devis et factures ne bougent plus si le catalogue change.
        unitPrices: unitPricesOf(pkg),
        totalEstimate: total,
        clientEstimate: Number(body.clientTotal) || 0,
        // Canal de la demande (statistiques « en ligne » vs « saisies par l'agence »).
        channel: "site",
        priceVerified: true,
        userId: user && sameEmail(user.email, email) ? user.id : null,
        userEmail: email,
        userName: name,
        contactPhone: phone,
        notes,
        // Besoins cochés par la famille (chambres côte à côte, lit bébé, suite familiale) : à traiter par l'équipe.
        ...(needs && !isOmra ? { needs } : {}),
        ...(quoteId ? { quoteId } : {}),
        ...(origin ? { source: origin.channel, conversationId: origin.conversationId } : {}),
        ...(consent ? { whatsappConsent: { utility: true, marketing: false, at: now.toISOString() } } : {}),
        balanceDaysBeforeDeparture: this.balanceDays(pkg, agency),
        // Acompte du voyage (sinon celui de l'agence au moment du calcul).
        ...(depositPercentOf(pkg) !== null ? { depositPercent: depositPercentOf(pkg) } : {}),
        requiredDocuments: this.requiredDocuments(pkg, agency, isOmra),
        reviewDueAt: addOpeningMinutes(now, agency.reviewAlertHours * 60, this.schedule(agency)).toISOString(),
      };
      return tx.insert(id, data);
    });

    await this.record(row, null, "create", `Pré-réservation en ligne de ${name} (sans compte)${row.data.familyRoom ? " — chambre familiale, prix à chiffrer" : row.data.onRequest ? " — disponibilité à confirmer" : ""}${row.data.needs ? ` — ${needsLabel(row.data.needs as FamilyNeeds)}` : ""}`);
    // Brouillon devenu une vraie demande : plus de relance d'abandon.
    const draftId = String(body.draftId ?? "");
    if (/^[a-zA-Z0-9]{8,40}$/.test(draftId)) await this.repo.markDraft(draftId, "pending", { status: "converted", convertedAt: now.toISOString() }).catch(() => null);
    if (origin && this.chat) await this.chat.updateConversation(origin.conversationId, { reservation_id: row.id }).catch(() => null);
    if (consent && this.chat) {
      await this.chat
        .recordConsent(phone, { utility: true }, "prereservation_form", { utility: CONSENT_TEXT }, { name, email, userId: (row.data.userId as string) ?? null })
        .then((c) => c && this.audit.record({ caller: null, collection: "chat_contacts", documentId: c.id, action: "consent", message: `Consentement WhatsApp (pré-réservation ${String(row.data.ref)}) : suivi du dossier` }))
        .catch((e: Error) => this.logger.warn(`consentement WhatsApp non enregistré : ${e.message}`));
    }
    await this.notify("prereservation_received", row);
    await this.notify("prereservation_admin", row);
    void this.push?.notifyStaff("reservation_new", { ...reservationPayload(row.id, row.data), source: "site", dedupeKey: `reservation:${row.id}` });
    return { id: row.id, ref: row.data.ref, accessUrl: this.link(row.id) };
  }

  /** Chambres d'un voyage choisies par le client (ou l'équipe) : combinaison exacte, contingent, prix. */
  private tripStay(pkg: Pkg, dep: DepartureInfo, party: Party, agency: Agency, rows: Row[], hotelId: unknown, key: unknown, exceptId: string | null, staff = false) {
    const cards = tripCards(this.tripContext(pkg, dep, party, agency, rows, undefined, exceptId ?? undefined), true);
    const card = cards.find((c) => c.hotelId === String(hotelId ?? ""));
    if (!card) throw invalid("Hôtel inconnu ou sans chambre pour ce groupe.");
    if (String(key ?? "") === FAMILY_ROOM_KEY) {
      if (!card.familyRoom) throw invalid("Chambre familiale non proposée pour ce groupe.");
      return familyStayOf(card, party.adults + party.ages.length);
    }
    const wanted = card.hotelId === "package" ? null : parseOptionKey(key);
    if (card.hotelId !== "package" && !wanted) throw invalid("Combinaison de chambres invalide.");
    const option = card.options.find((o) => (wanted ? sameCombination(o.combination, wanted) : o.key === "pax"));
    if (!option) throw invalid("Ces chambres ne logent pas exactement le groupe.");
    if (option.blocked && !staff) throw conflict("room_unavailable", "Ces chambres ne sont plus disponibles pour ce départ.");
    return stayOf(card, option);
  }

  private omraStay(pkg: Pkg, dep: DepartureInfo, party: Party, places: OmraPlace[], formulaId: unknown, wholeRoom: boolean, agency: Agency) {
    const quote = omraQuote(pkg, dep, { formulaId: String(formulaId ?? ""), men: party.men, women: party.women, ages: party.ages, places, wholeRoom }, { maxAge: agency.infantMaxAge, price: agency.infantPrice });
    if (!quote.ok) throw invalid(quote.reason);
    return {
      total: quote.total, hotels: quote.hotels, formula: quote.formula, hotelId: String(formulaId), hotelName: quote.formula, optionKey: null,
      rooms: quote.places, onRequest: false, departureSupplement: 0, places: quote.places, wholeRoom: quote.wholeRoom, familyRoom: false,
    };
  }

  /* ── Client : dossier par lien sécurisé ───────────────────────────── */

  private async dossierFor(id: string, token: unknown, user: UserRow | null | undefined): Promise<Row> {
    const row = /^[a-zA-Z0-9]{8,40}$/.test(id) ? await this.repo.findRow("reservations", id) : null;
    // Sans le lien : le compte qui a fait la demande, ou celui de l'email du dossier une fois cet email confirmé.
    const owner = !!user && (row?.data.userId === user.id || sameEmail(verifiedEmail(user), row?.data.userEmail));
    const allowed = !!row && isFlowDossier(row.data) && (validDossierToken(id, token, this.config.dossierLinkSecret) || owner);
    if (!allowed) throw notFound("document_not_found", "Dossier introuvable.");
    return row!;
  }

  private async viewOf(row: Row) {
    const agency = await this.agencies.get();
    const t = dossierToken(row.id, this.config.dossierLinkSecret);
    const base = `${this.config.apiPublicUrl}/v1/dossiers/${encodeURIComponent(row.id)}`;
    return dossierView(row.id, row.data, { agency, createdAt: row.created_at, sends: await this.repo.sends(row.id), documentUrl: (type) => `${base}/documents/${type}?t=${t}` });
  }

  async view(id: string, token: unknown, user?: UserRow | null) {
    return this.viewOf(await this.dossierFor(id, token, user));
  }

  async accept(id: string, token: unknown, user: UserRow | null | undefined, body: Record<string, unknown>) {
    const row = await this.dossierFor(id, token, user);
    const offer = offerOf(row.data);
    const version = Number(body.offerVersion);
    if (offer && row.data.acceptedVersion === offer.version && version === offer.version) return this.viewOf(row);
    if (stepOf(row.data) !== "offer" || !offer || row.data.status !== "pending") throw conflict("offer_expired", "Cette offre n'est plus à accepter.");
    if (version !== offer.version) throw conflict("offer_changed", "L'offre a changé : relisez la nouvelle version avant d'accepter.");
    const now = this.now();
    if (now.getTime() >= Date.parse(offer.acceptBy)) throw conflict("offer_expired", "Le délai d'acceptation de l'offre est dépassé.");
    const agency = await this.agencies.get();
    const schedule = this.schedule(agency);
    const due = stepDeadline(now, offer.payHours, schedule, offer.supplierOptionUntil);
    const updated = await this.repo.transition(id, { status: "pending", steps: ["offer"] }, {
      bookingStep: "payment", acceptedAt: now.toISOString(), acceptedVersion: offer.version, clientValidatedAt: now.toISOString(),
      paymentDueAt: due.toISOString(), paymentWindowMinutes: openingMinutesBetween(now, due, schedule),
    });
    if (!updated) throw conflict("offer_expired", "Cette offre n'est plus à accepter.");
    await this.record(updated, null, "update", `Offre v${offer.version} acceptée par le client (lien du dossier) : fiche de réservation et conditions de vente acceptées`);
    await this.notify("offer_accepted", updated);
    void this.push?.notifyStaff("reservation_validated", { ...reservationPayload(id, updated.data), dedupeKey: `validated:${id}` });
    return this.viewOf(updated);
  }

  /**
   * Le client annule sa demande tant qu'il n'a rien payé : à l'étude, en offre ou en attente de
   * paiement. Les chambres sont libérées. Après un reçu déposé, l'annulation passe par l'agence
   * (un paiement est peut-être en cours).
   */
  async cancelByClient(id: string, token: unknown, user: UserRow | null | undefined, body: Record<string, unknown>) {
    const row = await this.dossierFor(id, token, user);
    const reason = String(body.reason ?? "").trim().slice(0, 500);
    if (row.data.status === "cancelled") return this.viewOf(row);
    const updated = await this.cancel(row, ["review", "offer", "payment"], "client_cancelled", null, reason || undefined);
    if (!updated) throw conflict("invalid_step", "Après le dépôt d'un reçu ou la confirmation, l'annulation se fait avec l'agence.");
    await this.record(updated, null, "update", `Pré-réservation annulée par le client (lien du dossier)${reason ? ` : ${reason}` : ""}`);
    void this.push?.notifyStaff("reservation_cancelled", { ...reservationPayload(id, updated.data), dedupeKey: `client-cancel:${id}` });
    return this.viewOf(updated);
  }

  /** Conversation d'origine (lien de réservation envoyé par l'assistant ou un conseiller). */
  private async conversationSource(id: unknown): Promise<{ conversationId: string; channel: string } | null> {
    if (!this.chat || typeof id !== "string" || !/^[a-zA-Z0-9]{8,40}$/.test(id)) return null;
    const conv = await this.chat.conversation(id).catch(() => null);
    return conv ? { conversationId: conv.id, channel: conv.channel === "web" ? "chat" : "whatsapp" } : null;
  }

  private async storePrivate(file: Express.Multer.File | undefined) {
    if (!file) throw invalid("Fichier manquant (champ `file`).");
    if (!UPLOAD_MIME.test(file.mimetype) || file.size > MAX_UPLOAD_BYTES) throw invalid("Fichier JPEG, PNG, WebP ou PDF de 10 Mo au plus.");
    if (!this.storage) throw new ApiError(503, "storage_unavailable", "Dépôt de fichiers indisponible.");
    const fileId = uniqueId();
    await this.storage.putPrivate(fileId, file);
    return fileId;
  }

  async uploadProof(id: string, token: unknown, user: UserRow | null | undefined, file: Express.Multer.File | undefined, body: Record<string, unknown>) {
    const row = await this.dossierFor(id, token, user);
    if (row.data.status !== "pending" || stepOf(row.data) !== "payment") throw conflict("invalid_step", "Le dépôt de reçu est possible après l'acceptation de l'offre, avant l'échéance.");
    if (this.now().getTime() >= Date.parse(String(row.data.paymentDueAt))) throw conflict("payment_expired", "Le délai de paiement est dépassé.");
    const amount = body.amount === undefined || body.amount === "" ? null : Number(body.amount);
    if (amount !== null && (!Number.isFinite(amount) || amount <= 0 || amount > 10_000_000)) throw invalid("Montant invalide.");
    const method = body.method === undefined || body.method === "" ? null : String(body.method);
    if (method !== null && !PROOF_METHODS.includes(method)) throw invalid(`Mode de paiement : ${PROOF_METHODS.join(", ")}.`);
    const fileId = await this.storePrivate(file);
    const proof: PaymentProof = { id: uniqueId(), fileId, at: this.now().toISOString(), amount, method, status: "pending" };
    // Liste relue sous verrou : deux reçus déposés en même temps sont gardés tous les deux.
    const updated = await this.repo.withDossierRow(id, (fresh, transition) =>
      fresh ? transition({ status: "pending", steps: ["payment"] }, { bookingStep: "payment_review", paymentProofs: [...proofsOf(fresh.data), proof] }) : Promise.resolve(null),
    );
    if (!updated) throw conflict("invalid_step", "Ce dossier n'attend plus de paiement.");
    await this.record(updated, null, "document", `Reçu de paiement déposé par le client (lien du dossier)${amount ? ` : ${amount} DH` : ""} — fichier privé ${fileId}`);
    await this.notify("payment_proof_received", updated);
    void this.push?.notifyStaff("payment_proof_received", { ...reservationPayload(id, updated.data), dedupeKey: `proof:${proof.id}` });
    return this.viewOf(updated);
  }

  private confirmedTraveler(row: Row, travelerId: string) {
    if (!["confirmed", "paid"].includes(String(row.data.status))) throw conflict("not_confirmed", "Les voyageurs se complètent après la confirmation du dossier.");
    const list = participantsOf(row.data);
    const index = list.findIndex((p, i) => String(p.id ?? i) === travelerId);
    if (index < 0) throw notFound("traveler_not_found", "Voyageur introuvable.");
    return { list, index };
  }

  async updateTraveler(id: string, travelerId: string, token: unknown, user: UserRow | null | undefined, body: Record<string, unknown>) {
    const row = await this.dossierFor(id, token, user);
    const { list, index } = this.confirmedTraveler(row, travelerId);
    const next: Record<string, unknown> = { ...list[index] };
    const changed: string[] = [];
    for (const [field, rule] of Object.entries(TRAVELER_FIELDS)) {
      if (body[field] === undefined) continue;
      const v = body[field] === null ? "" : String(body[field]).trim();
      if (v && !rule.test.test(v)) throw invalid(rule.message);
      next[field] = rule.clean ? rule.clean(v) : v;
      changed.push(rule.label);
    }
    const updatedList = list.map((p, i) => (i === index ? next : p));
    const agency = await this.agencies.get();
    assertPassports(updatedList, row.data.participants, row.data.travelEnd, agency.passportValidityMonths);
    const updated = await this.repo.transition(id, { status: String(row.data.status) }, { participants: updatedList });
    if (!updated) throw conflict("not_confirmed", "Ce dossier n'est plus modifiable.");
    // Jamais de numéro de passeport ni de CIN dans le journal.
    await this.record(updated, null, "update", `Voyageur « ${String(next.fullName || `n° ${index + 1}`)} » complété par le client (${changed.join(", ") || "aucun champ"})`);
    return (await this.viewOf(updated)).travelers[index];
  }

  async uploadDocument(id: string, travelerId: string, token: unknown, user: UserRow | null | undefined, file: Express.Multer.File | undefined, kind: unknown) {
    const row = await this.dossierFor(id, token, user);
    const { list, index } = this.confirmedTraveler(row, travelerId);
    if (!isUploadKind(kind) || !requiredDocumentsOf(row.data).some((d) => uploadKindsFor(d).includes(kind))) throw invalid("Type de pièce non demandé pour ce voyage.");
    const fileId = await this.storePrivate(file);
    const key = `${kind}:${travelerId}`;
    // Pièces jointes relues sous verrou : deux pièces déposées en même temps sont gardées toutes les deux.
    const attachment = { key, fileId, at: this.now().toISOString(), by: "client" };
    const updated = await this.repo.withDossierRow(id, (fresh, transition) =>
      fresh ? transition({ status: String(row.data.status) }, { attachments: [...attachmentsOf(fresh.data), attachment].slice(-200) }) : Promise.resolve(null),
    );
    if (!updated) throw conflict("not_confirmed", "Ce dossier n'est plus modifiable.");
    await this.record(updated, null, "document", `Pièce ${key} déposée par le client pour ${list[index].fullName || `le voyageur ${index + 1}`} — fichier privé ${fileId}`);
    return (await this.viewOf(updated)).travelers[index];
  }

  async document(id: string, type: string, token: unknown, user: UserRow | null | undefined) {
    const row = await this.dossierFor(id, token, user);
    if (!clientDocumentTypes(row.data).includes(type as DocumentType) || !this.pdf) throw notFound("document_not_found", "Document indisponible.");
    return this.pdf.render(type as DocumentType, id);
  }

  /* ── Équipe ───────────────────────────────────────────────────────── */

  private async flowRow(id: string): Promise<Row> {
    const row = await this.repo.findRow("reservations", id);
    if (!row || !isFlowDossier(row.data)) throw notFound("document_not_found", "Pré-réservation introuvable.");
    return row;
  }

  async offer(id: string, caller: Caller, body: Record<string, unknown>) {
    const row = await this.flowRow(id);
    if (row.data.status !== "pending" || stepOf(row.data) !== "review") throw conflict("invalid_step", "L'offre s'envoie depuis l'étape « à étudier ».");
    const agency = await this.agencies.get();
    const acceptHours = hours(body.acceptHours, agency.offerAcceptHours);
    const payHours = hours(body.payHours, agency.paymentDelayHours);
    const now = this.now();
    const option = body.supplierOptionUntil ? new Date(String(body.supplierOptionUntil)) : null;
    if (option && (Number.isNaN(option.getTime()) || option <= now)) throw invalid("Option fournisseur : date et heure à venir (ISO 8601).");
    const note = String(body.note ?? "").trim().slice(0, 1000);
    const total = body.total === undefined || body.total === null || body.total === "" ? null : Number(body.total);
    if (total !== null && (!Number.isFinite(total) || total < 0)) throw invalid("Prix total invalide.");
    // Chambre familiale sur devis : l'offre porte le prix (sauf alternative en chambres à prix fixe).
    if (row.data.familyRoom === true && body.rooms === undefined && !(total !== null && total > 0)) throw invalid("Chambre familiale : indiquez le prix total de l'offre.");
    const schedule = this.schedule(agency);
    const acceptBy = stepDeadline(now, acceptHours, schedule, option?.toISOString());
    const travelStart = String(row.data.travelStart);
    const updated = await this.repo.withDepartureLock(String(row.data.packageId), travelStart, async (tx) => {
      const alt = await this.alternative(row, body, total, agency, await tx.activeRows());
      const offer: Offer = {
        version: alt.changes.length ? 2 : 1, alternative: alt.changes.length > 0, sentAt: now.toISOString(), sentBy: caller.id, acceptBy: acceptBy.toISOString(),
        windowMinutes: openingMinutesBetween(now, acceptBy, schedule), payHours, supplierOptionUntil: option?.toISOString() ?? null, note,
        hotelId: alt.hotelId, hotelName: alt.hotelName, rooms: alt.rooms, total: alt.total, changes: alt.changes,
      };
      return tx.transition(id, { status: "pending", steps: ["review"] }, { bookingStep: "offer", offer, ...alt.patch });
    });
    if (!updated) throw conflict("invalid_step", "Le dossier a changé d'étape entre-temps.");
    const offer = offerOf(updated.data)!;
    await this.record(updated, caller, "update", `Offre v${offer.version} envoyée${offer.alternative ? ` (alternative : ${offer.changes.join(" ; ")})` : ""}, à accepter avant le ${offer.acceptBy}`);
    await this.notify("offer_sent", updated);
    return { offer, step: "offer" as BookingStep };
  }

  /** Offre : la demande telle quelle, ou une alternative (hôtel, chambres, prix) recalculée sur le stock du départ. */
  private async alternative(row: Row, body: Record<string, unknown>, total: number | null, agency: Agency, rows: Row[]) {
    const d = row.data;
    const req = requestOf(d);
    const current = { hotelId: req?.hotelId ?? null, hotelName: req?.hotelName ?? "", rooms: req?.rooms ?? [], total: Number(d.totalEstimate) || 0 };
    const changes: string[] = [];
    let patch: Record<string, unknown> = {};
    let stay = current;
    const wantsStay = (body.hotelId !== undefined && String(body.hotelId) !== String(req?.hotelId)) || body.rooms !== undefined;
    if (wantsStay) {
      const { pkg, isOmra } = await this.loadPackage(String(d.packageId));
      const dep = departureOn(pkg, String(d.travelStart), String(d.travelStart));
      if (!dep) throw invalid("Le départ de ce dossier n'existe plus dans le voyage.");
      const party = partyOf(d);
      const hotelId = body.hotelId ?? req?.hotelId;
      const supplementsTotal = (parseJSON<{ price?: number }[]>(d.supplements, []) || []).reduce((s, l) => s + (Number(l.price) || 0), 0);
      const s = isOmra
        ? this.omraStay(pkg, dep, party, parsePlaces(body.rooms ?? d.omraPlaces) ?? invalidPlaces(), hotelId, d.wholeRoom === true && body.rooms === undefined, agency)
        : this.tripStay(pkg, dep, party, agency, rows, hotelId, Array.isArray(body.rooms) ? roomsKey(body.rooms) : req?.optionKey, row.id, true);
      stay = { hotelId: s.hotelId, hotelName: s.hotelName, rooms: s.rooms, total: s.total + supplementsTotal };
      if (stay.hotelId !== current.hotelId) changes.push(`Hébergement : ${current.hotelName || "—"} → ${stay.hotelName}`);
      if (JSON.stringify(stay.rooms) !== JSON.stringify(current.rooms)) changes.push(`Chambres : ${describeRooms(current.rooms)} → ${describeRooms(stay.rooms)}`);
      patch = { hotels: s.hotels, category: s.formula, unitPrices: unitPricesOf(pkg), ...(isOmra ? { omraPlaces: s.places, wholeRoom: s.wholeRoom } : {}), familyRoom: s.familyRoom === true };
    }
    const finalTotal = total ?? stay.total;
    // Chambre familiale chiffrée par l'équipe : le prix EST l'offre, pas un écart avec la demande.
    const priced = d.familyRoom === true && !wantsStay;
    if (!priced && Math.round(finalTotal) !== Math.round(current.total)) changes.push(`Prix total : ${current.total} DH → ${finalTotal} DH`);
    if (changes.length || priced) patch = { ...patch, totalEstimate: finalTotal };
    return { hotelId: stay.hotelId, hotelName: stay.hotelName, rooms: stay.rooms, total: finalTotal, changes, patch };
  }

  async decline(id: string, caller: Caller, body: Record<string, unknown>) {
    const reason = String(body.reason ?? "").trim().slice(0, 500);
    if (!reason) throw invalid("Motif du refus obligatoire.");
    const row = await this.flowRow(id);
    const updated = await this.cancel(row, ["review", "offer"], "declined", caller, reason);
    if (!updated) throw conflict("invalid_step", "Seule une pré-réservation à l'étude ou en offre se refuse.");
    await this.record(updated, caller, "update", `Pré-réservation refusée : ${reason}`);
    await this.notify("prereservation_declined", updated);
    return { status: "cancelled", cancellation: updated.data.cancellation };
  }

  private cancel(row: Row, steps: BookingStep[], reason: CancelReason, caller: Caller | null, note?: string) {
    const at = this.now().toISOString();
    return this.repo.transition(row.id, { status: "pending", steps }, {
      status: "cancelled", bookingStep: null, cancelledAt: at, cancellation: { reason, at, by: caller?.id ?? null, ...(note ? { note } : {}) },
    });
  }

  async rejectProof(id: string, proofId: string, caller: Caller, body: Record<string, unknown>) {
    const reason = String(body.reason ?? "").trim().slice(0, 500);
    if (!reason) throw invalid("Motif du refus du reçu obligatoire.");
    const row = await this.flowRow(id);
    const proofs = proofsOf(row.data);
    const proof = proofs.find((p) => p.id === proofId);
    if (!proof) throw notFound("document_not_found", "Reçu introuvable.");
    if (row.data.status !== "pending" || stepOf(row.data) !== "payment_review" || proof.status !== "pending") throw conflict("invalid_step", "Ce reçu n'est plus à vérifier.");
    const agency = await this.agencies.get();
    const schedule = this.schedule(agency);
    const now = this.now();
    const offer = offerOf(row.data);
    const option = offer?.supplierOptionUntil && Date.parse(offer.supplierOptionUntil) > now.getTime() ? offer.supplierOptionUntil : null;
    const due = stepDeadline(now, hours(body.payHours, offer?.payHours ?? agency.paymentDelayHours), schedule, option);
    const at = now.toISOString();
    const updated = await this.repo.transition(id, { status: "pending", steps: ["payment_review"] }, {
      bookingStep: "payment", paymentDueAt: due.toISOString(), paymentWindowMinutes: openingMinutesBetween(now, due, schedule),
      paymentProofs: proofs.map((p) => (p.id === proofId ? { ...p, status: "rejected", reason, rejectedAt: at, rejectedBy: caller.id } : p)),
    });
    if (!updated) throw conflict("invalid_step", "Le dossier a changé d'étape entre-temps.");
    await this.record(updated, caller, "update", `Reçu de paiement refusé (${reason}) : nouvelle échéance le ${due.toISOString()}`);
    await this.notify("payment_proof_rejected", updated);
    return { step: "payment" as BookingStep, paymentDueAt: due.toISOString() };
  }

  async resend(id: string, caller: Caller, body: Record<string, unknown>) {
    const trigger = String(body.trigger ?? "");
    const row = await this.flowRow(id);
    if (!RESENDABLE[trigger]) throw invalid(`Message à renvoyer : ${Object.keys(RESENDABLE).join(", ")}.`);
    if (!RESENDABLE[trigger](row.data)) throw conflict("trigger_not_applicable", "Ce message ne correspond pas à l'état du dossier.");
    const result = await this.notify(trigger, row, { message_key: `resend:${this.now().getTime()}` });
    await this.record(row, caller, "email", `Message « ${trigger} » renvoyé au client${result.sent ? "" : ` (non envoyé : ${(result as { reason?: string }).reason ?? "?"})`}`);
    return result;
  }

  /* ── Tâche de fond ────────────────────────────────────────────────── */

  /** Un passage : alertes, rappels, expirations, confirmations. Idempotent (transitions conditionnelles). */
  async runLifecycle() {
    const now = this.now();
    const agency = await this.agencies.get();
    const schedule = this.schedule(agency);
    const report: { id: string; action: string; done: boolean }[] = [];
    for (const row of await this.repo.flowRows()) {
      const action = nextAction(row.data, row.created_at, { now, agency, schedule, missingDocuments: missingDocuments(row.data).count });
      if (!action) continue;
      try {
        report.push({ id: row.id, action: action.kind, done: await this.apply(row, action, now) });
      } catch (e) {
        this.logger.warn(`dossier ${row.id} : ${action.kind} en échec (${(e as Error).message})`);
        report.push({ id: row.id, action: action.kind, done: false });
      }
    }
    // Statuts « Payée » / « Terminée » d'après les encaissements et les dates (tous les dossiers),
    // au plus toutes les 10 minutes.
    if (!this.lastStatusSync || now.getTime() - this.lastStatusSync >= STATUS_SYNC_MS) {
      this.lastStatusSync = now.getTime();
      for (const r of await this.syncStatuses(now, agency)) report.push(r);
    }
    for (const r of await this.runAbandonedRecovery(now, agency)) report.push(r);
    return { at: now.toISOString(), count: report.length, done: report.filter((r) => r.done).length, report };
  }

  private lastStatusSync = 0;

  /**
   * Relance d'abandon : un e-mail unique vers les brouillons en attente dont l'heure est atteinte
   * (docs/parcours-reservation.md). Le brouillon passe à « emailed » avant l'envoi (transition
   * conditionnelle) : un seul e-mail, même avec deux passages. Purge des brouillons de plus de 30 jours.
   */
  async runAbandonedRecovery(now = this.now(), agency?: Agency) {
    const a = agency ?? (await this.agencies.get());
    if (!a.abandonedRecovery) return [];
    const out: { id: string; action: string; done: boolean }[] = [];
    for (const d of await this.repo.recoverableDrafts(now.toISOString())) {
      const marked = await this.repo.markDraft(d.id, "pending", { status: "emailed", emailedAt: now.toISOString() });
      if (!marked) continue;
      try {
        const data = marked.data as Record<string, unknown>;
        const res = await this.emails.sendPrereservationAbandoned({
          to: String(data.email ?? ""),
          name: String(data.name ?? ""),
          packageId: String(data.packageId ?? ""),
          packageTitle: String(data.packageTitle ?? ""),
          recoverUrl: this.recoverUrl(data),
        });
        out.push({ id: d.id, action: "abandoned_recovery", done: !!res.sent });
      } catch (e) {
        this.logger.warn(`relance d'abandon ${d.id} en échec (${(e as Error).message})`);
        out.push({ id: d.id, action: "abandoned_recovery", done: false });
      }
    }
    await this.repo.pruneDrafts(new Date(now.getTime() - 30 * 86_400_000).toISOString()).catch(() => {});
    return out;
  }

  /**
   * « Payée » quand le solde est encaissé, « Terminée » le lendemain du retour d'un dossier soldé.
   * Sans e-mail au client : le reçu part déjà à l'encaissement, et la mise en ligne ne doit rien
   * envoyer aux anciens dossiers. Transition conditionnelle : une seule fois par dossier.
   */
  async syncStatuses(now = this.now(), agency?: Agency) {
    const a = agency ?? (await this.agencies.get());
    const today = agencyDay(now);
    const out: { id: string; action: string; done: boolean }[] = [];
    for (const row of await this.repo.syncRows()) {
      const next = autoStatus(row.data, row.created_at, a, today);
      if (!next) continue;
      try {
        const at = now.toISOString();
        const t = await this.repo.transition(row.id, { status: String(row.data.status) }, { status: next.to, ...(next.to === "paid" ? { paidAt: at } : { completedAt: at }), statusAutoAt: at });
        if (t) await this.audit.record({ caller: null, collection: "reservations", documentId: row.id, action: "update", changes: { status: [String(row.data.status), next.to] }, message: next.reason });
        out.push({ id: row.id, action: `status_${next.to}`, done: !!t });
      } catch (e) {
        this.logger.warn(`dossier ${row.id} : statut ${next.to} en échec (${(e as Error).message})`);
        out.push({ id: row.id, action: `status_${next.to}`, done: false });
      }
    }
    return out;
  }

  private async apply(row: Row, action: NonNullable<ReturnType<typeof nextAction>>, now: Date): Promise<boolean> {
    const at = now.toISOString();
    const reminders = (row.data.deadlineReminders ?? {}) as Record<string, string>;
    const pending = (steps: BookingStep[], extra: Partial<Expect> = {}): Expect => ({ status: "pending", steps, ...extra });
    switch (action.kind) {
      case "review_overdue": {
        // Relance quotidienne tant que la demande bloque ses places : le verrou porte sur la date de
        // la dernière alerte, deux passages simultanés n'en envoient qu'une.
        const previous = typeof row.data.reviewAlertedAt === "string" ? row.data.reviewAlertedAt : null;
        const count = (Number(row.data.reviewAlertCount) || 0) + 1;
        const t = await this.repo.transition(row.id, pending(["review"], { same: { field: "reviewAlertedAt", value: previous } }), { reviewAlertedAt: at, reviewAlertCount: count });
        if (!t) return false;
        await this.notify("review_overdue", t);
        void this.push?.notifyStaff("prereservation_overdue", { ...reservationPayload(t.id, t.data), dedupeKey: `review-overdue:${t.id}:${count}` });
        return true;
      }
      case "offer_expired":
      case "payment_expired": {
        const t = await this.cancel(row, [action.kind === "offer_expired" ? "offer" : "payment"], action.kind, null);
        if (!t) return false;
        await this.record(t, null, "update", `Pré-réservation annulée automatiquement : ${action.kind === "offer_expired" ? "délai d'acceptation de l'offre" : "délai de paiement de l'acompte"} dépassé`);
        await this.notify("prereservation_expired", t);
        return true;
      }
      case "offer_reminder":
      case "payment_reminder": {
        const steps: BookingStep[] = action.kind === "offer_reminder" ? ["offer"] : ["payment"];
        const t = await this.repo.transition(row.id, pending(steps, { absent: { field: "deadlineReminders", key: action.key } }), { deadlineReminders: { ...reminders, [action.key]: at } });
        if (!t) return false;
        await this.notify(action.kind === "offer_reminder" ? "offer_reminder" : "payment_reminder_deadline", t, { message_key: action.key });
        return true;
      }
      case "confirm": {
        const proofs = proofsOf(row.data).map((p) => (p.status === "pending" ? { ...p, status: "accepted" as const } : p));
        const t = await this.repo.transition(row.id, pending(["payment", "payment_review"]), { status: "confirmed", bookingStep: null, confirmedAt: at, paymentProofs: proofs });
        if (!t) return false;
        await this.record(t, null, "update", "Acompte atteint : dossier confirmé automatiquement");
        await this.notify("reservation_confirmed", t);
        await this.notify("documents_request", t);
        return true;
      }
      case "confirmed_by_team": {
        const t = await this.repo.transition(row.id, { status: String(row.data.status), steps: [String(row.data.bookingStep)] }, { bookingStep: null, confirmedAt: row.data.confirmedAt ?? at });
        if (!t) return false;
        await this.notify("documents_request", t);
        return true;
      }
      case "documents_reminder": {
        const t = await this.repo.transition(row.id, { status: String(row.data.status), same: { field: "documentsRemindedAt", value: action.since } }, { documentsRemindedAt: at });
        if (!t) return false;
        await this.notify("documents_reminder", t, { message_key: `documents:${at.slice(0, 10)}` });
        return true;
      }
    }
  }
}

/* ── Fonctions de forme ─────────────────────────────────────────────── */

const TRAVELER_FIELDS: Record<string, { test: RegExp; message: string; label: string; clean?: (v: string) => string }> = {
  civility: { test: /^(M\.?|Mme|Mlle)$/, message: "Civilité : M., Mme ou Mlle.", label: "civilité" },
  fullName: { test: /^.{2,120}$/u, message: "Nom complet : 2 à 120 caractères.", label: "nom" },
  birthDate: { test: ISO_DAY, message: "Date de naissance AAAA-MM-JJ.", label: "date de naissance" },
  nationality: { test: /^.{2,60}$/u, message: "Nationalité : 2 à 60 caractères.", label: "nationalité" },
  passportNumber: { test: /^[A-Za-z0-9 ]{5,20}$/, message: "Numéro de passeport : 5 à 20 lettres ou chiffres.", label: "numéro de passeport", clean: (v) => v.replace(/\s+/g, "").toUpperCase() },
  passportExpiry: { test: ISO_DAY, message: "Expiration du passeport AAAA-MM-JJ.", label: "expiration du passeport" },
  cinNumber: { test: /^[A-Za-z]{1,2}\s?\d{3,8}$/, message: "N° de CIN : 1 ou 2 lettres puis des chiffres.", label: "numéro de CIN", clean: (v) => v.replace(/\s+/g, "").toUpperCase() },
};

/** Fiches voyageurs du dossier : le contact en premier, ids stables t1, t2… (pièces `passport:t1`). */
/** Besoins de la famille cochés à la pré-réservation (clés connues, à `true` seulement). */
export type FamilyNeeds = Partial<Record<"adjacentRooms" | "cot" | "familySuite", true>>;
const NEED_LABELS: Record<keyof FamilyNeeds, string> = { adjacentRooms: "chambres côte à côte", cot: "lit bébé", familySuite: "suite familiale demandée" };

export function familyNeeds(raw: unknown): FamilyNeeds | null {
  if (!raw || typeof raw !== "object") return null;
  const on = (Object.keys(NEED_LABELS) as (keyof FamilyNeeds)[]).filter((k) => (raw as Record<string, unknown>)[k] === true);
  return on.length ? Object.fromEntries(on.map((k) => [k, true])) : null;
}

export const needsLabel = (needs: FamilyNeeds) => (Object.keys(NEED_LABELS) as (keyof FamilyNeeds)[]).filter((k) => needs[k]).map((k) => NEED_LABELS[k]).join(", ");

function travelersFor(party: Party, bands: { age: number; band: string }[], contact: { name: string; phone: string; email: string }) {
  const adults = Array.from({ length: party.adults }, (_, i) => ({ id: `t${i + 1}`, type: "adult", ...(i === 0 ? { fullName: contact.name, phone: contact.phone, email: contact.email } : {}) }));
  return [...adults, ...bands.map((b, i) => ({ id: `t${party.adults + i + 1}`, type: "child", age: b.age }))];
}

function partyOf(d: Record<string, unknown>): Party {
  const p = (d.party ?? {}) as { adults?: number; men?: number; women?: number; children?: { age: number }[]; infants?: number };
  const kids = participantsOf(d).filter((t) => (t as { type?: string }).type === "child").map((t) => Number((t as { age?: number }).age) || 0);
  const men = Number(p.men) || 0;
  const women = Number(p.women) || 0;
  return { adults: Number(p.adults) || men + women, men, women, ages: kids };
}

function stayOf(card: HotelCard, option: StayOption) {
  return {
    total: option.total, hotels: JSON.stringify(option.hotels), formula: card.formula, hotelId: card.hotelId, hotelName: card.name,
    optionKey: option.key, rooms: option.rooms, onRequest: option.onRequest || option.blocked, departureSupplement: option.departureSupplement, places: null, wholeRoom: false,
    familyRoom: false,
  };
}

/** Chambre familiale sur devis : une ligne « Chambre familiale », sans prix (l'équipe le met dans l'offre). */
function familyStayOf(card: HotelCard, pax: number) {
  const rooms = [{ type: FAMILY_ROOM_LABEL, qty: 1, capacity: pax, label: FAMILY_ROOM_LABEL }];
  const stages = card.mode === "circuit" && card.itinerary.length ? card.itinerary.map((s) => ({ hotelId: null, name: s.name })) : [{ hotelId: card.hotelId.split("@")[0], name: card.name }];
  return {
    total: 0,
    hotels: JSON.stringify(stages.map((s) => ({ ...s, rooms: [{ type: FAMILY_ROOM_LABEL, qty: 1 }], subtotal: 0, pax }))),
    formula: card.formula, hotelId: card.hotelId, hotelName: card.name,
    optionKey: FAMILY_ROOM_KEY, rooms, onRequest: true, departureSupplement: 0, places: null, wholeRoom: false, familyRoom: true,
  };
}

const roomsKey = (rooms: unknown[]) =>
  (rooms as { type?: unknown; qty?: unknown }[]).filter((r) => Number(r?.qty) > 0).map((r) => `${String(r.type)}:${Number(r.qty)}`).join("|");
const describeRooms = (rooms: unknown[]) =>
  (rooms as { type?: unknown; qty?: unknown; count?: unknown; gender?: unknown }[]).map((r) => `${Number(r.qty ?? r.count) || 0} × ${String(r.type)}${r.gender ? ` (${r.gender === "f" ? "femmes" : "hommes"})` : ""}`).join(", ") || "—";
const invalidPlaces = (): never => {
  throw invalid("Places : type (quad, triple, double, single), sexe (m, f) et nombre.");
};

/**
 * Carte d'hôtel publique : sans les champs internes du calcul. Photo et description de chaque
 * chambre proposée, d'après son type canonique (« DBL / pers. » → double) ; ajoutées ici seulement,
 * jamais aux lignes de chambre enregistrées dans le dossier.
 */
function publicCard(c: HotelCard) {
  const roomOf = (type: string) => {
    const key = canonicalRoomType(type);
    return (key && c.roomMedia[key]) || null;
  };
  return {
    hotelId: c.hotelId, name: c.name, city: c.city, stars: c.stars, nights: c.nights, photo: c.photo, photos: c.photos, formula: c.formula, itinerary: c.itinerary, familyRoom: c.familyRoom,
    options: c.options.map((o) => ({
      key: o.key,
      rooms: o.rooms.map((r) => ({ ...r, photo: roomOf(r.type)?.photo ?? null, description: roomOf(r.type)?.description ?? null })),
      onRequest: o.onRequest, perPerson: o.perPerson, total: o.total, breakdown: o.breakdown,
      // Supplément de saison des hôtels pour ce départ (compris dans total) : détail du récapitulatif.
      seasonSupplement: o.hotels.reduce((s, h) => s + (h.seasonSupplement ?? 0), 0),
    })),
  };
}


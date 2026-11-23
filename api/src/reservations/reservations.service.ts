import { Inject, Injectable, Logger, Optional } from "@nestjs/common";
import { AgencyService } from "../agency/agency";
import { AuditService } from "../audit/audit.service";
import { CONFIG, Config } from "../config";
import { ApiError, badRequest, notFound } from "../common/errors";
import { uniqueId } from "../common/ids";
import { DocumentsService, toDocument, type Row } from "../collections/documents.service";
import { DbService } from "../db/db.service";
import { ACTIVE_STATUSES } from "../finance/finance.service";
import { reservationTravel, depositPercentOf } from "../finance/schedule";
import { EmailsService } from "../mail/emails.service";
import { reservationPayload } from "../push/push.core";
import { PushService } from "../push/push.service";
import type { UserRow } from "../auth/users";
import type { Caller } from "../collections/policies";
import { assertPassports } from "./passport";
import { computeServerPrice, findDeparture, normalizeSupplements, parseJSON, unitPricesOf, withSeasonSupplements, type HotelSupplementLine, type PackageData } from "./pricing";

/** Hébergement envoyé (JSON ou tableau) avec le supplément de saison de chaque hôtel, même format en sortie. */
function seasonHotels(raw: unknown, lines: HotelSupplementLine[] | undefined): unknown {
  if (!lines?.some((l) => l.amount)) return raw;
  const list = parseJSON<Record<string, unknown>[]>(raw, []);
  if (!Array.isArray(list) || !list.length) return raw;
  const merged = withSeasonSupplements(list, lines);
  return typeof raw === "string" ? JSON.stringify(merged) : merged;
}
import { travelPeriod } from "./travel-dates";
import { verifyRecaptcha } from "./recaptcha";
import { isOmraData, omraServerPrice } from "./omra";
import { ChatStore } from "../chat/chat.store";
import { agencyDay } from "../booking/opening-hours";
import { departureOn, type Pkg } from "../booking/stay";

/** Consentement WhatsApp envoyé avec la réservation (deux cases séparées, facultatives). */
export function consentOf(raw: unknown): { utility: boolean; marketing: boolean; textUtility: string; textMarketing: string } | null {
  if (!raw || typeof raw !== "object") return null;
  const c = raw as Record<string, unknown>;
  const utility = c.utility === true;
  const marketing = c.marketing === true;
  if (!utility && !marketing) return null;
  return { utility, marketing, textUtility: String(c.textUtility ?? "").slice(0, 500), textMarketing: String(c.textMarketing ?? "").slice(0, 500) };
}

const REQUIRED_FIELDS = ["packageId", "dateFrom", "dateTo", "totalPax"];

export function generateRef() {
  const date = new Date();
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  const random = Math.random().toString(36).substring(2, 6).toUpperCase();
  return `FMT-${y}${m}${d}-${random}`;
}

/**
 * Création publique d'une réservation (BookingFlow, OmraBooking) — remplace
 * l'Appwrite Function create-reservation. L'identité du client vient de la
 * session, plus du corps de la requête.
 */
@Injectable()
export class ReservationsService {
  private readonly logger = new Logger(ReservationsService.name);

  constructor(
    private readonly db: DbService,
    private readonly docs: DocumentsService,
    private readonly emails: EmailsService,
    private readonly audit: AuditService,
    private readonly agency: AgencyService,
    @Inject(CONFIG) private readonly config: Config,
    @Optional() private readonly push?: PushService,
    @Optional() private readonly chat?: ChatStore,
  ) {}

  /** Conversation d'origine (lien de réservation envoyé par l'assistant) : attribution chat / WhatsApp. */
  private async conversationSource(id: unknown): Promise<{ conversationId: string; channel: string } | null> {
    if (!this.chat || typeof id !== "string" || !/^[a-zA-Z0-9]{8,40}$/.test(id)) return null;
    const conv = await this.chat.conversation(id).catch(() => null);
    return conv ? { conversationId: conv.id, channel: conv.channel === "web" ? "chat" : "whatsapp" } : null;
  }


  /**
   * Première ouverture du dossier par l'équipe : jusque-là, la réservation
   * est « nouvelle » dans le dashboard. Enregistrée une seule fois (le
   * premier membre qui l'ouvre), sans toucher à updated_at.
   */
  async markOpened(id: string, caller: Caller): Promise<{ openedAt: string; openedBy: string | null; first: boolean }> {
    const openedAt = new Date().toISOString();
    const { rows } = await this.db.query<{ data: Record<string, unknown> }>(
      `UPDATE documents SET data = data || jsonb_build_object('openedAt', $2::text, 'openedBy', $3::text)
       WHERE collection = 'reservations' AND id = $1 AND NOT (data ? 'openedAt') RETURNING data`,
      [id, openedAt, caller.id],
    );
    if (rows[0]) {
      await this.audit.record({ caller, collection: "reservations", documentId: id, action: "update", message: "Dossier ouvert pour la première fois" });
      return { openedAt, openedBy: caller.id, first: true };
    }
    const row = await this.docs.findRow("reservations", id);
    return { openedAt: String(row.data.openedAt ?? ""), openedBy: (row.data.openedBy as string) ?? null, first: false };
  }

  async create(body: Record<string, any>, user: UserRow) {
    const missing = REQUIRED_FIELDS.filter((f) => body[f] === undefined || body[f] === null || body[f] === "");
    if (missing.length) throw badRequest(`Champs manquants : ${missing.join(", ")}`);
    const pax = Number(body.totalPax);
    if (!Number.isFinite(pax) || pax <= 0) throw badRequest("totalPax invalide");

    await verifyRecaptcha(this.config, body.recaptchaToken);

    const pkgRow = await this.docs.findRow("products", String(body.packageId)).catch(() => null);
    if (!pkgRow) throw notFound("document_not_found", "Package introuvable");
    const pkgData = parseJSON<PackageData>(pkgRow.data.data, {});

    // Omra : prix par formule et occupation (reservations/omra.ts), hébergement réécrit en clair.
    const omra = isOmraData(pkgData) ? omraServerPrice(pkgData, body) : null;
    // Formule Omra fermée par l'agence (app mobile) : plus réservable, quel que soit le prix envoyé.
    if (omra?.closed) throw new ApiError(409, "formula_closed", "Cette formule n'est plus proposée à la réservation.");
    const priceCheck = omra ?? computeServerPrice(pkgData, body);
    if (!priceCheck.verified) this.logger.warn(`prix non vérifié : ${priceCheck.reason}`);
    const totalEstimate = priceCheck.verified ? priceCheck.total : Number(body.totalEstimate) || 0;
    // Voyageurs et suppléments recalculés par le serveur quand le prix est vérifié.
    const travelers = priceCheck.verified && priceCheck.pax ? priceCheck.pax : pax;
    const supplements = priceCheck.supplements ?? normalizeSupplements(pkgData, body.supplements, travelers, true);

    const period = travelPeriod(body.dateFrom, body.dateTo, new Date());
    const agency = await this.agency.get();
    assertPassports(body.participants, [], period?.travelEnd, agency.passportValidityMonths);
    // Omra : départs ISO du programme (capacité en pèlerins contrôlée comme pour un voyage).
    const departure = omra ? departureOn(pkgData as Pkg, String(body.dateFrom), agencyDay(new Date())) : findDeparture(pkgData, body.dateFrom, body.dateTo);
    if (departure?.closed) throw new ApiError(409, "departure_closed", "Ce départ n'est plus ouvert à la réservation.");
    const capacity = Number(departure?.capacity) > 0 ? Number(departure!.capacity) : null;

    const id = uniqueId();
    const consent = consentOf(body.whatsappConsent);
    const origin = await this.conversationSource(body.conversationId);
    const data = {
      packageId: body.packageId,
      packageTitle: body.packageTitle,
      // Supplément de saison de chaque hôtel figé sur l'hébergement (ligne à part du devis).
      hotels: omra?.hotels ?? seasonHotels(body.hotels, omra ? undefined : (priceCheck as ReturnType<typeof computeServerPrice>).hotelSupplements),
      category: body.category,
      dateFrom: body.dateFrom,
      dateTo: body.dateTo,
      ...(period ?? {}),
      totalPax: travelers,
      participants: body.participants,
      supplements,
      departureSupplement: priceCheck.departureSupplement ?? 0,
      ...(!omra && (priceCheck as ReturnType<typeof computeServerPrice>).departureLabel ? { departureLabel: (priceCheck as ReturnType<typeof computeServerPrice>).departureLabel } : {}),
      // Prix unitaires du jour : devis et factures ne bougent plus si le catalogue change.
      unitPrices: unitPricesOf(pkgData),
      // Conditions de paiement du voyage (acompte, solde J-x), comme pour une réservation en ligne.
      ...(depositPercentOf(pkgData) !== null ? { depositPercent: depositPercentOf(pkgData) } : {}),
      totalEstimate,
      clientEstimate: Number(body.totalEstimate) || 0,
      // Canal de la demande (statistiques « en ligne » vs « saisies par l'agence »).
      channel: "site",
      priceVerified: priceCheck.verified,
      userId: user.id,
      userEmail: user.email,
      userName: user.name || body.userName || "",
      status: "pending",
      ref: generateRef(),
      ...(consent ? { whatsappConsent: { utility: consent.utility, marketing: consent.marketing, at: new Date().toISOString() } } : {}),
      // Réservation venue d'un devis de l'app mobile (lien pré-rempli) : rattachée au devis.
      ...(typeof body.quoteId === "string" && /^[a-zA-Z0-9]{8,40}$/.test(body.quoteId) ? { quoteId: body.quoteId } : {}),
      // Réservation venue d'une conversation (lien envoyé par l'assistant) : statistiques et acquisition.
      ...(origin ? { source: origin.channel, conversationId: origin.conversationId } : {}),
    };

    // Places limitées : comptage + insertion sous verrou (par package et
    // date), deux clients ne peuvent pas prendre la dernière place ensemble.
    const reservation = await this.db.transaction(async (client) => {
      if (capacity !== null && period) {
        await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`${body.packageId}|${period.travelStart}`]);
        const { rows } = await client.query<Row>(
          `SELECT collection, id, data, created_at, updated_at FROM documents
           WHERE collection = 'reservations' AND data->>'packageId' = $1 AND data->>'status' = ANY($2::text[])`,
          [String(body.packageId), ACTIVE_STATUSES],
        );
        const sold = rows
          .filter((r) => reservationTravel(r.data, r.created_at)?.travelStart === period.travelStart)
          .reduce((s, r) => s + (Number(r.data.totalPax) || 0), 0);
        if (sold + travelers > capacity) {
          const left = Math.max(0, capacity - sold);
          throw new ApiError(409, "departure_full", left ? `Plus que ${left} place(s) sur ce départ.` : "Ce départ est complet.");
        }
      }
      const { rows } = await client.query<Row>(
        `INSERT INTO documents (collection, id, data) VALUES ('reservations', $1, $2::jsonb)
         RETURNING collection, id, data, created_at, updated_at`,
        [id, JSON.stringify(data)],
      );
      return toDocument(rows[0]);
    });

    await this.audit.record({
      caller: { id: user.id, name: user.name || user.email, roles: [], isAdmin: false, isStaff: false },
      collection: "reservations",
      documentId: id,
      action: "create",
      message: origin ? `Réservation en ligne (via ${origin.channel === "chat" ? "le chat du site" : "WhatsApp"})` : "Réservation en ligne",
    });
    if (origin && this.chat) await this.chat.updateConversation(origin.conversationId, { reservation_id: id }).catch(() => null);

    // Consentements WhatsApp (suivi du dossier / offres), sur le numéro du voyageur principal.
    if (consent && this.chat) {
      const lead = (Array.isArray(body.participants) ? body.participants : parseJSON<Record<string, unknown>[]>(body.participants, [])).find((p: Record<string, unknown>) => p?.phone);
      await this.chat
        .recordConsent(lead?.phone ?? body.phone, { utility: consent.utility, marketing: consent.marketing }, "booking_form", { utility: consent.textUtility, marketing: consent.textMarketing }, { name: user.name || null, email: user.email, userId: user.id })
        .then((c) => c && this.audit.record({ caller: null, collection: "chat_contacts", documentId: c.id, action: "consent", message: `Consentement WhatsApp (réservation ${data.ref}) : ${[consent.utility && "suivi du dossier", consent.marketing && "offres"].filter(Boolean).join(" + ")}` }))
        .catch((err: Error) => this.logger.warn(`consentement WhatsApp non enregistré : ${err.message}`));
    }

    const event = await this.docs
      .insert("events", uniqueId(), {
        userId: user.id,
        sessionId: body.sessionId,
        event: "reservation_created",
        category: "reservation",
        action: "create",
        label: body.packageTitle,
        targetId: reservation.$id,
        page: "/reservation/confirm",
        data: JSON.stringify({ packageId: body.packageId, totalEstimate }),
        device: body.device,
        country: body.country || "MA",
        createdAt: new Date().toISOString(),
      })
      .catch((err: Error) => {
        this.logger.error(`journal d'événement échoué : ${err.message}`);
        return null;
      });

    // Emails : effet de bord, jamais attendu ni bloquant pour la réservation.
    for (const trigger of ["reservation_created_client", "reservation_created_admin"]) {
      this.emails
        .sendForReservation(trigger, reservation)
        .catch((err: Error) => this.logger.error(`email ${trigger} échoué : ${err.message}`));
    }
    // Notification push à l'équipe : même principe, jamais attendue.
    void this.push?.notifyStaff("reservation_new", { ...reservationPayload(id, data), source: "site", dedupeKey: `reservation:${id}` });

    return { success: true, reservation, events: event ? [event.$id] : [] };
  }

  /** Émet la facture : numéro continu par année, attribué une seule fois. */
  async issueInvoice(id: string) {
    return this.db.transaction(async (client) => {
      const { rows } = await client.query<{ data: Record<string, unknown> }>(
        "SELECT data FROM documents WHERE collection = 'reservations' AND id = $1 FOR UPDATE",
        [id],
      );
      if (!rows[0]) throw notFound("document_not_found", "Réservation introuvable.");
      if (rows[0].data.invoiceNumber) {
        return { invoiceNumber: rows[0].data.invoiceNumber as string, invoiceDate: rows[0].data.invoiceDate as string, created: false };
      }
      const year = new Date().getFullYear();
      const counter = await client.query<{ value: number }>(
        `INSERT INTO counters (name, year, value) VALUES ('invoice', $1, 1)
         ON CONFLICT (name, year) DO UPDATE SET value = counters.value + 1 RETURNING value`,
        [year],
      );
      const invoiceNumber = `F${year}-${String(counter.rows[0].value).padStart(4, "0")}`;
      const invoiceDate = new Date().toISOString().slice(0, 10);
      await client.query(
        `UPDATE documents SET data = data || $2::jsonb, updated_at = now() WHERE collection = 'reservations' AND id = $1`,
        [id, JSON.stringify({ invoiceNumber, invoiceDate })],
      );
      return { invoiceNumber, invoiceDate, created: true };
    });
  }
}

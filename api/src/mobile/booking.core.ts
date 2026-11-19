import type { Agency } from "../agency/agency";
import { offerOf, requestOf, resendTriggers } from "../booking/dossier";
import { depositAmount, isFlowDossier, proofsOf, stepOf, type BookingStep } from "../booking/lifecycle";
import { parseJSON, type SupplementLine } from "../reservations/pricing";

/**
 * Pré-réservations du parcours de réservation (docs/parcours-reservation.md §9) vues par l'app :
 * bloc `booking` des résumés (file « À étudier ») et de la fiche dossier (demande du client,
 * offre, échéances, reçus, motif d'annulation, réglages des délais). Fonctions pures, testées
 * dans api/test/mobile-booking.test.ts. Les anciens dossiers (sans `bookingFlow`) n'en ont pas.
 */

/** Résumé d'une pré-réservation (liste des dossiers). */
export interface SummaryBooking {
  /** Étape en cours (dossier « en attente ») ; null une fois confirmé, annulé ou expiré. */
  step: BookingStep | null;
  /** Réception de la pré-réservation (création du dossier). */
  receivedAt: string;
  /** Échéance suivie : étude (alerte équipe), acceptation de l'offre ou paiement de l'acompte. */
  dueAt: string | null;
  /** Étude au-delà du délai d'alerte (reviewDueAt, heures d'ouverture). */
  reviewOverdue: boolean;
  /** Reçus déposés par le client, à vérifier. */
  proofsToCheck: number;
  /** Motif d'annulation : offer_expired | payment_expired | declined | client_cancelled. */
  cancelReason: string | null;
}

/** Ordre de la file : à étudier, reçus à vérifier, puis offres et acomptes attendus. */
export const STEP_RANK: Record<BookingStep, number> = { review: 0, payment_review: 1, offer: 2, payment: 3 };

const iso = (v: unknown) => (typeof v === "string" && v && !Number.isNaN(Date.parse(v)) ? new Date(v).toISOString() : null);
const cancellationOf = (d: Record<string, unknown>) => (d.cancellation && typeof d.cancellation === "object" ? (d.cancellation as { reason?: string; at?: string; note?: string; by?: string | null }) : null);

/** Étape « en cours » : seulement pour un dossier encore en attente. */
export const activeStep = (d: Record<string, unknown>): BookingStep | null => (String(d.status ?? "pending") === "pending" ? stepOf(d) : null);

export function deadlineOf(d: Record<string, unknown>, step: BookingStep | null): string | null {
  if (step === "review") return iso(d.reviewDueAt);
  if (step === "offer") return iso(offerOf(d)?.acceptBy);
  if (step === "payment") return iso(d.paymentDueAt);
  return null;
}

export function summaryBooking(d: Record<string, unknown>, createdAt: Date, now: number): SummaryBooking | undefined {
  if (!isFlowDossier(d)) return undefined;
  const step = activeStep(d);
  const reviewDue = Date.parse(String(d.reviewDueAt ?? ""));
  return {
    step,
    receivedAt: createdAt.toISOString(),
    dueAt: deadlineOf(d, step),
    reviewOverdue: step === "review" && Number.isFinite(reviewDue) && reviewDue <= now,
    proofsToCheck: step === "payment_review" ? proofsOf(d).filter((p) => p.status === "pending").length : 0,
    cancelReason: String(d.status) === "cancelled" ? (cancellationOf(d)?.reason ?? null) : null,
  };
}

/** Clé de tri de la file : rang de l'étape, puis ancienneté (étude, reçu) ou échéance la plus proche. */
export function bookingSortKey(b: SummaryBooking): [number, string] {
  const rank = b.step ? STEP_RANK[b.step] : 9;
  const at = b.step === "offer" || b.step === "payment" ? (b.dueAt ?? b.receivedAt) : b.receivedAt;
  return [rank, at];
}

/** Lien de la pièce privée pour l'équipe : GET → lien signé de 10 minutes, journalisé (file_viewed). */
export const privateFileUrl = (fileId: string, dossierId: string) => `/v1/files/${encodeURIComponent(fileId)}/url?dossierId=${encodeURIComponent(dossierId)}`;

/**
 * Bloc `booking` de la fiche dossier (GET /v1/mobile/dossiers/:id). Vue équipe : la demande telle
 * que le client l'a envoyée, l'offre envoyée, les échéances, les reçus (lien de lecture audité),
 * l'annulation et son motif, les messages renvoyables et les délais par défaut de l'agence.
 */
export function bookingDetail(id: string, d: Record<string, unknown>, createdAt: Date, agency: Agency, now: number) {
  if (!isFlowDossier(d)) return null;
  const summary = summaryBooking(d, createdAt, now)!;
  const step = summary.step;
  const req = requestOf(d);
  const offer = offerOf(d);
  const cancellation = cancellationOf(d);
  const party = d.party && typeof d.party === "object" ? (d.party as Record<string, unknown>) : { total: Number(d.totalPax) || 0 };
  const supplements = parseJSON<SupplementLine[]>(d.supplements, []);
  return {
    ...summary,
    status: String(d.status ?? "pending"),
    kind: d.kind === "omra" ? "omra" : "trip",
    reviewDueAt: iso(d.reviewDueAt),
    request: {
      hotelId: req?.hotelId ?? null,
      hotelName: req?.hotelName ?? "",
      formula: req?.formula ?? String(d.category ?? ""),
      rooms: Array.isArray(req?.rooms) ? req!.rooms : [],
      total: Number(req?.total) || 0,
      onRequest: req?.onRequest === true || d.onRequest === true,
      party,
      places: Array.isArray(d.omraPlaces) ? d.omraPlaces : null,
      wholeRoom: d.wholeRoom === true,
      supplements: (Array.isArray(supplements) ? supplements : []).map((s) => ({ label: s.label, persons: s.qty, pricePerPerson: s.pricePerPax, total: s.price })),
      departureSupplement: Number(d.departureSupplement) || 0,
      notes: typeof d.notes === "string" && d.notes.trim() ? d.notes.trim() : null,
    },
    offer: offer
      ? {
          version: offer.version,
          alternative: offer.alternative,
          sentAt: iso(offer.sentAt),
          acceptBy: iso(offer.acceptBy),
          payHours: offer.payHours,
          supplierOptionUntil: iso(offer.supplierOptionUntil),
          note: offer.note || null,
          hotelName: offer.hotelName,
          rooms: offer.rooms,
          total: offer.total,
          changes: offer.changes ?? [],
          acceptedVersion: typeof d.acceptedVersion === "number" ? d.acceptedVersion : null,
          acceptedAt: iso(d.acceptedAt),
        }
      : null,
    paymentDueAt: step === "payment" ? iso(d.paymentDueAt) : null,
    deposit: depositAmount(d, createdAt, agency),
    paymentProofs: proofsOf(d).map((p) => ({
      id: p.id,
      at: iso(p.at),
      amount: p.amount ?? null,
      method: p.method ?? null,
      status: p.status,
      reason: p.status === "rejected" ? (p.reason ?? null) : null,
      fileId: p.fileId,
      fileUrl: privateFileUrl(p.fileId, id),
    })),
    cancellation: String(d.status) === "cancelled" && cancellation ? { reason: cancellation.reason ?? null, at: iso(cancellation.at ?? d.cancelledAt), note: cancellation.note ?? null } : null,
    resend: resendTriggers(d),
    defaults: { acceptHours: agency.offerAcceptHours, payHours: agency.paymentDelayHours, reviewAlertHours: agency.reviewAlertHours },
  };
}

// Dossier du parcours de réservation vu par le client (GET /v1/dossiers/:id)
// et variables des messages (e-mail, WhatsApp). Fonctions pures : jamais de
// champ privé (coûts, notes internes, conseiller, relances, ouverture).

import { paymentInstructionsOf, type Agency } from "../agency/agency";
import { financeOf } from "../finance/schedule";
import { attachmentsOf } from "../mobile/documents.core";
import { participantsOf } from "../mobile/dossiers.core";
import { DOCUMENT_LABELS, type DocumentType } from "../pdf/pdf.service";
import { parseJSON, type SupplementLine } from "../reservations/pricing";
import { depositAmount, proofsOf, stepOf, type CancelReason } from "./lifecycle";
import { frDateTime, isoWithOffset } from "./opening-hours";
import { parseRequiredDocuments, travelerDocuments, type RequiredDocument } from "./required-documents";

export interface Offer {
  version: number;
  alternative: boolean;
  sentAt: string;
  sentBy: string;
  acceptBy: string;
  windowMinutes: number;
  payHours: number;
  supplierOptionUntil: string | null;
  note: string;
  hotelId: string | null;
  hotelName: string;
  rooms: unknown[];
  total: number;
  /** Écarts par rapport à la demande (hôtel, chambres, prix), en clair. */
  changes: string[];
}

export interface RequestSnapshot {
  hotelId: string | null;
  hotelName: string;
  formula: string;
  optionKey: string | null;
  rooms: unknown[];
  total: number;
  onRequest: boolean;
}

export const offerOf = (d: Record<string, unknown>): Offer | null => (d.offer && typeof d.offer === "object" ? (d.offer as Offer) : null);
export const requestOf = (d: Record<string, unknown>): RequestSnapshot | null => (d.request && typeof d.request === "object" ? (d.request as RequestSnapshot) : null);
export const requiredDocumentsOf = (d: Record<string, unknown>): RequiredDocument[] => parseRequiredDocuments(d.requiredDocuments) ?? [];

/** Messages renvoyables par l'équipe (« Renvoyer le message »), selon l'état du dossier. */
export const RESENDABLE: Record<string, (d: Record<string, unknown>) => boolean> = {
  prereservation_received: () => true,
  offer_sent: (d) => !!offerOf(d),
  offer_accepted: (d) => !!d.acceptedAt,
  payment_proof_received: (d) => proofsOf(d).length > 0,
  payment_proof_rejected: (d) => proofsOf(d).some((p) => p.status === "rejected"),
  prereservation_expired: (d) => ["offer_expired", "payment_expired"].includes(String((d.cancellation as { reason?: string })?.reason)),
  prereservation_declined: (d) => (d.cancellation as { reason?: string })?.reason === "declined",
  reservation_confirmed: (d) => !!d.confirmedAt,
  documents_request: (d) => !!d.confirmedAt,
};

/**
 * Messages que l'équipe peut renvoyer maintenant, le plus utile d'abord : même choix que le
 * dashboard (src/services/bookingLogic.js › resendTriggers), filtré par RESENDABLE.
 */
export function resendTriggers(d: Record<string, unknown>): string[] {
  const status = String(d.status ?? "pending");
  const reason = String((d.cancellation as { reason?: string } | undefined)?.reason ?? "");
  const byStep: Record<string, string[]> = {
    review: ["prereservation_received"],
    offer: ["offer_sent"],
    payment: ["payment_proof_rejected", "offer_accepted"],
    payment_review: ["payment_proof_received"],
  };
  const list =
    status === "pending"
      ? (byStep[String(d.bookingStep ?? "")] ?? [])
      : status === "cancelled"
        ? reason === "declined"
          ? ["prereservation_declined"]
          : reason === "offer_expired" || reason === "payment_expired"
            ? ["prereservation_expired"]
            : []
        : ["confirmed", "paid"].includes(status)
          ? ["reservation_confirmed", "documents_request"]
          : [];
  return list.filter((k) => RESENDABLE[k]?.(d));
}

const nf = new Intl.NumberFormat("fr-FR");
const amount = (n: number) => nf.format(Math.round(n)).replace(/ | /g, " ");
const frDay = (iso?: string | null) => (iso ? iso.slice(0, 10).split("-").reverse().join("/") : "");
const mask = (v: unknown) => {
  const s = String(v ?? "").trim();
  return s ? `${"•".repeat(Math.max(0, s.length - 3))}${s.slice(-3)}` : null;
};

/** « Hôtel A : 1 × Double, 1 × 2–5 ans » (étapes d'un circuit séparées par →). */
export function roomsText(d: Record<string, unknown>): string {
  // Dossier du parcours : les chambres telles que choisies (« 1 × Double »), et non les lignes
  // de prix dans l'unité de la colonne (« 2 × DBL / pers. » = deux personnes en double).
  const asked = d.request as { hotelName?: string; rooms?: { type?: string; qty?: unknown; label?: string }[] } | undefined;
  const offered = d.offer as { hotelName?: string; rooms?: { type?: string; qty?: unknown; label?: string }[] } | undefined;
  const chosen = offered?.rooms?.length ? offered : asked;
  if (chosen?.rooms?.length && chosen.rooms.every((r) => r.label)) {
    const text = chosen.rooms.map((r) => `${Number(r.qty) || 0} × ${r.label}`).join(", ");
    const name = chosen.hotelName || parseJSON<{ name?: string }[]>(d.hotels, [])[0]?.name || "";
    return name ? `${name} : ${text}` : text;
  }
  const hotels = parseJSON<{ name?: string; rooms?: { type?: string; qty?: unknown }[] }[]>(d.hotels, []);
  const list = Array.isArray(hotels) ? hotels : [];
  if (!list.length) return "";
  const rooms = (h: (typeof list)[number]) => (h.rooms || []).map((r) => `${Number(r.qty) || 0} × ${r.type}`).join(", ");
  if (list.length > 1 && list.every((h) => rooms(h) === rooms(list[0]))) return `${list.map((h) => h.name).join(" → ")} : ${rooms(list[0])}`;
  return list.map((h) => `${h.name} : ${rooms(h)}`).join(" ; ");
}

/** Pièces manquantes par voyageur, une ligne chacun. */
export function missingDocuments(d: Record<string, unknown>): { lines: string[]; count: number } {
  const required = requiredDocumentsOf(d);
  const attachments = attachmentsOf(d);
  let count = 0;
  const lines = participantsOf(d).flatMap((p, i) => {
    const missing = travelerDocuments(required, String(p.id ?? i), attachments).filter((x) => !x.received);
    count += missing.length;
    return missing.length ? [`${p.fullName || `Voyageur ${i + 1}`} : ${missing.map((m) => m.label).join(", ")}`] : [];
  });
  return { lines, count };
}

const EXPIRED: Record<string, string> = {
  offer_expired: "Le délai d'acceptation de l'offre",
  payment_expired: "Le délai de paiement de l'acompte",
};

export interface ParamsContext {
  agency: Agency;
  createdAt: Date;
  dossierUrl: string;
  dashboardUrl: string;
}

/** Variables {{…}} des modèles du parcours (en plus de buildReservationParams). */
export function bookingParams(d: Record<string, unknown>, ctx: ParamsContext): Record<string, string> {
  const offer = offerOf(d);
  const finance = financeOf(d, ctx.createdAt, ctx.agency, new Date().toISOString().slice(0, 10));
  const balance = finance.installments.find((i) => i.id === "balance");
  const cancellation = (d.cancellation ?? {}) as { reason?: CancelReason; at?: string; note?: string };
  const lastRejected = [...proofsOf(d)].reverse().find((p) => p.status === "rejected");
  const step = stepOf(d);
  const deadline = step === "offer" ? offer?.acceptBy : step === "payment" ? (d.paymentDueAt as string) : null;
  const docs = missingDocuments(d);
  return {
    dossier_url: ctx.dossierUrl,
    dashboard_url: ctx.dashboardUrl,
    client_phone: String(d.contactPhone ?? ""),
    booking_rooms: roomsText(d),
    booking_notes: d.notes ? `Note du client : ${String(d.notes)}` : "Aucune note du client.",
    review_due_at: frDateTime(d.reviewDueAt as string),
    offer_accept_by: frDateTime(offer?.acceptBy),
    offer_note: offer?.note ? `Le mot de votre conseiller : ${offer.note}` : "Votre conseiller reste à votre écoute pour toute question.",
    offer_change: offer?.alternative && offer.changes.length ? `Notre proposition diffère de votre demande :\n${offer.changes.join("\n")}` : "Notre offre reprend exactement votre demande.",
    deposit_amount: amount(depositAmount(d, ctx.createdAt, ctx.agency)),
    payment_due_at: frDateTime(d.paymentDueAt as string),
    payment_instructions: `${paymentInstructionsOf(ctx.agency)}\nRéférence à indiquer : ${String(d.ref ?? "")}`,
    deadline_at: frDateTime(deadline),
    expired_deadline: EXPIRED[cancellation.reason ?? ""] ?? "Le délai",
    expired_at: frDateTime(cancellation.reason === "offer_expired" ? offer?.acceptBy : (d.paymentDueAt as string)),
    decline_reason: cancellation.reason === "declined" && cancellation.note ? `Motif : ${cancellation.note}` : "Aucune disponibilité aux dates demandées.",
    proof_reject_reason: lastRejected?.reason || "Le reçu est illisible ou ne correspond pas au montant attendu.",
    documents_list: docs.lines.join("\n") || "Toutes les pièces sont déposées, merci !",
    balance_due_date: frDay(balance?.dueDate),
  };
}

/* ── Vue client ──────────────────────────────────────────────────────── */

/** PDF qu'un client télécharge depuis son dossier, et à partir de quand. */
/**
 * Documents du dossier selon l'étape, comme en agence : à l'étude, le programme et les
 * conditions ; dès l'offre, la fiche de réservation et l'échéancier ; dès l'acceptation, la
 * facture (proforma, utile pour un virement) ; confirmé, le contrat ; soldé, les bons d'hôtel.
 */
export function clientDocumentTypes(d: Record<string, unknown>): DocumentType[] {
  const status = String(d.status ?? "pending");
  const step = String(d.bookingStep ?? "");
  const confirmed = ["confirmed", "paid", "completed"].includes(status);
  const offered = confirmed || (status === "pending" && step !== "review");
  const accepted = confirmed || (status === "pending" && (step === "payment" || step === "payment_review"));
  if (status === "cancelled") return ["programme", "cgv", ...(d.offer ? (["reservation"] as const) : [])];
  return [
    "programme",
    "cgv",
    ...(offered ? (["reservation", "echeancier"] as const) : []),
    ...(accepted ? (["facture"] as const) : []),
    ...(confirmed ? (["contrat"] as const) : []),
    ...(["paid", "completed"].includes(status) ? (["voucher"] as const) : []),
  ];
}

export interface Send {
  at: string;
  channel: "email" | "whatsapp";
  kind: string;
  status: string;
}

export interface ViewContext {
  agency: Agency;
  createdAt: Date;
  sends: Send[];
  documentUrl: (type: DocumentType) => string;
}

export function dossierView(id: string, d: Record<string, unknown>, ctx: ViewContext) {
  const step = stepOf(d);
  const status = String(d.status ?? "pending");
  const offer = offerOf(d);
  const finance = financeOf(d, ctx.createdAt, ctx.agency, new Date().toISOString().slice(0, 10));
  const required = requiredDocumentsOf(d);
  const attachments = attachmentsOf(d);
  const cancellation = d.cancellation && typeof d.cancellation === "object" ? (d.cancellation as { reason?: string; at?: string; note?: string }) : null;
  const iso = (v: unknown) => (typeof v === "string" && v ? isoWithOffset(new Date(v)) : null);
  return {
    id,
    ref: d.ref ?? null,
    status,
    step,
    kind: d.kind === "omra" ? "omra" : "trip",
    packageId: d.packageId ?? null,
    packageTitle: d.packageTitle ?? "",
    departure: { date: d.travelStart ?? null, to: d.travelEnd ?? null },
    pax: d.party ?? { total: Number(d.totalPax) || 0 },
    stay: { formula: d.category ?? "", rooms: roomsText(d), hotels: parseJSON(d.hotels, []), places: d.omraPlaces ?? null, wholeRoom: d.wholeRoom === true },
    request: requestOf(d),
    onRequest: d.onRequest === true,
    offer: offer
      ? { version: offer.version, alternative: offer.alternative, sentAt: iso(offer.sentAt), acceptBy: iso(offer.acceptBy), note: offer.note || null, hotelName: offer.hotelName, rooms: offer.rooms, total: offer.total, changes: offer.changes, acceptedVersion: d.acceptedVersion ?? null, acceptedAt: iso(d.acceptedAt) }
      : null,
    deadlines: { acceptBy: step === "offer" ? iso(offer?.acceptBy) : null, paymentDueAt: step === "payment" ? iso(d.paymentDueAt) : null },
    amounts: {
      total: finance.total,
      // Chambre familiale sur devis : pas encore de prix tant que l'équipe n'a pas envoyé son offre.
      onQuote: d.familyRoom === true && !offer,
      deposit: depositAmount(d, ctx.createdAt, ctx.agency),
      paid: finance.paid,
      remaining: finance.remaining,
      // Avant l'acceptation, pas de date : l'échéance réelle est fixée quand le client accepte.
      schedule: finance.installments.map((i) => ({ label: i.label, dueDate: i.awaitingAcceptance ? null : i.dueDate, amount: i.amount, paid: i.paid, remaining: i.remaining, status: i.status })),
    },
    supplements: (parseJSON<SupplementLine[]>(d.supplements, []) || []).map((s) => ({ label: s.label, persons: s.qty, pricePerPerson: s.pricePerPax, total: s.price })),
    paymentInstructions: step === "payment" || step === "payment_review" ? paymentInstructionsOf(ctx.agency) : null,
    paymentProofs: proofsOf(d).map((p) => ({ id: p.id, at: iso(p.at), amount: p.amount, method: p.method, status: p.status, reason: p.status === "rejected" ? (p.reason ?? null) : null })),
    requiredDocuments: required.map((r) => r.kind),
    travelers: participantsOf(d).map((p, i) => {
      const t = p as Record<string, unknown>;
      const tid = String(p.id ?? i);
      return {
        id: tid,
        type: t.type ?? "adult",
        age: typeof t.age === "number" ? t.age : null,
        civility: t.civility ?? null,
        fullName: p.fullName ?? null,
        birthDate: p.birthDate ?? null,
        nationality: t.nationality ?? null,
        passportNumber: mask(p.passportNumber),
        passportExpiry: p.passportExpiry ?? null,
        cinNumber: mask(t.cinNumber),
        documents: travelerDocuments(required, tid, attachments).map((x) => ({ kind: x.kind, ...(x.slot ? { slot: x.slot } : {}), label: x.label, received: x.received, at: iso(x.at) })),
      };
    }),
    documents: clientDocumentTypes(d).map((type) => ({ type, label: DOCUMENT_LABELS[type], url: ctx.documentUrl(type) })),
    sends: ctx.sends,
    cancellation: status === "cancelled" ? { reason: cancellation?.reason ?? null, at: iso(cancellation?.at ?? d.cancelledAt), note: cancellation?.reason === "declined" ? (cancellation.note ?? null) : null } : null,
    contact: { name: d.userName ?? "", email: d.userEmail ?? "", phone: d.contactPhone ?? "" },
  };
}

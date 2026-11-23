// Étapes d'un dossier du parcours de réservation (docs/parcours-reservation.md §6)
// et décisions de la tâche de fond (§10) : fonctions pures, testées sans base.

import type { Agency } from "../agency/agency";
import { allocate, scheduleOf, totalPaid } from "../finance/schedule";
import { addDays } from "../reservations/travel-dates";
import { agencyDay, openingMinutesBetween, type Schedule } from "./opening-hours";

export const BOOKING_FLOW = "prereservation";
export const STEPS = ["review", "offer", "payment", "payment_review"] as const;
export type BookingStep = (typeof STEPS)[number];
export type CancelReason = "offer_expired" | "payment_expired" | "declined" | "client_cancelled";

/** Rappels avant échéance : à mi-délai, puis 30 minutes d'ouverture avant. */
export const LAST_REMINDER_MINUTES = 30;
/** Relance des pièces manquantes : une fois par semaine, jusqu'à J-x (solde). */
export const DOCUMENTS_REMINDER_DAYS = 7;
/**
 * Demande « à étudier » non traitée : rien n'est libéré automatiquement (choix du gérant, audit E2) ;
 * l'équipe est relancée à l'échéance puis toutes les REVIEW_REMINDER_HOURS heures tant que la
 * demande bloque ses places.
 */
export const REVIEW_REMINDER_HOURS = 24;

export const isFlowDossier = (d: Record<string, unknown>) => d.bookingFlow === BOOKING_FLOW;
export const stepOf = (d: Record<string, unknown>): BookingStep | null => (STEPS.includes(d.bookingStep as BookingStep) ? (d.bookingStep as BookingStep) : null);

export interface PaymentProof {
  id: string;
  fileId: string;
  at: string;
  amount: number | null;
  method: string | null;
  status: "pending" | "rejected" | "accepted";
  reason?: string | null;
  rejectedAt?: string | null;
  rejectedBy?: string | null;
}
export const proofsOf = (d: Record<string, unknown>): PaymentProof[] => (Array.isArray(d.paymentProofs) ? (d.paymentProofs as PaymentProof[]) : []);

/** Acompte dû : première échéance de l'échéancier (règlement total quand le départ est proche). */
export function depositAmount(d: Record<string, unknown>, createdAt: Date, agency: Agency): number {
  const [first] = allocate(scheduleOf(d, createdAt, agency).installments, 0, "1970-01-01");
  return first?.amount ?? 0;
}

/** Acompte atteint : paiements enregistrés ≥ acompte dû (dossier à prix positif). */
export function depositReached(d: Record<string, unknown>, createdAt: Date, agency: Agency): boolean {
  const due = depositAmount(d, createdAt, agency);
  return due > 0 && totalPaid(d) >= due - 0.005;
}

/** Rappel dû pour une échéance : « last » à 30 min d'ouverture, « half » à mi-délai (si distinct). */
export function reminderDue(windowMinutes: number, remainingMinutes: number, sent: { half: boolean; last: boolean }): "half" | "last" | null {
  if (remainingMinutes <= 0) return null;
  if (remainingMinutes <= LAST_REMINDER_MINUTES) return sent.last ? null : "last";
  const half = windowMinutes / 2;
  if (half > LAST_REMINDER_MINUTES && remainingMinutes <= half && !sent.half) return "half";
  return null;
}

/** Clé d'un rappel, propre à l'échéance (une nouvelle échéance repart de zéro). */
export const reminderKey = (step: "offer" | "payment", deadline: string, which: "half" | "last") => `${step}:${deadline}:${which}`;
const sentReminders = (d: Record<string, unknown>) => (d.deadlineReminders && typeof d.deadlineReminders === "object" ? (d.deadlineReminders as Record<string, string>) : {});

export type JobAction =
  | { kind: "review_overdue" }
  | { kind: "offer_expired" }
  | { kind: "offer_reminder"; key: string }
  | { kind: "confirm" }
  | { kind: "confirmed_by_team" }
  | { kind: "payment_expired" }
  | { kind: "payment_reminder"; key: string }
  | { kind: "documents_reminder"; since: string | null }
  | null;

export interface JobContext {
  now: Date;
  agency: Agency;
  schedule: Schedule;
  /** Pièces manquantes du dossier (voyageurs × pièces exigées non déposées). */
  missingDocuments: number;
}

/** Ce que la tâche de fond doit faire maintenant pour ce dossier (au plus une action par passage). */
export function nextAction(d: Record<string, unknown>, createdAt: Date, ctx: JobContext): JobAction {
  if (!isFlowDossier(d)) return null;
  const status = String(d.status ?? "pending");
  const step = stepOf(d);
  const now = ctx.now.getTime();
  const at = (v: unknown) => (typeof v === "string" ? Date.parse(v) : NaN);

  if (status === "pending" && step === "review") {
    if (!(at(d.reviewDueAt) <= now)) return null;
    const last = at(d.reviewAlertedAt);
    return Number.isFinite(last) && now - last < REVIEW_REMINDER_HOURS * 3_600_000 ? null : { kind: "review_overdue" };
  }
  if (status === "pending" && step === "offer") {
    const offer = (d.offer ?? {}) as { acceptBy?: string; windowMinutes?: number };
    if (at(offer.acceptBy) <= now) return { kind: "offer_expired" };
    return reminder("offer", offer.acceptBy, Number(offer.windowMinutes) || 0, d, ctx);
  }
  if (status === "pending" && (step === "payment" || step === "payment_review")) {
    if (depositReached(d, createdAt, ctx.agency)) return { kind: "confirm" };
    if (step === "payment_review") return null;
    if (at(d.paymentDueAt) <= now) return { kind: "payment_expired" };
    return reminder("payment", d.paymentDueAt as string, Number(d.paymentWindowMinutes) || 0, d, ctx);
  }
  // Statut passé à « confirmé » à la main (dashboard) avant la fin du parcours : on clôt l'étape et on demande les pièces.
  if ((status === "confirmed" || status === "paid") && step) return { kind: "confirmed_by_team" };
  if ((status === "confirmed" || status === "paid") && d.confirmedAt && ctx.missingDocuments > 0) {
    const last = typeof d.documentsRemindedAt === "string" ? d.documentsRemindedAt : String(d.confirmedAt);
    if (now - at(last) < DOCUMENTS_REMINDER_DAYS * 86_400_000) return null;
    const start = typeof d.travelStart === "string" ? d.travelStart : null;
    const balanceDays = Number(d.balanceDaysBeforeDeparture) || ctx.agency.balanceDaysBeforeDeparture;
    const today = agencyDay(ctx.now);
    if (start && today >= addDays(start, -balanceDays)) return null;
    return { kind: "documents_reminder", since: typeof d.documentsRemindedAt === "string" ? d.documentsRemindedAt : null };
  }
  return null;
}

function reminder(step: "offer" | "payment", deadline: string | undefined, windowMinutes: number, d: Record<string, unknown>, ctx: JobContext): JobAction {
  if (!deadline) return null;
  const sent = sentReminders(d);
  const remaining = openingMinutesBetween(ctx.now, new Date(deadline), ctx.schedule);
  const which = reminderDue(windowMinutes, remaining, { half: !!sent[reminderKey(step, deadline, "half")], last: !!sent[reminderKey(step, deadline, "last")] });
  if (!which) return null;
  const key = reminderKey(step, deadline, which);
  return step === "offer" ? { kind: "offer_reminder", key } : { kind: "payment_reminder", key };
}

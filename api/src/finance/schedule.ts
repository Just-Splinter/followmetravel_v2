import type { Agency } from "../agency/agency";
import { agencyDay } from "../booking/opening-hours";
import { addDays, daysBetween, travelPeriod } from "../reservations/travel-dates";

/**
 * Échéancier d'un dossier : acompte à la confirmation, solde N jours avant
 * le départ (fiche agence). Un échéancier saisi à la main sur la réservation
 * (`schedule`) remplace le calcul par défaut.
 *
 * Les paiements reçus (`payments`) sont affectés aux échéances dans l'ordre
 * des dates : on sait ainsi ce qui reste dû, et quand.
 */

export interface Installment {
  id: string;
  label: string;
  dueDate: string; // AAAA-MM-JJ
  amount: number;
  /**
   * Parcours de pré-réservation, offre pas encore acceptée : rien n'est dû tant que le client
   * n'a pas accepté (l'échéance réelle est fixée à l'acceptation). Jamais « en retard ».
   */
  awaitingAcceptance?: boolean;
}

export type InstallmentStatus = "paid" | "partial" | "overdue" | "due" | "upcoming";

export interface InstallmentState extends Installment {
  paid: number;
  remaining: number;
  status: InstallmentStatus;
  daysToDue: number; // < 0 : en retard
}

const round = (n: number) => Math.round(n);

function parseList<T>(raw: unknown): T[] {
  try {
    const v = typeof raw === "string" ? JSON.parse(raw) : raw;
    return Array.isArray(v) ? (v as T[]) : [];
  } catch {
    return [];
  }
}

/** Dates de voyage figées de la réservation (ou recalculées depuis JJ/MM et la date de création). */
export function reservationTravel(r: Record<string, unknown>, createdAt: Date) {
  if (typeof r.travelStart === "string" && r.travelStart) {
    return { travelStart: r.travelStart, travelEnd: String(r.travelEnd || r.travelStart) };
  }
  return travelPeriod(r.dateFrom, r.dateTo, createdAt);
}

/**
 * Particularités d'un dossier du parcours de réservation : acompte dû à
 * l'échéance de paiement (`paymentDueAt`), solde J-x recopié du voyage.
 */
export interface ScheduleOverrides {
  depositDue?: string | null;
  /** Acompte propre au voyage (% du total), sinon celui de l'agence. */
  depositPercent?: number | null;
  balanceDaysBeforeDeparture?: number | null;
  /** Pré-réservation à l'étude ou en offre : la première échéance attend l'acceptation. */
  awaitingAcceptance?: boolean;
}

export function defaultSchedule(total: number, createdIso: string, travelStart: string | null, agency: Agency, o: ScheduleOverrides = {}): Installment[] {
  if (!(total > 0)) return [];
  const depositDue = o.depositDue || addDays(createdIso, agency.depositDueDays);
  const balanceDays = o.balanceDaysBeforeDeparture ?? agency.balanceDaysBeforeDeparture;
  const balanceDue = travelStart ? addDays(travelStart, -balanceDays) : null;
  const pct = o.depositPercent ?? agency.depositPercent;
  const deposit = round((total * pct) / 100);
  // Départ trop proche (ou acompte à 100 %) : un seul règlement.
  if (!balanceDue || balanceDue <= depositDue || deposit >= total || deposit <= 0) {
    const due = travelStart && travelStart < depositDue ? travelStart : depositDue;
    return [{ id: "total", label: o.awaitingAcceptance ? "Règlement total (après acceptation de l'offre)" : "Règlement total", dueDate: due, amount: round(total), ...(o.awaitingAcceptance ? { awaitingAcceptance: true } : {}) }];
  }
  return [
    { id: "deposit", label: `Acompte ${pct} %${o.awaitingAcceptance ? " (après acceptation de l'offre)" : ""}`, dueDate: depositDue, amount: deposit, ...(o.awaitingAcceptance ? { awaitingAcceptance: true } : {}) },
    { id: "balance", label: "Solde", dueDate: balanceDue, amount: round(total) - deposit },
  ];
}

export function paymentsOf(r: Record<string, unknown>): { id?: string; amount: number; date?: string }[] {
  return parseList<Record<string, unknown>>(r.payments).map((p) => ({
    id: p.id as string | undefined,
    amount: Number(p.amount) || 0,
    date: p.date as string | undefined,
  }));
}

export function totalPaid(r: Record<string, unknown>): number {
  return paymentsOf(r).reduce((s, p) => s + p.amount, 0);
}

/** Échéancier en vigueur : saisi sur le dossier, sinon calculé. */
export function scheduleOf(r: Record<string, unknown>, createdAt: Date, agency: Agency): { installments: Installment[]; custom: boolean } {
  const custom = parseList<Installment>(r.schedule).filter((i) => i && i.dueDate && Number(i.amount) > 0);
  if (custom.length) {
    return {
      custom: true,
      installments: custom.map((i, n) => ({ id: String(i.id || `i${n + 1}`), label: String(i.label || `Échéance ${n + 1}`), dueDate: String(i.dueDate).slice(0, 10), amount: Number(i.amount) })),
    };
  }
  const travel = reservationTravel(r, createdAt);
  return {
    custom: false,
    installments: defaultSchedule(Number(r.totalEstimate) || 0, createdAt.toISOString().slice(0, 10), travel?.travelStart ?? null, agency, scheduleOverrides(r)),
  };
}

/**
 * Acompte propre à un voyage ou à un dossier : pourcentage entier de 1 à 100, sinon null (celui de
 * l'agence s'applique). Écrit sur le package (éditeur › Réservation en ligne), recopié sur le dossier.
 */
export function depositPercentOf(x: object | null | undefined): number | null {
  const raw = (x as { depositPercent?: unknown } | null | undefined)?.depositPercent;
  if (raw === undefined || raw === null || raw === "") return null;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 1 && n <= 100 ? Math.round(n) : null;
}

/** Acompte et solde propres au dossier (parcours de réservation) ; rien pour les anciens dossiers. */
export function scheduleOverrides(r: Record<string, unknown>): ScheduleOverrides {
  const days = Number(r.balanceDaysBeforeDeparture);
  const due = typeof r.paymentDueAt === "string" && !Number.isNaN(Date.parse(r.paymentDueAt)) ? agencyDay(new Date(r.paymentDueAt)) : null;
  const step = String(r.bookingStep ?? "");
  return {
    depositDue: due,
    depositPercent: depositPercentOf(r),
    awaitingAcceptance: r.bookingFlow === "prereservation" && String(r.status ?? "pending") === "pending" && !due && (step === "review" || step === "offer"),
    balanceDaysBeforeDeparture: r.balanceDaysBeforeDeparture !== undefined && r.balanceDaysBeforeDeparture !== null && Number.isFinite(days) && days >= 0 ? days : null,
  };
}

/** Affecte les paiements aux échéances, par date d'échéance croissante. */
export function allocate(installments: Installment[], paid: number, today: string): InstallmentState[] {
  let pool = paid;
  return [...installments]
    .sort((a, b) => a.dueDate.localeCompare(b.dueDate))
    .map((i) => {
      const take = Math.max(0, Math.min(pool, i.amount));
      pool -= take;
      const remaining = round(i.amount - take);
      const daysToDue = daysBetween(today, i.dueDate);
      const status: InstallmentStatus =
        remaining <= 0 ? "paid" : i.awaitingAcceptance ? "upcoming" : daysToDue < 0 ? "overdue" : daysToDue === 0 ? "due" : take > 0 ? "partial" : "upcoming";
      return { ...i, paid: round(take), remaining: Math.max(0, remaining), status, daysToDue };
    });
}

/** Vue complète du financement d'un dossier. */
export function financeOf(r: Record<string, unknown>, createdAt: Date, agency: Agency, today: string) {
  const { installments, custom } = scheduleOf(r, createdAt, agency);
  const paid = totalPaid(r);
  const total = Number(r.totalEstimate) || 0;
  const states = allocate(installments, paid, today);
  const scheduled = installments.reduce((s, i) => s + i.amount, 0);
  const overdue = states.filter((s) => s.status === "overdue").reduce((s, i) => s + i.remaining, 0);
  const next = states.find((s) => s.remaining > 0) ?? null;
  return {
    total,
    paid,
    remaining: Math.max(0, total - paid),
    overdue,
    custom,
    // Échéancier saisi dont la somme ne correspond plus au prix (prix modifié depuis).
    mismatch: custom && Math.abs(scheduled - total) >= 1,
    next,
    installments: states,
    travel: reservationTravel(r, createdAt),
  };
}

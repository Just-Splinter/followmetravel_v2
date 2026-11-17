/**
 * Étape d'un dossier dans le pipeline de l'app (contrat §« Dossiers et
 * pipeline ») — fonction pure, testée table par table dans
 * api/test/mobile-stage.test.ts (U-PIPE-01).
 *
 *   prospect   client / lead sans réservation
 *   quote      prospect à qui un devis a été envoyé
 *   reserved   réservation « pending »
 *   confirmed  « confirmed » avec un reste à payer
 *   paid       soldé (ou statut « paid ») avant le départ
 *   travelling aujourd'hui ∈ [travelStart, travelEnd]
 *   completed  après travelEnd, ou statut « completed »
 *   cancelled  annulé (manuel)
 *   lost       prospect marqué perdu (manuel)
 *
 * Seuls « cancelled » et « lost » sont posés à la main ; le reste suit les
 * événements (paiement, validation, dates du voyage).
 */

export const STAGES = ["prospect", "quote", "reserved", "confirmed", "paid", "travelling", "completed", "cancelled", "lost"] as const;
export type Stage = (typeof STAGES)[number];
export const isStage = (v: unknown): v is Stage => STAGES.includes(v as Stage);

export interface StageInput {
  kind: "reservation" | "prospect";
  /** Statut de la réservation (pending | confirmed | paid | completed | cancelled). */
  status?: string | null;
  total?: number;
  paid?: number;
  travelStart?: string | null;
  travelEnd?: string | null;
  /** Prospect : un devis a été envoyé. */
  quoteSent?: boolean;
  /** Prospect marqué perdu. */
  lost?: boolean;
  /** Date du jour (AAAA-MM-JJ). */
  today: string;
}

const day = (v: string | null | undefined) => (typeof v === "string" && /^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0, 10) : null);

export function stageOf(i: StageInput): Stage {
  if (i.kind === "prospect") {
    if (i.lost) return "lost";
    return i.quoteSent ? "quote" : "prospect";
  }
  const status = String(i.status ?? "pending");
  if (status === "cancelled") return "cancelled";
  if (status === "completed") return "completed";
  const start = day(i.travelStart);
  const end = day(i.travelEnd) ?? start;
  if (end && i.today > end) return "completed";
  if (start && end && i.today >= start && i.today <= end) return "travelling";
  if (status === "pending") return "reserved";
  const total = Number(i.total) || 0;
  const paid = Number(i.paid) || 0;
  if (status === "paid" || (total > 0 && paid >= total)) return "paid";
  return "confirmed";
}

export interface TimelineInput {
  kind: "reservation" | "prospect";
  createdAt: string;
  status?: string | null;
  /** Changements de statut (journal), dans n'importe quel ordre. */
  statusChanges?: { at: string; to: string }[];
  payments?: { date?: string | null; amount: number }[];
  total?: number;
  travelStart?: string | null;
  travelEnd?: string | null;
  quoteSentAt?: string | null;
  lostAt?: string | null;
  cancelledAt?: string | null;
  today: string;
}

/**
 * Frise des étapes franchies, dans l'ordre : création, confirmation et
 * annulation (journal), soldé (le paiement qui atteint le total), départ et
 * retour (dates du voyage).
 */
export function timelineOf(i: TimelineInput): { stage: Stage; at: string }[] {
  if (i.kind === "prospect") {
    const out: { stage: Stage; at: string }[] = [{ stage: "prospect", at: i.createdAt }];
    if (i.quoteSentAt) out.push({ stage: "quote", at: i.quoteSentAt });
    if (i.lostAt) out.push({ stage: "lost", at: i.lostAt });
    return out;
  }
  const out: { stage: Stage; at: string }[] = [{ stage: "reserved", at: i.createdAt }];
  const changes = [...(i.statusChanges ?? [])].sort((a, b) => a.at.localeCompare(b.at));
  const confirmed = changes.find((c) => ["confirmed", "paid", "completed"].includes(c.to));
  if (confirmed) out.push({ stage: "confirmed", at: confirmed.at });
  const total = Number(i.total) || 0;
  if (total > 0) {
    let sum = 0;
    for (const p of [...(i.payments ?? [])].sort((a, b) => String(a.date ?? "").localeCompare(String(b.date ?? "")))) {
      sum += Number(p.amount) || 0;
      if (sum >= total) {
        out.push({ stage: "paid", at: String(p.date ?? "").slice(0, 10) || i.createdAt });
        break;
      }
    }
  }
  const cancelled = i.cancelledAt ?? changes.find((c) => c.to === "cancelled")?.at ?? null;
  if (String(i.status) === "cancelled") {
    out.push({ stage: "cancelled", at: cancelled ?? i.createdAt });
    return out;
  }
  const start = day(i.travelStart);
  const end = day(i.travelEnd) ?? start;
  if (start && i.today >= start) out.push({ stage: "travelling", at: start });
  const completedAt = changes.find((c) => c.to === "completed")?.at;
  if (end && i.today > end) out.push({ stage: "completed", at: end });
  else if (String(i.status) === "completed") out.push({ stage: "completed", at: completedAt ?? i.today });
  return out;
}

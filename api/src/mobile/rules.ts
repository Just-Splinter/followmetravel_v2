import { cancellationTiers, type CancellationTier } from "../agency/agency";
import { normalizePhone } from "../chat/chat.core";
import type { Role } from "../collections/policies";
import { addMonthsIso, passportExpiryIssue } from "../reservations/passport";
import { daysBetween } from "../reservations/travel-dates";

/**
 * Règles métier de l'app mobile calculées par le serveur — fonctions pures,
 * testées dans api/test/mobile-rules.test.ts (U-SEARCH-01, U-CXL-01,
 * U-DISC-01, U-PASS-01, U-PASS-02).
 */

/* ── Téléphones (recherche) ───────────────────────────────────────────── */

/**
 * Numéro saisi → E.164 : « 06… », « 6… », « +212 6… », « 00212 6… »,
 * « 0612-34-56-78 » → « +2126… ». null si ce n'est pas un numéro.
 */
export function toE164(raw: unknown): string | null {
  const s = String(raw ?? "").trim();
  if (!/^[+\d][\d\s().-]{5,}$/.test(s)) return null;
  return normalizePhone(s);
}

/** Clé de comparaison : les 9 derniers chiffres (même numéro, avec ou sans indicatif). */
export const phoneKey = (raw: unknown): string | null => {
  const e164 = toE164(raw) ?? normalizePhone(raw);
  return e164 ? e164.replace(/\D/g, "").slice(-9) : null;
};

/* ── Annulation ───────────────────────────────────────────────────────── */

/**
 * Frais d'annulation selon le barème (« À partir de N jours avant : X % ») :
 * le premier palier (du plus tôt au plus tard) dont N ≤ jours restants.
 * Barème par défaut : ≥ 30 j : 10 % ; 15–29 j : 30 % ; 7–14 j : 50 % ;
 * < 7 j : 100 %. Départ passé : 100 %.
 */
export function cancellationFeePercent(policy: unknown, daysBefore: number): number {
  if (daysBefore < 0) return 100;
  const tiers: CancellationTier[] = cancellationTiers(policy);
  const tier = tiers.find((t) => daysBefore >= t.daysBefore);
  return tier ? Math.min(100, Math.max(0, tier.feePercent)) : 100;
}

export type Settlement = "refund" | "credit" | "partial";
export const SETTLEMENTS: Settlement[] = ["refund", "credit", "partial"];
/** Avoir valable 12 mois. */
export const CREDIT_MONTHS = 12;

export interface CancellationQuote {
  daysBefore: number | null;
  feePercent: number;
  fee: number;
  paid: number;
  refundable: number;
  settlement: Settlement;
  refundAmount: number;
  creditAmount: number;
  creditExpiresAt: string | null;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * Montants d'une annulation : frais = total × %, remboursable = payé − frais
 * (jamais négatif). Remboursement : tout ; avoir : tout en avoir (12 mois) ;
 * partiel : `refundAmount` remboursé (≤ remboursable), le reste en avoir.
 */
export function cancellationQuote(o: { total: number; paid: number; travelStart: string | null; today: string; policy: unknown; settlement: Settlement; refundAmount?: number }): CancellationQuote {
  const daysBefore = o.travelStart ? daysBetween(o.today, o.travelStart) : null;
  const feePercent = daysBefore === null ? 0 : cancellationFeePercent(o.policy, daysBefore);
  const fee = round2((Math.max(0, o.total) * feePercent) / 100);
  const paid = round2(Math.max(0, o.paid));
  const refundable = round2(Math.max(0, paid - fee));
  let refundAmount = 0;
  let creditAmount = 0;
  if (o.settlement === "refund") refundAmount = refundable;
  else if (o.settlement === "credit") creditAmount = refundable;
  else {
    refundAmount = round2(Math.min(refundable, Math.max(0, Number(o.refundAmount) || 0)));
    creditAmount = round2(refundable - refundAmount);
  }
  return {
    daysBefore, feePercent, fee, paid, refundable, settlement: o.settlement, refundAmount, creditAmount,
    creditExpiresAt: creditAmount > 0 ? addMonthsIso(o.today, CREDIT_MONTHS) : null,
  };
}

/* ── Remise ───────────────────────────────────────────────────────────── */

export type DiscountAction = "apply" | "request" | "forbidden";

/**
 * Remise demandée par un membre : admin sans plafond ; conseiller / comptable
 * jusqu'à leur plafond (fiche agence, % du prix avant remises, remises déjà
 * accordées comprises) ; au-delà → demande au gérant. Plafond 0 pour le rôle
 * (comptable par défaut) : pas de remise.
 */
export function discountDecision(o: { roles: Role[]; ceilings: { agent: number; accounting: number }; baseTotal: number; alreadyDiscounted: number; amount: number }): { action: DiscountAction; percent: number; cumulativePercent: number; ceiling: number | null } {
  const base = Math.max(0, o.baseTotal);
  const percent = base > 0 ? round2((o.amount / base) * 100) : 100;
  const cumulativePercent = base > 0 ? round2(((o.alreadyDiscounted + o.amount) / base) * 100) : 100;
  if (o.roles.includes("admin")) return { action: "apply", percent, cumulativePercent, ceiling: null };
  const isAgent = o.roles.includes("agent");
  const ceiling = Math.max(0, isAgent ? o.ceilings.agent : 0, o.roles.includes("accounting") ? o.ceilings.accounting : 0);
  // Comptable sans plafond : pas de geste commercial (matrice des rôles) ; un conseiller peut toujours demander.
  if (!isAgent && ceiling <= 0) return { action: "forbidden", percent, cumulativePercent, ceiling };
  return { action: ceiling > 0 && cumulativePercent <= ceiling + 1e-9 ? "apply" : "request", percent, cumulativePercent, ceiling };
}

/* ── Passeports ───────────────────────────────────────────────────────── */

/** « VX1234542 » → « VX•••••42 » (2 premiers et 2 derniers caractères). */
export function maskPassport(n: unknown): string | null {
  const s = String(n ?? "").replace(/\s+/g, "").toUpperCase();
  if (!s) return null;
  if (s.length <= 4) return "•".repeat(s.length);
  return `${s.slice(0, 2)}${"•".repeat(Math.max(3, s.length - 4))}${s.slice(-2)}`;
}

/** Validité du passeport : au moins N mois après le retour (fiche agence). */
export function passportStatus(number: unknown, expiry: unknown, travelEnd: unknown, months: number): { valid: boolean; reason: string | null } {
  if (!String(number ?? "").trim() || !String(expiry ?? "").trim()) return { valid: false, reason: "passeport à compléter" };
  const issue = passportExpiryIssue(expiry, travelEnd, months);
  return { valid: !issue, reason: issue };
}

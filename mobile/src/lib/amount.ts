/**
 * U-PAY-03: what the typed amount means against the remaining due. Display and guard only: the
 * API keeps the last word (409 overpay); the app never computes a balance on its own.
 */
export type AmountCheck = 'invalid' | 'partial' | 'settles' | 'overpay';

export function checkAmount(amount: number, remaining: number | null | undefined): AmountCheck {
  if (!Number.isFinite(amount) || amount <= 0) return 'invalid';
  if (remaining === null || remaining === undefined || !Number.isFinite(remaining)) return 'partial';
  // Cents are compared as integers: 9980.1 - 0.1 must not read as an overpayment.
  const a = Math.round(amount * 100);
  const r = Math.round(remaining * 100);
  if (a === r) return 'settles';
  return a > r ? 'overpay' : 'partial';
}

/** The amount suggested in the form: the next instalment still due, else the whole remaining due. */
export function suggestedAmount(finance: { remaining: number; next: { remaining: number } | null } | null | undefined): number | null {
  if (!finance || !(finance.remaining > 0)) return null;
  const next = finance.next?.remaining;
  return next && next > 0 ? Math.min(next, finance.remaining) : finance.remaining;
}

/** Whether the receipt photo is mandatory (transfer above the agency threshold, when known). */
export function receiptRequired(method: string, amount: number, threshold: number | null | undefined): boolean {
  return method === 'transfer' && typeof threshold === 'number' && threshold >= 0 && amount > threshold;
}

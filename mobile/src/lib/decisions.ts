import type { ApprovalItem, CancelPreview, ChangePreview, Consents, ConsentKind } from '@/api/types';

// ---------------------------------------------------------------- swipe (U-APPR-01)

/**
 * The swipe on an agent reply (mockup « À valider »): far or fast enough to the end of reading
 * (right in French, left in Arabic) sends, to the start rejects; a short move does nothing.
 */
export type SwipeDecision = 'approve' | 'reject' | null;
export function swipeDecision(dx: number, vx: number, width: number, rtl = false): SwipeDecision {
  const forward = rtl ? -dx : dx;
  const speed = rtl ? -vx : vx;
  const threshold = Math.max(80, width * 0.33);
  if (forward > threshold || (forward > 40 && speed > 0.8)) return 'approve';
  if (forward < -threshold || (forward < -40 && speed < -0.8)) return 'reject';
  return null;
}

/** What each decision means for an approval item (edit only for assistant replies; a post rejection needs a reason). */
export function decisionRules(item: Pick<ApprovalItem, 'kind'>) {
  return { canEdit: item.kind === 'reply', reasonRequired: item.kind === 'post', canSwipe: item.kind === 'reply' };
}

// ---------------------------------------------------------------- change (U-CHG-01)

export function changeDisplay(p: ChangePreview, paid: number) {
  const sign = p.delta > 0 ? 'up' : p.delta < 0 ? 'down' : 'same';
  return { before: p.before.total, after: p.after.total, delta: p.delta, sign, paid, remainingAfter: Math.max(0, Math.round((p.after.total - paid) * 100) / 100) };
}

// ---------------------------------------------------------------- cancellation (U-CXL-01, display)

export type CancelLine = { key: 'paid' | 'fee' | 'refund' | 'credit'; amount: number; negative?: boolean };
/** The lines of the cancellation summary, from the server's preview only. */
export function cancelLines(p: CancelPreview): CancelLine[] {
  const lines: CancelLine[] = [
    { key: 'paid', amount: p.paid },
    { key: 'fee', amount: p.fee, negative: true },
  ];
  if (p.settlement === 'refund' || p.settlement === 'partial') lines.push({ key: 'refund', amount: p.refundAmount });
  if (p.settlement === 'credit' || p.settlement === 'partial') lines.push({ key: 'credit', amount: p.creditAmount });
  return lines;
}

// ---------------------------------------------------------------- discount (U-DISC-01, display)

/**
 * The discount as typed, shown before sending: amount and percent of the price before discounts,
 * and whether it exceeds the caller's ceiling (null = manager, no ceiling; 0 = not allowed).
 * The server recomputes and decides (apply, request or 403).
 */
export function discountMath(o: { mode: 'amount' | 'percent'; value: number; total: number; ceiling: number | null | undefined }) {
  const total = Math.max(0, o.total);
  if (!Number.isFinite(o.value) || o.value <= 0 || total <= 0) return { amount: 0, percent: 0, newTotal: total, overCeiling: false, valid: false };
  const amount = o.mode === 'percent' ? Math.round(((total * o.value) / 100) * 100) / 100 : Math.round(o.value * 100) / 100;
  const percent = Math.round((amount / total) * 10000) / 100;
  const ceiling = o.ceiling;
  const overCeiling = ceiling !== null && ceiling !== undefined && percent > ceiling;
  return { amount, percent, newTotal: Math.max(0, Math.round((total - amount) * 100) / 100), overCeiling, valid: amount <= total };
}

// ---------------------------------------------------------------- consents (U-CONS-01)

export const CONSENT_KINDS: { kind: ConsentKind; field: keyof Consents; channel: 'whatsapp' | 'email'; marketing: boolean }[] = [
  { kind: 'whatsapp_utility', field: 'whatsappUtility', channel: 'whatsapp', marketing: false },
  { kind: 'whatsapp_marketing', field: 'whatsappMarketing', channel: 'whatsapp', marketing: true },
  { kind: 'email_marketing', field: 'emailMarketing', channel: 'email', marketing: true },
];

/** Whether a marketing message may go to the client on a channel: only with a consent not withdrawn. */
export function canSendMarketing(consents: Consents | null | undefined, channel: 'whatsapp' | 'email'): boolean {
  if (!consents) return false;
  if (channel === 'whatsapp') return consents.whatsappMarketing.granted;
  return consents.emailMarketing.granted && !consents.emailMarketing.withdrawnAt;
}

/** Applies a withdrawal locally (optimistic), the API answer replaces it. */
export function withdraw(consents: Consents, kind: ConsentKind, at: string): Consents {
  const next = { ...consents };
  if (kind === 'whatsapp_utility') next.whatsappUtility = { ...consents.whatsappUtility, granted: false, withdrawnAt: at };
  if (kind === 'whatsapp_marketing') next.whatsappMarketing = { ...consents.whatsappMarketing, granted: false, status: 'opted_out' };
  if (kind === 'email_marketing') next.emailMarketing = { ...consents.emailMarketing, granted: false, withdrawnAt: at };
  return next;
}

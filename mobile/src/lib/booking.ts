import type { BookingDetail, BookingParty, BookingRoom, BookingStep, PaymentMethod, PaymentProof, SummaryBooking, TodayResponse } from '@/api/types';
import type { Tone } from '@/theme/tokens';
import { t, type MessageKey } from './i18n';
import { can } from './permissions';

/**
 * Pre-reservations of the site, team side (docs/parcours-reservation.md §9): labels, colours,
 * countdowns, the actions of each step and the defaults of the offer. Pure (tested in
 * test/booking.test.ts); the API decides the steps and the deadlines (opening hours).
 */

export const stepKey = (s: BookingStep) => `booking.step.${s}` as MessageKey;
export const cancelKey = (reason: string | null | undefined): MessageKey => (reason && ['offer_expired', 'payment_expired', 'declined', 'client_cancelled'].includes(reason) ? (`booking.cancel.${reason}` as MessageKey) : 'booking.cancel.other');

/** The badge of a pre-reservation: its step (red when the review is late), or why it ended. */
export function bookingBadge(b: SummaryBooking | null | undefined): { label: string; tone: Tone; key: string } | null {
  if (!b) return null;
  if (b.step) {
    const tone: Tone = b.step === 'review' ? (b.reviewOverdue ? 'red' : 'brandFill') : b.step === 'payment_review' ? 'amber' : b.step === 'offer' ? 'blue' : 'amber';
    return { label: t(stepKey(b.step)), tone, key: b.step };
  }
  if (b.cancelReason) return { label: t(cancelKey(b.cancelReason)), tone: 'red', key: `cancelled.${b.cancelReason}` };
  return null;
}

export interface Countdown {
  expired: boolean;
  /** Whole minutes left (0 when expired). */
  minutes: number;
  /** 30 minutes or less: the last reminder has gone. */
  urgent: boolean;
}

export function countdownOf(deadline: string | null | undefined, now: number = Date.now()): Countdown | null {
  const at = deadline ? Date.parse(deadline) : NaN;
  if (!Number.isFinite(at)) return null;
  const minutes = Math.max(0, Math.floor((at - now) / 60_000));
  return { expired: at <= now, minutes, urgent: at > now && minutes <= 30 };
}

/** 45 → « 45 min », 125 → « 2 h 05 », 1 600 → « 1 j 2 h » (units translated). */
export function formatDuration(minutes: number): string {
  if (minutes < 1) return t('booking.lessThanMinute');
  if (minutes < 60) return t('booking.minutes', { n: minutes });
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor((minutes % 1440) / 60);
  if (days > 0) return t('booking.daysHours', { d: days, h: hours });
  return t('booking.hoursMinutes', { h: hours, m: String(minutes % 60).padStart(2, '0') });
}

/** The deadline the team watches now (offer acceptance, deposit), none while a receipt waits. */
export function stepDeadline(b: Pick<BookingDetail, 'step' | 'offer' | 'paymentDueAt'>): string | null {
  if (b.step === 'offer') return b.offer?.acceptBy ?? null;
  if (b.step === 'payment') return b.paymentDueAt ?? null;
  return null;
}

/** Minutes since the request arrived. */
export const ageMinutes = (receivedAt: string, now: number = Date.now()) => Math.max(0, Math.floor((now - Date.parse(receivedAt)) / 60_000));

/** Delays proposed in the offer: the dossier's (API), else Aujourd'hui's settings, else 2 h / 28 h. */
export function offerDefaults(b: Pick<BookingDetail, 'defaults'> | null | undefined, settings?: TodayResponse['settings']) {
  const h = (...v: (number | null | undefined)[]) => v.find((x) => typeof x === 'number' && x > 0) as number | undefined;
  return {
    acceptHours: h(b?.defaults?.acceptHours, settings?.offerAcceptHours) ?? 2,
    payHours: h(b?.defaults?.payHours, settings?.paymentDelayHours) ?? 28,
    reviewAlertHours: h(b?.defaults?.reviewAlertHours, settings?.reviewAlertHours) ?? 2,
  };
}

/** How a receipt's payment is recorded at the agency: paid at the counter = cash, otherwise a transfer. */
export const proofPaymentMethod = (method: PaymentProof['method']): Extract<PaymentMethod, 'cash' | 'transfer'> => (method === 'agency' ? 'cash' : 'transfer');

export type BookingAction = 'offer' | 'alternative' | 'decline' | 'collect' | 'resend';

/** The actions of a step for these roles (the API checks again: a hidden button is no security). */
export function bookingActions(b: Pick<BookingDetail, 'step' | 'resend'>, roles: readonly string[] | null | undefined): BookingAction[] {
  const edit = can(roles, 'editDossier');
  const out: BookingAction[] = [];
  if (b.step === 'review' && edit) out.push('offer', 'alternative', 'decline');
  if (b.step === 'offer' && edit) out.push('decline');
  if ((b.step === 'payment' || b.step === 'payment_review') && can(roles, 'collectPayment')) out.push('collect');
  if (edit && b.resend.length) out.push('resend');
  return out;
}

/** Receipts the team still has to check (validate = record the payment, or refuse). */
export const pendingProofs = (b: Pick<BookingDetail, 'step' | 'paymentProofs'>) => (b.step === 'payment_review' ? b.paymentProofs.filter((p) => p.status === 'pending') : []);

const roomLabel = (type: string) => {
  const key = `omra.room.${type}`;
  return ['quad', 'triple', 'double', 'single'].includes(type) ? t(key as MessageKey) : type;
};

/** « 1 × Double, 1 × Single » ; Omra places: « 2 × Triple (femmes) ». */
export function roomsLine(rooms: BookingRoom[] | null | undefined): string {
  return (rooms ?? [])
    .map((r) => {
      const n = Number(r.qty ?? r.count) || 0;
      if (!n || !r.type) return null;
      const who = r.gender === 'f' ? ` (${t('booking.women')})` : r.gender === 'm' ? ` (${t('booking.men')})` : '';
      return `${n} × ${roomLabel(r.type)}${who}`;
    })
    .filter(Boolean)
    .join(', ');
}

/** « 2 adultes, 1 enfant (4 ans), 1 bébé » ; Omra: « 1 homme, 2 femmes ». */
export function partyLine(p: BookingParty | null | undefined): string {
  if (!p) return '';
  const parts: string[] = [];
  if (typeof p.men === 'number' || typeof p.women === 'number') {
    if (p.men) parts.push(t('booking.menCount', { count: p.men }));
    if (p.women) parts.push(t('booking.womenCount', { count: p.women }));
  } else if (p.adults) parts.push(t('common.adults', { count: p.adults }));
  const kids = p.children ?? [];
  if (kids.length) parts.push(`${t('common.children', { count: kids.length })} (${kids.map((c) => t('booking.age', { n: c.age })).join(', ')})`);
  if (p.infants) parts.push(t('booking.infants', { count: p.infants }));
  return parts.join(', ');
}

/** The French / Arabic label of a message the team can send again. */
export const triggerLabel = (k: string) => (['prereservation_received', 'offer_sent', 'offer_accepted', 'payment_proof_received', 'payment_proof_rejected', 'prereservation_expired', 'prereservation_declined', 'reservation_confirmed', 'documents_request'].includes(k) ? t(`booking.trigger.${k}` as MessageKey) : k);

/** Receipt payment channels of the client (dossier form of the site). */
export const proofMethodLabel = (m: PaymentProof['method']) => (m && ['transfer', 'deposit', 'wafacash', 'cashplus', 'agency', 'other'].includes(m) ? t(`booking.proofMethod.${m}` as MessageKey) : null);

/** Ready-made reasons, completed or replaced by the advisor (sent to the client). */
export const DECLINE_REASONS = ['full', 'dates', 'price'] as const;
export const REJECT_REASONS = ['unreadable', 'amount', 'name'] as const;

import { dossierDetail, dossierList } from './fixtures';
import type { BookingDetail, BookingStep, DossierDetail, DossierSummary, SummaryBooking, TodoItem } from './types';

/**
 * Pre-reservations of the site (API_CONTRACT.md › « Pré-réservations du site dans l'app »), at
 * each step. Times are relative to `now` so countdowns read the same whenever the tests run.
 */
export const PRERESA_ID = 'res-preresa';
export const PROOF_ID = 'proof-1';
const H = 3_600_000;
const iso = (now: number, hours: number) => new Date(now + hours * H).toISOString();

export function summaryBooking(step: BookingStep | null, now = Date.now(), o: Partial<SummaryBooking> = {}): SummaryBooking {
  const dueAt = step === 'review' ? iso(now, 1) : step === 'offer' ? iso(now, 1.5) : step === 'payment' ? iso(now, 20) : null;
  return { step, receivedAt: iso(now, -1), dueAt, reviewOverdue: false, proofsToCheck: step === 'payment_review' ? 1 : 0, cancelReason: null, ...o };
}

export function preresaSummary(step: BookingStep | null = 'review', now = Date.now(), o: Partial<SummaryBooking> = {}, s: Partial<DossierSummary> = {}): DossierSummary {
  return {
    ...dossierList[4],
    id: PRERESA_ID,
    ref: 'FMT-20261119-PR3S',
    clientName: 'Sara Bennani',
    phone: '+212661234567',
    title: 'Istanbul 8J/7N',
    dateFrom: '2026-12-13',
    pax: 2,
    total: 20300,
    paid: 0,
    stage: step ? 'reserved' : 'cancelled',
    status: step ? 'pending' : 'cancelled',
    isNew: false,
    source: 'site',
    booking: summaryBooking(step, now, o),
    ...s,
  };
}

export function bookingDetail(step: BookingStep | null = 'review', now = Date.now(), o: Partial<BookingDetail> = {}): BookingDetail {
  const base = summaryBooking(step, now, o);
  const offered = step && step !== 'review';
  return {
    ...base,
    status: step ? 'pending' : 'cancelled',
    kind: 'trip',
    reviewDueAt: iso(now, 1),
    request: {
      hotelId: 'h1',
      hotelName: 'Hôtel Bosphore',
      formula: 'Confort',
      rooms: [{ type: 'Double', qty: 1, capacity: 2 }],
      total: 20300,
      onRequest: false,
      party: { adults: 2, children: [{ age: 4, band: '2–5 ans' }], infants: 0, total: 3 },
      places: null,
      wholeRoom: false,
      supplements: [{ label: 'Croisière sur le Bosphore', persons: 2, pricePerPerson: 300, total: 600 }],
      departureSupplement: 500,
      notes: 'Lit bébé si possible',
    },
    offer: offered
      ? { version: 1, alternative: false, sentAt: iso(now, -0.5), acceptBy: iso(now, 1.5), payHours: 28, supplierOptionUntil: null, note: 'Vue mer confirmée', hotelName: 'Hôtel Bosphore', rooms: [{ type: 'Double', qty: 1 }], total: 20300, changes: [], acceptedVersion: step === 'offer' ? null : 1, acceptedAt: step === 'offer' ? null : iso(now, -0.2) }
      : null,
    paymentDueAt: step === 'payment' ? iso(now, 20) : null,
    deposit: 6090,
    paymentProofs:
      step === 'payment_review'
        ? [{ id: PROOF_ID, at: iso(now, -0.1), amount: 6090, method: 'transfer', status: 'pending', reason: null, fileId: 'file-proof-1', fileUrl: `/v1/files/file-proof-1/url?dossierId=${PRERESA_ID}` }]
        : [],
    cancellation: null,
    resend: step === 'review' ? ['prereservation_received'] : step === 'offer' ? ['offer_sent'] : step === 'payment' ? ['offer_accepted'] : step === 'payment_review' ? ['payment_proof_received'] : [],
    defaults: { acceptHours: 2, payHours: 28, reviewAlertHours: 2 },
    ...o,
  };
}

export function preresaDetail(step: BookingStep | null = 'review', now = Date.now(), o: Partial<BookingDetail> = {}): DossierDetail {
  const booking = bookingDetail(step, now, o);
  return {
    ...dossierDetail,
    summary: preresaSummary(step, now, { reviewOverdue: booking.reviewOverdue, cancelReason: booking.cancelReason }),
    reservation: { ...dossierDetail.reservation, status: step ? 'pending' : 'cancelled', packageTitle: 'Istanbul 8J/7N' },
    finance: { ...dossierDetail.finance, reservationId: PRERESA_ID, total: 20300, paid: 0, remaining: 20300, payments: [] },
    clientId: null,
    booking,
  };
}

/** A declined pre-reservation: kept, with its reason. */
export const declinedDetail = (now = Date.now()) =>
  preresaDetail(null, now, { cancelReason: 'declined', cancellation: { reason: 'declined', at: iso(now, -2), note: 'Hôtel complet à ces dates' }, resend: ['prereservation_declined'] });

export const todoPrereservations: TodoItem = {
  kind: 'prereservations',
  count: 3,
  review: 2,
  overdue: 1,
  proofs: 1,
  oldestAt: '2026-11-19T07:00:00.000Z',
  label: '2 pré-réservations à étudier et 1 reçu à vérifier',
  target: { screen: 'dossiers', params: { filter: 'prereservation' } },
};

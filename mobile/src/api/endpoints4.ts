import { api } from './client';
import type { BookingOffer, BookingStep, OfferInput } from './types';

const enc = encodeURIComponent;
const res = (id: string) => `/v1/reservations/${enc(id)}`;

/**
 * Body of « Envoyer l'offre » (pure, tested): without `total` the offer repeats the client's
 * request; with a total different from the request it is an alternative (the API compares).
 * Delays are opening hours, between 0 and 720 h (the API refuses others).
 */
export function offerBody(input: OfferInput): Record<string, unknown> {
  const hours = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v > 0 && v <= 720 ? v : undefined);
  const note = (input.note ?? '').trim().slice(0, 1000);
  const body: Record<string, unknown> = {};
  if (typeof input.total === 'number' && Number.isFinite(input.total) && input.total > 0) body.total = input.total;
  if (hours(input.acceptHours)) body.acceptHours = input.acceptHours;
  if (hours(input.payHours)) body.payHours = input.payHours;
  if (note) body.note = note;
  return body;
}

/**
 * Team actions on a pre-reservation (api/src/booking/booking.controller.ts). Paths are those of
 * docs/parcours-reservation.md §10 › Équipe; the bearer of the app is accepted like the session of
 * the dashboard.
 */
export const endpoints4 = {
  sendOffer: (id: string, input: OfferInput) => api.post<{ offer: BookingOffer; step: BookingStep }>(`${res(id)}/offer`, offerBody(input)),
  decline: (id: string, reason: string) => api.post<{ status: 'cancelled'; cancellation: unknown }>(`${res(id)}/decline`, { reason: reason.trim() }),
  rejectProof: (id: string, proofId: string, reason: string, payHours?: number) =>
    api.post<{ step: BookingStep; paymentDueAt: string }>(`${res(id)}/payment-proofs/${enc(proofId)}/reject`, { reason: reason.trim(), ...(payHours && payHours > 0 ? { payHours } : {}) }),
  resend: (id: string, trigger: string) => api.post<{ sent: boolean; reason?: string }>(`${res(id)}/resend`, { trigger }),
};

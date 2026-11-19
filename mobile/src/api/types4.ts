import type { IsoInstant } from './types';

/**
 * Pre-reservations of the site (docs/parcours-reservation.md, API_CONTRACT.md › « Pré-réservations
 * du site dans l'app »): the `booking` block of a summary and of a dossier. Older dossiers have
 * none (summary: no field; detail: null).
 */
export type BookingStep = 'review' | 'offer' | 'payment' | 'payment_review';
export type CancelReason = 'offer_expired' | 'payment_expired' | 'declined' | 'client_cancelled';

export interface SummaryBooking {
  /** Step in progress (pending dossier); null once confirmed or cancelled. */
  step: BookingStep | null;
  receivedAt: IsoInstant;
  /** Review alert, offer acceptance or deposit deadline; null while a receipt waits. */
  dueAt: IsoInstant | null;
  reviewOverdue: boolean;
  proofsToCheck: number;
  cancelReason: CancelReason | string | null;
}

export interface BookingRoom {
  type: string;
  qty?: number;
  capacity?: number;
  /** Omra places: gender and count. */
  gender?: 'm' | 'f' | string;
  count?: number;
}

export interface BookingParty {
  adults?: number;
  men?: number;
  women?: number;
  children?: { age: number; band?: string }[];
  infants?: number;
  total?: number;
}

export interface PaymentProof {
  id: string;
  at: IsoInstant | null;
  amount: number | null;
  method: 'transfer' | 'deposit' | 'wafacash' | 'cashplus' | 'agency' | 'other' | string | null;
  status: 'pending' | 'rejected' | 'accepted';
  reason: string | null;
  fileId: string;
  /** GET → a 10-minute signed link, audited by the API. */
  fileUrl: string;
}

export interface BookingOffer {
  version: number;
  alternative: boolean;
  sentAt: IsoInstant | null;
  acceptBy: IsoInstant | null;
  payHours: number;
  supplierOptionUntil: IsoInstant | null;
  note: string | null;
  hotelName: string;
  rooms: BookingRoom[];
  total: number;
  changes: string[];
  acceptedVersion: number | null;
  acceptedAt: IsoInstant | null;
}

export interface BookingDetail extends SummaryBooking {
  status: string;
  kind: 'trip' | 'omra';
  reviewDueAt: IsoInstant | null;
  request: {
    hotelId: string | null;
    hotelName: string;
    formula: string;
    rooms: BookingRoom[];
    total: number;
    onRequest: boolean;
    party: BookingParty;
    places: BookingRoom[] | null;
    wholeRoom: boolean;
    supplements: { label: string; persons: number; pricePerPerson: number; total: number }[];
    departureSupplement: number;
    notes: string | null;
  };
  offer: BookingOffer | null;
  paymentDueAt: IsoInstant | null;
  deposit: number;
  paymentProofs: PaymentProof[];
  cancellation: { reason: CancelReason | string | null; at: IsoInstant | null; note: string | null } | null;
  /** Messages that can be sent again now, most useful first. */
  resend: string[];
  /** Agency delays (opening hours) proposed in the offer. */
  defaults: { acceptHours: number; payHours: number; reviewAlertHours: number };
}

export interface OfferInput {
  total?: number;
  acceptHours?: number;
  payHours?: number;
  note?: string;
}

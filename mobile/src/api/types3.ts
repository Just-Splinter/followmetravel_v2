import type { IsoDate, IsoInstant } from './types';

// ================================================================ Lots 3 and 4
// docs/mobile/API_CONTRACT_LOT3-4.md and api/src/mobile/{lot3,lot4}.controller.ts (feat/mobile-api).

export type RoomKind = 'quad' | 'triple' | 'double' | 'single';

export interface OmraProgram {
  id: string;
  title: string;
  hijriYear: string | number | null;
  status: 'published' | 'draft';
  lastSeats: boolean;
  departures: { id: string; from: IsoDate; to: IsoDate | null; sold: number; capacity: number | null }[];
  formulas: { id: string; tierLabel: string; makkah: string | null; madinah: string | null; prices: Partial<Record<RoomKind, number>>; sold: number; closed: boolean }[];
}

export type VisaStatus = 'todo' | 'submitted' | 'accepted' | 'refused';
export interface PilgrimSteps {
  photo?: { status: 'missing' | 'received'; at?: string | null; fileId?: string | null };
  visa?: { status: VisaStatus; submittedAt?: string | null; decidedAt?: string | null; note?: string | null; fileId?: string | null };
  vaccine?: { status: 'missing' | 'received'; at?: string | null; fileId?: string | null };
  briefing?: { status: 'invited' | 'attended' | 'absent'; at?: string | null };
}
export type PilgrimStep = keyof PilgrimSteps;

export interface Pilgrim {
  dossierId: string;
  travelerId: string;
  name: string;
  passportOk: boolean;
  steps: PilgrimSteps;
  balanceDue: number;
}
export interface PilgrimsResponse {
  summary: { total: number; visaAccepted: number; visaPending: number; visaRefused: number; vaccineMissing: number; photoMissing: number; passportMissing: number };
  pilgrims: Pilgrim[];
}
export interface PilgrimStepResult {
  travelerId: string;
  name: string;
  steps: PilgrimSteps;
  alert: boolean;
}

export interface ActiveTrip {
  packageId: string;
  from: IsoDate;
  to: IsoDate;
  title: string;
  day: number;
  nights: number;
  travelers: number;
  openIncidents: number;
}

/** A flight of the departure, entered in the dashboard (Packages › Départs). */
export interface TripFlight {
  number: string | null;
  route: string | null;
  date: IsoDate | null;
  dep: string | null;
  arr: string | null;
}

/** A stage of the stay; `current` marks today's hotel (check-in and check-out days included). */
export interface TripStay {
  city: string | null;
  hotel: string | null;
  hotelId: string | null;
  from: IsoDate | null;
  to: IsoDate | null;
  address: string | null;
  phone: string | null;
  stars: number | null;
  current: boolean;
}

export interface TripDetail {
  packageId: string;
  from: IsoDate;
  to: IsoDate;
  title: string;
  day: number | null;
  nights: number;
  currentStay: { city: string | null; hotel: string | null; from: string | null; to: string | null } | null;
  /** Sorted by date then departure time; dates ISO (null when not entered), times as entered. */
  flights: TripFlight[];
  /** Sorted by check-in; the catalogue hotel (hotelId) brings its name, address, phone, stars. */
  stays: TripStay[];
  guide: { name: string; phone: string } | null;
  emergency: { label: string; phone: string }[];
  rooms: { hotel: string; type: string; names: string[] }[];
  rollCalls: { id: string; at: IsoInstant; present: number; absent: string[]; by?: string | null }[];
  travelers: number;
}

export type IncidentKind = 'flight_delay' | 'baggage' | 'health' | 'hotel' | 'other';
export interface Incident {
  id: string;
  kind: IncidentKind;
  title: string;
  detail: string;
  travelerIds: string[];
  status: 'open' | 'handled' | 'closed';
  note: string | null;
  by: string | null;
  createdAt: IsoInstant;
  updatedAt: IsoInstant;
}

export interface BroadcastResult {
  dryRun: boolean;
  recipients: number;
  withoutConsent: number;
  queued: number;
}

export interface TripReturn {
  /** writeUrl: the agency's Google « leave a review » link (null when Google is not connected). */
  reviewRequests: { sent: number; reviews: number; average: number | null; writeUrl?: string | null };
  /** Replies happen on the Google listing (url); the API does not post replies. */
  recentReviews: { id: string; author: string; rating: number; text: string; at: IsoInstant; replied: boolean | null; url?: string | null }[];
  suggestions: { packageId: string; title: string; nextDeparture: IsoDate | null; fromPrice: number | null }[];
}

export interface CatalogueItem {
  id: string;
  title: string;
  kind: 'package' | 'omra';
  status: 'published' | 'draft';
  lastSeats: boolean;
  fromPrice: number;
  nextDeparture: { from: IsoDate; sold: number; capacity: number | null; closed: boolean } | null;
  views30d: number;
  sales30d: number;
}
export type CatalogueFilter = 'published' | 'draft' | 'lastSeats' | 'full';

export interface ShareResult {
  code: string;
  url: string;
  text: string;
  imageUrl: string | null;
}

export interface RoomingTraveler {
  dossierId: string;
  travelerId?: string;
  name: string;
}
export interface Rooming {
  hotels: { name: string; city?: string; rooms: { type: RoomKind | string; travelers: RoomingTraveler[] }[] }[];
  unassigned: RoomingTraveler[];
  saved?: boolean;
}

// ---------------------------------------------------------------- lot 4

export interface CashDay {
  date: IsoDate;
  userId: string | null;
  byMethod: { cash: number; transfer: number; card: number; cheque: number };
  collected: number;
  creditsApplied?: number;
  payments: { id: string; dossierId: string; ref: string | null; client: string; amount: number; method: string; date: IsoDate; by: string | null; at: IsoInstant | null }[];
  expenses: { id: string; kind: 'expense' | 'refund'; label: string; amount: number; method: string; receiptFileId: string | null; dossierId: string | null; by: string | null; at: IsoInstant }[];
  expectedCash: number;
  countedCash: number | null;
  gap: number | null;
  closedAt: IsoInstant | null;
  closedBy: string | null;
  refundsDue: { dossierId: string; ref: string | null; client: string; amount: number; cancelledAt: string | null }[];
}

export interface Credit {
  id: string;
  number: string;
  dossierId: string | null;
  client: string | null;
  email: string | null;
  amount: number;
  used: number;
  remaining: number;
  expiresAt: IsoDate;
  status: 'open' | 'used' | 'expired';
  usedAt: IsoInstant | null;
  createdAt: IsoInstant;
}

export interface Profitability {
  totals: { revenue: number; costs: number; margin: number; marginPct: number | null };
  departures: { packageId: string; title: string; from: IsoDate; sold: number; capacity: number | null; revenue: number; costs: number; margin: number; marginPct: number | null; breakEvenSeats: number | null; daysLeft: number }[];
  cashflow30d: { toCollect: number; toPay: number; suppliers: { name: string; label: string; amount: number; dueDate: IsoDate | null; departure: string | null }[] };
}

export interface TeamOverview {
  members: { userId: string; name: string; role: string; dossiers: number; revenue: number; firstResponseMedianMin: number | null; prospectsWonPct: number | null; objective: number | null; achieved: number }[];
  agent: { conversations: number; firstResponseMedianSec: number | null; resolvedWithoutHumanPct: number | null; revenueAttributed: number };
  waiting: { conversationId: string; client: string; sinceMin: number; assignedTo: string | null }[];
  recentActions: { at: IsoInstant; who: string; message: string }[];
}

/** GET /v1/mobile/trips/:packageId/:from/travelers. */
export interface TripTraveler {
  dossierId: string;
  travelerId: string;
  name: string;
  phone: string | null;
}

export type FilePurpose = 'payment_receipt' | 'passport' | 'document' | 'vaccine' | 'expense_receipt' | 'photo' | 'visa';

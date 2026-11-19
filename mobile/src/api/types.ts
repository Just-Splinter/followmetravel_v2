/**
 * Types of the mobile API v1 (docs/mobile/API_CONTRACT.md). Coded against the contract exactly;
 * the few fields the app reads beyond it are optional and listed in the README ("Écarts").
 */

import type { BookingDetail, SummaryBooking } from './types4';

export type Role = 'admin' | 'agent' | 'accounting';
export type Platform = 'ios' | 'android';
export type IsoDate = string; // YYYY-MM-DD
export type IsoInstant = string; // ISO 8601 UTC

// ---------------------------------------------------------------- errors

/** Error body of the API: `{ statusCode, message, type?, code? }` (+ extra fields such as `remaining`). */
export interface ApiErrorBody {
  statusCode?: number;
  message?: string | string[];
  type?: string;
  code?: string;
  remaining?: number;
  [k: string]: unknown;
}

// ---------------------------------------------------------------- auth

export interface DeviceInfo {
  id: string;
  name: string;
  platform: Platform;
  model: string;
  appVersion: string;
}

export interface SessionUser {
  id: string;
  name: string;
  email: string;
  roles: Role[];
}

export interface TokenResponse {
  token: string;
  expiresAt: IsoInstant;
  user: SessionUser;
}

export interface Device {
  id: string;
  name: string;
  platform: Platform;
  model: string;
  appVersion: string;
  lastSeenAt: IsoInstant | null;
  current: boolean;
}

// ---------------------------------------------------------------- push

export interface InboxItem {
  id: string;
  type: string;
  title: string;
  body: string;
  url: string | null;
  createdAt: IsoInstant;
  readAt: IsoInstant | null;
}

export interface InboxPage {
  items: InboxItem[];
  nextCursor: string | null;
}

/** GET /v1/push/prefs (existing, staff). */
export interface PushPref {
  event: string;
  label: string;
  description: string;
  group: string;
  status: string;
  scoped: boolean;
  enabled: boolean;
  scope: 'all' | 'mine';
  isDefault: boolean;
}

// ---------------------------------------------------------------- today

export type TodoKind = 'new_reservations' | 'prereservations' | 'overdue_payments' | 'agent_replies' | 'missing_passports' | 'posts_to_approve' | 'requests_to_approve';
export type TargetScreen = 'dossiers' | 'dossier' | 'approvals' | 'departure' | 'departures' | 'messages' | 'today';

export interface TodoTarget {
  screen: TargetScreen | string;
  params?: Record<string, string | number | boolean | null | undefined>;
}

export interface TodoItem {
  kind: TodoKind | string;
  count: number;
  amount?: number | null;
  /** new_reservations: how many reservations and prospects. */
  reservations?: number;
  prospects?: number;
  /** prereservations: to review, past the alert delay, receipts to check, oldest received. */
  review?: number;
  overdue?: number;
  proofs?: number;
  oldestAt?: IsoInstant | null;
  /** French label from the server: the app uses its own FR / AR texts. */
  label?: string | null;
  target: TodoTarget;
}

export interface TodayDeparture {
  packageId: string;
  title: string;
  from: IsoDate;
  to: IsoDate;
  sold: number;
  capacity: number | null;
  missingPassports: number;
  unpaidBalances: number;
  daysLeft: number;
  guaranteed: boolean;
}

export interface TodayKpis {
  collectedMonth: number | null;
  collectedToday: number | null;
  monthTarget: number | null;
  deltaPrevMonthPct: number | null;
  newProspects: number;
  newReservations: number;
  seatsSoldMonth: number;
}

export interface TodayResponse {
  generatedAt: IsoInstant;
  scope: 'agency' | 'me';
  kpis: TodayKpis;
  mine: { objective: number | null; achieved: number } | null;
  todo: TodoItem[];
  departures: TodayDeparture[];
  /** Assumed (README › Écarts): agency settings the app needs to apply, read from the web settings. */
  /** Agency settings applied by the app (null ceiling = manager, no ceiling). */
  settings?: {
    transferReceiptRequiredAbove?: number | null;
    discountCeilingPercent?: number | null;
    monthlyTarget?: number | null;
    /** Pre-reservation delays (opening hours) of the agency. */
    offerAcceptHours?: number;
    paymentDelayHours?: number;
    reviewAlertHours?: number;
  };
}

// ---------------------------------------------------------------- pipeline

export type Stage = 'prospect' | 'quote' | 'reserved' | 'confirmed' | 'paid' | 'travelling' | 'completed' | 'cancelled' | 'lost';
export type PipelineCounts = Record<Stage, number>;
export type DossierFilter = 'new' | 'overdue' | 'mine' | 'prereservation';
export type DossierSource = 'site' | 'chat' | 'whatsapp' | 'quote' | 'manual';

export interface DossierSummary {
  id: string;
  kind: 'reservation' | 'prospect';
  ref: string | null;
  clientName: string;
  phone: string | null;
  title: string;
  dateFrom: IsoDate | null;
  pax: number;
  total: number;
  paid: number;
  stage: Stage;
  status: string;
  isNew: boolean;
  overdue: boolean;
  assignedTo: string | null;
  source: DossierSource | string;
  updatedAt: IsoInstant;
  /** Pre-reservation of the site only (absent on other dossiers). */
  booking?: SummaryBooking;
}

export interface DossierPage {
  items: DossierSummary[];
  nextCursor: string | null;
}

export type InstallmentStatus = 'paid' | 'partial' | 'overdue' | 'due' | 'upcoming';
export interface Installment {
  id: string;
  label: string;
  dueDate: IsoDate;
  amount: number;
  paid: number;
  remaining: number;
  status: InstallmentStatus;
  daysToDue: number;
}

export type PaymentMethod = 'cash' | 'transfer' | 'card' | 'cheque';

export interface Payment {
  id: string;
  amount: number;
  method: PaymentMethod | string;
  date: IsoDate;
  by: string | null;
  clientRef?: string | null;
  receiptFileId?: string | null;
}

/** GET /v1/reservations/:id/finance (existing). */
export interface Finance {
  reservationId: string;
  total: number;
  paid: number;
  remaining: number;
  overdue: number;
  custom: boolean;
  mismatch: boolean;
  next: Installment | null;
  installments: Installment[];
  travel: { travelStart: IsoDate; travelEnd: IsoDate } | null;
  /** The payments of the dossier (Paiements tab). */
  payments?: Payment[];
  /** Manager and accounting only (never for an agent). */
  costs?: number;
  margin?: number;
}

export interface Traveler {
  id: string;
  fullName: string;
  type: 'adult' | 'child';
  passport: { masked: string | null; expiry: IsoDate | null; valid: boolean; reason: string | null };
}

export interface DossierDetail {
  summary: DossierSummary;
  reservation: {
    packageId: string;
    packageTitle: string;
    category: string | null;
    hotels: unknown;
    dateFrom: string | null;
    dateTo: string | null;
    travelStart: IsoDate | null;
    travelEnd: IsoDate | null;
    totalPax: number;
    /** Number of travellers entered (details, masked, in `travelers`). */
    participants: number;
    supplements: unknown;
    status: string;
    priceVerified: boolean;
    assignedTo: string | null;
    validation: { sentAt: IsoInstant | null; openedAt: IsoInstant | null; validatedAt: IsoInstant | null; cgvAcceptedAt: IsoInstant | null; url?: string | null } | null;
  };
  finance: Finance;
  travelers: Traveler[];
  documents: { expected: number; received: number };
  timeline: { stage: Stage; at: IsoInstant }[];
  activity: { at: IsoInstant; who: string | null; message: string }[];
  /** Client card of the same e-mail, else the same phone (GET /v1/mobile/clients/:id); null if none. */
  clientId?: string | null;
  /** Omra flag set by a pilgrim step (refused visa); null otherwise. */
  omraAlert?: { kind: 'visa_refused' | string; travelerId: string; at: IsoInstant; by: string | null } | null;
  /** Pre-reservation of the site: request, offer, deadlines, receipts; null for other dossiers. */
  booking?: BookingDetail | null;
}

export interface ProspectDetail {
  id: string;
  name: string;
  phone: string | null;
  email: string | null;
  source: DossierSource | string;
  request: { destination: string | null; dates: string | null; pax: number | null; budget: string | null; message: string | null };
  createdAt: IsoInstant;
  isNew: boolean;
  assignedTo: string | null;
  notes: { at: string | null; source: string | null; author: string | null; text: string }[];
  callbackAt: IsoInstant | null;
  lost: { reason: string; note?: string } | null;
  quotes: { id: string; total: number; packageId: string; createdAt: IsoInstant; sentAt: IsoInstant | null; channel: string | null }[];
  suggestions: { packageId: string; title: string; nextDeparture: IsoDate | null; fromPrice: number | null }[];
}

// ---------------------------------------------------------------- payments

export interface PaymentInput {
  amount: number;
  method: PaymentMethod;
  date: IsoDate;
  receiptFileId: string | null;
  note: string;
  confirmOverpay: boolean;
}

export interface PaymentResult {
  payment: Payment;
  finance: Finance;
  /** How the receipt went to the client. */
  receipt?: 'whatsapp' | 'email' | null;
  /** 200: the same key was already recorded (replay), not a new payment. */
  replayed?: boolean;
}

// ---------------------------------------------------------------- departures

/** GET /v1/departures/upcoming (existing, public). */
export interface UpcomingDeparture {
  packageId: string;
  title: string;
  country?: string;
  image?: string;
  durationLabel?: string;
  from: string;
  to: string;
  /** Travel dates, ISO: `start` is the key of the departure detail route. */
  start: IsoDate;
  end: IsoDate;
  price?: number;
  capacity: number | null;
  remaining: number | null;
  guaranteed: boolean;
  closed: boolean;
}

export interface DepartureDetail {
  title: string;
  daysLeft?: number;
  remaining?: number | null;
  inCatalogue?: boolean;
  from: IsoDate;
  to: IsoDate;
  sold: number;
  capacity: number | null;
  closed: boolean;
  guaranteed: boolean;
  travelers: { dossierId: string; name: string; passportOk: boolean; balanceDue: number }[];
  missingPassports: number;
  unpaidBalances: number;
}

// ---------------------------------------------------------------- search

export interface SearchResult {
  clients: { id: string; name: string; phone: string | null }[];
  dossiers: DossierSummary[];
  packages: { id: string; title: string }[];
}

export * from './types2';
export * from './types3';
export * from './types4';

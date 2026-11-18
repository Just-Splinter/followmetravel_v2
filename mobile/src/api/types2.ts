import type { DossierSummary, Finance, IsoDate, IsoInstant } from './types';

// ================================================================ Lot 2
// Aligned on the API branch feat/mobile-api (API_CONTRACT.md › « Implémentation des lots 1 et 2 »,
// api/src/mobile/*). The few fields the API does not give are listed in README › Écarts.

export interface TeamMember {
  id: string;
  name: string;
}

export type RoomType = 'single' | 'double' | 'triple' | 'quad';

/**
 * What the quote builder offers for a package, read from the catalogue document (existing
 * GET /v1/collections/products/documents/:id): departures, formulas and their hotels.
 */
export interface QuoteOptions {
  packageId: string;
  title: string;
  departures: { from: string; iso: IsoDate | null; to: string | null; closed: boolean }[];
  categories: { index: number; label: string; hotels: { index: number; name: string }[] }[];
  roomTypes: RoomType[];
}

/** POST /v1/quotes (api/src/mobile/quote.core.ts › QuoteInput). */
export interface QuoteRequest {
  prospectId?: string;
  packageId: string;
  departureFrom: string;
  category?: number | string;
  hotels?: (number | string)[];
  rooms?: { type: RoomType; qty: number }[];
  children?: number;
  pax?: number;
}

export interface QuoteLine {
  label: string;
  quantity?: number | string;
  unit?: number;
  amount: number;
}

export interface Quote {
  id: string;
  prospectId: string | null;
  packageId: string;
  departureFrom: string;
  total: number;
  lines: QuoteLine[];
  /** Signed link valid for 30 days. */
  pdfUrl: string;
  /** Booking page prefilled with departure, formula, hotel, adults. */
  bookingUrl: string;
  createdAt: IsoInstant;
  sentAt: IsoInstant | null;
  channel: string | null;
}

export interface QuoteSendResult {
  sent: boolean;
  channel: 'whatsapp' | 'email';
  to: string | null;
  pdfUrl: string;
  bookingUrl: string;
}

export interface ChangeRequest {
  dryRun: boolean;
  dateFrom?: string;
  category?: number | string;
  hotels?: unknown;
  rooms?: { type: RoomType; qty: number }[];
  children?: number;
  participants?: Record<string, unknown>[];
}

export interface ChangePreview {
  before: { total: number };
  after: { total: number; lines: QuoteLine[] };
  delta: number;
  requiresClientValidation: boolean;
  dryRun: boolean;
  finance: Finance | null;
}

export type Settlement = 'refund' | 'credit' | 'partial';

/** api/src/mobile/rules.ts › CancellationQuote, plus the outcome of the call. */
export interface CancelPreview {
  daysBefore: number | null;
  feePercent: number;
  fee: number;
  paid: number;
  refundable: number;
  settlement: Settlement;
  refundAmount: number;
  creditAmount: number;
  creditExpiresAt: IsoDate | null;
  dryRun: boolean;
  applied: boolean;
  /** Agent while the agency requires the manager: a request was created instead. */
  request: { id: string; status: string } | null;
  /** The scale applied (earliest first), the tier retained and where the scale comes from. */
  tiers?: CancelTier[];
  appliedTier?: CancelTier | null;
  policySource?: 'package' | 'agency';
}
export interface CancelTier {
  daysBefore: number;
  feePercent: number;
}

/** POST /v1/reservations/:id/discount { dryRun: true }: nothing is written. */
export interface DiscountPreview {
  dryRun: true;
  applied: false;
  amount: number;
  percent: number;
  cumulativePercent: number;
  /** null: manager, no ceiling. */
  ceiling: number | null;
  action: 'apply' | 'request' | 'forbidden';
  requiresApproval: boolean;
  totalAfter: number;
}

export interface DiscountRecord {
  id: string;
  amount: number;
  percent: number;
  reason: string;
  by: string;
  byName: string | null;
  at: IsoInstant;
  approvedBy?: string | null;
}

export type DiscountResult =
  | { applied: true; discount: DiscountRecord; total: number; finance: Finance }
  | { applied: false; amount: number; percent: number; ceiling: number | null; request: { id: string; status: string } };

export type ApprovalTab = 'replies' | 'posts' | 'campaigns' | 'requests';
export type ApprovalKind = 'reply' | 'post' | 'campaign' | 'request';
export type ApprovalDecision = 'approve' | 'reject' | 'edit';

export interface ReplyApproval {
  kind: 'reply';
  id: string;
  conversationId: string;
  channel: 'whatsapp' | 'web';
  contactName: string;
  text: string;
  intent: string | null;
  blocked: boolean;
  pricesVerified: boolean;
  issues: { code?: string; detail?: string }[];
  windowOpen: boolean;
  assignedTo: string | null;
  reservationId: string | null;
  createdAt: IsoInstant;
  /** The client's last message before the suggestion (text, or an audio's transcript). */
  incoming?: { text: string; channel: 'whatsapp' | 'web' | string; at: IsoInstant | null } | null;
}
export interface PostApproval {
  kind: 'post';
  id: string;
  title: string;
  networks: string[];
  media: unknown[];
  scheduledAt: IsoInstant | null;
  createdBy: string | null;
  createdAt: IsoInstant;
}
export interface CampaignApproval {
  kind: 'campaign';
  id: string;
  title: string;
  body: string;
  segment: unknown;
  scheduledAt: IsoInstant | null;
  createdBy: string | null;
  createdAt: IsoInstant;
}
export interface RequestApproval {
  kind: 'request';
  id: string;
  /** discount | cancel */
  type: string;
  reservationId: string | null;
  payload: { amount?: number; percent?: number; reason?: string; settlement?: Settlement; refundAmount?: number; ceiling?: number | null; [k: string]: unknown };
  requestedBy: string | null;
  createdAt: IsoInstant;
}
export type ApprovalItem = ReplyApproval | PostApproval | CampaignApproval | RequestApproval;

export interface ApprovalsResponse {
  tab: ApprovalTab;
  tabs: ApprovalTab[];
  counts: Partial<Record<ApprovalTab, number>>;
  items: ApprovalItem[];
}

export type DocumentFamily = 'agency' | 'client' | 'trip';
/** api/src/mobile/documents.core.ts › DocItem */
export interface DossierDocument {
  key: string;
  family: DocumentFamily;
  label: string;
  status: 'expected' | 'received' | 'sent';
  fileId?: string;
  /** Generated PDF: GET /v1/reservations/:id/documents/:type */
  type?: string;
  at?: IsoInstant;
}

export interface TravelerUpdate {
  fullName?: string;
  type?: 'adult' | 'child';
  birthDate?: IsoDate | null;
  phone?: string | null;
  email?: string | null;
  passportNumber?: string | null;
  passportExpiry?: IsoDate | null;
}

export type ConsentKind = 'whatsapp_utility' | 'whatsapp_marketing' | 'email_marketing';
export interface Consents {
  whatsappUtility: { granted: boolean; at: IsoInstant | null; source: string | null; withdrawnAt: IsoInstant | null };
  whatsappMarketing: { granted: boolean; status: string; at: IsoInstant | null; source: string | null };
  emailMarketing: { granted: boolean; at: IsoInstant | null; source: string | null; withdrawnAt: string | null };
}

export interface Note {
  at: string | null;
  source: string | null;
  author: string | null;
  text: string;
}

export interface ClientDetail {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  source: string | null;
  createdAt: IsoInstant;
  notes: Note[];
  totalSpent: number;
  dossiers: DossierSummary[];
  payments: { reservationId: string; ref: string | null; date: IsoDate; amount: number; method: string }[];
  credits: { reservationId?: string; amount?: number; expiresAt?: string | null; [k: string]: unknown }[];
  conversations: { id: string; channel: 'whatsapp' | 'web'; status: string; lastMessageAt: IsoInstant | null; unread: number; summary: string | null }[];
  consents: Consents;
}

// ---------------------------------------------------------------- conversations (existing routes)

export interface ConversationSummary {
  id: string;
  channel: 'whatsapp' | 'web';
  status: 'open' | 'closed';
  owner: 'agent' | 'human';
  assignedTo: string | null;
  name: string;
  phone: string | null;
  lastBody: string;
  lastMessageAt: IsoInstant | null;
  unread: number;
  pendingSuggestions: number;
  windowOpen: boolean;
  cswExpiresAt: IsoInstant | null;
  handoff: boolean;
  handoffReason: string | null;
  reservationId: string | null;
  marketingStatus?: string | null;
  utilityOptIn?: boolean;
}

export interface ChatMessage {
  id: string;
  direction: 'in' | 'out' | 'note';
  type?: string | null;
  body: string | null;
  transcript?: string | null;
  mediaUrl?: string | null;
  mediaType?: string | null;
  templateName?: string | null;
  status?: string | null;
  error?: string | null;
  origin?: string | null;
  author?: string | null;
  runId?: string | null;
  at: IsoInstant;
}

export interface AgentRun {
  id: string;
  conversationId: string;
  decision: string;
  proposedReply: string | null;
  finalReply: string | null;
  lang: string | null;
  validator: { ok: boolean; issues: { code: string; detail: string }[] };
  createdAt: IsoInstant;
}

export interface ConversationDetail {
  conversation: {
    id: string;
    channel: 'whatsapp' | 'web';
    status: 'open' | 'closed';
    owner: 'agent' | 'human';
    assignedTo: string | null;
    windowOpen: boolean;
    cswExpiresAt: IsoInstant | null;
    reservationId: string | null;
    handoffReason: string | null;
    summary: string | null;
  };
  contact: {
    id: string;
    name: string | null;
    phone: string | null;
    email: string | null;
    clientId: string | null;
    utility: { optIn: boolean };
    marketing: { status: string | null };
    lastInboundAt: IsoInstant | null;
  } | null;
  messages: ChatMessage[];
  suggestion: AgentRun | null;
}

export interface WaTemplate {
  name: string;
  language: string;
  category: string;
  status: string;
  body: string;
}

export interface ChatOverview {
  isAdmin: boolean;
  templates: WaTemplate[];
  team: TeamMember[];
}

// ---------------------------------------------------------------- pilotage (api/src/mobile/overview.service.ts › kpis)

export type KpiPeriod = 'week' | 'month' | 'year';
export interface KpiStats {
  reservations: number;
  sales: number;
  seats: number;
  cancelled: number;
  collected: number;
  avgBasket: number;
}
export interface Receivables {
  remaining: number;
  overdue: number;
  overdueCount: number;
}
export interface Treasury {
  collected: number;
  byMethod: Record<string, number>;
  receivables: Receivables;
}
export interface KpisResponse {
  period: KpiPeriod;
  from: IsoDate;
  to: IsoDate;
  role: 'admin' | 'agent' | 'accounting';
  scope: 'agency' | 'me';
  mine?: KpiStats & { objective: number | null; receivables: Receivables; prospects: number };
  agency?: KpiStats & { objective: number | null; prospects: number; conversionRate: number | null };
  treasury?: Treasury;
  team?: (KpiStats & { userId: string; name: string; objective: number | null })[];
  /** One point per day of the period (collected: credit-note settlements excluded). Agent: own dossiers. */
  series?: KpiPoint[];
  sources?: KpiSource[];
  previous?: KpiStats & { from: IsoDate; to: IsoDate };
  /** In %, null when the previous period is zero. */
  variation?: { sales: number | null; collected: number | null; reservations: number | null; seats: number | null };
}
export interface KpiPoint {
  date: IsoDate;
  revenue: number;
  collected: number;
  newDossiers: number;
  reservations: number;
}
export interface KpiSource {
  source: 'site' | 'chat' | 'whatsapp' | 'quote' | 'manual' | string;
  dossiers: number;
  reservations: number;
  revenue: number;
}

/** GET /v1/mobile/audit/passports. */
export interface PassportJournal {
  total: number;
  entries: (AuditEntry & { changes?: unknown })[];
}

/** GET /v1/analytics/summary (existing): the parts the app shows. */
export interface AnalyticsSummary {
  from: IsoInstant;
  to: IsoInstant;
  kpis: { sessions: number; abandons: number; conversion: number | null; confirmed: number };
  previous: { sessions: number };
  funnel: { key: string; label: string; value: number }[];
  sources: { source: string; medium: string; sessions: number; requests: number; conversion: number }[];
  packages: { packageId: string; title: string; views: number; opens: number; requests: number; confirmed: number; revenue: number }[];
}

export interface AuditEntry {
  id: string;
  at: IsoInstant;
  userId: string | null;
  userName: string | null;
  collection: string;
  documentId: string;
  action: string;
  message: string | null;
}

/** POST /v1/mobile/prospects: name and a phone or an e-mail. */
export interface ProspectInput {
  name: string;
  phone?: string | null;
  email?: string | null;
  destination?: string | null;
  dates?: string | null;
  pax?: number | null;
  budget?: string | null;
  message?: string | null;
}

export type LostReason = 'prix' | 'dates' | 'concurrence' | 'sans_reponse' | 'autre';
export interface ProspectPatch {
  assignedTo?: string | null;
  /** Text appended to the notes. */
  notes?: string;
  lost?: { reason: LostReason; note?: string } | null;
  callbackAt?: IsoInstant | null;
}

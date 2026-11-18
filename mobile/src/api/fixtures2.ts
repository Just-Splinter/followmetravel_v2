import { DOSSIER_ID, dossierList, finance } from './fixtures';
import type {
  AnalyticsSummary,
  ApprovalsResponse,
  AuditEntry,
  CancelPreview,
  ChangePreview,
  ChatOverview,
  ClientDetail,
  ConversationDetail,
  ConversationSummary,
  DiscountResult,
  DossierDocument,
  KpisResponse,
  ProspectDetail,
  Quote,
  DiscountPreview,
  KpiPoint,
} from './types';

/**
 * Lot 2 answers, in the shapes of the API branch feat/mobile-api (api/src/mobile/*), with the
 * names and figures of the mockups (Devis, Annulation, Messages, Client, Pilotage…).
 */

/** The catalogue document of a package (GET /v1/collections/products/documents/:id). */
export const packageDocument = {
  $id: 'pkg-thai',
  title: 'Grand Tour de Thaïlande',
  status: 'published',
  data: JSON.stringify({
    departureDates: [
      { from: '14/02', to: '25/02', capacity: 20 },
      { from: '21/02', to: '04/03', capacity: 20 },
      { from: '07/03', to: '18/03', capacity: 20, closed: true },
    ],
    hotelCategories: [
      { label: 'Confort 4★', hotels: [{ hotelId: 'h-centara', name: 'Centara Phuket' }] },
      { label: 'Premium 5★', hotels: [{ hotelId: 'h-banyan', name: 'Banyan Tree Phuket' }] },
    ],
  }),
};

export const quote: Quote = {
  id: 'q-1',
  prospectId: 'pr-leila',
  packageId: 'pkg-thai',
  departureFrom: '14/02',
  total: 59800,
  lines: [
    { label: '2 adultes · chambre double', quantity: 2, unit: 21900, amount: 43800 },
    { label: '2 enfants', quantity: 2, unit: 8000, amount: 16000 },
  ],
  pdfUrl: 'https://example.invalid/v1/quotes/q-1/pdf?sig=test',
  bookingUrl: 'https://example.invalid/reserver/pkg-thai?depart=14/02&formule=1&hotel=0&adults=2&quote=q-1',
  createdAt: '2026-11-17T11:00:00.000Z',
  sentAt: null,
  channel: null,
};

export const prospectFull: ProspectDetail = {
  id: 'pr-leila',
  name: 'Leïla Mansouri',
  phone: '+212661234567',
  email: 'leila.m@example.ma',
  source: 'quote',
  request: { destination: 'Thaïlande, Phuket', dates: 'Vacances de février · flexibles', pax: 4, budget: '60000', message: 'Voyage en famille, plages et Bangkok.' },
  createdAt: '2026-11-17T08:10:00.000Z',
  isNew: true,
  assignedTo: null,
  callbackAt: null,
  lost: null,
  notes: [{ at: '2026-11-17', source: 'Formulaire devis', author: null, text: 'Enfants de 6 et 9 ans.' }],
  quotes: [],
  suggestions: [{ packageId: 'pkg-thai', title: 'Grand Tour de Thaïlande', nextDeparture: '2027-02-14', fromPrice: 14900 }],
};

export const changePreview: ChangePreview = {
  before: { total: 13980 },
  after: { total: 15480, lines: [{ label: '2 adultes · chambre double · 12 déc.', quantity: 2, amount: 15480 }] },
  delta: 1500,
  requiresClientValidation: true,
  dryRun: true,
  finance: null,
};

export const cancelPreview: CancelPreview = {
  daysBefore: 18,
  feePercent: 30,
  fee: 4194,
  paid: 4000,
  refundable: 0,
  settlement: 'refund',
  refundAmount: 0,
  creditAmount: 0,
  creditExpiresAt: null,
  dryRun: true,
  applied: false,
  request: null,
  tiers: [
    { daysBefore: 30, feePercent: 10 },
    { daysBefore: 15, feePercent: 30 },
    { daysBefore: 7, feePercent: 50 },
    { daysBefore: 0, feePercent: 100 },
  ],
  appliedTier: { daysBefore: 15, feePercent: 30 },
  policySource: 'agency',
};

/** Discount previews (dryRun): within the agent's 5 % ceiling, and beyond it. */
export const discountPreviewOk: DiscountPreview = { dryRun: true, applied: false, amount: 500, percent: 3.58, cumulativePercent: 3.58, ceiling: 5, action: 'apply', requiresApproval: false, totalAfter: 13480 };
export const discountPreviewOver: DiscountPreview = { dryRun: true, applied: false, amount: 1000, percent: 7.15, cumulativePercent: 7.15, ceiling: 5, action: 'request', requiresApproval: true, totalAfter: 12980 };

export const discountRequested: DiscountResult = { applied: false, amount: 1000, percent: 7.15, ceiling: 5, request: { id: 'req-2', status: 'pending' } };
export const discountApplied: DiscountResult = {
  applied: true,
  discount: { id: 'd-1', amount: 500, percent: 3.58, reason: 'Fidélité', by: 'u-saad', byName: 'Saad', at: '2026-11-17T11:00:00.000Z' },
  total: 13480,
  finance: { ...finance, total: 13480, remaining: 9480 },
};

export const approvalsReplies: ApprovalsResponse = {
  tab: 'replies',
  tabs: ['replies', 'posts', 'campaigns', 'requests'],
  counts: { replies: 2, posts: 1, campaigns: 1, requests: 1 },
  items: [
    {
      kind: 'reply',
      id: 'run-1',
      conversationId: 'conv-youssef',
      channel: 'whatsapp',
      contactName: 'Youssef El Omari',
      text: "Wa alaykoum salam Youssef ! L'Omra de novembre en chambre double commence à 27 000 DH par personne. Je vous envoie le lien pour réserver ?",
      intent: 'price',
      blocked: false,
      pricesVerified: true,
      issues: [],
      windowOpen: true,
      assignedTo: null,
      reservationId: null,
      createdAt: '2026-11-17T09:28:00.000Z',
      incoming: { text: 'Salam, combien coûte l’Omra de novembre en chambre double ?', channel: 'whatsapp', at: '2026-11-17T09:27:00.000Z' },
    },
    {
      kind: 'reply',
      id: 'run-2',
      conversationId: 'conv-web',
      channel: 'web',
      contactName: 'Visiteur du site',
      text: 'Oui, il reste 2 places le 12 décembre. Voulez-vous que je vous les réserve ?',
      intent: 'availability',
      blocked: true,
      pricesVerified: false,
      issues: [{ code: 'price', detail: 'Prix non vérifié' }],
      windowOpen: true,
      assignedTo: null,
      reservationId: null,
      createdAt: '2026-11-17T09:21:00.000Z',
    },
  ],
};

export const approvalsAgent: ApprovalsResponse = { ...approvalsReplies, tabs: ['replies'], counts: { replies: 2 } };

export const approvalsPosts: ApprovalsResponse = {
  ...approvalsReplies,
  tab: 'posts',
  items: [{ kind: 'post', id: 'post-1', title: 'Omra Novembre · Dernières places', networks: ['instagram'], media: [], scheduledAt: '2026-11-18T09:00:00.000Z', createdBy: 'Agent Réseaux', createdAt: '2026-11-16T17:20:00.000Z' }],
};

export const approvalsCampaigns: ApprovalsResponse = {
  ...approvalsReplies,
  tab: 'campaigns',
  items: [{ kind: 'campaign', id: 'camp-1', title: 'Omra de printemps', body: 'Les inscriptions sont ouvertes.', segment: { kind: 'all' }, scheduledAt: null, createdBy: 'Imane', createdAt: '2026-11-16T12:00:00.000Z' }],
};

export const approvalsRequests: ApprovalsResponse = {
  ...approvalsReplies,
  tab: 'requests',
  items: [{ kind: 'request', id: 'req-1', type: 'discount', reservationId: DOSSIER_ID, payload: { amount: 1118, percent: 8, reason: 'Fidélité', ceiling: 5 }, requestedBy: 'Imane', createdAt: '2026-11-17T10:00:00.000Z' }],
};

export const documents: DossierDocument[] = [
  { key: 'reservation', family: 'agency', label: 'Fiche de réservation', status: 'sent', type: 'reservation', at: '2026-11-17T10:45:00.000Z' },
  { key: 'facture', family: 'agency', label: 'Facture', status: 'received', type: 'facture' },
  { key: 'programme', family: 'agency', label: 'Programme du voyage', status: 'received', type: 'programme' },
  { key: 'receipt:pay-1', family: 'client', label: 'Reçu · 4 000 DH', status: 'received', fileId: 'f-1', at: '2026-11-17T10:42:00.000Z' },
  { key: 'passport:t1', family: 'client', label: 'Passeport · Nadia Benali', status: 'received', fileId: 'f-2' },
  { key: 'passport:t2', family: 'client', label: 'Passeport · Karim Benali', status: 'expected' },
  { key: 'tickets', family: 'trip', label: 'Billets d’avion', status: 'expected' },
  { key: 'voucher', family: 'trip', label: 'Voucher hôtel', status: 'expected' },
];

export const clientDetail: ClientDetail = {
  id: 'c-nadia',
  name: 'Nadia Benali',
  email: 'nadia.b@example.ma',
  phone: '+212612345618',
  source: 'reservation',
  createdAt: '2024-03-02T09:00:00.000Z',
  notes: [{ at: '2026-11-17', source: 'Dashboard', author: 'Imane', text: 'Préfère être appelée après 18 h.' }],
  totalSpent: 38460,
  dossiers: [dossierList[3]],
  payments: [{ reservationId: DOSSIER_ID, ref: 'FMT-20261117-K4PZ', date: '2026-11-17', amount: 4000, method: 'cash' }],
  credits: [],
  conversations: [{ id: 'conv-nadia', channel: 'whatsapp', status: 'open', lastMessageAt: '2026-11-17T10:40:00.000Z', unread: 0, summary: 'Question sur le solde' }],
  consents: {
    whatsappUtility: { granted: true, at: '2026-11-17T10:30:00.000Z', source: 'réservation en ligne', withdrawnAt: null },
    whatsappMarketing: { granted: false, status: 'unknown', at: null, source: null },
    emailMarketing: { granted: true, at: '2025-03-02T09:00:00.000Z', source: 'newsletter', withdrawnAt: null },
  },
};

export const conversations: ConversationSummary[] = [
  { id: 'conv-youssef', channel: 'whatsapp', status: 'open', owner: 'agent', assignedTo: null, name: 'Youssef El Omari', phone: '+212670112233', lastBody: "Salam, ch7al l'Omra dyal novembre f chambre double ?", lastMessageAt: '2026-11-17T09:28:00.000Z', unread: 1, pendingSuggestions: 1, windowOpen: true, cswExpiresAt: '2026-11-18T09:28:00.000Z', handoff: false, handoffReason: null, reservationId: null, marketingStatus: 'unknown', utilityOptIn: true },
  { id: 'conv-hind', channel: 'whatsapp', status: 'open', owner: 'human', assignedTo: 'u-imane', name: 'Hind Rahmouni', phone: '+212698765432', lastBody: 'Photo · reçu de virement', lastMessageAt: '2026-11-17T08:56:00.000Z', unread: 2, pendingSuggestions: 0, windowOpen: true, cswExpiresAt: '2026-11-18T08:56:00.000Z', handoff: true, handoffReason: 'Conseiller demandé', reservationId: 'res-hind', utilityOptIn: true },
  { id: 'conv-karim', channel: 'whatsapp', status: 'open', owner: 'human', assignedTo: 'u-imane', name: 'Karim Bennis', phone: '+212655443322', lastBody: 'Parfait, votre dossier est confirmé.', lastMessageAt: '2026-11-15T16:00:00.000Z', unread: 0, pendingSuggestions: 0, windowOpen: false, cswExpiresAt: '2026-11-16T16:00:00.000Z', handoff: false, handoffReason: null, reservationId: 'res-karim', utilityOptIn: true, marketingStatus: 'unknown' },
];

export const conversationDetail: ConversationDetail = {
  conversation: { id: 'conv-youssef', channel: 'whatsapp', status: 'open', owner: 'agent', assignedTo: null, windowOpen: true, cswExpiresAt: '2026-11-18T09:28:00.000Z', reservationId: null, handoffReason: null, summary: 'Demande de prix Omra novembre' },
  contact: { id: 'k-1', name: 'Youssef El Omari', phone: '+212670112233', email: null, clientId: 'c-youssef', utility: { optIn: true }, marketing: { status: 'unknown' }, lastInboundAt: '2026-11-17T09:28:00.000Z' },
  messages: [
    { id: 'm1', direction: 'in', body: "Salam, ch7al l'Omra dyal novembre f chambre double ?", at: '2026-11-17T09:28:00.000Z', origin: 'contact' },
    { id: 'm2', direction: 'note', body: 'Client fidèle, déjà parti en 2025.', author: 'Imane', at: '2026-11-17T09:29:00.000Z' },
  ],
  suggestion: { id: 'run-1', conversationId: 'conv-youssef', decision: 'pending', proposedReply: 'Wa alaykoum salam Youssef ! L’Omra de novembre commence à 27 000 DH par personne.', finalReply: null, lang: 'darija', validator: { ok: true, issues: [] }, createdAt: '2026-11-17T09:28:30.000Z' },
};

/** The same conversation 30 hours later: the 24 h WhatsApp window is closed. */
export const conversationClosedWindow: ConversationDetail = {
  ...conversationDetail,
  conversation: { ...conversationDetail.conversation, id: 'conv-karim', windowOpen: false, cswExpiresAt: '2026-11-16T16:00:00.000Z', owner: 'human' },
  contact: { ...conversationDetail.contact!, name: 'Karim Bennis', marketing: { status: 'unknown' } },
  suggestion: null,
};

export const chatOverview: ChatOverview = {
  isAdmin: true,
  templates: [
    { name: 'suivi_dossier', language: 'fr', category: 'UTILITY', status: 'APPROVED', body: 'Bonjour {{1}}, votre dossier {{2}} avance.' },
    { name: 'offre_omra', language: 'fr', category: 'MARKETING', status: 'APPROVED', body: 'Nouvelle offre Omra : {{1}}.' },
    { name: 'brouillon', language: 'fr', category: 'UTILITY', status: 'PENDING', body: '…' },
  ],
  team: [
    { id: 'u-saad', name: 'Saad' },
    { id: 'u-imane', name: 'Imane' },
    { id: 'u-yassine', name: 'Yassine' },
  ],
};

const stats = { reservations: 46, sales: 412620, seats: 64, cancelled: 2, collected: 412600, avgBasket: 8970 };
/** One point per day, 1 → 17 November (the API fills empty days with zeros). */
const series: KpiPoint[] = Array.from({ length: 17 }, (_, i) => {
  const day = i + 1;
  const busy = day % 7 !== 0;
  return { date: `2026-11-${String(day).padStart(2, '0')}`, revenue: busy ? 20000 + (day % 5) * 3000 : 0, collected: busy ? 18000 + (day % 4) * 2500 : 0, newDossiers: busy ? 3 + (day % 3) : 0, reservations: busy ? 2 + (day % 2) : 0 };
});
const insights = {
  series,
  sources: [
    { source: 'chat', dossiers: 22, reservations: 18, revenue: 168000 },
    { source: 'site', dossiers: 15, reservations: 14, revenue: 141000 },
    { source: 'whatsapp', dossiers: 9, reservations: 7, revenue: 70620 },
    { source: 'quote', dossiers: 5, reservations: 0, revenue: 0 },
    { source: 'manual', dossiers: 3, reservations: 3, revenue: 33000 },
  ],
  previous: { from: '2026-10-15', to: '2026-10-31', reservations: 40, sales: 368000, seats: 58, cancelled: 1, collected: 350000, avgBasket: 9200 },
  variation: { sales: 12, collected: 18, reservations: 15, seats: 10 },
};
const receivables = { remaining: 96400, overdue: 13900, overdueCount: 2 };

export const kpisAdmin: KpisResponse = {
  period: 'month',
  from: '2026-11-01',
  to: '2026-11-17',
  role: 'admin',
  scope: 'agency',
  ...insights,
  agency: { ...stats, objective: 600000, prospects: 5, conversionRate: 0.34 },
  treasury: { collected: 412600, byMethod: { cash: 120400, transfer: 252200, card: 30000, cheque: 10000 }, receivables },
  team: [
    { userId: 'u-imane', name: 'Imane', objective: 224000, reservations: 18, sales: 190000, seats: 30, cancelled: 0, collected: 188400, avgBasket: 10555 },
    { userId: 'u-yassine', name: 'Yassine', objective: 200000, reservations: 21, sales: 150000, seats: 28, cancelled: 1, collected: 142700, avgBasket: 7140 },
  ],
};

export const kpisAgent: KpisResponse = {
  period: 'month',
  from: '2026-11-01',
  to: '2026-11-17',
  role: 'agent',
  scope: 'me',
  // Agent: the series and sources of their own dossiers only.
  series: series.map((p) => ({ ...p, revenue: Math.round(p.revenue * 0.45), collected: Math.round(p.collected * 0.45), newDossiers: Math.min(p.newDossiers, 2), reservations: Math.min(p.reservations, 1) })),
  sources: [
    { source: 'chat', dossiers: 10, reservations: 9, revenue: 92000 },
    { source: 'site', dossiers: 8, reservations: 7, revenue: 70000 },
    { source: 'quote', dossiers: 4, reservations: 2, revenue: 28000 },
  ],
  previous: { from: '2026-10-15', to: '2026-10-31', reservations: 18, sales: 200000, seats: 31, cancelled: 0, collected: 160000, avgBasket: 11111 },
  variation: { sales: -5, collected: 18, reservations: 0, seats: -3 },
  mine: { reservations: 18, sales: 190000, seats: 30, cancelled: 0, collected: 188400, avgBasket: 10555, objective: 224000, receivables: { remaining: 37000, overdue: 0, overdueCount: 0 }, prospects: 4 },
};

export const kpisAccounting: KpisResponse = {
  period: 'month',
  from: '2026-11-01',
  to: '2026-11-17',
  role: 'accounting',
  scope: 'agency',
  ...insights,
  treasury: { collected: 412600, byMethod: { cash: 120400, transfer: 252200 }, receivables },
};

export const analytics: AnalyticsSummary = {
  from: '2026-10-18T00:00:00.000Z',
  to: '2026-11-17T00:00:00.000Z',
  kpis: { sessions: 4820, abandons: 148, conversion: 0.0095, confirmed: 46 },
  previous: { sessions: 4085 },
  funnel: [
    { key: 'visit', label: 'Visites', value: 4820 },
    { key: 'view', label: 'Ont consulté un voyage', value: 1960 },
    { key: 'open', label: 'Ont ouvert la réservation', value: 212 },
    { key: 'details', label: 'Ont saisi les voyageurs', value: 98 },
    { key: 'request', label: 'Ont envoyé une demande', value: 64 },
  ],
  sources: [
    { source: 'instagram', medium: 'social', sessions: 1830, requests: 20, conversion: 0.011 },
    { source: 'google', medium: 'organic', sessions: 1300, requests: 18, conversion: 0.014 },
  ],
  packages: [
    { packageId: 'pkg-istanbul', title: 'Séjour à Istanbul 8J/7N', views: 1120, opens: 80, requests: 35, confirmed: 31, revenue: 433380 },
    { packageId: 'pkg-thai', title: 'Grand Tour de Thaïlande', views: 410, opens: 9, requests: 2, confirmed: 0, revenue: 0 },
  ],
};

export const passportJournal: AuditEntry[] = [
  { id: 'a1', at: '2026-11-17T10:51:00.000Z', userId: 'u-imane', userName: 'Imane', collection: 'reservations', documentId: DOSSIER_ID, action: 'passport_viewed', message: 'Passeport de Karim Benali consulté' },
];

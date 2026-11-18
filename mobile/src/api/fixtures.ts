import type {
  DepartureDetail,
  Device,
  DossierDetail,
  DossierSummary,
  Finance,
  InboxItem,
  PipelineCounts,
  ProspectDetail,
  PushPref,
  SearchResult,
  SessionUser,
  TodayResponse,
  UpcomingDeparture,
} from './types';

/**
 * Realistic answers of the mobile API v1, written from API_CONTRACT.md and the mockups (names,
 * amounts and dates of the canvas, "aujourd'hui" = mardi 17 novembre 2026). Used by the screen
 * tests and by the mock transport (EXPO_PUBLIC_API_URL=mock).
 */

export const USERS: Record<'admin' | 'agent' | 'accounting', SessionUser> = {
  admin: { id: 'u-saad', name: 'Saad', email: 'saad@followmetravel.ma', roles: ['admin'] },
  agent: { id: 'u-imane', name: 'Imane', email: 'imane@followmetravel.ma', roles: ['agent'] },
  accounting: { id: 'u-yassine', name: 'Yassine', email: 'yassine@followmetravel.ma', roles: ['accounting'] },
};

const OMRA = 'pkg-omra-nov';
const ISTANBUL = 'pkg-istanbul';

export const todayAgency: TodayResponse = {
  generatedAt: '2026-11-17T09:30:00.000Z',
  scope: 'agency',
  kpis: { collectedMonth: 412600, collectedToday: 18400, monthTarget: 600000, deltaPrevMonthPct: 12, newProspects: 5, newReservations: 3, seatsSoldMonth: 64 },
  mine: { objective: 224000, achieved: 188400 },
  todo: [
    { kind: 'new_reservations', count: 8, reservations: 3, prospects: 5, label: '3 réservations et 5 prospects', target: { screen: 'dossiers', params: { filter: 'new' } } },
    { kind: 'overdue_payments', count: 2, amount: 13900, target: { screen: 'dossiers', params: { filter: 'overdue' } } },
    { kind: 'agent_replies', count: 4, target: { screen: 'approvals' } },
    { kind: 'missing_passports', count: 3, target: { screen: 'departure', params: { packageId: OMRA, from: '2026-11-25' } } },
    { kind: 'posts_to_approve', count: 1, target: { screen: 'approvals', params: { tab: 'posts' } } },
    { kind: 'requests_to_approve', count: 1, target: { screen: 'approvals', params: { tab: 'requests' } } },
  ],
  departures: [
    { packageId: OMRA, title: 'Omra Novembre', from: '2026-11-25', to: '2026-12-09', sold: 41, capacity: 45, missingPassports: 3, unpaidBalances: 2, daysLeft: 8, guaranteed: false },
    { packageId: ISTANBUL, title: 'Séjour à Istanbul 8J/7N', from: '2026-12-05', to: '2026-12-12', sold: 18, capacity: 20, missingPassports: 1, unpaidBalances: 1, daysLeft: 18, guaranteed: true },
  ],
  settings: { transferReceiptRequiredAbove: 5000, discountCeilingPercent: null, monthlyTarget: null },
};

export const todayMe: TodayResponse = {
  ...todayAgency,
  scope: 'me',
  kpis: { ...todayAgency.kpis, collectedMonth: null, monthTarget: null, deltaPrevMonthPct: null, collectedToday: null, newProspects: 2, newReservations: 1 },
  mine: { objective: 224000, achieved: 188400 },
  todo: todayAgency.todo.filter((i) => i.kind !== 'posts_to_approve' && i.kind !== 'requests_to_approve').map((i) => (i.kind === 'new_reservations' ? { ...i, count: 1, reservations: 1, prospects: 0, label: '1 réservation' } : i)),
  settings: { transferReceiptRequiredAbove: 5000, discountCeilingPercent: 5, monthlyTarget: 224000 },
};

/** Accounting: the agency's takings, never the target (API matrix « Encaissements, retards »). */
export const todayAccounting: TodayResponse = {
  ...todayAgency,
  scope: 'agency',
  kpis: { ...todayAgency.kpis, monthTarget: null },
  mine: null,
  todo: todayAgency.todo.filter((i) => i.kind === 'overdue_payments' || i.kind === 'new_reservations'),
  settings: { transferReceiptRequiredAbove: 5000, discountCeilingPercent: 0, monthlyTarget: null },
};

export const todayEmpty: TodayResponse = {
  generatedAt: '2026-11-17T09:30:00.000Z',
  scope: 'agency',
  kpis: { collectedMonth: 0, collectedToday: 0, monthTarget: null, deltaPrevMonthPct: null, newProspects: 0, newReservations: 0, seatsSoldMonth: 0 },
  mine: { objective: null, achieved: 0 },
  todo: [],
  departures: [],
};

export const counts: PipelineCounts = { prospect: 5, quote: 4, reserved: 3, confirmed: 12, paid: 31, travelling: 6, completed: 67, cancelled: 2, lost: 9 };
export const countsEmpty: PipelineCounts = { prospect: 0, quote: 0, reserved: 0, confirmed: 0, paid: 0, travelling: 0, completed: 0, cancelled: 0, lost: 0 };

const summary = (s: Partial<DossierSummary> & Pick<DossierSummary, 'id' | 'clientName' | 'title' | 'stage'>): DossierSummary => ({
  kind: 'reservation',
  ref: null,
  phone: null,
  dateFrom: null,
  pax: 1,
  total: 0,
  paid: 0,
  status: 'pending',
  isNew: false,
  overdue: false,
  assignedTo: null,
  source: 'site',
  updatedAt: '2026-11-17T09:00:00.000Z',
  ...s,
});

export const DOSSIER_ID = 'res-k4pz';

export const dossierList: DossierSummary[] = [
  summary({ id: 'pr-leila', kind: 'prospect', clientName: 'Leïla Mansouri', title: 'Devis sur mesure · Thaïlande', stage: 'prospect', pax: 4, total: 60000, isNew: true, source: 'quote', phone: '+212661234567', status: 'new' }),
  summary({ id: 'pr-youssef', kind: 'prospect', clientName: 'Youssef El Omari', title: 'Omra Novembre', stage: 'prospect', pax: 4, total: 108000, isNew: true, source: 'whatsapp', phone: '+212670112233', status: 'new', assignedTo: 'u-imane' }),
  summary({ id: 'pr-chat', kind: 'prospect', clientName: 'Visiteur du chat', title: 'Istanbul 12 déc.', stage: 'prospect', pax: 2, total: 0, source: 'chat', status: 'new' }),
  summary({ id: DOSSIER_ID, ref: 'FMT-20261117-K4PZ', clientName: 'Nadia Benali', phone: '+212612345618', title: 'Istanbul 8J/7N', dateFrom: '2026-12-05', pax: 2, total: 13980, paid: 4000, stage: 'confirmed', status: 'confirmed', source: 'chat', assignedTo: 'u-imane', updatedAt: '2026-11-17T10:42:00.000Z' }),
  summary({ id: 'res-salma', ref: 'FMT-20261117-S7QA', clientName: 'Salma Kettani', phone: '+212622334455', title: 'Istanbul 8J/7N', dateFrom: '2026-12-12', pax: 1, total: 6990, paid: 0, stage: 'reserved', isNew: true, source: 'site', updatedAt: '2026-11-17T09:08:00.000Z' }),
  summary({ id: 'res-karim', ref: 'FMT-20261020-B2NN', clientName: 'Karim Bennis', phone: '+212655443322', title: 'Omra Janvier', dateFrom: '2027-01-18', pax: 2, total: 74000, paid: 37000, stage: 'confirmed', status: 'confirmed', overdue: true, source: 'manual', assignedTo: 'u-imane', updatedAt: '2026-11-16T15:00:00.000Z' }),
  summary({ id: 'res-hind', ref: 'FMT-20261002-H8RT', clientName: 'Hind Rahmouni', phone: '+212698765432', title: 'Omra Novembre', dateFrom: '2026-11-25', pax: 2, total: 54000, paid: 54000, stage: 'paid', status: 'paid', source: 'whatsapp', updatedAt: '2026-11-15T11:00:00.000Z' }),
];

export const finance: Finance = {
  reservationId: DOSSIER_ID,
  total: 13980,
  paid: 4000,
  remaining: 9980,
  overdue: 0,
  custom: false,
  mismatch: false,
  next: { id: 'balance', label: 'Solde', dueDate: '2026-11-20', amount: 9980, paid: 0, remaining: 9980, status: 'upcoming', daysToDue: 3 },
  installments: [
    { id: 'deposit', label: 'Acompte 30 %', dueDate: '2026-11-17', amount: 4000, paid: 4000, remaining: 0, status: 'paid', daysToDue: 0 },
    { id: 'balance', label: 'Solde', dueDate: '2026-11-20', amount: 9980, paid: 0, remaining: 9980, status: 'upcoming', daysToDue: 3 },
  ],
  travel: { travelStart: '2026-12-05', travelEnd: '2026-12-12' },
  payments: [{ id: 'pay-1', amount: 4000, method: 'cash', date: '2026-11-17', by: 'Saad', clientRef: '7f1c2d4e-1111-4abc-8def-0123456789ab', receiptFileId: null }],
};

export const dossierDetail: DossierDetail = {
  summary: dossierList[3],
  reservation: {
    packageId: ISTANBUL,
    packageTitle: 'Séjour à Istanbul 8J/7N',
    category: 'Premium',
    hotels: [{ hotelId: 'h-golden', name: 'Golden Age 5★', rooms: [{ type: 'Double', qty: 1 }] }],
    dateFrom: '05/12',
    dateTo: '12/12',
    travelStart: '2026-12-05',
    travelEnd: '2026-12-12',
    totalPax: 2,
    participants: 2,
    supplements: [],
    status: 'confirmed',
    priceVerified: true,
    assignedTo: 'u-imane',
    validation: { sentAt: '2026-11-17T10:31:00.000Z', openedAt: null, validatedAt: null, cgvAcceptedAt: null },
  },
  finance,
  travelers: [
    { id: 't1', fullName: 'Nadia Benali', type: 'adult', passport: { masked: 'VX•••••42', expiry: '2031-03-01', valid: true, reason: null } },
    { id: 't2', fullName: 'Karim Benali', type: 'adult', passport: { masked: null, expiry: null, valid: false, reason: null } },
  ],
  documents: { expected: 8, received: 5 },
  timeline: [
    { stage: 'prospect', at: '2026-11-17T10:20:00.000Z' },
    { stage: 'reserved', at: '2026-11-17T10:30:00.000Z' },
    { stage: 'confirmed', at: '2026-11-17T10:42:00.000Z' },
  ],
  activity: [
    { at: '2026-11-17T10:42:00.000Z', who: 'Saad', message: 'Acompte 4 000 DH encaissé' },
    { at: '2026-11-17T10:30:00.000Z', who: null, message: 'Réservation via le chat du site' },
  ],
  clientId: 'c-nadia',
  omraAlert: null,
};

export const prospectDetail: ProspectDetail = {
  id: 'pr-leila',
  name: 'Leïla Mansouri',
  phone: '+212661234567',
  email: 'leila.m@example.ma',
  source: 'quote',
  request: { destination: 'Thaïlande', dates: 'Février 2027', pax: 4, budget: '60000', message: 'Voyage en famille, plages et Bangkok.' },
  createdAt: '2026-11-16T18:10:00.000Z',
  isNew: true,
  assignedTo: null,
  callbackAt: null,
  lost: null,
  quotes: [],
  notes: [{ at: '2026-11-16', source: 'Formulaire devis', author: null, text: 'Enfants de 6 et 9 ans.' }],
  suggestions: [{ packageId: 'pkg-thai', title: 'Thaïlande 10J/9N', nextDeparture: '2027-02-08', fromPrice: 14900 }],
};

export const upcoming: UpcomingDeparture[] = [
  { packageId: OMRA, title: 'Omra Novembre', durationLabel: '15 jours', from: '25/11', to: '09/12', start: '2026-11-25', end: '2026-12-09', capacity: 45, remaining: 4, guaranteed: false, closed: false },
  { packageId: ISTANBUL, title: 'Séjour à Istanbul 8J/7N', durationLabel: '8J/7N', from: '05/12', to: '12/12', start: '2026-12-05', end: '2026-12-12', capacity: 20, remaining: 2, guaranteed: true, closed: false },
  { packageId: 'pkg-omra-jan', title: 'Omra Janvier', durationLabel: '13 jours', from: '18/01', to: '30/01', start: '2027-01-18', end: '2027-01-30', capacity: 40, remaining: 28, guaranteed: false, closed: false },
];

export const departureDetail: DepartureDetail = {
  title: 'Omra Novembre',
  daysLeft: 8,
  remaining: 4,
  inCatalogue: true,
  from: '2026-11-25',
  to: '2026-12-09',
  sold: 41,
  capacity: 45,
  closed: false,
  guaranteed: false,
  travelers: [
    { dossierId: 'res-hind', name: 'Hind Rahmouni', passportOk: true, balanceDue: 0 },
    { dossierId: 'res-karim', name: 'Karim Bennis', passportOk: false, balanceDue: 37000 },
    { dossierId: DOSSIER_ID, name: 'Nadia Benali', passportOk: false, balanceDue: 9980 },
  ],
  missingPassports: 3,
  unpaidBalances: 2,
};

export const searchResult: SearchResult = {
  clients: [
    { id: 'c-nadia', name: 'Nadia Benali', phone: '+212612345618' },
    { id: 'c-karim', name: 'Karim Benali', phone: null },
  ],
  dossiers: [dossierList[3]],
  packages: [{ id: ISTANBUL, title: 'Séjour à Istanbul 8J/7N' }],
};

export const inbox: InboxItem[] = [
  { id: 'n1', type: 'reservation_new', title: 'Nouvelle réservation · Salma Kettani', body: 'Istanbul 12 déc. · via le chat du site', url: 'fmtagence://dossier/res-salma', createdAt: '2026-11-17T09:21:00.000Z', readAt: null },
  { id: 'n2', type: 'wa_sla_breach', title: 'Hind Rahmouni attend depuis 30 min', body: 'WhatsApp · conseiller demandé', url: 'fmtagence://messages/conv-hind', createdAt: '2026-11-17T09:18:00.000Z', readAt: null },
  { id: 'n3', type: 'payment_recorded', title: 'Paiement reçu · 9 980 DH', body: 'Nadia Benali · dossier soldé', url: `fmtagence://dossier/${DOSSIER_ID}`, createdAt: '2026-11-17T11:02:00.000Z', readAt: null },
  { id: 'n4', type: 'reservation_validated', title: 'Visa Omra accepté · 6 pèlerins', body: 'Omra Novembre · départ le 25/11', url: `fmtagence://departures/${OMRA}`, createdAt: '2026-11-17T08:40:00.000Z', readAt: '2026-11-17T08:50:00.000Z' },
  { id: 'n5', type: 'social_post_pending', title: 'Post Instagram à approuver', body: 'Omra Novembre · Dernières places', url: 'fmtagence://approvals', createdAt: '2026-11-16T17:20:00.000Z', readAt: '2026-11-16T18:00:00.000Z' },
  { id: 'n6', type: 'approval_requested', title: 'Remise à valider · 8 %', body: 'Demandée par Imane', url: 'fmtagence://approvals', createdAt: '2026-11-16T16:00:00.000Z', readAt: '2026-11-16T16:30:00.000Z' },
];

export const devices: Device[] = [
  { id: 'dev-iphone', name: 'iPhone de Saad', platform: 'ios', model: 'iPhone15,2', appVersion: '1.0.0', lastSeenAt: '2026-11-17T09:30:00.000Z', current: true },
  { id: 'dev-ipad', name: "iPad de l'agence", platform: 'ios', model: 'iPad13,1', appVersion: '1.0.0', lastSeenAt: '2026-11-16T17:40:00.000Z', current: false },
];

export const pushPrefs: PushPref[] = [
  { event: 'reservation_new', label: 'Nouvelle réservation', description: '', group: 'Réservations', status: 'live', scoped: true, enabled: true, scope: 'all', isDefault: true },
  { event: 'payment_recorded', label: 'Paiement enregistré', description: '', group: 'Paiements', status: 'live', scoped: true, enabled: true, scope: 'all', isDefault: true },
  { event: 'client_message', label: "Message d'un client", description: '', group: 'Clients', status: 'live', scoped: true, enabled: true, scope: 'mine', isDefault: false },
  { event: 'social_post_pending', label: 'Post à valider', description: '', group: 'Réseaux', status: 'live', scoped: false, enabled: false, scope: 'all', isDefault: false },
];

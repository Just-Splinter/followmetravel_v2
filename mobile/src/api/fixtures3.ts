import { DOSSIER_ID } from './fixtures';
import type { TripTraveler, ActiveTrip, CashDay, CatalogueItem, Credit, Incident, OmraProgram, PilgrimsResponse, Profitability, Rooming, ShareResult, TeamOverview, TripDetail, TripReturn } from './types';

/** Lots 3 and 4 answers (API_CONTRACT_LOT3-4.md), with the mockups' names and figures. */

export const OMRA_ID = 'omra-1448';

export const omraProgram: OmraProgram = {
  id: OMRA_ID,
  title: 'Omra Novembre',
  hijriYear: '1448',
  status: 'published',
  lastSeats: false,
  departures: [{ id: 'd1', from: '2026-11-25', to: '2026-12-09', sold: 41, capacity: 45 }],
  formulas: [
    { id: 'f-eco', tierLabel: 'Économique', makkah: 'Emaar Al Diwan', madinah: 'Emaar Taiba', prices: { quad: 14700, triple: 16200, double: 18900, single: 0 }, sold: 14, closed: false },
    { id: 'f-mid', tierLabel: 'Intermédiaire', makkah: 'Emaar Al Manar', madinah: 'Emaar Taiba', prices: { quad: 16000, triple: 17500, double: 20900, single: 0 }, sold: 17, closed: false },
    { id: 'f-tour', tierLabel: 'Touristique', makkah: 'Al Shohada', madinah: 'Emaar Royal', prices: { quad: 18900, triple: 0, double: 24900, single: 0 }, sold: 10, closed: true },
  ],
};

export const pilgrims: PilgrimsResponse = {
  summary: { total: 41, visaAccepted: 38, visaPending: 3, visaRefused: 0, vaccineMissing: 2, photoMissing: 1, passportMissing: 3 },
  pilgrims: [
    { dossierId: 'res-omra-1', travelerId: 't1', name: 'Youssef El Omari', passportOk: true, steps: { photo: { status: 'received' }, visa: { status: 'submitted', submittedAt: '2026-11-12' }, vaccine: { status: 'missing' }, briefing: { status: 'invited', at: '2026-11-22T10:00:00.000Z' } }, balanceDue: 0 },
    { dossierId: 'res-omra-1', travelerId: 't2', name: 'Khadija El Omari', passportOk: true, steps: { photo: { status: 'received' }, visa: { status: 'accepted', decidedAt: '2026-11-14' }, vaccine: { status: 'received', fileId: 'f-vaccine-t2' }, briefing: { status: 'attended' } }, balanceDue: 0 },
    { dossierId: 'res-karim', travelerId: '0', name: 'Karim Bennis', passportOk: false, steps: { photo: { status: 'missing' }, visa: { status: 'todo' }, vaccine: { status: 'missing' } }, balanceDue: 37000 },
  ],
};

export const activeTrips: ActiveTrip[] = [
  { packageId: 'pkg-omra-nov', from: '2026-11-15', to: '2026-11-29', title: 'Omra Novembre', day: 3, nights: 14, travelers: 41, openIncidents: 1 },
  { packageId: 'pkg-istanbul', from: '2026-11-16', to: '2026-11-23', title: 'Séjour à Istanbul 8J/7N', day: 1, nights: 7, travelers: 20, openIncidents: 0 },
];

export const tripDetail: TripDetail = {
  packageId: 'pkg-omra-nov',
  from: '2026-11-15',
  to: '2026-11-29',
  title: 'Omra Novembre',
  day: 3,
  nights: 14,
  currentStay: { city: 'makkah', hotel: 'Emaar Al Manar', from: '2026-11-15', to: '2026-11-23' },
  flights: [
    { number: 'AT 252', route: 'CMN → JED', date: '2026-11-15', dep: '02:35', arr: '10:45' },
    { number: 'AT 253', route: 'MED → CMN', date: '2026-11-29', dep: '14:20', arr: '19:05' },
  ],
  stays: [
    { city: 'makkah', hotel: 'Emaar Al Manar', hotelId: 'h-emaar', from: '2026-11-15', to: '2026-11-23', address: 'Ibrahim Al Khalil St, Makkah', phone: '+966125555555', stars: 4, current: true },
    { city: 'madinah', hotel: 'Pullman Zamzam Madinah', hotelId: null, from: '2026-11-23', to: '2026-11-29', address: null, phone: null, stars: null, current: false },
  ],
  guide: { name: 'Abdelhak', phone: '+966500000000' },
  emergency: [
    { label: 'Agence Follow Me Travel', phone: '+212522000000' },
    { label: 'Accompagnateur Abdelhak', phone: '+966500000000' },
  ],
  rooms: [{ hotel: 'Emaar Al Manar', type: 'quad', names: ['Youssef El Omari', 'Khadija El Omari'] }],
  rollCalls: [{ id: 'rc1', at: '2026-11-17T07:30:00.000Z', present: 39, absent: ['Hassan Bennani', 'Khadija Bennani'], by: 'Abdelhak' }],
  travelers: 41,
};

/** GET /v1/mobile/trips/:packageId/:from/travelers (the morning roll call). */
export const tripTravelers: TripTraveler[] = [
  { dossierId: 'res-omra-1', travelerId: 't1', name: 'Youssef El Omari', phone: '+212612345601' },
  { dossierId: 'res-omra-1', travelerId: 't2', name: 'Khadija El Omari', phone: null },
  { dossierId: 'res-karim', travelerId: '0', name: 'Karim Bennis', phone: '+212612345603' },
  { dossierId: DOSSIER_ID, travelerId: 't1', name: 'Nadia Benali', phone: '+212612345618' },
];

export const incidents: Incident[] = [
  { id: 'inc-1', kind: 'flight_delay', title: 'Vol AT 249 retardé de 2 h', detail: 'Nouveau départ 14:30 au lieu de 12:30.', travelerIds: [], status: 'open', note: null, by: 'Saad', createdAt: '2026-11-17T09:48:00.000Z', updatedAt: '2026-11-17T09:48:00.000Z' },
  { id: 'inc-2', kind: 'health', title: 'Malaise léger · Makkah', detail: 'Vu par un médecin, repos.', travelerIds: ['res-omra-1:t1'], status: 'closed', note: 'Rétabli', by: 'Abdelhak', createdAt: '2026-11-16T20:00:00.000Z', updatedAt: '2026-11-17T08:00:00.000Z' },
];

export const tripReturn: TripReturn = {
  reviewRequests: { sent: 20, reviews: 9, average: 4.8, writeUrl: null },
  recentReviews: [
    { id: 'rv1', author: 'Nadia B.', rating: 5, text: 'Organisation parfaite, hôtel très bien placé.', at: '2026-11-16T10:00:00.000Z', replied: null, url: 'https://example.invalid/reviews' },
    { id: 'rv2', author: 'Hind R.', rating: 3, text: 'Bon séjour, mais ma valise a mis deux jours à arriver.', at: '2026-11-16T12:00:00.000Z', replied: null, url: 'https://example.invalid/reviews' },
  ],
  suggestions: [{ packageId: 'pkg-thai', title: 'Grand Tour de Thaïlande', nextDeparture: '2027-02-14', fromPrice: 14900 }],
};

export const catalogue: CatalogueItem[] = [
  { id: 'pkg-istanbul', title: 'Séjour à Istanbul 8J/7N', kind: 'package', status: 'published', lastSeats: true, fromPrice: 6990, nextDeparture: { from: '2026-12-05', sold: 18, capacity: 20, closed: false }, views30d: 1120, sales30d: 31 },
  { id: OMRA_ID, title: 'Omra Novembre', kind: 'omra', status: 'published', lastSeats: false, fromPrice: 14700, nextDeparture: { from: '2026-11-25', sold: 41, capacity: 45, closed: false }, views30d: 640, sales30d: 9 },
  { id: 'pkg-thai', title: 'Grand Tour de Thaïlande', kind: 'package', status: 'draft', lastSeats: false, fromPrice: 0, nextDeparture: null, views30d: 410, sales30d: 0 },
];

export const share: ShareResult = { code: 'ab12', url: 'https://example.invalid/go/ab12', text: 'Il reste 2 places pour Istanbul le 5 décembre.', imageUrl: null };

export const rooming: Rooming = {
  saved: false,
  hotels: [
    {
      name: 'Fairmont 5★',
      city: 'Makkah',
      rooms: [
        { type: 'quad', travelers: [{ dossierId: 'res-omra-1', travelerId: 't1', name: 'Youssef El Omari' }, { dossierId: 'res-omra-1', travelerId: 't2', name: 'Khadija El Omari' }] },
        { type: 'double', travelers: [{ dossierId: 'res-karim', travelerId: '0', name: 'Karim Bennis' }] },
      ],
    },
  ],
  unassigned: [{ dossierId: DOSSIER_ID, travelerId: 't1', name: 'Nadia Benali' }],
};

export const cashDay: CashDay = {
  date: '2026-11-17',
  userId: null,
  byMethod: { cash: 3200, transfer: 13980, card: 1220, cheque: 0 },
  collected: 18400,
  creditsApplied: 0,
  payments: [
    { id: 'p1', dossierId: DOSSIER_ID, ref: 'FMT-20261117-K4PZ', client: 'Nadia Benali', amount: 9980, method: 'transfer', date: '2026-11-17', by: 'Imane', at: '2026-11-17T11:02:00.000Z' },
    { id: 'p2', dossierId: 'res-salma', ref: 'FMT-20261117-S7QA', client: 'Salma Kettani', amount: 3200, method: 'cash', date: '2026-11-17', by: 'Yassine', at: '2026-11-17T09:15:00.000Z' },
  ],
  expenses: [{ id: 'e1', kind: 'expense', label: 'Timbres fiscaux · visas', amount: 1220, method: 'cash', receiptFileId: 'f-ticket', dossierId: null, by: 'Yassine', at: '2026-11-17T10:00:00.000Z' }],
  expectedCash: 1980,
  countedCash: null,
  gap: null,
  closedAt: null,
  closedBy: null,
  refundsDue: [{ dossierId: 'res-cancel', ref: 'FMT-20261101-AB12', client: 'Omar Tazi', amount: 2800, cancelledAt: '2026-11-15T10:00:00.000Z' }],
};

export const credits: Credit[] = [
  { id: 'cr1', number: 'AV-2026-0002', dossierId: 'res-cancel', client: 'Omar Tazi', email: null, amount: 4000, used: 0, remaining: 4000, expiresAt: '2027-11-15', status: 'open', usedAt: null, createdAt: '2026-11-15T10:00:00.000Z' },
];

export const profitability: Profitability = {
  totals: { revenue: 1165820, costs: 978300, margin: 187520, marginPct: 16 },
  departures: [
    { packageId: 'pkg-omra-nov', title: 'Omra Novembre', from: '2026-11-25', sold: 41, capacity: 45, revenue: 1040000, costs: 884000, margin: 156000, marginPct: 15, breakEvenSeats: 35, daysLeft: 8 },
    { packageId: 'pkg-omra-jan', title: 'Omra Janvier', from: '2027-01-18', sold: 12, capacity: 40, revenue: 324000, costs: 382000, margin: -58000, marginPct: -18, breakEvenSeats: 31, daysLeft: 62 },
  ],
  cashflow30d: { toCollect: 96400, toPay: 222000, suppliers: [{ name: 'Royal Air Maroc', label: 'Billets Omra', amount: 180000, dueDate: '2026-11-20', departure: 'Omra Novembre' }] },
};

export const team: TeamOverview = {
  members: [
    { userId: 'u-imane', name: 'Imane', role: 'agent', dossiers: 18, revenue: 188400, firstResponseMedianMin: 6, prospectsWonPct: 34, objective: 224000, achieved: 188400 },
    { userId: 'u-yassine', name: 'Yassine', role: 'agent', dossiers: 21, revenue: 142700, firstResponseMedianMin: 14, prospectsWonPct: 26, objective: 200000, achieved: 142700 },
  ],
  agent: { conversations: 214, firstResponseMedianSec: 8, resolvedWithoutHumanPct: 58, revenueAttributed: 81500 },
  waiting: [{ conversationId: 'conv-hind', client: 'Hind Rahmouni', sinceMin: 34, assignedTo: 'u-imane' }],
  recentActions: [{ at: '2026-11-17T11:02:00.000Z', who: 'Imane', message: 'Encaissement 9 980 DH · Benali' }],
};

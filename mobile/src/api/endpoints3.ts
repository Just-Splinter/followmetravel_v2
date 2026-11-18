import { api, qs } from './client';
import type {
  ActiveTrip,
  BroadcastResult,
  CashDay,
  CatalogueFilter,
  CatalogueItem,
  Credit,
  Incident,
  IncidentKind,
  OmraProgram,
  TripTraveler,
  PilgrimsResponse,
  PilgrimStep,
  PilgrimStepResult,
  Profitability,
  Rooming,
  RoomKind,
  ShareResult,
  TeamOverview,
  TripDetail,
  TripReturn,
} from './types';

const enc = encodeURIComponent;
const trip = (packageId: string, from: string) => `/v1/mobile/trips/${enc(packageId)}/${enc(from)}`;
const dep = (packageId: string, from: string) => `/v1/mobile/departures/${enc(packageId)}/${enc(from)}`;

/** Lots 3 and 4 (api/src/mobile/lot3.controller.ts, lot4.controller.ts). */
export const endpoints3 = {
  // Omra
  omra: (programId: string) => api.get<OmraProgram>(`/v1/mobile/omra/${enc(programId)}`),
  patchOmra: (programId: string, body: { status?: 'published' | 'draft'; lastSeats?: boolean }) => api.patch<OmraProgram>(`/v1/mobile/omra/${enc(programId)}`, body),
  patchFormula: (programId: string, formulaId: string, body: { closed?: boolean; prices?: Partial<Record<RoomKind, number>>; confirm?: boolean }) =>
    api.patch<OmraProgram>(`/v1/mobile/omra/${enc(programId)}/formulas/${enc(formulaId)}`, body),
  pilgrims: (programId: string, from: string) => api.get<PilgrimsResponse>(`/v1/mobile/omra/${enc(programId)}/departures/${enc(from)}/pilgrims`),
  pilgrimStep: (dossierId: string, travelerId: string, body: { step: PilgrimStep; status: string; at?: string; fileId?: string; note?: string }) =>
    api.patch<PilgrimStepResult>(`/v1/mobile/dossiers/${enc(dossierId)}/travelers/${enc(travelerId)}/omra`, body),

  // trips
  activeTrips: () => api.get<ActiveTrip[]>('/v1/mobile/trips/active'),
  trip: (packageId: string, from: string) => api.get<TripDetail>(trip(packageId, from)),
  setGuide: (packageId: string, from: string, body: { name: string; phone: string }) => api.put<unknown>(`${trip(packageId, from)}/guide`, body),
  /** The departure's travellers for the morning roll call. */
  tripTravelers: (packageId: string, from: string) => api.get<TripTraveler[]>(`${trip(packageId, from)}/travelers`),
  rollCall: (packageId: string, from: string, absent: string[]) => api.post<unknown>(`${trip(packageId, from)}/roll-calls`, { absent }),
  incidents: (packageId: string, from: string) => api.get<Incident[]>(`${trip(packageId, from)}/incidents`),
  createIncident: (packageId: string, from: string, body: { kind: IncidentKind; title: string; detail: string; travelerIds?: string[] }) => api.post<Incident>(`${trip(packageId, from)}/incidents`, body),
  updateIncident: (packageId: string, from: string, id: string, body: { status: Incident['status']; note?: string }) => api.patch<Incident>(`${trip(packageId, from)}/incidents/${enc(id)}`, body),
  broadcast: (packageId: string, from: string, body: { templateName: string; language?: string; variables?: Record<string, string>; dryRun: boolean }) => api.post<BroadcastResult>(`${trip(packageId, from)}/broadcast`, body),
  tripReturn: (packageId: string, from: string) => api.get<TripReturn>(`${trip(packageId, from)}/return`),
  offer: (packageId: string, from: string, body: { packageId: string; templateName: string; language?: string; variables?: Record<string, string>; dryRun: boolean }) => api.post<BroadcastResult>(`${trip(packageId, from)}/offer`, body),

  // catalogue
  catalogue: (filter?: CatalogueFilter | null) => api.get<CatalogueItem[]>(`/v1/mobile/catalogue${qs({ filter })}`),
  patchCatalogue: (id: string, body: { status?: 'published' | 'draft'; lastSeats?: boolean }) => api.patch<CatalogueItem>(`/v1/mobile/catalogue/${enc(id)}`, body),
  setPrice: (id: string, body: { newFromPrice?: number; percent?: number; amount?: number; confirm: true }) => api.post<{ id: string; before: number; after: number }>(`/v1/mobile/catalogue/${enc(id)}/price`, body),
  share: (id: string, body: { departureFrom?: string; channel: 'whatsapp' | 'link' | 'story' }) => api.post<ShareResult>(`/v1/mobile/catalogue/${enc(id)}/share`, body),

  // rooming
  rooming: (packageId: string, from: string) => api.get<Rooming>(`${dep(packageId, from)}/rooming`),
  saveRooming: (packageId: string, from: string, hotels: Rooming['hotels']) => api.put<Rooming>(`${dep(packageId, from)}/rooming`, { hotels }),
  roomingExportPath: (packageId: string, from: string, format: 'pdf' | 'xlsx') => `${dep(packageId, from)}/rooming/export${qs({ format })}`,
  sendRooming: (packageId: string, from: string, body: { supplier: 'hotel' | 'airline'; email: string }) => api.post<unknown>(`${dep(packageId, from)}/rooming/send`, body),

  // lot 4: cash, accounting, profitability, team
  cash: (date: string, userId?: string | null) => api.get<CashDay>(`/v1/mobile/cash${qs({ date, userId })}`),
  addExpense: (body: { label: string; amount: number; method: string; receiptFileId: string | null; date: string }, clientRef: string) => api.post<unknown>('/v1/mobile/cash/expenses', body, { idempotencyKey: clientRef }),
  closeCash: (body: { date: string; countedCash: number; note?: string; userId?: string | null }) => api.post<CashDay>('/v1/mobile/cash/close', body),
  reopenCash: (body: { date: string; note: string; userId?: string | null }) => api.post<CashDay>('/v1/mobile/cash/reopen', body),
  refund: (reservationId: string, body: { method: string; date?: string }, clientRef: string) => api.post<unknown>(`/v1/mobile/cash/refunds/${enc(reservationId)}`, body, { idempotencyKey: clientRef }),
  /** Uses a credit note on a dossier (manager, accounting; idempotent; `id` = id or AV-number). */
  applyCredit: (id: string, reservationId: string, clientRef: string) => api.post<{ credit: Credit; payment?: unknown }>(`/v1/mobile/credits/${enc(id)}/apply`, { reservationId }, { idempotencyKey: clientRef }),
  credits: (status?: Credit['status']) => api.get<Credit[]>(`/v1/mobile/credits${qs({ status })}`),
  accountingExportPath: (month: string, format: 'xlsx' | 'csv') => `/v1/mobile/accounting/export${qs({ month, format })}`,
  profitability: (from?: string, to?: string) => api.get<Profitability>(`/v1/mobile/profitability${qs({ from, to })}`),
  team: (period = 'month') => api.get<TeamOverview>(`/v1/mobile/team${qs({ period })}`),
  reassign: (body: { kind: 'conversation' | 'dossier'; id: string; toUserId: string }) => api.post<unknown>('/v1/mobile/team/reassign', body),

  // private files (passport, receipts…): a 10-minute signed link, audited — never a stored URL
  fileUrl: (fileId: string, dossierId?: string) => api.get<{ url: string; expiresAt: string }>(`/v1/files/${enc(fileId)}/url${qs({ dossierId })}`),
};

export const keys3 = {
  omra: (id: string) => ['omra', id] as const,
  pilgrims: (id: string, from: string) => ['omra', id, 'pilgrims', from] as const,
  activeTrips: ['trips', 'active'] as const,
  trip: (p: string, f: string) => ['trips', p, f] as const,
  incidents: (p: string, f: string) => ['trips', p, f, 'incidents'] as const,
  tripTravelers: (p: string, f: string) => ['trips', p, f, 'travelers'] as const,
  tripReturn: (p: string, f: string) => ['trips', p, f, 'return'] as const,
  catalogue: (filter: string) => ['catalogue', filter] as const,
  catalogueAll: ['catalogue'] as const,
  rooming: (p: string, f: string) => ['rooming', p, f] as const,
  cash: (date: string, userId: string) => ['cash', date, userId] as const,
  cashAll: ['cash'] as const,
  credits: (status: string) => ['credits', status] as const,
  profitability: ['profitability'] as const,
  team: ['team'] as const,
};

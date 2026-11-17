import { api, qs, upload } from './client';
import type {
  DepartureDetail,
  Device,
  DeviceInfo,
  DossierDetail,
  DossierFilter,
  DossierPage,
  InboxPage,
  PaymentInput,
  PaymentResult,
  PipelineCounts,
  ProspectDetail,
  PushPref,
  SearchResult,
  Stage,
  TodayResponse,
  TokenResponse,
  UpcomingDeparture,
} from './types';

/** Every call of the Lot 1 contract, typed. Paths are those of API_CONTRACT.md. */
const enc = encodeURIComponent;

export const endpoints = {
  // auth
  signIn: (email: string, password: string, device: DeviceInfo) => api.post<TokenResponse>('/v1/account/sessions/token', { email, password, device }, { auth: false }),
  refreshToken: () => api.post<TokenResponse>('/v1/account/sessions/token/refresh'),
  signOut: () => api.del<void>('/v1/account/sessions/current'),
  devices: () => api.get<Device[]>('/v1/account/devices'),
  revokeDevice: (id: string) => api.del<void>(`/v1/account/devices/${enc(id)}`),

  // push
  registerPush: (deviceId: string, expoPushToken: string, locale: string) => api.post<void>('/v1/push/devices', { deviceId, expoPushToken, locale }),
  unregisterPush: (deviceId: string) => api.del<void>(`/v1/push/devices/${enc(deviceId)}`),
  /** Localised by the API (device language, or `lang`). */
  inbox: (cursor?: string | null, lang?: string) => api.get<InboxPage>(`/v1/push/inbox${qs({ cursor, lang })}`),
  markRead: (ids: string[] | 'all') => api.post<void>('/v1/push/inbox/read', { ids }),
  pushPrefs: () => api.get<{ events: PushPref[] }>('/v1/push/prefs'),
  savePushPrefs: (prefs: { event: string; enabled: boolean; scope: 'all' | 'mine' }[]) => api.put<{ events: PushPref[] }>('/v1/push/prefs', { prefs }),

  // today
  today: (scope: 'agency' | 'me') => api.get<TodayResponse>(`/v1/mobile/today${qs({ scope })}`),

  // pipeline
  pipelineCounts: (mine: boolean) => api.get<PipelineCounts>(`/v1/mobile/pipeline/counts${qs({ mine: mine ? 1 : 0 })}`),
  dossiers: (p: { stage?: Stage | null; filter?: DossierFilter | null; q?: string | null; cursor?: string | null; limit?: number }) =>
    api.get<DossierPage>(`/v1/mobile/dossiers${qs({ stage: p.stage, filter: p.filter, q: p.q, cursor: p.cursor, limit: p.limit ?? 30 })}`),
  dossier: (id: string) => api.get<DossierDetail>(`/v1/mobile/dossiers/${enc(id)}`),
  prospect: (id: string) => api.get<ProspectDetail>(`/v1/mobile/prospects/${enc(id)}`),
  reservationOpened: (id: string) => api.post<void>(`/v1/reservations/${enc(id)}/opened`),
  prospectOpened: (id: string) => api.post<void>(`/v1/mobile/prospects/${enc(id)}/opened`),

  // payments (idempotent)
  recordPayment: (reservationId: string, body: PaymentInput, clientRef: string) =>
    api.post<PaymentResult>(`/v1/reservations/${enc(reservationId)}/payments`, body, { idempotencyKey: clientRef }),
  uploadFile: (form: FormData) => upload<{ id: string }>('/v1/storage/files', form),

  // departures
  upcomingDepartures: (days = 60, limit = 20) => api.get<UpcomingDeparture[]>(`/v1/departures/upcoming${qs({ days, limit })}`),
  departure: (packageId: string, from: string) => api.get<DepartureDetail>(`/v1/mobile/departures/${enc(packageId)}/${enc(from)}`),
  closeDeparture: (packageId: string, from: string, closed: boolean) => api.post<DepartureDetail | void>(`/v1/mobile/departures/${enc(packageId)}/${enc(from)}/close`, { closed }),

  // search
  search: (q: string) => api.get<SearchResult>(`/v1/search${qs({ q })}`),
};

/** Query keys: one place, so invalidations target exactly what changed. */
export const keys = {
  today: (scope: string) => ['today', scope] as const,
  counts: (mine: boolean) => ['pipeline', 'counts', mine] as const,
  dossiers: (p: { stage?: string | null; filter?: string | null; q?: string | null }) => ['dossiers', 'list', p.stage ?? null, p.filter ?? null, p.q ?? null] as const,
  dossiersAll: ['dossiers'] as const,
  dossier: (id: string) => ['dossiers', 'detail', id] as const,
  prospect: (id: string) => ['prospects', id] as const,
  departures: ['departures', 'upcoming'] as const,
  departure: (packageId: string, from: string) => ['departures', 'detail', packageId, from] as const,
  inbox: ['inbox'] as const,
  pushPrefs: ['push', 'prefs'] as const,
  devices: ['devices'] as const,
  search: (q: string) => ['search', q] as const,
};

/** Freshness per screen (spec §7): Aujourd'hui 30 s, lists 30 s, dossier 15 s, departures 2 min. */
export const stale = {
  today: 30_000,
  counts: 30_000,
  dossiers: 30_000,
  dossier: 15_000,
  departures: 120_000,
  inbox: 30_000,
  devices: 60_000,
  search: 60_000,
  prefs: 5 * 60_000,
};

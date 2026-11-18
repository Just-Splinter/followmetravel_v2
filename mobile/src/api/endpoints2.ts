import { api, qs } from './client';
import type {
  AnalyticsSummary,
  ApprovalDecision,
  ApprovalItem,
  ApprovalsResponse,
  ApprovalTab,
  CancelPreview,
  ChangePreview,
  ChangeRequest,
  ChatOverview,
  DiscountPreview,
  PassportJournal,
  Finance,
  ClientDetail,
  ConsentKind,
  Consents,
  ConversationDetail,
  ConversationSummary,
  DiscountResult,
  DossierDocument,
  KpiPeriod,
  KpisResponse,
  ProspectDetail,
  ProspectInput,
  ProspectPatch,
  Quote,
  QuoteRequest,
  QuoteSendResult,
  Settlement,
  TravelerUpdate,
} from './types';

const enc = encodeURIComponent;

/** Lot 2 calls: api/src/mobile/mobile.controller.ts and the existing routes it builds on. */
export const endpoints2 = {
  // prospects
  createProspect: (body: ProspectInput) => api.post<ProspectDetail & { existing?: boolean }>('/v1/mobile/prospects', body),
  patchProspect: (id: string, body: ProspectPatch) => api.patch<ProspectDetail>(`/v1/mobile/prospects/${enc(id)}`, body),

  // quotes (the package options come from the public catalogue document)
  packageDocument: (packageId: string) => api.get<Record<string, unknown>>(`/v1/collections/products/documents/${enc(packageId)}`),
  createQuote: (body: QuoteRequest) => api.post<Quote>('/v1/quotes', body),
  quote: (id: string) => api.get<Quote>(`/v1/quotes/${enc(id)}`),
  sendQuote: (id: string, body: { channel: 'whatsapp' | 'email'; phone?: string; email?: string }) => api.post<QuoteSendResult>(`/v1/quotes/${enc(id)}/send`, body),

  // change / cancel / discount (server previews with dryRun)
  change: (id: string, body: ChangeRequest) => api.post<ChangePreview>(`/v1/reservations/${enc(id)}/change`, body),
  cancel: (id: string, body: { dryRun: boolean; reason?: string; settlement: Settlement; refundAmount?: number }) => api.post<CancelPreview>(`/v1/reservations/${enc(id)}/cancel`, body),
  discount: (id: string, body: { amount?: number; percent?: number; reason: string }) => api.post<DiscountResult>(`/v1/reservations/${enc(id)}/discount`, body),
  /** Server preview of a discount (ceiling of the role, approval needed, total after): nothing is written. */
  discountPreview: (id: string, body: { amount?: number; percent?: number }) => api.post<DiscountPreview>(`/v1/reservations/${enc(id)}/discount`, { dryRun: true, ...body }),
  /** Pending → confirmed, with the dashboard's follow-ups (409 already_confirmed / not_confirmable). */
  confirmReservation: (id: string) => api.post<{ id: string; status: 'confirmed'; confirmedAt: string; finance: Finance }>(`/v1/mobile/dossiers/${enc(id)}/confirm`),

  // approvals
  approvals: (tab: ApprovalTab) => api.get<ApprovalsResponse>(`/v1/mobile/approvals${qs({ tab })}`),
  decide: (item: Pick<ApprovalItem, 'kind' | 'id'>, decision: ApprovalDecision, text?: string) =>
    api.post<{ id: string; kind: string; status: string }>(`/v1/mobile/approvals/${enc(item.kind)}/${enc(item.id)}`, { decision, ...(text !== undefined ? { text } : {}) }),

  // documents
  documents: (dossierId: string) => api.get<DossierDocument[]>(`/v1/mobile/dossiers/${enc(dossierId)}/documents`),
  attachDocument: (dossierId: string, key: string, fileId: string) => api.post<DossierDocument[]>(`/v1/mobile/dossiers/${enc(dossierId)}/documents`, { key, fileId }),
  sendDocuments: (reservationId: string) => api.post<unknown>(`/v1/reservations/${enc(reservationId)}/send-documents`, {}),

  // travellers
  updateTraveler: (dossierId: string, travelerId: string, body: TravelerUpdate) => api.put<unknown>(`/v1/mobile/dossiers/${enc(dossierId)}/travelers/${enc(travelerId)}`, body),
  revealPassport: (dossierId: string, travelerId: string) => api.post<{ travelerId: string; fullName: string | null; passportNumber: string | null; passportExpiry: string | null }>(`/v1/mobile/travelers/${enc(dossierId)}/${enc(travelerId)}/reveal`),
  requestPassport: (dossierId: string, travelerId: string, channel?: 'whatsapp' | 'email') =>
    api.post<{ url: string; channel: string | null; sent: boolean }>(`/v1/mobile/travelers/${enc(dossierId)}/${enc(travelerId)}/request`, channel ? { channel } : {}),

  // client validation
  remindValidation: (dossierId: string, channel: 'whatsapp' | 'email') => api.post<{ channel: string; sent: boolean; to: string | null }>(`/v1/mobile/dossiers/${enc(dossierId)}/validation/remind`, { channel }),

  // clients
  client: (id: string) => api.get<ClientDetail>(`/v1/mobile/clients/${enc(id)}`),
  withdrawConsent: (id: string, kind: ConsentKind) => api.del<{ kind: string; withdrawnAt: string; consents: Consents }>(`/v1/mobile/clients/${enc(id)}/consents/${enc(kind)}`),

  // conversations (existing routes of the web inbox)
  conversations: (p: { view?: 'mine' | 'awaiting' | 'handoff'; q?: string }) => api.get<{ conversations: ConversationSummary[] }>(`/v1/conversations${qs({ view: p.view, q: p.q, status: 'open', limit: 40 })}`),
  conversation: (id: string) => api.get<ConversationDetail>(`/v1/conversations/${enc(id)}`),
  reply: (id: string, text: string) => api.post<{ message: { id: string; status: string } }>(`/v1/conversations/${enc(id)}/messages`, { text }),
  sendTemplate: (id: string, name: string, language: string) => api.post<{ message: { id: string } }>(`/v1/conversations/${enc(id)}/template`, { name, language }),
  updateConversation: (id: string, body: { action?: 'takeover' | 'handback'; read?: boolean; assignedTo?: string | null }) => api.patch<unknown>(`/v1/conversations/${enc(id)}`, body),
  approveRun: (runId: string, text?: string) => api.post<unknown>(`/v1/agent-runs/${enc(runId)}/approve`, text !== undefined ? { text } : {}),
  rejectRun: (runId: string, reason?: string) => api.post<unknown>(`/v1/agent-runs/${enc(runId)}/reject`, reason ? { reason } : {}),
  chatOverview: () => api.get<ChatOverview>('/v1/chat-admin/overview'),

  // pilotage
  kpis: (period: KpiPeriod) => api.get<KpisResponse>(`/v1/mobile/kpis${qs({ period })}`),
  analytics: (from: string, to: string) => api.get<AnalyticsSummary>(`/v1/analytics/summary${qs({ from, to })}`),

  // profile
  prefs: () => api.get<Record<string, unknown>>('/v1/account/prefs'),
  savePrefs: (prefs: Record<string, unknown>) => api.patch<unknown>('/v1/account/prefs', { prefs }),
  /** Passports shown in clear: one's own (agent, accounting), everyone's or one member's (manager). */
  passportJournal: (userId?: string) => api.get<PassportJournal>(`/v1/mobile/audit/passports${qs({ userId, limit: 20 })}`),
};

export const keys2 = {
  packageDocument: (packageId: string) => ['package-document', packageId] as const,
  approvals: (tab: string) => ['approvals', tab] as const,
  approvalsAll: ['approvals'] as const,
  documents: (id: string) => ['dossiers', 'documents', id] as const,
  client: (id: string) => ['clients', id] as const,
  conversations: (view: string) => ['conversations', 'list', view] as const,
  conversationsAll: ['conversations'] as const,
  conversation: (id: string) => ['conversations', 'detail', id] as const,
  chatOverview: ['chat-overview'] as const,
  kpis: (period: string) => ['kpis', period] as const,
  analytics: ['analytics'] as const,
  prefs: ['account-prefs'] as const,
  passportJournal: ['passport-journal'] as const,
};

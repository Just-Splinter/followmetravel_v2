import * as F from './fixtures';
import * as F2 from './fixtures2';
import type { Route } from './mock';
import type { ApprovalTab, ConsentKind, SessionUser } from './types';

/** Lot 2 routes of the local mock (EXPO_PUBLIC_API_URL=mock), in the API's shapes. */
export function lot2Routes(getUser: () => SessionUser): Route[] {
  const ok = (body: unknown, status = 200) => ({ status, body });
  const isAdmin = () => getUser().roles.includes('admin');
  const consents = structuredCloneSafe(F2.clientDetail.consents);
  const sent = new Set<string>();
  return [
    ({ method, path }) => (method === 'GET' && /^\/v1\/collections\/products\/documents\//.test(path) ? ok(F2.packageDocument) : undefined),
    ({ method, path }) => (method === 'POST' && path === '/v1/quotes' ? ok(F2.quote, 201) : undefined),
    ({ method, path }) => (method === 'GET' && /^\/v1\/quotes\/[^/]+$/.test(path) ? ok(F2.quote) : undefined),
    ({ method, path, body }) => {
      if (method !== 'POST' || !/^\/v1\/quotes\/[^/]+\/send$/.test(path)) return;
      const channel = (body as { channel?: string })?.channel === 'whatsapp' ? 'whatsapp' : 'email';
      return ok({ sent: true, channel, to: null, pdfUrl: F2.quote.pdfUrl, bookingUrl: F2.quote.bookingUrl });
    },
    ({ method, path, body }) => {
      if (method !== 'POST' || !/^\/v1\/reservations\/[^/]+\/change$/.test(path)) return;
      return ok({ ...F2.changePreview, dryRun: (body as { dryRun?: boolean })?.dryRun !== false });
    },
    ({ method, path, body }) => {
      if (method !== 'POST' || !/^\/v1\/reservations\/[^/]+\/cancel$/.test(path)) return;
      const b = (body ?? {}) as { dryRun?: boolean; reason?: string; settlement?: string; refundAmount?: number };
      const settlement = (b.settlement ?? 'refund') as 'refund' | 'credit' | 'partial';
      const preview = { ...F2.cancelPreview, settlement, creditAmount: settlement === 'credit' ? F2.cancelPreview.refundable : 0, creditExpiresAt: settlement === 'credit' ? '2027-11-17' : null };
      if (b.dryRun !== false) return ok(preview);
      if (!b.reason) return { status: 400, body: { statusCode: 400, message: 'Raison obligatoire', type: 'validation', code: 'reason_required' } };
      return ok(isAdmin() ? { ...preview, dryRun: false, applied: true, request: null } : { ...preview, dryRun: false, applied: false, request: { id: 'req-9', status: 'pending' } });
    },
    ({ method, path, body }) => {
      if (method !== 'POST' || !/^\/v1\/reservations\/[^/]+\/discount$/.test(path)) return;
      const b = (body ?? {}) as { dryRun?: boolean; amount?: number; percent?: number };
      if (b.dryRun) {
        const over = (b.percent ?? 0) > 5 || (b.amount ?? 0) > 700;
        return ok(isAdmin() ? { ...F2.discountPreviewOver, ceiling: null, action: 'apply', requiresApproval: false } : over ? F2.discountPreviewOver : F2.discountPreviewOk);
      }
      return ok(isAdmin() ? F2.discountApplied : F2.discountRequested);
    },
    ({ method, path }) => {
      const m = /^\/v1\/mobile\/dossiers\/([^/]+)\/confirm$/.exec(path);
      if (method !== 'POST' || !m) return;
      return ok({ id: m[1], status: 'confirmed', confirmedAt: new Date().toISOString(), finance: F.finance });
    },
    ({ method, path, query }) => {
      if (method !== 'GET' || path !== '/v1/mobile/approvals') return;
      if (!isAdmin() && query.get('tab') && query.get('tab') !== 'replies') return { status: 403, body: { statusCode: 403, message: 'Réservé au gérant', type: 'forbidden' } };
      const tab = (query.get('tab') ?? 'replies') as ApprovalTab;
      const base = { replies: F2.approvalsReplies, posts: F2.approvalsPosts, campaigns: F2.approvalsCampaigns, requests: F2.approvalsRequests }[tab];
      return ok(isAdmin() ? base : F2.approvalsAgent);
    },
    ({ method, path }) => (method === 'POST' && /^\/v1\/mobile\/approvals\/[^/]+\/[^/]+$/.test(path) ? ok({ id: 'x', kind: 'reply', status: 'approved' }) : undefined),
    ({ method, path }) => (method === 'GET' && /^\/v1\/mobile\/dossiers\/[^/]+\/documents$/.test(path) ? ok(F2.documents) : undefined),
    ({ method, path }) => (method === 'POST' && /^\/v1\/mobile\/dossiers\/[^/]+\/documents$/.test(path) ? ok(F2.documents) : undefined),
    ({ method, path }) => (method === 'POST' && /^\/v1\/reservations\/[^/]+\/send-documents$/.test(path) ? ok({ sent: true }) : undefined),
    ({ method, path }) => (method === 'PUT' && /^\/v1\/mobile\/dossiers\/[^/]+\/travelers\//.test(path) ? ok({ id: 't2' }) : undefined),
    ({ method, path }) => (method === 'POST' && /\/reveal$/.test(path) ? ok({ travelerId: 't1', fullName: 'Nadia Benali', passportNumber: 'VX1234542', passportExpiry: '2031-03-01' }) : undefined),
    ({ method, path, body }) => (method === 'POST' && /^\/v1\/mobile\/travelers\/[^/]+\/[^/]+\/request$/.test(path) ? ok({ url: 'https://example.invalid/espace-client', channel: (body as { channel?: string })?.channel ?? null, sent: !!(body as { channel?: string })?.channel }) : undefined),
    ({ method, path }) => (method === 'POST' && /\/validation\/remind$/.test(path) ? ok({ channel: 'email', sent: true, to: null }) : undefined),
    ({ method, path }) => (method === 'GET' && /^\/v1\/mobile\/clients\/[^/]+$/.test(path) ? ok({ ...F2.clientDetail, consents }) : undefined),
    ({ method, path }) => {
      const m = /^\/v1\/mobile\/clients\/[^/]+\/consents\/([^/]+)$/.exec(path);
      if (method !== 'DELETE' || !m) return;
      const kind = m[1] as ConsentKind;
      const at = new Date().toISOString();
      if (kind === 'whatsapp_utility') consents.whatsappUtility = { ...consents.whatsappUtility, granted: false, withdrawnAt: at };
      if (kind === 'whatsapp_marketing') consents.whatsappMarketing = { ...consents.whatsappMarketing, granted: false, status: 'opted_out' };
      if (kind === 'email_marketing') consents.emailMarketing = { ...consents.emailMarketing, granted: false, withdrawnAt: at };
      return ok({ kind, withdrawnAt: at, consents });
    },
    ({ method, path, query }) => {
      if (method !== 'GET' || path !== '/v1/conversations') return;
      const list = query.get('view') === 'mine' ? F2.conversations.filter((c) => c.assignedTo === getUser().id) : F2.conversations;
      return ok({ conversations: list });
    },
    ({ method, path }) => {
      const m = /^\/v1\/conversations\/([^/]+)$/.exec(path);
      if (!m) return;
      if (method === 'GET') return ok(m[1] === 'conv-karim' ? F2.conversationClosedWindow : F2.conversationDetail);
      if (method === 'PATCH') return ok({ conversation: F2.conversationDetail.conversation });
      return undefined;
    },
    ({ method, path }) => {
      const m = /^\/v1\/conversations\/([^/]+)\/messages$/.exec(path);
      if (method !== 'POST' || !m) return;
      if (m[1] === 'conv-karim') return { status: 409, body: { statusCode: 409, message: 'Fenêtre de 24 h fermée', type: 'wa_window_closed', code: 'wa_window_closed' } };
      sent.add(m[1]);
      return ok({ message: { id: `m-${sent.size}`, status: 'sent' } }, 201);
    },
    ({ method, path }) => (method === 'POST' && /^\/v1\/conversations\/[^/]+\/template$/.test(path) ? ok({ message: { id: 'tpl-1' } }, 201) : undefined),
    ({ method, path }) => (method === 'POST' && /^\/v1\/agent-runs\/[^/]+\/(approve|reject)$/.test(path) ? ok({ ok: true }) : undefined),
    ({ method, path }) => (method === 'GET' && path === '/v1/chat-admin/overview' ? ok({ ...F2.chatOverview, isAdmin: isAdmin() }) : undefined),
    ({ method, path }) => {
      if (method !== 'GET' || path !== '/v1/mobile/kpis') return;
      const roles = getUser().roles;
      return ok(roles.includes('admin') ? F2.kpisAdmin : roles.includes('agent') ? F2.kpisAgent : F2.kpisAccounting);
    },
    ({ method, path }) => (method === 'GET' && path === '/v1/analytics/summary' ? ok(F2.analytics) : undefined),
    ({ method, path }) => (path === '/v1/account/prefs' ? ok(method === 'GET' ? { messageSignature: `${getUser().name} — Follow Me Travel` } : { prefs: {} }) : undefined),
    ({ method, path }) => (method === 'GET' && path === '/v1/mobile/audit/passports' ? ok({ total: F2.passportJournal.length, entries: F2.passportJournal }) : undefined),
    ({ method, path, body }) => {
      if (path !== '/v1/mobile/prospects' || method !== 'POST') return;
      const b = (body ?? {}) as { name?: string };
      return ok({ ...F2.prospectFull, id: 'pr-new', name: b.name ?? '', isNew: false, existing: false }, 201);
    },
    ({ method, path, body }) => {
      const m = /^\/v1\/mobile\/prospects\/([^/]+)$/.exec(path);
      if (method !== 'PATCH' || !m) return;
      return ok({ ...F2.prospectFull, id: m[1], ...(body as object) });
    },
    ({ method, path }) => (method === 'POST' && path === '/v1/storage/files' ? ok({ id: `file-${Date.now()}` }, 201) : undefined),
  ];
}

function structuredCloneSafe<T>(v: T): T {
  return JSON.parse(JSON.stringify(v)) as T;
}

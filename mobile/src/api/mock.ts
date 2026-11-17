import * as F from './fixtures';
import { lot2Routes } from './mock2';
import { lot34Routes } from './mock3';
import type { DossierSummary, PaymentInput, SessionUser } from './types';

/**
 * A local implementation of the Lot 1 contract over the fixtures, for EXPO_PUBLIC_API_URL=mock
 * (demo, design reviews before the API ships) and for the tests. Writes stay in memory.
 * Sign-in: any password but "wrong"; imane@… is an agent, yassine@… accounting, others admin.
 */
type Reply = { status: number; body?: unknown };
type Query = { get(name: string): string | null };
export type Route = (ctx: { method: string; path: string; query: Query; body: unknown; headers: Record<string, string> }) => Reply | undefined;

/** Path and query of a URL, without relying on the URL polyfill of the JS engine. */
export function splitUrl(url: string): { path: string; query: Query } {
  const withoutOrigin = url.replace(/^[a-z]+:\/\/[^/]*/i, '');
  const [path, search = ''] = withoutOrigin.split('?');
  const params = new Map<string, string>();
  for (const part of search.split('&').filter(Boolean)) {
    const [k, v = ''] = part.split('=');
    params.set(decodeURIComponent(k), decodeURIComponent(v.replace(/\+/g, ' ')));
  }
  return { path: path || '/', query: { get: (n) => params.get(n) ?? null } };
}

const ok = (body: unknown, status = 200): Reply => ({ status, body });
const notFound: Reply = { status: 404, body: { statusCode: 404, message: 'Introuvable', type: 'not_found' } };

export function createMockApi() {
  let user: SessionUser = F.USERS.admin;
  const opened = new Set<string>();
  const payments = new Map<string, unknown>();
  const closed = new Set<string>();
  const isNew = (d: DossierSummary) => d.isNew && !opened.has(d.id);
  const list = () => F.dossierList.map((d) => ({ ...d, isNew: isNew(d) }));

  const routes: Route[] = [
    ({ method, path, body }) => {
      if (method !== 'POST' || path !== '/v1/account/sessions/token') return;
      const { email, password } = (body ?? {}) as { email?: string; password?: string };
      if (password === 'wrong') return { status: 401, body: { statusCode: 401, message: 'Identifiants invalides' } };
      user = email?.startsWith('imane') ? F.USERS.agent : email?.startsWith('yassine') ? F.USERS.accounting : F.USERS.admin;
      return ok({ token: `mock-${user.id}`, expiresAt: '2026-12-17T09:00:00.000Z', user }, 201);
    },
    ({ method, path }) => (method === 'POST' && path === '/v1/account/sessions/token/refresh' ? ok({ token: `mock-${user.id}-r`, expiresAt: '2026-12-17T09:00:00.000Z', user }) : undefined),
    ({ method, path }) => (method === 'DELETE' && path === '/v1/account/sessions/current' ? ok(undefined, 204) : undefined),
    ({ method, path }) => (method === 'GET' && path === '/v1/account/devices' ? ok(F.devices) : undefined),
    ({ method, path }) => (method === 'DELETE' && path.startsWith('/v1/account/devices/') ? ok(undefined, 204) : undefined),
    ({ path }) => (path.startsWith('/v1/push/devices') ? ok(undefined, 204) : undefined),
    ({ method, path }) => (method === 'GET' && path === '/v1/push/inbox' ? ok({ items: F.inbox, nextCursor: null }) : undefined),
    ({ method, path }) => (method === 'POST' && path === '/v1/push/inbox/read' ? ok(undefined, 204) : undefined),
    ({ path }) => (path === '/v1/push/prefs' ? ok({ events: F.pushPrefs }) : undefined),
    ({ method, path }) => {
      if (method !== 'GET' || path !== '/v1/mobile/today') return;
      // API: manager « agency » (default), accounting « agency » without the target, agent « me » forced.
      const base = user.roles.includes('admin') ? F.todayAgency : user.roles.includes('accounting') ? F.todayAccounting : F.todayMe;
      const fresh = list().filter((d) => d.isNew).length;
      return ok({ ...base, todo: base.todo.map((i) => (i.kind === 'new_reservations' ? { ...i, count: fresh, reservations: list().filter((d) => d.isNew && d.kind === 'reservation').length, prospects: list().filter((d) => d.isNew && d.kind === 'prospect').length } : i)).filter((i) => i.count > 0) });
    },
    ({ method, path }) => (method === 'GET' && path === '/v1/mobile/pipeline/counts' ? ok(F.counts) : undefined),
    ({ method, path, query }) => {
      if (method !== 'GET' || path !== '/v1/mobile/dossiers') return;
      // `stage=new` is an alias of `filter=new` (API).
      const stage = query.get('stage') === 'new' ? null : query.get('stage');
      const filter = query.get('stage') === 'new' ? 'new' : query.get('filter');
      const q = (query.get('q') ?? '').toLowerCase();
      const items = list()
        .filter((d) => !stage || d.stage === stage)
        .filter((d) => filter !== 'new' || d.isNew)
        .filter((d) => filter !== 'overdue' || d.overdue)
        .filter((d) => filter !== 'mine' || d.assignedTo === user.id)
        .filter((d) => !q || d.clientName.toLowerCase().includes(q) || (d.ref ?? '').toLowerCase().includes(q) || (d.phone ?? '').includes(q.replace(/^0/, '')))
        .sort((a, b) => Number(b.isNew) - Number(a.isNew) || b.updatedAt.localeCompare(a.updatedAt));
      return ok({ items, nextCursor: null });
    },
    ({ method, path }) => {
      const m = /^\/v1\/mobile\/dossiers\/([^/]+)$/.exec(path);
      if (method !== 'GET' || !m) return;
      const s = list().find((d) => d.id === m[1] && d.kind === 'reservation');
      if (!s) return notFound;
      return ok({ ...F.dossierDetail, summary: s, finance: { ...F.finance, reservationId: s.id, total: s.total, paid: s.paid, remaining: Math.max(0, s.total - s.paid) } });
    },
    ({ method, path }) => {
      const m = /^\/v1\/mobile\/prospects\/([^/]+)(\/opened)?$/.exec(path);
      if (!m) return;
      if (method === 'POST' && m[2]) {
        opened.add(m[1]);
        return ok(undefined, 204);
      }
      const s = list().find((d) => d.id === m[1] && d.kind === 'prospect');
      return s ? ok({ ...F.prospectDetail, id: s.id, name: s.clientName, phone: s.phone, source: s.source, isNew: s.isNew }) : notFound;
    },
    ({ method, path }) => {
      const m = /^\/v1\/reservations\/([^/]+)\/opened$/.exec(path);
      if (method !== 'POST' || !m) return;
      opened.add(m[1]);
      return ok(undefined, 204);
    },
    ({ method, path, body, headers }) => {
      const m = /^\/v1\/reservations\/([^/]+)\/payments$/.exec(path);
      if (method !== 'POST' || !m) return;
      const key = headers['X-Idempotency-Key'];
      if (!key || !/^[A-Za-z0-9_-]{8,80}$/.test(key)) return { status: 400, body: { statusCode: 400, message: 'X-Idempotency-Key requis', type: 'validation', code: 'idempotency_key_required' } };
      // Same key replayed: 200 with the same payment (no duplicate).
      if (payments.has(key)) return ok({ ...(payments.get(key) as object), replayed: true }, 200);
      const input = body as PaymentInput;
      const s = F.dossierList.find((d) => d.id === m[1]);
      const remaining = s ? Math.max(0, s.total - s.paid) : 0;
      if (input.amount > remaining && !input.confirmOverpay) return { status: 409, body: { statusCode: 409, message: 'Montant supérieur au reste dû', type: 'overpay', code: 'overpay', remaining } };
      if (input.method === 'transfer' && input.amount > 5000 && !input.receiptFileId) return { status: 400, body: { statusCode: 400, message: 'Photo du reçu obligatoire', type: 'validation', code: 'receipt_required' } };
      const payment = { id: `pay-${payments.size + 2}`, amount: input.amount, method: input.method, date: input.date, by: user.name, clientRef: key, receiptFileId: input.receiptFileId };
      const result = { payment, finance: { ...F.finance, paid: F.finance.paid + input.amount, remaining: Math.max(0, remaining - input.amount), payments: [...(F.finance.payments ?? []), payment] }, receipt: 'email', replayed: false };
      payments.set(key, result);
      return ok(result, 201);
    },
    ({ method, path }) => (method === 'GET' && path === '/v1/departures/upcoming' ? ok(F.upcoming.map((d) => ({ ...d, closed: d.closed || closed.has(`${d.packageId}|${d.start}`) }))) : undefined),
    ({ method, path, body }) => {
      const m = /^\/v1\/mobile\/departures\/([^/]+)\/([^/]+)(\/close)?$/.exec(path);
      if (!m) return;
      const k = `${m[1]}|${m[2]}`;
      if (method === 'POST' && m[3]) {
        if (!user.roles.includes('admin')) return { status: 403, body: { statusCode: 403, message: 'Réservé au gérant', type: 'forbidden', code: 'forbidden' } };
        if ((body as { closed?: boolean })?.closed) closed.add(k);
        else closed.delete(k);
      }
      const up = F.upcoming.find((d) => d.packageId === m[1]);
      if (!up) return notFound;
      return ok({ ...F.departureDetail, title: up.title, from: up.start, to: up.end, closed: closed.has(k) });
    },
    ({ method, path, query }) => {
      if (method !== 'GET' || path !== '/v1/search') return;
      const q = (query.get('q') ?? '').trim();
      if (q.length < 2) return { status: 400, body: { statusCode: 400, message: '2 caractères minimum', type: 'validation' } };
      const empty = !/ben|nadia|fmt|612|istanbul/i.test(q);
      return ok(empty ? { clients: [], dossiers: [], packages: [] } : F.searchResult);
    },
  ];

  routes.push(...lot2Routes(() => user), ...lot34Routes(() => user));

  function handle(method: string, url: string, body: unknown, headers: Record<string, string>): Reply {
    const { path, query } = splitUrl(url);
    for (const r of routes) {
      const reply = r({ method, path, query, body, headers });
      if (reply) return reply;
    }
    return notFound;
  }
  return { handle };
}

const shared = createMockApi();

/** Fetch-compatible transport over the mock API, with a short latency so loading states show. */
export async function mockTransport(url: string, init: { method: string; headers: Record<string, string>; body?: string }): Promise<Response> {
  await new Promise((r) => setTimeout(r, 250));
  const reply = shared.handle(init.method, url.replace(/^mock:?\/*/, 'http://mock/'), init.body ? JSON.parse(init.body) : undefined, init.headers);
  return jsonResponse(reply.status, reply.body);
}

/** A minimal Response (Hermes and Node both have Response, but the tests strip nothing here). */
export function jsonResponse(status: number, body: unknown): Response {
  const text = body === undefined ? '' : JSON.stringify(body);
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText: String(status),
    headers: { get: (n: string) => (n.toLowerCase() === 'content-type' ? 'application/json' : null) },
    text: async () => text,
    json: async () => (text ? JSON.parse(text) : undefined),
  } as unknown as Response;
}

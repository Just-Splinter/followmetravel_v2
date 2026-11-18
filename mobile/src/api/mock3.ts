import * as F3 from './fixtures3';
import type { Route } from './mock';
import type { SessionUser } from './types';

/** Lots 3 and 4 routes of the local mock (EXPO_PUBLIC_API_URL=mock), in the API's shapes. */
export function lot34Routes(getUser: () => SessionUser): Route[] {
  const ok = (body: unknown, status = 200) => ({ status, body });
  const forbidden = { status: 403, body: { statusCode: 403, message: 'Réservé au gérant', type: 'forbidden', code: 'forbidden' } };
  const isAdmin = () => getUser().roles.includes('admin');
  const program = JSON.parse(JSON.stringify(F3.omraProgram)) as typeof F3.omraProgram;
  let closedDay: string | null = null;
  return [
    ({ method, path, body }) => {
      const m = /^\/v1\/mobile\/omra\/([^/]+)(\/formulas\/([^/]+))?$/.exec(path);
      if (!m) return;
      if (method === 'GET') return ok(program);
      if (!isAdmin()) return forbidden;
      const b = (body ?? {}) as { closed?: boolean; prices?: Record<string, number>; confirm?: boolean; lastSeats?: boolean; status?: 'published' | 'draft' };
      if (m[3]) {
        const f = program.formulas.find((x) => x.id === m[3]);
        if (!f) return undefined;
        if (b.prices && !b.confirm) return { status: 409, body: { statusCode: 409, message: 'Confirmation requise', type: 'confirm_required', code: 'confirm_required' } };
        if (b.prices) f.prices = { ...f.prices, ...b.prices };
        if (typeof b.closed === 'boolean') f.closed = b.closed;
      } else {
        if (typeof b.lastSeats === 'boolean') program.lastSeats = b.lastSeats;
        if (b.status) program.status = b.status;
      }
      return ok(program);
    },
    ({ method, path }) => (method === 'GET' && /^\/v1\/mobile\/omra\/[^/]+\/departures\/[^/]+\/pilgrims$/.test(path) ? ok(F3.pilgrims) : undefined),
    ({ method, path, body }) => {
      const m = /^\/v1\/mobile\/dossiers\/([^/]+)\/travelers\/([^/]+)\/omra$/.exec(path);
      if (method !== 'PATCH' || !m) return;
      const b = body as { step: string; status: string; fileId?: string };
      const p = F3.pilgrims.pilgrims.find((x) => x.dossierId === m[1] && x.travelerId === m[2]);
      const steps = { ...(p?.steps ?? {}), [b.step]: { status: b.status, ...(b.fileId ? { fileId: b.fileId } : {}) } };
      return ok({ travelerId: m[2], name: p?.name ?? '', steps, alert: b.step === 'visa' && b.status === 'refused' });
    },
    ({ method, path }) => (method === 'GET' && path === '/v1/mobile/trips/active' ? ok(F3.activeTrips) : undefined),
    ({ method, path }) => (method === 'GET' && /^\/v1\/mobile\/trips\/[^/]+\/[^/]+\/travelers$/.test(path) ? ok(F3.tripTravelers) : undefined),
    ({ method, path }) => (method === 'GET' && /^\/v1\/mobile\/trips\/[^/]+\/[^/]+$/.test(path) ? ok(F3.tripDetail) : undefined),
    ({ method, path }) => (/^\/v1\/mobile\/trips\/[^/]+\/[^/]+\/(guide|roll-calls)$/.test(path) && method !== 'GET' ? ok({ ok: true }, 201) : undefined),
    ({ method, path, body }) => {
      if (!/^\/v1\/mobile\/trips\/[^/]+\/[^/]+\/incidents(\/[^/]+)?$/.test(path)) return;
      if (method === 'GET') return ok(F3.incidents);
      return ok({ ...F3.incidents[0], ...(body as object), id: 'inc-new' }, 201);
    },
    ({ method, path, body }) => {
      if (method !== 'POST' || !/\/(broadcast|offer)$/.test(path)) return;
      const dryRun = (body as { dryRun?: boolean })?.dryRun !== false;
      return ok({ dryRun, recipients: 18, withoutConsent: 2, queued: dryRun ? 0 : 18 });
    },
    ({ method, path }) => (method === 'GET' && /^\/v1\/mobile\/trips\/[^/]+\/[^/]+\/return$/.test(path) ? ok(F3.tripReturn) : undefined),
    ({ method, path }) => (method === 'GET' && path === '/v1/mobile/catalogue' ? (getUser().roles.includes('accounting') && !isAdmin() ? forbidden : ok(F3.catalogue)) : undefined),
    ({ method, path, body }) => {
      const m = /^\/v1\/mobile\/catalogue\/([^/]+)(\/price|\/share)?$/.exec(path);
      if (!m) return;
      if (m[2] === '/share') return ok(F3.share, 201);
      if (!isAdmin() && (m[2] === '/price' || (body as { status?: string })?.status)) return forbidden;
      const item = F3.catalogue.find((x) => x.id === m[1]);
      return m[2] === '/price' ? ok({ id: m[1], before: item?.fromPrice ?? 0, after: (body as { newFromPrice?: number }).newFromPrice ?? 0 }) : ok({ ...item, ...(body as object) });
    },
    ({ method, path, body }) => {
      if (!/^\/v1\/mobile\/departures\/[^/]+\/[^/]+\/rooming(\/send)?$/.test(path)) return;
      if (method === 'GET') return ok(F3.rooming);
      if (method === 'PUT') return ok({ ...F3.rooming, hotels: (body as { hotels: unknown }).hotels, unassigned: [], saved: true });
      return ok({ sent: true });
    },
    ({ method, path, query }) => {
      if (method !== 'GET' || path !== '/v1/mobile/cash') return;
      const date = query.get('date') ?? F3.cashDay.date;
      const agent = !isAdmin() && !getUser().roles.includes('accounting');
      return ok({ ...F3.cashDay, date, userId: agent ? getUser().id : null, refundsDue: agent ? [] : F3.cashDay.refundsDue, closedAt: closedDay === date ? new Date().toISOString() : null });
    },
    ({ method, path, body }) => {
      if (method !== 'POST' || !/^\/v1\/mobile\/cash\/(expenses|close|reopen|refunds\/[^/]+)$/.test(path)) return;
      const b = (body ?? {}) as { date?: string };
      if (path.endsWith('/close')) closedDay = b.date ?? null;
      else if (path.endsWith('/reopen')) closedDay = null;
      else if (closedDay && closedDay === (b.date ?? closedDay)) return { status: 409, body: { statusCode: 409, message: 'Caisse clôturée', type: 'cash_closed', code: 'cash_closed' } };
      return ok({ ok: true }, 201);
    },
    ({ method, path }) => (method === 'GET' && path === '/v1/mobile/credits' ? ok(F3.credits) : undefined),
    ({ method, path, headers }) => {
      const m = /^\/v1\/mobile\/credits\/([^/]+)\/apply$/.exec(path);
      if (method !== 'POST' || !m) return;
      if (!isAdmin() && !getUser().roles.includes('accounting')) return forbidden;
      if (!headers['X-Idempotency-Key']) return { status: 400, body: { statusCode: 400, message: 'Clé requise', type: 'validation', code: 'idempotency_key_required' } };
      const credit = F3.credits.find((c) => c.id === m[1] || c.number === m[1]);
      if (!credit) return { status: 404, body: { statusCode: 404, message: 'Avoir introuvable', type: 'not_found' } };
      return ok({ credit: { ...credit, used: credit.amount, remaining: 0, status: 'used' } }, 201);
    },
    ({ method, path }) => (method === 'GET' && path === '/v1/mobile/profitability' ? (isAdmin() ? ok(F3.profitability) : forbidden) : undefined),
    ({ method, path }) => (method === 'GET' && path === '/v1/mobile/team' ? (isAdmin() ? ok(F3.team) : forbidden) : undefined),
    ({ method, path }) => (method === 'POST' && path === '/v1/mobile/team/reassign' ? ok({ ok: true }) : undefined),
    ({ method, path }) => (method === 'GET' && /^\/v1\/files\/[^/]+\/url$/.test(path) ? ok({ url: 'https://example.invalid/private/file?exp=600', expiresAt: new Date(Date.now() + 600_000).toISOString() }) : undefined),
  ];
}

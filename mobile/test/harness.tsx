import type { ReactElement } from 'react';
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { setTransport } from '@/api/client';
import { jsonResponse } from '@/api/mock';
import * as F from '@/api/fixtures';
import * as F2 from '@/api/fixtures2';
import * as F3 from '@/api/fixtures3';
import { setLocale, type Locale } from '@/lib/i18n';
import { loadSession, SESSION_KEY } from '@/lib/session';
import { queryClient as appClient } from '@/lib/query';
import { secure } from './stubs/secure-store';
import { nav } from './stubs/navigation';

/**
 * Screens without a phone: a fake API answering by "METHOD /path" (query ignored), a signed-in
 * role, a language, and a renderer whose tree is searched by testID (the same ids as Maestro).
 */
export const PENDING = Symbol('pending');
export type Reply = unknown | typeof PENDING | { status: number; body?: unknown; __reply: true };
export const fail = (status: number, body: Record<string, unknown> = {}) => ({ status, body: { statusCode: status, message: 'erreur', ...body }, __reply: true as const });

export type Call = { method: string; path: string; url: string; headers: Record<string, string>; body: unknown };
export const calls: Call[] = [];

export function mockApi(routes: Record<string, Reply | ((c: Call) => Reply)>) {
  calls.length = 0;
  setTransport(async (url, init) => {
    const path = url.replace(/^https?:\/\/[^/]+/, '').split('?')[0];
    const call = { method: init.method, path, url, headers: init.headers, body: init.body ? JSON.parse(init.body) : undefined };
    calls.push(call);
    const key = `${init.method} ${path}`;
    let reply = key in routes ? routes[key] : undefined;
    if (typeof reply === 'function') reply = (reply as (c: Call) => Reply)(call);
    if (reply === PENDING) return new Promise<Response>(() => undefined);
    if (reply === undefined) return jsonResponse(404, { statusCode: 404, message: `no route ${key}`, type: 'not_found' });
    if (reply && typeof reply === 'object' && '__reply' in reply) {
      const r = reply as unknown as { status: number; body: unknown };
      return jsonResponse(r.status, r.body);
    }
    return jsonResponse(init.method === 'POST' ? 201 : 200, reply);
  });
}

/** The answers of a full, healthy API for each role (fixtures of the contract). */
export function fullApi(role: 'admin' | 'agent' | 'accounting' = 'admin') {
  const today = role === 'admin' ? F.todayAgency : F.todayMe;
  return {
    'GET /v1/mobile/today': today,
    'GET /v1/mobile/pipeline/counts': F.counts,
    'GET /v1/mobile/dossiers': { items: F.dossierList, nextCursor: null },
    [`GET /v1/mobile/dossiers/${F.DOSSIER_ID}`]: F.dossierDetail,
    'POST /v1/reservations/res-salma/opened': undefined,
    'POST /v1/mobile/prospects/pr-leila/opened': undefined,
    'GET /v1/departures/upcoming': F.upcoming,
    'GET /v1/mobile/departures/pkg-omra-nov/2026-11-25': F.departureDetail,
    'GET /v1/search': F.searchResult,
    'GET /v1/push/inbox': { items: F.inbox, nextCursor: null },
    'POST /v1/push/inbox/read': {},
    'GET /v1/push/prefs': { events: F.pushPrefs },
    'GET /v1/account/devices': F.devices,
    'GET /v1/account/prefs': { messageSignature: 'Saad — Follow Me Travel' },
    'GET /v1/mobile/audit/passports': { total: 1, entries: F2.passportJournal },
    // lot 2
    'GET /v1/mobile/prospects/pr-leila': F2.prospectFull,
    'GET /v1/collections/products/documents/pkg-thai': F2.packageDocument,
    'GET /v1/collections/products/documents/pkg-istanbul': F2.packageDocument,
    'POST /v1/quotes': F2.quote,
    'POST /v1/quotes/q-1/send': { sent: true, channel: 'whatsapp', to: null, pdfUrl: F2.quote.pdfUrl, bookingUrl: F2.quote.bookingUrl },
    'GET /v1/conversations': { conversations: F2.conversations },
    'GET /v1/conversations/conv-youssef': F2.conversationDetail,
    'GET /v1/conversations/conv-karim': F2.conversationClosedWindow,
    'PATCH /v1/conversations/conv-youssef': {},
    'PATCH /v1/conversations/conv-karim': {},
    'GET /v1/chat-admin/overview': F2.chatOverview,
    'GET /v1/mobile/approvals': role === 'admin' ? F2.approvalsReplies : F2.approvalsAgent,
    'GET /v1/mobile/clients/c-nadia': F2.clientDetail,
    'GET /v1/mobile/kpis': role === 'admin' ? F2.kpisAdmin : role === 'agent' ? F2.kpisAgent : F2.kpisAccounting,
    'GET /v1/analytics/summary': F2.analytics,
    [`GET /v1/mobile/dossiers/${F.DOSSIER_ID}/documents`]: F2.documents,
    [`POST /v1/reservations/${F.DOSSIER_ID}/change`]: F2.changePreview,
    [`POST /v1/reservations/${F.DOSSIER_ID}/cancel`]: F2.cancelPreview,
    // lots 3 and 4
    [`GET /v1/mobile/omra/${F3.OMRA_ID}`]: F3.omraProgram,
    [`GET /v1/mobile/omra/${F3.OMRA_ID}/departures/2026-11-25/pilgrims`]: F3.pilgrims,
    'GET /v1/mobile/trips/active': F3.activeTrips,
    'GET /v1/mobile/trips/pkg-omra-nov/2026-11-15': F3.tripDetail,
    'GET /v1/mobile/trips/pkg-omra-nov/2026-11-15/travelers': F3.tripTravelers,
    'GET /v1/mobile/trips/pkg-omra-nov/2026-11-15/incidents': F3.incidents,
    'GET /v1/mobile/trips/pkg-omra-nov/2026-11-15/return': F3.tripReturn,
    'GET /v1/mobile/departures/pkg-omra-nov/2026-11-15/rooming': F3.rooming,
    'GET /v1/mobile/departures/pkg-omra-nov/2026-11-25/rooming': F3.rooming,
    'GET /v1/mobile/catalogue': F3.catalogue,
    'GET /v1/mobile/cash': role === 'agent' ? { ...F3.cashDay, refundsDue: [] } : F3.cashDay,
    'GET /v1/mobile/credits': F3.credits,
    'GET /v1/mobile/profitability': F3.profitability,
    'GET /v1/mobile/team': F3.team,
  } as Record<string, Reply>;
}

export function emptyApi() {
  return {
    'GET /v1/mobile/today': F.todayEmpty,
    'GET /v1/mobile/pipeline/counts': F.countsEmpty,
    'GET /v1/mobile/dossiers': { items: [], nextCursor: null },
    'GET /v1/departures/upcoming': [],
    'GET /v1/search': { clients: [], dossiers: [], packages: [] },
    'GET /v1/push/inbox': { items: [], nextCursor: null },
    'GET /v1/push/prefs': { events: [] },
    'GET /v1/account/devices': [F.devices[0]],
    'GET /v1/conversations': { conversations: [] },
    'GET /v1/mobile/approvals': { ...F2.approvalsAgent, items: [], counts: { replies: 0 } },
    'GET /v1/analytics/summary': { ...F2.analytics, funnel: F2.analytics.funnel.map((f) => ({ ...f, value: 0 })), packages: [], sources: [] },
    'GET /v1/chat-admin/overview': { ...F2.chatOverview, templates: [] },
    'GET /v1/mobile/trips/active': [],
    'GET /v1/mobile/catalogue': [],
    [`GET /v1/mobile/omra/${F3.OMRA_ID}/departures/2026-11-25/pilgrims`]: { ...F3.pilgrims, pilgrims: [] },
    'GET /v1/mobile/departures/pkg-omra-nov/2026-11-25/rooming': { hotels: [], unassigned: [] },
    'GET /v1/mobile/cash': { ...F3.cashDay, payments: [], expenses: [], refundsDue: [], collected: 0 },
  } as Record<string, Reply>;
}

/** Every GET fails with a server error. */
export function downApi() {
  return new Proxy({} as Record<string, Reply>, { has: () => true, get: () => fail(503, { type: 'server' }) });
}

export function pendingApi() {
  return new Proxy({} as Record<string, Reply>, { has: () => true, get: () => PENDING });
}

export async function signInAs(role: 'admin' | 'agent' | 'accounting') {
  secure.set(SESSION_KEY, JSON.stringify({ token: `tok-${role}`, expiresAt: '2026-12-31T00:00:00.000Z', user: F.USERS[role] }));
  await loadSession();
}

export function withLocale(locale: Locale) {
  setLocale(locale);
}

export async function flush(times = 6) {
  for (let i = 0; i < times; i++) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
  }
}

let mounted: ReactTestRenderer | null = null;

export async function render(ui: ReactElement, params?: Record<string, unknown>): Promise<ReactTestRenderer> {
  // One screen at a time: the previous one would still listen to language and session changes.
  if (mounted) {
    const previous = mounted;
    await act(async () => previous.unmount());
    mounted = null;
  }
  nav.route = { params };
  nav.calls.length = 0;
  appClient.clear();
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { retry: false } } });
  let r!: ReactTestRenderer;
  await act(async () => {
    r = create(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
  });
  mounted = r;
  await flush();
  return r;
}

export const byId = (r: ReactTestRenderer, id: string): ReactTestInstance[] => r.root.findAll((n) => n.props?.testID === id && typeof n.type === 'string');
export const has = (r: ReactTestRenderer, id: string) => byId(r, id).length > 0;
export const one = (r: ReactTestRenderer, id: string) => {
  const found = byId(r, id);
  if (!found.length) throw new Error(`testID not found: ${id}`);
  return found[0];
};
export const idsWithPrefix = (r: ReactTestRenderer, prefix: string) => [...new Set(r.root.findAll((n) => typeof n.type === 'string' && typeof n.props?.testID === 'string' && n.props.testID.startsWith(prefix)).map((n) => n.props.testID as string))];

/** All the text on screen, joined. */
export function text(r: ReactTestRenderer): string {
  const out: string[] = [];
  const walk = (n: ReactTestInstance | string) => {
    if (typeof n === 'string') return void out.push(n);
    n.children.forEach(walk);
  };
  walk(r.root);
  return out.join(' ');
}

export async function press(r: ReactTestRenderer, id: string) {
  const node = one(r, id);
  await act(async () => {
    (node.props.onPressIn as (() => void) | undefined)?.();
    (node.props.onPress as () => void)();
  });
  await flush();
}

export async function type(r: ReactTestRenderer, id: string, value: string) {
  const node = one(r, id);
  await act(async () => {
    (node.props.onChangeText as (v: string) => void)(value);
  });
  await flush();
}

/** Interactive elements without a label: an accessibility failure (spec §6). */
export function unlabelled(r: ReactTestRenderer): string[] {
  return r.root.findAll((n) => (n.type as unknown) === 'Pressable' && !n.props.accessibilityLabel).map((n) => String(n.props.testID));
}

/** Interactive elements without a testID: Maestro could not reach them (spec §9). */
export function withoutTestId(r: ReactTestRenderer): number {
  return r.root.findAll((n) => ((n.type as unknown) === 'Pressable' || (n.type as unknown) === 'TextInput') && !n.props.testID).length;
}

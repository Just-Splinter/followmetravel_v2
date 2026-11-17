import { beforeEach, describe, expect, it } from 'vitest';
import { ApiError, isTransient, mapError, NetworkError, setTransport } from '@/api/client';
import { endpoints } from '@/api/endpoints';
import * as F from '@/api/fixtures';
import { createMockApi } from '@/api/mock';
import { setLocale } from '@/lib/i18n';
import { getSession, loadSession, SESSION_KEY, signIn, signInErrorKey, signOut, StaffOnlyError } from '@/lib/session';
import { queryClient } from '@/lib/query';
import { store as asyncStore } from './stubs/async-storage';
import { secure } from './stubs/secure-store';
import { calls, fail, mockApi } from './harness';

describe('correspondance des erreurs de l’API', () => {
  it.each([
    [401, { type: 'session_expired' }, 'session_expired', null],
    [401, { type: 'session_revoked' }, 'session_revoked', null],
    [401, {}, 'unauthorized', null],
    [403, { type: 'forbidden' }, 'forbidden', null],
    [404, {}, 'not_found', null],
    [409, { type: 'overpay', remaining: 9980 }, 'conflict', 'overpay'],
    [409, { type: 'conflict', code: 'stale' }, 'conflict', 'stale'],
    [400, { message: ['amount must be positive', 'date invalid'] }, 'validation', null],
    [422, {}, 'validation', null],
    [429, {}, 'rate_limited', null],
    [503, {}, 'server', null],
    [418, {}, 'unknown', null],
  ])('%i %j → %s', (status, body, kind, code) => {
    const m = mapError(status as number, body as Record<string, unknown>);
    expect(m.kind).toBe(kind);
    expect(m.code).toBe(code);
  });
  it('message de validation en tableau → une phrase', () => {
    expect(mapError(400, { message: ['a', 'b'] }).message).toBe('a b');
  });
  it('transitoire : réseau, 5xx, 429 ; pas un refus', () => {
    expect(isTransient(new NetworkError())).toBe(true);
    expect(isTransient(new ApiError(503, 'server', null, ''))).toBe(true);
    expect(isTransient(new ApiError(429, 'rate_limited', null, ''))).toBe(true);
    expect(isTransient(new ApiError(409, 'conflict', 'overpay', ''))).toBe(false);
    expect(isTransient(new ApiError(400, 'validation', null, ''))).toBe(false);
  });
});

describe('en-têtes et transport', () => {
  beforeEach(async () => {
    secure.set(SESSION_KEY, JSON.stringify({ token: 'tok-abc', expiresAt: '2026-12-31T00:00:00.000Z', user: F.USERS.agent }));
    await loadSession();
  });
  it('envoie Bearer, X-Fmt-Client, X-App-Version, Accept-Language', async () => {
    setLocale('ar');
    mockApi({ 'GET /v1/mobile/today': F.todayMe });
    await endpoints.today('me');
    expect(calls[0].headers).toMatchObject({ Authorization: 'Bearer tok-abc', 'X-Fmt-Client': 'mobile', 'X-App-Version': '1.0.0', 'Accept-Language': 'ar' });
    expect(calls[0].url).toBe('http://api.test/v1/mobile/today?scope=me');
    setLocale('fr');
  });
  it('un encaissement porte la clé d’idempotence', async () => {
    mockApi({ [`POST /v1/reservations/${F.DOSSIER_ID}/payments`]: { payment: { id: 'p' }, finance: F.finance } });
    await endpoints.recordPayment(F.DOSSIER_ID, { amount: 100, method: 'cash', date: '2026-11-17', receiptFileId: null, note: '', confirmOverpay: false }, 'key-1');
    expect(calls[0].headers['X-Idempotency-Key']).toBe('key-1');
    expect(calls[0].body).toMatchObject({ amount: 100, method: 'cash' });
  });
  it('réseau coupé → NetworkError', async () => {
    setTransport(async () => {
      throw new TypeError('Network request failed');
    });
    await expect(endpoints.today('me')).rejects.toBeInstanceOf(NetworkError);
  });
  it('409 overpay → ApiError avec le reste dû', async () => {
    mockApi({ [`POST /v1/reservations/x/payments`]: fail(409, { type: 'overpay', remaining: 9980 }) });
    const e = await endpoints.recordPayment('x', { amount: 1e6, method: 'cash', date: '2026-11-17', receiptFileId: null, note: '', confirmOverpay: false }, 'k').catch((x) => x);
    expect(e).toBeInstanceOf(ApiError);
    expect(e).toMatchObject({ kind: 'conflict', code: 'overpay', body: { remaining: 9980 } });
  });
});

describe('session (U-AUTH-01, U-AUTH-03, E-02)', () => {
  beforeEach(async () => {
    secure.clear();
    asyncStore.clear();
    await loadSession();
  });

  it('U-AUTH-01 : le jeton va dans le stockage sécurisé, jamais dans AsyncStorage', async () => {
    mockApi({ 'POST /v1/account/sessions/token': { token: 'secret-token-123', expiresAt: '2026-12-17T00:00:00.000Z', user: F.USERS.admin } });
    await signIn(' Saad@FollowMeTravel.ma ', 'pw');
    expect(calls[0].body).toMatchObject({ email: 'saad@followmetravel.ma', device: { platform: 'ios', name: 'iPhone de test', appVersion: '1.0.0' } });
    expect(calls[0].headers.Authorization).toBeUndefined();
    expect(secure.get(SESSION_KEY)).toContain('secret-token-123');
    expect([...asyncStore.values()].join()).not.toContain('secret-token-123');
    expect(getSession()?.user.roles).toEqual(['admin']);
  });

  it('identifiant d’appareil stable entre deux connexions', async () => {
    mockApi({ 'POST /v1/account/sessions/token': { token: 't', expiresAt: '2026-12-17T00:00:00.000Z', user: F.USERS.admin } });
    await signIn('a@b.c', 'pw');
    await signIn('a@b.c', 'pw');
    expect((calls[0].body as { device: { id: string } }).device.id).toBe((calls[1].body as { device: { id: string } }).device.id);
  });

  it('refuse un compte sans rôle d’équipe, sans le garder', async () => {
    mockApi({ 'POST /v1/account/sessions/token': { token: 't', expiresAt: 'x', user: { id: 'c', name: 'Client', email: 'c@x', roles: [] } } });
    await expect(signIn('c@x', 'pw')).rejects.toBeInstanceOf(StaffOnlyError);
    expect(getSession()).toBeNull();
    expect(secure.has(SESSION_KEY)).toBe(false);
  });

  it('mauvais mot de passe : message neutre, sans dire si le compte existe', async () => {
    const api = createMockApi();
    setTransport(async (url, init) => {
      const r = api.handle(init.method, url, init.body ? JSON.parse(init.body) : undefined, init.headers);
      return new Response(r.body === undefined ? null : JSON.stringify(r.body), { status: r.status });
    });
    const e = await signIn('inconnu@x.ma', 'wrong').catch((x) => x);
    expect(signInErrorKey(e)).toBe('login.invalid');
    expect(signInErrorKey(new ApiError(403, 'forbidden', null, ''))).toBe('login.staffOnly');
    expect(signInErrorKey(new ApiError(429, 'rate_limited', null, ''))).toBe('error.rateLimited');
    expect(signInErrorKey(new NetworkError())).toBe('error.network');
  });

  it('E-02 / U-AUTH-03 : un 401 « session_revoked » déconnecte et purge cache et données locales', async () => {
    secure.set(SESSION_KEY, JSON.stringify({ token: 'tok', expiresAt: '2026-12-31T00:00:00.000Z', user: F.USERS.admin }));
    await loadSession();
    queryClient.setQueryData(['today', 'agency'], F.todayAgency);
    asyncStore.set('fmt.query-cache', '{"x":1}');
    asyncStore.set('fmt.recent-searches', '["0612"]');
    asyncStore.set('fmt.pref.locale', 'ar');
    mockApi({ 'GET /v1/mobile/today': fail(401, { type: 'session_revoked' }) });
    await expect(endpoints.today('agency')).rejects.toMatchObject({ kind: 'session_revoked' });
    await signOut('revoked'); // waits for the sign-out already started by the 401
    expect(getSession()).toBeNull();
    expect(secure.has(SESSION_KEY)).toBe(false);
    expect(queryClient.getQueryData(['today', 'agency'])).toBeUndefined();
    expect(asyncStore.has('fmt.query-cache')).toBe(false);
    expect(asyncStore.has('fmt.recent-searches')).toBe(false);
    // Device preferences (language) are not personal data: they stay.
    expect(asyncStore.get('fmt.pref.locale')).toBe('ar');
  });

  it('déconnexion volontaire : prévient le serveur', async () => {
    secure.set(SESSION_KEY, JSON.stringify({ token: 'tok', expiresAt: '2026-12-31T00:00:00.000Z', user: F.USERS.admin }));
    await loadSession();
    mockApi({ 'DELETE /v1/account/sessions/current': {} });
    await signOut('user');
    expect(calls.map((c) => `${c.method} ${c.path}`)).toContain('DELETE /v1/account/sessions/current');
    expect(getSession()).toBeNull();
  });

  it('un 401 sur la connexion elle-même ne déclenche pas de déconnexion', async () => {
    mockApi({ 'POST /v1/account/sessions/token': fail(401) });
    await expect(signIn('a@b.c', 'x')).rejects.toBeInstanceOf(ApiError);
    expect(calls).toHaveLength(1);
  });
});

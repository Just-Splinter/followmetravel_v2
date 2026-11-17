import { afterEach, describe, expect, it } from 'vitest';
import { addBreadcrumb, buildEvent, captureError, envelope, parseDsn, parseStack, report, resetSentryForTests, setSentryUser, startSentry } from '@/lib/sentry';

/** The app's own Sentry client (no SDK in the bundle): DSN, stack frames, envelope, scrubbing. */
const DSN = 'https://abc123@o42.ingest.sentry.io/4507';
type Sent = { url: string; init: { headers: Record<string, string>; body: string } };
const capture = () => {
  const sent: Sent[] = [];
  return { sent, sender: async (url: string, init: Sent['init']) => void sent.push({ url, init }) };
};
const eventOf = (s: Sent) => JSON.parse(s.init.body.trim().split('\n')[2]);

afterEach(() => resetSentryForTests());

describe('Sentry sans SDK', () => {
  it('DSN → URL d’envelope et clé publique ; DSN invalide refusé', () => {
    expect(parseDsn(DSN)).toEqual({ url: 'https://o42.ingest.sentry.io/api/4507/envelope/', key: 'abc123' });
    expect(parseDsn('https://k@sentry.example.ma/sub/12')).toEqual({ url: 'https://sentry.example.ma/sub/api/12/envelope/', key: 'k' });
    expect(parseDsn('pas un dsn')).toBeNull();
  });

  it('pile Hermes et JSC → cadres Sentry (le plus profond en dernier), cadres natifs hors app', () => {
    const hermes = 'TypeError: x is undefined\n    at render (address at index.android.bundle:1:23456)\n    at anonymous (native)\n    at commitRoot (index.android.bundle:1:999)';
    expect(parseStack(hermes, 'android')).toEqual([
      { function: 'commitRoot', filename: 'app:///index.android.bundle', abs_path: 'app:///index.android.bundle', lineno: 1, colno: 999, in_app: true },
      { function: 'render', filename: 'app:///index.android.bundle', abs_path: 'app:///index.android.bundle', lineno: 1, colno: 23456, in_app: true },
    ]);
    expect(parseStack('render@index.ios.bundle:1:42', 'ios')[0]).toMatchObject({ function: 'render', filename: 'app:///index.ios.bundle', colno: 42 });
    expect(parseStack(undefined, 'ios')).toEqual([]);
  });

  it('événement et envelope au format Sentry', () => {
    const e = buildEvent(new TypeError('boom'), { fatal: true, mechanism: 'onerror', release: 'ma.followmetravel.agence@1.0.0', environment: 'preview', platform: 'android', userId: 'u1', breadcrumbs: [] });
    expect(e).toMatchObject({ platform: 'javascript', level: 'fatal', release: 'ma.followmetravel.agence@1.0.0', environment: 'preview', user: { id: 'u1' } });
    expect(e.event_id).toMatch(/^[0-9a-f]{32}$/);
    expect(e.exception.values[0]).toMatchObject({ type: 'TypeError', value: 'boom', mechanism: { type: 'onerror', handled: false } });
    const lines = envelope(e, DSN).trim().split('\n');
    expect(JSON.parse(lines[0])).toMatchObject({ event_id: e.event_id, dsn: DSN });
    expect(JSON.parse(lines[1])).toEqual({ type: 'event', content_type: 'application/json' });
    expect(JSON.parse(lines[2]).event_id).toBe(e.event_id);
  });

  it('éteint sans DSN : rien n’est envoyé', async () => {
    const c = capture();
    expect(startSentry({ dsn: '', sender: c.sender })).toBe(false);
    await report(new Error('x'), { fatal: false, mechanism: 'test' });
    expect(c.sent).toEqual([]);
  });

  it('beforeSend et beforeBreadcrumb appliqués : aucune donnée personnelle ne part', async () => {
    const c = capture();
    expect(startSentry({ dsn: DSN, sender: c.sender })).toBe(true);
    setSentryUser('u-imane');
    addBreadcrumb({ category: 'navigation', message: 'Dossier' });
    addBreadcrumb({ category: 'console', message: 'Nadia Benali 0612345678' });
    addBreadcrumb({ category: 'fetch', data: { method: 'GET', url: 'https://api/v1/mobile/search?q=0612345678', status_code: 200 } });
    await report(new Error('Paiement de 13 980 DH refusé pour Nadia Benali (nadia@example.ma, 0612345678)'), { fatal: false, mechanism: 'test' });
    expect(c.sent).toHaveLength(1);
    const { url, init } = c.sent[0];
    expect(url).toBe('https://o42.ingest.sentry.io/api/4507/envelope/');
    expect(init.headers['X-Sentry-Auth']).toContain('sentry_key=abc123');
    const ev = eventOf(c.sent[0]);
    expect(ev.user).toEqual({ id: 'u-imane' });
    expect(init.body).not.toMatch(/Nadia|0612345678|nadia@|13 980/);
    expect(ev.exception.values[0].value).toContain('[amount]');
    expect(ev.breadcrumbs.map((b: { category: string }) => b.category)).toEqual(['navigation', 'fetch']);
    expect(ev.breadcrumbs[1].data.url).toBe('https://api/v1/mobile/search');
  });

  it('erreur d’écran (ErrorBoundary) : envoyée comme gérée', async () => {
    const c = capture();
    startSentry({ dsn: DSN, sender: c.sender });
    captureError(new Error('render failed'));
    await new Promise((r) => setTimeout(r, 0));
    expect(eventOf(c.sent[0]).exception.values[0].mechanism).toEqual({ type: 'react.errorboundary', handled: true });
  });

  it('un échec d’envoi ne casse jamais l’app', async () => {
    startSentry({ dsn: DSN, sender: async () => { throw new Error('offline'); } });
    await expect(report(new Error('x'), { fatal: false, mechanism: 'test' })).resolves.toBeUndefined();
  });
});

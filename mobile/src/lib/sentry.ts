import { Platform } from 'react-native';
import Constants from 'expo-constants';
import * as Updates from 'expo-updates';
import { scrubBreadcrumb, scrubEvent } from './scrub';

/**
 * Crash reports to Sentry (spec §3, §8), without the Sentry SDK: @sentry/react-native weighs
 * 880 KB of JavaScript (1.3 MB of Hermes bytecode, mostly the browser client, replay and
 * feedback) for what the app uses, which is an error with its stack, a few breadcrumbs and the
 * member's id. This module speaks Sentry's envelope protocol directly.
 *
 * On only when the build carries a DSN (EXPO_PUBLIC_SENTRY_DSN, EAS environment). Nothing
 * personal leaves the phone: every event goes through `beforeSend` (scrubEvent) and every
 * breadcrumb through `beforeBreadcrumb` (scrubBreadcrumb), both unit-tested; no screenshot, no
 * view hierarchy, no request body. Frames point to `app:///index.<platform>.bundle` so Sentry
 * symbolicates them with the source maps uploaded for the release (README › Sentry).
 */
export const SENTRY_DSN = String(process.env.EXPO_PUBLIC_SENTRY_DSN ?? '');
const MAX_BREADCRUMBS = 50;
const FATAL_FLUSH_MS = 1500;

export type Breadcrumb = { category?: string; message?: string; level?: string; data?: Record<string, unknown>; timestamp?: number };
export type Frame = { function?: string; filename?: string; abs_path?: string; lineno?: number; colno?: number; in_app?: boolean };
export type SentryEvent = {
  event_id: string;
  timestamp: number;
  platform: 'javascript';
  level: 'error' | 'fatal';
  logger?: string;
  release: string;
  dist?: string;
  environment: string;
  user?: { id: string } | null;
  tags: Record<string, string>;
  contexts: Record<string, unknown>;
  exception: { values: { type: string; value: string; stacktrace?: { frames: Frame[] }; mechanism: { type: string; handled: boolean } }[] };
  breadcrumbs: Breadcrumb[];
};

/** "https://<key>@o1.ingest.sentry.io/42" → envelope URL and public key; null if malformed. Pure. */
export function parseDsn(dsn: string): { url: string; key: string } | null {
  const m = /^(https?):\/\/([^@/]+)@([^/]+)\/(?:(.*)\/)?(\d+)\/?$/.exec(dsn.trim());
  if (!m) return null;
  const [, protocol, key, host, path, project] = m;
  return { url: `${protocol}://${host}/${path ? `${path}/` : ''}api/${project}/envelope/`, key };
}

/** Hermes / JSC / V8 stack lines → Sentry frames, innermost last (Sentry's order). Pure. */
export function parseStack(stack: string | undefined, platform: string): Frame[] {
  if (!stack) return [];
  const bundle = `app:///index.${platform}.bundle`;
  const frames: Frame[] = [];
  for (const raw of stack.split('\n').slice(0, 60)) {
    const line = raw.trim();
    // "at fn (address at index.android.bundle:1:2345)", "at fn (index.bundle:1:2)", "fn@index.bundle:1:2"
    const m = line.startsWith('at ') ? /^at\s+(?:(.*?)\s*\()?(?:address at\s+)?([^()\s]*?):(\d+):(\d+)\)?$/.exec(line) : /^(.*?)@(.*?):(\d+):(\d+)$/.exec(line);
    if (!m) continue;
    const [, fn, file, lineno, colno] = m;
    const native = !file || file === 'native' || file === '[native code]';
    frames.push({ function: fn || '?', filename: native ? '[native code]' : bundle, abs_path: native ? undefined : bundle, lineno: Number(lineno), colno: Number(colno), in_app: !native });
  }
  return frames.reverse();
}

const hex = (n: number) => Array.from({ length: n }, () => Math.floor(Math.random() * 16).toString(16)).join('');

/** The Sentry event of an error (before scrubbing). Pure apart from the id and the clock. */
export function buildEvent(error: unknown, o: { fatal: boolean; mechanism: string; release: string; dist?: string; environment: string; platform: string; userId: string | null; breadcrumbs: Breadcrumb[]; tags?: Record<string, string> }): SentryEvent {
  const err = error instanceof Error ? error : new Error(typeof error === 'string' ? error : 'Non-Error thrown');
  const frames = parseStack(err.stack, o.platform);
  return {
    event_id: hex(32),
    timestamp: Date.now() / 1000,
    platform: 'javascript',
    level: o.fatal ? 'fatal' : 'error',
    logger: 'fmt-agence',
    release: o.release,
    dist: o.dist,
    environment: o.environment,
    user: o.userId ? { id: o.userId } : null,
    tags: { 'os.name': o.platform, ...(o.tags ?? {}) },
    contexts: { os: { name: o.platform }, app: { app_version: o.release.split('@')[1] ?? '' } },
    exception: { values: [{ type: err.name || 'Error', value: err.message || String(error), ...(frames.length ? { stacktrace: { frames } } : {}), mechanism: { type: o.mechanism, handled: !o.fatal } }] },
    breadcrumbs: o.breadcrumbs.slice(-MAX_BREADCRUMBS),
  };
}

/** Envelope body (header, item header, event) for /api/<project>/envelope/. Pure. */
export function envelope(event: SentryEvent, dsn: string): string {
  const body = JSON.stringify(event);
  return `${JSON.stringify({ event_id: event.event_id, sent_at: new Date(event.timestamp * 1000).toISOString(), dsn })}\n${JSON.stringify({ type: 'event', content_type: 'application/json' })}\n${body}\n`;
}

/* ── Runtime ──────────────────────────────────────────────────────────── */

type Sender = (url: string, init: { method: 'POST'; headers: Record<string, string>; body: string }) => Promise<unknown>;
let target: { url: string; key: string; dsn: string } | null = null;
let send: Sender = (url, init) => fetch(url, init);
let userId: string | null = null;
let crumbs: Breadcrumb[] = [];

const release = () => `ma.followmetravel.agence@${Constants.expoConfig?.version ?? '0.0.0'}`;

/** Starts reporting (global handler, promise rejections); false without a valid DSN. */
export function startSentry(o: { dsn?: string; sender?: Sender } = {}) {
  const dsn = o.dsn ?? SENTRY_DSN;
  if (target || !dsn) return false;
  const parsed = parseDsn(dsn);
  if (!parsed) return false;
  target = { ...parsed, dsn };
  if (o.sender) send = o.sender;
  const g = globalThis as unknown as {
    ErrorUtils?: { getGlobalHandler: () => (e: unknown, fatal?: boolean) => void; setGlobalHandler: (h: (e: unknown, fatal?: boolean) => void) => void };
    HermesInternal?: { enablePromiseRejectionTracker?: (o: { allRejections: boolean; onUnhandled: (id: number, e: unknown) => void }) => void };
  };
  const previous = g.ErrorUtils?.getGlobalHandler();
  g.ErrorUtils?.setGlobalHandler((error, fatal) => {
    const sent = report(error, { fatal: !!fatal, mechanism: 'onerror' });
    // A fatal error closes the app: give the report a moment to leave first.
    if (fatal) void Promise.race([sent, new Promise((r) => setTimeout(r, FATAL_FLUSH_MS))]).then(() => previous?.(error, fatal));
    else previous?.(error, fatal);
  });
  g.HermesInternal?.enablePromiseRejectionTracker?.({ allRejections: true, onUnhandled: (_id, e) => void report(e, { fatal: false, mechanism: 'onunhandledrejection' }) });
  return true;
}

/** Sends one error (scrubbed by beforeSend). Resolves when sent or dropped; never throws. */
export async function report(error: unknown, o: { fatal: boolean; mechanism: string }) {
  if (!target) return;
  try {
    const raw = buildEvent(error, { ...o, release: release(), dist: Updates.updateId ?? undefined, environment: Updates.channel || (__DEV__ ? 'development' : 'production'), platform: Platform.OS, userId, breadcrumbs: crumbs });
    const event = scrubEvent(raw);
    await send(target.url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-sentry-envelope', 'X-Sentry-Auth': `Sentry sentry_version=7, sentry_key=${target.key}, sentry_client=fmt-agence/1` },
      body: envelope(event, target.dsn),
    });
  } catch {
    // Reporting must never break the app.
  }
}

export function captureError(error: unknown) {
  void report(error, { fatal: false, mechanism: 'react.errorboundary' });
}

/** A breadcrumb, through beforeBreadcrumb (navigation: route names only). */
export function addBreadcrumb(crumb: Breadcrumb) {
  if (!target) return;
  const b = scrubBreadcrumb({ ...crumb, timestamp: crumb.timestamp ?? Date.now() / 1000 });
  if (b) crumbs = [...crumbs, b].slice(-MAX_BREADCRUMBS);
}

/** The signed-in member, by id only. */
export function setSentryUser(id: string | null) {
  userId = id;
}

/** Tests only. */
export function resetSentryForTests() {
  target = null;
  send = (url, init) => fetch(url, init);
  userId = null;
  crumbs = [];
}

import Constants from 'expo-constants';
import type { ApiErrorBody } from './types';

/**
 * The HTTP client of the mobile API v1 (API_CONTRACT.md › Règles générales):
 * - headers `Authorization: Bearer`, `X-Fmt-Client: mobile`, `X-App-Version`, `Accept-Language`;
 * - errors `{ statusCode, message, type?, code? }` mapped to an ApiError with a stable `kind`;
 * - a 401 on an authenticated call (session_expired, session_revoked) signs the phone out and
 *   purges local data (handler set by session.ts);
 * - what never reached the server is a NetworkError (the queue retries it).
 * The URL comes from the build configuration (EXPO_PUBLIC_API_URL), never from the code.
 * `EXPO_PUBLIC_API_URL=mock` serves the contract fixtures (demo and design reviews, no network).
 */

const extra = (Constants.expoConfig?.extra ?? {}) as { apiUrl?: string; requestTimeoutSeconds?: number; uploadTimeoutSeconds?: number };

export const API_URL = String(process.env.EXPO_PUBLIC_API_URL || extra.apiUrl || '').replace(/\/$/, '');
export const APP_VERSION = Constants.expoConfig?.version ?? '0.0.0';
export const isMockApi = () => API_URL.startsWith('mock');
const REQUEST_TIMEOUT = (Number(extra.requestTimeoutSeconds) || 20) * 1000;
const UPLOAD_TIMEOUT = (Number(extra.uploadTimeoutSeconds) || 120) * 1000;

export type ErrorKind = 'session_expired' | 'session_revoked' | 'unauthorized' | 'forbidden' | 'conflict' | 'validation' | 'not_found' | 'rate_limited' | 'server' | 'unknown';

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly kind: ErrorKind,
    readonly code: string | null,
    message: string,
    readonly body: ApiErrorBody = {},
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

/** A request that never got an answer (no network, timeout): it may be sent again later. */
export class NetworkError extends Error {
  constructor(message = 'network') {
    super(message);
    this.name = 'NetworkError';
  }
}

const GENERIC_TYPES = new Set(['conflict', 'validation', 'forbidden', 'not_found']);

/** Maps an HTTP status and error body to the app's error kinds (pure, unit-tested). */
export function mapError(status: number, body: ApiErrorBody | null | undefined): { kind: ErrorKind; code: string | null; message: string } {
  const b = body ?? {};
  const message = Array.isArray(b.message) ? b.message.join(' ') : typeof b.message === 'string' ? b.message : '';
  const type = typeof b.type === 'string' ? b.type : null;
  const code = typeof b.code === 'string' ? b.code : null;
  let kind: ErrorKind;
  if (status === 401) kind = type === 'session_expired' || type === 'session_revoked' ? type : 'unauthorized';
  else if (status === 403) kind = 'forbidden';
  else if (status === 404) kind = 'not_found';
  else if (status === 409) kind = 'conflict';
  else if (status === 400 || status === 422) kind = 'validation';
  else if (status === 429) kind = 'rate_limited';
  else if (status >= 500) kind = 'server';
  else kind = 'unknown';
  // Specific reason: `code`, else a `type` more precise than the category ("overpay", "stale").
  const specific = code ?? (type && !GENERIC_TYPES.has(type) && type !== kind ? type : null);
  return { kind, code: specific, message };
}

/** What may succeed if sent again later: no answer, server failure, rate limit. */
export function isTransient(e: unknown): boolean {
  if (e instanceof NetworkError) return true;
  return e instanceof ApiError && (e.kind === 'server' || e.kind === 'rate_limited' || e.status === 408);
}

// ---------------------------------------------------------------- wiring (set by session.ts / i18n)

type ClientHooks = {
  getToken: () => string | null;
  getLocale: () => string;
  onUnauthorized: (kind: ErrorKind) => void;
};
let hooks: ClientHooks = { getToken: () => null, getLocale: () => 'fr', onUnauthorized: () => undefined };
export function configureClient(next: Partial<ClientHooks>) {
  hooks = { ...hooks, ...next };
}

export type Transport = (url: string, init: { method: string; headers: Record<string, string>; body?: string; signal?: AbortSignal }) => Promise<Response>;
let transport: Transport | null = null;
/** Replaces fetch (mock mode, tests). */
export function setTransport(t: Transport | null) {
  transport = t;
}
function currentTransport(): Transport {
  if (transport) return transport;
  if (isMockApi()) {
    // Required lazily: the fixtures are only evaluated in mock mode.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { mockTransport } = require('./mock') as typeof import('./mock');
    transport = mockTransport;
    return transport;
  }
  return (url, init) => fetch(url, init);
}

export interface RequestOptions {
  body?: unknown;
  /** false for the sign-in call: its 401 means bad credentials, not an expired session. */
  auth?: boolean;
  idempotencyKey?: string;
  headers?: Record<string, string>;
}

export function baseHeaders(auth = true): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: 'application/json',
    'Accept-Language': hooks.getLocale(),
    'X-Fmt-Client': 'mobile',
    'X-App-Version': APP_VERSION,
  };
  const token = auth ? hooks.getToken() : null;
  if (token) headers.Authorization = `Bearer ${token}`;
  return headers;
}

async function readBody(res: Response): Promise<unknown> {
  if (res.status === 204) return undefined;
  const text = await res.text();
  if (!text) return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

function fail(status: number, data: unknown, auth: boolean): never {
  const body = (data && typeof data === 'object' ? data : {}) as ApiErrorBody;
  const { kind, code, message } = mapError(status, body);
  if (status === 401 && auth && hooks.getToken()) hooks.onUnauthorized(kind);
  throw new ApiError(status, kind, code, message, body);
}

export async function request<T>(method: string, path: string, opts: RequestOptions = {}): Promise<T> {
  if (!API_URL) throw new ApiError(0, 'unknown', 'missing_api_url', 'EXPO_PUBLIC_API_URL is not set');
  const auth = opts.auth !== false;
  const headers = { ...baseHeaders(auth), ...opts.headers };
  if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
  if (opts.idempotencyKey) headers['X-Idempotency-Key'] = opts.idempotencyKey;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT);
  let res: Response;
  let data: unknown;
  try {
    res = await currentTransport()(`${API_URL}${path}`, { method, headers, body: opts.body === undefined ? undefined : JSON.stringify(opts.body), signal: controller.signal });
    // The body is read inside the time limit: an answer can stall halfway.
    data = await readBody(res);
  } catch (e) {
    if (e instanceof ApiError) throw e;
    throw new NetworkError(controller.signal.aborted ? 'timeout' : (e as Error)?.message || 'network');
  } finally {
    clearTimeout(timer);
  }
  if (!res.ok) fail(res.status, data, auth);
  return data as T;
}

/**
 * Multipart upload (receipt photo). React Native reads `{ uri, name, type }` parts from disk
 * through XMLHttpRequest; the global fetch of SDK 57 refuses them.
 */
export function upload<T>(path: string, form: FormData): Promise<T> {
  if (isMockApi()) return Promise.resolve({ id: `file-${Date.now()}` } as T);
  return new Promise<T>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', `${API_URL}${path}`);
    xhr.timeout = UPLOAD_TIMEOUT;
    for (const [k, v] of Object.entries(baseHeaders(true))) xhr.setRequestHeader(k, v);
    xhr.onload = () => {
      let data: unknown;
      try {
        data = xhr.responseText ? JSON.parse(xhr.responseText) : undefined;
      } catch {
        data = xhr.responseText;
      }
      if (xhr.status >= 200 && xhr.status < 300) resolve(data as T);
      else {
        try {
          fail(xhr.status, data, true);
        } catch (e) {
          reject(e);
        }
      }
    };
    xhr.onerror = () => reject(new NetworkError('upload failed'));
    xhr.ontimeout = () => reject(new NetworkError('timeout'));
    xhr.onabort = () => reject(new NetworkError('aborted'));
    xhr.send(form);
  });
}

export const api = {
  get: <T>(p: string, o?: RequestOptions) => request<T>('GET', p, o),
  post: <T>(p: string, body?: unknown, o?: RequestOptions) => request<T>('POST', p, { ...o, body: body ?? {} }),
  patch: <T>(p: string, body?: unknown, o?: RequestOptions) => request<T>('PATCH', p, { ...o, body: body ?? {} }),
  put: <T>(p: string, body?: unknown, o?: RequestOptions) => request<T>('PUT', p, { ...o, body: body ?? {} }),
  del: <T>(p: string, o?: RequestOptions) => request<T>('DELETE', p, o),
};

/** A query string from defined values only. */
export function qs(params: Record<string, string | number | boolean | null | undefined>): string {
  const parts = Object.entries(params)
    .filter(([, v]) => v !== undefined && v !== null && v !== '')
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`);
  return parts.length ? `?${parts.join('&')}` : '';
}

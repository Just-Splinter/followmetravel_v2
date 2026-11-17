import { useSyncExternalStore } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';
import { ApiError, configureClient, type ErrorKind } from '@/api/client';
import { endpoints } from '@/api/endpoints';
import type { SessionUser, TokenResponse } from '@/api/types';
import { deviceInfo } from './device';
import { resetLock } from './lock';
import { queue, stopQueueTimer } from './offline';
import { purgeQueryCache } from './query';
import { currentLocale } from './i18n';
import { isStaff } from './permissions';

/**
 * The session: an opaque bearer token in the secure store (Keychain / Keystore), never in
 * AsyncStorage (U-AUTH-01). Sliding expiry of 30 days, renewed when less than 7 days remain.
 * Signing out, an expired session or a remote revocation all end the same way: back to the
 * login screen with the local data purged (U-AUTH-03, E-02).
 */
export interface Session {
  token: string;
  expiresAt: string;
  user: SessionUser;
}

export const SESSION_KEY = 'fmt.session';
const RENEW_BEFORE = 7 * 86_400_000;

let session: Session | null = null;
let endReason: 'expired' | 'revoked' | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

/** Steps run at sign-out, registered by the modules that own the data (queue, cache, lock, push). */
type Cleanup = (reason: SignOutReason) => Promise<void> | void;
const cleanups: Cleanup[] = [];
export function onSignOut(fn: Cleanup) {
  cleanups.push(fn);
}

// What always leaves with the session (spec §8, U-AUTH-03): unsent queue, cached data, lock choice.
onSignOut(async () => {
  stopQueueTimer();
  await queue.clear();
  await purgeQueryCache();
  await resetLock();
});

export async function loadSession() {
  const raw = await SecureStore.getItemAsync(SESSION_KEY).catch(() => null);
  try {
    const parsed = raw ? (JSON.parse(raw) as Session) : null;
    session = parsed && parsed.token && parsed.user && isStaff(parsed.user.roles) ? parsed : null;
  } catch {
    session = null;
  }
  emit();
}

async function store(next: Session | null) {
  session = next;
  emit();
  if (next) await SecureStore.setItemAsync(SESSION_KEY, JSON.stringify(next));
  else await SecureStore.deleteItemAsync(SESSION_KEY).catch(() => undefined);
}

export const getSession = () => session;
export const getToken = () => session?.token ?? null;
export const consumeEndReason = () => {
  const r = endReason;
  endReason = null;
  return r;
};

export function useSession() {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => session,
  );
}

export class StaffOnlyError extends Error {
  constructor() {
    super('staff_only');
  }
}

/** Signs in with e-mail and password; refuses accounts without a staff role. */
export async function signIn(email: string, password: string): Promise<Session> {
  const res: TokenResponse = await endpoints.signIn(email.trim().toLowerCase(), password, await deviceInfo());
  if (!isStaff(res.user.roles)) throw new StaffOnlyError();
  const next = { token: res.token, expiresAt: res.expiresAt, user: res.user };
  await store(next);
  endReason = null;
  return next;
}

/** Renews the token when it nears expiry (the old one stays valid 60 s on the server). */
export async function renewIfNeeded(now = Date.now()) {
  if (!session) return;
  const expires = Date.parse(session.expiresAt);
  if (!Number.isFinite(expires) || expires - now > RENEW_BEFORE) return;
  try {
    const res = await endpoints.refreshToken();
    if (session) await store({ token: res.token, expiresAt: res.expiresAt, user: res.user });
  } catch {
    // A failed renewal is retried at the next launch; a 401 already signed the phone out.
  }
}

export type SignOutReason = 'user' | 'expired' | 'revoked';
let signingOut: Promise<void> | null = null;

/**
 * Ends the session. Asked by the person: the server is told (the push token goes with it). Ended
 * by the server (401): nothing to tell it. In every case the local data goes.
 */
export function signOut(reason: SignOutReason = 'user'): Promise<void> {
  signingOut ??= (async () => {
    if (reason === 'user' && session) await endpoints.signOut().catch(() => undefined);
    for (const fn of cleanups) await Promise.resolve(fn(reason)).catch(() => undefined);
    await AsyncStorage.multiRemove(['fmt.recent-searches']).catch(() => undefined);
    endReason = reason === 'user' ? null : reason;
    await store(null);
  })().finally(() => {
    signingOut = null;
  });
  return signingOut;
}

function onUnauthorized(kind: ErrorKind) {
  void signOut(kind === 'session_revoked' ? 'revoked' : 'expired');
}

configureClient({ getToken, getLocale: currentLocale, onUnauthorized });

/** Message for a failed sign-in (no hint about whether the account exists). */
export function signInErrorKey(e: unknown): 'login.invalid' | 'login.staffOnly' | 'error.rateLimited' | 'error.network' | 'login.missingConfig' | 'error.server' {
  if (e instanceof StaffOnlyError) return 'login.staffOnly';
  if (e instanceof ApiError) {
    if (e.code === 'missing_api_url') return 'login.missingConfig';
    if (e.kind === 'forbidden') return 'login.staffOnly';
    if (e.kind === 'rate_limited') return 'error.rateLimited';
    if (e.kind === 'server') return 'error.server';
    return 'login.invalid';
  }
  return 'error.network';
}

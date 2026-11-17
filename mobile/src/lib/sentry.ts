import * as Sentry from '@sentry/react-native';
import Constants from 'expo-constants';
import * as Updates from 'expo-updates';
import { scrubBreadcrumb, scrubEvent } from './scrub';

/**
 * Crash and slowness reports (spec §3, §8). On only when the build carries a DSN
 * (EXPO_PUBLIC_SENTRY_DSN, EAS environment); nothing personal leaves the phone: every event and
 * breadcrumb goes through the scrubber, PII and screenshots are off.
 */
export const SENTRY_DSN = String(process.env.EXPO_PUBLIC_SENTRY_DSN ?? '');
let started = false;

export function startSentry() {
  if (started || !SENTRY_DSN) return false;
  started = true;
  Sentry.init({
    dsn: SENTRY_DSN,
    environment: Updates.channel || (__DEV__ ? 'development' : 'production'),
    release: `ma.followmetravel.agence@${Constants.expoConfig?.version ?? '0.0.0'}`,
    dist: Updates.updateId ?? undefined,
    sendDefaultPii: false,
    attachScreenshot: false,
    attachViewHierarchy: false,
    enableAutoSessionTracking: true,
    tracesSampleRate: 0.1,
    maxBreadcrumbs: 50,
    beforeSend: (event) => scrubEvent(event as unknown as Parameters<typeof scrubEvent>[0]) as unknown as typeof event,
    beforeBreadcrumb: (crumb) => scrubBreadcrumb(crumb as unknown as Parameters<typeof scrubBreadcrumb>[0]) as unknown as typeof crumb | null,
  });
  return true;
}

export function captureError(error: unknown) {
  if (started) Sentry.captureException(error);
}

/** The signed-in member, by id only. */
export function setSentryUser(id: string | null) {
  if (started) Sentry.setUser(id ? { id } : null);
}

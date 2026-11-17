/** Lock delays offered in Profil (spec M1: 1, 5 or 15 minutes; 5 by default). */
export const LOCK_DELAYS = [1, 5, 15] as const;
export type LockDelay = (typeof LOCK_DELAYS)[number];
export const DEFAULT_LOCK_DELAY: LockDelay = 5;

export const isLockDelay = (v: unknown): v is LockDelay => LOCK_DELAYS.includes(v as LockDelay);

/**
 * Whether the app must ask for Face ID again when it comes back to the foreground: biometric
 * unlock is on and the app stayed in the background at least the chosen delay.
 */
export function shouldLock(opts: { enabled: boolean; backgroundAt: number | null; now: number; delayMinutes: number }): boolean {
  if (!opts.enabled || opts.backgroundAt === null) return false;
  return opts.now - opts.backgroundAt >= opts.delayMinutes * 60_000;
}

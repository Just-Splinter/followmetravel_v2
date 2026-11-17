import { useSyncExternalStore } from 'react';
import { AppState } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as LocalAuthentication from 'expo-local-authentication';
import { t } from './i18n';
import { DEFAULT_LOCK_DELAY, isLockDelay, shouldLock, type LockDelay } from './lockPolicy';

/**
 * Biometric lock (spec M1): after the first sign-in, Face ID / fingerprint unlocks the app; it
 * locks again after N minutes in the background (1, 5, 15). The token never leaves the secure
 * store; the lock only hides the app until the person proves it is them.
 */
type LockState = { enabled: boolean; delay: LockDelay; locked: boolean; offered: boolean };
const KEY = 'fmt.pref.lock';
let state: LockState = { enabled: false, delay: DEFAULT_LOCK_DELAY, locked: false, offered: false };
let backgroundAt: number | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
const save = () => AsyncStorage.setItem(KEY, JSON.stringify({ enabled: state.enabled, delay: state.delay, offered: state.offered })).catch(() => undefined);

/** At launch: a saved preference with biometrics on starts locked (cold start). */
export async function loadLock(signedIn: boolean) {
  const raw = await AsyncStorage.getItem(KEY).catch(() => null);
  try {
    const saved = raw ? (JSON.parse(raw) as Partial<LockState>) : {};
    state = { enabled: !!saved.enabled, delay: isLockDelay(saved.delay) ? saved.delay : DEFAULT_LOCK_DELAY, offered: !!saved.offered, locked: false };
  } catch {
    /* defaults */
  }
  state.locked = signedIn && state.enabled;
  emit();
}

let listening = false;
export function watchAppState() {
  if (listening) return;
  listening = true;
  AppState.addEventListener('change', (s) => {
    if (s === 'background') backgroundAt = Date.now();
    if (s === 'active') {
      if (shouldLock({ enabled: state.enabled, backgroundAt, now: Date.now(), delayMinutes: state.delay })) {
        state = { ...state, locked: true };
        emit();
      }
      backgroundAt = null;
    }
  });
}

export function useLock() {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => state,
  );
}

export const lockState = () => state;

export type BiometricKind = 'faceId' | 'fingerprint' | 'biometrics';

export async function biometricKind(): Promise<BiometricKind | null> {
  try {
    if (!(await LocalAuthentication.hasHardwareAsync()) || !(await LocalAuthentication.isEnrolledAsync())) return null;
    const types = await LocalAuthentication.supportedAuthenticationTypesAsync();
    if (types.includes(LocalAuthentication.AuthenticationType.FACIAL_RECOGNITION)) return 'faceId';
    if (types.includes(LocalAuthentication.AuthenticationType.FINGERPRINT)) return 'fingerprint';
    return 'biometrics';
  } catch {
    return null;
  }
}

export const biometricLabel = (k: BiometricKind | null) => t(k === 'faceId' ? 'lock.faceId' : k === 'fingerprint' ? 'lock.fingerprint' : 'lock.biometrics');

export async function authenticate(): Promise<boolean> {
  try {
    const res = await LocalAuthentication.authenticateAsync({ promptMessage: t('lock.prompt'), cancelLabel: t('common.cancel'), disableDeviceFallback: false });
    return res.success;
  } catch {
    return false;
  }
}

export async function unlock(): Promise<boolean> {
  const ok = await authenticate();
  if (ok) {
    state = { ...state, locked: false };
    emit();
  }
  return ok;
}

/** Turning biometrics on asks for it once, so it is known to work before the next lock. */
export async function setBiometric(enabled: boolean): Promise<boolean> {
  if (enabled && !(await authenticate())) return false;
  state = { ...state, enabled, offered: true, locked: false };
  emit();
  await save();
  return true;
}

export function markBiometricOffered() {
  state = { ...state, offered: true };
  emit();
  void save();
}

export function setLockDelay(delay: LockDelay) {
  state = { ...state, delay };
  emit();
  void save();
}

/** Sign-out: the next account chooses again. */
export async function resetLock() {
  state = { enabled: false, delay: DEFAULT_LOCK_DELAY, locked: false, offered: false };
  emit();
  await AsyncStorage.removeItem(KEY).catch(() => undefined);
}

import { useSyncExternalStore } from 'react';
import { I18nManager } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { getLocales } from 'expo-localization';
import { applyScript } from '@/theme';
import { ar } from './messages/ar';
import { ar2 } from './messages/ar2';
import { fr, type Message, type MessageKey as MessageKey1 } from './messages/fr';
import { fr2, type MessageKey2 } from './messages/fr2';
import { ar3 } from './messages/ar3';
import { fr3, type MessageKey3 } from './messages/fr3';
import { ar4 } from './messages/ar4';
import { fr4, type MessageKey4 } from './messages/fr4';
import { isLocale, pluralForm, type Locale } from './plural';

export type { Locale };

export type MessageKey = MessageKey1 | MessageKey2 | MessageKey3 | MessageKey4;
const FR: Record<MessageKey, Message> = { ...fr, ...fr2, ...fr3, ...fr4 };
const TABLES: Record<Locale, Record<MessageKey, Message>> = { fr: FR, ar: { ...ar, ...ar2, ...ar3, ...ar4 } };
const KEY = 'fmt.pref.locale';
let locale: Locale = 'fr';
const listeners = new Set<() => void>();

/** The saved language, else the phone's (Arabic if the phone is in Arabic, French otherwise). */
export async function loadLocale() {
  const saved = await AsyncStorage.getItem(KEY).catch(() => null);
  if (isLocale(saved)) locale = saved;
  else locale = getLocales()[0]?.languageCode === 'ar' ? 'ar' : 'fr';
  applyDirection();
  applyScript(locale === 'ar');
}

/**
 * React Native flips the layout only at the next launch: the direction is requested now and the
 * profile says it applies on restart. Text, fonts and formats switch immediately.
 */
function applyDirection() {
  const rtl = locale === 'ar';
  if (I18nManager.isRTL !== rtl) {
    I18nManager.allowRTL(rtl);
    I18nManager.forceRTL(rtl);
  }
}

/** True when the language changed but the layout direction waits for the next launch. */
export const directionPending = () => I18nManager.isRTL !== (locale === 'ar');

export function setLocale(l: Locale) {
  locale = l;
  applyDirection();
  applyScript(l === 'ar');
  listeners.forEach((fn) => fn());
  void AsyncStorage.setItem(KEY, l).catch(() => undefined);
}

/** Same, and waits until the choice is saved (before an immediate restart). */
export async function setLocaleSaved(l: Locale) {
  setLocale(l);
  await AsyncStorage.setItem(KEY, l).catch(() => undefined);
}

export const currentLocale = () => locale;

function interpolate(text: string, params: Record<string, unknown>) {
  return text.replace(/\{(\w+)\}/g, (m, name: string) => (params[name] === undefined || params[name] === null ? m : String(params[name])));
}

/** A message in the current language. A numeric `count` selects the plural form. */
export function t(key: MessageKey, params: Record<string, unknown> = {}, lang: Locale = locale): string {
  const entry = TABLES[lang][key] ?? FR[key];
  if (entry === undefined) return key;
  if (typeof entry === 'string') return interpolate(entry, params);
  const count = typeof params.count === 'number' ? params.count : 0;
  const form = pluralForm(lang, count);
  // French has no "zero" form in CLDR; a table may still give one for a better sentence.
  const text = (count === 0 ? entry.zero : undefined) ?? entry[form] ?? entry.other;
  return interpolate(text, params);
}

/** Whether a key exists (dynamic keys: event types, server groups). */
export const hasMessage = (key: string): key is MessageKey => key in FR;

export function useLocale() {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => locale,
  );
}

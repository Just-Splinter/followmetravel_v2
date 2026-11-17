import { useSyncExternalStore } from 'react';
import { I18nManager } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { getLocales } from 'expo-localization';
import { applyScript } from '@/theme';
import { ar } from './messages/ar';
import { fr, type Message, type MessageKey } from './messages/fr';
import { isLocale, pluralForm, type Locale } from './plural';

export type { Locale, MessageKey };

const TABLES: Record<Locale, Record<MessageKey, Message>> = { fr, ar };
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

export const currentLocale = () => locale;

function interpolate(text: string, params: Record<string, unknown>) {
  return text.replace(/\{(\w+)\}/g, (m, name: string) => (params[name] === undefined || params[name] === null ? m : String(params[name])));
}

/** A message in the current language. A numeric `count` selects the plural form. */
export function t(key: MessageKey, params: Record<string, unknown> = {}, lang: Locale = locale): string {
  const entry = TABLES[lang][key] ?? fr[key];
  if (entry === undefined) return key;
  if (typeof entry === 'string') return interpolate(entry, params);
  const count = typeof params.count === 'number' ? params.count : 0;
  const form = pluralForm(lang, count);
  // French has no "zero" form in CLDR; a table may still give one for a better sentence.
  const text = (count === 0 ? entry.zero : undefined) ?? entry[form] ?? entry.other;
  return interpolate(text, params);
}

/** Whether a key exists (dynamic keys: event types, server groups). */
export const hasMessage = (key: string): key is MessageKey => key in fr;

export function useLocale() {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => locale,
  );
}

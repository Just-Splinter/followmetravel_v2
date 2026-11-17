import { useSyncExternalStore } from 'react';
import { useColorScheme } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { dark, light, type Theme } from './tokens';

export * from './tokens';

// ---------------------------------------------------------------- preference (system / light / dark)

export type ThemePreference = 'system' | 'light' | 'dark';
const KEY = 'fmt.pref.theme';
let preference: ThemePreference = 'system';
const listeners = new Set<() => void>();

export async function loadThemePreference() {
  const v = await AsyncStorage.getItem(KEY).catch(() => null);
  if (v === 'light' || v === 'dark' || v === 'system') preference = v;
}

export function setThemePreference(p: ThemePreference) {
  preference = p;
  listeners.forEach((l) => l());
  void AsyncStorage.setItem(KEY, p).catch(() => undefined);
}

export function useThemePreference() {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => preference,
  );
}

export function resolveTheme(pref: ThemePreference, system: string | null | undefined): Theme {
  return (pref === 'system' ? system : pref) === 'dark' ? dark : light;
}

export function useTheme(): Theme {
  const system = useColorScheme();
  return resolveTheme(useThemePreference(), system);
}

// ---------------------------------------------------------------- type

/**
 * Fraunces for titles and figures, Instrument Sans for text. In Arabic, Amiri takes the serif
 * roles and IBM Plex Sans Arabic the text roles, with no letter-spacing (it breaks joined
 * letters) and taller lines for the Naskh ascenders. Applied once at launch, like the direction.
 */
export const fontFamily = {
  serif: 'Fraunces_600SemiBold',
  serifMedium: 'Fraunces_500Medium',
  serifItalic: 'Fraunces_400Regular_Italic',
  regular: 'InstrumentSans_400Regular',
  medium: 'InstrumentSans_500Medium',
  semibold: 'InstrumentSans_600SemiBold',
};

type FontStyle = { fontFamily: string; fontSize: number; lineHeight: number; letterSpacing?: number; textTransform?: 'uppercase'; fontVariant?: 'tabular-nums'[] };

export const font: Record<'hero' | 'display' | 'title' | 'subtitle' | 'figure' | 'figureLg' | 'count' | 'body' | 'bodyMedium' | 'bodyStrong' | 'caption' | 'captionMedium' | 'small' | 'label' | 'tab', FontStyle> = {
  hero: { fontFamily: fontFamily.serif, fontSize: 44, lineHeight: 48, letterSpacing: -1.4 },
  display: { fontFamily: fontFamily.serif, fontSize: 32, lineHeight: 36, letterSpacing: -1 },
  title: { fontFamily: fontFamily.serif, fontSize: 22, lineHeight: 27, letterSpacing: -0.5 },
  subtitle: { fontFamily: fontFamily.serifMedium, fontSize: 18, lineHeight: 23, letterSpacing: -0.3 },
  figure: { fontFamily: fontFamily.serifMedium, fontSize: 20, lineHeight: 24, fontVariant: ['tabular-nums'] },
  figureLg: { fontFamily: fontFamily.serifMedium, fontSize: 40, lineHeight: 44, letterSpacing: -1.2, fontVariant: ['tabular-nums'] },
  count: { fontFamily: fontFamily.serifItalic, fontSize: 20, lineHeight: 24 },
  body: { fontFamily: fontFamily.regular, fontSize: 15, lineHeight: 22 },
  bodyMedium: { fontFamily: fontFamily.medium, fontSize: 15, lineHeight: 20 },
  bodyStrong: { fontFamily: fontFamily.semibold, fontSize: 15, lineHeight: 20 },
  caption: { fontFamily: fontFamily.regular, fontSize: 13, lineHeight: 18 },
  captionMedium: { fontFamily: fontFamily.medium, fontSize: 13, lineHeight: 18 },
  small: { fontFamily: fontFamily.regular, fontSize: 12, lineHeight: 16 },
  label: { fontFamily: fontFamily.semibold, fontSize: 11, lineHeight: 14, letterSpacing: 1.2, textTransform: 'uppercase' },
  tab: { fontFamily: fontFamily.medium, fontSize: 10, lineHeight: 13 },
};

const ARABIC: Record<string, string> = {
  Fraunces_600SemiBold: 'Amiri_700Bold',
  Fraunces_500Medium: 'Amiri_700Bold',
  Fraunces_400Regular_Italic: 'Amiri_400Regular',
  InstrumentSans_400Regular: 'IBMPlexSansArabic_400Regular',
  InstrumentSans_500Medium: 'IBMPlexSansArabic_500Medium',
  InstrumentSans_600SemiBold: 'IBMPlexSansArabic_600SemiBold',
};
const LATIN = { ...fontFamily };
const LATIN_FONT = JSON.parse(JSON.stringify(font)) as typeof font;

let arabicApplied = false;
/** Switches the type scale to the Arabic families (called at launch, before the first render). */
export function applyScript(arabic: boolean) {
  if (arabic === arabicApplied) return;
  arabicApplied = arabic;
  for (const [name, style] of Object.entries(font) as [keyof typeof font, FontStyle][]) {
    const base = LATIN_FONT[name];
    if (!arabic) {
      Object.assign(style, base);
      continue;
    }
    const serif = base.fontFamily.startsWith('Fraunces');
    style.fontFamily = ARABIC[base.fontFamily] ?? base.fontFamily;
    style.letterSpacing = 0;
    style.lineHeight = Math.round(base.fontSize * (serif ? 1.5 : 1.45));
  }
  for (const k of Object.keys(fontFamily) as (keyof typeof fontFamily)[]) fontFamily[k] = arabic ? (ARABIC[LATIN[k]] ?? LATIN[k]) : LATIN[k];
}

/** Ink-tinted shadows, only for surfaces that genuinely float (dock, sheet, + button). */
export function shadow(th: Theme, level: 'sm' | 'md' | 'float' = 'md') {
  const map = {
    sm: { shadowOffset: { width: 0, height: 2 }, shadowRadius: 8, shadowOpacity: th.isDark ? 0.4 : 0.08, elevation: 2 },
    md: { shadowOffset: { width: 0, height: 10 }, shadowRadius: 24, shadowOpacity: th.isDark ? 0.5 : 0.12, elevation: 6 },
    float: { shadowOffset: { width: 0, height: 12 }, shadowRadius: 28, shadowOpacity: th.isDark ? 0.6 : 0.16, elevation: 16 },
  };
  return { shadowColor: th.shadow, ...map[level] };
}

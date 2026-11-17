export type Locale = 'fr' | 'ar';
export type PluralForm = 'zero' | 'one' | 'two' | 'few' | 'many' | 'other';

/** CLDR cardinal rules for French and Arabic (Hermes has no Intl.PluralRules). */
export function pluralForm(locale: Locale, n: number): PluralForm {
  const abs = Math.abs(n);
  if (locale === 'fr') return abs < 2 ? 'one' : 'other';
  if (!Number.isInteger(abs)) return 'other';
  if (abs === 0) return 'zero';
  if (abs === 1) return 'one';
  if (abs === 2) return 'two';
  const mod = abs % 100;
  if (mod >= 3 && mod <= 10) return 'few';
  if (mod >= 11 && mod <= 99) return 'many';
  return 'other';
}

export const isLocale = (v: unknown): v is Locale => v === 'fr' || v === 'ar';

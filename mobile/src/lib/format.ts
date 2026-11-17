import type { Locale } from './plural';

/**
 * Amounts and dates, without Intl (Hermes support varies per platform and build). Spec §6:
 * "13 980 DH" with a narrow no-break space (U+202F) and tabular figures; Latin digits are kept in
 * Arabic for amounts and references; dates "17/11" or "mar. 17 nov.". Amounts are only displayed:
 * every figure that commits the agency comes from the API.
 */
export const NNBSP = ' ';
const MINUS = '−';

const CURRENCY: Record<Locale, string> = { fr: 'DH', ar: 'درهم' };

/** 13980 → "13 980", 1250.5 → "1 250,50". */
export function formatNumber(value: number, _locale: Locale = 'fr'): string {
  if (!Number.isFinite(value)) return '—';
  const negative = value < 0;
  const abs = Math.abs(value);
  const cents = Math.round(abs * 100) % 100;
  const whole = Math.floor(Math.round(abs * 100) / 100);
  const grouped = String(whole).replace(/\B(?=(\d{3})+(?!\d))/g, NNBSP);
  const text = cents ? `${grouped},${String(cents).padStart(2, '0')}` : grouped;
  return negative && (whole || cents) ? `${MINUS}${text}` : text;
}

/** 13980 → "13 980 DH" (fr) / "13 980 درهم" (ar). */
export function formatMoney(value: number | null | undefined, locale: Locale = 'fr'): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  return `${formatNumber(value, locale)}${NNBSP}${CURRENCY[locale]}`;
}

export const currencyLabel = (locale: Locale) => CURRENCY[locale];

/** 12 → "+12 %" (signed) / "12 %"; Arabic uses the Arabic percent sign "٪". */
export function formatPercent(value: number | null | undefined, locale: Locale = 'fr', signed = false): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  const rounded = Math.round(value);
  const sign = signed && rounded > 0 ? '+' : rounded < 0 ? MINUS : '';
  return `${sign}${Math.abs(rounded)}${NNBSP}${locale === 'ar' ? '٪' : '%'}`;
}

/** Share of a target, bounded to 0–100 for progress bars (display only). */
export function ratio(part: number | null | undefined, whole: number | null | undefined): number {
  if (!part || !whole || whole <= 0) return 0;
  return Math.max(0, Math.min(1, part / whole));
}

/** Parses what the person typed: "9 980", "9980,50", "9.980" → 9980 / 9980.5. NaN when not a number. */
export function parseAmount(text: string): number {
  const cleaned = text.replace(/[\s  ]/g, '').replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)));
  if (!cleaned) return NaN;
  // A dot followed by exactly three digits is a thousands separator ("9.980"); otherwise a decimal.
  const normalized = /^\d{1,3}(\.\d{3})+$/.test(cleaned) ? cleaned.replace(/\./g, '') : cleaned.replace(',', '.');
  if (!/^\d+(\.\d{1,2})?$/.test(normalized)) return NaN;
  return Number(normalized);
}

// ---------------------------------------------------------------- dates

const MONTHS: Record<Locale, string[]> = {
  fr: ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'],
  // Moroccan month names, as on the agency's documents.
  ar: ['يناير', 'فبراير', 'مارس', 'أبريل', 'ماي', 'يونيو', 'يوليوز', 'غشت', 'شتنبر', 'أكتوبر', 'نونبر', 'دجنبر'],
};
const MONTHS_SHORT: Record<Locale, string[]> = {
  fr: ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'],
  ar: MONTHS.ar,
};
const WEEKDAYS: Record<Locale, string[]> = {
  fr: ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'],
  ar: ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'],
};
const WEEKDAYS_SHORT: Record<Locale, string[]> = {
  fr: ['dim.', 'lun.', 'mar.', 'mer.', 'jeu.', 'ven.', 'sam.'],
  ar: WEEKDAYS.ar,
};

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

/**
 * A calendar date (YYYY-MM-DD) is a day, not an instant: it is read in local time so that
 * "2026-11-25" stays the 25th whatever the phone's time zone. Timestamps are ISO 8601 instants.
 */
export function toDate(value: string | Date): Date {
  if (value instanceof Date) return value;
  const m = ISO_DATE.exec(value);
  if (m) return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return new Date(value);
}

const pad = (n: number) => String(n).padStart(2, '0');
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** "Mardi 17 novembre" / "الثلاثاء 17 نونبر". */
export function formatLongDay(value: string | Date, locale: Locale = 'fr'): string {
  const d = toDate(value);
  return `${cap(WEEKDAYS[locale][d.getDay()])} ${d.getDate()} ${MONTHS[locale][d.getMonth()]}`;
}

/** "mar. 17 nov." */
export function formatWeekdayShort(value: string | Date, locale: Locale = 'fr'): string {
  const d = toDate(value);
  return `${WEEKDAYS_SHORT[locale][d.getDay()]} ${d.getDate()} ${MONTHS_SHORT[locale][d.getMonth()]}`;
}

/** "25 nov." / "25 نونبر". */
export function formatDayMonth(value: string | Date, locale: Locale = 'fr'): string {
  const d = toDate(value);
  return `${d.getDate()} ${MONTHS_SHORT[locale][d.getMonth()]}`;
}

/** "5 décembre" (full month name, for the dossier header). */
export function formatDayMonthLong(value: string | Date, locale: Locale = 'fr'): string {
  const d = toDate(value);
  return `${d.getDate()} ${MONTHS[locale][d.getMonth()]}`;
}

/** "nov." for the date blocks (upper-cased by the label style in French). */
export function formatMonthShort(value: string | Date, locale: Locale = 'fr'): string {
  return MONTHS_SHORT[locale][toDate(value).getMonth()];
}

/** "novembre" */
export function formatMonth(value: string | Date, locale: Locale = 'fr'): string {
  return MONTHS[locale][toDate(value).getMonth()];
}

/** The month before, for "vs octobre". */
export function previousMonthName(value: string | Date, locale: Locale = 'fr'): string {
  const d = toDate(value);
  return MONTHS[locale][(d.getMonth() + 11) % 12];
}

/** "17/11" */
export function formatShortDate(value: string | Date): string {
  const d = toDate(value);
  return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}`;
}

/** "17/11/2026" */
export function formatFullDate(value: string | Date): string {
  const d = toDate(value);
  return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()}`;
}

/** "10:42" (24 h, as in Morocco). */
export function formatTime(value: string | Date): string {
  const d = toDate(value);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** The local calendar date of an instant, YYYY-MM-DD. */
export function isoDay(value: Date = new Date()): string {
  return `${value.getFullYear()}-${pad(value.getMonth() + 1)}-${pad(value.getDate())}`;
}

/** Whole days from today to a calendar date (negative when past). */
export function daysUntil(date: string, now: Date = new Date()): number {
  const target = toDate(date);
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.round((target.getTime() - today.getTime()) / 86_400_000);
}

export type DayBucket = 'today' | 'yesterday' | 'earlier';
export function dayBucket(value: string | Date, now: Date = new Date()): DayBucket {
  const d = toDate(value);
  const diff = daysUntil(isoDay(d), now);
  return diff === 0 ? 'today' : diff === -1 ? 'yesterday' : 'earlier';
}

/**
 * A notification time, as in the mockup: "9 min" within the hour, "11:02" today, "hier 18:40"
 * yesterday, "15/11" before. `minutes` and `yesterday` are the translated patterns.
 */
export function formatStamp(value: string | Date, now: Date, words: { minutes: (n: number) => string; yesterday: (time: string) => string }): string {
  const d = toDate(value);
  const minutes = Math.floor((now.getTime() - d.getTime()) / 60_000);
  if (minutes >= 0 && minutes < 60) return words.minutes(Math.max(1, minutes));
  const bucket = dayBucket(d, now);
  if (bucket === 'today') return formatTime(d);
  if (bucket === 'yesterday') return words.yesterday(formatTime(d));
  return formatShortDate(d);
}

/** "FMT-20261117-K4PZ" stays as is; Latin digits in every language. */
export const formatRef = (ref: string | null | undefined) => ref ?? '';

/** Two initials from a name: "Nadia Benali" → "NB"; Arabic names keep their first letters. */
export function initials(name: string | null | undefined): string {
  const parts = (name ?? '').trim().split(/\s+/).filter(Boolean);
  const letters = parts.slice(0, 2).map((p) => p.charAt(0));
  return letters.join('').toUpperCase() || '·';
}

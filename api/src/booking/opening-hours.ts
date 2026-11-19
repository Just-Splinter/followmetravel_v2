// Délais du parcours de réservation comptés en heures d'ouverture de l'agence
// (docs/parcours-reservation.md §2) : plages horaires par jour de semaine et
// jours fermés, à l'heure de Casablanca (tzdata embarquée, api/assets/icu-tz).
// Une offre de 2 h envoyée lundi à 18 h 30 (fermeture 19 h) expire mardi à 10 h 30.

export const AGENCY_TZ = "Africa/Casablanca";
export const WEEK_DAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"] as const;
export type WeekDay = (typeof WEEK_DAYS)[number];
export interface TimeRange {
  from: string;
  to: string;
}
export type WeeklyHours = Record<WeekDay, TimeRange[]>;

/** Lundi–samedi 9 h–19 h, fermé le dimanche. */
export const DEFAULT_OPENING_HOURS: WeeklyHours = {
  sun: [],
  mon: [{ from: "09:00", to: "19:00" }],
  tue: [{ from: "09:00", to: "19:00" }],
  wed: [{ from: "09:00", to: "19:00" }],
  thu: [{ from: "09:00", to: "19:00" }],
  fri: [{ from: "09:00", to: "19:00" }],
  sat: [{ from: "09:00", to: "19:00" }],
};

const MINUTE = 60_000;
const DAY = 86_400_000;
/** Au-delà, l'agence est considérée sans horaires (réglage vide) : temps continu. */
const MAX_DAYS = 400;

const minutesOf = (hhmm: unknown): number | null => {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm ?? "").trim());
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h > 24 || min > 59 || (h === 24 && min > 0)) return null;
  return h * 60 + min;
};
const hhmm = (minutes: number) => `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;

/** Plages d'un jour, triées et fusionnées ; les plages invalides sont ignorées. */
function dayRanges(raw: unknown): [number, number][] {
  const list = Array.isArray(raw) ? raw : [];
  const ranges = list
    .map((r) => [minutesOf((r as TimeRange)?.from), minutesOf((r as TimeRange)?.to)] as const)
    .filter((r): r is [number, number] => r[0] !== null && r[1] !== null && r[1] > r[0])
    .sort((a, b) => a[0] - b[0]);
  const merged: [number, number][] = [];
  for (const [a, b] of ranges) {
    const last = merged[merged.length - 1];
    if (last && a <= last[1]) last[1] = Math.max(last[1], b);
    else merged.push([a, b]);
  }
  return merged;
}

/** Réglage de la fiche agence → horaires propres (défaut si absent ou illisible). */
export function parseWeeklyHours(raw: unknown): WeeklyHours {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return DEFAULT_OPENING_HOURS;
  const src = raw as Record<string, unknown>;
  return Object.fromEntries(WEEK_DAYS.map((d) => [d, dayRanges(src[d]).map(([a, b]) => ({ from: hhmm(a), to: hhmm(b) }))])) as WeeklyHours;
}

export function parseClosedDays(raw: unknown): string[] {
  const list = Array.isArray(raw) ? raw : [];
  return [...new Set(list.map((d) => String(d ?? "").trim()).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)))].sort();
}

export interface Schedule {
  week: [number, number][][];
  closed: Set<string>;
  tz: string;
}

export function openingSchedule(hours: WeeklyHours, closedDays: string[], tz = AGENCY_TZ): Schedule {
  return { week: WEEK_DAYS.map((d) => dayRanges(hours[d])), closed: new Set(closedDays), tz };
}

/** Décalage (ms) du fuseau à un instant donné. */
export function tzOffset(at: number, tz: string): number {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" })
      .formatToParts(new Date(at))
      .map((p) => [p.type, p.value]),
  );
  const local = Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day), Number(parts.hour), Number(parts.minute), Number(parts.second));
  return local - Math.floor(at / 1000) * 1000;
}

const toLocal = (t: number, tz: string) => t + tzOffset(t, tz);
const fromLocal = (local: number, tz: string) => {
  const guess = local - tzOffset(local, tz);
  return local - tzOffset(guess, tz);
};

const hasOpening = (s: Schedule) => s.week.some((d) => d.length > 0);

/** Segments d'ouverture d'un jour local (ms « locaux »), fermé → aucun. */
function segments(dayStart: number, s: Schedule): [number, number][] {
  const d = new Date(dayStart);
  if (s.closed.has(d.toISOString().slice(0, 10))) return [];
  return s.week[d.getUTCDay()].map(([a, b]) => [dayStart + a * MINUTE, dayStart + b * MINUTE]);
}

/** Instant atteint après `minutes` minutes d'ouverture à partir de `start`. */
export function addOpeningMinutes(start: Date, minutes: number, s: Schedule): Date {
  if (!hasOpening(s)) return new Date(start.getTime() + minutes * MINUTE);
  let remaining = Math.max(0, minutes) * MINUTE;
  let local = toLocal(start.getTime(), s.tz);
  for (let i = 0; i < MAX_DAYS; i++) {
    const dayStart = Math.floor(local / DAY) * DAY;
    for (const [a, b] of segments(dayStart, s)) {
      const from = Math.max(a, local);
      if (b <= from) continue;
      if (remaining <= b - from) return new Date(fromLocal(from + remaining, s.tz));
      remaining -= b - from;
      local = b;
    }
    local = dayStart + DAY;
  }
  return new Date(start.getTime() + minutes * MINUTE);
}

/** Minutes d'ouverture entre deux instants (0 si `to` ≤ `from`). */
export function openingMinutesBetween(from: Date, to: Date, s: Schedule): number {
  if (to.getTime() <= from.getTime()) return 0;
  if (!hasOpening(s)) return (to.getTime() - from.getTime()) / MINUTE;
  const a = toLocal(from.getTime(), s.tz);
  const b = toLocal(to.getTime(), s.tz);
  let total = 0;
  for (let day = Math.floor(a / DAY) * DAY, i = 0; day < b && i < MAX_DAYS; day += DAY, i++) {
    for (const [x, y] of segments(day, s)) total += Math.max(0, Math.min(y, b) - Math.max(x, a));
  }
  return total / MINUTE;
}

/**
 * Échéance d'une étape : `hours` heures d'ouverture après `start`, ou
 * l'option fournisseur (échéance absolue) si elle tombe plus tôt.
 */
export function stepDeadline(start: Date, hours: number, s: Schedule, supplierOptionUntil?: string | null): Date {
  const counted = addOpeningMinutes(start, hours * 60, s);
  const option = supplierOptionUntil ? new Date(supplierOptionUntil) : null;
  return option && !Number.isNaN(option.getTime()) && option < counted ? option : counted;
}

/** « jeudi 20 novembre 2026 à 10 h 30 », heure de l'agence. */
export function frDateTime(at: Date | string | null | undefined, tz = AGENCY_TZ): string {
  if (!at) return "";
  const d = new Date(at);
  if (Number.isNaN(d.getTime())) return "";
  const day = new Intl.DateTimeFormat("fr-FR", { timeZone: tz, weekday: "long", day: "numeric", month: "long", year: "numeric" }).format(d);
  const time = new Intl.DateTimeFormat("fr-FR", { timeZone: tz, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(d).replace(":", " h ");
  return `${day} à ${time}`;
}

/** ISO 8601 avec le décalage de l'agence (« 2026-11-20T10:30:00+00:00 »). */
export function isoWithOffset(at: Date, tz = AGENCY_TZ): string {
  const off = tzOffset(at.getTime(), tz);
  const local = new Date(Math.floor(at.getTime() / 1000) * 1000 + off).toISOString().slice(0, 19);
  const sign = off < 0 ? "-" : "+";
  const abs = Math.abs(off) / MINUTE;
  return `${local}${sign}${String(Math.floor(abs / 60)).padStart(2, "0")}:${String(abs % 60).padStart(2, "0")}`;
}

/** Jour (AAAA-MM-JJ) à l'heure de l'agence. */
export function agencyDay(at: Date, tz = AGENCY_TZ): string {
  return new Date(toLocal(at.getTime(), tz)).toISOString().slice(0, 10);
}

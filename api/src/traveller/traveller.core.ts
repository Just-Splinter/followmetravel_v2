import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Follow Me Traveller — règles pures (sans base ni réseau), testées dans
 * test/traveller.test.ts : textes multilingues, validation des fiches pays et
 * des signalements, agrégation des signalements, jour du voyage, jeton du Pass.
 */

export const LANGS = ["fr", "en", "ar"] as const;
export type Lang = (typeof LANGS)[number];
export type Text = Partial<Record<Lang, string>>;

export const ENTRY_STATUSES = ["visa_free", "evisa", "visa_on_arrival", "visa", "unknown"] as const;
export type EntryStatus = (typeof ENTRY_STATUSES)[number];

export const REPORT_KINDS = ["appointment_delay", "documents", "refusal", "arrival"] as const;
export type ReportKind = (typeof REPORT_KINDS)[number];

export const ALERT_LEVELS = ["info", "action", "resolved"] as const;
export type AlertLevel = (typeof ALERT_LEVELS)[number];

/** Une règle d'entrée vérifiée il y a plus de 30 jours est « à revérifier ». */
export const STALE_DAYS = 30;
/** Fenêtre des signalements comptés dans la synthèse publique. */
export const REPORT_WINDOW_DAYS = 30;

const DAY_MS = 86_400_000;
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

export type Result<T> = { value: T } | { error: string };

/* ── Textes multilingues ─────────────────────────────────────────────── */

const clip = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");
const clipBlock = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/\r\n?/g, "\n").trim().slice(0, max) : "");

/** { fr, en, ar } nettoyé : chaînes coupées à `max`, langues vides retirées. */
export function cleanText(v: unknown, max: number, block = false): Text {
  const out: Text = {};
  if (!v || typeof v !== "object") return out;
  for (const lang of LANGS) {
    const s = block ? clipBlock((v as Record<string, unknown>)[lang], max) : clip((v as Record<string, unknown>)[lang], max);
    if (s) out[lang] = s;
  }
  return out;
}

export function cleanTextList(v: unknown, maxItems: number, maxLen: number): Text[] {
  return (Array.isArray(v) ? v : []).map((x) => cleanText(x, maxLen)).filter((t) => !!t.fr).slice(0, maxItems);
}

/** Texte dans la langue demandée, sinon en français, sinon la première langue remplie. */
export function pick(text: Text | null | undefined, lang: Lang): string {
  if (!text) return "";
  return text[lang] || text.fr || LANGS.map((l) => text[l]).find(Boolean) || "";
}

export const isLang = (v: unknown): v is Lang => LANGS.includes(v as Lang);

export function slugify(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
}

/* ── Fiche pays ──────────────────────────────────────────────────────── */

export interface CountryInput {
  code: string;
  slug: string;
  name: Text;
  region: string;
  entryStatus: EntryStatus;
  maxStayDays: number | null;
  requirements: Text[];
  notes: Text;
  summary: Text;
  cities: string[];
  sourceUrl: string;
  heroImage: string;
  heroCredit: string;
  fromPriceMad: number | null;
}

const intOrNull = (v: unknown, min: number, max: number): number | null | "invalid" => {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isInteger(n) && n >= min && n <= max ? n : "invalid";
};

/** Valide la fiche envoyée par le dashboard. `code` vient de l'URL (ISO 3166-1 alpha-2). */
export function validateCountry(code: string, body: Record<string, unknown>): Result<CountryInput> {
  const iso = String(code ?? "").toUpperCase();
  if (!/^[A-Z]{2}$/.test(iso)) return { error: "Code pays ISO à deux lettres attendu (ex. TN)." };
  const name = cleanText(body.name, 80);
  if (!name.fr) return { error: "Nom du pays en français obligatoire." };
  const entryStatus = String(body.entryStatus ?? "unknown") as EntryStatus;
  if (!ENTRY_STATUSES.includes(entryStatus)) return { error: "Statut d'entrée inconnu." };
  const maxStayDays = intOrNull(body.maxStayDays, 1, 365);
  if (maxStayDays === "invalid") return { error: "Durée de séjour : un nombre de jours entre 1 et 365." };
  const fromPriceMad = intOrNull(body.fromPriceMad, 0, 10_000_000);
  if (fromPriceMad === "invalid") return { error: "Prix « dès » : un montant entier en dirhams." };
  const sourceUrl = clip(body.sourceUrl, 500);
  if (sourceUrl && !/^https:\/\//.test(sourceUrl)) return { error: "Source : une adresse https:// officielle." };
  const slug = slugify(clip(body.slug, 60) || name.fr);
  if (!slug) return { error: "Adresse de la fiche (slug) invalide." };
  const heroImage = clip(body.heroImage, 500);
  if (heroImage && !(/^https:\/\//.test(heroImage) || /^[a-zA-Z0-9._-]{1,80}$/.test(heroImage))) return { error: "Photo : identifiant de fichier ou adresse https://." };
  return {
    value: {
      code: iso,
      slug,
      name,
      region: clip(body.region, 40),
      entryStatus,
      maxStayDays,
      requirements: cleanTextList(body.requirements, 20, 300),
      notes: cleanText(body.notes, 2000, true),
      summary: cleanText(body.summary, 300),
      cities: (Array.isArray(body.cities) ? body.cities : []).map((c) => clip(c, 40)).filter(Boolean).slice(0, 12),
      sourceUrl,
      heroImage,
      heroCredit: clip(body.heroCredit, 300),
      fromPriceMad,
    },
  };
}

/** null : jamais vérifiée. */
export function isStale(verifiedAt: Date | string | null | undefined, now: Date, days = STALE_DAYS): boolean | null {
  if (!verifiedAt) return null;
  const t = new Date(verifiedAt).getTime();
  if (Number.isNaN(t)) return null;
  return now.getTime() - t > days * DAY_MS;
}

/* ── Signalements ────────────────────────────────────────────────────── */

export interface ReportInput {
  countrySlug: string;
  kind: ReportKind;
  city: string;
  days: number | null;
  text: string;
  lang: Lang;
}

export function validateReport(body: Record<string, unknown>): Result<ReportInput> {
  const countrySlug = slugify(clip(body.country, 60));
  if (!countrySlug) return { error: "Pays manquant." };
  const kind = String(body.kind ?? "") as ReportKind;
  if (!REPORT_KINDS.includes(kind)) return { error: "Type de signalement inconnu." };
  const days = intOrNull(body.days, 0, 365);
  if (days === "invalid") return { error: "Délai : un nombre de jours entre 0 et 365." };
  if (kind === "appointment_delay" && days === null) return { error: "Délai du rendez-vous manquant." };
  const text = clipBlock(body.text, 600);
  if (kind !== "appointment_delay" && text.length < 5) return { error: "Décrivez en quelques mots ce que vous avez vécu." };
  const lang = isLang(body.lang) ? body.lang : "fr";
  return { value: { countrySlug, kind, city: clip(body.city, 60), days, text, lang } };
}

export interface ReportRow {
  kind: string;
  city: string;
  days: number | null;
  created_at: Date | string;
}

export function median(values: number[]): number | null {
  const v = values.filter((n) => Number.isFinite(n)).sort((a, b) => a - b);
  if (!v.length) return null;
  const mid = Math.floor(v.length / 2);
  return v.length % 2 ? v[mid] : Math.round((v[mid - 1] + v[mid]) / 2);
}

export interface ReportSummary {
  count: number;
  appointmentDelay: { medianDays: number | null; count: number; byCity: { city: string; medianDays: number; count: number }[] };
  byKind: Partial<Record<ReportKind, number>>;
}

/** Synthèse des signalements APPROUVÉS sur la fenêtre (les lignes reçues sont déjà approuvées). */
export function summarizeReports(rows: ReportRow[], now: Date, windowDays = REPORT_WINDOW_DAYS): ReportSummary {
  const since = now.getTime() - windowDays * DAY_MS;
  const recent = rows.filter((r) => new Date(r.created_at).getTime() >= since);
  const byKind: Partial<Record<ReportKind, number>> = {};
  for (const r of recent) if (REPORT_KINDS.includes(r.kind as ReportKind)) byKind[r.kind as ReportKind] = (byKind[r.kind as ReportKind] ?? 0) + 1;
  const delays = recent.filter((r) => r.kind === "appointment_delay" && typeof r.days === "number");
  const cities = new Map<string, number[]>();
  for (const r of delays) {
    const city = r.city || "";
    if (!city) continue;
    cities.set(city, [...(cities.get(city) ?? []), r.days as number]);
  }
  return {
    count: recent.length,
    appointmentDelay: {
      medianDays: median(delays.map((r) => r.days as number)),
      count: delays.length,
      byCity: [...cities.entries()]
        .map(([city, d]) => ({ city, medianDays: median(d) as number, count: d.length }))
        .sort((a, b) => b.count - a.count || a.city.localeCompare(b.city)),
    },
    byKind,
  };
}

/* ── Follow Me Pass ──────────────────────────────────────────────────── */

const RES_ID = /^[a-zA-Z0-9]{8,40}$/;
const PASS_TOKEN_LENGTH = 32;

/** Jeton du Pass : HMAC de l'id, distinct de celui du dossier (il n'ouvre que la consultation). */
export function passToken(id: string, secret: string): string {
  return createHmac("sha256", secret).update(`traveller-pass:${id}`).digest("base64url").slice(0, PASS_TOKEN_LENGTH);
}

export function validPassToken(id: string, token: unknown, secret: string): boolean {
  if (!RES_ID.test(id) || typeof token !== "string" || token.length !== PASS_TOKEN_LENGTH) return false;
  return timingSafeEqual(Buffer.from(token), Buffer.from(passToken(id, secret)));
}

export function passUrl(siteUrl: string, id: string, secret: string): string {
  return `${siteUrl.replace(/\/$/, "")}/pass/${encodeURIComponent(id)}?t=${passToken(id, secret)}`;
}

export const isReservationId = (id: string) => RES_ID.test(id);

export interface TripPhase {
  phase: "before" | "during" | "after" | "unknown";
  /** Jour du voyage (1 = jour du départ) pendant le voyage. */
  day: number | null;
  /** Jours avant le départ (phase « before »). */
  daysToGo: number | null;
  totalDays: number | null;
}

const dayNumber = (iso: string) => Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)) / DAY_MS;

/** Où en est le voyage à la date `today` (AAAA-MM-JJ, heure du Maroc). */
export function tripPhase(start: unknown, end: unknown, today: string): TripPhase {
  if (typeof start !== "string" || !ISO_DAY.test(start.slice(0, 10)) || !ISO_DAY.test(today)) return { phase: "unknown", day: null, daysToGo: null, totalDays: null };
  const s = dayNumber(start.slice(0, 10));
  const e = typeof end === "string" && ISO_DAY.test(end.slice(0, 10)) ? Math.max(dayNumber(end.slice(0, 10)), s) : s;
  const t = dayNumber(today);
  const totalDays = e - s + 1;
  if (t < s) return { phase: "before", day: null, daysToGo: s - t, totalDays };
  if (t > e) return { phase: "after", day: null, daysToGo: null, totalDays };
  return { phase: "during", day: t - s + 1, daysToGo: null, totalDays };
}

export interface ProgramDay {
  num: string;
  title: string;
  theme: string;
  activities: { label: string; optional: boolean }[];
}

/** Jours du programme d'un package (`pkg.days`), nettoyés. */
export function programDays(raw: unknown): ProgramDay[] {
  return (Array.isArray(raw) ? raw : [])
    .map((d, i) => {
      const x = (d ?? {}) as Record<string, unknown>;
      return {
        num: clip(String(x.num ?? i + 1), 10),
        title: clip(x.title, 200),
        theme: clip(x.theme, 200),
        activities: (Array.isArray(x.activities) ? x.activities : [])
          .map((a) => (typeof a === "string" ? { label: clip(a, 200), optional: false } : { label: clip((a as Record<string, unknown>)?.label, 200), optional: (a as Record<string, unknown>)?.optional === true }))
          .filter((a) => a.label),
      };
    })
    .filter((d) => d.title || d.activities.length);
}

/** Le jour N du programme : par son numéro, sinon par sa position. */
export function programDay(days: ProgramDay[], n: number | null): ProgramDay | null {
  if (!n || n < 1) return null;
  return days.find((d) => d.num === String(n)) ?? days[n - 1] ?? null;
}

export interface EmergencyContact {
  label: string;
  phone: string;
}

export function cleanEmergency(v: unknown): EmergencyContact[] {
  return (Array.isArray(v) ? v : [])
    .map((x) => ({ label: clip((x as Record<string, unknown>)?.label, 80), phone: clip((x as Record<string, unknown>)?.phone, 30).replace(/[^\d+ ]/g, "") }))
    .filter((c) => c.label && c.phone.replace(/\D/g, "").length >= 6)
    .slice(0, 8);
}

export interface AlertInput {
  level: AlertLevel;
  title: string;
  body: string;
  email: boolean;
}

export function validateAlert(body: Record<string, unknown>): Result<AlertInput> {
  const level = String(body.level ?? "info") as AlertLevel;
  if (!ALERT_LEVELS.includes(level)) return { error: "Niveau d'alerte inconnu." };
  const title = clip(body.title, 140);
  if (title.length < 3) return { error: "Titre de l'alerte obligatoire." };
  return { value: { level, title, body: clipBlock(body.body, 2000), email: body.email !== false } };
}

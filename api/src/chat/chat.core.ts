import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

/**
 * Conversations clients (WhatsApp et chat du site) — fonctions pures,
 * testées dans api/test/chat.test.ts : identité (numéros marocains, BSUID),
 * fenêtre de 24 h, réglages (valeurs par défaut et validation de ce que
 * renvoie le dashboard), horaires, validateur des réponses de l'agent.
 */

export type Channel = "whatsapp" | "web";
export const CHANNELS: Channel[] = ["whatsapp", "web"];
export const isChannel = (v: unknown): v is Channel => CHANNELS.includes(v as Channel);

export type Origin = "contact" | "agent" | "human_dashboard" | "human_kapso" | "system" | "campaign";
export type Owner = "agent" | "human" | "none";

/* ── Identité ─────────────────────────────────────────────────────────── */

/** Chiffres arabes orientaux / persans → chiffres latins. */
export function latinDigits(s: string): string {
  return s
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0));
}

/**
 * Numéro saisi ou reçu → E.164 (« +2126… »), ou null s'il n'est pas
 * plausible. Formats marocains acceptés : 06…, 07…, 05… (10 chiffres),
 * 6…/7…/5… (9 chiffres), 212…, 00212…, +212… (avec ou sans le 0 après
 * l'indicatif). Un numéro étranger doit commencer par + ou 00.
 */
export function normalizePhone(raw: unknown): string | null {
  let s = latinDigits(String(raw ?? "")).trim();
  if (!s) return null;
  const plus = s.startsWith("+") || s.startsWith("00");
  s = s.replace(/[^\d]/g, "");
  if (s.startsWith("00")) s = s.slice(2);
  if (!plus) {
    if (/^0[5-7]\d{8}$/.test(s)) return `+212${s.slice(1)}`;
    if (/^[5-7]\d{8}$/.test(s)) return `+212${s}`;
    if (/^212[5-7]\d{8}$/.test(s)) return `+${s}`;
    if (/^2120[5-7]\d{8}$/.test(s)) return `+212${s.slice(4)}`;
    return null;
  }
  if (s.startsWith("2120") && s.length === 13) s = `212${s.slice(4)}`;
  if (s.startsWith("212")) return /^212[5-8]\d{8}$/.test(s) ? `+${s}` : null;
  return /^[1-9]\d{7,14}$/.test(s) ? `+${s}` : null;
}

/** Destinataire d'un envoi WhatsApp : le numéro s'il est connu (`to`), sinon le BSUID (`recipient`). */
export function waRecipient(c: { phone_e164?: string | null; bsuid?: string | null }): { to: string } | { recipient: string } | null {
  if (c.phone_e164) return { to: c.phone_e164.replace(/^\+/, "") };
  if (c.bsuid) return { recipient: c.bsuid };
  return null;
}

/* ── Fenêtre de service client (24 h) ─────────────────────────────────── */

export const CSW_MS = 24 * 3_600_000;

export const cswExpiry = (lastInbound: Date) => new Date(lastInbound.getTime() + CSW_MS);

/** Message libre possible (WhatsApp) : dernier message du client il y a moins de 24 h. */
export function isCswOpen(conv: { channel: string; csw_expires_at?: Date | string | null }, now = new Date()): boolean {
  if (conv.channel === "web") return true;
  if (!conv.csw_expires_at) return false;
  return new Date(conv.csw_expires_at).getTime() > now.getTime();
}

/* ── Réglages ─────────────────────────────────────────────────────────── */

export const INTENTS = ["info", "package", "pricing", "booking", "omra", "after_sales", "complaint", "other"] as const;
export type Intent = (typeof INTENTS)[number];
export const INTENT_LABELS: Record<Intent, string> = {
  info: "Questions générales (agence, horaires, documents)",
  package: "Voyages du catalogue",
  pricing: "Prix et devis",
  booking: "Réserver",
  omra: "Omra",
  after_sales: "Mon dossier, paiements",
  complaint: "Réclamation",
  other: "Autre",
};
export const isIntent = (v: unknown): v is Intent => INTENTS.includes(v as Intent);

export type AgentMode = "off" | "suggestion" | "auto";
const MODES: AgentMode[] = ["off", "suggestion", "auto"];

export const TOOL_NAMES = [
  "search_catalog", "get_package", "get_availability", "quote_price", "omra_programs", "faq_search",
  "create_lead", "send_booking_link", "get_my_bookings", "get_balance", "schedule_callback", "handoff_to_human",
  // Concierge (chat du site seulement) : brief du client, cartes construites par le serveur.
  "update_brief", "show_offers",
  // WhatsApp : programme (brochure partageable ou PDF généré) joint à la réponse validée.
  "send_programme",
] as const;
export type ToolName = (typeof TOOL_NAMES)[number];

export const LANGS = ["fr", "ar", "darija", "en"] as const;
export type Lang = (typeof LANGS)[number];

export interface TimeSlot {
  from: string;
  to: string;
}

export interface HoursSettings {
  /** 0 = dimanche … 6 = samedi (heure du Maroc). */
  week: Record<string, TimeSlot[]>;
  ramadan: { enabled: boolean; from: string; to: string; slots: TimeSlot[] };
}

export interface AgentSettings {
  /** Interrupteur général : faux = l'agent ne prépare plus rien, nulle part. */
  enabled: boolean;
  persona: { name: string; tone: string; languages: Lang[] };
  /** WhatsApp : mode par intention. « auto » est modélisé mais ramené à « suggestion » (envoi autonome hors périmètre). */
  whatsapp: { intents: Record<Intent, AgentMode> };
  /** Chat du site : un mode pour tout le canal. */
  web: { mode: AgentMode };
  thresholds: { maxAmount: number; maxPax: number; omraAlwaysHuman: boolean };
  escalation: { keywords: string[]; maxAgentTurns: number };
  tools: Record<ToolName, boolean>;
  /** Tours de l'agent par contact et par heure au plus. */
  rateCapPerHour: number;
  debounceSeconds: { whatsapp: number; web: number };
  hours: HoursSettings;
}

export interface RoutingSettings {
  /** Après une réponse humaine, l'agent se tait pendant N minutes. */
  pauseMinutesAfterHuman: number;
  /** Message client sans réponse depuis N minutes (heures d'ouverture) : alerte. */
  slaMinutes: number;
}

export interface QuietHours {
  enabled: boolean;
  from: string;
  to: string;
}

export interface ConciergeOption {
  value: string;
  label: string;
}

/** Tranche de budget par personne (DH) ; max null = sans plafond (dernière tranche). */
export interface BudgetBand extends ConciergeOption {
  max: number | null;
}

/** Façade « Concierge » du chat du site : nom, promesse, puces d'inspiration, tranches de budget. */
export interface ConciergeSettings {
  name: string;
  promise: string;
  /** Image de l'assistant ; null = le site affiche le logo (pas de mascotte). */
  avatarUrl: string | null;
  inspirations: ConciergeOption[];
  budgetBands: BudgetBand[];
}

export interface WebchatSettings {
  enabled: boolean;
  greeting: { fr: string; en: string; ar: string };
  askContact: boolean;
  offerWhatsapp: boolean;
  concierge: ConciergeSettings;
}

const DEFAULT_SLOTS: TimeSlot[] = [{ from: "09:00", to: "19:00" }];

export const DEFAULT_AGENT: AgentSettings = {
  enabled: false,
  persona: { name: "FollowmeAgent", tone: "chaleureux, précis, concis", languages: ["fr", "ar", "darija", "en"] },
  whatsapp: {
    intents: { info: "suggestion", package: "suggestion", pricing: "suggestion", booking: "suggestion", omra: "suggestion", after_sales: "suggestion", complaint: "off", other: "suggestion" },
  },
  web: { mode: "off" },
  thresholds: { maxAmount: 50_000, maxPax: 8, omraAlwaysHuman: true },
  escalation: { keywords: ["réclamation", "avocat", "plainte", "arnaque", "remboursement", "شكاية", "نصب"], maxAgentTurns: 12 },
  tools: Object.fromEntries(TOOL_NAMES.map((t) => [t, true])) as Record<ToolName, boolean>,
  rateCapPerHour: 20,
  debounceSeconds: { whatsapp: 8, web: 1 },
  hours: {
    week: { "0": [], "1": DEFAULT_SLOTS, "2": DEFAULT_SLOTS, "3": DEFAULT_SLOTS, "4": DEFAULT_SLOTS, "5": DEFAULT_SLOTS, "6": [{ from: "09:00", to: "13:00" }] },
    ramadan: { enabled: false, from: "", to: "", slots: [{ from: "10:00", to: "16:00" }] },
  },
};

export const DEFAULT_ROUTING: RoutingSettings = { pauseMinutesAfterHuman: 720, slaMinutes: 30 };
export const DEFAULT_QUIET: QuietHours = { enabled: true, from: "21:30", to: "08:30" };
export const DEFAULT_CONCIERGE: ConciergeSettings = {
  name: "Votre assistant voyage Follow Me",
  promise: "Réponses immédiates · conseillers aux heures d'ouverture",
  avatarUrl: null,
  inspirations: [
    { value: "soleil", label: "Vacances au soleil" },
    { value: "famille", label: "Voyage en famille" },
    { value: "omra", label: "Omra" },
    { value: "luxe", label: "Séjour de luxe" },
    { value: "culture", label: "Culture & découverte" },
  ],
  budgetBands: [
    { value: "lt7000", label: "Moins de 7 000 DH", max: 7000 },
    { value: "7000-10000", label: "7 000 à 10 000 DH", max: 10000 },
    { value: "10000-15000", label: "10 000 à 15 000 DH", max: 15000 },
    { value: "gt15000", label: "Plus de 15 000 DH", max: null },
  ],
};

export const DEFAULT_WEBCHAT: WebchatSettings = {
  enabled: false,
  greeting: {
    fr: "Bonjour ! Je suis FollowmeAgent, l'assistant virtuel de Follow Me Travel. Je peux vous renseigner sur nos voyages, nos départs et nos prix. Un conseiller peut prendre le relais à tout moment.",
    en: "Hello! I'm FollowmeAgent, Follow Me Travel's virtual assistant. I can help with our trips, departures and prices. A travel advisor can take over at any time.",
    ar: "مرحبا! أنا FollowmeAgent، المساعد الافتراضي لـ Follow Me Travel. يمكنني مساعدتك في رحلاتنا ومواعيد الانطلاق والأسعار. يمكن لمستشار أن يتولى المحادثة في أي وقت.",
  },
  askContact: true,
  offerWhatsapp: true,
  concierge: DEFAULT_CONCIERGE,
};

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === "object" && !Array.isArray(v);
const str = (v: unknown, max: number, fallback = "") => (typeof v === "string" ? v.trim().slice(0, max) : fallback);
const int = (v: unknown, min: number, max: number, fallback: number) => {
  const n = Number(v);
  return v !== undefined && v !== null && v !== "" && Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n))) : fallback;
};
const bool = (v: unknown, fallback: boolean) => (typeof v === "boolean" ? v : fallback);
const mode = (v: unknown, fallback: AgentMode): AgentMode => (MODES.includes(v as AgentMode) ? (v as AgentMode) : fallback);

function slots(v: unknown, fallback: TimeSlot[]): TimeSlot[] {
  if (!Array.isArray(v)) return fallback;
  return v
    .slice(0, 4)
    .filter((s) => isObj(s) && TIME.test(String(s.from)) && TIME.test(String(s.to)) && String(s.from) < String(s.to))
    .map((s) => ({ from: String(s.from), to: String(s.to) }));
}

/** Réglages de l'agent enregistrés (ou envoyés par le dashboard) → valeur complète et valide. */
export function parseAgentSettings(raw: unknown): AgentSettings {
  const r = isObj(raw) ? raw : {};
  const d = DEFAULT_AGENT;
  const persona = isObj(r.persona) ? r.persona : {};
  const langs = Array.isArray(persona.languages) ? persona.languages.filter((l: unknown) => LANGS.includes(l as Lang)) : d.persona.languages;
  const intentsRaw = isObj(r.whatsapp) && isObj(r.whatsapp.intents) ? r.whatsapp.intents : {};
  const th = isObj(r.thresholds) ? r.thresholds : {};
  const esc = isObj(r.escalation) ? r.escalation : {};
  const tools = isObj(r.tools) ? r.tools : {};
  const deb = isObj(r.debounceSeconds) ? r.debounceSeconds : {};
  const hours = isObj(r.hours) ? r.hours : {};
  const week = isObj(hours.week) ? hours.week : {};
  const ram = isObj(hours.ramadan) ? hours.ramadan : {};
  return {
    enabled: bool(r.enabled, d.enabled),
    persona: {
      name: str(persona.name, 40, d.persona.name) || d.persona.name,
      tone: str(persona.tone, 200, d.persona.tone) || d.persona.tone,
      languages: langs.length ? [...new Set(langs as Lang[])] : d.persona.languages,
    },
    whatsapp: { intents: Object.fromEntries(INTENTS.map((i) => [i, mode(intentsRaw[i], d.whatsapp.intents[i])])) as Record<Intent, AgentMode> },
    web: { mode: mode(isObj(r.web) ? r.web.mode : undefined, d.web.mode) },
    thresholds: {
      maxAmount: int(th.maxAmount, 0, 10_000_000, d.thresholds.maxAmount),
      maxPax: int(th.maxPax, 1, 200, d.thresholds.maxPax),
      // L'Omra passe toujours par un conseiller : non désactivable.
      omraAlwaysHuman: true,
    },
    escalation: {
      keywords: Array.isArray(esc.keywords) ? esc.keywords.map((k: unknown) => str(k, 60)).filter(Boolean).slice(0, 50) : d.escalation.keywords,
      maxAgentTurns: int(esc.maxAgentTurns, 1, 100, d.escalation.maxAgentTurns),
    },
    // handoff_to_human reste toujours disponible.
    tools: Object.fromEntries(TOOL_NAMES.map((t) => [t, t === "handoff_to_human" ? true : bool(tools[t], d.tools[t])])) as Record<ToolName, boolean>,
    rateCapPerHour: int(r.rateCapPerHour, 1, 500, d.rateCapPerHour),
    debounceSeconds: { whatsapp: int(deb.whatsapp, 0, 120, d.debounceSeconds.whatsapp), web: int(deb.web, 0, 30, d.debounceSeconds.web) },
    hours: {
      week: Object.fromEntries(["0", "1", "2", "3", "4", "5", "6"].map((k) => [k, slots(week[k], d.hours.week[k])])),
      ramadan: {
        enabled: bool(ram.enabled, false),
        from: ISO_DAY.test(String(ram.from)) ? String(ram.from) : "",
        to: ISO_DAY.test(String(ram.to)) ? String(ram.to) : "",
        slots: slots(ram.slots, d.hours.ramadan.slots),
      },
    },
  };
}

export function parseRouting(raw: unknown): RoutingSettings {
  const r = isObj(raw) ? raw : {};
  return {
    pauseMinutesAfterHuman: int(r.pauseMinutesAfterHuman, 0, 10_080, DEFAULT_ROUTING.pauseMinutesAfterHuman),
    slaMinutes: int(r.slaMinutes, 5, 1_440, DEFAULT_ROUTING.slaMinutes),
  };
}

export function parseQuietHours(raw: unknown): QuietHours {
  const r = isObj(raw) ? raw : {};
  return {
    enabled: bool(r.enabled, DEFAULT_QUIET.enabled),
    from: TIME.test(String(r.from)) ? String(r.from) : DEFAULT_QUIET.from,
    to: TIME.test(String(r.to)) ? String(r.to) : DEFAULT_QUIET.to,
  };
}

const SLUG = /^[a-z0-9][a-z0-9_-]{0,23}$/;
/** Valeur réservée de la puce « Je ne sais pas encore » (ajoutée par le serveur). */
export const MOOD_ANY = "any";
/** La promesse ne dit jamais « 24h/24 » : les conseillers travaillent aux horaires de l'agence. */
const ROUND_THE_CLOCK = /24\s*h?\s*(?:\/|sur)\s*24|24\s*\/\s*7|\bh24\b/i;
/** Image affichable telle quelle : https ou chemin du site (jamais javascript:, data:…). */
export const safeImageUrl = (v: unknown): string | null => {
  const s = typeof v === "string" ? v.trim().slice(0, 500) : "";
  return /^https:\/\/[^\s"'<>]+$/i.test(s) || /^\/[^/\s"'<>][^\s"'<>]*$/.test(s) ? s : null;
};

/** Réglages du Concierge envoyés par le dashboard → valeur complète, bornée (valeurs par défaut du gérant sinon). */
export function parseConcierge(raw: unknown): ConciergeSettings {
  const r = isObj(raw) ? raw : {};
  const d = DEFAULT_CONCIERGE;
  const seen = new Set<string>([MOOD_ANY]);
  const inspirations: ConciergeOption[] = [];
  for (const o of Array.isArray(r.inspirations) ? r.inspirations.slice(0, 8) : []) {
    if (!isObj(o)) continue;
    const value = str(o.value, 24).toLowerCase();
    const label = str(o.label, 40);
    if (!SLUG.test(value) || !label || seen.has(value)) continue;
    seen.add(value);
    inspirations.push({ value, label });
  }
  const values = new Set<string>();
  let open = false;
  const bands: BudgetBand[] = [];
  for (const o of Array.isArray(r.budgetBands) ? r.budgetBands.slice(0, 6) : []) {
    if (!isObj(o)) continue;
    const value = str(o.value, 24).toLowerCase();
    const label = str(o.label, 40);
    // Plafond en DH par personne : entier de 100 à 10 000 000, ou vide (sans plafond) ; sinon tranche refusée.
    const raw = Number(o.max);
    const max = o.max === null || o.max === undefined || o.max === "" ? null : Number.isFinite(raw) && raw >= 100 && raw <= 10_000_000 ? Math.round(raw) : NaN;
    if (!SLUG.test(value) || !label || Number.isNaN(max) || values.has(value)) continue;
    // Une seule tranche sans plafond (la dernière).
    if (max === null && open) continue;
    if (max === null) open = true;
    values.add(value);
    bands.push({ value, label, max });
  }
  bands.sort((a, b) => (a.max ?? Infinity) - (b.max ?? Infinity));
  const promise = str(r.promise, 140);
  return {
    name: str(r.name, 60) || d.name,
    promise: promise && !ROUND_THE_CLOCK.test(promise) ? promise : d.promise,
    avatarUrl: safeImageUrl(r.avatarUrl),
    inspirations: inspirations.length ? inspirations : d.inspirations,
    budgetBands: bands.length >= 2 ? bands : d.budgetBands,
  };
}

export function parseWebchat(raw: unknown): WebchatSettings {
  const r = isObj(raw) ? raw : {};
  const g = isObj(r.greeting) ? r.greeting : {};
  return {
    enabled: bool(r.enabled, DEFAULT_WEBCHAT.enabled),
    greeting: {
      fr: str(g.fr, 600) || DEFAULT_WEBCHAT.greeting.fr,
      en: str(g.en, 600) || DEFAULT_WEBCHAT.greeting.en,
      ar: str(g.ar, 600) || DEFAULT_WEBCHAT.greeting.ar,
    },
    askContact: bool(r.askContact, DEFAULT_WEBCHAT.askContact),
    offerWhatsapp: bool(r.offerWhatsapp, DEFAULT_WEBCHAT.offerWhatsapp),
    concierge: parseConcierge(r.concierge),
  };
}

/**
 * Mode effectif d'un tour de l'agent. WhatsApp : « auto » ramené à
 * « suggestion » (l'envoi autonome sur WhatsApp est hors périmètre : un
 * humain valide chaque réponse).
 */
export function effectiveMode(s: AgentSettings, channel: Channel, intent: Intent | null): AgentMode {
  if (!s.enabled) return "off";
  if (channel === "web") return s.web.mode;
  const m = s.whatsapp.intents[intent ?? "other"] ?? "suggestion";
  return m === "auto" ? "suggestion" : m;
}

/* ── Horaires (heure du Maroc) ────────────────────────────────────────── */

export const TZ = "Africa/Casablanca";

/** Jour (0-6), date AAAA-MM-JJ et heure HH:MM au Maroc. */
export function moroccoClock(d: Date): { day: number; date: string; time: string } {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", { timeZone: TZ, weekday: "short", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
      .formatToParts(d)
      .map((p) => [p.type, p.value]),
  );
  const day = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(parts.weekday);
  return { day, date: `${parts.year}-${parts.month}-${parts.day}`, time: `${parts.hour}:${parts.minute}` };
}

/** L'agence est-elle ouverte à cet instant (horaires de la semaine, ou du Ramadan pendant sa période) ? */
export function isBusinessOpen(h: HoursSettings, d = new Date()): boolean {
  const c = moroccoClock(d);
  const ramadan = h.ramadan.enabled && h.ramadan.from && h.ramadan.to && c.date >= h.ramadan.from && c.date <= h.ramadan.to;
  const week = h.week[String(c.day)] || [];
  // Ramadan : horaires réduits les jours ouverts ; un jour fermé le reste.
  const list = ramadan ? (week.length ? h.ramadan.slots : []) : week;
  return list.some((s) => c.time >= s.from && c.time < s.to);
}

const DAY_NAMES = ["dimanche", "lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi"];

/**
 * Prochaine ouverture de l'agence après `d` (heure du Maroc), pour dire la
 * nuit « un conseiller vous répond lundi à partir de 09:00 ». null si
 * l'agence n'a aucun créneau dans les 8 jours.
 */
export function nextOpening(h: HoursSettings, d = new Date()): { date: string; day: string; time: string; label: string } | null {
  const now = moroccoClock(d);
  for (let k = 0; k <= 8; k++) {
    const c = moroccoClock(new Date(d.getTime() + k * 86_400_000));
    const ramadan = h.ramadan.enabled && h.ramadan.from && h.ramadan.to && c.date >= h.ramadan.from && c.date <= h.ramadan.to;
    const week = h.week[String(c.day)] || [];
    const list = (ramadan ? (week.length ? h.ramadan.slots : []) : week).filter((s) => k > 0 || s.from > now.time);
    const first = [...list].sort((a, b) => a.from.localeCompare(b.from))[0];
    if (!first) continue;
    const day = k === 0 ? "aujourd'hui" : k === 1 ? "demain" : DAY_NAMES[c.day];
    return { date: c.date, day, time: first.from, label: `${day} à partir de ${first.from}` };
  }
  return null;
}

const minutes = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));

/** Dans les heures calmes (pas de notification WhatsApp) ? Plage qui peut passer minuit. */
export function inQuietHours(q: QuietHours, d = new Date()): boolean {
  if (!q.enabled) return false;
  const t = minutes(moroccoClock(d).time);
  const from = minutes(q.from);
  const to = minutes(q.to);
  return from <= to ? t >= from && t < to : t >= from || t < to;
}

/** Première heure d'envoi autorisée à partir de `d` (fin des heures calmes, à la minute près). */
export function nextSendTime(q: QuietHours, d = new Date()): Date {
  if (!inQuietHours(q, d)) return d;
  const t = minutes(moroccoClock(d).time);
  const to = minutes(q.to);
  const wait = (to - t + 1440) % 1440;
  return new Date(Math.floor(d.getTime() / 60_000) * 60_000 + wait * 60_000);
}

/* ── Validateur des réponses de l'agent ───────────────────────────────── */

const CURRENCY = "(?:dh|dhs|mad|dirhams?|درهم|دراهم|€|eur|euros?|\\$|usd)";
const NUMBER = "\\d{1,3}(?:[ \\u00a0\\u202f.,]\\d{3})+(?:[.,]\\d{1,2})?|\\d+(?:[.,]\\d{1,2})?";
const AMOUNT_AFTER = new RegExp(`(${NUMBER})\\s*${CURRENCY}(?![a-z])`, "giu");
const AMOUNT_BEFORE = new RegExp(`(?<![a-z])${CURRENCY}\\s*(${NUMBER})`, "giu");

/** « 12 500,50 » → 12500.5 ; « 12.500 » → 12500 (séparateur de milliers). */
export function parseAmount(raw: string): number {
  let s = raw.replace(/[   ]/g, "");
  if (/^\d{1,3}([.,]\d{3})+$/.test(s)) s = s.replace(/[.,]/g, "");
  else if (/^\d{1,3}([.,]\d{3})+[.,]\d{1,2}$/.test(s)) s = s.slice(0, -3).replace(/[.,]/g, "") + "." + s.slice(-2);
  else s = s.replace(",", ".");
  const n = Number(s);
  return Number.isFinite(n) ? n : NaN;
}

/** Montants (avec une devise) cités dans un texte. */
export function extractAmounts(text: string): number[] {
  const t = latinDigits(text).toLowerCase();
  const out: number[] = [];
  for (const re of [AMOUNT_AFTER, AMOUNT_BEFORE]) {
    re.lastIndex = 0;
    for (const m of t.matchAll(re)) {
      const n = parseAmount(m[1]);
      if (Number.isFinite(n) && n > 0) out.push(n);
    }
  }
  return [...new Set(out)];
}

const MONTHS: Record<string, number> = {
  janvier: 1, "février": 2, fevrier: 2, mars: 3, avril: 4, mai: 5, juin: 6, juillet: 7, "août": 8, aout: 8, septembre: 9, octobre: 10, novembre: 11, "décembre": 12, decembre: 12,
  january: 1, february: 2, march: 3, april: 4, may: 5, june: 6, july: 7, august: 8, september: 9, october: 10, november: 11, december: 12,
  "يناير": 1, "فبراير": 2, "مارس": 3, "أبريل": 4, "ابريل": 4, "ماي": 5, "مايو": 5, "يونيو": 6, "يوليوز": 7, "يوليو": 7, "غشت": 8, "أغسطس": 8, "شتنبر": 9, "سبتمبر": 9, "أكتوبر": 10, "اكتوبر": 10, "نونبر": 11, "نوفمبر": 11, "دجنبر": 12, "ديسمبر": 12,
};
const MONTH_RE = Object.keys(MONTHS).sort((a, b) => b.length - a.length).join("|");
const pad = (n: number) => String(n).padStart(2, "0");
const dm = (d: number, m: number) => (d >= 1 && d <= 31 && m >= 1 && m <= 12 ? `${pad(d)}/${pad(m)}` : null);

/** Dates citées dans un texte, normalisées en « JJ/MM » (l'année n'est pas comparée). */
export function extractDates(text: string): string[] {
  const t = latinDigits(text).toLowerCase();
  const out = new Set<string>();
  for (const m of t.matchAll(/\b(\d{4})-(\d{2})-(\d{2})\b/g)) {
    const v = dm(Number(m[3]), Number(m[2]));
    if (v) out.add(v);
  }
  for (const m of t.matchAll(/(?<![\d/])(\d{1,2})[/.](\d{1,2})(?:[/.](\d{2,4}))?(?![\d/])/g)) {
    // « 1.5 » ou « 2,5 » ne sont pas des dates : on exige un séparateur « / » ou une année.
    if (!m[0].includes("/") && !m[3]) continue;
    const v = dm(Number(m[1]), Number(m[2]));
    if (v) out.add(v);
  }
  for (const m of t.matchAll(new RegExp(`(?<!\\d)(\\d{1,2})(?:er)?\\s+(${MONTH_RE})`, "gu"))) {
    const v = dm(Number(m[1]), MONTHS[m[2]]);
    if (v) out.add(v);
  }
  return [...out];
}

/** Faits autorisés pour ce tour : montants et dates présents dans les résultats d'outils. */
export interface Facts {
  amounts: Set<number>;
  dates: Set<string>;
  /** Liens fournis par les outils (lien de réservation, fiche voyage, espace client). */
  urls: Set<string>;
}

const URL_RE = /https?:\/\/[^\s<>"')\]]+/gi;
const cleanUrl = (u: string) => u.replace(/[.,;:!?»]+$/, "");
export const extractUrls = (text: string) => [...String(text ?? "").matchAll(URL_RE)].map((m) => cleanUrl(m[0]));

/** Parcourt les résultats d'outils (JSON) : nombres → montants possibles, chaînes → dates et montants qu'elles contiennent. */
export function factsFrom(results: unknown[]): Facts {
  const amounts = new Set<number>();
  const dates = new Set<string>();
  const urls = new Set<string>();
  const visit = (v: unknown, depth: number) => {
    if (depth > 8 || v === null || v === undefined) return;
    if (typeof v === "number") {
      if (Number.isFinite(v)) amounts.add(Math.round(v * 100) / 100);
      return;
    }
    if (typeof v === "string") {
      for (const d of extractDates(v)) dates.add(d);
      for (const a of extractAmounts(v)) amounts.add(a);
      for (const u of extractUrls(v)) urls.add(u);
      const n = parseAmount(v);
      if (/^[\d\s.,  ]+$/.test(v) && Number.isFinite(n)) amounts.add(n);
      return;
    }
    if (Array.isArray(v)) {
      for (const x of v.slice(0, 500)) visit(x, depth + 1);
      return;
    }
    if (typeof v === "object") for (const x of Object.values(v as Record<string, unknown>)) visit(x, depth + 1);
  };
  for (const r of results) visit(r, 0);
  return { amounts, dates, urls };
}

export interface ValidationIssue {
  code: "amount_not_in_tools" | "date_not_in_tools" | "url_not_in_tools" | "discount" | "payment_confirmation" | "cancellation" | "passport_request" | "amount_threshold" | "pax_threshold" | "omra" | "empty";
  detail: string;
}

export interface ValidationResult {
  ok: boolean;
  issues: ValidationIssue[];
  amounts: number[];
  dates: string[];
}

const FORBIDDEN: { code: ValidationIssue["code"]; re: RegExp; detail: string }[] = [
  { code: "discount", re: /\b(remise|réduction|reduction|rabais|promo(?:tion)?s?|discount|code promo|geste commercial)\b|-\s?\d+\s?%|\d+\s?%\s?(de )?(réduction|remise|off)|خصم|تخفيض|تخفيضات|ريميز/iu, detail: "remise ou réduction proposée" },
  { code: "payment_confirmation", re: /(paiement|virement|versement|règlement)\s+(bien\s+)?(reçu|recu|confirmé|confirme|validé|encaissé)|(reçu|confirmé|validé)\s+votre\s+(paiement|virement)|payment\s+(received|confirmed)|تم\s+(الدفع|التوصل\s+بالدفع|استلام\s+الدفع)|توصلنا\s+بالدفع/iu, detail: "confirmation de paiement" },
  { code: "cancellation", re: /(réservation|dossier|booking)\s+(est\s+|a été\s+|bien\s+)?(annulée|annulé|cancelled|canceled)|(annulation|cancellation)\s+(confirmée|confirmed|effectuée|validée)|تم\s+(إلغاء|الغاء)/iu, detail: "confirmation d'annulation" },
  { code: "passport_request", re: /(num[ée]ro|n°|copie|photo|scan)\s+(de\s+|du\s+)?(votre\s+)?passeport|passport\s+(number|copy|photo)|رقم\s+(جواز|الباسبور|الباسبورت)|صورة\s+(جواز|الباسبور)/iu, detail: "demande de passeport dans la conversation" },
];

/**
 * Contrôle d'une réponse proposée par l'agent :
 *  - tout montant ou toute date cités doivent figurer dans les résultats
 *    d'outils de CE tour (les prix ne viennent que de quote_price,
 *    get_package, get_availability, omra_programs…) ;
 *  - jamais de remise, de confirmation de paiement ou d'annulation, ni de
 *    demande de passeport dans le fil (le client passe par son espace) ;
 *  - au-delà des seuils (montant, voyageurs) et pour l'Omra : un humain.
 * Un échec ne laisse jamais partir la réponse : transfert à un conseiller.
 */
export function validateReply(
  reply: string,
  facts: Facts,
  opts: { maxAmount: number; maxPax: number; omraAlwaysHuman: boolean; intent?: string | null; pax?: number | null; omraQuoted?: boolean; siteUrl?: string },
): ValidationResult {
  const issues: ValidationIssue[] = [];
  const text = String(reply ?? "").trim();
  if (!text) issues.push({ code: "empty", detail: "réponse vide" });
  const amounts = extractAmounts(text);
  const dates = extractDates(text);
  const known = [...facts.amounts];
  for (const a of amounts) {
    if (!known.some((k) => Math.abs(k - a) < 0.5)) issues.push({ code: "amount_not_in_tools", detail: `montant ${a} absent des résultats d'outils` });
    else if (opts.maxAmount > 0 && a > opts.maxAmount) issues.push({ code: "amount_threshold", detail: `montant ${a} au-dessus du seuil (${opts.maxAmount})` });
  }
  for (const d of dates) {
    if (!facts.dates.has(d)) issues.push({ code: "date_not_in_tools", detail: `date ${d} absente des résultats d'outils` });
  }
  for (const u of extractUrls(text)) {
    if (!facts.urls.has(u) && !(opts.siteUrl && u.startsWith(opts.siteUrl))) issues.push({ code: "url_not_in_tools", detail: `lien ${u} non fourni par les outils` });
  }
  for (const f of FORBIDDEN) if (f.re.test(text)) issues.push({ code: f.code, detail: f.detail });
  if (opts.pax && opts.pax > opts.maxPax) issues.push({ code: "pax_threshold", detail: `${opts.pax} voyageurs (seuil ${opts.maxPax})` });
  if (opts.omraAlwaysHuman && (opts.intent === "omra" || opts.omraQuoted) && amounts.length) {
    issues.push({ code: "omra", detail: "prix Omra : validation par un conseiller" });
  }
  return { ok: issues.length === 0, issues, amounts, dates };
}

/** Mots-clés d'escalade (réclamation…) dans le message du client. */
export function escalationKeyword(text: string, keywords: string[]): string | null {
  const t = text.toLowerCase();
  return keywords.find((k) => k && t.includes(k.toLowerCase())) ?? null;
}

/* ── Divers ───────────────────────────────────────────────────────────── */

/** Code [ref:XXXXXX] du message pré-rempli du bouton WhatsApp du site. */
export function parseRef(text: string): string | null {
  const m = /\[ref:([A-Za-z0-9]{4,12})\]/.exec(String(text ?? ""));
  return m ? m[1] : null;
}

export const REF_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
export const isRefCode = (v: unknown): v is string => typeof v === "string" && /^[A-Za-z0-9]{4,12}$/.test(v);

export interface BookingLink {
  packageId: string;
  channel: Channel;
  /** Conversation à laquelle la pré-réservation sera reliée (?conv=) ; absente pour la sélection d'accueil. */
  conversationId?: string | null;
  adults?: number | null;
  departureIndex?: number | null;
  /** Date de départ ISO (AAAA-MM-JJ) : lue par prefill.js (?date=). */
  date?: string | null;
  /** Âge de chaque enfant (0-17) : lu par prefill.js (?ages=4,9). */
  ages?: number[] | null;
  campaign?: string;
}

/** Chemin (et paramètres) de la page de réservation pré-remplie : mêmes noms que src/marketing/booking/prefill.js. */
export function bookingPath(o: BookingLink): string {
  const q = new URLSearchParams();
  if (o.date && ISO_DAY.test(o.date)) q.set("date", o.date);
  if (o.adults && o.adults > 0) q.set("adults", String(Math.min(50, Math.floor(o.adults))));
  const ages = (o.ages ?? []).filter((a) => Number.isInteger(a) && a >= 0 && a <= 17).slice(0, 10);
  if (ages.length) q.set("ages", ages.join(","));
  if (o.departureIndex !== null && o.departureIndex !== undefined && o.departureIndex >= 0) q.set("depart", String(o.departureIndex));
  if (o.conversationId) q.set("conv", o.conversationId);
  q.set("utm_source", o.channel === "web" ? "chat" : "whatsapp");
  q.set("utm_medium", "assistant");
  q.set("utm_campaign", o.campaign ?? "conversation");
  return `/reserver/${encodeURIComponent(o.packageId)}?${q.toString()}`;
}

/** Lien de réservation pré-rempli (jamais d'état payé : le client finalise sur le site). */
export function bookingUrl(siteUrl: string, o: BookingLink & { conversationId: string }): string {
  return new URL(bookingPath(o), `${siteUrl.replace(/\/$/, "")}/`).toString();
}

/** Tarifs indicatifs (USD par million de tokens, entrée / sortie) pour estimer le coût d'un tour. */
const PRICES: [RegExp, number, number][] = [
  [/deepseek-reasoner|deepseek-r1/, 0.55, 2.19],
  [/deepseek-v4-pro/, 0.5, 2],
  [/deepseek-v4-flash/, 0.1, 0.4],
  [/deepseek/, 0.27, 1.1],
  [/gpt-4o-mini|gpt-4\.1-mini/, 0.15, 0.6],
  [/qwen/, 0.4, 1.2],
  [/:free$/, 0, 0],
];

export function estimateCost(model: string, tokensIn: number, tokensOut: number): number | null {
  const p = PRICES.find(([re]) => re.test(String(model).toLowerCase()));
  if (!p) return null;
  return Math.round(((tokensIn * p[1] + tokensOut * p[2]) / 1e6) * 1e6) / 1e6;
}

/* ── Jeton du visiteur (chat du site) ─────────────────────────────────── */

export const newVisitorId = () => randomBytes(12).toString("base64url");

/** « v1.<id>.<signature> » : le navigateur le garde (localStorage) et le renvoie à chaque appel. */
export function signVisitor(key: Buffer, id: string): string {
  const sig = createHmac("sha256", key).update(`chat-visitor:${id}`).digest("base64url").slice(0, 32);
  return `v1.${id}.${sig}`;
}

export function verifyVisitor(key: Buffer, token: unknown): string | null {
  if (typeof token !== "string" || token.length > 120) return null;
  const m = /^v1\.([A-Za-z0-9_-]{8,40})\.([A-Za-z0-9_-]{32})$/.exec(token);
  if (!m) return null;
  const expected = Buffer.from(signVisitor(key, m[1]).split(".")[2]);
  const got = Buffer.from(m[2]);
  return expected.length === got.length && timingSafeEqual(expected, got) ? m[1] : null;
}

/** Texte d'un message du client nettoyé et borné. */
export function cleanText(v: unknown, max = 2000): string {
  return String(v ?? "")
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "")
    .trim()
    .slice(0, max);
}

/** Première lettre du prénom pour les textes (« Bonjour Sara »), jamais le nom complet dans un log. */
export const firstName = (name: unknown) => String(name ?? "").trim().split(/\s+/)[0]?.slice(0, 40) || "";

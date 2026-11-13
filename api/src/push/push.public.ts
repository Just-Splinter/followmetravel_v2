import { scrub, type NotificationContent } from "./push.core";

/**
 * Notifications push, phase 2 (visiteurs et clients) — fonctions pures,
 * testées dans api/test/push-public.test.ts : centres d'intérêt, textes des
 * notifications de service (FR / EN / AR, sans donnée sensible), campagnes
 * (validation, lien mesuré, segments, programmation à l'heure du Maroc).
 */

export type Lang = "fr" | "en" | "ar";
export const LANGS: readonly Lang[] = ["fr", "en", "ar"];
export const langOf = (v: unknown): Lang => (LANGS.includes(v as Lang) ? (v as Lang) : "fr");

/* ── Centres d'intérêt (encarts du site) ──────────────────────────────── */

export interface Interests {
  /** Destinations du catalogue (id CMS, sinon « nom:<pays> »). */
  destinations: string[];
  omra: boolean;
}

const INTEREST_ID = /^[A-Za-z0-9:_-]{1,60}$/;
export const MAX_DESTINATIONS = 30;

export function parseInterests(raw: unknown): Interests {
  const r = (raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {}) as Record<string, unknown>;
  const list = Array.isArray(r.destinations) ? r.destinations : [];
  const destinations = [...new Set(list.map((d) => String(d ?? "").trim()).filter((d) => INTEREST_ID.test(d)))].slice(0, MAX_DESTINATIONS);
  return { destinations, omra: r.omra === true };
}

/** Ajout d'un centre d'intérêt à ceux déjà enregistrés (un encart n'efface pas les autres). */
export function mergeInterests(a: unknown, b: unknown): Interests {
  const x = parseInterests(a);
  const y = parseInterests(b);
  return parseInterests({ destinations: [...x.destinations, ...y.destinations], omra: x.omra || y.omra });
}

export const hasInterests = (i: Interests) => i.omra || i.destinations.length > 0;

/** Texte de consentement accepté (versionné, conservé avec l'abonnement). */
export function consentText(raw: unknown): string {
  return String(raw ?? "").replace(/\s+/g, " ").trim().slice(0, 400);
}

/* ── Notifications de service aux clients ─────────────────────────────── */

export type ClientEvent = "client_reservation_confirmed" | "client_documents" | "client_payment_reminder" | "client_agency_message";

export interface ClientEventDef {
  key: ClientEvent;
  label: Record<Lang, string>;
  description: Record<Lang, string>;
}

export const CLIENT_EVENTS: readonly ClientEventDef[] = [
  {
    key: "client_reservation_confirmed",
    label: { fr: "Réservation confirmée", en: "Booking confirmed", ar: "تأكيد الحجز" },
    description: { fr: "Quand l'agence confirme votre réservation.", en: "When the agency confirms your booking.", ar: "عندما تؤكد الوكالة حجزك." },
  },
  {
    key: "client_documents",
    label: { fr: "Documents disponibles", en: "Documents available", ar: "الوثائق متاحة" },
    description: { fr: "Fiche de réservation, facture et conditions envoyées.", en: "Booking form, invoice and terms sent.", ar: "إرسال استمارة الحجز والفاتورة والشروط." },
  },
  {
    key: "client_payment_reminder",
    label: { fr: "Rappel d'échéance", en: "Payment reminder", ar: "تذكير بالدفعة" },
    description: { fr: "Avant la date d'un acompte ou du solde.", en: "Before a deposit or balance is due.", ar: "قبل موعد الدفعة أو الرصيد." },
  },
  {
    key: "client_agency_message",
    label: { fr: "Message de l'agence", en: "Message from the agency", ar: "رسالة من الوكالة" },
    description: { fr: "Un conseiller vous écrit dans votre espace.", en: "An advisor writes to you in your space.", ar: "مستشار يراسلك في فضائك." },
  },
];

export const isClientEvent = (v: unknown): v is ClientEvent => CLIENT_EVENTS.some((e) => e.key === v);

export interface ClientEventPayload {
  reservationId?: string | null;
  packageTitle?: string | null;
  travelStart?: string | null;
  /** client_payment_reminder : date d'échéance AAAA-MM-JJ. */
  dueDate?: string | null;
  /** client_payment_reminder : échéance dépassée. */
  late?: boolean | null;
  dedupeKey?: string | null;
}

const ddmm = (iso?: string | null) => (iso && /^\d{4}-\d{2}-\d{2}/.test(iso) ? iso.slice(0, 10).split("-").reverse().slice(0, 2).join("/") : "");
const short = (v: unknown, n: number) => {
  const s = scrub(String(v ?? "")).replace(/\s+/g, " ").trim();
  return s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s;
};

const CLIENT_TEXT: Record<Lang, Record<ClientEvent, (trip: string, p: ClientEventPayload) => [string, string]>> = {
  fr: {
    client_reservation_confirmed: (trip, p) => ["Votre réservation est confirmée", [trip, p.travelStart && `départ le ${ddmm(p.travelStart)}`].filter(Boolean).join(" · ")],
    client_documents: (trip) => ["Vos documents de voyage sont prêts", `${trip} · à consulter dans votre espace`],
    client_payment_reminder: (trip, p) => [p.late ? "Échéance dépassée" : "Rappel d'échéance", `${trip}${p.dueDate ? ` · échéance du ${ddmm(p.dueDate)}` : ""}`],
    client_agency_message: (trip) => ["Nouveau message de l'agence", `${trip} · à lire dans votre espace`],
  },
  en: {
    client_reservation_confirmed: (trip, p) => ["Your booking is confirmed", [trip, p.travelStart && `departure ${ddmm(p.travelStart)}`].filter(Boolean).join(" · ")],
    client_documents: (trip) => ["Your travel documents are ready", `${trip} · see your account`],
    client_payment_reminder: (trip, p) => [p.late ? "Payment overdue" : "Payment reminder", `${trip}${p.dueDate ? ` · due ${ddmm(p.dueDate)}` : ""}`],
    client_agency_message: (trip) => ["New message from the agency", `${trip} · read it in your account`],
  },
  ar: {
    client_reservation_confirmed: (trip, p) => ["تم تأكيد حجزك", [trip, p.travelStart && `المغادرة ${ddmm(p.travelStart)}`].filter(Boolean).join(" · ")],
    client_documents: (trip) => ["وثائق سفرك جاهزة", `${trip} · في فضائك`],
    client_payment_reminder: (trip, p) => [p.late ? "تجاوز موعد الدفعة" : "تذكير بموعد الدفعة", `${trip}${p.dueDate ? ` · ${ddmm(p.dueDate)}` : ""}`],
    client_agency_message: (trip) => ["رسالة جديدة من الوكالة", `${trip} · في فضائك`],
  },
};

const TRIP: Record<Lang, string> = { fr: "Votre voyage", en: "Your trip", ar: "رحلتك" };

/** Texte d'une notification de service : destination et date seulement, lien vers l'espace client. */
export function buildClientNotification(event: ClientEvent, p: ClientEventPayload, lang: Lang = "fr"): NotificationContent {
  const trip = short(p.packageTitle, 60) || TRIP[lang];
  const [title, body] = CLIENT_TEXT[lang][event](trip, p);
  return {
    title,
    body,
    url: event === "client_agency_message" ? "/profil#inbox" : "/profil",
    tag: `${event}:${p.reservationId || p.dedupeKey || "x"}`,
  };
}

/**
 * Mise à jour d'une réservation par l'équipe → notification de service au
 * client : confirmation (statut → confirmed).
 */
export function clientChangeEvents(
  id: string,
  before: Record<string, unknown>,
  patch: Record<string, unknown>,
  caller: { isStaff: boolean } | null,
): { userId: string; event: ClientEvent; payload: ClientEventPayload }[] {
  const userId = typeof before.userId === "string" ? before.userId : "";
  if (!userId || !caller?.isStaff) return [];
  if (patch.status === "confirmed" && before.status !== "confirmed") {
    const after = { ...before, ...patch };
    return [{
      userId,
      event: "client_reservation_confirmed",
      payload: { reservationId: id, packageTitle: String(after.packageTitle ?? ""), travelStart: (after.travelStart as string) ?? null, dedupeKey: `client-confirmed:${id}` },
    }];
  }
  return [];
}

/* ── Campagnes ────────────────────────────────────────────────────────── */

export type CampaignStatus = "draft" | "pending" | "scheduled" | "sending" | "sent" | "failed" | "cancelled";

export interface Segment {
  /** all : tous les abonnés aux offres ; destination / omra : centres d'intérêt ; departure : clients d'un départ (service). */
  kind: "all" | "destination" | "omra" | "departure";
  destinations?: string[];
  packageId?: string;
  travelStart?: string;
  /** Langues visées (vide : toutes). */
  langs?: Lang[];
}

export function parseSegment(raw: unknown): Segment | { error: string } {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const langs = (Array.isArray(r.langs) ? r.langs : []).filter((l): l is Lang => LANGS.includes(l as Lang));
  const base = langs.length && langs.length < LANGS.length ? { langs: [...new Set(langs)] } : {};
  switch (r.kind) {
    case "all":
    case undefined:
      return { kind: "all", ...base };
    case "omra":
      return { kind: "omra", ...base };
    case "destination": {
      const destinations = parseInterests({ destinations: r.destinations }).destinations;
      if (!destinations.length) return { error: "Choisissez au moins une destination." };
      return { kind: "destination", destinations, ...base };
    }
    case "departure": {
      const packageId = String(r.packageId ?? "");
      const travelStart = String(r.travelStart ?? "");
      if (!/^[A-Za-z0-9._-]{1,36}$/.test(packageId) || !/^\d{4}-\d{2}-\d{2}$/.test(travelStart)) return { error: "Choisissez un départ." };
      return { kind: "departure", packageId, travelStart, ...base };
    }
    default:
      return { error: "Segment inconnu." };
  }
}

/**
 * Condition SQL sur push_subscriptions (alias s) pour un segment. Les offres
 * (all, destination, omra) ne vont qu'aux abonnés qui les ont acceptées
 * (marketing) ; un départ vise les clients de ses dossiers (service).
 */
export function segmentWhere(seg: Segment, firstParam = 1): { sql: string; params: unknown[] } {
  const params: unknown[] = [];
  const p = (v: unknown) => {
    params.push(v);
    return `$${firstParam + params.length - 1}`;
  };
  const where = ["s.audience = 'public'"];
  if (seg.kind === "departure") {
    where.push(`s.user_id IN (SELECT data->>'userId' FROM documents WHERE collection = 'reservations'
      AND data->>'packageId' = ${p(seg.packageId)} AND data->>'travelStart' = ${p(seg.travelStart)}
      AND data->>'status' = ANY(${p(["pending", "confirmed", "paid", "completed"])}::text[]))`);
  } else {
    where.push("s.marketing = true");
    if (seg.kind === "omra") where.push("(s.interests->>'omra')::boolean IS TRUE");
    if (seg.kind === "destination") where.push(`s.interests->'destinations' ?| ${p(seg.destinations)}::text[]`);
  }
  if (seg.langs?.length) where.push(`s.lang = ANY(${p(seg.langs)}::text[])`);
  return { sql: where.join(" AND "), params };
}

export interface CampaignInput {
  title: string;
  body: string;
  image: string | null;
  /** Page du site (chemin), sans paramètres de mesure. */
  linkPath: string;
  segment: Segment;
}

export const TITLE_MAX = 60;
export const BODY_MAX = 160;

/** Corps de POST/PUT /v1/push/campaigns → campagne valide, ou message d'erreur. */
export function parseCampaign(raw: unknown): CampaignInput | { error: string } {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const title = String(r.title ?? "").replace(/\s+/g, " ").trim();
  const body = String(r.body ?? "").replace(/\s+/g, " ").trim();
  if (!title) return { error: "Titre obligatoire." };
  if (title.length > TITLE_MAX) return { error: `Titre : ${TITLE_MAX} caractères au plus.` };
  if (body.length > BODY_MAX) return { error: `Texte : ${BODY_MAX} caractères au plus.` };
  const linkPath = sitePath(r.linkPath);
  if (!linkPath) return { error: "Lien : une page du site (ex. /omra) est attendue." };
  const imageRaw = String(r.image ?? "").trim();
  let image: string | null = null;
  if (imageRaw) {
    try {
      const u = new URL(imageRaw, "https://site.invalid");
      if (u.protocol !== "https:" || imageRaw.length > 500) throw new Error();
      image = imageRaw;
    } catch {
      return { error: "Image : une URL https:// est attendue." };
    }
  }
  const segment = parseSegment(r.segment);
  if ("error" in segment) return segment;
  return { title, body, image, linkPath, segment };
}

/** Chemin du site (jamais un autre domaine) : « /omra », « /voyages/… ». */
export function sitePath(raw: unknown): string | null {
  const s = String(raw ?? "").trim();
  if (!s.startsWith("/") || s.startsWith("//") || s.length > 300 || /\s/.test(s)) return null;
  try {
    const u = new URL(s, "https://site.invalid");
    if (u.origin !== "https://site.invalid") return null;
    for (const k of [...u.searchParams.keys()]) if (k.startsWith("utm_")) u.searchParams.delete(k);
    return `${u.pathname}${u.search}${u.hash}`;
  } catch {
    return null;
  }
}

/** Code utm_campaign d'une campagne : « push-<id> » en minuscules (comme les liens courts des Réseaux). */
export const campaignCode = (id: string) => `push-${id.toLowerCase().replace(/[^a-z0-9]/g, "")}`.slice(0, 40);

/** Lien ouvert au clic : la page + utm_source=push&utm_medium=push&utm_campaign=<code>. */
export function campaignUrl(linkPath: string, code: string): string {
  const u = new URL(linkPath, "https://site.invalid");
  u.searchParams.set("utm_source", "push");
  u.searchParams.set("utm_medium", "push");
  u.searchParams.set("utm_campaign", code);
  return `${u.pathname}${u.search}${u.hash}`;
}

export const PLANNABLE: readonly CampaignStatus[] = ["draft", "pending", "scheduled"];

/** Transitions autorisées d'une campagne. */
export function canCampaign(action: "edit" | "submit" | "approve" | "cancel" | "delete", status: string): boolean {
  switch (action) {
    case "edit":
      return PLANNABLE.includes(status as CampaignStatus);
    case "submit":
      return status === "draft";
    case "approve":
      return status === "draft" || status === "pending";
    case "cancel":
      return status === "pending" || status === "scheduled";
    case "delete":
      return status === "draft" || status === "cancelled";
  }
}

export const MOROCCO_TZ = "Africa/Casablanca";

/** Décalage (ms) d'un fuseau à un instant donné. */
function tzOffset(at: number, tz: string): number {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" })
      .formatToParts(new Date(at))
      .map((p) => [p.type, p.value]),
  );
  const asUtc = Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day), Number(parts.hour), Number(parts.minute), Number(parts.second));
  return asUtc - Math.floor(at / 1000) * 1000;
}

/** « AAAA-MM-JJTHH:mm » à l'heure du Maroc → instant UTC ; null si invalide. */
export function moroccoToUtc(local: unknown, tz = MOROCCO_TZ): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(String(local ?? ""));
  if (!m) return null;
  const guess = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]));
  if (Number.isNaN(guess)) return null;
  let at = guess - tzOffset(guess, tz);
  at = guess - tzOffset(at, tz);
  return new Date(at);
}

/** Instant UTC → « AAAA-MM-JJTHH:mm » à l'heure du Maroc (champ du dashboard). */
export function utcToMorocco(at: Date | string | null, tz = MOROCCO_TZ): string {
  if (!at) return "";
  const t = new Date(at).getTime();
  if (Number.isNaN(t)) return "";
  return new Date(t + tzOffset(t, tz)).toISOString().slice(0, 16);
}

/** Libellés du bouton « Se désabonner » des notifications d'offres. */
export const UNSUB_LABEL: Record<Lang, string> = { fr: "Se désabonner", en: "Unsubscribe", ar: "إلغاء الاشتراك" };

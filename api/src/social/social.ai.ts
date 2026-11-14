/**
 * IA pour créer les posts (module Réseaux) — règles pures, sans base ni
 * réseau, testées seules (api/test/social-ai.test.ts) :
 *  - entrée de « Créer avec l'IA » (POST /v1/social/ai/compose) ;
 *  - faits d'un sujet, tirés du catalogue réel (SeoModel : mêmes prix, départs
 *    et places restantes que le SEO et le pré-remplissage vidéo) — seule
 *    source autorisée des nombres d'une légende ;
 *  - contexte envoyé au modèle, validation de sa réponse, légende finale ;
 *  - créneaux du plan (heure du Maroc), sujets de la semaine de l'Agent
 *    Réseaux, échéance du lancement automatique hebdomadaire.
 */
import {
  DAY_MS, CAPTION_LIMITS, LINK_PLACEHOLDER, NETWORKS, NETWORK_LABELS, VISA_SENTENCE_AR, isNetwork, mediaIdOf, type AgentSetting, type Network, type Plan,
} from "./social.core";
export { DEFAULT_AGENT_SETTING, readAgentSetting, sanitizeAgentSetting, type AgentSetting } from "./social.core";
import { VISA_SENTENCE, money, type Departure, type PackageInfo, type SeoModel } from "../seo/seo.core";
import { numbersIn } from "../seo/seo.agent";
import { MOROCCO_TZ, moroccoToUtc, utcToMorocco } from "../push/push.public";

/* ── Entrée de « Créer avec l'IA » ────────────────────────────────────── */

export const SOURCE_TYPES = ["package", "destination", "omra", "free"] as const;
export type SourceType = (typeof SOURCE_TYPES)[number];

export const GOALS = ["nouveau_depart", "dernieres_places", "inspiration", "omra", "offre", "libre"] as const;
export type Goal = (typeof GOALS)[number];

export const TONES = ["chaleureux", "premium", "dynamique", "informatif"] as const;
export type Tone = (typeof TONES)[number];

export type Lang = "fr" | "ar";

export const MAX_BRIEF = 1000;

export interface ComposeInput {
  source: { type: SourceType; id: string | null; linkUrl: string | null; brief: string };
  goal: Goal;
  tone: Tone;
  /** Ordre fixe : FR puis AR (bilingue = FR puis AR). */
  languages: Lang[];
  networks: Network[];
  /** AAAA-MM-JJ (départ précis d'un package). */
  departureDate: string | null;
}

const DEFAULT_GOAL: Record<SourceType, Goal> = { package: "nouveau_depart", destination: "inspiration", omra: "omra", free: "libre" };

/** Corps de la requête → entrée propre, ou { error } (message lisible). */
export function parseComposeInput(body: unknown): ComposeInput | { error: string } {
  const b = (body && typeof body === "object" && !Array.isArray(body) ? body : {}) as Record<string, any>;
  const src = (b.source && typeof b.source === "object" && !Array.isArray(b.source) ? b.source : {}) as Record<string, unknown>;
  if (!SOURCE_TYPES.includes(src.type as SourceType)) return { error: "Source : package, destination, omra ou free." };
  const type = src.type as SourceType;
  const id = typeof src.id === "string" && src.id.trim() ? src.id.trim() : null;
  if (id && !/^[A-Za-z0-9._-]{1,100}$/.test(id)) return { error: "Source : identifiant invalide." };
  if ((type === "package" || type === "destination") && !id) return { error: type === "package" ? "Choisissez un package." : "Choisissez une destination." };
  if (src.linkUrl !== undefined && src.linkUrl !== null && typeof src.linkUrl !== "string") return { error: "Lien : texte attendu." };
  const linkUrl = typeof src.linkUrl === "string" && src.linkUrl.trim() ? src.linkUrl.trim() : null;
  if (src.brief !== undefined && src.brief !== null && typeof src.brief !== "string") return { error: "Brief : texte attendu." };
  const brief = typeof src.brief === "string" ? src.brief.replace(/\r\n?/g, "\n").trim() : "";
  if (brief.length > MAX_BRIEF) return { error: `Brief : ${MAX_BRIEF} caractères au plus.` };
  if (type === "free" && !brief && !linkUrl) return { error: "Texte libre : décrivez le sujet du post (ou indiquez une page du site)." };

  const goal = b.goal === undefined || b.goal === null || b.goal === "" ? DEFAULT_GOAL[type] : b.goal;
  if (!GOALS.includes(goal)) return { error: "Objectif inconnu." };
  const tone = b.tone === undefined || b.tone === null || b.tone === "" ? "chaleureux" : b.tone;
  if (!TONES.includes(tone)) return { error: "Ton : chaleureux, premium, dynamique ou informatif." };

  const langsRaw = b.languages === undefined || b.languages === null ? ["fr"] : b.languages;
  if (!Array.isArray(langsRaw) || !langsRaw.length || langsRaw.some((l) => l !== "fr" && l !== "ar")) return { error: "Langues : [\"fr\"], [\"ar\"] ou [\"fr\", \"ar\"]." };
  const languages = (["fr", "ar"] as const).filter((l) => langsRaw.includes(l));

  if (!Array.isArray(b.networks) || !b.networks.length) return { error: "Choisissez au moins un réseau." };
  const networks: Network[] = [];
  for (const n of b.networks) {
    if (!isNetwork(n)) return { error: `Réseau inconnu : ${String(n).slice(0, 20)}` };
    if (!networks.includes(n)) networks.push(n);
  }

  let departureDate: string | null = null;
  if (b.departureDate !== undefined && b.departureDate !== null && b.departureDate !== "") {
    const d = String(b.departureDate).slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || Number.isNaN(Date.parse(`${d}T00:00:00Z`))) return { error: "Date de départ : AAAA-MM-JJ attendue." };
    departureDate = d;
  }
  return { source: { type, id, linkUrl, brief }, goal, tone, languages, networks, departureDate };
}

/* ── Faits d'un sujet (catalogue réel) ────────────────────────────────── */

/**
 * « Dernières places » : seulement si le départ concerné a au plus
 * LAST_SEATS_MAX places restantes (et au moins une). Places restantes =
 * capacité du départ − voyageurs des réservations actives (FinanceService,
 * mêmes chiffres que le site) ; départ sans capacité saisie : jamais.
 */
export const LAST_SEATS_MAX = 6;
/** Fenêtre des départs mis en avant par l'Agent Réseaux (jours). */
export const DEPARTURE_WINDOW = { min: 7, max: 60 } as const;

export interface Fact {
  label: string;
  value: string;
  source: string;
}

export interface Subject {
  type: Exclude<SourceType, "free"> | "free";
  /** Clé de non-répétition : package:<id>, destination:<id>, omra, free. */
  key: string;
  label: string;
  /** Chemin de la page du site (null : sujet libre sans page). */
  path: string | null;
  facts: Fact[];
  /** Photos du catalogue (stockage du site, MEDIA_PUBLIC_URL). */
  media: string[];
  /** Le départ concerné justifie « dernières places » (LAST_SEATS_MAX). */
  lastSeats: boolean;
  /** Places restantes du départ concerné (null : inconnu). */
  remaining: number | null;
  warnings: string[];
}

const SRC = {
  pkg: "Catalogue — fiche voyage",
  deps: "Catalogue — départs",
  seats: "Catalogue — capacité du départ moins les réservations actives",
  dest: "Catalogue — destination",
  omra: "Catalogue — Omra",
  agency: "Agence",
  team: "Saisie de l'équipe",
};

/** « 2026-12-19 » → « 19/12/2026 ». */
export const frDate = (iso: string) => iso.slice(0, 10).split("-").reverse().join("/");
const daysBetween = (fromIso: string, toIso: string) => Math.round((Date.parse(`${toIso}T00:00:00Z`) - Date.parse(`${fromIso}T00:00:00Z`)) / DAY_MS);
const addDays = (iso: string, n: number) => new Date(Date.parse(`${iso.slice(0, 10)}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
const openUpcoming = (deps: Departure[], today: string) =>
  deps.filter((d) => d.start >= today && !d.closed && d.remaining !== 0).sort((a, b) => a.start.localeCompare(b.start));
const isLastSeats = (d: Departure | null | undefined) => !!d && d.remaining !== null && d.remaining > 0 && d.remaining <= LAST_SEATS_MAX;

function usableMedia(urls: string[], mediaPublicUrl: string, max = 10): string[] {
  return [...new Set(urls.filter((u) => !!mediaIdOf(u, mediaPublicUrl)))].slice(0, max);
}

function packageFacts(model: SeoModel, p: PackageInfo, departureDate: string | null): Omit<Subject, "media" | "warnings"> & { warnings: string[] } {
  const facts: Fact[] = [{ label: "Voyage", value: p.title, source: SRC.pkg }];
  const dest = model.destinations.find((d) => d.packages.some((x) => x.id === p.id));
  if (dest?.name || p.country) facts.push({ label: "Destination", value: dest?.name || p.country, source: SRC.pkg });
  if (p.country && dest?.name && p.country !== dest.name) facts.push({ label: "Pays", value: p.country, source: SRC.pkg });
  facts.push({ label: "Ville de départ", value: "Casablanca", source: SRC.agency });
  if (p.duration) facts.push({ label: "Durée", value: p.duration, source: SRC.pkg });
  const all = model.depsByPkg.get(p.id) ?? [];
  const upcoming = openUpcoming(all, model.today);
  const warnings: string[] = [];
  let dep: Departure | null = null;
  if (departureDate) {
    dep = all.find((d) => d.start === departureDate) ?? null;
    if (!dep) throw Object.assign(new Error("Date de départ inconnue pour ce package (départs du catalogue uniquement)."), { status: 400 });
    if (dep.start < model.today) throw Object.assign(new Error("Ce départ est déjà passé."), { status: 400 });
    if (dep.closed || dep.remaining === 0) warnings.push(`Le départ du ${frDate(dep.start)} est complet ou fermé à la vente.`);
  }
  if (dep) {
    facts.push({ label: "Date de départ", value: dep.end && dep.end !== dep.start ? `${frDate(dep.start)} → ${frDate(dep.end)}` : frDate(dep.start), source: SRC.deps });
    if (dep.price > 0) facts.push({ label: `Prix « à partir de » (départ du ${frDate(dep.start)})`, value: money(dep.price), source: SRC.deps });
  } else {
    if (p.price > 0) facts.push({ label: "Prix « à partir de »", value: money(p.price), source: SRC.pkg });
    if (upcoming.length) facts.push({ label: "Prochains départs", value: upcoming.slice(0, 3).map((d) => frDate(d.start)).join(", "), source: SRC.deps });
  }
  const ref = dep ?? upcoming[0] ?? null;
  if (ref && ref.remaining !== null) facts.push({ label: `Places restantes (départ du ${frDate(ref.start)})`, value: String(ref.remaining), source: SRC.seats });
  if (ref?.guaranteed) facts.push({ label: "Départ garanti", value: `Oui (départ du ${frDate(ref.start)})`, source: SRC.deps });
  if (p.lead) facts.push({ label: "Accroche", value: p.lead, source: SRC.pkg });
  const steps = p.days.slice(1, 6).map((d) => d.title).filter(Boolean);
  if (steps.length) facts.push({ label: "Étapes", value: steps.join(" ; "), source: SRC.pkg });
  if (p.included.length) facts.push({ label: "Inclus", value: p.included.slice(0, 8).join(" ; "), source: SRC.pkg });
  if (!upcoming.length && !dep) warnings.push("Aucun départ à venir ouvert à la vente dans le catalogue : la légende ne cite pas de date.");
  return { type: "package", key: `package:${p.id}`, label: p.title, path: p.path, facts, lastSeats: isLastSeats(ref), remaining: ref?.remaining ?? null, warnings };
}

/** Sujet → faits du catalogue. Lève une erreur { status: 404 | 400 } si le sujet n'existe pas (ou plus). */
export function subjectOf(
  model: SeoModel,
  source: ComposeInput["source"],
  opts: { departureDate: string | null; mediaPublicUrl: string; linkPath?: string | null },
): Subject {
  const notFound = (message: string) => Object.assign(new Error(message), { status: 404 });
  let subject: Subject;
  const type = source.type === "free" ? typeOfPath(model, opts.linkPath ?? null) : { type: source.type, id: source.id };
  if (type.type === "package") {
    const p = model.packages.find((x) => x.id === type.id);
    if (!p) throw notFound("Package introuvable ou non publié.");
    subject = { ...packageFacts(model, p, opts.departureDate), media: usableMedia(p.images, opts.mediaPublicUrl) };
  } else if (type.type === "destination") {
    const d = model.destinations.find((x) => x.id === type.id);
    if (!d) throw notFound("Destination introuvable (destination visible avec au moins un package publié attendue).");
    const facts: Fact[] = [
      { label: "Destination", value: d.name, source: SRC.dest },
      { label: "Ville de départ", value: "Casablanca", source: SRC.agency },
      { label: "Circuits au programme", value: `${d.packages.length} (${d.packages.slice(0, 4).map((p) => p.title).join(" ; ")})`, source: SRC.dest },
    ];
    if (d.minPrice > 0) facts.push({ label: "Prix « à partir de »", value: money(d.minPrice), source: SRC.dest });
    const upcoming = openUpcoming(d.departures, model.today);
    if (upcoming.length) facts.push({ label: "Prochains départs", value: upcoming.slice(0, 3).map((x) => frDate(x.start)).join(", "), source: SRC.deps });
    const durations = [...new Set(d.packages.map((p) => p.duration).filter(Boolean))].slice(0, 3);
    if (durations.length) facts.push({ label: "Durées", value: durations.join(" ; "), source: SRC.dest });
    const included = d.packages.find((p) => p.included.length)?.included ?? [];
    if (included.length) facts.push({ label: "Inclus (exemple de circuit)", value: included.slice(0, 6).join(" ; "), source: SRC.dest });
    subject = {
      type: "destination", key: `destination:${d.id}`, label: d.name, path: d.path, facts, lastSeats: false, remaining: null, warnings: [],
      media: usableMedia([d.image, ...d.packages.flatMap((p) => p.images)], opts.mediaPublicUrl),
    };
  } else if (type.type === "omra") {
    const o = model.omra;
    if (!o) throw notFound("Aucun programme Omra publié.");
    const facts: Fact[] = [
      { label: "Programme", value: `Omra ${o.year}`, source: SRC.omra },
      { label: "Lieux", value: "Makkah et Madinah", source: SRC.omra },
      { label: "Ville de départ", value: "Casablanca", source: SRC.agency },
    ];
    if (o.titles.length) facts.push({ label: "Formules", value: o.titles.slice(0, 4).join(" ; "), source: SRC.omra });
    if (o.minPrice > 0) facts.push({ label: "Prix « à partir de »", value: money(o.minPrice), source: SRC.omra });
    if (o.duration) facts.push({ label: "Durée", value: o.duration, source: SRC.omra });
    const starts = o.starts.filter((s) => s >= model.today).slice(0, 3);
    if (starts.length) facts.push({ label: "Prochains départs", value: starts.map(frDate).join(", "), source: SRC.omra });
    subject = { type: "omra", key: "omra", label: `Omra ${o.year}`, path: "/omra", facts, lastSeats: false, remaining: null, warnings: [], media: [] };
  } else {
    subject = { type: "free", key: "free", label: "Sujet libre", path: opts.linkPath ?? null, facts: [], lastSeats: false, remaining: null, warnings: [], media: [] };
  }
  if (source.brief) subject.facts.push({ label: "Brief de l'équipe", value: source.brief, source: SRC.team });
  if (!subject.media.length && subject.type !== "free") subject.warnings.push("Aucune photo du catalogue sur le stockage du site : ajoutez un visuel (Instagram en exige un).");
  return subject;
}

/** Page du site → sujet du catalogue (package, destination, Omra), sinon libre. */
export function typeOfPath(model: SeoModel, path: string | null): { type: SourceType; id: string | null } {
  if (!path) return { type: "free", id: null };
  const pkg = /^\/voyages\/([^/]+)(?:\/|$)/.exec(path);
  if (pkg) {
    let id = pkg[1];
    try {
      id = decodeURIComponent(id);
    } catch {
      /* laissé tel quel */
    }
    if (model.packages.some((p) => p.id === id)) return { type: "package", id };
  }
  if (path === "/omra" || path.startsWith("/omra/")) return model.omra ? { type: "omra", id: null } : { type: "free", id: null };
  const d = model.destinations.find((x) => x.path === path.replace(/\/$/, ""));
  if (d) return { type: "destination", id: d.id };
  return { type: "free", id: null };
}

/** Clé de non-répétition d'un post déjà fait, d'après sa page liée. */
export function subjectKeyOfLink(model: SeoModel, linkUrl: string | null): string | null {
  if (!linkUrl) return null;
  let path: string;
  try {
    path = decodeURI(new URL(linkUrl, "https://x.invalid").pathname);
  } catch {
    return null;
  }
  const t = typeOfPath(model, path);
  if (t.type === "package") return `package:${t.id}`;
  if (t.type === "destination") return `destination:${t.id}`;
  if (t.type === "omra") return "omra";
  const raw = /^\/voyages\/([^/]+)/.exec(path);
  return raw ? `package:${raw[1]}` : null;
}

/* ── Nombres autorisés et validation d'une légende ────────────────────── */

/** Chiffres arabes-indiens (٠-٩) et persans (۰-۹) → 0-9 : aucun nombre ne passe inaperçu. */
export function westernDigits(text: string): string {
  return String(text ?? "").replace(/[٠-٩]/g, (c) => String(c.charCodeAt(0) - 0x0660)).replace(/[۰-۹]/g, (c) => String(c.charCodeAt(0) - 0x06f0));
}

/** Nombres autorisés : ceux des faits, l'année en cours et la suivante. */
export function allowedNumbers(facts: Fact[], year: number): Set<string> {
  const set = new Set<string>([String(year), String(year + 1)]);
  for (const f of facts) for (const n of numbersIn(westernDigits(`${f.label} ${f.value}`))) set.add(n);
  return set;
}

const VISA_WORD = /visa|فيزا|تأشير|تاشير|formalit/i;
const LAST_SEATS_WORDS = /derni[èe]res?\s+places?|places?\s+limit[ée]es?|plus\s+que\s+\d+\s+places?|il\s+ne\s+reste\s+(?:que|plus)|آخر\s+(?:المقاعد|الأماكن|مقعد|مكان)|(?:مقاعد|أماكن)\s+محدودة|لم\s+يتبق|تبقى\s+فقط/i;
const URL_LIKE = /\bhttps?:\/\/\S+|\bwww\.\S+/gi;
const PHONE_LIKE = /\+?\d[\d\s.-]{7,}\d/g;

export interface CheckContext {
  allowed: Set<string>;
  lastSeats: boolean;
}

/** Problèmes d'un texte rédigé par le modèle (vide : accepté). */
export function textIssues(text: string, ctx: CheckContext): string[] {
  const issues: string[] = [];
  const t = westernDigits(text);
  const invented = [...new Set(numbersIn(t).filter((n) => !ctx.allowed.has(n)))];
  if (invented.length) issues.push(`nombre absent des faits : ${invented.slice(0, 5).join(", ")}`);
  if (VISA_WORD.test(t) && !t.includes(VISA_SENTENCE) && !t.includes(VISA_SENTENCE_AR)) issues.push("affirmation sur les visas ou formalités (seule la phrase autorisée est acceptée)");
  if (!ctx.lastSeats && LAST_SEATS_WORDS.test(t)) issues.push(`« dernières places » non justifié par le catalogue (au plus ${LAST_SEATS_MAX} places restantes)`);
  if ((t.match(PHONE_LIKE) ?? []).some((m) => (m.match(/\d/g) ?? []).length >= 9)) issues.push("numéro de téléphone interdit");
  return issues;
}

/* ── Réseaux : longueurs, hashtags, légende finale ────────────────────── */

export interface NetworkStyle {
  /** Longueur conseillée (texte d'une langue). */
  target: string;
  hashtags: [number, number];
  style: string;
}

export const NETWORK_STYLE: Record<Network, NetworkStyle> = {
  instagram: { target: "400 à 900 caractères", hashtags: [5, 10], style: "accroche forte en première ligne, paragraphes courts, 2 à 5 emojis au plus, appel à l'action vers le lien en bio" },
  facebook: { target: "300 à 800 caractères", hashtags: [1, 3], style: "plus descriptif : programme, ce qui est inclus, pour qui ; 1 à 3 emojis ; appel à l'action" },
  tiktok: { target: "100 à 250 caractères", hashtags: [3, 6], style: "très court et rythmé, 1 à 3 emojis, appel à l'action" },
  linkedin: { target: "400 à 1 000 caractères", hashtags: [3, 5], style: "professionnel et posé, sans emoji (un au plus), savoir-faire et accompagnement de l'agence" },
  x: { target: "200 caractères au plus", hashtags: [1, 2], style: "une ou deux phrases, 0 à 1 emoji" },
  youtube: { target: "200 à 600 caractères", hashtags: [3, 5], style: "description de vidéo, 2 à 4 phrases, appel à l'action" },
};

/** Longueur du lien court inséré à la place de « {lien} » (https://www.followmetravel.ma/go/XXXXXXX). */
export const linkLength = (siteUrl: string) => `${siteUrl.replace(/\/$/, "")}/go/XXXXXXX`.length;

/** Ligne du lien : Instagram ne rend pas les liens cliquables (« Lien dans la bio »). */
export function linkLine(network: Network, languages: Lang[]): string {
  if (network !== "instagram") return LINK_PLACEHOLDER;
  return languages.length === 1 && languages[0] === "ar" ? `الرابط في البايو · ${LINK_PLACEHOLDER}` : `Lien dans la bio · ${LINK_PLACEHOLDER}`;
}

/** Longueur maximale du texte d'une langue, une fois le lien et les hashtags réservés. */
export function maxCharsPerLanguage(network: Network, languages: Lang[], siteUrl: string): number {
  const reserve = linkLength(siteUrl) + 30 + NETWORK_STYLE[network].hashtags[1] * 22;
  const budget = Math.max(80, CAPTION_LIMITS[network] - reserve);
  const perLang = Math.floor(budget / languages.length) - (languages.length > 1 ? 2 : 0);
  // Au-delà, une légende n'est plus lue : plafond de bon sens (Facebook accepte 63 206 caractères).
  return Math.min(perLang, network === "x" ? 280 : 1800);
}

/** Hashtags proposés → hashtags propres (sans espace, nombres autorisés seulement, sans doublon, plafond du réseau). */
export function cleanHashtags(raw: unknown, network: Network, allowed: Set<string>): string[] {
  const list = Array.isArray(raw) ? raw : typeof raw === "string" ? raw.split(/[\s,]+/) : [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of list) {
    if (typeof item !== "string") continue;
    const tag = `#${westernDigits(item).trim().replace(/^#+/, "").replace(/[\s'’-]+/g, "")}`;
    if (!/^#[\p{L}\p{M}\p{N}_]{2,40}$/u.test(tag)) continue;
    if (numbersIn(tag.replace(/_/g, " ")).some((n) => !allowed.has(n))) continue;
    const k = tag.toLowerCase();
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(tag);
  }
  return out.slice(0, NETWORK_STYLE[network].hashtags[1]);
}

/** Texte rédigé → une ligne propre : sans lien, sans « {lien} », sans hashtag final collé par le modèle. */
export function cleanCaption(raw: unknown): string {
  if (typeof raw !== "string") return "";
  return raw
    .replace(/\r\n?/g, "\n")
    .split(LINK_PLACEHOLDER).join("")
    .replace(URL_LIKE, "")
    .replace(/(?:\s*#[\p{L}\p{M}\p{N}_]+)+\s*$/u, "")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/**
 * Légende finale d'une cible : textes (FR puis AR), lien court (« {lien} »,
 * remplacé par le module), hashtags — dans la limite du réseau, lien
 * compris : hashtags retirés d'abord, puis texte raccourci.
 */
export function assembleFinal(
  network: Network,
  languages: Lang[],
  texts: Partial<Record<Lang, string>>,
  hashtags: string[],
  opts: { hasLink: boolean; siteUrl: string },
): { final: string; hashtags: string[]; clamped: boolean } {
  const parts = languages.map((l) => (texts[l] ?? "").trim()).filter(Boolean);
  const link = opts.hasLink ? linkLine(network, languages) : "";
  const build = (body: string[], tags: string[]) => [...body, link, tags.join(" ")].filter(Boolean).join("\n\n");
  const size = (s: string) => s.length + (opts.hasLink ? linkLength(opts.siteUrl) - LINK_PLACEHOLDER.length : 0);
  const limit = CAPTION_LIMITS[network];
  let tags = [...hashtags];
  let body = [...parts];
  let clamped = false;
  while (size(build(body, tags)) > limit && tags.length) {
    tags = tags.slice(0, -1);
    clamped = true;
  }
  while (size(build(body, tags)) > limit && body.some((p) => p.length > 20)) {
    const i = body.reduce((best, p, j) => (p.length > body[best].length ? j : best), 0);
    const over = size(build(body, tags)) - limit;
    const cut = body[i].slice(0, Math.max(10, body[i].length - over - 1)).trimEnd();
    body = body.map((p, j) => (j === i ? `${cut.slice(0, cut.lastIndexOf(" ") > 10 ? cut.lastIndexOf(" ") : cut.length)}…` : p));
    clamped = true;
  }
  return { final: build(body, tags), hashtags: tags, clamped };
}

/* ── Contexte envoyé au modèle et lecture de sa réponse ───────────────── */

export const GOAL_TEXT: Record<Goal, { label: string; instruction: string }> = {
  nouveau_depart: { label: "Nouveau départ", instruction: "Annoncer le départ et donner envie de réserver cette date." },
  dernieres_places: { label: "Dernières places", instruction: "Créer l'urgence : peu de places restantes sur ce départ (chiffre exact des faits)." },
  inspiration: { label: "Inspiration", instruction: "Faire rêver : paysages, expériences, ambiance ; appel à l'action doux." },
  omra: { label: "Omra", instruction: "Omra : sérénité, accompagnement, organisation du voyage ; ton respectueux et spirituel." },
  offre: { label: "Offre", instruction: "Mettre en avant le prix « à partir de » et ce qui est inclus." },
  libre: { label: "Post", instruction: "Suivre le brief de l'équipe." },
};

export const TONE_TEXT: Record<Tone, string> = {
  chaleureux: "chaleureux et proche (vouvoiement)",
  premium: "élégant, haut de gamme et sobre",
  dynamique: "énergique, rythmé et enthousiaste",
  informatif: "clair, factuel et pédagogique",
};

export interface Draft {
  captions: Partial<Record<Network, Partial<Record<Lang, string>>>>;
  hashtags: Partial<Record<Network, unknown>>;
}

export function buildContext(
  subject: Subject,
  input: Pick<ComposeInput, "goal" | "tone" | "languages" | "networks">,
  ctx: { today: string; year: number; siteUrl: string; goal: Goal; previousIssues?: string[] },
): string {
  const brief = subject.facts.find((f) => f.source === SRC.team)?.value;
  return JSON.stringify({
    today: ctx.today,
    year: [ctx.year, ctx.year + 1],
    brand: "Follow Me Travel — agence de voyages à Casablanca",
    subject: { type: subject.type, label: subject.label },
    facts: subject.facts.filter((f) => f.source !== SRC.team).map((f) => ({ label: f.label, value: f.value })),
    ...(brief ? { brief } : {}),
    goal: { key: ctx.goal, ...GOAL_TEXT[ctx.goal] },
    tone: { key: input.tone, description: TONE_TEXT[input.tone] },
    languages: input.languages,
    lastSeatsAllowed: subject.lastSeats,
    networks: input.networks.map((n) => ({
      network: n,
      label: NETWORK_LABELS[n],
      length: NETWORK_STYLE[n].target,
      maxChars: maxCharsPerLanguage(n, input.languages, ctx.siteUrl),
      hashtags: `${NETWORK_STYLE[n].hashtags[0]} à ${NETWORK_STYLE[n].hashtags[1]}`,
      style: NETWORK_STYLE[n].style,
    })),
    ...(ctx.previousIssues?.length ? { previousIssues: ctx.previousIssues.slice(0, 30) } : {}),
  });
}

/** Réponse JSON du modèle → brouillon (formes inattendues ignorées). */
export function readDraft(raw: unknown, networks: Network[], languages: Lang[]): Draft {
  const out = (raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {}) as Record<string, any>;
  const captions: Draft["captions"] = {};
  const hashtags: Draft["hashtags"] = {};
  const caps = out.captions && typeof out.captions === "object" ? out.captions : {};
  for (const n of networks) {
    const c = caps[n];
    const entry: Partial<Record<Lang, string>> = {};
    for (const l of languages) {
      const text = typeof c === "string" && languages.length === 1 ? c : c && typeof c === "object" ? c[l] : undefined;
      const clean = cleanCaption(text);
      if (clean) entry[l] = clean.slice(0, 4000);
    }
    captions[n] = entry;
    hashtags[n] = out.hashtags?.[n];
  }
  return { captions, hashtags };
}

export interface NetworkResult {
  texts: Partial<Record<Lang, string>>;
  hashtags: string[];
  issues: string[];
}

/** Brouillon → légendes vérifiées réseau par réseau. */
export function checkDraft(draft: Draft, input: Pick<ComposeInput, "networks" | "languages">, check: CheckContext, siteUrl: string): Record<Network, NetworkResult> {
  const out = {} as Record<Network, NetworkResult>;
  for (const n of input.networks) {
    const texts = draft.captions[n] ?? {};
    const issues: string[] = [];
    const max = maxCharsPerLanguage(n, input.languages, siteUrl);
    for (const l of input.languages) {
      const t = texts[l];
      if (!t) {
        issues.push(`${NETWORK_LABELS[n]} (${l}) : légende manquante`);
        continue;
      }
      for (const issue of textIssues(t, check)) issues.push(`${NETWORK_LABELS[n]} (${l}) : ${issue}`);
      if (t.length > max) issues.push(`${NETWORK_LABELS[n]} (${l}) : trop longue (${t.length} caractères, ${max} au plus)`);
    }
    out[n] = { texts, hashtags: cleanHashtags(draft.hashtags[n], n, check.allowed), issues };
  }
  return out;
}

/**
 * Deux essais → résultat retenu par réseau : le second s'il est valide, sinon
 * le premier s'il l'était, sinon le second (ou le premier) avec ses problèmes.
 */
export function pickResults(first: Record<Network, NetworkResult>, second: Record<Network, NetworkResult> | null, networks: Network[]): Record<Network, NetworkResult> {
  const out = {} as Record<Network, NetworkResult>;
  for (const n of networks) {
    const a = first[n];
    const b = second?.[n];
    if (b && !b.issues.length) out[n] = b;
    else if (!a.issues.length) out[n] = a;
    else if (b && Object.keys(b.texts).length) out[n] = b;
    else out[n] = a;
  }
  return out;
}

export const allIssues = (results: Record<string, NetworkResult>) => Object.values(results).flatMap((r) => r.issues);

/* ── Créneaux du plan (heure du Maroc) ────────────────────────────────── */

/** Deux posts d'un même réseau à moins de 45 min : le créneau est pris. */
export const SLOT_GAP_MS = 45 * 60_000;
/** Délai minimal avant un créneau proposé. */
export const SLOT_LEAD_MS = 30 * 60_000;

const weekday = (iso: string) => {
  const d = new Date(`${iso}T00:00:00Z`).getUTCDay();
  return d === 0 ? 7 : d;
};

/** Créneaux du plan entre deux instants (UTC, ms), triés. Plan sans jour ou sans heure : aucun. */
export function planSlots(plan: Pick<Plan, "days" | "slots">, fromMs: number, toMs: number, tz = MOROCCO_TZ): number[] {
  if (!plan.days.length || !plan.slots.length || toMs <= fromMs) return [];
  const out: number[] = [];
  const first = utcToMorocco(new Date(fromMs), tz).slice(0, 10);
  const last = utcToMorocco(new Date(toMs), tz).slice(0, 10);
  for (let day = first; day <= last; day = addDays(day, 1)) {
    if (!plan.days.includes(weekday(day))) continue;
    for (const slot of plan.slots) {
      const at = moroccoToUtc(`${day}T${slot}`, tz)?.getTime();
      if (at !== undefined && at >= fromMs && at < toMs) out.push(at);
    }
  }
  return out.sort((a, b) => a - b);
}

export const isFree = (at: number, taken: number[]) => !taken.some((t) => Math.abs(t - at) < SLOT_GAP_MS);

/** Prochain créneau libre du plan (14 jours au plus), ou null. */
export function nextFreeSlot(plan: Pick<Plan, "days" | "slots">, nowMs: number, taken: number[], tz = MOROCCO_TZ): number | null {
  return planSlots(plan, nowMs + SLOT_LEAD_MS, nowMs + 14 * DAY_MS, tz).find((at) => isFree(at, taken)) ?? null;
}

/** `count` créneaux libres répartis sur la liste (le plus régulièrement possible) ; null quand il en manque. */
export function spreadSlots(free: number[], count: number): (number | null)[] {
  if (count <= 0) return [];
  if (free.length <= count) return Array.from({ length: count }, (_, i) => free[i] ?? null);
  return Array.from({ length: count }, (_, i) => free[Math.floor((i * free.length) / count)]);
}

/* ── Agent Réseaux : plan de la semaine et sujets ─────────────────────── */

export const MAX_AGENT_POSTS = 14;

export interface WeekPost {
  networks: Network[];
}

/**
 * Plan de la semaine → posts multi-réseaux : autant de posts que le réseau
 * activé le plus actif ; le post n° i va sur chaque réseau qui publie au
 * moins i + 1 fois par semaine (Facebook 3 + Instagram 3 + TikTok 1 → 3
 * posts, le premier sur les trois réseaux).
 */
export function weekPosts(plans: Record<Network, Plan>): WeekPost[] {
  const active = NETWORKS.filter((n) => plans[n].enabled && plans[n].postsPerWeek > 0);
  const count = Math.min(MAX_AGENT_POSTS, Math.max(0, ...active.map((n) => plans[n].postsPerWeek)));
  return Array.from({ length: count }, (_, i) => ({ networks: active.filter((n) => plans[n].postsPerWeek > i) }));
}

/** Réseau principal : celui qui publie le plus (ordre fixe des réseaux en cas d'égalité). */
export function mainNetwork(plans: Record<Network, Plan>, networks: Network[]): Network | null {
  return [...networks].sort((a, b) => plans[b].postsPerWeek - plans[a].postsPerWeek || NETWORKS.indexOf(a) - NETWORKS.indexOf(b))[0] ?? null;
}

export interface Topic {
  key: string;
  type: "package" | "destination" | "omra";
  id: string | null;
  label: string;
  goal: Goal;
  departureDate: string | null;
  score: number;
  rationale: string;
  /** Destination du sujet (variété : une destination par semaine si possible). */
  destinationKey: string | null;
}

export interface PostHistory {
  linkUrl: string | null;
  /** Date de publication / programmation (sinon de création), ms. */
  at: number;
}

/** Non-répétition : un sujet publié ou programmé depuis moins de… */
export const REPEAT_WINDOW_DAYS = 14;
/** Nouveautés : packages ajoutés au catalogue depuis moins de… */
export const NEW_PACKAGE_DAYS = 30;

const plural = (n: number, one: string, many: string) => `${n} ${n > 1 ? many : one}`;

/**
 * Sujets de la semaine, par priorité :
 *  1. départs dans 7 à 60 jours, ouverts à la vente — bonus si peu de places
 *     restantes (≤ LAST_SEATS_MAX : « dernières places ») et si départ garanti ;
 *  2. Omra : départ dans 7 à 60 jours (puis saison : jusqu'à 120 jours) ;
 *  3. nouveautés du catalogue (ajoutées depuis 30 jours) ;
 *  4. destinations peu mises en avant récemment.
 * Jamais un sujet publié ou programmé depuis moins de 14 jours ; une
 * destination par semaine tant que d'autres sujets existent.
 */
export function selectTopics(model: SeoModel, history: PostHistory[], nowMs: number, count: number): Topic[] {
  const today = model.today;
  const lastAt = new Map<string, number>();
  for (const h of history) {
    const key = subjectKeyOfLink(model, h.linkUrl);
    if (key) lastAt.set(key, Math.max(lastAt.get(key) ?? -Infinity, h.at));
  }
  const recent = (key: string) => (lastAt.get(key) ?? -Infinity) >= nowMs - REPEAT_WINDOW_DAYS * DAY_MS;
  const destOf = (pkgId: string) => model.destinations.find((d) => d.packages.some((p) => p.id === pkgId)) ?? null;
  const candidates: Topic[] = [];

  for (const p of model.packages) {
    const key = `package:${p.id}`;
    if (recent(key)) continue;
    const dest = destOf(p.id);
    const destinationKey = dest ? `destination:${dest.id}` : null;
    const window = openUpcoming(model.depsByPkg.get(p.id) ?? [], today)
      .filter((d) => d.start >= addDays(today, DEPARTURE_WINDOW.min) && d.start <= addDays(today, DEPARTURE_WINDOW.max));
    if (window.length) {
      const scored = window.map((d) => {
        const inDays = daysBetween(today, d.start);
        let score = 50;
        if (isLastSeats(d)) score += 30;
        else if (d.remaining !== null && d.remaining <= 12) score += 10;
        if (d.guaranteed) score += 20;
        if (inDays <= 30) score += 10;
        return { d, score, inDays };
      }).sort((a, b) => b.score - a.score || a.d.start.localeCompare(b.d.start));
      const { d, score, inDays } = scored[0];
      const bits = [`départ du ${frDate(d.start)} dans ${plural(inDays, "jour", "jours")}`];
      if (d.remaining !== null) bits.push(plural(d.remaining, "place restante", "places restantes"));
      if (d.guaranteed) bits.push("départ garanti");
      candidates.push({
        key, type: "package", id: p.id, label: p.title, goal: isLastSeats(d) ? "dernieres_places" : "nouveau_depart", departureDate: d.start, score, destinationKey,
        rationale: `${p.title} : ${bits.join(", ")}.`,
      });
      continue;
    }
    const created = p.createdAt ? p.createdAt.slice(0, 10) : "";
    if (created && created >= addDays(today, -NEW_PACKAGE_DAYS) && created <= today && !lastAt.has(key)) {
      candidates.push({
        key, type: "package", id: p.id, label: p.title, goal: "inspiration", departureDate: null, score: 45, destinationKey,
        rationale: `${p.title} : nouveauté du catalogue (ajoutée le ${frDate(created)}), jamais mise en avant.`,
      });
    }
  }

  if (model.omra && !recent("omra")) {
    const next = model.omra.starts.find((s) => s >= addDays(today, DEPARTURE_WINDOW.min));
    const inDays = next ? daysBetween(today, next) : Infinity;
    if (next && inDays <= 120) {
      const soon = inDays <= DEPARTURE_WINDOW.max;
      candidates.push({
        key: "omra", type: "omra", id: null, label: `Omra ${model.omra.year}`, goal: "omra", departureDate: null, score: soon ? 55 : 35, destinationKey: "omra",
        rationale: soon
          ? `Omra : prochain départ le ${frDate(next)}, dans ${plural(inDays, "jour", "jours")}.`
          : `Saison Omra : prochain départ le ${frDate(next)} (dans ${plural(inDays, "jour", "jours")}), les réservations se préparent maintenant.`,
      });
    }
  }

  for (const d of model.destinations) {
    const key = `destination:${d.id}`;
    const keys = [key, ...d.packages.map((p) => `package:${p.id}`)];
    if (keys.some(recent)) continue;
    const last = Math.max(...keys.map((k) => lastAt.get(k) ?? -Infinity));
    const sinceDays = Number.isFinite(last) ? Math.floor((nowMs - last) / DAY_MS) : null;
    candidates.push({
      key, type: "destination", id: d.id, label: d.name, goal: "inspiration", departureDate: null, destinationKey: key,
      score: 20 + (sinceDays === null ? 15 : sinceDays >= 30 ? 10 : 0),
      rationale: sinceDays === null
        ? `${d.name} : destination du catalogue sans post récent (${plural(d.packages.length, "circuit", "circuits")}).`
        : `${d.name} : destination peu mise en avant (dernier post il y a ${plural(sinceDays, "jour", "jours")}).`,
    });
  }

  candidates.sort((a, b) => b.score - a.score || a.label.localeCompare(b.label, "fr"));
  const picked: Topic[] = [];
  const usedDest = new Set<string>();
  for (const pass of [0, 1]) {
    for (const c of candidates) {
      if (picked.length >= count) break;
      if (picked.includes(c)) continue;
      if (pass === 0 && c.destinationKey && usedDest.has(c.destinationKey)) continue;
      picked.push(c);
      if (c.destinationKey) usedDest.add(c.destinationKey);
    }
  }
  return picked.map((t) => ({ ...t, rationale: `${t.rationale} Aucun post sur ce sujet ces ${REPEAT_WINDOW_DAYS} derniers jours.` }));
}

/* ── Lancement automatique hebdomadaire ───────────────────────────────── */

/** Une exécution automatique manquée (API arrêtée à l'heure dite) part encore dans les… */
export const WEEKLY_CATCH_UP_MS = 24 * 60 * 60_000;

/**
 * Exécution automatique due : l'heure de la semaine en cours (heure du Maroc,
 * semaine du lundi au dimanche) est passée depuis moins de 24 h. `weekKey` :
 * lundi de la semaine (AAAA-MM-JJ), clé du verrou SQL (social_agent_runs.week_key).
 */
export function weeklyDue(setting: AgentSetting, nowMs: number, tz = MOROCCO_TZ): { weekKey: string; at: number } | null {
  if (!setting.autoWeekly) return null;
  const today = utcToMorocco(new Date(nowMs), tz).slice(0, 10);
  const thisMonday = addDays(today, 1 - weekday(today));
  // Semaine en cours, puis la précédente (rattrapage d'un dimanche soir manqué le lundi).
  for (const monday of [thisMonday, addDays(thisMonday, -7)]) {
    const at = moroccoToUtc(`${addDays(monday, setting.day - 1)}T${setting.hour}`, tz)?.getTime();
    if (at !== undefined && nowMs >= at && nowMs - at < WEEKLY_CATCH_UP_MS) return { weekKey: monday, at };
  }
  return null;
}

/**
 * SEO dynamique — cœur sans dépendance (testable seul) : champs SEO d'une
 * page, valeurs par défaut calculées depuis le catalogue, fusion avec les
 * surcharges de l'équipe, contrôles (« checks »).
 *
 * Miroir de src/marketing/seo.js (packageSeo, slug) et de scripts/prerender.mjs
 * (règle de publication) : garder les règles alignées.
 */
import { badRequest } from "../common/errors";
import { packagePath, slugify } from "../common/slug";
import {
  PageKind, VarFacts, emptyVariables, hardcodedFacts, makeFacts, money, resolveFields, token, unknownVariables,
} from "./seo.vars";

/** Montant lisible : « 13 900 DH » (même format que le site) — défini avec les variables SEO. */
export { money };

export const SITE_NAME = "Asfari Voyage";
export const BRAND_SUFFIX = ` | ${SITE_NAME}`;
/** Titre complet au-delà duquel la marque n'est plus ajoutée (et Google tronque). */
export const MAX_FULL_TITLE = 65;
export const DEFAULT_TITLE = "Asfari Voyage — Agence de voyage et tourisme au Maroc : circuits, séjours et Omra";
export const DEFAULT_DESCRIPTION =
  "Agence de voyages marocaine : circuits organisés au départ de Casablanca, séjours, Omra et voyages sur mesure. Dates fixes, prix détaillés, règlement en plusieurs fois.";
export const DEFAULT_IMAGE = "/hero/indonesia.jpg";
export const OMRA_IMAGE = "/omra/hero-makkah.jpg";
/** Adresse affichée par ContactPage (AGENCY_ADDR) — même texte que le pré-rendu. */
export const CONTACT_ADDRESS = "Offices Center B, N° 402 Bd Mohammed V — 4ᵉ étage, Casablanca 20000";
/** Seule formulation autorisée sur les visas (jamais d'affirmation précise). */
export const VISA_SENTENCE = "Nos conseillers vous indiquent les formalités de visa à jour pour les passeports marocains.";

/* ── Champs ─────────────────────────────────────────────────────────── */

export interface FaqItem {
  q: string;
  a: string;
}

export interface SeoFields {
  title: string;
  description: string;
  h1: string;
  intro: string;
  faq: FaqItem[];
  keywords: string[];
  noindex: boolean;
}

export type PartialFields = Partial<SeoFields>;

export const FIELD_NAMES = ["title", "description", "h1", "intro", "faq", "keywords", "noindex"] as const;
export type FieldName = (typeof FIELD_NAMES)[number];

/** Plafonds durs d'une saisie (les recommandations, plus strictes, sont dans les checks). */
export const FIELD_LIMITS = {
  title: 120,
  description: 300,
  h1: 150,
  intro: 3000,
  introParagraphs: 3,
  faq: 8,
  faqQuestion: 200,
  faqAnswer: 1200,
  keywords: 15,
  keyword: 80,
} as const;

const oneLine = (s: string) => s.replace(/\s+/g, " ").trim();

/** « Titre | Asfari Voyage » collé par erreur : la marque est ajoutée par l'API (ancien nom compris). */
function stripBrand(title: string) {
  return title.replace(/\s*[|—–-]\s*(?:Asfari Voyage|Follow Me Travel)\s*$/i, "").trim();
}

function textField(name: string, value: unknown, max: number, multiline = false): string {
  if (value === undefined || value === null) return "";
  if (typeof value !== "string") throw badRequest(`${name} : texte attendu.`);
  const text = multiline ? value.replace(/\r\n?/g, "\n").trim() : oneLine(value);
  if (text.length > max) throw badRequest(`${name} : ${text.length} caractères (maximum ${max}).`);
  return text;
}

/**
 * Champs reçus (PUT, proposition, édition) → champs propres. Les champs
 * inconnus sont ignorés ; un champ vide est conservé vide (= « revenir à la
 * valeur par défaut » pour ce champ). Lève 400 si un type ou une taille est invalide.
 */
export function sanitizeFields(input: unknown): PartialFields {
  if (input === undefined || input === null) return {};
  if (typeof input !== "object" || Array.isArray(input)) throw badRequest("Champs SEO : objet JSON attendu.");
  const src = input as Record<string, unknown>;
  const out: PartialFields = {};
  if ("title" in src) out.title = stripBrand(textField("title", src.title, FIELD_LIMITS.title));
  if ("description" in src) out.description = textField("description", src.description, FIELD_LIMITS.description);
  if ("h1" in src) out.h1 = textField("h1", src.h1, FIELD_LIMITS.h1);
  if ("intro" in src) {
    const intro = textField("intro", src.intro, FIELD_LIMITS.intro, true);
    const paragraphs = intro.split(/\n\s*\n/).map(oneLine).filter(Boolean);
    if (paragraphs.length > FIELD_LIMITS.introParagraphs) {
      throw badRequest(`intro : ${paragraphs.length} paragraphes (maximum ${FIELD_LIMITS.introParagraphs}).`);
    }
    out.intro = paragraphs.join("\n\n");
  }
  if ("faq" in src && src.faq !== undefined && src.faq !== null) {
    if (!Array.isArray(src.faq)) throw badRequest("faq : liste attendue.");
    const faq = src.faq
      .map((item, i) => {
        if (!item || typeof item !== "object") throw badRequest(`faq[${i}] : { q, a } attendu.`);
        const it = item as Record<string, unknown>;
        return {
          q: textField(`faq[${i}].q`, it.q, FIELD_LIMITS.faqQuestion),
          a: textField(`faq[${i}].a`, it.a, FIELD_LIMITS.faqAnswer, true).replace(/\s+/g, " "),
        };
      })
      .filter((it) => it.q || it.a);
    if (faq.some((it) => !it.q || !it.a)) throw badRequest("faq : chaque question doit avoir une réponse.");
    if (faq.length > FIELD_LIMITS.faq) throw badRequest(`faq : ${faq.length} questions (maximum ${FIELD_LIMITS.faq}).`);
    out.faq = faq;
  } else if ("faq" in src) out.faq = [];
  if ("keywords" in src && src.keywords !== undefined && src.keywords !== null) {
    const raw = typeof src.keywords === "string" ? src.keywords.split(",") : src.keywords;
    if (!Array.isArray(raw)) throw badRequest("keywords : liste attendue.");
    const list = [...new Set(raw.map((k, i) => textField(`keywords[${i}]`, k, FIELD_LIMITS.keyword).toLowerCase()).filter(Boolean))];
    if (list.length > FIELD_LIMITS.keywords) throw badRequest(`keywords : ${list.length} mots-clés (maximum ${FIELD_LIMITS.keywords}).`);
    out.keywords = list;
  } else if ("keywords" in src) out.keywords = [];
  if ("noindex" in src && src.noindex !== undefined && src.noindex !== null) {
    if (typeof src.noindex !== "boolean") throw badRequest("noindex : booléen attendu.");
    out.noindex = src.noindex;
  }
  return out;
}

export function isEmptyValue(value: unknown): boolean {
  return value === undefined || value === null || value === "" || value === false || (Array.isArray(value) && value.length === 0);
}

/** Surcharge sans les champs vides (un champ vide = valeur par défaut). */
export function compactFields(fields: PartialFields): PartialFields {
  const out: Record<string, unknown> = {};
  for (const name of FIELD_NAMES) if (!isEmptyValue(fields[name])) out[name] = fields[name];
  return out as PartialFields;
}

export function sameValue(a: unknown, b: unknown) {
  return JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
}

/** Valeurs effectives : surcharge non vide, sinon valeur par défaut. */
export function mergeFields(defaults: SeoFields, override: PartialFields | null | undefined): SeoFields {
  const out = { ...defaults, faq: [...defaults.faq], keywords: [...defaults.keywords] };
  if (!override) return out;
  for (const name of FIELD_NAMES) {
    const value = override[name];
    if (!isEmptyValue(value)) (out as Record<string, unknown>)[name] = value;
  }
  return out;
}

/** Titre affiché : « Titre | Asfari Voyage » si le total tient en 65 caractères. */
export function fullTitleOf(title: string): string {
  const t = (title || "").trim();
  if (!t) return DEFAULT_TITLE;
  if (t.includes(SITE_NAME)) return t;
  const branded = `${t}${BRAND_SUFFIX}`;
  return branded.length <= MAX_FULL_TITLE ? branded : t;
}

/* ── Catalogue ──────────────────────────────────────────────────────── */

export type Doc = Record<string, any> & { $id: string; $updatedAt?: string; $createdAt?: string };

export interface Departure {
  packageId: string;
  title: string;
  start: string;
  end: string;
  price: number;
  closed: boolean;
  remaining: number | null;
  /** Départ garanti (case de l'éditeur de package) — facultatif. */
  guaranteed?: boolean;
}

export interface OverrideRow {
  fields: PartialFields;
  updatedAt: string;
  updatedBy: string | null;
}

export interface CatalogInput {
  products: Doc[];
  destinations: Doc[];
  departures: Departure[];
  agency: Record<string, any>;
  overrides: Map<string, OverrideRow>;
  /** AAAA-MM-JJ */
  today: string;
}

export interface PackageInfo {
  id: string;
  title: string;
  path: string;
  /** Description historique (packageSeo du front), avant l'ajout « Départ Casablanca / dès X DH ». */
  baseDescription: string;
  lead: string;
  image: string;
  images: string[];
  price: number;
  country: string;
  duration: string;
  days: { title: string; activities?: { label?: string }[] }[];
  included: string[];
  updatedAt: string;
  /** Ajout au catalogue (« nouveautés » de l'Agent Réseaux). */
  createdAt: string;
  destinationId: string;
}

export interface DestinationInfo {
  id: string;
  name: string;
  path: string;
  image: string;
  updatedAt: string;
  packages: PackageInfo[];
  departures: Departure[];
  minPrice: number;
}

export interface OmraInfo {
  year: number;
  minPrice: number;
  titles: string[];
  dates: { from: string; to: string; label: string }[];
  /** Dates de départ (AAAA-MM-JJ) : « JJ/MM » des programmes complétées par leur année. */
  starts: string[];
  duration: string;
  updatedAt: string;
}

export type PageType = "static" | "package" | "destination";

export interface SeoPage {
  key: string;
  type: PageType;
  path: string;
  entityId: string | null;
  label: string;
  image: string;
  lastmod: string | null;
  /** Type de page pour les variables ({prix}, {dates}…) et leurs valeurs du jour. */
  kind: PageKind;
  vars: VarFacts;
  /** Champs BRUTS (avec variables) : défauts, surcharge, fusion des deux. */
  defaults: SeoFields;
  override: PartialFields | null;
  effective: SeoFields;
  /** Champs publiés : variables résolues (site, snapshot, contrôles). */
  rendered: SeoFields;
  /** Champs personnalisés réellement publiés (surcharge résolue différente du défaut). */
  custom: FieldName[];
  /** Titre complet publié (résolu). */
  fullTitle: string;
  updatedAt: string | null;
  updatedBy: string | null;
  /** Sitemap */
  priority: string;
  changefreq: string;
}

export interface SeoModel {
  today: string;
  year: number;
  comingSoon: boolean;
  agency: Record<string, any>;
  packages: PackageInfo[];
  destinations: DestinationInfo[];
  omra: OmraInfo | null;
  departures: Departure[];
  depsByPkg: Map<string, Departure[]>;
  pages: SeoPage[];
  byKey: Map<string, SeoPage>;
}

const PUBLIC_STATUSES = ["active", "published"];
const HIDDEN_STATUSES = ["draft", "inactive"];

const parse = (raw: unknown): Record<string, any> => {
  try {
    return ((typeof raw === "string" ? JSON.parse(raw) : raw) as Record<string, any>) || {};
  } catch {
    return {};
  }
};

export const kindOf = (doc: Doc): string | null => parse(doc.data)?.kind || null;

/** Même règle que scripts/prerender.mjs `isPublic` : vrai package, publié, dans sa fenêtre. */
export function isPublicPackage(doc: Doc, today: string): boolean {
  if (kindOf(doc) || !PUBLIC_STATUSES.includes(doc.status)) return false;
  if (doc.publishAt && String(doc.publishAt).slice(0, 10) > today) return false;
  if (doc.unpublishAt && String(doc.unpublishAt).slice(0, 10) <= today) return false;
  return true;
}

/** Texte brut, une ligne, coupé proprement (metaText de seo.js). */
export function metaText(text: string, max = 155): string {
  const clean = String(text || "").replace(/[#*_>`]/g, "").replace(/\s+/g, " ").trim();
  if (clean.length <= max) return clean;
  const cut = clean.slice(0, max - 1);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(" "), max - 20))}…`;
}

/** Port de packageSeo (src/marketing/seo.js). */
export function packageSeo(doc: Doc): PackageInfo {
  const d = parse(doc.data);
  const title = String(doc.title || d.destination || "Voyage");
  const days = Array.isArray(d.days) ? d.days.filter((x: any) => x?.title) : [];
  const included = (d.sections || [])
    .flatMap((s: any) => (/compren|inclu/i.test(s?.title || "") ? s.items || [] : []))
    .map((i: any) => i?.text)
    .filter(Boolean)
    .map(String);
  const price = Number(doc.basePrice) || Number(d.basePrice) || 0;
  const lead = String(d.tagline || d.subtitleItalic || "");
  const sentences = [
    lead,
    [d.durationLabel, doc.country].filter(Boolean).join(", "),
    price > 0 ? `À partir de ${money(price)} par personne` : "",
    days.length > 1 ? `Étapes : ${days.slice(1, 4).map((x: any) => x.title).join(", ")}` : "",
  ].filter(Boolean);
  let description = "";
  for (const part of sentences) {
    const next = description ? `${description}. ${part}` : part;
    if (next.length > 155 && description) break;
    description = next;
  }
  description = metaText(`${description}.`);
  const dest = Array.isArray(doc.destinations) ? doc.destinations[0] : doc.destinations;
  return {
    id: doc.$id,
    title,
    path: packagePath(doc.$id, title),
    baseDescription: description,
    lead,
    image: String(d.heroBg || (d.gallery || [])[0]?.url || ""),
    images: [d.heroBg, ...(d.gallery || []).map((g: any) => g?.url)].filter(Boolean).slice(0, 6).map(String),
    price,
    country: String(doc.country || d.country || ""),
    duration: String(d.durationLabel || ""),
    days,
    included,
    updatedAt: String(doc.$updatedAt || doc.$createdAt || ""),
    createdAt: String(doc.$createdAt || ""),
    destinationId: String(dest ?? ""),
  };
}

/** « 2027-02-10 » ou « 10/02 » (+ année du programme) → AAAA-MM-JJ, sinon null. */
function isoStart(from: unknown, year: number): string | null {
  const s = String(from ?? "").trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  const m = /^(\d{1,2})\/(\d{1,2})$/.exec(s);
  if (!m || !year) return null;
  return `${year}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
}

/** Omra (products kind "omra", hors brouillons) — année affichée comme omraYear() du site. */
export function omraInfo(products: Doc[], today: string): OmraInfo | null {
  const list = products
    .map((doc) => ({ doc, data: parse(doc.data) }))
    .filter(({ doc, data }) => data.kind === "omra" && doc.status !== "draft")
    .sort((a, b) => (a.data.order ?? 0) - (b.data.order ?? 0));
  if (!list.length) return null;
  const years = list.map(({ data }) => Number(data.year)).filter(Boolean);
  const fallbackYear = Number(today.slice(0, 4));
  // v2 (src/services/omra.js) : formules × chambres et départs ISO ; v1 : pricing[] et dates JJ/MM.
  const priceList = (data: any) =>
    data.v === 2
      ? (data.formulas || []).flatMap((f: any) => Object.values(f?.prices || {}).map((p) => Number(p) || 0))
      : (data.pricing || []).map((p: any) => Number(p?.price) || 0);
  const dateList = (data: any): { from: string; to: string; label: string }[] =>
    (data.v === 2 ? data.departures : data.dates || [])
      ?.map((d: any) => {
        const y = Number(data.year) || fallbackYear;
        return { from: isoStart(d?.from, y) || "", to: isoStart(d?.to, y) || "", label: String(d?.label || "") };
      })
      .filter((d: { from: string }) => d.from) ?? [];
  const prices = list.flatMap(({ doc, data }) => [...priceList(data), Number(doc.basePrice) || 0]).filter((p) => p > 0);
  return {
    year: years.length ? Math.min(...years) : fallbackYear,
    minPrice: prices.length ? Math.min(...prices) : 0,
    // Site en français : titre FR du programme v2 quand il existe (le titre du document est en arabe).
    titles: list.map(({ doc, data }) => String((data.v === 2 && (data.text?.fr?.title || data.text?.ar?.title)) || doc.title || "")).filter(Boolean),
    dates: list.flatMap(({ data }) => dateList(data)),
    starts: list
      .flatMap(({ data }) => dateList(data).map((d) => d.from))
      .sort(),
    duration: String(list[0].data.duration || ""),
    updatedAt: list.map(({ doc }) => String(doc.$updatedAt || "")).sort().pop() || "",
  };
}

const norm = (s: string) => slugify(s).replace(/-/g, " ");

/** Page Omra déjà existante : la destination « Arabie Saoudite » n'a pas de page à elle. */
export function isOmraDestination(doc: Doc): boolean {
  const s = slugify(String(doc.name || ""));
  return s === "arabie-saoudite" || s === "omra" || /omra|umrah?/i.test(String(doc.listing || ""));
}

export const destinationPath = (name: string) => `/voyages-organises/${slugify(name)}`;

const PREP_A = new Set(["bali", "singapour", "istanbul", "dubai", "zanzibar", "maurice", "madere", "chypre", "cuba", "malte", "bangkok", "phuket", "londres", "paris", "rome", "barcelone", "madrid", "moscou", "tokyo", "abu-dhabi", "doha", "marrakech", "antalya", "bodrum", "bakou", "tbilissi", "kuala-lumpur", "hong-kong", "madagascar", "lisbonne", "prague", "vienne", "budapest", "amsterdam", "venise", "florence", "milan", "naples", "seville", "athenes", "le-caire", "louxor", "sharm-el-sheikh", "hurghada", "phu-quoc", "langkawi", "lombok", "java", "sumatra", "bora-bora", "tahiti", "la-reunion"]);
const PREP_AU = new Set(["kerala", "japon", "vietnam", "cambodge", "laos", "portugal", "bresil", "mexique", "kenya", "cap-vert", "qatar", "sri-lanka", "canada", "perou", "chili", "senegal", "maroc", "liban", "danemark", "royaume-uni", "nepal", "bhoutan", "costa-rica", "montenegro", "kazakhstan", "ouzbekistan", "azerbaidjan", "panama", "guatemala", "rajasthan", "kirghizistan", "pakistan", "bangladesh", "cameroun", "gabon", "ghana", "rwanda", "zimbabwe", "botswana", "mozambique", "luxembourg", "sultanat-d-oman", "myanmar", "tibet", "sinai"]);
const PREP_AUX = new Set(["maldives", "emirats", "emirats-arabes-unis", "philippines", "seychelles", "etats-unis", "pays-bas", "baleares", "canaries", "antilles", "bahamas", "comores", "cyclades"]);

/** « en Thaïlande », « à Bali », « au Kerala », « aux Maldives ». */
export function inPlace(name: string): string {
  const s = slugify(name);
  if (PREP_AUX.has(s)) return `aux ${name}`;
  if (PREP_AU.has(s)) return `au ${name}`;
  if (PREP_A.has(s)) return `à ${name}`;
  return `en ${name}`;
}

const dateFr = (iso: string) =>
  new Date(`${iso.slice(0, 10)}T00:00:00Z`).toLocaleDateString("fr-FR", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });

/** Année « vitrine » : celle du prochain départ, sinon l'année en cours. */
export function displayYear(deps: Departure[], today: string): number {
  const next = deps.filter((d) => d.start >= today).sort((a, b) => a.start.localeCompare(b.start))[0];
  return Number((next?.start || today).slice(0, 4));
}

const empty = (): SeoFields => ({ title: "", description: "", h1: "", intro: "", faq: [], keywords: [], noindex: false });

const sentence = (s: string) => (/[.!?…]$/.test(s.trim()) ? s.trim() : `${s.trim()}.`);

/** Titre par défaut d'une fiche voyage (sans la marque). */
export function packageTitle(p: PackageInfo): string {
  const t = p.title.trim();
  // Pays déjà dans le titre (« Grand Tour de Thaïlande ») : pas de répétition.
  const country = p.country && !norm(t).includes(norm(p.country)) ? ` ${p.country}` : "";
  const long = `${t} : voyage organisé${country} au départ de Casablanca`;
  if (long.length <= 60) return long;
  const short = `${t} — voyage organisé${country}`;
  return short.length <= MAX_FULL_TITLE ? short : t;
}

/** Description par défaut d'une fiche voyage : logique de packageSeo + « Départ Casablanca » + « dès X DH ». */
export function packageDescription(p: PackageInfo): string {
  const facts = [[p.duration, p.country].filter(Boolean).join(", "), `Départ Casablanca${p.price > 0 ? `, dès ${money(p.price)}` : ""}`]
    .filter(Boolean)
    .map(sentence)
    .join(" ");
  const steps = p.days.length > 1 ? sentence(`Étapes : ${p.days.slice(1, 4).map((x) => x.title).join(", ")}`) : "";
  const lead = p.lead ? sentence(p.lead) : "";
  // Le prix et le départ d'abord garantis, puis l'accroche devant et les étapes derrière s'ils tiennent.
  let out = facts;
  if (lead && `${lead} ${out}`.length <= 160) out = `${lead} ${out}`;
  if (steps && `${out} ${steps}`.length <= 160) out = `${out} ${steps}`;
  // Longueurs calculées sur le texte réel, puis le prix devient la variable {prix} (même rendu).
  out = metaText(out, 160);
  return p.price > 0 ? out.replace(`, dès ${money(p.price)}.`, `, dès ${token("prix")}.`) : out;
}

function destinationDefaults(d: DestinationInfo, agency: Record<string, any>, today: string): SeoFields {
  // Année et prix « dès » en variables ({annee}, {prix}) : mêmes valeurs, résolues au rendu.
  const where = inPlace(d.name);
  const price = d.minPrice > 0 ? "prix dès {prix}, " : "";
  const titles = d.packages.map((p) => p.title);
  const upcoming = d.departures.filter((x) => x.start >= today && !x.closed).slice(0, 4);
  const intro = [
    `Asfari Voyage organise vos voyages ${where} au départ de Casablanca : ${titles.length > 1 ? `${titles.length} circuits au programme` : "un circuit au programme"} (${titles.slice(0, 3).join(", ")}${titles.length > 3 ? "…" : ""}), avec vols et hôtels inclus et un conseiller dédié du devis au retour.`,
    [
      upcoming.length ? `Prochains départs : ${upcoming.map((x) => dateFr(x.start)).join(", ")}.` : "Dates de départ communiquées sur demande par nos conseillers.",
      d.minPrice > 0 ? "Prix à partir de {prix} par personne, règlement possible en plusieurs fois." : "Règlement possible en plusieurs fois.",
    ].join(" "),
  ];
  const deposit = Number(agency.depositPercent) || 0;
  const balanceDays = Number(agency.balanceDaysBeforeDeparture) || 0;
  const faq: FaqItem[] = [];
  if (d.minPrice > 0) {
    faq.push({
      q: `Quel est le prix d'un voyage organisé ${where} ?`,
      a: `Nos voyages ${where} sont proposés à partir de {prix} par personne au départ de Casablanca. Le prix exact dépend de la date de départ et de la formule d'hôtel choisie.`,
    });
  }
  faq.push({
    q: `Quelles sont les prochaines dates de départ ${where} ?`,
    a: upcoming.length
      ? `Prochains départs depuis Casablanca : ${upcoming.map((x) => `${dateFr(x.start)}${x.price > 0 ? ` (${money(x.price)})` : ""}`).join(", ")}.`
      : "Les dates sont communiquées sur demande : contactez nos conseillers pour un devis.",
  });
  faq.push({ q: `Faut-il un visa pour un voyage ${where} avec un passeport marocain ?`, a: VISA_SENTENCE });
  faq.push({
    q: "Peut-on payer en plusieurs fois ?",
    a:
      deposit > 0 && deposit < 100
        ? `Oui : un acompte de ${deposit} % à la réservation, puis le solde${balanceDays > 0 ? ` au plus tard ${balanceDays} jours avant le départ` : " avant le départ"}.`
        : "Oui : un acompte à la réservation, puis le solde avant le départ.",
  });
  const included = d.packages.find((p) => p.included.length)?.included || [];
  if (included.length) {
    faq.push({ q: "Que comprend le prix ?", a: sentence(`${included.slice(0, 6).join(", ")}`) });
  }
  const name = d.name.toLowerCase();
  return {
    title: `Voyage organisé ${d.name} au départ du Maroc ({annee})`,
    description: `Circuits et séjours ${where} au départ de Casablanca : départs {annee}, ${price}vols et hôtels inclus, paiement en plusieurs fois.`,
    h1: `Voyage organisé ${d.name} au départ du Maroc`,
    intro: intro.join("\n\n"),
    faq,
    keywords: [`voyage organisé ${name}`, `voyage ${name} depuis le maroc`, `circuit ${name}`],
    noindex: false,
  };
}

/** Catalogue + surcharges → pages SEO (valeurs par défaut, effectives, titre complet). */
export function buildModel(input: CatalogInput): SeoModel {
  const { today, agency } = input;
  const year = Number(today.slice(0, 4));
  const comingSoon = !!agency.comingSoon;
  const packages = input.products.filter((d) => isPublicPackage(d, today)).map(packageSeo);
  const pkgById = new Map(packages.map((p) => [p.id, p]));
  const departures = input.departures.filter((d) => pkgById.has(d.packageId));
  const depsByPkg = new Map<string, Departure[]>();
  for (const d of departures) depsByPkg.set(d.packageId, [...(depsByPkg.get(d.packageId) || []), d]);
  const omra = omraInfo(input.products, today);

  // Destinations : visibles, hors Omra, avec au moins un package publié rattaché.
  const destDocs = input.destinations.filter((d) => !HIDDEN_STATUSES.includes(String(d.status ?? "")) && String(d.name || "").trim() && !isOmraDestination(d));
  const destIds = new Set(input.destinations.map((d) => d.$id));
  const seenPaths = new Set<string>();
  const destinations: DestinationInfo[] = [];
  for (const doc of destDocs) {
    const name = String(doc.name).trim();
    const path = destinationPath(name);
    if (path === "/voyages-organises/" || seenPaths.has(path)) continue;
    const pkgs = packages.filter((p) =>
      p.destinationId && destIds.has(p.destinationId) ? p.destinationId === doc.$id : !!p.country && norm(p.country) === norm(name),
    );
    if (!pkgs.length) continue;
    seenPaths.add(path);
    const deps = pkgs.flatMap((p) => depsByPkg.get(p.id) || []).sort((a, b) => a.start.localeCompare(b.start));
    const prices = pkgs.map((p) => p.price).filter((n) => n > 0);
    const image = /^https?:\/\/|^\//.test(String(doc.emoji || "")) ? String(doc.emoji) : String(doc.image || pkgs.find((p) => p.image)?.image || "");
    destinations.push({
      id: doc.$id,
      name,
      path,
      image,
      updatedAt: [String(doc.$updatedAt || ""), ...pkgs.map((p) => p.updatedAt)].sort().pop() || "",
      packages: pkgs,
      departures: deps,
      minPrice: prices.length ? Math.min(...prices) : 0,
    });
  }

  const allDepsYear = displayYear(departures, today);
  const omraYear = omra?.year ?? year;
  const latest = (...dates: (string | null | undefined)[]) => dates.filter(Boolean).map(String).sort().pop() || null;
  const catalogUpdated = latest(...packages.map((p) => p.updatedAt), ...destinations.map((d) => d.updatedAt));
  const noindexAll = comingSoon; // « Bientôt en ligne » : seul / reste indexable

  const raw: Omit<SeoPage, "override" | "effective" | "rendered" | "custom" | "fullTitle" | "updatedAt" | "updatedBy">[] = [];
  // Faits du catalogue de chaque page → valeurs de ses variables ({prix}, {dates}…).
  const prices = packages.map((p) => p.price).filter((n) => n > 0);
  const catalogFacts = (kind: PageKind) =>
    makeFacts(kind, { price: prices.length ? Math.min(...prices) : 0, departures, today, year: allDepsYear, count: packages.length });
  raw.push({
    key: "home", type: "static", kind: "home", vars: catalogFacts("home"), path: "/", entityId: null, label: "Accueil", image: DEFAULT_IMAGE,
    lastmod: catalogUpdated, priority: "1.0", changefreq: "daily",
    defaults: {
      ...empty(),
      title: "Agence de voyage à Casablanca : voyages organisés, circuits et Omra",
      // DEFAULT_DESCRIPTION du site fait 168 caractères : version ≤ 160.
      description: "Agence de voyages à Casablanca : voyages organisés, circuits, séjours et Omra au départ du Maroc. Dates fixes, prix détaillés, règlement en plusieurs fois.",
      h1: "Agence de voyages — Casablanca", // hero_eyebrow du site
      intro: DEFAULT_DESCRIPTION,
      keywords: ["agence de voyage casablanca", "voyage organisé", "omra"],
    },
  });
  raw.push({
    key: "search", type: "static", kind: "search", vars: catalogFacts("search"), path: "/search", entityId: null, label: "Tous les voyages", image: DEFAULT_IMAGE,
    lastmod: catalogUpdated, priority: "0.9", changefreq: "daily",
    defaults: {
      ...empty(),
      title: "Voyages organisés au départ du Maroc : circuits et séjours {annee}",
      // search_meta_desc du site raccourci à 160 caractères.
      description: "Tous nos circuits et séjours au départ de Casablanca : dates fixes, formules d'hôtels, prix détaillés et places restantes. Règlement en plusieurs fois.",
      h1: "Voyages organisés au départ du Maroc",
      intro: "Tous nos circuits et séjours au départ de Casablanca : dates fixes, formules d'hôtels, prix détaillés et places restantes.",
      keywords: ["voyage organisé maroc", "voyage organisé départ casablanca", "circuit"],
      noindex: noindexAll,
    },
  });
  {
    // Longueur vérifiée sur le texte réel ; année et prix en variables ({annee}, {prix}).
    const base = "Omra {annee} avec Asfari Omra : Makkah et Madinah, vols, hôtels proches du Haram, accompagnement et assistance pendant tout le voyage.";
    const real = base.replace("{annee}", String(omraYear));
    const fits = !!omra && omra.minPrice > 0 && `${real} Dès ${money(omra.minPrice)}.`.length <= 160;
    raw.push({
      key: "omra", type: "static", kind: "omra", path: "/omra", entityId: null, label: "Omra", image: OMRA_IMAGE,
      vars: makeFacts("omra", { price: omra?.minPrice, departures: (omra?.starts || []).map((start) => ({ start })), today, year: omraYear, duration: omra?.duration }),
      lastmod: omra?.updatedAt || null, priority: "0.8", changefreq: "weekly",
      defaults: {
        ...empty(),
        title: "Omra {annee} : prix et programmes au départ de Casablanca",
        description: fits ? `${base} Dès {prix}.` : base,
        h1: "Omra {annee}",
        intro: "Makkah et Madinah, préparées avec le soin qu'exige le voyage d'une vie : vols, hôtels, transferts et accompagnement.",
        keywords: ["omra {annee}", "prix omra", "omra casablanca"],
        noindex: noindexAll,
      },
    });
  }
  raw.push({
    key: "contact", type: "static", kind: "contact", vars: makeFacts("contact", { today, year }), path: "/contact", entityId: null, label: "Contact", image: DEFAULT_IMAGE,
    lastmod: null, priority: "0.5", changefreq: "monthly",
    defaults: {
      ...empty(),
      title: "Contactez notre agence de voyage à Casablanca",
      // Texte du pré-rendu raccourci (168 caractères avec l'adresse complète) : ≤ 160.
      description: "Devis précis sous 24 h ouvrées, départs de Casablanca, règlement en plusieurs fois. Agence : Offices Center B, N° 402 Bd Mohammed V, Casablanca.",
      h1: "Contact",
      intro: "Devis précis sous 24 h ouvrées — départs de Casablanca, règlement en plusieurs fois.",
      keywords: ["agence de voyage casablanca", "contact agence de voyage"],
      noindex: noindexAll,
    },
  });
  for (const p of packages) {
    const deps = depsByPkg.get(p.id) || [];
    const dest = destinations.find((d) => d.packages.some((x) => x.id === p.id));
    raw.push({
      key: `package:${p.id}`, type: "package", kind: "package", path: p.path, entityId: p.id, label: p.title, image: p.image || DEFAULT_IMAGE,
      vars: makeFacts("package", {
        price: p.price, departures: deps, today, year: displayYear(deps, today), duration: p.duration, destination: dest?.name || p.country, country: p.country,
      }),
      lastmod: p.updatedAt || null, priority: "0.8", changefreq: "weekly",
      defaults: {
        ...empty(),
        title: packageTitle(p),
        description: packageDescription(p),
        h1: p.title,
        intro: p.lead,
        keywords: [p.country ? `voyage organisé ${p.country.toLowerCase()}` : "voyage organisé", p.title.toLowerCase()],
        noindex: noindexAll,
      },
    });
  }
  for (const d of destinations) {
    raw.push({
      key: `destination:${d.id}`, type: "destination", kind: "destination", path: d.path, entityId: d.id, label: d.name, image: d.image || DEFAULT_IMAGE,
      vars: makeFacts("destination", {
        price: d.minPrice, departures: d.departures, today, year: displayYear(d.departures, today), destination: d.name, count: d.packages.length,
      }),
      lastmod: d.updatedAt || null, priority: "0.8", changefreq: "weekly",
      defaults: { ...destinationDefaults(d, agency, today), noindex: noindexAll },
    });
  }

  const pages: SeoPage[] = raw.map((p) => {
    const ov = input.overrides.get(p.key) || null;
    const override = ov && Object.keys(compactFields(ov.fields)).length ? compactFields(ov.fields) : null;
    const effective = mergeFields(p.defaults, override);
    // Défauts résolus d'abord : repli d'un champ personnalisé devenu vide (variable sans valeur).
    const renderedDefaults = resolveFields(p.defaults, p.vars.values);
    const rendered = override ? resolveFields(effective, p.vars.values, renderedDefaults) : renderedDefaults;
    const custom = override ? FIELD_NAMES.filter((n) => !isEmptyValue(override[n]) && !sameValue(rendered[n], renderedDefaults[n])) : [];
    return {
      ...p,
      override,
      effective,
      rendered,
      custom,
      fullTitle: fullTitleOf(rendered.title),
      updatedAt: ov?.updatedAt ?? null,
      updatedBy: ov?.updatedBy ?? null,
      lastmod: latest(p.lastmod, ov?.updatedAt),
    };
  });
  return {
    today,
    year,
    comingSoon,
    agency,
    packages,
    destinations,
    omra,
    departures,
    depsByPkg,
    pages,
    byKey: new Map(pages.map((p) => [p.key, p])),
  };
}

/* ── Contrôles ──────────────────────────────────────────────────────── */

export interface Check {
  level: "ok" | "warn" | "error";
  message: string;
}

const STOPWORDS = new Set(["de", "du", "des", "la", "le", "les", "en", "au", "aux", "a", "et", "pour", "un", "une", "d", "l", "depuis", "avec"]);
const tokens = (s: string) =>
  norm(s)
    .split(" ")
    .filter((w) => w && !STOPWORDS.has(w))
    .map((w) => w.replace(/(s|x)$/, ""));

/** Tous les mots significatifs du mot-clé sont-ils dans le texte (pluriel/accents ignorés) ? */
export function containsKeyword(text: string, keyword: string): boolean {
  const have = new Set(tokens(text));
  const want = tokens(keyword);
  return want.length > 0 && want.every((w) => have.has(w));
}

/** FAQ affichée par le site (et donc FAQPage) : toutes les pages gérées sauf Contact, si la FAQ publiée n'est pas vide. */
export function showsFaq(page: Pick<SeoPage, "key" | "rendered">): boolean {
  return page.key !== "contact" && page.rendered.faq.length > 0;
}

/** Contrôles sur le texte PUBLIÉ (variables résolues), plus l'usage des variables dans la surcharge. */
export function pageChecks(page: SeoPage, all: SeoPage[], year: number, comingSoon = false): Check[] {
  const f = page.rendered;
  const out: Check[] = [];
  const t = page.fullTitle.length;
  if (!f.title) out.push({ level: "error", message: "Titre vide." });
  else if (t < 30) out.push({ level: "warn", message: `Titre court (${t} caractères, viser 30 à 65).` });
  else if (t > MAX_FULL_TITLE) out.push({ level: "warn", message: `Titre long (${t} caractères) : risque d'être tronqué par Google (viser 30 à 65).` });
  else out.push({ level: "ok", message: `Longueur du titre correcte (${t} caractères).` });

  const dl = f.description.length;
  if (!dl) out.push({ level: "error", message: "Description vide." });
  else if (dl > 160) out.push({ level: "error", message: `Description trop longue (${dl} caractères, maximum 160).` });
  else if (dl < 70) out.push({ level: "warn", message: `Description courte (${dl} caractères, viser 70 à 160).` });
  else out.push({ level: "ok", message: `Longueur de la description correcte (${dl} caractères).` });

  const main = f.keywords[0];
  if (!main) out.push({ level: "warn", message: "Aucun mot-clé principal défini." });
  else {
    const inTitle = containsKeyword(f.title, main);
    const inDesc = containsKeyword(f.description, main);
    // Le titre compte le plus ; la description seule ne suffit pas, l'inverse si.
    if (inTitle) out.push({ level: "ok", message: `Mot-clé principal « ${main} » présent dans le titre${inDesc ? " et la description" : ""}.` });
    else out.push({ level: "warn", message: `Mot-clé principal « ${main} » absent du titre${inDesc ? "" : " et de la description"}.` });
  }

  const years = [f.title, f.description, f.h1].join(" ").match(/\b20\d{2}\b/g) || [];
  const stale = years.map(Number).filter((y) => y < year);
  if (stale.length) out.push({ level: "warn", message: `Année dépassée (${[...new Set(stale)].join(", ")}) dans le titre, la description ou le H1.` });
  else if (years.length) out.push({ level: "ok", message: "Année à jour." });

  const dup = all.filter((p) => p.key !== page.key && p.fullTitle.toLowerCase() === page.fullTitle.toLowerCase());
  if (dup.length) out.push({ level: "error", message: `Titre identique à : ${dup.map((p) => p.label).join(", ")}.` });
  const dupDesc = all.filter((p) => p.key !== page.key && f.description && p.rendered.description === f.description);
  if (dupDesc.length) out.push({ level: "warn", message: `Description identique à : ${dupDesc.map((p) => p.label).join(", ")}.` });

  if (f.noindex) {
    out.push({
      level: "warn",
      message: comingSoon && page.key !== "home" && !page.override?.noindex
        ? "Non indexée : mode « Bientôt en ligne » activé (Paramètres → Agence)."
        : "Page exclue de Google (noindex).",
    });
  }
  if (!f.h1) out.push({ level: "warn", message: "H1 vide." });
  if (page.type === "destination") {
    if (!f.faq.length) out.push({ level: "warn", message: "Pas de FAQ sur cette page destination." });
    if (!f.intro) out.push({ level: "warn", message: "Pas d'introduction sur cette page destination." });
  }

  const ov = page.override || {};
  const unknown = unknownVariables(ov, page.vars.values);
  if (unknown.length) {
    out.push({ level: "error", message: `Variable inconnue sur cette page : ${unknown.map(token).join(", ")} — la phrase qui la contient n'est pas publiée.` });
  }
  const empty = emptyVariables(ov, page.vars.values);
  if (empty.length) {
    out.push({
      level: "warn",
      message: `Variable sans valeur aujourd'hui : ${empty.map(token).join(", ")} — la phrase concernée est retirée du texte publié (ou la valeur par défaut est utilisée).`,
    });
  }
  const hard = hardcodedFacts(ov);
  if (hard.length) {
    out.push({
      level: "warn",
      message: `Prix ou date écrits en dur (${hard.slice(0, 4).map((h) => `« ${h} »`).join(", ")}) : utilisez {prix}, {prochain_depart} ou {dates} pour suivre le catalogue.`,
    });
  }
  return out;
}

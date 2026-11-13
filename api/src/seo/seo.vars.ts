/**
 * Variables des textes SEO — résolues à chaque rendu depuis le catalogue,
 * pour qu'un texte enregistré (surcharge de l'équipe, proposition de l'agent)
 * ne fige jamais un prix ou une date.
 *
 *  | variable            | valeur (exemple)               | pages                                  |
 *  |---------------------|--------------------------------|----------------------------------------|
 *  | `{prix}`            | « 6 990 DH » (à partir de)     | voyage, destination, omra, accueil, recherche |
 *  | `{prochain_depart}` | « 5 novembre 2027 »            | voyage, destination, omra, accueil, recherche |
 *  | `{dates}`           | « 5 et 12 novembre 2027 »      | voyage, destination, omra, accueil, recherche |
 *  | `{nb_departs}`      | « 2 »                          | voyage, destination, omra, accueil, recherche |
 *  | `{duree}`           | « 8 jours / 7 nuits »          | voyage, omra                           |
 *  | `{destination}`     | « Thaïlande »                  | voyage, destination                    |
 *  | `{pays}`            | « Thaïlande »                  | voyage                                 |
 *  | `{annee}`           | « 2027 »                       | toutes                                 |
 *  | `{nb_voyages}`      | « 3 »                          | destination, accueil, recherche        |
 *
 * Départs pris en compte : à venir et ouverts (non complets), triés ; `{dates}`
 * = les 3 premiers au plus. `{annee}` : année du prochain départ (complet ou
 * non), sinon l'année en cours ; Omra : année du programme.
 *
 * Variable sans valeur aujourd'hui (aucun départ à venir, prix inconnu…) : la
 * PHRASE qui la contient est retirée (description, intro, réponses de FAQ) ;
 * un champ d'une seule phrase (titre, H1, question, mot-clé) qui n'a plus de
 * sens revient à la valeur par défaut de la page (questions : retirées avec
 * leur réponse). Un repli neutre (« prix sur demande ») aurait produit des
 * phrases bancales (« dès prix sur demande ») : retirer est toujours propre.
 * Une variable inconnue de la page est traitée comme sans valeur : jamais de
 * `{…}` ni de « undefined » dans un texte publié.
 *
 * Module sans dépendance d'exécution (types seulement) : utilisé par seo.core.
 */
import type { PartialFields, SeoFields } from "./seo.core";

export const VAR_NAMES = ["prix", "prochain_depart", "dates", "nb_departs", "duree", "destination", "pays", "annee", "nb_voyages"] as const;
export type VarName = (typeof VAR_NAMES)[number];

/** Type de page pour les variables (les pages fixes sont distinguées). */
export type PageKind = "home" | "search" | "omra" | "contact" | "package" | "destination";

const CATALOG: PageKind[] = ["package", "destination", "omra", "home", "search"];

export const SEO_VARIABLES: Record<VarName, { label: string; example: string; kinds: PageKind[] }> = {
  prix: { label: "Prix « à partir de » réel", example: "6 990 DH", kinds: CATALOG },
  prochain_depart: { label: "Date du prochain départ", example: "5 novembre 2027", kinds: CATALOG },
  dates: { label: "Les 2 ou 3 prochaines dates", example: "5 et 12 novembre 2027", kinds: CATALOG },
  nb_departs: { label: "Nombre de départs à venir", example: "2", kinds: CATALOG },
  duree: { label: "Durée du voyage", example: "8 jours / 7 nuits", kinds: ["package", "omra"] },
  destination: { label: "Nom de la destination", example: "Thaïlande", kinds: ["package", "destination"] },
  pays: { label: "Pays du voyage", example: "Thaïlande", kinds: ["package"] },
  annee: { label: "Année du prochain départ (sinon l'année en cours)", example: "2027", kinds: [...CATALOG, "contact"] },
  nb_voyages: { label: "Nombre de voyages publiés", example: "3", kinds: ["destination", "home", "search"] },
};

export const token = (name: string) => `{${name}}`;

/** Variables d'un type de page, dans l'ordre de la documentation. */
export const variablesFor = (kind: PageKind): VarName[] => VAR_NAMES.filter((n) => SEO_VARIABLES[n].kinds.includes(kind));

/** Valeurs du jour : clé présente = variable disponible sur la page ; null = sans valeur aujourd'hui. */
export type VarValues = Partial<Record<VarName, string | null>>;

export interface VarFacts {
  values: VarValues;
  /** Prix « à partir de » (0 = inconnu) : conversion des montants écrits en dur. */
  price: number;
  /** Départs à venir (AAAA-MM-JJ), complets compris : une date du catalogue. */
  starts: string[];
  /** Départs à venir ouverts (AAAA-MM-JJ), triés : `{prochain_depart}`, `{dates}`. */
  open: string[];
}

/* ── Formats ────────────────────────────────────────────────────────── */

/** Montant lisible : « 13 900 DH » (même format que le site). */
export const money = (n: number) => `${Number(n).toLocaleString("fr-FR").replace(/[  ]/g, " ")} DH`;

const MONTHS = ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre"];

/** « 5 novembre 2027 » (même texte que toLocaleDateString fr-FR). */
export function dateLong(iso: string): string {
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number);
  return `${d} ${MONTHS[m - 1]} ${y}`;
}

/** « 5 et 12 novembre 2027 », « 28 novembre et 5 décembre 2027 », « 20 décembre 2026 et 10 janvier 2027 ». */
export function dateList(isos: string[]): string {
  const parts = isos.map((iso, i) => {
    const [y, m, d] = iso.slice(0, 10).split("-").map(Number);
    const next = isos[i + 1]?.slice(0, 10).split("-").map(Number);
    const sameYear = next && next[0] === y;
    const sameMonth = sameYear && next[1] === m;
    return sameMonth ? String(d) : sameYear ? `${d} ${MONTHS[m - 1]}` : `${d} ${MONTHS[m - 1]} ${y}`;
  });
  return parts.length > 1 ? `${parts.slice(0, -1).join(", ")} et ${parts[parts.length - 1]}` : parts[0] || "";
}

/** Faits du catalogue d'une page → valeurs de ses variables. */
export function makeFacts(
  kind: PageKind,
  f: { price?: number; departures?: { start: string; closed?: boolean }[]; today: string; year: number; duration?: string; destination?: string; country?: string; count?: number },
): VarFacts {
  const upcoming = (f.departures || []).map((d) => ({ start: String(d.start || "").slice(0, 10), closed: !!d.closed })).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d.start) && d.start >= f.today);
  const starts = [...new Set(upcoming.map((d) => d.start))].sort();
  const open = [...new Set(upcoming.filter((d) => !d.closed).map((d) => d.start))].sort();
  const price = Number(f.price) > 0 ? Number(f.price) : 0;
  const all: Record<VarName, string | null> = {
    prix: price ? money(price) : null,
    prochain_depart: open[0] ? dateLong(open[0]) : null,
    dates: open.length ? dateList(open.slice(0, 3)) : null,
    nb_departs: open.length ? String(open.length) : null,
    duree: String(f.duration || "").trim() || null,
    destination: String(f.destination || "").trim() || null,
    pays: String(f.country || "").trim() || null,
    annee: String(f.year),
    nb_voyages: Number(f.count) > 0 ? String(f.count) : null,
  };
  const values: VarValues = {};
  for (const name of variablesFor(kind)) values[name] = all[name];
  return { values, price, starts, open };
}

/* ── Résolution ─────────────────────────────────────────────────────── */

const TOKEN = /\{([a-z_]+)\}/gi;
const SENTENCE_END = /(?<=[.!?…])\s+/;

/** Noms des variables d'un texte (dans l'ordre, sans doublon). */
export function variablesIn(text: string): string[] {
  return [...new Set([...String(text || "").matchAll(TOKEN)].map((m) => m[1]))];
}

/** Texte → texte rempli, ou null si une variable n'a pas de valeur (ou est inconnue). */
function fill(text: string, values: VarValues): string | null {
  let missing = false;
  const out = text.replace(TOKEN, (_, name: string) => {
    const v = (values as Record<string, string | null | undefined>)[name];
    if (typeof v !== "string" || !v) missing = true;
    return v || "";
  });
  return missing ? null : out;
}

/** Plusieurs phrases : celles dont une variable est sans valeur sont retirées. */
export function resolveSentences(text: string, values: VarValues): string {
  return String(text || "")
    .split(SENTENCE_END)
    .map((s) => (s.trim() ? fill(s.trim(), values) : null))
    .filter((s): s is string => !!s)
    .join(" ");
}

const resolveIntro = (text: string, values: VarValues) =>
  String(text || "")
    .split(/\n\s*\n/)
    .map((p) => resolveSentences(p, values))
    .filter(Boolean)
    .join("\n\n");

/**
 * Champs bruts (avec variables) → champs publiés. `fallback` : champs par
 * défaut DÉJÀ résolus, repris pour un champ devenu vide (null pour résoudre
 * les valeurs par défaut elles-mêmes).
 */
export function resolveFields(raw: SeoFields, values: VarValues, fallback: SeoFields | null = null): SeoFields {
  const single = (s: string, fb: string | undefined) => (s ? (fill(s, values) ?? fb ?? "") : "");
  const faq = raw.faq
    .map(({ q, a }) => ({ q: fill(q, values), a: resolveSentences(a, values) }))
    .filter((x): x is { q: string; a: string } => !!x.q && !!x.a);
  const keywords = raw.keywords.map((k) => fill(k, values)).filter((k): k is string => !!k);
  return {
    title: single(raw.title, fallback?.title),
    description: raw.description ? resolveSentences(raw.description, values) || fallback?.description || "" : "",
    h1: single(raw.h1, fallback?.h1),
    intro: raw.intro ? resolveIntro(raw.intro, values) || fallback?.intro || "" : "",
    faq: raw.faq.length && !faq.length ? [...(fallback?.faq || [])] : faq,
    keywords: raw.keywords.length && !keywords.length ? [...(fallback?.keywords || [])] : keywords,
    noindex: raw.noindex,
  };
}

/** Tous les textes d'une surcharge (sans noindex). */
function texts(fields: PartialFields): string[] {
  return [fields.title, fields.description, fields.h1, fields.intro, ...(fields.faq || []).flatMap((x) => [x.q, x.a]), ...(fields.keywords || [])].filter(
    (s): s is string => typeof s === "string" && !!s,
  );
}

/** Variables utilisées qui n'existent pas sur ce type de page (faute de frappe, autre type). */
export function unknownVariables(fields: PartialFields, values: VarValues): string[] {
  return [...new Set(texts(fields).flatMap(variablesIn))].filter((n) => !(n in values));
}

/** Variables connues de la page mais sans valeur aujourd'hui. */
export function emptyVariables(fields: PartialFields, values: VarValues): string[] {
  return [...new Set(texts(fields).flatMap(variablesIn))].filter((n) => n in values && !(values as Record<string, unknown>)[n]);
}

/* ── Chiffres écrits en dur → variables ─────────────────────────────── */

const MONTH_RE = "janvier|février|fevrier|mars|avril|mai|juin|juillet|août|aout|septembre|octobre|novembre|décembre|decembre";
const SEP = "(?:\\s*,\\s*|\\s+et\\s+)";
const DAY = "\\d{1,2}(?:er)?";
/** Groupe « 5, 12 et 19 novembre (2027) », puis d'autres groupes séparés par « , » ou « et ». */
const GROUP = `(?:${DAY}${SEP})*${DAY}\\s+(?:${MONTH_RE})(?:\\s+\\d{4})?`;
const DATE_RUN = new RegExp(`(?<![\\d\\p{L}])${GROUP}(?:${SEP}${GROUP})*(?![\\d\\p{L}])`, "giu");
const NUMERIC_DATE = /(?<!\d)(\d{1,2})\/(\d{1,2})\/(\d{4})(?!\d)/g;
/** Séparateurs de milliers : espace, espace insécable, espace fine insécable, point. */
const THOUSANDS = /[   .]/g;
const AMOUNT = /(?<![\d{])(\d{1,3}(?:[   .]\d{3})+|\d{3,})\s?(?:DH|dirhams?|MAD)(?![\p{L}])/giu;

const unaccent = (s: string) => s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
const monthIndex = (m: string) => MONTHS.findIndex((x) => unaccent(x) === unaccent(m)) + 1;
const pad = (n: number) => String(n).padStart(2, "0");

/** Dates (AAAA-MM-JJ) d'une suite « 5 et 12 novembre 2027 » ; null sans année (date incomplète). */
export function parseDateRun(run: string): string[] | null {
  const out: { d: number; m: number; y: number }[] = [];
  let pending: number[] = [];
  // Année d'abord : « 2027 » ne doit pas être lu comme les jours « 20 » et « 27 ».
  const re = new RegExp(`(\\d{4})|(\\d{1,2})(?:er)?|(${MONTH_RE})`, "giu");
  for (const m of run.matchAll(re)) {
    if (m[1]) {
      for (const x of out) if (!x.y) x.y = Number(m[1]);
    } else if (m[3]) {
      const month = monthIndex(m[3]);
      for (const d of pending) out.push({ d, m: month, y: 0 });
      pending = [];
    } else if (m[2]) pending.push(Number(m[2]));
  }
  if (!out.length || out.some((x) => !x.y) || pending.length) return null;
  return out.map((x) => `${x.y}-${pad(x.m)}-${pad(x.d)}`);
}

const same = (a: string[], b: string[]) => a.length === b.length && a.every((x, i) => x === b[i]);
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Un texte (une phrase, un paragraphe, une réponse) : prix exact → `{prix}`,
 * date exacte du prochain départ → `{prochain_depart}`, liste exacte des
 * prochaines dates → `{dates}`, durée exacte → `{duree}`. Sans ambiguïté
 * seulement : si le texte cite une autre date du catalogue (liste partielle,
 * date d'un départ précis avec son prix…), il est laissé tel quel — une
 * conversion partielle se lirait mal quand les dates changent.
 */
export function convertText(text: string, facts: VarFacts): string {
  if (!text) return text;
  const { values, open, starts, price } = facts;
  const catalog = new Set(starts);
  const k = Math.min(3, open.length);
  let ambiguous = false;
  const replaceDates = (s: string) =>
    s.replace(DATE_RUN, (run) => {
      const isos = parseDateRun(run);
      if (!isos) return run;
      if (values.prochain_depart && isos.length === 1 && isos[0] === open[0]) return token("prochain_depart");
      if (values.dates && isos.length >= 2 && same(isos, open.slice(0, k))) return token("dates");
      if (isos.some((d) => catalog.has(d))) ambiguous = true;
      return run;
    });
  let out = replaceDates(text);
  for (const m of text.matchAll(NUMERIC_DATE)) {
    if (catalog.has(`${m[3]}-${pad(Number(m[2]))}-${pad(Number(m[1]))}`)) ambiguous = true;
  }
  if (ambiguous) return text;
  if (values.prix && price > 0) {
    out = out.replace(AMOUNT, (whole, amount: string) => (Number(amount.replace(THOUSANDS, "")) === price ? token("prix") : whole));
  }
  if (values.duree && /\d/.test(values.duree) && values.duree.length >= 4) {
    out = out.replace(new RegExp(escapeRe(values.duree), "gi"), token("duree"));
  }
  return out;
}

const convertIntro = (text: string, facts: VarFacts) =>
  text
    .split(/\n\s*\n/)
    .map((p) => convertText(p, facts))
    .join("\n\n");

/** Même conversion sur tous les textes de champs (mots-clés et noindex inchangés). */
export function convertFields<T extends PartialFields>(fields: T, facts: VarFacts): T {
  if (!fields || typeof fields !== "object") return fields;
  const out: PartialFields = { ...fields };
  for (const k of ["title", "description", "h1"] as const) if (typeof out[k] === "string") out[k] = convertText(out[k]!, facts);
  if (typeof out.intro === "string") out.intro = convertIntro(out.intro, facts);
  if (Array.isArray(out.faq)) out.faq = out.faq.map((x) => ({ q: convertText(String(x?.q ?? ""), facts), a: convertText(String(x?.a ?? ""), facts) }));
  return out as T;
}

/** Prix et dates écrits en dur dans des champs (contrôle « utilisez une variable »). */
export function hardcodedFacts(fields: PartialFields): string[] {
  const found = new Set<string>();
  const list = [fields.title, fields.description, fields.h1, fields.intro, ...(fields.faq || []).flatMap((x) => [x.q, x.a])];
  for (const s of list) {
    if (typeof s !== "string") continue;
    for (const m of s.matchAll(AMOUNT)) found.add(m[0].replace(/\s+/g, " "));
    for (const m of s.matchAll(DATE_RUN)) if (parseDateRun(m[0])) found.add(m[0].replace(/\s+/g, " "));
    for (const m of s.matchAll(NUMERIC_DATE)) found.add(m[0]);
  }
  return [...found];
}

/** Liste lisible pour le prompt de l'agent : variables par type de page. */
export function variablesPromptList(): string {
  const kinds: [PageKind, string][] = [
    ["package", "fiche voyage (package:…)"],
    ["destination", "destination (destination:…)"],
    ["omra", "omra"],
    ["home", "accueil (home)"],
    ["search", "recherche (search)"],
    ["contact", "contact"],
  ];
  const doc = VAR_NAMES.map((n) => `  ${token(n)} : ${SEO_VARIABLES[n].label} (ex. « ${SEO_VARIABLES[n].example} »)`).join("\n");
  const per = kinds.map(([k, label]) => `  - ${label} : ${variablesFor(k).map(token).join(", ")}`).join("\n");
  return `${doc}\nDisponibles par page :\n${per}`;
}

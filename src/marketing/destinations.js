// Pages destination du site public (/voyages-organises/<slug>) : quelles
// destinations ont une page, quels voyages y sont rattachés, et les textes
// SEO par défaut quand l'API ne les fournit pas (GET /v1/seo/pages absent).
// Portage des règles de l'API (api/src/seo/seo.core.ts : buildModel,
// destinationDefaults, inPlace, displayYear) : module pur, sans navigateur.
import { isPubliclyVisible, isSiteDoc } from "../services/siteDocs";
import { parseDDMM } from "./dates";
import { slugify } from "./seo";

export const DESTINATION_BASE = "/voyages-organises";

/** /voyages-organises/<slug(nom)> */
export const destinationPath = (name) => `${DESTINATION_BASE}/${slugify(name)}`;

const VISA_SENTENCE = "Nos conseillers vous indiquent les formalités de visa à jour pour les passeports marocains.";
const HIDDEN_STATUSES = ["draft", "inactive"];

const parse = (raw) => {
  try {
    return (typeof raw === "string" ? JSON.parse(raw) : raw) || {};
  } catch {
    return {};
  }
};

/** Destination renseignée sur un package (`products.destinations` : la première si c'est une liste). */
export function packageDestinationId(doc) {
  const v = doc?.destinations;
  return String((Array.isArray(v) ? v[0] : v) ?? "");
}

/** Même nom, aux accents et à la casse près (« Thaïlande » = « thailande »). */
export const sameName = (a, b) => !!slugify(a) && slugify(a) === slugify(b);

/** La destination Omra (Arabie Saoudite) n'a pas de page destination : la page /omra existe déjà. */
export function isOmraDestination(dest) {
  const s = slugify(String(dest?.name || ""));
  return s === "arabie-saoudite" || s === "omra" || /omra|umrah?/i.test(String(dest?.listing || ""));
}

/** Package publié et visible aujourd'hui (pas un document de réglages du site). */
export const isPublicPackage = (doc, now = new Date()) => !isSiteDoc(doc) && isPubliclyVisible(doc, now);

/**
 * Packages publiés rattachés à une destination : par la destination
 * renseignée sur le package si elle existe (`knownIds` : ids des destinations
 * du CMS), sinon par le pays du package égal au nom de la destination.
 */
export function packagesForDestination(dest, products, now = new Date(), knownIds = null) {
  if (!dest) return [];
  return (products || []).filter((p) => {
    if (!isPublicPackage(p, now)) return false;
    const id = packageDestinationId(p);
    const known = id && (knownIds ? knownIds.has(id) : true);
    return known ? id === dest.$id : sameName(p.country, dest.name);
  });
}

/**
 * Destinations à proposer au visiteur (suggestions de la recherche de l'accueil) :
 * celles qui ont au moins un voyage publié, Omra comprise. Les autres mèneraient à « aucun résultat ».
 */
export function destinationsWithTrips(destinations, products, now = new Date()) {
  const knownIds = new Set((destinations || []).map((d) => d?.$id).filter(Boolean));
  return (destinations || []).filter(
    (d) => !HIDDEN_STATUSES.includes(String(d?.status ?? "")) && packagesForDestination(d, products, now, knownIds).length > 0
  );
}

const isUrl = (v) => typeof v === "string" && /^(https?:|\/)/.test(v);
const packageImage = (p) => {
  const d = parse(p.data);
  return d.heroBg || (d.gallery || [])[0]?.url || "";
};

/**
 * Destinations qui ont une page : statut ni brouillon ni inactif, au moins un
 * package publié rattaché, hors Omra, une seule par chemin. Triées par nom.
 */
export function destinationEntries(destinations, products, now = new Date()) {
  const knownIds = new Set((destinations || []).map((d) => d?.$id).filter(Boolean));
  const seen = new Set();
  const out = [];
  for (const d of destinations || []) {
    const name = String(d?.name || "").trim();
    if (!name || HIDDEN_STATUSES.includes(String(d.status ?? "")) || isOmraDestination(d)) continue;
    const slug = slugify(name);
    if (!slug || seen.has(slug)) continue;
    const packages = packagesForDestination(d, products, now, knownIds);
    if (!packages.length) continue;
    seen.add(slug);
    out.push({
      id: d.$id,
      name,
      slug,
      path: destinationPath(name),
      image: isUrl(d.emoji) ? d.emoji : String(d.image || packages.map(packageImage).find(Boolean) || ""),
      packages,
    });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name, "fr"));
}

/** Prix « 14 900 DH » (espaces ordinaires, comme l'API). */
export const formatDh = (n) => `${Number(n).toLocaleString("fr-FR").replace(/\s/g, " ")} DH`;

const pad = (n) => String(n).padStart(2, "0");
/** Date locale → AAAA-MM-JJ */
export const isoDay = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

/** Prochaines dates (objets Date) des « JJ/MM » d'un package, à partir de `now`. */
export function nextDepartureDates(departureDates, now = new Date()) {
  const floor = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return (departureDates || [])
    .map((d) => {
      const p = parseDDMM(d?.from);
      if (!p) return null;
      let when = new Date(now.getFullYear(), p.month - 1, p.day);
      if (when < floor) when = new Date(now.getFullYear() + 1, p.month - 1, p.day);
      return when;
    })
    .filter(Boolean)
    .sort((a, b) => a - b);
}

const PREP_A = new Set(["bali", "singapour", "istanbul", "dubai", "zanzibar", "maurice", "madere", "chypre", "cuba", "malte", "bangkok", "phuket", "londres", "paris", "rome", "barcelone", "madrid", "moscou", "tokyo", "abu-dhabi", "doha", "marrakech", "antalya", "bodrum", "bakou", "tbilissi", "kuala-lumpur", "hong-kong", "madagascar", "lisbonne", "prague", "vienne", "budapest", "amsterdam", "venise", "florence", "milan", "naples", "seville", "athenes", "le-caire", "louxor", "sharm-el-sheikh", "hurghada", "phu-quoc", "langkawi", "lombok", "java", "sumatra", "bora-bora", "tahiti", "la-reunion"]);
const PREP_AU = new Set(["kerala", "japon", "vietnam", "cambodge", "laos", "portugal", "bresil", "mexique", "kenya", "cap-vert", "qatar", "sri-lanka", "canada", "perou", "chili", "senegal", "maroc", "liban", "danemark", "royaume-uni", "nepal", "bhoutan", "costa-rica", "montenegro", "kazakhstan", "ouzbekistan", "azerbaidjan", "panama", "guatemala", "rajasthan", "kirghizistan", "pakistan", "bangladesh", "cameroun", "gabon", "ghana", "rwanda", "zimbabwe", "botswana", "mozambique", "luxembourg", "sultanat-d-oman", "myanmar", "tibet", "sinai"]);
const PREP_AUX = new Set(["maldives", "emirats", "emirats-arabes-unis", "philippines", "seychelles", "etats-unis", "pays-bas", "baleares", "canaries", "antilles", "bahamas", "comores", "cyclades"]);

/** « en Thaïlande », « à Bali », « au Kerala », « aux Maldives » (mêmes listes que l'API). */
export function inPlace(name) {
  const s = slugify(name);
  if (PREP_AUX.has(s)) return `aux ${name}`;
  if (PREP_AU.has(s)) return `au ${name}`;
  if (PREP_A.has(s)) return `à ${name}`;
  return `en ${name}`;
}

/** Année « vitrine » : celle du prochain départ, sinon l'année en cours. */
export function displayYear(departures, today) {
  const next = (departures || []).filter((d) => d.start >= today).sort((a, b) => a.start.localeCompare(b.start))[0];
  return Number((next?.start || today).slice(0, 4));
}

const dateFr = (iso) =>
  new Date(`${iso.slice(0, 10)}T00:00:00Z`).toLocaleDateString("fr-FR", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
const sentence = (s) => (/[.!?…]$/.test(s.trim()) ? s.trim() : `${s.trim()}.`);

/**
 * Faits du catalogue utilisés par les textes par défaut. `departures` : dates
 * réelles de l'API (/v1/departures/upcoming : { packageId, start, price, closed }) ;
 * à défaut, les dates « JJ/MM » des packages.
 */
export function destinationFacts(packages, { now = new Date(), departures = null } = {}) {
  const docs = packages || [];
  const ids = new Set(docs.map((p) => p.$id));
  const priceOf = (p) => Number(p.basePrice) || Number(parse(p.data).basePrice) || 0;
  const prices = docs.map(priceOf).filter((n) => n > 0);
  const deps = (
    departures?.length
      ? departures.filter((d) => ids.has(d.packageId)).map((d) => ({ start: String(d.start).slice(0, 10), price: Number(d.price) || 0, closed: !!d.closed }))
      : docs.flatMap((p) => nextDepartureDates(parse(p.data).departureDates, now).map((when) => ({ start: isoDay(when), price: priceOf(p), closed: false })))
  ).sort((a, b) => a.start.localeCompare(b.start));
  const included =
    docs
      .map((p) =>
        (parse(p.data).sections || [])
          .flatMap((s) => (/compren|inclu/i.test(s?.title || "") ? s.items || [] : []))
          .map((i) => i?.text)
          .filter(Boolean)
          .map(String)
      )
      .find((list) => list.length) || [];
  return {
    count: docs.length,
    titles: docs.map((p) => String(p.title || parse(p.data).destination || "Voyage")),
    minPrice: prices.length ? Math.min(...prices) : 0,
    departures: deps,
    included,
  };
}

/**
 * Champs SEO par défaut d'une page destination : mêmes formules que l'API
 * (destinationDefaults de api/src/seo/seo.core.ts). Prix et dates viennent du
 * catalogue ; aucune affirmation de visa.
 * @param {string} name
 * @param {object[]} packages documents `products` rattachés
 * @param {{ now?: Date, departures?: object[] | null, agency?: object }} [options]
 */
export function destinationDefaults(name, packages, { now = new Date(), departures = null, agency = {} } = {}) {
  const today = isoDay(now);
  const f = destinationFacts(packages, { now, departures });
  const year = displayYear(f.departures, today);
  const where = inPlace(name);
  const price = f.minPrice > 0 ? `prix dès ${formatDh(f.minPrice)}, ` : "";
  const upcoming = f.departures.filter((x) => x.start >= today && !x.closed).slice(0, 4);
  const intro = [
    `Follow Me Travel organise vos voyages ${where} au départ de Casablanca : ${f.titles.length > 1 ? `${f.titles.length} circuits au programme` : "un circuit au programme"} (${f.titles.slice(0, 3).join(", ")}${f.titles.length > 3 ? "…" : ""}), avec vols et hôtels inclus et un conseiller dédié du devis au retour.`,
    [
      upcoming.length ? `Prochains départs : ${upcoming.map((x) => dateFr(x.start)).join(", ")}.` : "Dates de départ communiquées sur demande par nos conseillers.",
      f.minPrice > 0 ? `Prix à partir de ${formatDh(f.minPrice)} par personne, règlement possible en plusieurs fois.` : "Règlement possible en plusieurs fois.",
    ].join(" "),
  ];
  const deposit = Number(agency?.depositPercent) || 0;
  const balanceDays = Number(agency?.balanceDaysBeforeDeparture) || 0;
  const faq = [];
  if (f.minPrice > 0) {
    faq.push({
      q: `Quel est le prix d'un voyage organisé ${where} ?`,
      a: `Nos voyages ${where} sont proposés à partir de ${formatDh(f.minPrice)} par personne au départ de Casablanca. Le prix exact dépend de la date de départ et de la formule d'hôtel choisie.`,
    });
  }
  faq.push({
    q: `Quelles sont les prochaines dates de départ ${where} ?`,
    a: upcoming.length
      ? `Prochains départs depuis Casablanca : ${upcoming.map((x) => `${dateFr(x.start)}${x.price > 0 ? ` (${formatDh(x.price)})` : ""}`).join(", ")}.`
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
  if (f.included.length) faq.push({ q: "Que comprend le prix ?", a: sentence(f.included.slice(0, 6).join(", ")) });
  const lower = name.toLowerCase();
  return {
    title: `Voyage organisé ${name} au départ du Maroc (${year})`,
    description: `Circuits et séjours ${where} au départ de Casablanca : départs ${year}, ${price}vols et hôtels inclus, paiement en plusieurs fois.`,
    h1: `Voyage organisé ${name} au départ du Maroc`,
    intro: intro.join("\n\n"),
    faq,
    keywords: [`voyage organisé ${lower}`, `voyage ${lower} depuis le maroc`, `circuit ${lower}`],
    noindex: false,
  };
}

/** Champs effectifs : une valeur absente ou vide garde la valeur par défaut (contrat SEO). */
export function mergeSeoFields(defaults, fields) {
  const out = { ...defaults };
  for (const [k, v] of Object.entries(fields || {})) {
    if (v === undefined || v === null) continue;
    if (typeof v === "string" && !v.trim()) continue;
    if (Array.isArray(v) && !v.length) continue;
    out[k] = v;
  }
  return out;
}

/** Intro en paragraphes (séparés par une ligne vide). */
export const introParagraphs = (intro) =>
  String(intro || "")
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean);

/** Titre complet : « titre | Follow Me Travel » si le total tient en 65 caractères (fullTitleOf de l'API). */
export function fullSeoTitle(title, brand = "Follow Me Travel") {
  const t = String(title || "").trim();
  if (!t) return brand;
  if (t.includes(brand)) return t;
  const full = `${t} | ${brand}`;
  return full.length <= 65 ? full : t;
}

/** JSON-LD FAQPage d'une liste { q, a } (rien si vide). */
export function faqJsonLd(faq) {
  const items = (faq || []).filter((x) => x?.q && x?.a);
  if (!items.length) return null;
  return {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: items.map((x) => ({ "@type": "Question", name: x.q, acceptedAnswer: { "@type": "Answer", text: x.a } })),
  };
}

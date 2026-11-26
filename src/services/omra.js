// Programmes Omra : documents de la collection `products` dont le JSON `data`
// porte { kind: "omra", v: 2, … } (même principe que les slides du hero). Le
// dashboard (Catalogue → Omra) les gère ; toute UI de packages les exclut via
// isOmraDoc. Le recalcul serveur du prix (api/src/reservations/omra.ts) suit
// les mêmes règles que omraTotal() ci-dessous.
//
// Modèle v2 — un programme (ex. « Omra Novembre 1448 ») contient :
//   - text.{ar,fr,en}  : titre, sous-titre, inclus, remarques (arabe = source)
//   - departures[]     : dates ISO + séjours ordonnés (Makkah/Madinah, nuits)
//   - flights[]        : segments affichés tels quels (CASA/JEDDAH, AT 252…)
//   - tiers[]          : gammes facultatives (économique, intermédiaire…)
//   - formulas[]       : hôtel Makkah + hôtel Madinah + prix par personne
//                        selon la chambre (quad / triple / double / single)
// Les documents v1 (un hôtel par ville, `pricing`, dates JJ/MM) sont lus par
// normalizeOmra() comme un programme à une formule.

export const OMRA_KIND = "omra";
export const OMRA_LANGS = ["ar", "fr", "en"];

/** Chambres : prix par personne selon l'occupation (ordre d'affichage du flyer). */
export const OMRA_ROOMS = [
  { key: "quad", pax: 4, ar: "رباعية", fr: "Quadruple", en: "Quad" },
  { key: "triple", pax: 3, ar: "ثلاثية", fr: "Triple", en: "Triple" },
  { key: "double", pax: 2, ar: "ثنائية", fr: "Double", en: "Double" },
  { key: "single", pax: 1, ar: "فردية", fr: "Individuelle", en: "Single" },
];
export const ROOM_KEYS = OMRA_ROOMS.map((r) => r.key);

export const OMRA_MEALS = {
  none: { ar: "بدون وجبات", fr: "Sans repas", en: "Room only" },
  breakfast: { ar: "بالإفطار", fr: "Petit-déjeuner", en: "Breakfast" },
  half: { ar: "نصف إقامة", fr: "Demi-pension", en: "Half board" },
  full: { ar: "إقامة كاملة", fr: "Pension complète", en: "Full board" },
};

export const OMRA_CITIES = {
  makkah: { ar: "مكة المكرمة", fr: "Makkah", en: "Makkah" },
  madinah: { ar: "المدينة المنورة", fr: "Madinah", en: "Madinah" },
};

const str = (v) => (v == null ? "" : String(v)).trim();
const num = (v) => {
  const n = Number(String(v ?? "").replace(/[\s\u00a0\u202f,]/g, ""));
  return Number.isFinite(n) && n > 0 ? n : 0;
};
const list = (v) => (Array.isArray(v) ? v : typeof v === "string" ? v.split("\n") : []).map(str).filter(Boolean);
let seq = 0;
export const omraId = (p = "f") => `${p}${Date.now().toString(36)}${(seq++).toString(36)}`;

/** « 25/11 » ou « 25/11/2026 » + année → « 2026-11-25 » ; ISO laissé tel quel. */
export function isoDate(v, year) {
  const s = str(v);
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const m = s.match(/^(\d{1,2})[/.-](\d{1,2})(?:[/.-](\d{2,4}))?$/);
  if (!m) return "";
  const y = m[3] ? (m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3])) : Number(year) || new Date().getFullYear();
  const d = new Date(Date.UTC(y, Number(m[2]) - 1, Number(m[1])));
  if (d.getUTCDate() !== Number(m[1])) return "";
  return d.toISOString().slice(0, 10);
}

/** Nuits entre deux dates ISO (0 si incomplet). */
export function nightsBetween(from, to) {
  if (!from || !to) return 0;
  const n = Math.round((Date.parse(to) - Date.parse(from)) / 864e5);
  return n > 0 ? n : 0;
}

function hotel(h) {
  const meals = str(h?.meals);
  return {
    name: str(h?.name),
    nameLatin: str(h?.nameLatin),
    stars: Math.min(5, Math.max(0, Math.round(num(h?.stars)))) || null,
    meals: OMRA_MEALS[meals] ? meals : meals ? "breakfast" : "",
    orEquivalent: !!h?.orEquivalent,
    distance: str(h?.distance),
  };
}

function textBlock(t) {
  return {
    title: str(t?.title),
    subtitle: str(t?.subtitle),
    includes: list(t?.includes),
    notes: list(t?.notes),
  };
}

function departure(d, year) {
  const from = isoDate(d?.from, year);
  const to = isoDate(d?.to, year);
  const stays = (Array.isArray(d?.stays) ? d.stays : [])
    .filter((s) => OMRA_CITIES[s?.city])
    .map((s) => {
      const sf = isoDate(s.from, year);
      const st = isoDate(s.to, year);
      return { city: s.city, from: sf, to: st, nights: num(s.nights) || nightsBetween(sf, st) };
    });
  const capacity = Math.floor(num(d?.capacity));
  // Ventes du départ (lues par l'API, api/src/reservations/omra.ts) : places
  // (absent = illimité), départ garanti, ventes fermées (absents = non).
  return {
    id: str(d?.id) || omraId("d"),
    from,
    to,
    label: str(d?.label),
    stays,
    ...(capacity ? { capacity } : {}),
    ...(d?.guaranteed === true ? { guaranteed: true } : {}),
    ...(d?.closed === true ? { closed: true } : {}),
  };
}

/** v1 (un hôtel par ville, pricing[], dates JJ/MM, titleAr) → v2. */
function fromV1(o) {
  const year = num(o.year) || new Date().getFullYear();
  const prices = {};
  for (const p of o.pricing || []) if (ROOM_KEYS.includes(p?.key)) prices[p.key] = num(p.price);
  const stays = [
    num(o.nightsMakkah) && { city: "makkah", nights: num(o.nightsMakkah) },
    num(o.nightsMadinah) && { city: "madinah", nights: num(o.nightsMadinah) },
  ].filter(Boolean);
  const notes = list(o.notes);
  return {
    v: 2,
    lang: "fr",
    year,
    hijriYear: "",
    order: num(o.order),
    text: {
      ar: textBlock({ title: o.titleAr }),
      fr: textBlock({ title: o.title, includes: o.includes, notes }),
      en: textBlock({}),
    },
    airline: "",
    departureCity: str(o.departureCity),
    arrivalAirport: "",
    returnAirport: "",
    duration: str(o.duration),
    departures: (o.dates || []).filter((d) => d?.from).map((d) => departure({ ...d, stays }, year)),
    flights: [],
    tiers: [],
    formulas: [{ id: "v1", tierId: "", makkah: hotel(o.makkahHotel), madinah: hotel(o.madinahHotel), prices }],
    childPrice: num(o.childPrice),
    extraNote: "",
  };
}

/** Données brutes (v1 ou v2) → programme v2 complet et propre. */
export function normalizeOmra(raw) {
  const o = raw && typeof raw === "object" ? raw : {};
  if (o.v !== 2) return fromV1(o);
  const year = num(o.year) || new Date().getFullYear();
  const tiers = (Array.isArray(o.tiers) ? o.tiers : [])
    .map((t) => ({ id: str(t?.id) || omraId("t"), ar: str(t?.ar), fr: str(t?.fr), en: str(t?.en) }))
    .filter((t) => t.ar || t.fr || t.en);
  const tierIds = new Set(tiers.map((t) => t.id));
  const formulas = (Array.isArray(o.formulas) ? o.formulas : []).map((f) => {
    const prices = {};
    for (const k of ROOM_KEYS) prices[k] = num(f?.prices?.[k]);
    return {
      id: str(f?.id) || omraId("f"),
      tierId: tierIds.has(str(f?.tierId)) ? str(f.tierId) : "",
      makkah: hotel(f?.makkah),
      madinah: hotel(f?.madinah),
      prices,
      // Formule fermée depuis l'application de l'agence : gardée à l'enregistrement, masquée à la réservation.
      ...(f?.closed === true ? { closed: true } : {}),
    };
  });
  return {
    v: 2,
    lang: OMRA_LANGS.includes(o.lang) ? o.lang : "ar",
    year,
    hijriYear: str(o.hijriYear),
    order: num(o.order),
    text: Object.fromEntries(OMRA_LANGS.map((l) => [l, textBlock(o.text?.[l])])),
    airline: str(o.airline),
    departureCity: str(o.departureCity),
    arrivalAirport: str(o.arrivalAirport),
    returnAirport: str(o.returnAirport),
    duration: str(o.duration),
    // Départs incomplets gardés pour le formulaire ; retirés à l'enregistrement (omraDocumentAttrs).
    departures: (Array.isArray(o.departures) ? o.departures : []).map((d) => departure(d, year)),
    flights: (Array.isArray(o.flights) ? o.flights : [])
      .map((f) => ({ route: str(f?.route), date: str(f?.date), number: str(f?.number), dep: str(f?.dep), arr: str(f?.arr) }))
      .filter((f) => f.route || f.number),
    tiers,
    formulas,
    childPrice: num(o.childPrice),
    extraNote: str(o.extraNote),
    // Réservation en ligne (docs/parcours-reservation.md §5, §7) : propres au programme, sinon
    // ceux de l'agence (Omra par défaut : passeport, photo, vaccin). Absents = non réglés.
    ...(Array.isArray(o.requiredDocuments) ? { requiredDocuments: o.requiredDocuments } : {}),
    // Dernière traduction par l'IA (date, langue source, langues remplies, empreinte des textes).
    ...(o.translation && typeof o.translation === "object" && str(o.translation.at)
      ? { translation: { at: str(o.translation.at), from: str(o.translation.from) || "ar", to: (Array.isArray(o.translation.to) ? o.translation.to : []).map(str).filter(Boolean), src: str(o.translation.src) } }
      : {}),
    ...(o.balanceDaysBeforeDeparture !== undefined && o.balanceDaysBeforeDeparture !== null && o.balanceDaysBeforeDeparture !== ""
      ? { balanceDaysBeforeDeparture: Math.max(0, num(o.balanceDaysBeforeDeparture)) }
      : {}),
  };
}

/** Document products → programme Omra (avec $id, status), ou null. */
export function parseOmra(doc) {
  try {
    const data = typeof doc.data === "string" ? JSON.parse(doc.data) : doc.data;
    if (data?.kind !== OMRA_KIND) return null;
    return { $id: doc.$id, status: doc.status, docTitle: doc.title, ...normalizeOmra(data) };
  } catch {
    return null;
  }
}

/** True quand un document products est un programme Omra (à exclure des UIs packages). */
export const isOmraDoc = (doc) => parseOmra(doc) !== null;

/** Programmes publiés, dans l'ordre d'affichage. */
export function omraFromPackages(packages) {
  return (packages || [])
    .map(parseOmra)
    .filter(Boolean)
    .filter((o) => o.status !== "draft")
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
}

/** Texte dans la langue voulue, sinon la langue source, sinon la première remplie. */
export function omraText(o, locale, field) {
  const pick = (l) => {
    const v = o?.text?.[l]?.[field];
    return Array.isArray(v) ? (v.length ? v : null) : v || null;
  };
  return pick(locale) ?? pick(o?.lang) ?? OMRA_LANGS.map(pick).find(Boolean) ?? (field === "includes" || field === "notes" ? [] : "");
}

/** Titre affiché (jamais vide). */
export function omraTitle(o, locale = "ar") {
  return omraText(o, locale, "title") || `${locale === "ar" ? "عمرة" : "Omra"} ${o?.hijriYear || o?.year || ""}`.trim();
}

/** Nom d'hôtel selon la langue : latin pour FR/EN quand il existe. */
export const hotelName = (h, locale) => (locale === "ar" ? h?.name || h?.nameLatin : h?.nameLatin || h?.name) || "";

/** Libellé localisé d'une gamme, d'une chambre, d'un repas, d'une ville. */
export const tierLabel = (t, locale) => (t ? t[locale] || t.ar || t.fr || t.en || "" : "");
export const roomLabel = (key, locale) => OMRA_ROOMS.find((r) => r.key === key)?.[locale] || key;
export const mealLabel = (key, locale) => OMRA_MEALS[key]?.[locale] || "";
export const cityLabel = (key, locale) => OMRA_CITIES[key]?.[locale] || key;

/** Chambres proposées par le programme (au moins un prix > 0), ordre du flyer. */
export function omraRooms(o) {
  return OMRA_ROOMS.filter((r) => (o?.formulas || []).some((f) => num(f.prices?.[r.key]) > 0));
}

/** Prix « à partir de » (plus petit prix > 0 de toutes les formules). */
export function omraMinPrice(o) {
  const all = (o?.formulas || []).flatMap((f) => ROOM_KEYS.map((k) => num(f.prices?.[k]))).filter((p) => p > 0);
  return all.length ? Math.min(...all) : 0;
}

/** Formules regroupées par gamme (gamme vide = sans titre), ordre des gammes puis du programme. */
export function formulasByTier(o) {
  const groups = (o?.tiers || []).map((t) => ({ tier: t, formulas: [] }));
  const loose = { tier: null, formulas: [] };
  for (const f of o?.formulas || []) (groups.find((g) => g.tier.id === f.tierId) || loose).formulas.push(f);
  return [...(loose.formulas.length ? [loose] : []), ...groups.filter((g) => g.formulas.length)];
}

/**
 * Total d'une réservation : Σ prix(formule, chambre) × voyageurs + enfants ×
 * childPrice. `lines` = { quad: 2, double: 1, … } (nombre de voyageurs par
 * type d'occupation). Même calcul que l'API.
 */
export function omraTotal(o, formulaId, lines, children = 0) {
  const f = (o?.formulas || []).find((x) => x.id === formulaId);
  if (!f) return { total: 0, pax: 0, valid: false };
  let total = 0;
  let pax = 0;
  for (const k of ROOM_KEYS) {
    const n = Math.max(0, Math.floor(Number(lines?.[k]) || 0));
    if (!n) continue;
    const price = num(f.prices[k]);
    if (!price) return { total: 0, pax: 0, valid: false };
    total += price * n;
    pax += n;
  }
  const kids = Math.max(0, Math.floor(Number(children) || 0));
  if (kids && !num(o.childPrice)) return { total: 0, pax: 0, valid: false };
  return { total: total + kids * num(o.childPrice), pax: pax + kids, valid: pax > 0 };
}

/** Attributs du document products pour un programme (titre, prix mini, data JSON). */
export function omraDocumentAttrs(o, { status } = {}) {
  const norm = normalizeOmra({ ...o, v: 2 });
  const clean = {
    ...norm,
    departures: norm.departures.filter((d) => d.from),
    formulas: norm.formulas.filter((f) => f.makkah.name || f.madinah.name || ROOM_KEYS.some((k) => f.prices[k] > 0)),
  };
  return {
    title: omraTitle(clean, clean.lang).slice(0, 250),
    category: "omra",
    status: (status ?? o.status) === "draft" ? "draft" : "published",
    basePrice: omraMinPrice(clean),
    tags: [],
    data: JSON.stringify({ kind: OMRA_KIND, ...clean }),
  };
}

/** Année affichée en titre de section : la plus ancienne des programmes, sinon l'année en cours. */
export function omraYear(progs) {
  const years = (progs || []).map((o) => Number(o.year)).filter(Boolean);
  return years.length ? Math.min(...years) : new Date().getFullYear();
}

/** Prochain départ (ISO) d'un programme à partir d'aujourd'hui, sinon le premier. */
export function nextDeparture(o, today = new Date().toISOString().slice(0, 10)) {
  const ds = (o?.departures || []).filter((d) => d.from).sort((a, b) => a.from.localeCompare(b.from));
  return ds.find((d) => d.from >= today) || ds[0] || null;
}

/** Programme vide pour le formulaire (arabe = langue source). */
export function emptyOmra(year = new Date().getFullYear()) {
  const prog = normalizeOmra({
    v: 2,
    lang: "ar",
    year,
    status: "draft",
    text: { ar: { title: `عمرة ${year}` }, fr: { title: `Omra ${year}` }, en: { title: `Umrah ${year}` } },
    departureCity: "Casablanca",
    departures: [{ id: omraId("d"), from: "", to: "", stays: [{ city: "makkah", nights: 0 }, { city: "madinah", nights: 0 }] }],
    formulas: [{ id: omraId("f"), makkah: { meals: "breakfast" }, madinah: { meals: "breakfast" }, prices: {} }],
  });
  return { ...prog, status: "draft" };
}

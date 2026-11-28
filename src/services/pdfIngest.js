// PDF → package ingestion for the admin create flow.
// 1. extractPdfText(): text-only client-side extraction via pdfjs-dist
//    (images ignored; Arabic and varied layouts supported — items are kept
//    in content-stream order, which is pdf.js's best guess at reading order).
// 2. analyzePdf(): ONE LLM analysis made by the API (POST /v1/ai/pdf-package
//    — OpenRouter key, prompt and cheap-first model chain live there, never
//    in the front) mapping the content to the exact two-step package schema:
//    step-1 doc attrs + step-2 editor data blob.
// 3. diffTaxonomy() / buildPackageData(): compare LLM values against the
//    predefined taxonomy (case/accent-insensitive) and assemble the final
//    editor blob with ids and editor defaults.
//
// The API client is imported lazily so this module still loads under plain
// `node` (pdfIngest.test.js, scripts/) where import.meta.env does not exist.

import { childBand, roomCapacity } from "./roomTypes.js";

/** Resolves to true when the API has PDF import configured (OPENROUTER_API_KEY). */
export async function pdfIngestConfigured() {
  const { aiStatus } = await import("./ai.js");
  return !!(await aiStatus()).pdfImport;
}

/* ── 1. Text extraction (pdfjs) ─────────────────────────────────────────── */

let _pdfjsPromise = null;
async function loadPdfjs() {
  if (!_pdfjsPromise) {
    _pdfjsPromise = Promise.all([
      import("pdfjs-dist"),
      import("pdfjs-dist/build/pdf.worker.min.mjs?url"),
    ]).then(([lib, worker]) => {
      lib.GlobalWorkerOptions.workerSrc = worker.default;
      return lib;
    });
  }
  return _pdfjsPromise;
}

/**
 * Extract plain text from PDF bytes with an already-loaded pdfjs module —
 * shared by the browser flow and the headless test script (which passes the
 * legacy node build). Lines are rebuilt from content order + hasEOL/y jumps.
 */
export async function extractTextWithLib(pdfjsLib, bytes) {
  const loadingTask = pdfjsLib.getDocument({
    data: bytes,
    isEvalSupported: false,
    useSystemFonts: true,
  });
  const doc = await loadingTask.promise;
  const pages = [];
  try {
    for (let p = 1; p <= doc.numPages; p++) {
      const page = await doc.getPage(p);
      const content = await page.getTextContent();
      let text = "";
      let lastY = null;
      for (const item of content.items) {
        if (typeof item.str !== "string") continue;
        const y = Array.isArray(item.transform) ? item.transform[5] : null;
        if (text && lastY !== null && y !== null && Math.abs(y - lastY) > 2) {
          text += "\n";
        } else if (text && !text.endsWith("\n") && !text.endsWith(" ")) {
          text += " ";
        }
        text += item.str;
        if (item.hasEOL) text += "\n";
        if (y !== null) lastY = y;
      }
      pages.push(`--- Page ${p} ---\n${text.trim()}`);
    }
  } finally {
    await loadingTask.destroy();
  }
  return pages.join("\n\n");
}

/** True when a PDF's text layer is too thin to describe a package. */
export const textTooThin = (text) =>
  text.replace(/--- Page \d+ ---/g, "").trim().length < 200;

/**
 * Brochure scannée : plus les pages sont lues en grand, mieux l'IA lit les petits caractères
 * (nuits entre parenthèses, noms d'hôtels, prix enfants). L'API accepte 10 Mo par envoi et
 * 3 Mo par page : grande résolution pour une brochure courte, plus petite au-delà.
 */
export const scanMaxDim = (pages) => (pages <= 3 ? 2400 : pages <= 6 ? 2000 : 1600);

/** Taille maximale d'une page encodée (data-URL), selon le nombre de pages envoyées. */
export const scanPageBudget = (pages) => Math.min(2_900_000, Math.floor(9_000_000 / Math.max(1, pages)));

/**
 * Rasterize PDF pages to JPEG data-URLs — the fallback for scanned
 * brochures with no text layer. Canvas creation/encoding is injected so the
 * browser (HTMLCanvasElement) and the node test script (@napi-rs/canvas)
 * share the same rendering path.
 */
export async function renderPdfPagesWithLib(
  pdfjsLib,
  bytes,
  { createCanvas, encode, maxPages = 10, maxDim = scanMaxDim }
) {
  const loadingTask = pdfjsLib.getDocument({
    data: bytes,
    isEvalSupported: false,
    useSystemFonts: true,
  });
  const doc = await loadingTask.promise;
  const images = [];
  try {
    const n = Math.min(doc.numPages, maxPages);
    const dim = typeof maxDim === "function" ? maxDim(n) : maxDim;
    for (let p = 1; p <= n; p++) {
      const page = await doc.getPage(p);
      const base = page.getViewport({ scale: 1 });
      const scale = Math.min(3, dim / Math.max(base.width, base.height));
      const viewport = page.getViewport({ scale });
      const canvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
      const ctx = canvas.getContext("2d");
      await page.render({ canvasContext: ctx, viewport, canvas }).promise;
      images.push(await encode(canvas, { pages: n }));
    }
  } finally {
    await loadingTask.destroy();
  }
  return images;
}

/**
 * Browser entry point: extract the PDF's content from a File/Blob.
 * @returns {{ text: string, images: string[] }} — `images` (JPEG data-URLs)
 * only when the text layer is missing/too thin (scanned brochure).
 */
export async function extractPdfContent(file) {
  const pdfjsLib = await loadPdfjs();
  // getDocument transfers the buffer to the pdf.js worker (detaching it),
  // so each pass gets its own copy of the original bytes.
  const buf = await file.arrayBuffer();
  const text = await extractTextWithLib(pdfjsLib, new Uint8Array(buf.slice(0)));
  if (!textTooThin(text)) return { text, images: [] };

  const images = await renderPdfPagesWithLib(pdfjsLib, new Uint8Array(buf.slice(0)), {
    createCanvas: (w, h) => {
      const c = document.createElement("canvas");
      c.width = w;
      c.height = h;
      return c;
    },
    // Qualité JPEG la plus haute qui tient dans le budget de la page.
    encode: (canvas, { pages }) => {
      const budget = scanPageBudget(pages);
      let url = "";
      for (const q of [0.9, 0.85, 0.8, 0.7, 0.6, 0.5]) {
        url = canvas.toDataURL("image/jpeg", q);
        if (url.length <= budget) break;
      }
      return url;
    },
  });
  if (!images.length) {
    throw new Error("PDF illisible : aucun texte ni page exploitable détecté.");
  }
  return { text, images };
}

/* ── 2. The single LLM analysis (made by the API) ───────────────────────── */

/**
 * PDF content → { basic, data, _model } following the package schema (see
 * api/src/ai/prompts.ts). `content` is { text, images? } from
 * extractPdfContent(). Model fallbacks and retries happen in the API; errors
 * are ApiErrors with a readable French message (503: not configured).
 * `request` is injectable for tests.
 */
export async function analyzePdf(content, { request } = {}) {
  const payload = typeof content === "string" ? { text: content } : content || {};
  const send = request || (await import("./api.js")).request;
  return send("POST", "/v1/ai/pdf-package", {
    body: { text: payload.text || "", images: payload.images || [] },
  });
}

/** Backwards-compatible alias (text-only path). */
export const analyzePdfText = (text, opts) => analyzePdf({ text }, opts);

/* ── 3. Taxonomy diff & payload assembly ────────────────────────────────── */

/** accent/case-insensitive normalization for name comparison */
export const normalizeName = (s) =>
  String(s || "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .trim();

// Noms d'un même pays (français, anglais, arabe, sigles) : la destination du catalogue est le pays.
const COUNTRY_ALIASES = [
  ["Égypte", "Egypt", "مصر"],
  ["Turquie", "Turkey", "Türkiye", "تركيا"],
  ["Émirats Arabes Unis", "Emirats", "Émirats", "EAU", "UAE", "United Arab Emirates", "الإمارات"],
  ["Maroc", "Morocco", "المغرب"],
  ["Espagne", "Spain", "إسبانيا"],
  ["Chine", "China", "الصين"],
  ["Arabie Saoudite", "Saudi Arabia", "KSA", "السعودية"],
  ["Thaïlande", "Thailand"],
  ["Indonésie", "Indonesia"],
  ["Malaisie", "Malaysia"],
  ["Tunisie", "Tunisia"],
  ["Jordanie", "Jordan"],
  ["Grèce", "Greece"],
  ["Italie", "Italy"],
  ["Portugal"],
  ["France"],
  ["Maldives"],
  ["Japon", "Japan"],
];

/** Même pays, aux accents, à la casse et aux alias près (« egypte » = « Égypte » = « Egypt »). */
export function sameCountry(a, b) {
  const x = normalizeName(a);
  const y = normalizeName(b);
  if (!x || !y) return false;
  if (x === y) return true;
  const group = COUNTRY_ALIASES.find((g) => g.some((n) => normalizeName(n) === x));
  return !!group && group.some((n) => normalizeName(n) === y);
}

/**
 * Compare LLM taxonomy values against what exists.
 * La destination d'un voyage est son PAYS (décision du 28/11) : elle est cherchée parmi les
 * destinations du catalogue d'après `basic.country` ; les villes du parcours (`basic.cities`,
 * ou l'ancien `basic.destinations`) ne deviennent jamais des destinations.
 * @returns {{ matches: {country, continent, destinationId, tourId, adventureId},
 *             missing: Array<{type, typeLabel, name}> }}
 * `type` ∈ country|continent|destinations|tours|adventures.
 */
export function diffTaxonomy(basic, { countryOptions, continents, destinations, tours, adventures }) {
  const missing = [];
  const matches = { country: null, continent: null, destinationId: "", tourId: "", adventureId: "" };

  const findOption = (list, value) =>
    list.find((o) => normalizeName(o) === normalizeName(value)) || list.find((o) => sameCountry(o, value));
  const findDoc = (docs, value) =>
    (docs || []).find((d) => normalizeName(d.name) === normalizeName(value));

  if (basic.country) {
    const hit = findOption(countryOptions || [], basic.country);
    if (hit) matches.country = hit;
    else missing.push({ type: "country", typeLabel: "Pays", name: basic.country });

    // Destination = le pays du voyage (une seule, jamais une ville).
    const dest = (destinations || []).find((d) => sameCountry(d.name, basic.country));
    if (dest) matches.destinationId = dest.$id;
    else missing.push({ type: "destinations", typeLabel: "Destination (pays)", name: hit || basic.country });
  }
  if (basic.continent) {
    const hit = findOption(continents, basic.continent);
    if (hit) matches.continent = hit;
    else missing.push({ type: "continent", typeLabel: "Continent", name: basic.continent });
  }

  const collections = [
    { type: "tours", typeLabel: "Tour", values: basic.tours, docs: tours, idKey: "tourId" },
    { type: "adventures", typeLabel: "Adventure", values: basic.adventures, docs: adventures, idKey: "adventureId" },
  ];
  for (const { type, typeLabel, values, docs, idKey } of collections) {
    const seen = new Set();
    for (const value of values || []) {
      if (!value || seen.has(normalizeName(value))) continue;
      seen.add(normalizeName(value));
      const doc = findDoc(docs, value);
      if (doc) {
        if (!matches[idKey]) matches[idKey] = doc.$id; // first match feeds the select
      } else {
        missing.push({ type, typeLabel, name: value });
      }
    }
  }
  return { matches, missing };
}

/**
 * Valeurs des fiches créées depuis la liste de l'import. La destination (le pays) est publiée :
 * le site ne la montre de toute façon qu'avec au moins un voyage en ligne. Tours et thèmes
 * restent en brouillon tant que l'équipe ne les a pas complétés (photo, texte).
 */
export function taxonomyCreatePayload(type, name) {
  switch (type) {
    case "destinations":
      return { name, emoji: "", listing: "", rating: "", gradient: "", status: "published" };
    case "tours":
      return { name, emoji: "", loc: "", nights: "", price: "", offer: "", status: "draft" };
    case "adventures":
      return { name, emoji: "", category: "", gradient: "", status: "draft" };
    default:
      return { name, status: "draft" };
  }
}

let _uid = 100;
const uid = () => ++_uid;
const str = (v, fallback = "") => (typeof v === "string" ? v : v == null ? fallback : String(v));
const num = (v, fallback = 0) => (Number.isFinite(Number(v)) ? Number(v) : fallback);
const price = (v) => {
  // Prix entiers en DH : séparateurs de milliers (« 17.900 », « 17 900 ») ignorés.
  const n = Number(String(v ?? "").replace(/[^\d]/g, ""));
  return Number.isFinite(n) ? n : 0;
};

/**
 * En-tête de colonne de prix tel que le calcul le reconnaît : chambre (« Double ») ou tranche
 * d'âge enfant « Enfant N-M ans » (childBand). « de 4 à 11 ans » → « 4-11 ans » ; « moins de
 * 4 ans » → « 2-3 ans » (sous 2 ans : tarif bébé de l'agence).
 */
export function normalizePriceHeader(header) {
  let h = str(header).replace(/\s+/g, " ").trim();
  h = h.replace(/(?:de\s+)?(\d{1,2})\s*(?:à|a|-|–)\s*(\d{1,2})\s*ans/i, "$1-$2 ans");
  const under = /moins\s+de\s+(\d{1,2})\s*ans/i.exec(h);
  if (under && !childBand(h)) {
    const n = Number(under[1]);
    if (n > 2) h = h.replace(under[0], `${2}-${n - 1} ans`);
  }
  if (childBand(h) && !/enfant|child|bébé|bebe|infant|طفل/i.test(h)) h = `Enfant ${h}`;
  return h;
}

/** Colonne de prix exploitable par le calcul (chambre ou tranche d'âge) ? */
export const isPricedHeader = (h) => !!(roomCapacity(h) || childBand(h));

/**
 * Prix d'un circuit donné pour toute la formule → prix par étape : le serveur additionne les
 * étapes (pricing.ts), et chaque étape doit avoir un prix > 0 pour que la chambre soit proposée.
 * Répartition au prorata des nuits, arrondie à `step`, le reste sur la dernière étape : la
 * somme des étapes vaut toujours exactement le prix du circuit.
 */
export function splitCircuitPrices(prices, nights, step = 50) {
  const n = nights.length;
  const weights = nights.map((x) => Math.max(0, Number(x) || 0));
  const total = weights.reduce((a, b) => a + b, 0);
  const w = total > 0 ? weights.map((x) => x / total) : weights.map(() => 1 / n);
  const out = nights.map(() => []);
  for (const raw of prices) {
    const P = price(raw);
    if (!P) {
      out.forEach((row) => row.push("0"));
      continue;
    }
    const unit = P >= step * n ? step : 1;
    const parts = w.map((x) => Math.max(unit, Math.round((P * x) / unit) * unit));
    let rest = P - parts.slice(0, -1).reduce((a, b) => a + b, 0);
    if (rest < unit) {
      // Arrondis trop généreux : parts égales, reste sur la dernière étape.
      const even = Math.floor(P / n / unit) * unit || 1;
      parts.fill(even);
      rest = P - even * (n - 1);
    }
    parts[n - 1] = rest;
    parts.forEach((v, i) => out[i].push(String(v)));
  }
  return out;
}

/** Nuits annoncées par la durée (« 09 Jours / 08 Nuits », « 8J/7N ») ; 0 si absentes. */
export function nightsOfDuration(label) {
  const m = /(\d{1,2})\s*(?:n\b|nuits?|nuitées?)/i.exec(str(label));
  return m ? Number(m[1]) : 0;
}

/**
 * Assemble the full editor data blob from the LLM's `data` — same shape the
 * package editor (PackageeditorPage) reads/writes, with ids and defaults.
 */
export function buildPackageData(llm, { title, warnings } = {}) {
  const d = llm?.data || {};
  const basic = llm?.basic || {};
  // Points à vérifier par l'équipe, affichés dans le résumé de l'import.
  const warn = (msg) => { if (Array.isArray(warnings)) warnings.push(msg); };

  const sections = (Array.isArray(d.sections) ? d.sections : []).map((s) => ({
    id: uid(),
    title: str(s?.title, "Section"),
    icon: str(s?.icon, "📌"),
    badge: str(s?.badge),
    items: (Array.isArray(s?.items) ? s.items : []).map((it) => ({
      id: uid(),
      icon: str(it?.icon, "⭐"),
      text: str(it?.text),
    })),
  }));

  const days = (Array.isArray(d.days) ? d.days : []).map((day, i) => ({
    id: uid(),
    num: str(day?.num, String(i + 1).padStart(2, "0")),
    title: str(day?.title, `Jour ${i + 1}`),
    badge: str(day?.badge),
    theme: str(day?.theme),
    image: null,
    activities: (Array.isArray(day?.activities) ? day.activities : []).map((a) => ({
      id: uid(),
      label: str(a?.label),
      optional: !!a?.optional,
    })),
  }));

  const FIXED_HEADERS = ["Hôtel", "Ville", "Nuits", "★"];
  const tripNights = nightsOfDuration(d.durationLabel);
  const hotelCategories = (Array.isArray(d.hotelCategories) ? d.hotelCategories : []).map((c) => {
    const label = str(c?.label, "Formule");
    const roomCols = (Array.isArray(c?.tableHeaders) ? c.tableHeaders : [])
      .map((h) => str(h))
      .filter((h) => h && !FIXED_HEADERS.some((f) => normalizeName(f) === normalizeName(h)))
      .map(normalizePriceHeader);
    const headers = [...FIXED_HEADERS, ...(roomCols.length ? roomCols : ["Double"])];
    const nCols = headers.length - FIXED_HEADERS.length;
    const fit = (arr) => {
      const cols = (Array.isArray(arr) ? arr : []).map((v) => str(v, "0"));
      while (cols.length < nCols) cols.push("0");
      return cols.slice(0, nCols);
    };
    const rawHotels = Array.isArray(c?.hotels) ? c.hotels : [];
    const hotels = rawHotels.map((h) => ({
      id: uid(),
      name: str(h?.name, "Hôtel"),
      city: str(h?.city),
      stars: Math.min(5, Math.max(1, num(h?.stars, 4))),
      nights: num(h?.nights, 0),
      cols: fit(h?.cols),
      allotment: [],
      blockWhenFull: false,
    }));
    const cities = new Set(hotels.map((h) => normalizeName(h.city)).filter(Boolean));
    const mode = c?.mode === "circuit" || c?.mode === "sejour" ? c.mode : cities.size > 1 ? "circuit" : "sejour";

    if (mode === "circuit" && hotels.length > 1) {
      const formula = Array.isArray(c?.prices) && c.prices.some((v) => price(v) > 0) ? fit(c.prices) : null;
      const noStagePrice = hotels.every((h) => !h.cols.some((v) => price(v) > 0));
      const sameEverywhere = hotels.every((h) => h.cols.join("|") === hotels[0].cols.join("|")) && hotels[0].cols.some((v) => price(v) > 0);
      // Prix global du circuit (donné pour la formule, ou recopié sur chaque étape) → réparti par étape.
      const global = formula && noStagePrice ? formula : sameEverywhere ? hotels[0].cols : null;
      if (global) {
        const split = splitCircuitPrices(global, hotels.map((h) => h.nights));
        hotels.forEach((h, i) => { h.cols = split[i]; });
        warn(`« ${label} » : circuit vendu à prix global (${global.filter((v) => price(v) > 0).join(" / ")} DH), réparti entre les ${hotels.length} étapes au prorata des nuits. Le total par voyageur reste celui de la brochure.`);
      }
      const nights = hotels.reduce((a, h) => a + (Number(h.nights) || 0), 0);
      if (tripNights && nights && nights !== tripNights) {
        warn(`« ${label} » : les étapes totalisent ${nights} nuits alors que la durée annonce ${tripNights} nuits. Vérifiez les nuits de chaque hôtel.`);
      }
    }
    for (const h of roomCols) {
      if (!isPricedHeader(h)) warn(`« ${label} » : la colonne « ${h} » n'est ni une chambre ni une tranche d'âge (ex. « Enfant 4-11 ans ») : ses prix ne seront pas proposés. Renommez-la dans l'éditeur.`);
    }

    return {
      id: uid(),
      label,
      basePrice: str(c?.basePrice, ""),
      mode,
      ...(str(c?.board).trim() ? { board: str(c.board).trim() } : {}),
      tableHeaders: headers,
      hotels,
      note: str(c?.note),
    };
  });

  const DDMM = /^\d{2}\/\d{2}$/;
  const departureDates = (Array.isArray(d.departureDates) ? d.departureDates : [])
    .filter((x) => DDMM.test(str(x?.from)) && DDMM.test(str(x?.to)))
    .map((x) => {
      const label = str(x?.label).trim();
      const supplement = Math.max(0, num(x?.supplement, 0));
      return { id: uid(), from: x.from, to: x.to, ...(label ? { label } : {}), ...(supplement ? { supplement } : {}) };
    });

  // Activités & Sorties au format de l'éditeur (description, inclus, jours liés, obligatoire).
  const suppliments = (Array.isArray(d.suppliments) ? d.suppliments : []).map((s, i) => {
    const label = str(s?.label);
    const currency = str(s?.currency, "DH").trim().toUpperCase();
    const inDh = !currency || currency === "DH" || currency === "MAD";
    const amount = s?.pricePerPax == null ? null : num(s.pricePerPax, 0);
    if (!inDh || amount == null) warn(`Activité « ${label} » : prix ${amount ?? "?"} ${currency || ""} à saisir en DH dans l'éditeur.`.replace(/\s+\./, "."));
    const includes = (Array.isArray(s?.includes) ? s.includes : []).map((x) => str(x).trim()).filter(Boolean);
    const dayIds = (Array.isArray(s?.days) ? s.days : [])
      .map((n) => days[Number(n) - 1]?.id)
      .filter((id) => id != null);
    return {
      id: uid(),
      key: str(s?.key, `sup-${i + 1}`),
      label,
      icon: str(s?.icon, "⭐"),
      pricePerPax: inDh && amount != null ? amount : 0,
      ...(s?.mandatory === true ? { mandatory: true } : {}),
      ...(str(s?.description).trim() ? { description: str(s.description).trim() } : {}),
      ...(includes.length ? { includes } : {}),
      ...(dayIds.length ? { dayIds } : {}),
    };
  });

  return {
    id: 1,
    agency1: "Asfari Voyage",
    agency1Sub: "Agence de voyage et tourisme",
    agency2: "Follow Me Travel",
    agency2Sub: "www.followmetravel.ma",
    durationLabel: str(d.durationLabel),
    destination: str(d.destination, str(title, "").toUpperCase()),
    destinationAccent: str(d.destinationAccent),
    subtitleItalic: str(d.subtitleItalic),
    tagline: str(d.tagline),
    periodLabel: str(d.periodLabel),
    basePrice: num(d.basePrice ?? basic.basePrice, 0),
    currency: str(d.currency, "DH"),
    priceFromLabel: "À partir de",
    heroBg: null,
    gallery: [],
    sections,
    tabs: [
      { id: "itinerary", label: "Itinéraire" },
      { id: "gallery", label: "Galerie" },
      { id: "hotels", label: "Hôtels & Tarifs" },
      { id: "dates", label: "Dates" },
    ],
    itineraryTitle: str(d.itineraryTitle),
    days,
    hotelCategories,
    departureDates,
    suppliments,
    ctaLabel: "Réserver maintenant",
    phone1: str(d.phone1, "0664 586 425"),
    phone2: str(d.phone2, "0608 800 854"),
    website: str(d.website, "www.followmetravel.ma"),
  };
}

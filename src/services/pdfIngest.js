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
 * Thèmes (collection « adventures ») : tous ceux reconnus sont gardés (un voyage peut en avoir plusieurs).
 * @returns {{ matches: {country, continent, destinationId, adventureIds: string[]},
 *             missing: Array<{type, typeLabel, name}> }}
 * `type` ∈ country|continent|destinations|adventures.
 */
export function diffTaxonomy(basic, { countryOptions, continents, destinations, adventures }) {
  const missing = [];
  const matches = { country: null, continent: null, destinationId: "", adventureIds: [] };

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

  const seen = new Set();
  for (const value of basic.adventures || []) {
    if (!value || seen.has(normalizeName(value))) continue;
    seen.add(normalizeName(value));
    const doc = findDoc(adventures, value);
    if (doc) {
      if (!matches.adventureIds.includes(doc.$id)) matches.adventureIds.push(doc.$id);
    } else {
      missing.push({ type: "adventures", typeLabel: "Thème", name: value });
    }
  }
  return { matches, missing };
}

/**
 * Valeurs des fiches créées depuis la liste de l'import ou le formulaire du voyage. Destination
 * (le pays) et thème sont publiés : le site ne les montre qu'avec au moins un voyage en ligne,
 * et l'image reste facultative (à ajouter ensuite dans Contenu).
 */
export function taxonomyCreatePayload(type, name) {
  switch (type) {
    case "destinations":
      return { name, emoji: "", status: "published" };
    case "adventures":
      return { name, emoji: "", status: "published" };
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

  const sections = (Array.isArray(d.sections) ? d.sections : []).map((s) => {
    // Frais imprimé pour ce bloc (« Frais de visa : 600 DH ») : prix par voyageur, compté partout.
    const fee = Math.round(Number(s?.price) || 0);
    const title = str(s?.title, "Section");
    if (fee > 0) warn(`« ${title} » : frais de ${fee} DH par voyageur${s?.mandatory === true ? ", obligatoire (ajouté pour chaque voyageur, bébés compris)" : ", en option"}. Vérifiez le montant avec la brochure.`);
    return {
      id: uid(),
      title,
      icon: str(s?.icon, "📌"),
      badge: fee > 0 ? "" : str(s?.badge),
      ...(fee > 0 ? { price: String(fee), mandatory: s?.mandatory === true } : {}),
      items: (Array.isArray(s?.items) ? s.items : []).map((it) => ({
        id: uid(),
        icon: str(it?.icon, "⭐"),
        text: str(it?.text),
      })),
    };
  });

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
      // Un circuit se vend au prix de la formule, payé une fois (pricing.ts : groupPrice) : ce prix
      // est recopié sur chaque étape, comme le fait l'éditeur ; les étapes ne s'additionnent pas.
      const formula = Array.isArray(c?.prices) && c.prices.some((v) => price(v) > 0) ? fit(c.prices) : null;
      const noStagePrice = hotels.every((h) => !h.cols.some((v) => price(v) > 0));
      const differ = !noStagePrice && hotels.some((h) => h.cols.some((v, i) => price(v) !== price(hotels[0].cols[i])));
      const global = formula && noStagePrice ? formula : hotels[0].cols.map((_, i) => String(Math.max(0, ...hotels.map((h) => price(h.cols[i])))));
      hotels.forEach((h) => { h.cols = [...global]; });
      if (differ) {
        warn(`« ${label} » : les étapes du circuit avaient des prix différents ; le circuit est vendu au prix de la formule, ici le plus élevé (${global.filter((v) => price(v) > 0).join(" / ")} DH). Vérifiez-le avec la brochure.`);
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
  const importedDepartures = (Array.isArray(d.departureDates) ? d.departureDates : [])
    .filter((x) => DDMM.test(str(x?.from)) && DDMM.test(str(x?.to)))
    .map((x) => {
      const label = str(x?.label).trim();
      const supplement = Math.max(0, num(x?.supplement, 0));
      return { id: uid(), from: x.from, to: x.to, ...(label ? { label } : {}), ...(supplement ? { supplement } : {}) };
    })
    // Même départ listé deux fois (titre de colonne + ligne à supplément) : un seul, supplément gardé.
    .reduce((list, d) => {
      const same = list.find((x) => x.from === d.from && x.to === d.to);
      if (!same) return [...list, d];
      if ((d.supplement || 0) > (same.supplement || 0)) same.supplement = d.supplement;
      if (!same.label && d.label) same.label = d.label;
      return list;
    }, []);
  // Tarifs par période (docs/tarifs-par-periode.md) : les prix vivent dans les périodes, jamais
  // sur les départs. « Toute l'année » = grille principale ; une période par grille spéciale
  // datée de la brochure ; une période par suite de départs à supplément ou libellé imprimé.
  const { tariffPeriods, departureDates } = importTariffPeriods(hotelCategories, importedDepartures, d.pricePeriods, { warn });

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
    agency2: "Asfari Voyage",
    agency2Sub: "www.asfari.ma",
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
    tariffPeriods,
    suppliments,
    ctaLabel: "Réserver maintenant",
    phone1: str(d.phone1, "0664 586 425"),
    phone2: str(d.phone2, "0608 800 854"),
    website: str(d.website, "www.asfari.ma"),
  };
}

/* ── Tarifs par période à l'import ──────────────────────────────────────── */
// Même modèle que l'éditeur (src/services/tariffPeriods.js) et l'API (api/src/reservations/tariffs.ts),
// sans les importer : ce module doit se charger sous `node` seul (scripts de test).

/** Même package : libellés égaux sans les mots « package », « pack », « formule », « offre ». */
function sameFormule(a, b) {
  const k = (x) => normalizeName(x).replace(/\b(package|pack|formule|offre|forfait)\b/g, " ").replace(/\s+/g, " ").trim();
  return !!k(a) && k(a) === k(b);
}

/** Même hôtel : noms égaux, ou l'un contient l'autre en mots entiers (« Point » / « Point Hotel »). */
export function sameHotelName(a, b) {
  const x = normalizeName(a);
  const y = normalizeName(b);
  if (!x || !y) return false;
  if (x === y) return true;
  const [short, long] = x.length <= y.length ? [x, y] : [y, x];
  return short.length >= 4 && ` ${long} `.includes(` ${short} `);
}

/** Clé d'une colonne de prix (« Double (Dh) » = « Double (par personne) » = « double »). */
const colKey = (h) => normalizeName(normalizePriceHeader(h).replace(/\([^)]*\)/g, " "));

/**
 * Prix d'une ligne de l'offre rangés dans les colonnes du package : par nom de colonne quand
 * l'offre donne ses en-têtes (« Cat. » ignorée), sinon dans l'ordre.
 */
function colsFor(cat, offerHeaders, cols) {
  const fixed = ["Hôtel", "Ville", "Nuits", "★"].map(normalizeName);
  const theirs = (Array.isArray(offerHeaders) ? offerHeaders : []).map((h) => str(h)).filter((h) => h && !fixed.includes(normalizeName(h)));
  const values = Array.isArray(cols) ? cols : [];
  return (cat.tableHeaders || []).slice(4).map((h, i) => {
    if (!isPricedHeader(h)) return null;
    if (!theirs.length) return str(values[i], "0");
    const j = theirs.findIndex((t) => colKey(t) === colKey(h));
    return j >= 0 ? str(values[j], "0") : "0";
  });
}

/** Package propre à une offre datée (absent de la grille principale). */
function newCategory(lp) {
  const fixed = ["Hôtel", "Ville", "Nuits", "★"];
  const roomCols = (Array.isArray(lp?.tableHeaders) ? lp.tableHeaders : [])
    .map((h) => str(h))
    .filter((h) => h && !fixed.some((x) => normalizeName(x) === normalizeName(h)))
    .map(normalizePriceHeader)
    .filter(isPricedHeader);
  const headers = [...fixed, ...(roomCols.length ? roomCols : ["Double"])];
  return {
    id: uid(),
    label: str(lp?.label, "Package"),
    basePrice: "",
    mode: lp?.mode === "circuit" ? "circuit" : "sejour",
    tableHeaders: headers,
    hotels: [],
    note: "",
    created: true,
  };
}

const MONTH_DAYS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
/** Jour de l'année (1–365) d'un « JJ/MM » ; null si invalide. */
function dayOfYear(ddmm) {
  const m = /^(\d{1,2})\/(\d{1,2})$/.exec(String(ddmm ?? "").trim());
  if (!m) return null;
  const day = Number(m[1]);
  const month = Number(m[2]);
  if (month < 1 || month > 12 || day < 1 || day > (month === 2 ? 29 : MONTH_DAYS[month - 1])) return null;
  return MONTH_DAYS.slice(0, month - 1).reduce((a, b) => a + b, 0) + Math.min(day, MONTH_DAYS[month - 1]);
}
/** Rang d'un « JJ/MM » dans la saison qui commence aujourd'hui (décembre avant janvier). */
function seasonOrder(ddmm) {
  const today = new Date();
  const t = dayOfYear(`${String(today.getDate()).padStart(2, "0")}/${String(today.getMonth() + 1).padStart(2, "0")}`) || 1;
  return ((dayOfYear(ddmm) ?? 0) - t + 365) % 365;
}
const inDates = (ddmm, from, to) => {
  const k = dayOfYear(ddmm);
  const a = dayOfYear(from);
  const b = dayOfYear(to);
  if (k === null || a === null || b === null) return false;
  return a <= b ? k >= a && k <= b : k >= a || k <= b;
};

/** Prix d'une ligne au format d'une période : prix aux colonnes de chambre, null aux colonnes de texte. */
function periodCols(cat, cols) {
  const headers = (cat.tableHeaders || []).slice(4);
  return headers.map((h, i) => (isPricedHeader(h) ? str(cols?.[i], "0") : null));
}

/** Tous les packages et hôtels proposés, aux prix de la grille principale. */
function gridFormules(cats) {
  return Object.fromEntries(cats.map((c) => [
    String(c.id),
    { open: true, hotels: Object.fromEntries((c.hotels || []).map((h) => [String(h.id), { open: true, cols: periodCols(c, h.cols) }])) },
  ]));
}
const clone = (x) => JSON.parse(JSON.stringify(x));

/**
 * Périodes d'un voyage importé :
 *  1. « Toute l'année » (01/01 → 31/12) : la grille principale, tout proposé ;
 *  2. chaque grille spéciale datée de la brochure (`pricePeriods` de l'IA, ex. « New Year ») : seuls
 *     les packages et hôtels imprimés dans cette grille sont proposés, à ses prix ;
 *  3. chaque suite de départs avec un supplément ou un libellé imprimé (hors grilles spéciales) :
 *     la grille principale + ce supplément par personne.
 * Plus courte, une période l'emporte sur « Toute l'année ». Les départs ne gardent ni prix, ni
 * supplément, ni libellé (c'est la période qui les donne).
 */
export function importTariffPeriods(cats, departures, llmPeriods, { warn = () => {} } = {}) {
  const ids = { n: 0 };
  const pid = () => `imp-${++ids.n}`;
  const base = gridFormules(cats);
  const periods = [{ id: pid(), name: "Toute l'année", from: "01/01", to: "31/12", supplement: 0, formules: clone(base) }];

  // 2. Offres et grilles datées (« Happy New Year »…) : chaque package de l'offre est rattaché à un
  //    package de la grille principale de même niveau (« Package Confort 4★ » = « Confort 4★ »),
  //    sinon créé comme package propre à la période ; ses hôtels inconnus sont ajoutés au package.
  //    Ce qui est ajouté n'est proposé que dans cette période (absent = non proposé ailleurs).
  for (const p of Array.isArray(llmPeriods) ? llmPeriods : []) {
    const name = str(p?.name).trim() || "Période spéciale";
    const starts = (Array.isArray(p?.departures) ? p.departures : []).map((x) => str(x).trim()).filter((x) => dayOfYear(x) !== null);
    const ordered = [...new Set(starts)].sort((x, y) => seasonOrder(x) - seasonOrder(y));
    const from = ordered[0] ?? str(p?.from).trim();
    const to = ordered[ordered.length - 1] ?? (str(p?.to).trim() || from);
    if (dayOfYear(from) === null || dayOfYear(to) === null) {
      warn(`Offre « ${name} » : dates illisibles (« ${from} → ${to} »), période non créée. Créez-la dans Hôtels & Formules › Tarifs par période.`);
      continue;
    }
    const listed = Array.isArray(p?.formules) ? p.formules : [];
    let formules = clone(base);
    if (listed.length) {
      formules = {};
      // Packages de la grille principale : non proposés, sauf ceux que l'offre reprend (ci-dessous).
      for (const c of cats) formules[String(c.id)] = { open: false, hotels: clone(base[String(c.id)]?.hotels || {}) };
      for (const lp of listed) {
        let c = cats.find((x) => sameFormule(x.label, lp?.label));
        if (!c) {
          c = newCategory(lp);
          cats.push(c);
          warn(`Offre « ${name} » : package « ${c.label} » créé, proposé seulement pendant cette période.`);
        }
        const circuit = c.mode === "circuit" && (c.hotels || []).length > 1;
        const valueOf = (cols) => colsFor(c, lp?.tableHeaders, cols);
        const global = Array.isArray(lp?.prices) && lp.prices.some((v) => price(v) > 0) ? valueOf(lp.prices) : null;
        const hotels = {};
        for (const h of c.hotels || []) hotels[String(h.id)] = { open: false, cols: periodCols(c, h.cols) };
        for (const lh of Array.isArray(lp?.hotels) ? lp.hotels : []) {
          let h = (c.hotels || []).find((x) => sameHotelName(x.name, lh?.name));
          if (!h) {
            h = { id: uid(), name: str(lh?.name, "Hôtel"), city: str(lh?.city), stars: Math.min(5, Math.max(1, num(lh?.stars, 4))), nights: num(lh?.nights, 0), cols: (c.tableHeaders || []).slice(4).map(() => "0"), allotment: [], blockWhenFull: false };
            c.hotels.push(h);
            if (!c.created) warn(`Offre « ${name} » : hôtel « ${h.name} » ajouté au package « ${c.label} », proposé seulement pendant cette période.`);
          }
          hotels[String(h.id)] = { open: true, cols: valueOf(lh?.cols) };
        }
        if (circuit) {
          // Circuit : toutes les étapes, au prix de la formule (le plus élevé des étapes à défaut).
          const width = (c.tableHeaders || []).length - 4;
          const top = global || Array.from({ length: width }, (_, i) => {
            const vals = Object.values(hotels).map((x) => x.cols[i]);
            return vals[0] === null ? null : String(Math.max(0, ...vals.map((v) => price(v))));
          });
          for (const h of c.hotels) hotels[String(h.id)] = { open: true, cols: [...top] };
        }
        formules[String(c.id)] = { open: true, hotels };
      }
    }
    periods.push({ id: pid(), name, from, to, supplement: Math.max(0, Math.round(num(p?.supplement, 0))), formules });
  }

  // 3. Suites de départs à supplément ou libellé imprimé (hors grilles spéciales).
  const special = periods.slice(1);
  const covered = (d) => special.some((p) => inDates(d.from, p.from, p.to));
  const sorted = [...departures].sort((a, b) => seasonOrder(a.from) - seasonOrder(b.from));
  const sig = (d) => (covered(d) || !d.supplement ? "" : String(d.supplement));
  let group = [];
  const flush = () => {
    if (!group.length) return;
    const first = group[0];
    const last = group[group.length - 1];
    const supp = first.supplement || 0;
    const name = `Supplément +${supp} DH`;
    periods.push({ id: pid(), name, from: first.from, to: last.from, supplement: supp, formules: clone(base) });
    group = [];
  };
  for (const d of sorted) {
    const s = sig(d);
    if (s && group.length && sig(group[0]) === s) group.push(d);
    else {
      flush();
      if (s) group.push(d);
    }
  }
  flush();

  if (periods.length > 1) {
    warn(`Tarifs par période créés : ${periods.map((p) => (p.from === "01/01" && p.to === "31/12" ? p.name : `${p.name} (${p.from} → ${p.to}${p.supplement ? `, +${p.supplement} DH/pers.` : ""})`)).join(", ")}. Vérifiez les packages, hôtels et prix de chaque période dans Hôtels & Formules › Tarifs par période.`);
  }
  for (const c of cats) delete c.created;
  // Les départs ne portent plus ni supplément ni libellé : c'est leur période qui les donne.
  const departureDates = departures.map((d) => {
    const out = { ...d };
    delete out.supplement;
    delete out.label;
    return out;
  });
  return { tariffPeriods: periods, departureDates };
}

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
 * Rasterize PDF pages to JPEG data-URLs — the fallback for scanned
 * brochures with no text layer. Canvas creation/encoding is injected so the
 * browser (HTMLCanvasElement) and the node test script (@napi-rs/canvas)
 * share the same rendering path.
 */
export async function renderPdfPagesWithLib(
  pdfjsLib,
  bytes,
  { createCanvas, encode, maxPages = 10, maxDim = 1600 }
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
    for (let p = 1; p <= n; p++) {
      const page = await doc.getPage(p);
      const base = page.getViewport({ scale: 1 });
      const scale = Math.min(2, maxDim / Math.max(base.width, base.height));
      const viewport = page.getViewport({ scale });
      const canvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
      const ctx = canvas.getContext("2d");
      await page.render({ canvasContext: ctx, viewport, canvas }).promise;
      images.push(await encode(canvas));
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
    encode: (canvas) => canvas.toDataURL("image/jpeg", 0.8),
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

/**
 * Compare LLM taxonomy values against what exists.
 * @returns {{ matches: {country, continent, destinationId, tourId, adventureId},
 *             missing: Array<{type, typeLabel, name}> }}
 * `type` ∈ country|continent|destinations|tours|adventures.
 */
export function diffTaxonomy(basic, { countryOptions, continents, destinations, tours, adventures }) {
  const missing = [];
  const matches = { country: null, continent: null, destinationId: "", tourId: "", adventureId: "" };

  const findOption = (list, value) =>
    list.find((o) => normalizeName(o) === normalizeName(value));
  const findDoc = (docs, value) =>
    (docs || []).find((d) => normalizeName(d.name) === normalizeName(value));

  if (basic.country) {
    const hit = findOption(countryOptions, basic.country);
    if (hit) matches.country = hit;
    else missing.push({ type: "country", typeLabel: "Pays", name: basic.country });
  }
  if (basic.continent) {
    const hit = findOption(continents, basic.continent);
    if (hit) matches.continent = hit;
    else missing.push({ type: "continent", typeLabel: "Continent", name: basic.continent });
  }

  const collections = [
    { type: "destinations", typeLabel: "Destination", values: basic.destinations, docs: destinations, idKey: "destinationId" },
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

/** Sane defaults for taxonomy docs created from the checklist. */
export function taxonomyCreatePayload(type, name) {
  switch (type) {
    case "destinations":
      return { name, emoji: "", listing: "", rating: "", gradient: "", status: "published" };
    case "tours":
      return { name, emoji: "", loc: "", nights: "", price: "", offer: "", status: "published" };
    case "adventures":
      return { name, emoji: "", category: "", gradient: "", status: "published" };
    default:
      return { name, status: "published" };
  }
}

let _uid = 100;
const uid = () => ++_uid;
const str = (v, fallback = "") => (typeof v === "string" ? v : v == null ? fallback : String(v));
const num = (v, fallback = 0) => (Number.isFinite(Number(v)) ? Number(v) : fallback);

/**
 * Assemble the full editor data blob from the LLM's `data` — same shape the
 * package editor (PackageeditorPage) reads/writes, with ids and defaults.
 */
export function buildPackageData(llm, { title } = {}) {
  const d = llm?.data || {};
  const basic = llm?.basic || {};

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
  const hotelCategories = (Array.isArray(d.hotelCategories) ? d.hotelCategories : []).map((c) => {
    const roomCols = (Array.isArray(c?.tableHeaders) ? c.tableHeaders : [])
      .map((h) => str(h))
      .filter((h) => h && !FIXED_HEADERS.some((f) => normalizeName(f) === normalizeName(h)));
    const headers = [...FIXED_HEADERS, ...(roomCols.length ? roomCols : ["Double"])];
    const nCols = headers.length - FIXED_HEADERS.length;
    return {
      id: uid(),
      label: str(c?.label, "Formule"),
      basePrice: str(c?.basePrice, ""),
      tableHeaders: headers,
      hotels: (Array.isArray(c?.hotels) ? c.hotels : []).map((h) => {
        const cols = (Array.isArray(h?.cols) ? h.cols : []).map((v) => str(v, "0"));
        while (cols.length < nCols) cols.push("0");
        return {
          id: uid(),
          name: str(h?.name, "Hôtel"),
          city: str(h?.city),
          stars: Math.min(5, Math.max(1, num(h?.stars, 4))),
          nights: num(h?.nights, 0),
          cols: cols.slice(0, nCols),
          allotment: [],
          blockWhenFull: false,
        };
      }),
      note: str(c?.note),
    };
  });

  const DDMM = /^\d{2}\/\d{2}$/;
  const departureDates = (Array.isArray(d.departureDates) ? d.departureDates : [])
    .filter((x) => DDMM.test(str(x?.from)) && DDMM.test(str(x?.to)))
    .map((x) => ({ id: uid(), from: x.from, to: x.to }));

  const suppliments = (Array.isArray(d.suppliments) ? d.suppliments : []).map((s, i) => ({
    id: uid(),
    key: str(s?.key, `sup-${i + 1}`),
    label: str(s?.label),
    icon: str(s?.icon, "⭐"),
    pricePerPax: num(s?.pricePerPax, 0),
  }));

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

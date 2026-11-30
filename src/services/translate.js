// Automatic content translation for dashboard-authored products.
// One LLM call per product, made by the API (POST /v1/ai/translate — the
// DeepSeek key lives there, never in the front): the full translatable subset
// is sent as JSON and the API returns { en: {…}, ar: {…} } with the exact same
// shape. The result is stored inside the product's `data.i18n` and overlaid
// on the original content by `localizeData()` when the visitor's locale is
// en/ar. extractTranslatable/localizeData are pure (also used by the public site).

import { request } from "./api";
import { aiStatus } from "./ai";

/** Resolves to true when the API has translation configured — callers can skip silently otherwise. */
export const translationConfigured = async () => !!(await aiStatus()).translate;

/* ── translatable subset (same shape in, same shape out) ────────────────── */
const TOP_FIELDS = [
  "destination",
  "destinationAccent",
  "description",
  "tagline",
  "subtitleItalic",
  "durationLabel",
  "periodLabel",
  "itineraryTitle",
  "priceFromLabel",
  "country",
  // Informations du chapitre « Documents de voyage » (une par ligne).
  "documentsNotes",
];

const clean = (obj) => {
  Object.keys(obj).forEach((k) => {
    const v = obj[k];
    if (v == null || v === "" || (Array.isArray(v) && !v.length)) delete obj[k];
  });
  return obj;
};

export function extractTranslatable(data) {
  const out = {};
  TOP_FIELDS.forEach((f) => {
    if (typeof data?.[f] === "string" && data[f].trim()) out[f] = data[f];
  });
  if (Array.isArray(data?.sections)) {
    out.sections = data.sections.map((s) =>
      clean({
        title: s.title,
        badge: s.badge,
        items: (s.items || []).map((it) => clean({ text: it.text })),
      })
    );
  }
  if (Array.isArray(data?.days)) {
    out.days = data.days.map((d) =>
      clean({
        title: d.title,
        theme: d.theme,
        badge: d.badge,
        activities: (d.activities || []).map((a) => clean({ label: a.label })),
      })
    );
  }
  if (Array.isArray(data?.hotelCategories)) {
    out.hotelCategories = data.hotelCategories.map((c) => clean({ label: c.label }));
  }
  if (Array.isArray(data?.suppliments)) {
    out.suppliments = data.suppliments.map((sp) =>
      clean({
        label: sp.label,
        description: typeof sp.description === "string" ? sp.description : undefined,
        // Même longueur que l'original : la traduction se superpose ligne à ligne (overlay par index).
        includes: Array.isArray(sp.includes) ? sp.includes.map((x) => (typeof x === "string" ? x : "")) : undefined,
      })
    );
  }
  return clean(out);
}

/* deep overlay of a translated subset onto the original data (arrays by index) */
function overlay(base, tr) {
  if (tr == null) return base;
  if (Array.isArray(base) && Array.isArray(tr)) {
    return base.map((item, i) => overlay(item, tr[i]));
  }
  if (typeof base === "object" && base !== null && typeof tr === "object") {
    const out = { ...base };
    Object.keys(tr).forEach((k) => {
      if (k in out) out[k] = overlay(out[k], tr[k]);
    });
    return out;
  }
  if (typeof tr === "string" && tr.trim()) return tr;
  return base;
}

/** Localized copy of a product data blob for the given UI locale. */
export function localizeData(data, locale) {
  if (!data || locale === "fr" || !data.i18n?.[locale]) return data;
  const localized = overlay(data, data.i18n[locale]);
  localized.i18n = data.i18n;
  return localized;
}

/**
 * Translate a product data blob → { en, ar } subsets (one API call).
 * Throws an ApiError with a readable message — code 503 when the API has no
 * translation key configured, 502 when the model failed.
 */
export async function translateProductData(data) {
  const source = extractTranslatable(data);
  if (!Object.keys(source).length) return null;
  const { en, ar } = await request("POST", "/v1/ai/translate", { body: { source } });
  return { en, ar };
}

/**
 * Empreinte courte des textes source (djb2 sur le JSON) : gardée avec la traduction pour savoir,
 * plus tard, si les textes ont changé depuis (étiquette « Traduction à refaire » au dashboard).
 */
export function sourceFingerprint(value) {
  const s = JSON.stringify(value ?? null);
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}

/** Convenience: returns a copy of `data` with refreshed data.i18n (date `at`, empreinte `src`). */
export async function withTranslations(data) {
  const tr = await translateProductData(data);
  if (!tr) return data;
  return { ...data, i18n: { en: tr.en, ar: tr.ar, at: new Date().toISOString(), src: sourceFingerprint(extractTranslatable(data)) } };
}
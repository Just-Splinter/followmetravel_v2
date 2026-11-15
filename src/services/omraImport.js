// Import d'un programme Omra depuis son flyer (PDF ou image WhatsApp) et
// traduction de ses textes. L'analyse est faite par l'API (modèle vision,
// POST /v1/ai/pdf-omra) : le flyer est toujours envoyé en images, car les
// tableaux de prix ne survivent pas à l'extraction de texte.
import { normalizeOmra, omraId } from "./omra";

const IMAGE_TYPES = /^image\/(jpeg|png|webp)$/;
export const OMRA_IMPORT_ACCEPT = "application/pdf,image/jpeg,image/png,image/webp";
const MAX_PAGES = 4;
const MAX_DIM = 2000;

/** Image (File) → data-URL JPEG redimensionnée (≤ 2000 px). */
async function imageToJpeg(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = () => reject(new Error("Image illisible."));
      i.src = url;
    });
    const scale = Math.min(1, MAX_DIM / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement("canvas");
    c.width = Math.round(img.naturalWidth * scale);
    c.height = Math.round(img.naturalHeight * scale);
    c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
    return c.toDataURL("image/jpeg", 0.85);
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** PDF (File) → { text, images } : texte éventuel + toujours les pages en images. */
async function pdfToContent(file) {
  const [{ extractTextWithLib, renderPdfPagesWithLib }, lib, worker] = await Promise.all([
    import("./pdfIngest"),
    import("pdfjs-dist"),
    import("pdfjs-dist/build/pdf.worker.min.mjs?url"),
  ]);
  lib.GlobalWorkerOptions.workerSrc = worker.default;
  const buf = await file.arrayBuffer();
  const text = await extractTextWithLib(lib, new Uint8Array(buf.slice(0))).catch(() => "");
  const images = await renderPdfPagesWithLib(lib, new Uint8Array(buf.slice(0)), {
    maxPages: MAX_PAGES,
    maxDim: MAX_DIM,
    createCanvas: (w, h) => Object.assign(document.createElement("canvas"), { width: w, height: h }),
    encode: (canvas) => canvas.toDataURL("image/jpeg", 0.85),
  });
  if (!images.length) throw new Error("PDF illisible : aucune page exploitable.");
  return { text: text.slice(0, 20000), images };
}

/** Fichier du flyer → contenu à envoyer à l'API. */
export async function flyerContent(file) {
  if (!file) throw new Error("Aucun fichier.");
  if (file.type === "application/pdf" || /\.pdf$/i.test(file.name || "")) return pdfToContent(file);
  if (IMAGE_TYPES.test(file.type)) return { text: "", images: [await imageToJpeg(file)] };
  throw new Error("Format non pris en charge : PDF, JPEG, PNG ou WebP.");
}

/** Réponse de l'API → programme v2 normalisé, ids attribués, brouillon. */
export function omraFromAi(json) {
  const o = json?.omra && typeof json.omra === "object" ? json.omra : {};
  const tiers = (o.tiers || []).map((t, i) => ({ ...t, id: t.id || `t${i + 1}` }));
  const prog = normalizeOmra({
    ...o,
    v: 2,
    lang: "ar",
    tiers,
    departures: (o.departures || []).map((d) => ({ ...d, id: omraId("d") })),
    formulas: (o.formulas || []).map((f) => ({ ...f, id: omraId("f") })),
  });
  return { ...prog, status: "draft" };
}

/**
 * Flyer (PDF/image) → { omra, model } : programme prêt pour le formulaire,
 * en brouillon. `request` injectable pour les tests.
 */
export async function importOmraFlyer(file, { request } = {}) {
  const content = await flyerContent(file);
  const send = request || (await import("./api.js")).request;
  const json = await send("POST", "/v1/ai/pdf-omra", { body: content });
  return { omra: omraFromAi(json), model: json?._model || "" };
}

/**
 * Traduit les textes arabes (titre, sous-titre, inclus, remarques, gammes) et
 * translittère les noms d'hôtels → programme mis à jour (champs FR/EN vides remplis).
 */
export async function translateOmra(o, { request } = {}) {
  const send = request || (await import("./api.js")).request;
  const src = o.text?.[o.lang || "ar"] || {};
  const hotels = [...new Set((o.formulas || []).flatMap((f) => [f.makkah.name, f.madinah.name]).filter(Boolean))];
  const res = await send("POST", "/v1/ai/omra-translate", {
    body: { from: o.lang || "ar", text: src, tiers: (o.tiers || []).map((t) => t[o.lang || "ar"] || ""), hotels },
  });
  const latin = Object.fromEntries(hotels.map((h, i) => [h, res?.hotels?.[i] || ""]));
  const withLatin = (h) => ({ ...h, nameLatin: h.nameLatin || latin[h.name] || "" });
  // Ne remplit que les champs vides : une saisie FR/EN existante n'est jamais écrasée.
  const fill = (cur = {}, add = {}) => {
    const out = { ...cur };
    for (const [k, v] of Object.entries(add || {})) {
      const empty = Array.isArray(out[k]) ? !out[k].length : !out[k];
      if (empty && (Array.isArray(v) ? v.length : v)) out[k] = v;
    }
    return out;
  };
  const prog = normalizeOmra({
    ...o,
    text: { ...o.text, fr: fill(o.text.fr, res?.fr), en: fill(o.text.en, res?.en) },
    tiers: (o.tiers || []).map((t, i) => ({ ...t, fr: t.fr || res?.tiers?.fr?.[i] || "", en: t.en || res?.tiers?.en?.[i] || "" })),
    formulas: (o.formulas || []).map((f) => ({ ...f, makkah: withLatin(f.makkah), madinah: withLatin(f.madinah) })),
  });
  return { ...prog, ...(o.$id ? { $id: o.$id } : {}), ...(o.status ? { status: o.status } : {}) };
}

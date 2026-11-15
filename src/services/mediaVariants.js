// Versions optimisées des images du stockage (MinIO / S3).
//
// À l'envoi d'une image, l'API enregistre aussi des copies WebP redimensionnées
// (api/src/storage/image-variants.ts) : `${MEDIA}/_v/<id>/w640.webp`, w1280,
// w1920. Les originaux (jusqu'à ~2 Mo) restent la référence et le secours :
// une image envoyée avant cette version n'a pas de copies tant que le script
// d'optimisation n'a pas été lancé (api/src/cli/optimize-images.ts) — le site
// retombe alors sur l'original (erreur de chargement → URL d'origine).

const MEDIA_URL = (import.meta.env.VITE_MEDIA_URL || "").replace(/\/$/, "");

/** Largeurs générées par l'API (doit rester aligné sur VARIANT_WIDTHS côté API). */
export const VARIANT_WIDTHS = [640, 1280, 1920];

// Originaux sans copies (404 déjà vu) : on ne retente pas pendant la visite.
const missing = new Set();

/** Id du fichier si `url` est une image du stockage (pas déjà une copie), sinon null. */
export function mediaId(url, base = MEDIA_URL) {
  if (!base || typeof url !== "string" || !url.startsWith(`${base}/`)) return null;
  const rest = url.slice(base.length + 1);
  if (!rest || rest.includes("/") || rest.includes("?") || rest.includes("#")) return null;
  let id;
  try {
    id = decodeURIComponent(rest);
  } catch {
    return null;
  }
  return /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,35}$/.test(id) ? id : null;
}

/** URL de la copie WebP de largeur `width` (une des VARIANT_WIDTHS), ou null. */
export function mediaVariant(url, width, base = MEDIA_URL) {
  const id = mediaId(url, base);
  if (!id || missing.has(url) || !VARIANT_WIDTHS.includes(width)) return null;
  return `${base}/_v/${encodeURIComponent(id)}/w${width}.webp`;
}

/** `srcset` des copies (« … 640w, … 1280w, … 1920w »), ou null si l'image n'en a pas. */
export function mediaSrcSet(url, base = MEDIA_URL) {
  if (!mediaId(url, base) || missing.has(url)) return null;
  return VARIANT_WIDTHS.map((w) => `${mediaVariant(url, w, base)} ${w}w`).join(", ");
}

/** Plus petite largeur générée couvrant `cssWidth` pixels CSS à la densité de l'écran (≤ 2). */
export function pickWidth(cssWidth, dpr = typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1) {
  const need = cssWidth * Math.min(Math.max(dpr, 1), 2);
  return VARIANT_WIDTHS.find((w) => w >= need) || VARIANT_WIDTHS[VARIANT_WIDTHS.length - 1];
}

/** À appeler quand une copie n'a pas pu être chargée : l'original sera utilisé. */
export function markVariantMissing(url) {
  if (url) missing.add(url);
}

const resolved = new Map();

/**
 * URL à afficher pour une image de fond (`background-image`) : la copie de la
 * bonne largeur une fois chargée, sinon l'original. La promesse se résout quand
 * l'image est dans le cache du navigateur (affichage immédiat).
 */
export function resolveMediaImage(url, cssWidth) {
  if (!url) return Promise.resolve(url);
  const variant = mediaVariant(url, pickWidth(cssWidth));
  if (!variant || typeof Image === "undefined") return Promise.resolve(url);
  const key = variant;
  if (!resolved.has(key)) {
    resolved.set(
      key,
      new Promise((resolve) => {
        const img = new Image();
        img.decoding = "async";
        img.onload = () => resolve(variant);
        img.onerror = () => {
          markVariantMissing(url);
          resolve(url);
        };
        img.src = variant;
      }),
    );
  }
  return resolved.get(key);
}

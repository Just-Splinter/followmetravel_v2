import sharp from "sharp";

/**
 * Copies optimisées des images du stockage (hero, photos des voyages, hôtels).
 *
 * Les originaux envoyés depuis le dashboard pèsent souvent 1 à 2 Mo (photos
 * 4 000 px) et étaient affichés tels quels sur le site. À l'envoi, l'API
 * enregistre aussi des WebP redimensionnés à côté de l'original :
 *
 *   _v/<id>/w640.webp   _v/<id>/w1280.webp   _v/<id>/w1920.webp
 *
 * URL publique : `${MEDIA_PUBLIC_URL}/_v/<id>/w<largeur>.webp`. Le site
 * (src/services/mediaVariants.js) les choisit selon l'écran (srcset,
 * image-set) et retombe sur l'original si elles n'existent pas. Les ids de
 * fichiers ne commencent jamais par « _ » ni ne contiennent « / »
 * (common/ids.ts) : aucune collision possible avec un fichier envoyé.
 *
 * Images envoyées avant cette version : `node dist/cli/optimize-images.js`.
 */

/** Largeurs générées — alignées sur VARIANT_WIDTHS de src/services/mediaVariants.js (site). */
export const VARIANT_WIDTHS = [640, 1280, 1920] as const;
export const VARIANT_QUALITY = 78;
export const VARIANT_PREFIX = "_v/";
/** Au-delà (≈ 60 Mpx), on n'essaie pas de décoder l'image. */
const MAX_INPUT_PIXELS = 60_000_000;

/** Types d'images optimisées (GIF exclu : animation perdue). */
const OPTIMIZABLE = /^image\/(jpeg|png|webp|avif)$/;

export function isOptimizableImage(mime: string | undefined | null): boolean {
  return OPTIMIZABLE.test(String(mime ?? "").toLowerCase());
}

/** Clé d'une copie : `_v/<id>/w<largeur>.webp`. */
export function variantKey(id: string, width: number): string {
  return `${VARIANT_PREFIX}${id}/w${width}.webp`;
}

/** Vrai pour une clé de copie (à ne jamais ré-optimiser). */
export function isVariantKey(key: string): boolean {
  return key.startsWith(VARIANT_PREFIX);
}

/**
 * Clés du bucket à optimiser (script optimize-images) : les originaux dont
 * il manque au moins une copie (toutes avec `force`). Le type (image ou
 * non) est vérifié ensuite, objet par objet.
 */
export function pendingOriginals(keys: Iterable<string>, force = false): string[] {
  const all = new Set(keys);
  return [...all]
    .filter((k) => !isVariantKey(k) && !k.includes("/"))
    .filter((k) => force || VARIANT_WIDTHS.some((w) => !all.has(variantKey(k, w))))
    .sort();
}

export type ImageVariant = { width: number; key: string; buffer: Buffer };

/**
 * Copies WebP de l'image : une par largeur, sans agrandissement (une image de
 * 1 000 px donne trois copies de 640, 1 000 et 1 000 px — les URLs restent
 * prévisibles pour le site). Orientation EXIF appliquée, métadonnées retirées.
 */
export async function renderVariants(id: string, input: Buffer): Promise<ImageVariant[]> {
  const out: ImageVariant[] = [];
  for (const width of VARIANT_WIDTHS) {
    const buffer = await sharp(input, { limitInputPixels: MAX_INPUT_PIXELS, failOn: "error" })
      .rotate()
      .resize({ width, withoutEnlargement: true })
      .webp({ quality: VARIANT_QUALITY, effort: 4 })
      .toBuffer();
    out.push({ width, key: variantKey(id, width), buffer });
  }
  return out;
}

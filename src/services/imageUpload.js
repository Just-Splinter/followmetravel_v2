// Envoi d'une photo choisie au dashboard (slides de l'accueil, page contact, avatar du
// Concierge) : réduite à une largeur utile et réencodée en webp avant l'envoi — les
// originaux font souvent plusieurs Mo. Si le navigateur ne sait pas la décoder ou
// l'encoder, le fichier d'origine part tel quel (l'API vérifie type et taille).
import storage from "./storage";

/** Types acceptés par l'API (storage.controller : ALLOWED_MIME, images). */
export const IMAGE_ACCEPT = "image/jpeg,image/png,image/webp,image/avif,image/gif";
const MAX_SOURCE_BYTES = 20 * 1024 * 1024;

/** Message d'erreur si le fichier ne peut pas être envoyé, sinon null. */
export function imageProblem(file) {
  if (!file) return "Aucun fichier choisi.";
  if (!/^image\/(jpeg|png|webp|avif|gif)$/.test(file.type)) return "Choisissez une image JPG, PNG ou WebP.";
  if (file.size > MAX_SOURCE_BYTES) return "Image trop lourde : 20 Mo au plus.";
  return null;
}

async function downscaleToWebp(blob, maxW, quality) {
  const bmp = await createImageBitmap(blob);
  const s = Math.min(1, maxW / bmp.width);
  const w = Math.round(bmp.width * s);
  const h = Math.round(bmp.height * s);
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  canvas.getContext("2d").drawImage(bmp, 0, 0, w, h);
  bmp.close?.();
  const out = await new Promise((r) => canvas.toBlob(r, "image/webp", quality));
  if (!out || out.type !== "image/webp") throw new Error("Encodage webp impossible");
  return out;
}

/**
 * Réduit (largeur max `maxW`) puis envoie l'image. GIF envoyé tel quel (animation).
 * @returns {Promise<{ fileId: string, url: string }>}
 */
export async function uploadImage(file, { maxW = 1600, quality = 0.82, name = file?.name || "image" } = {}) {
  let toSend = file;
  if (file.type !== "image/gif") {
    try {
      const webp = await downscaleToWebp(file, maxW, quality);
      // On ne garde la version webp que si elle est plus légère.
      if (webp.size < file.size) toSend = new File([webp], String(name).replace(/\.[^.]+$/, "") + ".webp", { type: "image/webp" });
    } catch {
      toSend = file;
    }
  }
  const res = await storage.upload(toSend);
  return { fileId: res.$id, url: String(storage.getView(res.$id)) };
}

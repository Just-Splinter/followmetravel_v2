// Programme source d'un voyage ou d'une Omra importé(e) (brochure du bucket privé) :
// fonctions partagées par components/SourceDocument.jsx et les pages.
import { brochureLink, parseBrochure } from "./brochure";

/** Fiche brochure d'un document (attribut `brochure`), ou null. */
export const sourceOf = (doc) => parseBrochure(doc?.brochure);

export const kindLabel = (b) => (b?.mimeType === "application/pdf" ? "PDF" : "image");

/**
 * Ouvre la source dans un nouvel onglet. L'onglet est ouvert tout de suite (sinon le
 * navigateur bloque la fenêtre ouverte après l'attente du lien signé), puis dirigé vers le lien.
 */
export async function openSource(brochure) {
  const w = window.open("", "_blank");
  try {
    const url = await brochureLink(brochure.fileId);
    if (w) {
      w.opener = null;
      w.location.replace(url);
    } else {
      window.open(url, "_blank", "noopener");
    }
  } catch (e) {
    w?.close();
    throw e;
  }
}


// Page « Visiter le Maroc » (/maroc) : voyages au Maroc pour les visiteurs
// venus de l'étranger. Module pur, sans navigateur.
import { isPublicPackage, packageDestinationId, sameName } from "./destinations";

export const MOROCCO_PATH = "/maroc";

/** « Maroc », « Morocco », « المغرب » (accents et casse ignorés). */
export function isMorocco(name) {
  const s = String(name || "").trim();
  return !!s && (sameName(s, "Maroc") || sameName(s, "Morocco") || s === "المغرب");
}

/**
 * Voyages publiés au Maroc : rattachés à une destination « Maroc » du CMS, ou
 * dont le pays est le Maroc. Aucun : l'entrée du menu reste cachée.
 */
export function moroccoPackages(products, destinations, now = new Date()) {
  const ids = new Set((destinations || []).filter((d) => isMorocco(d?.name)).map((d) => d.$id));
  return (products || []).filter((p) => isPublicPackage(p, now) && (ids.has(packageDestinationId(p)) || isMorocco(p.country)));
}

/** Destination pré-remplie dans la demande de voyage sur mesure, dans la langue du visiteur. */
export const moroccoLabel = (locale) => (locale === "en" ? "Morocco" : locale === "ar" ? "المغرب" : "Maroc");

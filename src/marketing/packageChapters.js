// Chapitres de la fiche voyage, dans l'ordre : Programme, Offre comprend,
// Activités & Sorties, Documents de voyage, puis dates, conditions, carte.
// Sections du Catalogue :
//   - un seul chapitre « Activités & Sorties » qui regroupe toutes les
//     sections créées (activités, dîner croisière, excursions…), chacune
//     comme un élément du chapitre — plus d'onglet par section ;
//   - la section « ce qui est compris » (Offre comprend, Le prix
//     comprend…) dans son propre chapitre, juste après le Programme.
// Les titres sont libres : la section « compris » est reconnue à son titre,
// en français, anglais ou arabe.
import { normalizeRequiredDocs } from "../services/bookingLogic";
import { sameName } from "./destinations";
import { sectionFeePrice } from "./packageOptions";

const INCLUDED = /comprend|inclu|what'?s included|يشمل|يتضمن/i;

/** Section « ce qui est compris » ? */
export const isIncludedSection = (section) => INCLUDED.test(String(section?.title || ""));

/**
 * Sections réparties en deux groupes, chacune avec son index d'origine
 * (`index`) pour des ancres stables (#ch-s<index>) :
 * { activities: [...], included: [...] }. Une section d'activités sans
 * élément ni badge (vide) n'est pas affichée.
 */
export function sectionGroups(sections = []) {
  const list = (sections || []).map((section, index) => ({ section, index }));
  const filled = (x) => (x.section.items || []).some((it) => String(it?.text || "").trim()) || !!String(x.section.badge || "").trim() || sectionFeePrice(x.section) > 0;
  return {
    activities: list.filter((x) => !isIncludedSection(x.section) && String(x.section.title || "").trim() && filled(x)),
    included: list.filter((x) => isIncludedSection(x.section)),
  };
}

/**
 * La section porte-t-elle déjà le nom du chapitre (« Activités & Sorties ») ?
 * Ses éléments s'affichent alors directement, sans sous-titre répété.
 */
export const isChapterSection = (section, chapterTitle) => sameName(section?.title, chapterTitle);

/**
 * Documents de voyage d'un package : ses pièces si l'équipe les a définies
 * (rubrique « Documents de voyage » de l'éditeur), sinon celles de l'agence —
 * même règle que l'API (booking.service requiredDocuments). La validité du
 * passeport n'est citée que si un passeport peut être demandé.
 * `notes` : informations propres au voyage (une par ligne) ; quand il y en a,
 * elles remplacent les textes par défaut (passeport, visa, envoi en ligne).
 */
export function travelDocuments(pkg, agency = {}) {
  const docs = normalizeRequiredDocs(Array.isArray(pkg?.requiredDocuments) ? pkg.requiredDocuments : agency.requiredDocumentsDefault);
  const months = Number(agency.passportValidityMonths) || 0;
  const passport = docs.some((d) => d.kind === "passport" || d.kind === "passport_or_cin");
  const notes = String(pkg?.documentsNotes || "")
    .split(/\r?\n/)
    .map((l) => l.replace(/^\s*[-•·*]\s*/, "").trim())
    .filter(Boolean);
  return { docs, passportMonths: passport && months > 0 ? months : 0, notes };
}

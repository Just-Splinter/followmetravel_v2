import { localizeData } from "../services/translate";

/**
 * Document « package » de l'API → objet voyage utilisé par la fiche et la
 * page de réservation : `data` (objet ou JSON) localisé, plus les champs de
 * premier niveau du document.
 */
export function packageFromDoc(doc, locale) {
  if (!doc) return null;
  let raw = doc.data;
  if (typeof raw !== "object" || raw === null) {
    try {
      raw = JSON.parse(raw) || {};
    } catch {
      raw = {};
    }
  }
  const d = localizeData(raw, locale);
  // Des voyages ont enregistré le continent comme pays (« Afrique », traduit « Africa ») :
  // dans ce cas, le pays du document (« Égypte ») l'emporte.
  const continentAsCountry = !!raw.country && [doc.continent, raw.continent].filter(Boolean).includes(raw.country);
  const country = continentAsCountry ? doc.country || "" : d.country || doc.country;
  return { ...d, $id: doc.$id, title: doc.title, basePrice: doc.basePrice, country };
}

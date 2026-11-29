// Cartes « hôtel » de la fiche package (section Formules & hôtels) : une
// carte par hôtel de la formule choisie, avec photo, étoiles, nuits et prix
// par personne selon la chambre. Pur (testé dans packageHotels.test.js).
import { formuleMode } from "../services/formules";
import { hotelGallery } from "../services/hotelMedia";
import { roomTypesFor } from "../services/roomTypes";

const parsePrice = (str) => parseFloat(String(str ?? "0").replace(/\s/g, "").replace(",", ".")) || 0;

/** Ids des hôtels du catalogue référencés par les formules (pour charger leurs photos). */
export function catalogHotelIds(categories) {
  return [...new Set((categories || []).flatMap((c) => (c.hotels || []).map((h) => h.hotelId)).filter(Boolean).map(String))];
}

/**
 * Formule → { mode, cards } ; `catalog` = { [hotelId]: doc hôtel du catalogue }
 * (photos, étoiles, ville). Les photos sont celles de la fiche hôtel
 * (`photos` : galerie, première = couverture) ; un hôtel sans photo n'en
 * reçoit aucune autre (ni de la ville, ni du voyage) : la carte affiche un
 * visuel neutre.
 * mode « circuit » : les hôtels sont des étapes (même groupe partout) ;
 * « sejour » : des alternatives, une seule est réservée.
 */
export function hotelCards(category, { catalog = {}, tripNights = 0 } = {}) {
  if (!category) return { mode: "sejour", cards: [] };
  const mode = formuleMode(category, tripNights);
  const types = roomTypesFor(category);
  const cards = (category.hotels || []).map((h, i) => {
    const doc = h.hotelId ? catalog[String(h.hotelId)] : null;
    const photos = doc ? hotelGallery(doc) : [];
    const prices = types
      .map((rt) => ({ key: rt.key, label: rt.label, price: parsePrice(h.cols?.[rt.colIdx]) }))
      .filter((p) => p.price > 0);
    const stars = Math.min(5, Math.max(0, Math.round(Number(h.stars ?? doc?.stars) || 0)));
    return {
      index: i,
      key: h.id ?? i,
      hotelId: h.hotelId ? String(h.hotelId) : null,
      name: String(h.name || doc?.name || "").trim(),
      city: String(h.city || doc?.city || "").trim(),
      nights: Number(h.nights) || 0,
      stars,
      image: photos[0]?.url || "",
      photos,
      prices,
      from: prices.length ? Math.min(...prices.map((p) => p.price)) : parsePrice(category.basePrice),
    };
  });
  return { mode, cards };
}

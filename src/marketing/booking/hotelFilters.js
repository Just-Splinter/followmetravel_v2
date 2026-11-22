// Filtres et tri des hôtels de la réservation (« Packages disponibles ») :
// formule (package), étoiles, ville, confirmation immédiate, et tri par prix
// ou par étoiles. Module pur : les données viennent de GET stay-options.
import { cheapestPerPerson } from "../../services/bookingLogic";

export const SORTS = ["reco", "price_asc", "price_desc", "stars_desc"];
export const NO_FILTERS = { formula: "", stars: 0, city: "", instant: false };

const uniq = (list) => [...new Set(list.filter(Boolean))];
const instantOk = (h) => (h.options || []).some((o) => !o.onRequest);

/**
 * Ce qui peut être filtré : un groupe n'est proposé que s'il départage
 * vraiment (au moins deux valeurs, ou un mélange confirmé / à confirmer).
 */
export function hotelFacets(hotels = []) {
  const formulas = uniq(hotels.map((h) => h.formula));
  const stars = uniq(hotels.map((h) => Number(h.stars) || 0)).sort((a, b) => b - a);
  const cities = uniq(hotels.map((h) => h.city));
  const instantCount = hotels.filter(instantOk).length;
  return {
    formulas: formulas.length > 1 ? formulas : [],
    stars: stars.length > 1 ? stars : [],
    cities: cities.length > 1 ? cities : [],
    instant: instantCount > 0 && instantCount < hotels.length,
  };
}

/** Prix « à partir de » d'un hôtel, absent = en dernier quel que soit le sens. */
const priceOf = (h) => cheapestPerPerson(h);
function byPrice(dir) {
  return (a, b) => {
    const pa = priceOf(a);
    const pb = priceOf(b);
    if (pa === null || pb === null) return pa === null ? (pb === null ? 0 : 1) : -1;
    return dir * (pa - pb);
  };
}

/**
 * Hôtels affichés. `pinnedId` (l'hôtel déjà choisi) reste toujours visible,
 * même s'il ne correspond plus aux filtres ; « reco » garde l'ordre de l'API
 * avec `preferredId` (hôtel venu de la fiche voyage) en tête.
 */
export function filterSortHotels(hotels = [], filters = NO_FILTERS, sort = "reco", { pinnedId = null, preferredId = null } = {}) {
  const f = { ...NO_FILTERS, ...filters };
  const kept = hotels.filter((h) => {
    if (pinnedId && h.hotelId === pinnedId) return true;
    if (f.formula && h.formula !== f.formula) return false;
    if (f.stars && (Number(h.stars) || 0) !== f.stars) return false;
    if (f.city && h.city !== f.city) return false;
    if (f.instant && !instantOk(h)) return false;
    return true;
  });
  const list = [...kept];
  if (sort === "price_asc") list.sort(byPrice(1));
  else if (sort === "price_desc") list.sort(byPrice(-1));
  else if (sort === "stars_desc") list.sort((a, b) => (Number(b.stars) || 0) - (Number(a.stars) || 0) || byPrice(1)(a, b));
  else if (preferredId) list.sort((a, b) => (a.hotelId === preferredId ? -1 : b.hotelId === preferredId ? 1 : 0));
  return list;
}

/**
 * Filtres réellement appliqués : une valeur qui n'est plus proposée (autre
 * date, autre groupe) est ignorée, sinon la liste se viderait sans filtre visible.
 */
export function effectiveFilters(filters = NO_FILTERS, facets = hotelFacets()) {
  return {
    formula: facets.formulas.includes(filters.formula) ? filters.formula : "",
    stars: facets.stars.includes(filters.stars) ? filters.stars : 0,
    city: facets.cities.includes(filters.city) ? filters.city : "",
    instant: !!(facets.instant && filters.instant),
  };
}

/** Au moins un filtre actif (pour « Effacer les filtres »). */
export const hasFilters = (filters = NO_FILTERS) => !!(filters.formula || filters.stars || filters.city || filters.instant);

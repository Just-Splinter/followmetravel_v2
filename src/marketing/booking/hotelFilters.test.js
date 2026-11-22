import { describe, expect, it } from "vitest";
import { NO_FILTERS, effectiveFilters, filterSortHotels, hasFilters, hotelFacets } from "./hotelFilters";

const opt = (perPerson, onRequest = false) => ({ key: `o${perPerson}`, perPerson, total: perPerson * 2, onRequest });
const H = [
  { hotelId: "a", name: "Grand Ons", stars: 3, city: "Istanbul", formula: "Économique", options: [opt(7600), opt(9400)] },
  { hotelId: "b", name: "Grand Ant", stars: 3, city: "Istanbul", formula: "Économique", options: [opt(7650)] },
  { hotelId: "c", name: "Ramada", stars: 4, city: "Istanbul", formula: "Confort", options: [opt(9900, true)] },
  { hotelId: "d", name: "Hilton", stars: 5, city: "Bursa", formula: "Premium", options: [opt(12500)] },
];
const ids = (list) => list.map((h) => h.hotelId);

describe("hotelFacets", () => {
  it("propose formules, étoiles, villes et confirmation immédiate quand ils départagent", () => {
    expect(hotelFacets(H)).toEqual({
      formulas: ["Économique", "Confort", "Premium"],
      stars: [5, 4, 3],
      cities: ["Istanbul", "Bursa"],
      instant: true,
    });
  });
  it("n'affiche pas un filtre à une seule valeur", () => {
    expect(hotelFacets([H[0], H[1]])).toEqual({ formulas: [], stars: [], cities: [], instant: false });
    expect(hotelFacets([])).toEqual({ formulas: [], stars: [], cities: [], instant: false });
  });
});

describe("filterSortHotels", () => {
  it("trie par prix « à partir de » croissant et décroissant", () => {
    expect(ids(filterSortHotels(H, NO_FILTERS, "price_asc"))).toEqual(["a", "b", "c", "d"]);
    expect(ids(filterSortHotels(H, NO_FILTERS, "price_desc"))).toEqual(["d", "c", "b", "a"]);
  });
  it("trie par étoiles, puis par prix à étoiles égales", () => {
    expect(ids(filterSortHotels([H[1], H[0], H[3], H[2]], NO_FILTERS, "stars_desc"))).toEqual(["d", "c", "a", "b"]);
  });
  it("« recommandés » garde l'ordre de l'API avec l'hôtel venu de la fiche en tête", () => {
    expect(ids(filterSortHotels(H, NO_FILTERS, "reco", { preferredId: "c" }))).toEqual(["c", "a", "b", "d"]);
  });
  it("filtre par formule, étoiles, ville et confirmation immédiate", () => {
    expect(ids(filterSortHotels(H, { formula: "Économique" }))).toEqual(["a", "b"]);
    expect(ids(filterSortHotels(H, { stars: 4 }))).toEqual(["c"]);
    expect(ids(filterSortHotels(H, { city: "Bursa" }))).toEqual(["d"]);
    expect(ids(filterSortHotels(H, { instant: true }))).toEqual(["a", "b", "d"]);
  });
  it("l'hôtel déjà choisi reste affiché même hors filtre", () => {
    expect(ids(filterSortHotels(H, { formula: "Premium" }, "reco", { pinnedId: "a" }))).toEqual(["a", "d"]);
  });
  it("un hôtel sans prix passe en dernier dans les deux sens", () => {
    const list = [...H, { hotelId: "z", stars: 3, options: [] }];
    expect(ids(filterSortHotels(list, NO_FILTERS, "price_asc")).at(-1)).toBe("z");
    expect(ids(filterSortHotels(list, NO_FILTERS, "price_desc")).at(-1)).toBe("z");
  });
});

describe("hasFilters", () => {
  it("détecte un filtre actif", () => {
    expect(hasFilters(NO_FILTERS)).toBe(false);
    expect(hasFilters({ ...NO_FILTERS, stars: 4 })).toBe(true);
  });
});

describe("effectiveFilters", () => {
  it("ignore une valeur qui n'est plus proposée (autre date)", () => {
    const facets = hotelFacets([H[0], H[2]]); // Économique 3★ + Confort 4★, Istanbul seulement
    expect(effectiveFilters({ formula: "Premium", stars: 4, city: "Bursa", instant: true }, facets)).toEqual({ formula: "", stars: 4, city: "", instant: true });
    expect(effectiveFilters({ formula: "Confort", stars: 5, city: "", instant: false }, facets)).toEqual({ formula: "Confort", stars: 0, city: "", instant: false });
  });
});

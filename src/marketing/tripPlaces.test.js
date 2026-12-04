import { describe, expect, it } from "vitest";
import { catalogTrips, cityIndex, titleCity, tripCities, tripMonths, visitsCity } from "./tripPlaces";

// Voyages en ligne au 30/11/2026 (titre, pays, formules réduites aux hôtels).
const H = (city, nights) => ({ city, nights });
const TRIPS = [
  { title: "Séjour à Istanbul 8J/7N", country: "Turquie", data: { durationLabel: "08 Jours / 07 Nuitées", hotelCategories: [{ mode: "sejour", hotels: [H("Istanbul", 7), H("", 7)] }] } },
  { title: "Tour d'Égypte Caire - aswane - Luxor - Urghada 9J/8N", country: "Égypte", data: { durationLabel: "09 Jours / 08 Nuits", hotelCategories: [{ hotels: [H("Le Caire", 3), H("Assouan - Louxor", 3), H("Hurghada", 2)] }] } },
  { title: "Circuit Espagne 7J/6N", country: "Espagne", data: { durationLabel: "07 Jours / 06 Nuits", hotelCategories: [{ hotels: [H("Séville", 2), H("Grenade", 2), H("Benalmádena", 2)] }] } },
  { title: "Séjour à Dakhla 4J/3N", country: "Maroc", data: { durationLabel: "04 JOURS / 03 NUITÉES", hotelCategories: [{ hotels: [H("", 3), H("", 3)] }] } },
  { title: "Séjour à Dubaï 8J/7N", country: "Émirats Arabes Unis", data: { durationLabel: "08 Jours / 07 Nuits", hotelCategories: [{ hotels: [H("Bur Dubaï", 7), H("Al Barsha", 7)] }, { hotels: [H("Business Bay", 7), H("Sheikh Zayed", 7)] }] } },
  { title: "Grand Tour du Sud : Merzouga & Ouarzazat 4J/3N", country: "Maroc", data: { durationLabel: "04 Jours / 03 Nuits", hotelCategories: [{ hotels: [H("Arfoud", 1), H("Ouarzazat", 1)] }] } },
];

describe("tripCities", () => {
  const cities = TRIPS.map((t) => tripCities(t.data, t.title, t.country));
  it("séjour : la ville du titre, pas les quartiers des hôtels", () => {
    expect(cities[0]).toEqual(["Istanbul"]);
    expect(cities[3]).toEqual(["Dakhla"]);
    expect(cities[4]).toEqual(["Dubaï"]);
  });
  it("circuit : les villes des étapes, « Assouan - Louxor » = 2 villes", () => {
    expect(cities[1]).toEqual(["Le Caire", "Assouan", "Louxor", "Hurghada"]);
    expect(cities[2]).toEqual(["Séville", "Grenade", "Benalmádena"]);
    expect(cities[5]).toEqual(["Merzouga", "Ouarzazat", "Arfoud"]);
  });
  it("jamais le pays ni la durée", () => {
    expect(titleCity("Séjour en Turquie 8J/7N")).toBe("");
    expect(tripCities({}, "Séjour à Turquie", "Turquie")).toEqual([]);
  });
});

describe("visitsCity / cityIndex", () => {
  const trips = TRIPS.map((t) => ({ title: t.title, cities: tripCities(t.data, t.title, t.country) }));
  it("ville du voyage ou citée dans le titre, sans accents ni casse", () => {
    expect(trips.filter((t) => visitsCity(t, "istanbul")).map((t) => t.title)).toEqual(["Séjour à Istanbul 8J/7N"]);
    expect(trips.filter((t) => visitsCity(t, "Seville"))).toHaveLength(1);
    expect(trips.filter((t) => visitsCity(t, "Luxor"))).toHaveLength(1);
    expect(trips.filter((t) => visitsCity(t, ""))).toHaveLength(6);
  });
  it("index du catalogue, sans doublon", () => {
    const idx = cityIndex(trips);
    expect(idx.find((c) => c.name === "Ouarzazat").count).toBe(1);
    expect(new Set(idx.map((c) => c.name)).size).toBe(idx.length);
  });
});

describe("tripMonths (mois de départ de la recherche de l'accueil)", () => {
  const pkg = (id, from) => ({ $id: id, title: `Voyage ${id}`, data: JSON.stringify({ departureDates: from.map((f) => ({ from: f })) }) });
  it("compte les voyages par mois de départ ouvert, dans l'ordre", () => {
    const trips = catalogTrips([pkg("a", ["2099-01-10", "2099-01-20", "2099-03-01"]), pkg("b", ["2099-01-05"]), pkg("c", [])]);
    expect(trips.find((t) => t.id === "a").months).toEqual(["2099-01", "2099-03"]);
    expect(tripMonths(trips)).toEqual([{ key: "2099-01", count: 2 }, { key: "2099-03", count: 1 }]);
    expect(tripMonths(trips, 1)).toEqual([{ key: "2099-01", count: 2 }]);
  });
  it("ignore les départs passés et un catalogue vide", () => {
    expect(tripMonths(catalogTrips([pkg("a", ["2001-01-10"])]))).toEqual([]);
    expect(tripMonths([])).toEqual([]);
  });
});

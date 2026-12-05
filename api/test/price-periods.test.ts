import { describe, expect, it } from "vitest";
import { priceChange } from "../src/finance/bulk-price";
import { departureOn, tripCards, type Pkg, type TripContext } from "../src/booking/stay";
import { closedFormulesOf, computeServerPrice, departureFromPrice, isFormuleClosed, type PackageData } from "../src/reservations/pricing";

// Périodes tarifaires (docs/tarifs-par-depart.md § 8) : le dashboard écrit sur
// chaque départ de la période les formules non proposées (`closedFormules`).
// L'API ne les propose pas à la réservation, refuse de les chiffrer et les
// ignore dans le prix « dès » du départ.
const TODAY = "2026-11-19";
const HEADERS = ["Hôtel", "Ville", "Nuits", "★", "Triple", "Double", "Single"];
const eco = { label: "Économique", tableHeaders: HEADERS, hotels: [{ hotelId: "ons", name: "Grand Ons", city: "Istanbul", nights: 7, stars: 4, cols: ["6500", "6900", "8650"] }] };
const lux = { label: "Luxe", tableHeaders: HEADERS, hotels: [{ hotelId: "rit", name: "Ritz", city: "Istanbul", nights: 7, stars: 5, cols: ["9000", "9500", "12000"] }] };
const noel = { id: "d2", from: "27/12", to: "03/01", label: "Noël", closedFormules: ["économique"] };
const PKG: Pkg & PackageData = {
  title: "Istanbul",
  basePrice: 6500,
  hotelCategories: [eco, lux],
  departureDates: [{ id: "d1", from: "13/12", to: "20/12" }, noel],
  suppliments: [],
};
const ctx = (date: string): TripContext => ({ pkg: PKG, departure: departureOn(PKG, date, TODAY)!, adults: 2, ages: [], infantMaxAge: 2, infantPrice: 0, held: new Map() });
const body = (category: string, hotelId: string, dateFrom: string) => ({ category, hotels: JSON.stringify([{ hotelId, rooms: [{ type: "Double", qty: 1 }] }]), dateFrom });

describe("formules fermées sur un départ", () => {
  it("lecture du champ, sans tenir compte de la casse ni des accents", () => {
    expect(closedFormulesOf(noel)).toEqual(["économique"]);
    expect(isFormuleClosed(noel, "Économique")).toBe(true);
    expect(isFormuleClosed(noel, "Luxe")).toBe(false);
    expect(isFormuleClosed({ closedFormules: "x" as unknown as unknown[] }, "x")).toBe(false);
    expect(closedFormulesOf(null)).toEqual([]);
  });

  it("réservation : pas de carte pour la formule fermée sur ce départ, toutes les cartes ailleurs", () => {
    expect(tripCards(ctx("2026-12-27")).map((c) => c.formula)).toEqual(["Luxe"]);
    expect(tripCards(ctx("2026-12-13")).map((c) => c.formula)).toEqual(["Économique", "Luxe"]);
  });

  it("prix serveur : refusé pour la formule fermée, inchangé pour les autres", () => {
    const closed = computeServerPrice(PKG, body("Économique", "ons", "27/12"));
    expect(closed).toMatchObject({ total: null, verified: false });
    expect(closed.reason).toContain("non proposée");
    expect(computeServerPrice(PKG, body("Économique", "ons", "13/12"))).toMatchObject({ total: 13800, verified: true });
    expect(computeServerPrice(PKG, body("Luxe", "rit", "27/12"))).toMatchObject({ total: 19000, verified: true, departureLabel: "Noël" });
  });

  it("prix « dès » du départ : la formule fermée ne compte pas", () => {
    expect(departureFromPrice(PKG, PKG.departureDates![0], 6500)).toBe(6500);
    // Économique fermée : la chambre la moins chère est la triple du Luxe.
    expect(departureFromPrice(PKG, noel, 6500)).toBe(9000);
  });
});

describe("mise à jour des prix en masse", () => {
  it("fait évoluer les prix des périodes comme ceux des départs", () => {
    const period = { id: "p1", name: "Noël", from: "20/12", to: "05/01", hotelSupplements: [{ category: "Économique", name: "Grand Ons", rooms: { Double: 800 } }] };
    const dep = { from: "27/12", to: "03/01", periodId: "p1", hotelSupplements: [{ category: "Économique", name: "Grand Ons", rooms: { Double: 800 } }] };
    const data = { data: JSON.stringify({ hotelCategories: [eco], departureDates: [dep], pricePeriods: [period] }) };
    const { patch } = priceChange(data, { percent: 10, amount: 0, roundTo: 50, apply: { departures: true } });
    const blob = JSON.parse(patch.data);
    expect(blob.departureDates[0].hotelSupplements[0].rooms.Double).toBe(900);
    expect(blob.pricePeriods[0].hotelSupplements[0].rooms.Double).toBe(900);
  });
});

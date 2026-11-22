import { describe, expect, it } from "vitest";
import { copyRates, getHotelRate, hotelRatesCount, setHotelRate } from "./departureRates";

const ons = { hotelId: "ons", name: "Grand Ons" };
const ant = { name: "Grand Ant" }; // hôtel saisi en texte libre (sans id du catalogue)

describe("tarifs des hôtels par départ (éditeur)", () => {
  it("saisie d'une case puis lecture ; vide = pas de supplément", () => {
    let d = { from: "20/12" };
    d = { ...d, hotelSupplements: setHotelRate(d, "Économique", ons, "Double", "800") };
    d = { ...d, hotelSupplements: setHotelRate(d, "Économique", ons, "Single", 1500) };
    expect(d.hotelSupplements).toEqual([{ category: "Économique", hotelId: "ons", name: "Grand Ons", rooms: { Double: 800, Single: 1500 } }]);
    expect(getHotelRate(d, "Économique", ons, "double")).toBe(800);
    expect(getHotelRate(d, "Économique", ons, "Triple")).toBe("");
    expect(getHotelRate(d, "Confort", ons, "Double")).toBe(""); // autre formule
  });
  it("réduction négative acceptée ; vider la dernière case retire l'hôtel", () => {
    let d = { hotelSupplements: setHotelRate({}, "Économique", ant, "Double", -400) };
    expect(getHotelRate(d, "Économique", { name: "grand ant" }, "Double")).toBe(-400);
    d = { hotelSupplements: setHotelRate(d, "Économique", ant, "Double", "") };
    expect(d.hotelSupplements).toEqual([]);
  });
  it("compte des hôtels et copie indépendante", () => {
    const d = { label: "Noël", hotelSupplements: [{ category: "É", hotelId: "a", rooms: { Double: 800 } }, { category: "É", hotelId: "b", rooms: { Double: 0 } }] };
    expect(hotelRatesCount(d)).toBe(1);
    const c = copyRates(d);
    c.hotelSupplements[0].rooms.Double = 1;
    expect(d.hotelSupplements[0].rooms.Double).toBe(800);
    expect(c.label).toBe("Noël");
  });
});

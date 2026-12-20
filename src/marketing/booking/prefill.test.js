import { describe, it, expect } from "vitest";
import { bookingPrefill, tripBookingPath } from "./prefill";

const departures = [{ date: "2026-12-01", closed: true }, { date: "2026-12-13" }, { date: "2027-01-10" }];
const hotelCategories = [{ hotels: [{ hotelId: "a" }] }, { hotels: [{ hotelId: "b" }, { hotelId: "c" }] }];

describe("bookingPrefill", () => {
  it("nouveaux paramètres", () => {
    const p = bookingPrefill(new URLSearchParams("date=2026-12-13&adults=3&ages=4,,9&h=x"), { departures });
    expect(p).toMatchObject({ date: "2026-12-13", adults: 3, ages: [4, "", 9], hotelId: "x" });
  });
  it("anciens liens : rang du départ, nombre d'enfants, formule + hôtel", () => {
    const p = bookingPrefill(new URLSearchParams("depart=2&adults=2&children=2&formule=1&hotel=1"), { departures, hotelCategories });
    expect(p).toMatchObject({ date: "2027-01-10", adults: 2, ages: ["", ""], hotelId: "c" });
  });
  it("date souhaitée → départ ouvert le plus proche", () => {
    expect(bookingPrefill(new URLSearchParams("date=2026-12-02"), { departures }).date).toBe("2026-12-13");
    expect(bookingPrefill(new URLSearchParams(""), { departures }).date).toBe("");
  });
  it("attribution : conversation de l'assistant (?conv=) et devis de l'app (?quote=)", () => {
    expect(bookingPrefill(new URLSearchParams("depart=0&conv=c123&quote=q456"), { departures })).toMatchObject({ conversationId: "c123", quoteId: "q456" });
    expect(bookingPrefill(new URLSearchParams(""), { departures })).toMatchObject({ conversationId: "", quoteId: "" });
  });
  it("lien depuis la fiche", () => {
    expect(tripBookingPath("p 1", { date: "2026-12-13", adults: 2, children: 1, hotelId: "h" })).toBe("/reserver/p%201?date=2026-12-13&adults=2&children=1&h=h");
    expect(tripBookingPath("p1")).toBe("/reserver/p1");
  });
});

describe("âges : enfant jusqu'à 11 ans, adulte à partir de 12 ans", () => {
  it("les âges de 12 ans et plus d'un lien deviennent des adultes", async () => {
    const { bookingPrefill: pf } = await import("./prefill");
    expect(pf(new URLSearchParams("adults=2&ages=4,14,9,12"))).toMatchObject({ adults: 4, ages: [4, 9] });
    expect(pf(new URLSearchParams("ages=15"))).toMatchObject({ adults: 3, ages: [] });
    expect(pf(new URLSearchParams("adults=2&ages=11,"))).toMatchObject({ adults: 2, ages: [11, ""] });
    expect(pf(new URLSearchParams("ages=3")).adults).toBeUndefined();
  });
});

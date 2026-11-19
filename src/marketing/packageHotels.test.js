import { describe, expect, it } from "vitest";
import { catalogHotelIds, hotelCards } from "./packageHotels";

const CAT = {
  label: "PACKAGE PREMIUM",
  basePrice: "9900",
  tableHeaders: ["Hôtel", "Ville", "Nuits", "★", "Triple", "Double", "Single"],
  hotels: [
    { id: 1, name: "GOLDEN AGE", city: "ISTANBUL", stars: 5, nights: 7, cols: ["9 900", "9900", "10700"], hotelId: "h1" },
    { id: 2, name: "Grand Ons", city: "Istanbul", stars: 3, nights: 7, cols: ["", "6990", ""], hotelId: null },
  ],
};

describe("packageHotels", () => {
  it("ids du catalogue, sans doublons ni vides", () => {
    expect(catalogHotelIds([CAT, { hotels: [{ hotelId: "h1" }, { hotelId: "h2" }] }])).toEqual(["h1", "h2"]);
  });

  it("cartes : photos de la fiche hôtel seulement (jamais celles du voyage), prix > 0 seulement, prix mini", () => {
    const { cards } = hotelCards(CAT, { catalog: { h1: { image: "https://x/h1.jpg" } } });
    expect(cards[0]).toMatchObject({ name: "GOLDEN AGE", stars: 5, nights: 7, image: "https://x/h1.jpg", photos: [{ url: "https://x/h1.jpg", alt: "" }], from: 9900 });
    expect(cards[0].prices.map((p) => [p.label, p.price])).toEqual([["Triple", 9900], ["Double", 9900], ["Single", 10700]]);
    expect(cards[1]).toMatchObject({ image: "", photos: [], from: 6990, stars: 3 });
    expect(cards[1].prices).toHaveLength(1);
  });

  it("galerie de la fiche : ordre gardé, couverture = première, textes alternatifs", () => {
    const { cards } = hotelCards(CAT, { catalog: { h1: { image: "https://x/old.jpg", gallery: [{ url: "https://x/c.jpg", alt: "Façade" }, { url: "https://x/p.jpg" }] } } });
    expect(cards[0].image).toBe("https://x/c.jpg");
    expect(cards[0].photos).toEqual([{ url: "https://x/c.jpg", alt: "Façade" }, { url: "https://x/p.jpg", alt: "" }]);
  });

  it("étoiles du catalogue en secours ; formule absente ; prix de base sans tarif", () => {
    const { cards } = hotelCards({ basePrice: "5000", hotels: [{ name: "X", hotelId: "h9", cols: [] }] }, { catalog: { h9: { stars: "4", city: "Bali" } } });
    expect(cards[0]).toMatchObject({ stars: 4, city: "Bali", from: 5000, image: "" });
    expect(hotelCards(null)).toEqual({ mode: "sejour", cards: [] });
  });
});

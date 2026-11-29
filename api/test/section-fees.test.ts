import { describe, expect, it } from "vitest";
import { chosenSupplements, supplementOffers, type Pkg } from "../src/booking/stay";
import { computeServerPrice, extraLinePrefix, lineItems, packageExtras, sectionFeePrice, supplementList, withMandatoryExtras } from "../src/reservations/pricing";

// Égypte : section « Visa » avec un prix (600 DH) cochée obligatoire, plus une activité en option.
const PKG = {
  title: "Tour d'Égypte",
  suppliments: [{ id: "bateau", key: "excursion-bateau", label: "Excursion en bateau", pricePerPax: 650 }],
  sections: [
    { id: "inc", title: "Le prix comprend", items: [{ text: "Vols" }] },
    { id: "visa", title: "Visa", price: "600", mandatory: true, items: [{ text: "Passeport" }, { text: "Photo scannée" }] },
    { id: "assur", title: "Assurance annulation", price: "200 DH", mandatory: false, items: [] },
  ],
  hotelCategories: [{ label: "Confort", tableHeaders: ["Hôtel", "Ville", "Nuits", "★", "Double"], hotels: [{ hotelId: "h1", name: "Azal", city: "Le Caire", nights: 8, cols: ["17900"] }] }],
} as unknown as Pkg;

describe("frais des sections (visa…)", () => {
  it("une section avec un prix est un frais ; sans prix, rien", () => {
    expect(sectionFeePrice({ price: "600" })).toBe(600);
    expect(sectionFeePrice({ price: "1 200 DH" })).toBe(1200);
    expect(sectionFeePrice({})).toBe(0);
    expect(packageExtras(PKG).map((e) => [e.key, e.kind, e.mandatory, e.pricePerPax])).toEqual([
      ["excursion-bateau", "activity", false, 650],
      ["frais-visa", "fee", true, 600],
      ["frais-assur", "fee", false, 200],
    ]);
    expect(supplementList(PKG).map((s) => s.key)).toEqual(["excursion-bateau", "frais-visa", "frais-assur"]);
  });

  it("réservation du site : visa ajouté pour chaque voyageur (bébés compris), jamais retirable", () => {
    const offers = supplementOffers(PKG);
    expect(offers.find((o) => o.id === "frais-visa")).toMatchObject({ kind: "fee", mandatory: true, pricePerPerson: 600, includes: ["Passeport", "Photo scannée"] });
    // 2 adultes + 1 bébé = 3 voyageurs ; le client n'a rien choisi.
    const lines = chosenSupplements(PKG, [], 3);
    expect(lines).toEqual([{ key: "frais-visa", label: "Visa", qty: 3, pricePerPax: 600, price: 1800 }]);
    // Même si le client envoie 0 pour le visa : obligatoire.
    expect(chosenSupplements(PKG, [{ id: "frais-visa", persons: 0 }, { id: "frais-assur", persons: 2 }], 3)).toEqual([
      { key: "frais-visa", label: "Visa", qty: 3, pricePerPax: 600, price: 1800 },
      { key: "frais-assur", label: "Assurance annulation", qty: 2, pricePerPax: 200, price: 400 },
    ]);
  });

  it("devis de l'app / Concierge : obligatoires ajoutés, total et lignes du devis", () => {
    const hotels = JSON.stringify([{ hotelId: "h1", rooms: [{ type: "Double", qty: 1 }] }]);
    const p = computeServerPrice(PKG, { category: "Confort", hotels, supplements: withMandatoryExtras(PKG, [], 2) });
    expect(p.total).toBe(2 * 17900 + 2 * 600);
    const items = lineItems({ packageTitle: "Égypte", category: "Confort", totalPax: 2, totalEstimate: p.total, hotels: JSON.stringify([{ name: "Azal", rooms: [{ type: "Double", qty: 1 }], subtotal: 35800 }]), supplements: p.supplements }, PKG);
    expect(items.map((i) => [i.label, i.amount])).toContainEqual(["Frais obligatoires : Visa", 1200]);
    expect(extraLinePrefix(PKG, "frais-assur")).toBe("Frais");
    expect(extraLinePrefix(PKG, "excursion-bateau")).toBe("Supplément");
  });
});

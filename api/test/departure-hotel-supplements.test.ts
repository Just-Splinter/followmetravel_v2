import { describe, expect, it } from "vitest";
import { priceChange } from "../src/finance/bulk-price";
import {
  computeServerPrice,
  departureFromPrice,
  departureLabel,
  hasHotelSupplements,
  hotelRoomSupplement,
  lineItems,
  withSeasonSupplements,
  type PackageData,
} from "../src/reservations/pricing";

// Tarifs des hôtels par départ (docs/tarifs-par-depart.md). Colonnes classiques : Triple, Double, Single.
const eco = {
  label: "Économique",
  hotels: [
    { hotelId: "ant", name: "Grand Ant", city: "Istanbul", nights: 7, cols: ["6 500", "6 700", "8 200"] },
    { hotelId: "ons", name: "Grand Ons", city: "Istanbul", nights: 7, cols: ["6 800", "6 900", "8 650"] },
  ],
};
const noel = {
  from: "20/12",
  to: "27/12",
  supplement: 500,
  label: "Haute saison · Noël",
  hotelSupplements: [
    { category: "Économique", hotelId: "ons", name: "Grand Ons", rooms: { Double: 800, Single: 1500, Triple: 700 } },
    { category: "Économique", hotelId: "ant", name: "Grand Ant", rooms: { Double: 600 } },
  ],
};
const pkg: PackageData = { hotelCategories: [eco], suppliments: [], basePrice: 6500, departureDates: [{ from: "05/12", to: "12/12" }, noel] };
const ons = (rooms: { type: string; qty: number }[]) => JSON.stringify([{ hotelId: "ons", rooms }]);

describe("supplément d'un hôtel pour un départ", () => {
  it("par hôtel et par type de chambre ; case vide = 0", () => {
    expect(hotelRoomSupplement(noel, "Économique", { hotelId: "ons" }, "Double")).toBe(800);
    expect(hotelRoomSupplement(noel, "Économique", { hotelId: "ons" }, "Single")).toBe(1500);
    expect(hotelRoomSupplement(noel, "Économique", { hotelId: "ant" }, "Single")).toBe(0);
    expect(hotelRoomSupplement(noel, "Confort", { hotelId: "ons" }, "Double")).toBe(0); // autre formule
    expect(hotelRoomSupplement(null, "Économique", { hotelId: "ons" }, "Double")).toBe(0);
  });
  it("hôtel sans id du catalogue : reconnu par son nom", () => {
    const d = { hotelSupplements: [{ category: "Économique", name: "Grand Ons", rooms: { Double: 300 } }] };
    expect(hotelRoomSupplement(d, "Économique", { name: "grand ons" }, "Double")).toBe(300);
  });
  it("libellé et présence de suppléments", () => {
    expect(departureLabel(noel)).toBe("Haute saison · Noël");
    expect(departureLabel({})).toBe("");
    expect(hasHotelSupplements(noel)).toBe(true);
    expect(hasHotelSupplements({ hotelSupplements: [{ rooms: { Double: 0 } }] })).toBe(false);
  });
});

describe("computeServerPrice avec suppléments par hôtel", () => {
  it("départ sans supplément par hôtel : prix inchangé", () => {
    const res = computeServerPrice(pkg, { category: "Économique", hotels: ons([{ type: "Double", qty: 1 }]), dateFrom: "05/12", dateTo: "12/12" });
    expect(res).toMatchObject({ total: 13800, verified: true, departureSupplement: 0, departureLabel: "" });
  });
  it("Noël : grille + supplément de l'hôtel (par personne) + supplément du départ", () => {
    // 1 double = 2 pers. : 2 × 6 900 + 2 × 800 + 2 × 500
    const dbl = computeServerPrice(pkg, { category: "Économique", hotels: ons([{ type: "Double", qty: 1 }]), dateFrom: "20/12", dateTo: "27/12" });
    expect(dbl).toMatchObject({ total: 16400, departureSupplement: 500, departureLabel: "Haute saison · Noël" });
    expect(dbl.hotelSupplements).toEqual([{ hotelId: "ons", name: "Grand Ons", amount: 1600 }]);
    // 1 single : 8 650 + 1 500 + 500
    const sgl = computeServerPrice(pkg, { category: "Économique", hotels: ons([{ type: "Single", qty: 1 }]), dateFrom: "20/12", dateTo: "27/12" });
    expect(sgl.total).toBe(10650);
  });
  it("réduction (négatif) : jamais sous 0", () => {
    const low = { ...pkg, departureDates: [{ from: "10/01", to: "17/01", hotelSupplements: [{ category: "Économique", hotelId: "ons", rooms: { Double: -400, Single: -99999 } }] }] };
    expect(computeServerPrice(low, { category: "Économique", hotels: ons([{ type: "Double", qty: 1 }]), dateFrom: "10/01", dateTo: "17/01" }).total).toBe(13000);
    expect(computeServerPrice(low, { category: "Économique", hotels: ons([{ type: "Single", qty: 1 }]), dateFrom: "10/01", dateTo: "17/01" }).total).toBe(0);
  });
  it("circuit : les suppléments de chaque étape s'additionnent", () => {
    const thai = {
      label: "4 Étoiles",
      hotels: [
        { hotelId: "bkk", name: "Bangkok Inn", city: "Bangkok", nights: 4, cols: ["12 000", "14 900", "18 000"] },
        { hotelId: "hkt", name: "Phuket Bay", city: "Phuket", nights: 5, cols: ["0", "0", "0"] },
      ],
    };
    const d = { from: "20/12", to: "29/12", hotelSupplements: [{ category: "4 Étoiles", hotelId: "bkk", rooms: { Double: 1000 } }, { category: "4 Étoiles", hotelId: "hkt", rooms: { Double: 500 } }] };
    const rooms = [{ type: "Double", qty: 1 }];
    const res = computeServerPrice({ hotelCategories: [thai], departureDates: [d] }, { category: "4 Étoiles", hotels: JSON.stringify([{ hotelId: "bkk", rooms }, { hotelId: "hkt", rooms }]), dateFrom: "20/12", dateTo: "29/12" });
    // 2 × 14 900 + 2 × (1 000 + 500)
    expect(res.total).toBe(32800);
  });
});

describe("devis et facture : supplément figé, ligne à part", () => {
  it("withSeasonSupplements n'ajoute le champ qu'aux hôtels concernés", () => {
    expect(withSeasonSupplements([{ name: "A" }, { name: "B" }], [{ name: "A", amount: 1600 }, { name: "B", amount: 0 }])).toEqual([{ name: "A", seasonSupplement: 1600 }, { name: "B" }]);
  });
  it("ligne « Supplément Haute saison · Noël — Grand Ons », la somme des lignes vaut le total", () => {
    const rooms = [{ type: "Double", qty: 1 }];
    const r = {
      packageTitle: "Istanbul", category: "Économique", totalPax: 2, dateFrom: "20/12", departureSupplement: 500, departureLabel: "Haute saison · Noël", totalEstimate: 16400,
      hotels: JSON.stringify([{ name: "Grand Ons", rooms, subtotal: 13800, seasonSupplement: 1600 }]),
    };
    const items = lineItems(r, pkg);
    expect(items.map((i) => i.label)).toContain("Supplément Haute saison · Noël — Grand Ons");
    expect(items.reduce((a, i) => a + i.amount, 0)).toBe(16400);
    expect(items.some((i) => i.label.startsWith("Ajustement"))).toBe(false);
  });
  it("sans libellé : « Supplément départ du 20/12 »", () => {
    const r = { category: "Économique", totalPax: 2, dateFrom: "20/12", totalEstimate: 15400, hotels: JSON.stringify([{ name: "Grand Ons", rooms: [{ type: "Double", qty: 1 }], subtotal: 13800, seasonSupplement: 1600 }]) };
    expect(lineItems(r, pkg).map((i) => i.label)).toContain("Supplément départ du 20/12 — Grand Ons");
  });
  it("dossier ancien (sans supplément par hôtel) : lignes inchangées", () => {
    const r = { category: "Économique", totalPax: 2, dateFrom: "05/12", hotels: JSON.stringify([{ name: "Grand Ons", rooms: [{ type: "Double", qty: 1 }], subtotal: 13800 }]) };
    expect(lineItems(r, pkg).some((i) => i.label.startsWith("Supplément"))).toBe(false);
  });
});

describe("prix « dès » d'un départ", () => {
  it("sans supplément par hôtel : prix « à partir de » + supplément du départ (comme avant)", () => {
    expect(departureFromPrice(pkg, { from: "05/12", supplement: 300 }, 6500)).toBe(6800);
  });
  it("avec suppléments : chambre la moins chère, suppléments compris", () => {
    // Triple Grand Ant 6 500 + 0 ; Triple Grand Ons 6 800 + 700 → 6 500, + 500 du départ
    expect(departureFromPrice(pkg, noel, 6500)).toBe(7000);
  });
});

describe("mise à jour des prix en masse", () => {
  it("les suppléments par hôtel suivent la règle des suppléments de départ", () => {
    const data = { basePrice: 6500, data: JSON.stringify(pkg) };
    const { patch } = priceChange(data, { percent: 10, amount: 0, roundTo: 50, apply: { departures: true } });
    const out = JSON.parse(patch.data as string) as PackageData;
    expect(out.departureDates![1].hotelSupplements![0].rooms).toEqual({ Double: 900, Single: 1650, Triple: 750 });
    expect(out.departureDates![1].supplement).toBe(550);
  });
});

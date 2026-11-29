import { describe, expect, it } from "vitest";
import { copyCategoryPrices, copyRates, customPricesCount, departurePrice, groupDeparturePrice, priceGroups, setGroupDeparturePrice, keepCustomPrices, resetCategoryPrices, setDeparturePrice, departureFromPrice, departureStatus, getHotelRate, hotelRatesCount, nextOccurrence, primaryRoomType, seriesDates, setHotelRate } from "./departureRates";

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


describe("écran des départs : prix « dès », statut, série", () => {
  const cat = {
    label: "Économique",
    tableHeaders: ["Hôtel", "Ville", "Nuits", "★", "DBL / pers.", "TRPL / pers.", "SGL / pers."],
    hotels: [
      { hotelId: "ons", name: "Grand Ons", city: "Istanbul", cols: ["7600", "6990", "9400"] },
      { name: "Grand Ant", city: "Istanbul", cols: ["7650", "7450", "9450"] },
    ],
  };
  const pkg = { basePrice: "6990", hotelCategories: [cat] };
  it("prix « dès » comme l'API : base + départ sans suppléments par hôtel, sinon la chambre la moins chère", () => {
    expect(departureFromPrice(pkg, { supplement: 300 })).toBe(7290);
    const noel = { supplement: 300, hotelSupplements: [{ category: "Économique", hotelId: "ons", rooms: { "TRPL / pers.": 700 } }] };
    expect(departureFromPrice(pkg, noel)).toBe(7750); // Grand Ant triple 7 450 + 300
  });
  it("statut : incomplet, fermé, complet, garanti, ouvert", () => {
    expect(departureStatus({ from: "27/12" }).key).toBe("incomplete");
    expect(departureStatus({ from: "27/12", to: "04/01", closed: true }).key).toBe("closed");
    expect(departureStatus({ from: "27/12", to: "04/01", capacity: 5 }, 5).key).toBe("full");
    expect(departureStatus({ from: "27/12", to: "04/01", guaranteed: true }, 2).key).toBe("guaranteed");
    expect(departureStatus({ from: "27/12", to: "04/01" }).key).toBe("open");
  });
  it("prochaine occurrence d'un JJ/MM", () => {
    const today = new Date(2026, 10, 22);
    expect(nextOccurrence("27/12", today)).toEqual(new Date(2026, 11, 27));
    expect(nextOccurrence("10/01", today)).toEqual(new Date(2027, 0, 10));
    expect(nextOccurrence("", today)).toBeNull();
  });
  it("série : chaque semaine, à cheval sur l'année, sans doublon", () => {
    const out = seriesDates({ first: "19/12", last: "09/01", everyDays: 7, nights: 7 }, ["26/12"], new Date(2026, 10, 22));
    expect(out).toEqual([{ from: "19/12", to: "26/12" }, { from: "02/01", to: "09/01" }, { from: "09/01", to: "16/01" }]);
    expect(seriesDates({ first: "x", last: "09/01" })).toEqual([]);
  });
  it("vue Tarifs : la colonne double", () => {
    expect(primaryRoomType(cat).label).toBe("DBL / pers.");
  });
});

describe("prix par date de départ (saisie en prix réels)", () => {
  const cat = "Package Economique Trip";
  it("cloner le défaut puis modifier : on enregistre l'écart, on relit le prix réel", () => {
    let d = { from: "27/12" };
    expect(departurePrice(d, cat, ons, "DBL / pers.", 7600)).toBe(7600);
    d = { ...d, hotelSupplements: setDeparturePrice(d, cat, ons, "DBL / pers.", 7600, "8200") };
    expect(getHotelRate(d, cat, ons, "DBL / pers.")).toBe(600);
    expect(departurePrice(d, cat, ons, "DBL / pers.", 7600)).toBe(8200);
    expect(customPricesCount(d, cat)).toBe(1);
    // Remettre le prix par défaut (ou vider la case) : plus de prix personnalisé.
    expect(setDeparturePrice(d, cat, ons, "DBL / pers.", 7600, "7600")).toEqual([]);
    expect(setDeparturePrice(d, cat, ons, "DBL / pers.", 7600, "")).toEqual([]);
  });

  it("prix par défaut modifié : les départs personnalisés gardent leur prix, les autres suivent", () => {
    const custom = { from: "27/12", hotelSupplements: setDeparturePrice({}, cat, ons, "DBL / pers.", 7600, 8200) };
    const plain = { from: "05/12" };
    const next = keepCustomPrices([custom, plain], cat, ons, "DBL / pers.", 7600, 7800);
    expect(departurePrice(next[0], cat, ons, "DBL / pers.", 7800)).toBe(8200);
    expect(next[1]).toBe(plain);
    expect(departurePrice(next[1], cat, ons, "DBL / pers.", 7800)).toBe(7800);
    expect(keepCustomPrices([plain], cat, ons, "DBL / pers.", 7600, 7600)).toEqual([plain]);
  });

  it("copier / revenir au défaut : seulement la formule concernée", () => {
    const src = { hotelSupplements: [{ category: cat, hotelId: "ons", name: "Grand Ons", rooms: { "DBL / pers.": 300 } }, { category: "Confort", name: "X", rooms: { Single: 100 } }] };
    const dst = { hotelSupplements: [{ category: "Confort", name: "X", rooms: { Single: 900 } }] };
    expect(copyCategoryPrices(src, dst, cat)).toEqual([
      { category: "Confort", name: "X", rooms: { Single: 900 } },
      { category: cat, hotelId: "ons", name: "Grand Ons", rooms: { "DBL / pers.": 300 } },
    ]);
    expect(resetCategoryPrices(src, cat)).toEqual([{ category: "Confort", name: "X", rooms: { Single: 100 } }]);
  });
});

describe("circuit vendu au prix de la formule (jamais la somme des étapes)", () => {
  const cat = {
    label: "Confort 4★",
    tableHeaders: ["Hôtel", "Ville", "Nuits", "★", "Triple", "Double", "Single"],
    hotels: [
      { id: "a", hotelId: "caire", name: "Hôtel 4★", city: "Le Caire", nights: 3, cols: ["17900", "17900", "21500"] },
      { id: "b", name: "Croisière 5★", city: "Assouan", nights: 3, cols: ["17900", "17900", "21500"] },
      { id: "c", name: "Stella Di Mare", city: "Hurghada", nights: 2, cols: ["17900", "17900", "21500"] },
    ],
  };
  const pkg = { basePrice: "17900", hotelCategories: [cat] };

  it("une seule ligne de prix pour tout le circuit", () => {
    const groups = priceGroups(cat);
    expect(groups).toHaveLength(1);
    expect(groups[0].name).toBe("Circuit · Le Caire → Assouan → Hurghada");
    expect(groupDeparturePrice({}, cat.label, groups[0].stages, "Double", 1)).toEqual({ base: 17900, delta: 0, price: 17900 });
  });

  it("prix saisi pour un départ : écart sur la 1re étape, prix « dès » sans addition", () => {
    const { stages } = priceGroups(cat)[0];
    let d = { from: "22/01", to: "30/01" };
    for (const [label, col] of [["Triple", 0], ["Double", 1]]) d = { ...d, hotelSupplements: setGroupDeparturePrice(d, cat.label, stages, label, col, "18900") };
    expect(d.hotelSupplements).toEqual([{ category: "Confort 4★", hotelId: "caire", name: "Hôtel 4★", rooms: { Triple: 1000, Double: 1000 } }]);
    expect(groupDeparturePrice(d, cat.label, stages, "Double", 1).price).toBe(18900);
    expect(departureFromPrice(pkg, d)).toBe(18900);
  });
});

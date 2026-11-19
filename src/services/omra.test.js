import { describe, expect, it } from "vitest";
import {
  emptyOmra, formulasByTier, isoDate, nextDeparture, nightsBetween, normalizeOmra, omraDocumentAttrs,
  omraFromPackages, omraMinPrice, omraRooms, omraText, omraTitle, omraTotal, parseOmra, hotelName,
} from "./omra";

// Flyer « عمرة نوفمبر 1448 » : 3 gammes, Makkah puis Madinah, 2 vols RAM.
const NOV = {
  v: 2, lang: "ar", year: 2026, hijriYear: "1448",
  text: { ar: { title: "عمرة نوفمبر", includes: ["تذكرة الطائرة ذهاب وإياب"], notes: ["طبقا لقانون مكتب الصرف"] }, fr: { title: "Omra Novembre" } },
  airline: "Royal Air Maroc", arrivalAirport: "Jeddah", returnAirport: "Madinah",
  departures: [{ id: "d1", from: "25/11", to: "09/12/2026", stays: [{ city: "makkah", from: "25/11", to: "03/12" }, { city: "madinah", from: "03/12", to: "09/12" }] }],
  flights: [{ route: "CASA/JEDDAH", date: "25 NOV", number: "AT 252", dep: "02H35", arr: "10H45" }],
  tiers: [{ id: "eco", ar: "برنامج اقتصادي", fr: "Économique" }, { id: "mid", ar: "برنامج متوسط" }],
  formulas: [
    { id: "f1", tierId: "eco", makkah: { name: "اعمار الديوان", meals: "none" }, madinah: { name: "اعمار طيبة", meals: "none" }, prices: { quad: "14,700", triple: 15500, double: 17200 } },
    { id: "f2", tierId: "mid", makkah: { name: "اعمار المنار", nameLatin: "Emaar Al Manar" }, madinah: { name: "اعمار طيبة" }, prices: { quad: 16000, triple: 16900, double: 18800 } },
    { id: "f3", tierId: "mid", makkah: { name: "اعمار جراند", meals: "breakfast" }, madinah: { name: "اعمار اليت" }, prices: { quad: 17600, triple: 18600, double: 20600 } },
  ],
};

describe("omra v2", () => {
  it("dates JJ/MM complétées par l'année, nuits calculées", () => {
    expect(isoDate("25/11", 2026)).toBe("2026-11-25");
    expect(isoDate("09/12/2026")).toBe("2026-12-09");
    expect(isoDate("31/02", 2026)).toBe("");
    expect(nightsBetween("2026-11-25", "2026-12-03")).toBe(8);
    const o = normalizeOmra(NOV);
    expect(o.departures[0]).toMatchObject({ from: "2026-11-25", to: "2026-12-09" });
    expect(o.departures[0].stays.map((s) => [s.city, s.nights])).toEqual([["makkah", 8], ["madinah", 6]]);
  });

  it("prix nettoyés, chambres proposées, prix mini, gammes", () => {
    const o = normalizeOmra(NOV);
    expect(o.formulas[0].prices).toEqual({ quad: 14700, triple: 15500, double: 17200, single: 0 });
    expect(omraRooms(o).map((r) => r.key)).toEqual(["quad", "triple", "double"]);
    expect(omraMinPrice(o)).toBe(14700);
    expect(formulasByTier(o).map((g) => [g.tier?.id, g.formulas.length])).toEqual([["eco", 1], ["mid", 2]]);
    expect(o.formulas[2].madinah.meals).toBe("");
  });

  it("textes : langue demandée, sinon arabe (source)", () => {
    const o = normalizeOmra(NOV);
    expect(omraTitle(o, "fr")).toBe("Omra Novembre");
    expect(omraTitle(o, "en")).toBe("عمرة نوفمبر");
    expect(omraText(o, "fr", "includes")).toEqual(["تذكرة الطائرة ذهاب وإياب"]);
    expect(hotelName(o.formulas[1].makkah, "fr")).toBe("Emaar Al Manar");
    expect(hotelName(o.formulas[1].makkah, "ar")).toBe("اعمار المنار");
  });

  it("total : prix × voyageurs par chambre + enfants ; chambre sans prix refusée", () => {
    const o = normalizeOmra({ ...NOV, childPrice: 9000 });
    expect(omraTotal(o, "f2", { quad: 4, double: 2 }, 1)).toEqual({ total: 16000 * 4 + 18800 * 2 + 9000, pax: 7, valid: true });
    expect(omraTotal(o, "f2", { single: 1 }).valid).toBe(false);
    expect(omraTotal(o, "zz", { quad: 1 }).valid).toBe(false);
    expect(omraTotal(normalizeOmra(NOV), "f1", { quad: 1 }, 1).valid).toBe(false); // pas de prix enfant
  });

  it("document : titre, prix mini, départs/formules vides retirés, relu par parseOmra", () => {
    const form = { ...emptyOmra(2026), ...normalizeOmra(NOV) };
    form.departures.push({ id: "x", from: "", to: "", stays: [] });
    form.formulas.push({ id: "empty", makkah: {}, madinah: {}, prices: {} });
    const attrs = omraDocumentAttrs(form, { status: "published" });
    expect(attrs).toMatchObject({ title: "عمرة نوفمبر", category: "omra", status: "published", basePrice: 14700 });
    const back = parseOmra({ $id: "o1", status: "published", ...attrs });
    expect(back.departures).toHaveLength(1);
    expect(back.formulas.map((f) => f.id)).toEqual(["f1", "f2", "f3"]);
    expect(omraFromPackages([{ $id: "o1", ...attrs }, { $id: "p", data: "{}" }])).toHaveLength(1);
  });

  it("v1 (ancien formulaire) lu comme une formule", () => {
    const v1 = { kind: "omra", year: 2026, title: "Omra Ramadan", titleAr: "عمرة رمضان", dates: [{ from: "10/03", to: "22/03" }], nightsMakkah: 6, nightsMadinah: 5,
      makkahHotel: { name: "Swissôtel", stars: 5 }, madinahHotel: { name: "Anwar" }, pricing: [{ key: "quad", price: "18500" }, { key: "double", price: "25500" }], childPrice: "12500", includes: ["Visa"] };
    const o = parseOmra({ $id: "a", status: "published", data: JSON.stringify(v1) });
    expect(o.formulas).toHaveLength(1);
    expect(o.formulas[0].prices.quad).toBe(18500);
    expect(o.departures[0]).toMatchObject({ from: "2026-03-10", to: "2026-03-22" });
    expect(omraTitle(o, "ar")).toBe("عمرة رمضان");
    expect(omraText(o, "fr", "includes")).toEqual(["Visa"]);
    expect(omraTotal(o, "v1", { quad: 2 }, 1).total).toBe(18500 * 2 + 12500);
  });

  it("prochain départ : le premier à venir, sinon le premier", () => {
    const o = normalizeOmra({ ...NOV, departures: [{ from: "2026-12-01" }, { from: "2026-11-27" }] });
    expect(nextDeparture(o, "2026-11-28").from).toBe("2026-12-01");
    expect(nextDeparture(o, "2027-01-01").from).toBe("2026-11-27");
  });
  it("réservation en ligne : pièces exigées et solde J-x gardés à l'enregistrement, absents = réglage de l'agence", () => {
    const withDocs = JSON.parse(omraDocumentAttrs({ ...NOV, requiredDocuments: ["passport", "vaccine"], balanceDaysBeforeDeparture: "20" }).data);
    expect(withDocs).toMatchObject({ requiredDocuments: ["passport", "vaccine"], balanceDaysBeforeDeparture: 20 });
    const plain = JSON.parse(omraDocumentAttrs({ ...NOV }).data);
    expect(plain).not.toHaveProperty("requiredDocuments");
    expect(plain).not.toHaveProperty("balanceDaysBeforeDeparture");
  });
});

describe("omra : ventes par départ", () => {
  const withSales = (sales) => ({ ...NOV, departures: [{ ...NOV.departures[0], ...sales }] });

  it("places, départ garanti et ventes fermées gardés par normalizeOmra et à l'enregistrement", () => {
    const dep = normalizeOmra(withSales({ capacity: "40", guaranteed: true, closed: true })).departures[0];
    expect(dep).toMatchObject({ capacity: 40, guaranteed: true, closed: true });
    const saved = JSON.parse(omraDocumentAttrs(withSales({ capacity: 12, guaranteed: true, closed: true })).data).departures[0];
    expect(saved).toMatchObject({ capacity: 12, guaranteed: true, closed: true });
  });

  it("absents par défaut : places illimitées, non garanti, ventes ouvertes", () => {
    for (const sales of [{}, { capacity: "", guaranteed: false, closed: false }, { capacity: 0, guaranteed: "oui", closed: "true" }, { capacity: 0.5 }]) {
      const dep = normalizeOmra(withSales(sales)).departures[0];
      expect(dep).not.toHaveProperty("capacity");
      expect(dep).not.toHaveProperty("guaranteed");
      expect(dep).not.toHaveProperty("closed");
    }
  });
});

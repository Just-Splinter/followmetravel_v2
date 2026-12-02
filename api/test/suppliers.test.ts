import { describe, expect, it } from "vitest";
import { demoConnector, demoOffers } from "../src/suppliers/connectors/demo.connector";
import {
  emptyTable, mapHotelOffers, pickRule, sellPrice, validInternalValue, validateFx, validateHotelSearch, validateMarkup, validateSupplier,
  type MarkupRule,
} from "../src/suppliers/suppliers.core";
import { suggestMapping } from "../src/suppliers/suppliers.service";

const FX = { EUR: { rateToMad: 10.8, marginPercent: 2 } };
const rule = (r: Partial<MarkupRule>): MarkupRule => ({ id: "r", supplierId: null, kind: "hotel", countryCode: null, percent: 0, fixedMad: 0, unit: "booking", ...r });
const SEARCH = { country: "TN", checkIn: "2027-08-03", checkOut: "2027-08-07", rooms: [{ adults: 2, children: [8] }] };

describe("prix de vente en dirhams", () => {
  it("change, marge de change, marge de revente, arrondi au dirham supérieur", () => {
    const p = sellPrice({ amount: 100, currency: "EUR" }, FX, [rule({ id: "g", percent: 10, fixedMad: 50 })], { supplierId: "demo", kind: "hotel", country: "TN", persons: 2, nights: 4 });
    // 100 € × 10,8 = 1080 DH ; +2 % = 21,6 ; (1101,6 × 10 %) + 50 = 160,16 ; total 1261,76 → 1262
    expect(p).toEqual({ netMad: 1080, fxMarginMad: 21.6, markupMad: 160.16, totalMad: 1262, ruleId: "g" });
  });

  it("montant fixe par personne, par nuit, par personne et par nuit", () => {
    const ctx = { supplierId: "demo", kind: "hotel" as const, country: "TN", persons: 3, nights: 4 };
    const fixed = (unit: MarkupRule["unit"]) => sellPrice({ amount: 0, currency: "MAD" }, {}, [rule({ fixedMad: 10, unit })], ctx)!.totalMad;
    expect(fixed("booking")).toBe(10);
    expect(fixed("person")).toBe(30);
    expect(fixed("night")).toBe(40);
    expect(fixed("person_night")).toBe(120);
  });

  it("sans taux de change pour la devise : pas de prix (jamais inventé)", () => {
    expect(sellPrice({ amount: 100, currency: "USD" }, FX, [], { supplierId: "demo", kind: "hotel", country: "TN", persons: 2, nights: 1 })).toBeNull();
  });

  it("la règle la plus précise l'emporte", () => {
    const rules = [rule({ id: "generale" }), rule({ id: "pays", countryCode: "TN" }), rule({ id: "fournisseur", supplierId: "demo" }), rule({ id: "les-deux", supplierId: "demo", countryCode: "TN" }), rule({ id: "vol", kind: "flight", supplierId: "demo", countryCode: "TN" })];
    expect(pickRule(rules, { supplierId: "demo", kind: "hotel", country: "TN" })?.id).toBe("les-deux");
    expect(pickRule(rules, { supplierId: "demo", kind: "hotel", country: "TR" })?.id).toBe("fournisseur");
    expect(pickRule(rules, { supplierId: "autre", kind: "hotel", country: "TN" })?.id).toBe("pays");
    expect(pickRule(rules, { supplierId: "autre", kind: "hotel", country: "SN" })?.id).toBe("generale");
    expect(pickRule([], { supplierId: "demo", kind: "hotel", country: "TN" })).toBeNull();
  });
});

describe("mapping des offres", () => {
  const raw = demoOffers(SEARCH);
  const full = () => {
    const t = emptyTable();
    t.destination.set("TUN", "TN:Tunis").set("HAM", "TN:Hammamet");
    for (const h of raw) t.hotel.set(h.hotelCode, "supplier");
    t.room.set("DBL.ST", "double").set("TPL.ST", "triple").set("FAM.SU", "family").set("APT.1B", "apartment");
    t.board.set("BB", "breakfast").set("HB", "half_board").set("AI", "all_inclusive").set("RO", "room_only");
    t.status.set("OK", "confirmed").set("RQ", "on_request");
    return t;
  };

  it("rien n'est montré tant que rien n'est mappé, et tout part dans la file", () => {
    const out = mapHotelOffers("demo", raw, emptyTable(), { fx: FX, rules: [] }, { ...SEARCH, persons: 3 });
    expect(out.offers).toEqual([]);
    const entities = new Set(out.unmapped.map((u) => u.entity));
    expect([...entities].sort()).toEqual(["board", "destination", "hotel", "room", "status"]);
    expect(out.unmapped.filter((u) => u.entity === "hotel")).toHaveLength(raw.length);
  });

  it("une chambre au type inconnu est écartée, les autres restent", () => {
    const t = full();
    t.room.delete("FAM.SU");
    const out = mapHotelOffers("demo", raw, t, { fx: FX, rules: [] }, { ...SEARCH, persons: 3 });
    expect(out.unmapped).toEqual([{ entity: "room", code: "FAM.SU", label: "Family Suite", sample: { hotel: "[DÉMO] Club Hammamet Plage" } }]);
    expect(out.offers.flatMap((o) => o.rooms.map((r) => r.room))).not.toContain("family");
    expect(out.dropped).toEqual([{ reason: "room_unmapped", count: 2 }]);
  });

  it("tout mappé : offres avec notre vocabulaire, la moins chère d'abord", () => {
    const out = mapHotelOffers("demo", raw, full(), { fx: FX, rules: [rule({ percent: 12 })] }, { ...SEARCH, persons: 3 });
    expect(out.unmapped).toEqual([]);
    expect(out.offers.map((o) => `${o.country}:${o.city}`)).toEqual(expect.arrayContaining(["TN:Tunis", "TN:Hammamet"]));
    for (const o of out.offers) {
      const totals = o.rooms.map((r) => r.price.totalMad);
      expect(totals).toEqual([...totals].sort((a, b) => a - b));
      expect(o.hotel.source).toBe("supplier");
    }
  });

  it("devise sans taux : chambres écartées avec la raison", () => {
    const out = mapHotelOffers("demo", raw, full(), { fx: {}, rules: [] }, { ...SEARCH, persons: 3 });
    expect(out.offers).toEqual([]);
    expect(out.dropped[0].reason).toBe("fx_missing_EUR");
  });

  it("hôtel relié à notre catalogue", () => {
    const t = full();
    t.hotel.set("DM-TUN-001", "catalog:hotel123");
    const out = mapHotelOffers("demo", raw, t, { fx: FX, rules: [] }, { ...SEARCH, persons: 3 });
    expect(out.offers.find((o) => o.hotelCode === "DM-TUN-001")?.hotel).toMatchObject({ source: "catalog", catalogId: "hotel123" });
  });
});

describe("suggestions de mapping", () => {
  it("chambres, pensions, statuts, destinations", () => {
    expect(suggestMapping("room", "DBL.ST", "Double Standard")).toBe("double");
    expect(suggestMapping("room", "FAM.SU", "Family Suite")).toBe("family");
    expect(suggestMapping("room", "JS.SV", "Junior Suite Sea View")).toBe("suite");
    expect(suggestMapping("room", "APT.1B", "Apartment 1 bedroom")).toBe("apartment");
    expect(suggestMapping("board", "AI", "All Inclusive")).toBe("all_inclusive");
    expect(suggestMapping("board", "HB", "Half Board")).toBe("half_board");
    expect(suggestMapping("board", "RO", "Room Only")).toBe("room_only");
    expect(suggestMapping("status", "RQ", "RQ")).toBe("on_request");
    expect(suggestMapping("destination", "HAM", "Hammamet", "TN")).toBe("TN:Hammamet");
    expect(suggestMapping("room", "ZZZ", "Inconnu")).toBeNull();
  });

  it("valeurs internes acceptées", () => {
    expect(validInternalValue("destination", "TN:Hammamet")).toBe(true);
    expect(validInternalValue("destination", "tunisie")).toBe(false);
    expect(validInternalValue("hotel", "catalog:abc123")).toBe(true);
    expect(validInternalValue("hotel", "supplier")).toBe(true);
    expect(validInternalValue("hotel", "n'importe quoi")).toBe(false);
    expect(validInternalValue("room", "double")).toBe(true);
    expect(validInternalValue("board", "lunch")).toBe(false);
  });
});

describe("fournisseur de démonstration", () => {
  it("stable, en euros, filtré par pays et par ville", () => {
    expect(demoOffers(SEARCH)).toEqual(demoOffers(SEARCH));
    expect(demoOffers({ ...SEARCH, country: "TR" }).every((h) => h.destinationCode === "IST")).toBe(true);
    expect(demoOffers({ ...SEARCH, city: "hammamet" }).every((h) => h.destinationCode === "HAM")).toBe(true);
    expect(demoOffers({ ...SEARCH, country: "SN" })).toEqual([]);
    expect(demoOffers(SEARCH)[0].rooms[0].net.currency).toBe("EUR");
  });

  it("refusé en environnement « live »", async () => {
    const ctx = { environment: "live" as const, settings: {}, credentials: {}, signal: AbortSignal.timeout(1000) };
    expect((await demoConnector.testConnection(ctx)).ok).toBe(false);
    await expect(demoConnector.searchHotels!(ctx, SEARCH)).rejects.toThrow();
  });
});

describe("validations de la Console", () => {
  it("fournisseur", () => {
    expect(validateSupplier("demo-hotels", { name: "Démo", kind: "hotel", connector: "demo", priority: 10 }, ["demo"])).toMatchObject({ value: { id: "demo-hotels", environment: "test", enabled: false } });
    expect(validateSupplier("Demo Hotels", { name: "x", kind: "hotel", connector: "demo" }, ["demo"])).toHaveProperty("error");
    expect(validateSupplier("demo", { name: "x", kind: "hotel", connector: "gds" }, ["demo"])).toHaveProperty("error");
    expect(validateSupplier("demo", { name: "x", kind: "hotel", connector: "demo", settings: { baseUrl: "http://x" } }, ["demo"])).toHaveProperty("error");
  });

  it("taux et marges", () => {
    expect(validateFx("eur", { rateToMad: 10.8, marginPercent: 1.5 })).toEqual({ value: { currency: "EUR", rateToMad: 10.8, marginPercent: 1.5 } });
    expect(validateFx("MAD", { rateToMad: 1 })).toHaveProperty("error");
    expect(validateFx("USD", { rateToMad: 0 })).toHaveProperty("error");
    expect(validateMarkup({ kind: "hotel", percent: 12 })).toMatchObject({ value: { percent: 12, unit: "booking" } });
    expect(validateMarkup({ kind: "hotel" })).toHaveProperty("error");
    expect(validateMarkup({ kind: "hotel", percent: 5, countryCode: "tunisie" })).toHaveProperty("error");
  });

  it("recherche", () => {
    expect(validateHotelSearch({ country: "tn", checkIn: "2027-08-03", checkOut: "2027-08-07" })).toMatchObject({ value: { country: "TN", rooms: [{ adults: 2, children: [] }] } });
    expect(validateHotelSearch({ country: "TN", checkIn: "2027-08-07", checkOut: "2027-08-03" })).toHaveProperty("error");
    expect(validateHotelSearch({ country: "TN", checkIn: "2027-08-01", checkOut: "2027-09-15" })).toHaveProperty("error");
  });
});

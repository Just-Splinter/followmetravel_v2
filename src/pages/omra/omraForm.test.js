import { describe, expect, it } from "vitest";
import { emptyOmra, omraDocumentAttrs } from "../../services/omra";
import {
  addDays,
  chainStays,
  departureNights,
  duplicateOmra,
  emptyDeparture,
  emptyFormula,
  frDate,
  linesToList,
  move,
  newOmra,
  omraRows,
  omraSummary,
  omraWarnings,
  priceValue,
  removeTier,
  updateStay,
  validateOmra,
} from "./omraForm";

// Flyer 2 : 3 gammes, Makkah 8 nuits puis Madinah 6, 1448 H.
const flyer2 = () => ({
  ...emptyOmra(2026),
  hijriYear: "1448",
  text: { ar: { title: "عمرة المولد النبوي", includes: [], notes: [] }, fr: { title: "Omra du Mawlid", includes: [], notes: [] }, en: { title: "", includes: [], notes: [] } },
  tiers: [
    { id: "t1", ar: "برنامج اقتصادي", fr: "", en: "" },
    { id: "t2", ar: "برنامج متوسط", fr: "", en: "" },
  ],
  departures: [{ id: "d1", from: "2026-08-20", to: "2026-09-03", label: "", stays: [{ city: "makkah", from: "", to: "", nights: 8 }, { city: "madinah", from: "", to: "", nights: 6 }] }],
  formulas: [
    { ...emptyFormula("t1"), id: "f1", makkah: { name: "فندق الكسوة", meals: "none" }, madinah: { name: "فندق الإيمان", meals: "breakfast" }, prices: { quad: 13900, triple: 14900, double: 16900, single: 0 } },
    { ...emptyFormula("t2"), id: "f2", makkah: { name: "فندق دار الإيمان" }, madinah: { name: "" }, prices: { quad: 0, triple: 0, double: 18500, single: 0 } },
  ],
});

describe("dates", () => {
  it("formate et décale les dates ISO", () => {
    expect(frDate("2026-11-25")).toBe("25/11/2026");
    expect(frDate("")).toBe("");
    expect(addDays("2026-02-27", 3)).toBe("2026-03-02");
    expect(addDays("", 3)).toBe("");
  });

  it("calcule les nuits d'un séjour depuis ses dates", () => {
    const s = updateStay({ city: "makkah", from: "", to: "", nights: 0 }, { from: "2026-11-25" });
    expect(s.nights).toBe(0);
    expect(updateStay(s, { to: "2026-11-30" }).nights).toBe(5);
    // Saisie manuelle des nuits sans dates : conservée.
    expect(updateStay({ city: "madinah", nights: 0 }, { nights: 4 }).nights).toBe(4);
  });

  it("enchaîne les séjours depuis le début du départ (flyer 2 : 8 + 6 nuits)", () => {
    const d = chainStays(flyer2().departures[0]);
    expect(d.stays.map((s) => [s.from, s.to])).toEqual([["2026-08-20", "2026-08-28"], ["2026-08-28", "2026-09-03"]]);
    expect(departureNights(d)).toEqual({ trip: 14, stays: 14 });
  });

  it("laisse les séjours tels quels sans date de départ", () => {
    const d = emptyDeparture();
    expect(chainStays(d).stays).toEqual(d.stays);
  });
});

describe("validateOmra", () => {
  it("exige un départ daté et une formule avec un prix", () => {
    const e = validateOmra(emptyOmra(2026));
    expect(e.departures).toHaveLength(1);
    expect(e.formulas).toHaveLength(1);
  });

  it("accepte un programme complet", () => {
    expect(validateOmra(flyer2())).toEqual({});
  });

  it("signale des dates inversées", () => {
    const o = flyer2();
    o.departures[0] = { ...o.departures[0], to: "2026-08-01" };
    expect(validateOmra(o).departures[0]).toMatch(/Départ 1/);
  });

  it("avertit quand les nuits ne correspondent pas et quand une formule n'a pas d'hôtel", () => {
    const o = flyer2();
    o.departures[0].stays[1].nights = 5;
    o.formulas[1] = { ...o.formulas[1], makkah: { name: "" } };
    const w = omraWarnings(o);
    expect(w.departures[0]).toMatch(/13 nuits de séjour pour 14/);
    expect(w.formulas[0]).toMatch(/Formule 2/);
  });
});

describe("listes", () => {
  it("déplace un élément sans sortir des limites", () => {
    expect(move([1, 2, 3], 0, 1)).toEqual([2, 1, 3]);
    expect(move([1, 2, 3], 0, -1)).toEqual([1, 2, 3]);
  });

  it("retire une gamme et détache ses formules", () => {
    const o = removeTier(flyer2(), "t1");
    expect(o.tiers.map((t) => t.id)).toEqual(["t2"]);
    expect(o.formulas.map((f) => f.tierId)).toEqual(["", "t2"]);
  });

  it("convertit les lignes et les prix saisis", () => {
    expect(linesToList("Visa\n\n  Billet d'avion \n")).toEqual(["Visa", "Billet d'avion"]);
    expect(priceValue("12 500")).toBe(12500);
    expect(priceValue("")).toBe(0);
  });
});

describe("liste du dashboard", () => {
  const doc = (o, $id, status = "published") => ({ $id, ...omraDocumentAttrs(o, { status }) });

  it("lit les documents Omra, ignore les autres, trie par ordre", () => {
    const a = { ...flyer2(), order: 2 };
    const b = { ...flyer2(), order: 1, text: { ...flyer2().text, fr: { title: "B" } } };
    const rows = omraRows([doc(a, "a"), { $id: "x", title: "Package", data: "{}" }, doc(b, "b", "draft")]);
    expect(rows.map((r) => r.$id)).toEqual(["b", "a"]);
    expect(rows[0].status).toBe("draft");
  });

  it("résume un programme", () => {
    const [row] = omraRows([doc(flyer2(), "a")]);
    expect(omraSummary(row)).toEqual({
      titleAr: "عمرة المولد النبوي",
      titleFr: "Omra du Mawlid",
      period: "1448 H · 2026",
      departures: ["20/08 → 03/09"],
      minPrice: 13900,
      formulas: 2,
      draft: false,
    });
  });
});

describe("newOmra", () => {
  it("crée un brouillon avec un départ et une formule vides", () => {
    const o = newOmra(2026);
    expect(o.status).toBe("draft");
    expect(o.lang).toBe("ar");
    expect(o.departures).toHaveLength(1);
    expect(omraDocumentAttrs(o).status).toBe("draft");
  });
});

describe("duplicateOmra", () => {
  it("copie en brouillon avec de nouveaux ids", () => {
    const src = { ...flyer2(), $id: "abc", status: "published", docTitle: "x" };
    const c = duplicateOmra(src);
    expect(c.$id).toBeUndefined();
    expect(c.status).toBe("draft");
    expect(c.text.fr.title).toBe("Omra du Mawlid (copie)");
    expect(c.text.en.title).toBe("");
    expect(c.formulas.map((f) => f.id)).not.toContain("f1");
    expect(c.formulas[0].tierId).toBe("t1");
    expect(c.departures[0].id).not.toBe("d1");
    expect(c.formulas[0].prices.quad).toBe(13900);
  });
});

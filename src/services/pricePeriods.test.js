import { describe, expect, it } from "vitest";
import { applyPeriods, closedFormulesOf, departuresInPeriod, inPeriod, isFormuleClosed, overlappingPeriods, periodOf, toggleFormule } from "./pricePeriods";

const rates = (amount) => [{ category: "Économique", name: "Grand Ons", rooms: { Double: amount } }];
const NOEL = { id: "p1", name: "Noël", from: "20/12", to: "05/01", hotelSupplements: rates(800), closedFormules: ["Confort"] };
const ETE = { id: "p2", name: "Été", from: "01/07", to: "31/08", hotelSupplements: rates(400), closedFormules: [] };

describe("inPeriod / periodOf", () => {
  it("bornes comprises, période à cheval sur l'année", () => {
    expect(inPeriod("20/12", NOEL)).toBe(true);
    expect(inPeriod("27/12", NOEL)).toBe(true);
    expect(inPeriod("05/01", NOEL)).toBe(true);
    expect(inPeriod("06/01", NOEL)).toBe(false);
    expect(inPeriod("19/12", NOEL)).toBe(false);
    expect(inPeriod("15/07", ETE)).toBe(true);
    expect(inPeriod("15/09", ETE)).toBe(false);
  });
  it("date ou période incomplète : jamais dedans", () => {
    expect(inPeriod("", NOEL)).toBe(false);
    expect(inPeriod("27/12", { from: "20/12", to: "" })).toBe(false);
    expect(periodOf({ from: "27/12" }, [{ id: "x", from: "", to: "" }, NOEL])).toBe(NOEL);
  });
  it("départs d'une période", () => {
    const deps = [{ from: "12/12" }, { from: "27/12" }, { from: "02/01" }];
    expect(departuresInPeriod(deps, NOEL).map((d) => d.from)).toEqual(["27/12", "02/01"]);
  });
});

describe("formules fermées", () => {
  it("reconnues sans tenir compte de la casse ni des accents", () => {
    expect(isFormuleClosed(NOEL, "confort")).toBe(true);
    expect(isFormuleClosed(NOEL, "Économique")).toBe(false);
    expect(closedFormulesOf({})).toEqual([]);
  });
  it("cocher / décocher une formule", () => {
    expect(toggleFormule(NOEL, "Confort", true)).toEqual([]);
    expect(toggleFormule(ETE, "Luxe", false)).toEqual(["Luxe"]);
  });
});

describe("applyPeriods", () => {
  it("remplit les départs de la période (libellé, prix, formules fermées)", () => {
    const deps = [{ id: "a", from: "12/12", to: "19/12" }, { id: "b", from: "27/12", to: "03/01" }];
    const out = applyPeriods(deps, [NOEL]);
    expect(out[0]).toBe(deps[0]);
    expect(out[1]).toMatchObject({ periodId: "p1", label: "Noël", closedFormules: ["Confort"], hotelSupplements: rates(800) });
    // Copie : modifier la période ensuite ne touche pas le départ déjà rempli.
    expect(out[1].hotelSupplements).not.toBe(NOEL.hotelSupplements);
  });
  it("suit les changements de la période et revient aux prix par défaut quand elle disparaît", () => {
    const [dep] = applyPeriods([{ id: "b", from: "27/12" }], [NOEL]);
    const [more] = applyPeriods([dep], [{ ...NOEL, hotelSupplements: rates(1000), closedFormules: [] }]);
    expect(more.hotelSupplements).toEqual(rates(1000));
    expect(more.closedFormules).toBeUndefined();
    const [back] = applyPeriods([more], []);
    expect(back).toEqual({ id: "b", from: "27/12", hotelSupplements: [] });
  });
  it("garde les prix propres d'un départ (periodOwn), mais pas le libellé ni les formules", () => {
    const own = { id: "b", from: "27/12", periodId: "p1", periodOwn: true, hotelSupplements: rates(1500) };
    const [out] = applyPeriods([own], [NOEL]);
    expect(out.hotelSupplements).toEqual(rates(1500));
    expect(out).toMatchObject({ label: "Noël", closedFormules: ["Confort"] });
    const [left] = applyPeriods([out], []);
    expect(left.hotelSupplements).toEqual(rates(1500));
    expect(left.periodOwn).toBeUndefined();
  });
  it("même liste si rien ne change ; première période gagnante en cas de chevauchement", () => {
    const deps = applyPeriods([{ id: "b", from: "27/12" }], [NOEL]);
    expect(applyPeriods(deps, [NOEL])).toBe(deps);
    const overlap = { id: "p3", name: "Fêtes", from: "25/12", to: "31/12", hotelSupplements: [] };
    expect(applyPeriods([{ id: "c", from: "27/12" }], [NOEL, overlap])[0].periodId).toBe("p1");
    expect(overlappingPeriods([NOEL, ETE, overlap]).map(([a, b]) => `${a.id}-${b.id}`)).toEqual(["p1-p3"]);
  });
});

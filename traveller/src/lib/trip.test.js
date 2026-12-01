import { describe, expect, it } from "vitest";
import { STATUS_GROUPS, localToday, programDay, tripPhase, waLink, waNumber, withinBudget } from "./trip.js";

describe("phase du voyage (date locale)", () => {
  it("avant, pendant, après", () => {
    expect(tripPhase("2026-08-03", "2026-08-09", "2026-08-02")).toEqual({ phase: "before", day: null, daysToGo: 1, totalDays: 7 });
    expect(tripPhase("2026-08-03", "2026-08-09", "2026-08-05")).toMatchObject({ phase: "during", day: 3, totalDays: 7 });
    expect(tripPhase("2026-08-03", "2026-08-09", "2026-08-12")).toMatchObject({ phase: "after" });
    expect(tripPhase(null, null, "2026-08-12").phase).toBe("unknown");
  });

  it("aujourd'hui dans le fuseau de l'appareil", () => {
    expect(localToday(new Date(2026, 7, 3, 23, 30))).toBe("2026-08-03");
  });

  it("jour du programme", () => {
    const days = [{ num: "1", title: "A" }, { num: "2", title: "B" }];
    expect(programDay(days, 2).title).toBe("B");
    expect(programDay(days, 3)).toBeNull();
  });
});

describe("WhatsApp", () => {
  it("numéros marocains et internationaux", () => {
    expect(waNumber("0612345678")).toBe("212612345678");
    expect(waNumber("+212 6 12 34 56 78")).toBe("212612345678");
    expect(waNumber("00216 22 333 444")).toBe("21622333444");
    expect(waNumber("")).toBe("");
    expect(waLink("0612345678", "Bonjour")).toBe("https://wa.me/212612345678?text=Bonjour");
    expect(waLink("", "x")).toBe("");
  });
});

describe("recherche", () => {
  it("budget du groupe et statut d'entrée", () => {
    const tn = { entryStatus: "visa_free", fromPriceMad: 5400 };
    expect(withinBudget(tn, 4, 25000)).toBe(true);
    expect(withinBudget(tn, 5, 25000)).toBe(false);
    expect(withinBudget({ entryStatus: "visa" }, 4, 1000)).toBe(true);
    expect(STATUS_GROUPS.free(tn)).toBe(true);
    expect(STATUS_GROUPS.simple({ entryStatus: "visa_on_arrival" })).toBe(true);
    expect(STATUS_GROUPS.visa(tn)).toBe(false);
  });
});

import { describe, expect, it, vi } from "vitest";
import { importOmraFlyer, omraFromAi, translateOmra } from "./omraImport";
import { normalizeOmra } from "./omra";

describe("omraImport", () => {
  it("réponse de l'IA → programme v2 en brouillon, ids attribués, gammes reliées", () => {
    const o = omraFromAi({
      omra: {
        year: 2026, hijriYear: "1448", text: { ar: { title: "عمرة نوفمبر" } },
        departures: [{ from: "2026-11-25", to: "2026-12-09", stays: [{ city: "makkah", nights: 8 }, { city: "madinah", nights: 6 }] }],
        tiers: [{ id: "t1", ar: "برنامج اقتصادي" }, { ar: "برنامج متوسط" }],
        formulas: [{ tierId: "t1", makkah: { name: "اعمار الديوان", meals: "none" }, madinah: { name: "اعمار طيبة" }, prices: { quad: "14 700", double: 17200 } }],
      },
    });
    expect(o.status).toBe("draft");
    expect(o.lang).toBe("ar");
    expect(o.tiers.map((t) => t.id)).toEqual(["t1", "t2"]);
    expect(o.formulas[0]).toMatchObject({ tierId: "t1", prices: { quad: 14700, double: 17200, triple: 0, single: 0 } });
    expect(o.formulas[0].id).toBeTruthy();
    expect(o.departures[0].id).toBeTruthy();
    expect(omraFromAi({}).formulas).toEqual([]);
  });

  it("import : refuse un format non pris en charge sans appeler l'API", async () => {
    const request = vi.fn();
    await expect(importOmraFlyer({ name: "a.docx", type: "application/msword" }, { request })).rejects.toThrow(/Format non pris en charge/);
    expect(request).not.toHaveBeenCalled();
  });

  it("traduction : FR/EN, gammes et noms latins remplis sans écraser une saisie", async () => {
    const o = normalizeOmra({
      v: 2, lang: "ar", text: { ar: { title: "عمرة نوفمبر", includes: ["تذكرة"] }, en: { title: "Umrah (saisi)" } },
      tiers: [{ id: "t1", ar: "برنامج اقتصادي", fr: "Éco (saisi)" }],
      formulas: [{ id: "f1", makkah: { name: "فيرمونت" }, madinah: { name: "اعمار طيبة", nameLatin: "Emaar Taiba (saisi)" }, prices: { quad: 1 } }],
    });
    const request = vi.fn(async () => ({
      fr: { title: "Omra Novembre", includes: ["Billet"] }, en: { title: "Umrah November" },
      tiers: { fr: ["Économique"], en: ["Economy"] }, hotels: ["Fairmont", "Emaar Taiba"],
    }));
    const out = await translateOmra(o, { request });
    expect(request).toHaveBeenCalledWith("POST", "/v1/ai/omra-translate", {
      body: { from: "ar", text: o.text.ar, tiers: ["برنامج اقتصادي"], hotels: ["فيرمونت", "اعمار طيبة"] },
    });
    expect(out.text.fr).toMatchObject({ title: "Omra Novembre", includes: ["Billet"] });
    expect(out.text.en.title).toBe("Umrah (saisi)");
    expect(out.text.ar.title).toBe("عمرة نوفمبر");
    expect(out.tiers[0]).toMatchObject({ fr: "Éco (saisi)", en: "Economy" });
    expect(out.formulas[0].makkah.nameLatin).toBe("Fairmont");
    expect(out.formulas[0].madinah.nameLatin).toBe("Emaar Taiba (saisi)");
  });
});

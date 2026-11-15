import { describe, expect, it } from "vitest";
import { normalizeOmra } from "../services/omra";
import {
  cityNights,
  departureStays,
  formatDay,
  formatRange,
  formulaHotelsLabel,
  nightsWord,
  omraRoomLines,
  starsOf,
  stayCities,
} from "./omraView";
import { initialLocale } from "./localeInit";

// Flyer (2) : Makkah 8 nuits puis Madinah 6, deux départs aux séjours identiques.
const flyer2 = normalizeOmra({
  v: 2,
  year: 2026,
  hijriYear: "1448",
  departures: [
    { id: "d1", from: "2026-11-20", to: "2026-12-04", stays: [{ city: "makkah", nights: 8 }, { city: "madinah", nights: 6 }] },
    { id: "d2", from: "2026-12-10", to: "2026-12-24", stays: [{ city: "makkah", nights: 8 }, { city: "madinah", nights: 6 }] },
  ],
  formulas: [
    { id: "f1", makkah: { name: "فندق أ", nameLatin: "Hotel A", stars: 3 }, madinah: { name: "فندق ب" }, prices: { quad: 14900, double: 17900 } },
  ],
});

// Flyer (3) : séjours différents selon le départ, Madinah d'abord sur le 1er.
const flyer3 = normalizeOmra({
  v: 2,
  year: 2026,
  departures: [
    { id: "a", from: "2026-11-27", to: "2026-12-07", stays: [{ city: "madinah", nights: 5 }, { city: "makkah", nights: 5 }] },
    { id: "b", from: "2026-11-28", to: "2026-12-08", stays: [{ city: "madinah", nights: 4 }, { city: "makkah", nights: 6 }] },
  ],
  formulas: [{ id: "f", makkah: { name: "مكة" }, madinah: { name: "المدينة" }, prices: { quad: 1 } }],
});

describe("omraView", () => {
  it("formats ISO days per locale, in UTC", () => {
    expect(formatDay("2026-11-27", "fr")).toMatch(/^27 nov/);
    expect(formatDay("2026-11-27", "en", true)).toBe("27 Nov 2026");
    expect(formatDay("2026-11-27", "ar", true)).toContain("2026");
    expect(formatDay("lundi", "fr")).toBe("lundi");
  });

  it("puts the year only on the end date when both share it", () => {
    const r = formatRange("2026-11-27", "2026-12-07", "en");
    expect(r).toEqual({ from: "27 Nov", to: "7 Dec 2026" });
    expect(formatRange("2026-12-28", "2027-01-07", "en").from).toBe("28 Dec 2026");
    expect(formatRange("", "", "fr")).toEqual({ from: "", to: "" });
  });

  it("agrees the word « nights » in fr / en / ar", () => {
    expect(nightsWord(1, "fr")).toBe("nuit");
    expect(nightsWord(8, "fr")).toBe("nuits");
    expect(nightsWord(1, "en")).toBe("night");
    expect(nightsWord(6, "en")).toBe("nights");
    expect(nightsWord(1, "ar")).toBe("ليلة");
    expect(nightsWord(2, "ar")).toBe("ليلتان");
    expect(nightsWord(8, "ar")).toBe("ليالٍ");
    expect(nightsWord(12, "ar")).toBe("ليلة");
  });

  it("orders hotel columns like the first departure's stays", () => {
    expect(stayCities(flyer2)).toEqual(["makkah", "madinah"]);
    expect(stayCities(flyer3)).toEqual(["madinah", "makkah"]);
    expect(stayCities(normalizeOmra({ v: 2, formulas: [{ madinah: { name: "x" } }] }))).toEqual(["madinah"]);
    expect(stayCities(normalizeOmra({ v: 2 }))).toEqual(["makkah", "madinah"]);
  });

  it("gives a city's nights only when every departure agrees", () => {
    expect(cityNights(flyer2, "makkah")).toBe(8);
    expect(cityNights(flyer2, "madinah")).toBe(6);
    expect(cityNights(flyer3, "makkah")).toBeNull();
    expect(cityNights(normalizeOmra({ v: 2 }), "makkah")).toBeNull();
  });

  it("lists a departure's stays with nights, in order", () => {
    expect(departureStays(flyer3.departures[1]).map((s) => `${s.city}:${s.nights}`)).toEqual(["madinah:4", "makkah:6"]);
    expect(departureStays(null)).toEqual([]);
  });

  it("labels a formula with Latin names, Arabic as fallback", () => {
    expect(formulaHotelsLabel(flyer2.formulas[0])).toBe("Makkah — Hotel A · Madinah — فندق ب");
    expect(formulaHotelsLabel({ makkah: {}, madinah: {} })).toBe("Omra");
  });

  it("builds the API room lines in flyer order, children last", () => {
    expect(omraRoomLines({ double: 1, quad: 2, triple: 0 }, 1)).toEqual([
      { type: "quad", qty: 2 },
      { type: "double", qty: 1 },
      { type: "child", qty: 1 },
    ]);
    expect(omraRoomLines({ quad: "2.7", single: -1 })).toEqual([{ type: "quad", qty: 2 }]);
  });

  it("draws 0–5 stars", () => {
    expect(starsOf(5)).toBe("★★★★★");
    expect(starsOf(9)).toBe("★★★★★");
    expect(starsOf(null)).toBe("");
  });
});

describe("initialLocale", () => {
  it("prefers ?lang=, then the saved choice, then Arabic on /omra, then French", () => {
    expect(initialLocale({ search: "?lang=en", pathname: "/omra", choice: "fr" })).toBe("en");
    expect(initialLocale({ search: "?lang=xx", pathname: "/omra", choice: "fr" })).toBe("fr");
    expect(initialLocale({ pathname: "/omra" })).toBe("ar");
    expect(initialLocale({ pathname: "/omra/reserver/abc" })).toBe("ar");
    expect(initialLocale({ pathname: "/omrax" })).toBe("fr");
    expect(initialLocale({ pathname: "/", choice: "ar" })).toBe("ar");
    expect(initialLocale({ pathname: "/voyages", choice: "zz" })).toBe("fr");
    expect(initialLocale()).toBe("fr");
  });
});

import { describe, expect, it } from "vitest";
import { DEFAULT_OPENING_HOURS } from "../services/agency";
import { DEFAULT_AGENCY_ADDRESS, agencyFactRows, openingHoursLines } from "./agencyFacts";

describe("openingHoursLines", () => {
  it("regroupe les jours consécutifs aux mêmes horaires et omet les jours fermés", () => {
    const lines = openingHoursLines(DEFAULT_OPENING_HOURS, "fr");
    expect(lines).toHaveLength(1);
    expect(lines[0].hours).toBe("09:00–19:00");
    expect(lines[0].days).toMatch(/^lun\.? – sam\.?$/);
  });
  it("sépare les jours aux horaires différents", () => {
    const hours = {
      ...DEFAULT_OPENING_HOURS,
      sat: [{ from: "09:00", to: "13:00" }],
      sun: [],
    };
    const lines = openingHoursLines(hours, "en");
    expect(lines.map((l) => l.hours)).toEqual(["09:00–19:00", "09:00–13:00"]);
    expect(lines[0].days).toBe("Mon – Fri");
    expect(lines[1].days).toBe("Sat");
  });
  it("journée coupée et horaires absents", () => {
    const hours = { mon: [{ from: "09:00", to: "12:30" }, { from: "14:00", to: "18:00" }] };
    expect(openingHoursLines(hours, "en")).toEqual([{ days: "Mon", hours: "09:00–12:30, 14:00–18:00" }]);
    expect(openingHoursLines(undefined)).toEqual([]);
  });
});

describe("agencyFactRows", () => {
  it("n'affiche que les champs renseignés, sans les « [à compléter] »", () => {
    const rows = agencyFactRows({
      legalName: "ASFARI VOYAGE",
      licenceNumber: "[à compléter]",
      ice: "",
      rc: "12345",
      address: "",
      phones: ["+212 664 586 425", "[à compléter]"],
      email: "contact@followmetravel.ma",
    });
    expect(rows.map((r) => r.key)).toEqual(["legal", "rc", "address", "phone", "email"]);
    expect(rows.find((r) => r.key === "address").items).toEqual([{ value: DEFAULT_AGENCY_ADDRESS }]);
    expect(rows.find((r) => r.key === "phone").items).toEqual([{ value: "+212 664 586 425", href: "tel:+212664586425" }]);
    expect(rows.find((r) => r.key === "email").items[0].href).toBe("mailto:contact@followmetravel.ma");
  });
  it("regroupe plusieurs numéros sur une seule ligne", () => {
    const rows = agencyFactRows({ phones: ["06 64 58 64 25", "05 20 65 55 75"], email: "" });
    expect(rows.filter((r) => r.key === "phone")).toHaveLength(1);
    expect(rows.find((r) => r.key === "phone").items.map((i) => i.href)).toEqual(["tel:0664586425", "tel:0520655575"]);
  });
});

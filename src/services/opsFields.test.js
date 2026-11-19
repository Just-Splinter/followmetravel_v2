import { describe, expect, it } from "vitest";
import { copyOps, dayOffset, fieldError, normalizeDDMM, normalizeHHMM, shiftDDMM, soldByDeparture } from "./opsFields";

describe("opérations d'un départ : formats", () => {
  it("heures : 09/30, 9h30, 930, 9.30, 9h → HH:MM ; texte libre signalé", () => {
    expect(normalizeHHMM("09/30")).toBe("09:30");
    expect(normalizeHHMM("9h30")).toBe("09:30");
    expect(normalizeHHMM("930")).toBe("09:30");
    expect(normalizeHHMM("1645")).toBe("16:45");
    expect(normalizeHHMM("9.30")).toBe("09:30");
    expect(normalizeHHMM("9h")).toBe("09:00");
    expect(fieldError("hhmm", "09:30")).toBeNull();
    expect(fieldError("hhmm", "25:00")).toMatch(/HH:MM/);
    expect(fieldError("hhmm", "matin")).toMatch(/HH:MM/);
    expect(fieldError("hhmm", "")).toBeNull();
  });

  it("dates : 5/12, 05.12 → JJ/MM ; 32/12 signalée", () => {
    expect(normalizeDDMM("5/12")).toBe("05/12");
    expect(normalizeDDMM("05.12")).toBe("05/12");
    expect(fieldError("ddmm", "08/12")).toBeNull();
    expect(fieldError("ddmm", "32/12")).toMatch(/JJ\/MM/);
  });
});

describe("copie d'un départ à l'autre", () => {
  it("dates décalées de l'écart entre départs (passage d'année compris), coûts non réglés", () => {
    expect(dayOffset("08/12", "12/12")).toBe(4);
    expect(dayOffset("28/12", "04/01")).toBe(7);
    expect(shiftDDMM("30/12", 4)).toBe("03/01");
    const src = {
      flights: [{ number: "AT 710", route: "CMN / IST", date: "08/12", dep: "09:30", arr: "16:45" }],
      stays: [{ city: "Istanbul", hotel: "Grand Ons", hotelId: "h1", from: "08/12", to: "15/12" }],
      supplierCosts: [{ supplier: "Grand Ons", label: "Chambres", amount: 900, perPax: true, dueDate: "2026-11-30", paidAt: "2026-11-20" }],
    };
    const out = copyOps(src, "08/12", "12/12");
    expect(out.flights[0]).toMatchObject({ number: "AT 710", date: "12/12", dep: "09:30" });
    expect(out.stays[0]).toMatchObject({ hotelId: "h1", from: "12/12", to: "19/12" });
    expect(out.supplierCosts[0]).toMatchObject({ amount: 900, dueDate: "2026-12-04", paidAt: "" });
    expect(src.flights[0].date).toBe("08/12");
  });
});

describe("voyageurs vendus par départ", () => {
  it("dossiers actifs du package seulement, par JJ/MM de départ", () => {
    const res = [
      { packageId: "p1", dateFrom: "08/12", totalPax: 2, status: "confirmed" },
      { packageId: "p1", dateFrom: "8/12", totalPax: 3, status: "pending" },
      { packageId: "p1", dateFrom: "08/12", totalPax: 4, status: "cancelled" },
      { packageId: "p2", dateFrom: "08/12", totalPax: 5, status: "paid" },
      { packageId: "p1", dateFrom: "12/12", totalPax: 1, status: "paid" },
    ];
    expect(soldByDeparture(res, "p1")).toEqual({ "08/12": 5, "12/12": 1 });
  });
});

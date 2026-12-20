import { describe, expect, it } from "vitest";
import { canonicalRoomType, childBand, isInfantColumn, roomCapacity } from "../src/reservations/pricing";

describe("canonicalRoomType : même table que le site", () => {
  it("chaque libellé de src/services/roomTypes.cases.js, côté API et côté site", async () => {
    // @ts-expect-error — module JS du front, sans types
    const { ROOM_LABEL_CASES } = await import("../../src/services/roomTypes.cases.js");
    // @ts-expect-error — module JS du front, sans types
    const front = await import("../../src/services/roomTypes.js");
    const cases = ROOM_LABEL_CASES as [string, string | null, number | null][];
    expect(cases.length).toBeGreaterThan(10);
    for (const [label, key, beds] of cases) {
      expect(canonicalRoomType(label), label).toBe(key);
      expect(front.canonicalRoomType(label), label).toBe(key);
      if (key) {
        expect(roomCapacity(label), label).toBe(beds);
        expect(front.roomCapacity(label), label).toBe(beds);
      }
    }
  });

  it("colonnes bébé : reconnues de la même façon côté API et côté site", async () => {
    // @ts-expect-error — module JS du front, sans types
    const { INFANT_COLUMN_CASES } = await import("../../src/services/roomTypes.cases.js");
    // @ts-expect-error — module JS du front, sans types
    const front = await import("../../src/services/roomTypes.js");
    for (const [label, infant] of INFANT_COLUMN_CASES as [string, boolean][]) {
      expect(isInfantColumn(label), label).toBe(infant);
      expect(front.isInfantColumn(label), label).toBe(infant);
    }
  });

  it("colonnes enfant : même tranche d'âge côté API et côté site (ENF 2-4,99, CHD 2-11…)", async () => {
    // @ts-expect-error — module JS du front, sans types
    const { CHILD_BAND_CASES } = await import("../../src/services/roomTypes.cases.js");
    // @ts-expect-error — module JS du front, sans types
    const front = await import("../../src/services/roomTypes.js");
    for (const [label, band] of CHILD_BAND_CASES as [string, { min: number; max: number } | null][]) {
      expect(childBand(label), label).toEqual(band);
      expect(front.childBand(label), label).toEqual(band);
    }
  });
});

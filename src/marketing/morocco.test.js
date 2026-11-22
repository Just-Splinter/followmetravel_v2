import { describe, expect, it } from "vitest";
import { isMorocco, moroccoLabel, moroccoPackages } from "./morocco";

const now = new Date("2026-11-22T10:00:00Z");
const pkg = (over) => ({ $id: "p", status: "published", country: "Turquie", ...over });

describe("isMorocco", () => {
  it("reconnaît le Maroc en français, anglais et arabe, sans tenir compte de la casse", () => {
    expect(isMorocco("Maroc")).toBe(true);
    expect(isMorocco(" maroc ")).toBe(true);
    expect(isMorocco("MOROCCO")).toBe(true);
    expect(isMorocco("المغرب")).toBe(true);
  });
  it("écarte les autres pays et les valeurs vides", () => {
    expect(isMorocco("Turquie")).toBe(false);
    expect(isMorocco("Marrakech")).toBe(false);
    expect(isMorocco("")).toBe(false);
    expect(isMorocco(undefined)).toBe(false);
  });
});

describe("moroccoPackages", () => {
  it("garde les voyages publiés dont le pays est le Maroc", () => {
    const list = [pkg({ $id: "a", country: "Maroc" }), pkg({ $id: "b" }), pkg({ $id: "c", country: "Morocco", status: "draft" })];
    expect(moroccoPackages(list, [], now).map((p) => p.$id)).toEqual(["a"]);
  });
  it("garde les voyages rattachés à une destination « Maroc » du CMS", () => {
    const dests = [{ $id: "d-ma", name: "Maroc" }, { $id: "d-tr", name: "Turquie" }];
    const list = [pkg({ $id: "a", country: "", destinations: ["d-ma"] }), pkg({ $id: "b", destinations: ["d-tr"] })];
    expect(moroccoPackages(list, dests, now).map((p) => p.$id)).toEqual(["a"]);
  });
  it("aucun voyage au Maroc : liste vide (l'entrée du menu reste cachée)", () => {
    expect(moroccoPackages([pkg({})], [], now)).toEqual([]);
    expect(moroccoPackages(undefined, undefined, now)).toEqual([]);
  });
});

describe("moroccoLabel", () => {
  it("suit la langue du visiteur", () => {
    expect(moroccoLabel("fr")).toBe("Maroc");
    expect(moroccoLabel("en")).toBe("Morocco");
    expect(moroccoLabel("ar")).toBe("المغرب");
  });
});

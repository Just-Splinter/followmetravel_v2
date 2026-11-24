import { describe, expect, it } from "vitest";
import { DEFAULT_CGV } from "../src/pdf/cgv";

describe("CGV par défaut", () => {
  it("le PDF des dossiers reprend exactement le texte du site (src/marketing/cgvContent.js)", async () => {
    // @ts-expect-error — module JS du front, sans types
    const front = await import("../../src/marketing/cgvContent.js");
    expect(DEFAULT_CGV).toEqual(front.CGV_SECTIONS);
  });
  it("identité de l'agence présente (ASFARI VOYAGE, agrément ODV 13736)", () => {
    const text = JSON.stringify(DEFAULT_CGV);
    expect(text).toContain("ASFARI VOYAGE");
    expect(text).toContain("ODV 13736");
    expect(DEFAULT_CGV.map((s) => s.heading).slice(-1)[0]).toBe("Article 8 – Acceptation des conditions générales de vente");
  });
});

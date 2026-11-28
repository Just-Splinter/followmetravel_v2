import { describe, expect, it } from "vitest";
import { packageFromDoc } from "./packageDoc";

const doc = (data, attrs = {}) => ({ $id: "p1", title: "Tour d'Égypte", basePrice: 17900, country: "Égypte", continent: "Afrique", data: JSON.stringify(data), ...attrs });

describe("packageFromDoc : pays affiché sur la fiche", () => {
  it("continent enregistré comme pays (« Afrique », traduit « Africa ») : pays du document", () => {
    const d = { country: "Afrique", i18n: { en: { country: "Africa" } } };
    expect(packageFromDoc(doc(d), "fr").country).toBe("Égypte");
    expect(packageFromDoc(doc(d), "en").country).toBe("Égypte");
  });

  it("vrai pays dans le programme : gardé (et sa traduction)", () => {
    const d = { country: "Égypte", i18n: { en: { country: "Egypt" } } };
    expect(packageFromDoc(doc(d), "fr").country).toBe("Égypte");
    expect(packageFromDoc(doc(d), "en").country).toBe("Egypt");
  });

  it("pas de pays dans le programme : pays du document", () => {
    expect(packageFromDoc(doc({}), "fr").country).toBe("Égypte");
  });
});

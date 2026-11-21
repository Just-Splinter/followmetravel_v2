import { describe, expect, it } from "vitest";
import { LIMITS, ROUND_THE_CLOCK, bandValue, editableInspirations, normalizeConcierge, slugValue, suggestBandLabel } from "./conciergeForm";

// Séparateur des milliers fr-MA (comme les prix du site) : « 7.000 » ou « 7 000 » selon la version d'ICU.
const sp = (s) => s.replace(/[\s.]/g, " ");

describe("Console › Chat du site : réglages du Concierge", () => {
  it("codes des puces sans accent ni espace", () => {
    expect(slugValue("Culture & découverte")).toBe("culture-decouverte");
    expect(slugValue("  Séjour de LUXE ")).toBe("sejour-de-luxe");
    expect(slugValue("")).toBe("");
  });

  it("puces par défaut affichées tant que rien n'est personnalisé", () => {
    expect(editableInspirations({}).map((o) => o.value)).toEqual(["soleil", "famille", "omra", "luxe", "culture"]);
    expect(editableInspirations({ inspirations: [{ value: "plage", label: "Plage" }] })).toEqual([{ value: "plage", label: "Plage" }]);
  });

  it("valeur enregistrée : textes nettoyés, puces codées, tranches triées", () => {
    const v = normalizeConcierge({
      name: "  Assistant Follow Me ",
      promise: "",
      avatarUrl: "http://pas-sur.test/a.png",
      inspirations: [
        { value: "", label: "Vacances au soleil" },
        { value: "soleil", label: "Doublon" },
        { value: "Famille", label: " Voyage en famille " },
        { value: "x", label: "" },
      ],
      budgetBands: [
        { label: "Plus de 15 000 DH", max: null },
        { label: "Moins de 7 000 DH", max: "7000" },
        { label: "7 000 à 10 000 DH", max: 10000 },
        { label: "Doublon", max: 10000 },
        { label: "Deuxième ouverte", max: "" },
        { label: "", max: 20000 },
      ],
    });
    expect(v.name).toBe("Assistant Follow Me");
    expect(v.promise).toBe("");
    expect(v.avatarUrl).toBe("");
    expect(v.inspirations).toEqual([
      { value: "vacances-au-soleil", label: "Vacances au soleil" },
      { value: "soleil", label: "Doublon" },
      { value: "famille", label: "Voyage en famille" },
    ]);
    expect(v.budgetBands).toEqual([
      { value: "lte-7000", label: "Moins de 7 000 DH", max: 7000 },
      { value: "lte-10000", label: "7 000 à 10 000 DH", max: 10000 },
      { value: "plus", label: "Plus de 15 000 DH", max: null },
    ]);
  });

  it("bornes de l'API : code réservé « any », codes de 24 caractères, libellés de 40, promesse « 24h/24 » signalée", () => {
    const v = normalizeConcierge({
      inspirations: [{ value: "any", label: "Je ne sais pas" }, { value: "", label: "Un très très long libellé de puce qui dépasse quarante caractères" }],
    });
    expect(v.inspirations).toHaveLength(1);
    expect(v.inspirations[0].value.length).toBeLessThanOrEqual(LIMITS.value);
    expect(v.inspirations[0].value).not.toMatch(/-$/);
    expect(v.inspirations[0].label.length).toBe(LIMITS.label);
    expect(ROUND_THE_CLOCK.test("Disponible 24h/24")).toBe(true);
    expect(ROUND_THE_CLOCK.test("Réponses 24/7")).toBe(true);
    expect(ROUND_THE_CLOCK.test("Réponses immédiates · conseillers aux heures d'ouverture")).toBe(false);
  });

  it("réglage vide : tout aux défauts du site", () => {
    expect(normalizeConcierge(undefined)).toEqual({ name: "", promise: "", avatarUrl: "", inspirations: [], budgetBands: [] });
  });

  it("libellés proposés pour les tranches", () => {
    expect(bandValue(7000)).toBe("lte-7000");
    expect(bandValue(null)).toBe("plus");
    expect(sp(suggestBandLabel(7000))).toBe("Moins de 7 000 DH");
    expect(sp(suggestBandLabel(10000, 7000))).toBe("7 000 à 10 000 DH");
    expect(sp(suggestBandLabel(null, 15000))).toBe("Plus de 15 000 DH");
    expect(suggestBandLabel(null)).toBe("");
  });
});

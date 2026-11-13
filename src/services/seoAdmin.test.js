import { describe, expect, it } from "vitest";
import { breadcrumbUrl, diffFields, fullTitleOf, lengthTone, overridePayload, pickFields, stepLabel, toForm, worstLevel } from "./seoAdmin";

const defaults = {
  title: "Voyage organisé Bali au départ du Maroc (2026)",
  description: "Circuits et séjours à Bali au départ de Casablanca : départs 2026, vols et hôtels inclus, paiement en plusieurs fois.",
  h1: "Voyage organisé Bali au départ du Maroc",
  intro: "Paragraphe 1.\n\nParagraphe 2.",
  faq: [{ q: "Q1 ?", a: "R1." }],
  keywords: ["voyage organisé bali"],
  noindex: false,
};

describe("surcharge enregistrée depuis l'éditeur", () => {
  it("envoie vide ce qui est égal à la valeur par défaut", () => {
    const form = { ...toForm(defaults), title: "  Bali : voyage organisé   depuis Casablanca ", keywords: "voyage bali, , circuit bali" };
    expect(overridePayload(form, defaults)).toEqual({
      title: "Bali : voyage organisé depuis Casablanca",
      description: "",
      h1: "",
      intro: "",
      faq: [],
      keywords: ["voyage bali", "circuit bali"],
      noindex: false,
    });
  });
  it("ignore les questions incomplètes de la FAQ", () => {
    const form = { ...toForm(defaults), faq: [{ q: "Q1 ?", a: "R1." }, { q: "Q2 ?", a: "" }, { q: "Q3 ?", a: "R3." }] };
    expect(overridePayload(form, defaults).faq).toEqual([{ q: "Q1 ?", a: "R1." }, { q: "Q3 ?", a: "R3." }]);
  });
});

describe("comparaison avant / après d'une proposition", () => {
  it("ne garde que les champs proposés qui changent", () => {
    const diffs = diffFields(defaults, { title: "Nouveau titre", h1: defaults.h1, faq: [...defaults.faq, { q: "Q2 ?", a: "R2." }] });
    expect(diffs.map((d) => d.field)).toEqual(["title", "faq"]);
    expect(diffs[0]).toMatchObject({ label: "Titre", before: defaults.title, after: "Nouveau titre" });
  });
  it("extrait les champs retouchés", () => {
    const form = toForm({ ...defaults, title: "Retouché" });
    expect(pickFields(form, ["title", "keywords"])).toEqual({ title: "Retouché", keywords: ["voyage organisé bali"] });
  });
});

describe("aides d'affichage", () => {
  it("titre complet, compteurs, contrôles, URL et étapes", () => {
    expect(fullTitleOf("Omra 2026")).toBe("Omra 2026 | Follow Me Travel");
    expect(fullTitleOf(defaults.title)).toBe(`${defaults.title} | Follow Me Travel`);
    const long = "Voyage organisé Thaïlande au départ du Maroc (2026)";
    expect(fullTitleOf(long)).toBe(long);
    expect(lengthTone("title", 50)).toBe("ok");
    expect(lengthTone("title", 10)).toBe("warn");
    expect(lengthTone("title", 90)).toBe("error");
    expect(lengthTone("description", 170)).toBe("warn");
    expect(worstLevel([{ level: "ok" }, { level: "warn" }])).toBe("warn");
    expect(worstLevel([{ level: "error" }, { level: "warn" }])).toBe("error");
    expect(breadcrumbUrl("https://www.followmetravel.ma", "/voyages-organises/thailande")).toBe("www.followmetravel.ma › voyages-organises › thailande");
    expect(stepLabel({ status: "running", step: "research", progress: { done: 3, total: 12 } })).toBe("Recherche des mots-clés (3/12)");
    expect(stepLabel({ status: "running", step: "proposals" })).toBe("Rédaction des propositions");
  });
});

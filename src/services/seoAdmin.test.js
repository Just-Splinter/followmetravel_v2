import { describe, expect, it } from "vitest";
import {
  breadcrumbUrl, diffFields, fieldPathLabel, fillVariables, fullTitleOf, getFieldPath, insertToken, lengthTone, overridePayload, pickFields, previewText,
  resolveSentences, setFieldPath, splitVariables, stepLabel, toForm, variableValues, worstLevel,
} from "./seoAdmin";
import { resolveSentences as apiResolveSentences } from "../../api/src/seo/seo.vars";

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

describe("variables : aperçu résolu et insertion", () => {
  const values = variableValues([
    { name: "prix", value: "14 900 DH" },
    { name: "dates", value: "10 janvier et 5 mars 2027" },
    { name: "prochain_depart", value: null },
  ]);

  it("même résolution que l'API : phrase retirée si la variable n'a pas de valeur", () => {
    const text = "Dès {prix} par personne. Prochain départ : {prochain_depart}. Dates : {dates}. Code {inconnue}.";
    expect(resolveSentences(text, values)).toBe("Dès 14 900 DH par personne. Dates : 10 janvier et 5 mars 2027.");
    expect(resolveSentences(text, values)).toBe(apiResolveSentences(text, values));
    expect(fillVariables("Bali dès {prix}", values)).toBe("Bali dès 14 900 DH");
    expect(fillVariables("Départ le {prochain_depart}", values)).toBeNull();
  });

  it("aperçu Google : saisie résolue, sinon valeur par défaut résolue", () => {
    expect(previewText("title", "Bali dès {prix}", "Défaut {dates}", values)).toBe("Bali dès 14 900 DH");
    expect(previewText("title", "Départ le {prochain_depart}", "Défaut ({dates})", values)).toBe("Défaut (10 janvier et 5 mars 2027)");
    expect(previewText("description", "", "Circuits dès {prix}.", values)).toBe("Circuits dès 14 900 DH.");
  });

  it("insertion au curseur, espaces ajoutés au contact d'un mot ; chemins de champs", () => {
    expect(insertToken("Dès par personne", "{prix}", 4, 4)).toEqual({ value: "Dès {prix} par personne", caret: 11 });
    expect(insertToken("Départ le", "{prochain_depart}", 9, 9)).toEqual({ value: "Départ le {prochain_depart}", caret: 27 });
    expect(insertToken("Prix : 14 900 DH.", "{prix}", 7, 16)).toEqual({ value: "Prix : {prix}.", caret: 13 });
    expect(insertToken("", "{dates}")).toEqual({ value: "{dates}", caret: 7 });
    const form = toForm({ ...defaults, faq: [{ q: "Q1 ?", a: "R1." }, { q: "Q2 ?", a: "R2." }] });
    expect(getFieldPath(form, "faq.1.a")).toBe("R2.");
    expect(setFieldPath(form, "faq.1.a", "Dès {prix}.").faq).toEqual([{ q: "Q1 ?", a: "R1." }, { q: "Q2 ?", a: "Dès {prix}." }]);
    expect(setFieldPath(form, "title", "T").title).toBe("T");
    expect(fieldPathLabel("faq.0.q")).toBe("Question 1");
    expect(fieldPathLabel("description")).toBe("Description");
  });

  it("variables mises en évidence", () => {
    expect(splitVariables("Dès {prix}.")).toEqual([{ text: "Dès ", variable: false }, { text: "{prix}", variable: true }, { text: ".", variable: false }]);
  });
});

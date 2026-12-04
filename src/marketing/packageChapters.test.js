import { describe, expect, it } from "vitest";
import { flightIncluded, isChapterSection, isIncludedSection, sectionGroups, travelDocuments } from "./packageChapters";

const titles = (list) => list.map((x) => x.section.title);
const items = (...texts) => texts.map((text) => ({ text }));

describe("sectionGroups", () => {
  it("regroupe les sections créées sous « Activités & Sorties », « Offre comprend » à part", () => {
    const sections = [
      { title: "Offre comprend", items: items("Vol", "Hôtel") },
      { title: "Activités & Sorties", badge: "optionnel", items: items("Bursa", "Bosphore") },
      { title: "Diner Croisière", badge: "450 Dh", items: [] },
    ];
    const g = sectionGroups(sections);
    expect(titles(g.activities)).toEqual(["Activités & Sorties", "Diner Croisière"]);
    expect(g.activities.map((x) => x.index)).toEqual([1, 2]);
    expect(titles(g.included)).toEqual(["Offre comprend"]);
  });
  it("écarte une section d'activités vide (ni élément ni badge)", () => {
    const g = sectionGroups([{ title: "Excursions", items: [{ text: "  " }] }, { title: "", items: items("x") }]);
    expect(g.activities).toEqual([]);
  });
  it("reconnaît les variantes de « compris » (FR, EN, AR)", () => {
    for (const title of ["Le prix comprend", "Ce qui est inclus", "What's included", "العرض يشمل"]) {
      expect(isIncludedSection({ title })).toBe(true);
    }
    for (const title of ["Activités & Sorties", "Non compris", "Excursions"]) {
      expect(isIncludedSection({ title })).toBe(false);
    }
  });
  it("liste vide ou absente", () => {
    expect(sectionGroups(undefined)).toEqual({ activities: [], included: [] });
  });
});

describe("isChapterSection", () => {
  it("reconnaît la section qui porte déjà le nom du chapitre, aux accents près", () => {
    expect(isChapterSection({ title: "Activités & Sorties" }, "Activités & Sorties")).toBe(true);
    expect(isChapterSection({ title: "activites & sorties" }, "Activités & Sorties")).toBe(true);
    expect(isChapterSection({ title: "Diner Croisière" }, "Activités & Sorties")).toBe(false);
  });
});

describe("travelDocuments", () => {
  const agency = { requiredDocumentsDefault: ["passport"], passportValidityMonths: 6 };
  it("reprend les pièces de l'agence par défaut, avec la validité du passeport", () => {
    expect(travelDocuments({}, agency)).toEqual({ docs: [{ kind: "passport", label: "" }], passportMonths: 6, notes: [] });
  });
  it("préfère les pièces définies sur le voyage, y compris une pièce libre", () => {
    const pkg = { requiredDocuments: ["cin", { kind: "other", label: "Autorisation parentale" }] };
    expect(travelDocuments(pkg, agency)).toEqual({ docs: [{ kind: "cin", label: "" }, { kind: "other", label: "Autorisation parentale" }], passportMonths: 0, notes: [] });
  });
  it("aucune pièce : liste vide ; validité 0 = pas de mention", () => {
    expect(travelDocuments({ requiredDocuments: [] }, agency).docs).toEqual([]);
    expect(travelDocuments({}, { requiredDocumentsDefault: ["passport_or_cin"], passportValidityMonths: 0 }).passportMonths).toBe(0);
  });
  it("informations propres au voyage : une par ligne, puces retirées", () => {
    const pkg = { documentsNotes: "- Visa électronique obtenu par l'agence\r\n\n• Carnet de vaccination à jour  \n" };
    expect(travelDocuments(pkg, agency).notes).toEqual(["Visa électronique obtenu par l'agence", "Carnet de vaccination à jour"]);
    expect(travelDocuments({ documentsNotes: "  " }, agency).notes).toEqual([]);
  });
});

describe("flightIncluded (repère « Vol inclus » des cartes)", () => {
  const sec = (title, ...texts) => ({ title, items: items(...texts) });
  it("vol cité dans « Offre comprend » (textes des voyages en ligne au 04/12/2026)", () => {
    expect(flightIncluded({ sections: [sec("Offre comprend", "Billet d'avion aller-retour avec Royal Air Maroc")] })).toBe(true);
    expect(flightIncluded({ sections: [sec("NOTRE OFFRE COMPREND", "Vol A/R Avec la RAM")] })).toBe(true);
    expect(flightIncluded({ sections: [sec("LE PACKAGE COMPREND", "Vols aller-retour Casablanca – Le Caire avec EgyptAir.")] })).toBe(true);
    expect(flightIncluded({ sections: [sec("What's included", "Return flights from Casablanca")] })).toBe(true);
  });
  it("pas de vol compris : formule en option, « ne comprend pas », plan de vol seul", () => {
    // Grand Tour du Sud : l'avion n'est que dans l'offre 2 (option).
    expect(flightIncluded({ sections: [sec("OFFRE 1 - FORMULE AUTOCAR", "Transport en autocar"), sec("OFFRE 2 - FORMULE AVION + AUTOCAR", "Aller en avion avec la Ram")] })).toBe(false);
    expect(flightIncluded({ sections: [sec("Offre comprend", "Hôtel 4*"), sec("LE PRIX NE COMPREND PAS", "Les vols intérieurs")] })).toBe(false);
    expect(flightIncluded({ sections: [sec("Plan de vol Royal Air Maroc", "Vol : AT 988")] })).toBe(false);
    expect(flightIncluded({ sections: [sec("Offre comprend", "Survol en montgolfière en option")] })).toBe(false);
    expect(flightIncluded({})).toBe(false);
  });
});

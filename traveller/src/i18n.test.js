import { describe, expect, it } from "vitest";
import { DICT, LANGS, format, pick } from "./i18n.jsx";

describe("traductions", () => {
  it("fr, en et ar ont exactement les mêmes clés", () => {
    const keys = (l) => Object.keys(DICT[l]).sort();
    for (const l of LANGS) expect(keys(l), l).toEqual(keys("fr"));
  });

  it("aucun texte vide, et les mêmes variables dans chaque langue", () => {
    const vars = (s) => (String(s).match(/\{\w+\}/g) || []).sort();
    for (const [key, fr] of Object.entries(DICT.fr)) {
      for (const l of LANGS) {
        expect(String(DICT[l][key]).trim(), `${l}.${key}`).not.toBe("");
        expect(vars(DICT[l][key]), `${l}.${key}`).toEqual(vars(fr));
      }
    }
  });

  it("l'arabe s'affiche de droite à gauche", () => {
    expect(DICT.ar._dir).toBe("rtl");
    expect(DICT.fr._dir).toBe("ltr");
  });

  it("variables et repli de langue", () => {
    expect(format("Jour {day} sur {total}", { day: 3, total: 7 })).toBe("Jour 3 sur 7");
    expect(format("Bonjour {x}", {})).toBe("Bonjour ");
    expect(pick({ fr: "Tunisie", ar: "تونس" }, "ar")).toBe("تونس");
    expect(pick({ fr: "Tunisie" }, "en")).toBe("Tunisie");
    expect(pick(null, "fr")).toBe("");
  });
});

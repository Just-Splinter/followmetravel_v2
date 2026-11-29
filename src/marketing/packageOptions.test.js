import { describe, expect, it } from "vitest";
import { mandatoryFees, optionalActivities, sectionFeePrice } from "./packageOptions";
import { sectionGroups } from "./packageChapters";

describe("activités en option sur la fiche voyage", () => {
  const pkg = {
    days: [{ id: "d1", title: "Casablanca → Istanbul" }, { id: "d2", title: "Bursa" }, { id: "d6", title: "Bosphore" }],
    suppliments: [
      {
        key: "pack-discover", label: "Pack Discover", pricePerPax: "800", icon: "tabler:binoculars",
        includes: ["* Îles des Princes — Büyükada avec déjeuner", "* Excursion Shila Agva ou Bursa", "", "- Tour de Bosphor & Shopping Day"],
        dayIds: ["d6", "d2", "inconnu"],
      },
      { key: "dinner", label: "Dîner Bosphore", pricePerPax: 350, description: "Croisière avec dîner", includes: "Dîner\nSpectacle", mandatory: true },
      { key: "vide", label: "  ", pricePerPax: 100 },
    ],
  };

  it("nom, prix, contenu sans puces saisies, jours dans l'ordre du programme", () => {
    const [discover, dinner, ...rest] = optionalActivities(pkg);
    expect(rest).toEqual([]);
    expect(discover).toMatchObject({
      key: "pack-discover", label: "Pack Discover", price: 800, mandatory: false, icon: "tabler:binoculars",
      includes: ["Îles des Princes — Büyükada avec déjeuner", "Excursion Shila Agva ou Bursa", "Tour de Bosphor & Shopping Day"],
      days: [{ n: 2, title: "Bursa" }, { n: 3, title: "Bosphore" }],
    });
    expect(dinner).toMatchObject({ price: 350, mandatory: true, description: "Croisière avec dîner", includes: ["Dîner", "Spectacle"], days: [] });
  });

  it("voyage sans suppléments", () => {
    expect(optionalActivities({})).toEqual([]);
  });
});

describe("frais des sections (visa…) sur la fiche et la recherche", () => {
  const pkg = {
    sections: [
      { title: "Visa", price: "600", mandatory: true, items: [] },
      { title: "Assurance", price: "200", mandatory: false, items: [] },
      { title: "Formalités", badge: "600 DH", items: [{ text: "Passeport" }] },
    ],
  };
  it("prix lu en chiffres, frais obligatoires seulement", () => {
    expect(sectionFeePrice({ price: "1 200 DH" })).toBe(1200);
    expect(sectionFeePrice({ price: "" })).toBe(0);
    expect(mandatoryFees(pkg)).toEqual([{ label: "Visa", price: 600 }]);
  });
  it("une section avec seulement un prix reste affichée", () => {
    expect(sectionGroups(pkg.sections).activities.map((x) => x.section.title)).toEqual(["Visa", "Assurance", "Formalités"]);
  });
});

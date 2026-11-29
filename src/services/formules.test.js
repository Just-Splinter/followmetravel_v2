import { describe, expect, it } from "vitest";
import { formuleMode, formuleNights, groupPrice, tripNightsOf } from "./formules";

describe("formules", () => {
  const sejour = { hotels: [{ city: "Istanbul", nights: 7 }, { city: "ISTANBUL", nights: 7 }] };
  const circuit = { hotels: [{ city: "Bangkok", nights: 4 }, { city: "Phuket", nights: 5 }] };

  it("séjour : hôtels au choix dans une ville, nuits = durée du séjour", () => {
    expect(formuleMode(sejour)).toBe("sejour");
    expect(formuleNights(sejour)).toBe(7);
  });

  it("circuit : étapes dans plusieurs villes, nuits additionnées", () => {
    expect(formuleMode(circuit)).toBe("circuit");
    expect(formuleNights(circuit)).toBe(9);
  });

  it("le type saisi dans l'éditeur l'emporte", () => {
    expect(formuleMode({ ...circuit, mode: "sejour" })).toBe("sejour");
    expect(formuleNights({ ...circuit, mode: "sejour" })).toBe(5);
  });

  it("même règle que l'API", async () => {
    const api = await import("../../api/src/reservations/formules.ts");
    for (const c of [sejour, circuit, { ...sejour, mode: "circuit" }, {}, { hotels: [{ city: "" }] }]) {
      expect(api.formuleMode(c)).toBe(formuleMode(c));
      expect(api.formuleNights(c)).toBe(formuleNights(c));
    }
  });
});

describe("groupPrice : prix d'un circuit = prix de la formule", () => {
  it("prix recopié sur chaque étape : compté une fois ; étapes différentes : le plus élevé", () => {
    const same = [{ cols: ["17900"] }, { cols: ["17 900"] }, { cols: ["17900"] }];
    expect(groupPrice(same, 0)).toBe(17900);
    expect(groupPrice([{ cols: ["1500"] }, { cols: ["1800"] }], 0)).toBe(1800);
    expect(groupPrice([{ cols: ["0"] }, { cols: [""] }], 0)).toBe(0);
  });
});

describe("détection automatique : hôtels au choix dans des quartiers différents", () => {
  const dubai = { hotels: [{ city: "Bur Dubaï", nights: 7 }, { city: "Al Barsha", nights: 7 }] };
  const merzouga = { hotels: [{ city: "Arfoud", nights: 1 }, { city: "Ouarzazate", nights: 1 }] };
  const egypte = { hotels: [{ city: "Le Caire", nights: 3 }, { city: "Assouan", nights: 3 }, { city: "Hurghada", nights: 2 }] };
  const turquie = { hotels: [{ city: "Istanbul", nights: 3 }, { city: "Cappadoce", nights: 3 }] };

  it("nuits du voyage lues dans la durée", () => {
    expect(tripNightsOf({ durationLabel: "08 Jours / 07 Nuits" })).toBe(7);
    expect(tripNightsOf({ durationLabel: "04 JOURS / 03 NUITÉES" })).toBe(3);
    expect(tripNightsOf({ durationLabel: "8J/7N" })).toBe(7);
    expect(tripNightsOf({ durationLabel: "", duration: 9 })).toBe(8);
    expect(tripNightsOf({})).toBe(0);
  });

  it("chaque hôtel couvre tout le voyage → séjour ; étapes qui se suivent → circuit", () => {
    expect(formuleMode(dubai, 7)).toBe("sejour");
    expect(formuleNights(dubai, 7)).toBe(7);
    expect(formuleMode(merzouga, 3)).toBe("circuit");
    expect(formuleMode(egypte, 8)).toBe("circuit");
    expect(formuleMode(turquie, 6)).toBe("circuit");
    // Durée inconnue : règle d'avant (plusieurs villes = circuit) ; le choix saisi l'emporte toujours.
    expect(formuleMode(dubai)).toBe("circuit");
    expect(formuleMode({ ...dubai, mode: "circuit" }, 7)).toBe("circuit");
  });
});

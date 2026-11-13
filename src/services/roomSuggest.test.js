import { describe, expect, it } from "vitest";
import { suggestRooms } from "./roomSuggest";

// Colonnes classiques sans en-têtes : Triple (c0), Double (c1), Single (c2), 2–5 ans (c3).
const stay = (cols) => ({ hotels: [{ name: "H", cols }] });

describe("suggestRooms", () => {
  it("une chambre à la taille du groupe", () => {
    expect(suggestRooms(stay(["3000", "3500", "4500", "1500"]), 2)).toEqual({ c1: 1 });
    expect(suggestRooms(stay(["3000", "3500", "4500", "1500"]), 3)).toEqual({ c0: 1 });
    expect(suggestRooms(stay(["3000", "3500", "4500", "1500"]), 1)).toEqual({ c2: 1 });
  });

  it("sinon des Doubles, plus une Single si impair", () => {
    expect(suggestRooms(stay(["3000", "3500", "4500"]), 4)).toEqual({ c1: 2 });
    expect(suggestRooms(stay(["3000", "3500", "4500"]), 5)).toEqual({ c1: 2, c2: 1 });
  });

  it("jamais de chambre enfant pour un adulte, rien si aucune combinaison simple", () => {
    // Pas de Single tarifée : 1 adulte ne va pas en « 2–5 ans ».
    expect(suggestRooms(stay(["3000", "3500", "", "1500"]), 1)).toEqual({});
    expect(suggestRooms(stay(["3000", "", "", ""]), 4)).toEqual({});
  });

  it("circuit : un type tarifé sur le total des étapes ; chambre complète écartée", () => {
    const circuit = { mode: "circuit", hotels: [{ cols: ["3000", "3500"] }, { cols: ["0", "0"] }] };
    expect(suggestRooms(circuit, 2)).toEqual({ c1: 1 });
    const unpriced = { mode: "circuit", hotels: [{ cols: ["3000", ""] }, { cols: ["0", "0"] }] };
    expect(suggestRooms(unpriced, 2)).toEqual({});
    const doubleFull = (h, rt) => rt.label === "Double";
    expect(suggestRooms(stay(["3000", "3500", "4500"]), 2, doubleFull)).toEqual({});
  });

  it("entrées invalides", () => {
    expect(suggestRooms(null, 2)).toEqual({});
    expect(suggestRooms(stay(["3000", "3500"]), 0)).toEqual({});
  });
});

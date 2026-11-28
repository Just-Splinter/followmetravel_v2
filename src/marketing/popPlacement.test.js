import { describe, expect, it } from "vitest";
import { popPlacement, scrollToFit } from "./popPlacement";

const rect = (top, left, h = 50, w = 200) => ({ top, bottom: top + h, left, right: left + w });
const POP = { width: 328, height: 472 };

describe("« Vérifier le prix » : fenêtre toujours dans l'écran", () => {
  it("place en dessous si elle tient", () => {
    const p = popPlacement(rect(100, 500), POP, 1500, 820);
    expect(p).toMatchObject({ up: false, top: 158, left: 500, maxHeight: null });
  });

  it("au-dessus quand le bouton est en bas de l'écran", () => {
    const p = popPlacement(rect(700, 500), POP, 1500, 820);
    expect(p.up).toBe(true);
    expect(p.top).toBe(700 - 8 - 472);
  });

  it("ne sort pas sur les côtés (mobile) ; en arabe, alignée à droite du bouton", () => {
    expect(popPlacement(rect(100, 300, 50, 160), POP, 390, 844).left).toBe(390 - 12 - 328);
    expect(popPlacement(rect(100, 10, 50, 160), POP, 390, 844, true).left).toBe(12);
  });

  it("barres fixes du site : sous l'en-tête, au-dessus des onglets mobile", () => {
    const safe = { top: 60, bottom: 60 };
    const p = popPlacement(rect(300, 31, 50, 160), POP, 390, 844, false, safe);
    // 844 - 68 - 350 - 8 = 418 en dessous, 300 - 8 - 68 = 224 au-dessus : en dessous, défilement interne.
    expect(p).toMatchObject({ up: false, top: 358, maxHeight: 418 });
  });

  it("ne tient d'aucun côté : la page défile juste assez, le bouton reste sous l'en-tête", () => {
    const safe = { top: 60, bottom: 60 };
    expect(scrollToFit(rect(300, 31), 472, 844, safe)).toBe(472 - (844 - 68 - 350 - 8));
    expect(scrollToFit(rect(100, 31), 472, 844, safe)).toBe(0); // tient en dessous
    expect(scrollToFit(rect(90, 31), 700, 844, safe)).toBe(90 - 68); // plafonné : bouton sous l'en-tête
  });
});

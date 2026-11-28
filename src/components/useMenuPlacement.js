// Menu déroulant (« ⋯ » des cartes) positionné en absolu sous son bouton : s'il dépasse le
// bas de l'écran et qu'il y a plus de place au-dessus, il s'ouvre vers le haut ; s'il dépasse
// à gauche, il s'aligne sur le bord gauche du bouton. Réglé avant l'affichage (pas de saut).
import { useLayoutEffect } from "react";

const GAP = 4;
const MARGIN = 8;

/** Placement pour `menuRef` (élément du menu, parent positionné = le bouton et son conteneur). */
export function placeMenu(menu, viewport = { width: window.innerWidth, height: window.innerHeight }) {
  const anchor = menu?.offsetParent;
  if (!menu || !anchor) return null;
  // Repart du placement de la feuille de style (vers le bas, aligné à droite).
  Object.assign(menu.style, { top: "", bottom: "", left: "", right: "" });
  const a = anchor.getBoundingClientRect();
  const m = menu.getBoundingClientRect();
  const below = viewport.height - a.bottom - GAP - MARGIN;
  const above = a.top - GAP - MARGIN;
  const up = m.height > below && above > below;
  if (up) Object.assign(menu.style, { top: "auto", bottom: `calc(100% + ${GAP}px)` });
  const left = m.left < MARGIN && a.left + m.width <= viewport.width - MARGIN;
  if (left) Object.assign(menu.style, { right: "auto", left: "0" });
  return { up, left };
}

export default function useMenuPlacement(menuRef, open) {
  useLayoutEffect(() => {
    if (!open) return undefined;
    const run = () => placeMenu(menuRef.current);
    run();
    window.addEventListener("resize", run);
    window.addEventListener("scroll", run, true);
    return () => {
      window.removeEventListener("resize", run);
      window.removeEventListener("scroll", run, true);
    };
  }, [menuRef, open]);
}

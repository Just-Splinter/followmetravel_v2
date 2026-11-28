// Fenêtre flottante du site (« Vérifier le prix ») placée en position fixe près de son bouton,
// dans la partie visible de l'écran (sous la barre du site, au-dessus de la barre d'onglets mobile).
const GAP = 8;
const EDGE = 12;

/**
 * Place la fenêtre près du bouton : en dessous s'il y a la place, sinon au-dessus ; sinon du
 * côté le plus grand, avec défilement interne. Alignée sur le début du bouton (droite en arabe),
 * décalée pour ne pas sortir sur les côtés. `safe` : { top, bottom } occupés par des barres fixes.
 */
export function popPlacement(btn, pop, vw, vh, rtl = false, safe = { top: 0, bottom: 0 }) {
  const minTop = Math.max(EDGE, safe.top + GAP);
  const maxBottom = vh - Math.max(EDGE, safe.bottom + GAP);
  const width = Math.min(pop.width, vw - 2 * EDGE);
  const below = maxBottom - btn.bottom - GAP;
  const above = btn.top - GAP - minTop;
  const down = pop.height <= below || (pop.height > above && below >= above);
  const room = down ? below : above;
  const height = Math.min(pop.height, Math.max(room, 160));
  const top = down ? btn.bottom + GAP : Math.max(minTop, btn.top - GAP - height);
  const start = rtl ? btn.right - width : btn.left;
  const left = Math.min(Math.max(EDGE, start), vw - EDGE - width);
  return { top: Math.round(top), left: Math.round(left), width: Math.round(width), maxHeight: height < pop.height ? Math.round(height) : null, up: !down };
}

/**
 * Défilement de la page qui permet d'afficher la fenêtre entière sous le bouton quand elle ne
 * tient d'aucun côté (mobile) ; 0 sinon. Le bouton reste visible sous la barre du haut.
 */
export function scrollToFit(btn, popHeight, vh, safe = { top: 0, bottom: 0 }) {
  const minTop = Math.max(EDGE, safe.top + GAP);
  const maxBottom = vh - Math.max(EDGE, safe.bottom + GAP);
  const below = maxBottom - btn.bottom - GAP;
  const above = btn.top - GAP - minTop;
  if (popHeight <= below || popHeight <= above) return 0;
  return Math.max(0, Math.min(popHeight - below, btn.top - minTop));
}

/** Hauteur des barres fixes ou collantes en haut et en bas de l'écran (en-tête, onglets mobile). */
export function fixedBars(doc = document, skip = null) {
  const vw = doc.documentElement.clientWidth;
  const vh = doc.documentElement.clientHeight;
  const bar = (y) => {
    for (const el of doc.elementsFromPoint(vw / 2, y)) {
      if (skip && skip.contains(el)) continue;
      for (let e = el; e && e !== doc.body; e = e.parentElement) {
        const pos = getComputedStyle(e).position;
        if (pos === "fixed" || pos === "sticky") return e.getBoundingClientRect();
      }
    }
    return null;
  };
  const top = bar(2);
  const bottom = bar(vh - 2);
  return { top: top && top.top <= 2 ? top.bottom : 0, bottom: bottom && bottom.bottom >= vh - 2 ? vh - bottom.top : 0 };
}

import { formuleMode } from "./formules";
import { roomTypesFor } from "./roomTypes";

const parsePrice = (str) => parseFloat(String(str ?? "0").replace(/\s/g, "").replace(",", ".")) || 0;

// Colonnes « enfant » (2–5 ans, Baby 1-2, Enfant…) : jamais proposées pour des adultes.
const CHILD = /enfant|child|kid|b[ée]b[ée]|baby|\d\s*[-–]\s*\d+\s*ans/i;
const isChildType = (rt) => rt.key === "child" || CHILD.test(rt.label || "");

/**
 * Chambres proposées pour les voyageurs choisis sur la fiche du voyage :
 * un type de chambre à leur taille (2 → une Double), sinon des Doubles plus
 * une Single si le nombre est impair. Rien si aucune combinaison simple ne
 * convient : le client choisit lui-même.
 */
export function suggestRooms(category, adults, isBlocked = () => false) {
  const n = Math.floor(Number(adults) || 0);
  if (!category || n <= 0) return {};
  const hotels = category.hotels || [];
  const stay = formuleMode(category) === "circuit" ? hotels : hotels.slice(0, 1);
  if (!stay.length) return {};
  const usable = roomTypesFor(category).filter(
    // Même règle que l'écran de réservation : un type est proposé si le total
    // des étapes est tarifé (une étape à 0 = incluse).
    (rt) => rt.paxPerRoom > 0 && !isChildType(rt) && stay.reduce((a, h) => a + parsePrice(h.cols?.[rt.colIdx]), 0) > 0
  );
  const fits = (pax, qty) => usable.find((rt) => rt.paxPerRoom === pax && !stay.some((h) => isBlocked(h, rt, qty)));
  const exact = fits(n, 1);
  if (exact) return { [exact.key]: 1 };
  const double = fits(2, Math.floor(n / 2));
  const single = n % 2 ? fits(1, 1) : null;
  if (double && (n % 2 === 0 || single)) return { [double.key]: Math.floor(n / 2), ...(single ? { [single.key]: 1 } : {}) };
  return {};
}

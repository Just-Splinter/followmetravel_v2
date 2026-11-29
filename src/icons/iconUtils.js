import { TRAVEL_ICON_NODES } from "./travelIcons.gen";
import { EMOJI_TO_ICON } from "./travelCatalog";
import { cleanNodes } from "./svgNodes";

/** Couleurs proposées (nom affiché, valeur). « Par défaut » : la couleur du texte autour. */
export const ICON_COLORS = [
  ["Par défaut", ""],
  ["Encre", "#1b1713"],
  ["Or", "#c9a227"],
  ["Or foncé", "#8a6326"],
  ["Orange", "#f9871d"],
  ["Orange foncé", "#b85b05"],
  ["Vert", "#17803d"],
  ["Bleu", "#1d4ed8"],
  ["Rouge", "#b42318"],
  ["Violet", "#6d28d9"],
  ["Gris", "#71717a"],
];

const HEX = /^#[0-9a-f]{6}$/i;
/** Couleur sûre (#rrggbb) ou "" : la donnée vient de la base. */
export const safeColor = (c) => (HEX.test(String(c || "").trim()) ? String(c).trim() : "");

/** Nom Tabler d'une valeur (« tabler:plane » ou emoji connu), sinon "". */
export function iconName(value) {
  const v = String(value || "").trim();
  if (v.startsWith("tabler:")) return v.slice(7);
  return EMOJI_TO_ICON[v] || "";
}

/** Dessin à afficher : celui enregistré avec la donnée, sinon celui du jeu Voyage. */
export function iconNodes(value, data) {
  const stored = cleanNodes(data);
  if (stored.length) return stored;
  const name = iconName(value);
  return (name && TRAVEL_ICON_NODES[name]) || null;
}

/** true si la valeur est une icône affichable (Tabler ou emoji reconnu). */
export const hasIcon = (value, data) => !!iconNodes(value, data);

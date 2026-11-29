// Tokens du design system admin, côté JavaScript — pour les graphiques
// (recharts n'accepte pas var(--…) dans ses attributs SVG) et les couleurs
// calculées (transparence ajoutée à un hex). Miroir de admin-theme.css :
// toute modification se fait dans les deux fichiers.

export const ADM = {
  brand: "#c9a227",
  brandHover: "#b8921f",
  brandSoft: "#f7f0e1",
  brandFg: "#5e4416",
  brandText: "#8a6326",
  primary: "#18181b",
  ink: "#18181b",
  text: "#18181b",
  text2: "#3f3f46",
  muted: "#52525b",
  subtle: "#71717a",
  line: "#e4e4e7",
  lineStrong: "#d4d4d8",
  bg: "#f7f7f8",
  surface: "#ffffff",
  surface2: "#fafafa",
  success: "#16a34a",
  successBg: "#f0fdf4",
  warning: "#d97706",
  warningBg: "#fffbeb",
  danger: "#dc2626",
  dangerBg: "#fef2f2",
  info: "#2563eb",
  infoBg: "#eff6ff",
  violet: "#7c3aed",
  violetBg: "#f5f3ff",
  cyan: "#0891b2",
  cyanBg: "#ecfeff",
};

/** Palette des graphiques, dans l'ordre d'usage. */
export const CHART = [ADM.brand, ADM.info, ADM.success, ADM.violet, ADM.cyan, ADM.warning];

export const GRID = "#f4f4f5";

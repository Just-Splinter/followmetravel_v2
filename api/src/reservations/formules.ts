// Type d'une formule — miroir de src/services/formules.js (garder aligné).
//
//   séjour  — une seule ville : les hôtels sont des alternatives, le client en choisit UN.
//   circuit — plusieurs villes : hôtels successifs, le même groupe passe par chacun.

export type FormuleMode = "sejour" | "circuit";

interface FormuleLike {
  mode?: unknown;
  hotels?: { city?: unknown; nights?: unknown }[];
}

const cityKey = (city: unknown) =>
  String(city ?? "")
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .trim()
    .toLowerCase();

/**
 * Nuits du voyage d'après sa durée : « 08 Jours / 07 Nuits », « 8J/7N », sinon `duration`
 * (jours) − 1 ; 0 si inconnue. Sert à reconnaître les hôtels « au choix » (formuleMode).
 */
export function tripNightsOf(pkg: { durationLabel?: unknown; duration?: unknown } | null | undefined): number {
  const label = String(pkg?.durationLabel ?? "");
  const m = label.match(/(\d+)\s*(?:nuit|night|n(?![a-z]))/i);
  if (m) return Number(m[1]) || 0;
  const days = Number(pkg?.duration) || 0;
  return days > 1 ? days - 1 : 0;
}

/**
 * Type de la formule : `mode` saisi, sinon déduit. Plusieurs villes = circuit, SAUF si chaque
 * hôtel couvre à lui seul toute la durée du voyage (`tripNights`) : ce sont alors des hôtels au
 * choix dans des quartiers différents (Dubaï : Bur Dubaï 7 n ou Al Barsha 7 n pour 7 nuits).
 */
export function formuleMode(category: FormuleLike | null | undefined, tripNights = 0): FormuleMode {
  if (category?.mode === "sejour" || category?.mode === "circuit") return category.mode;
  const hotels = category?.hotels || [];
  const cities = new Set(hotels.map((h) => cityKey(h.city)).filter(Boolean));
  if (cities.size <= 1) return "sejour";
  if (tripNights > 0 && hotels.every((h) => (Number(h.nights) || 0) >= tripNights)) return "sejour";
  return "circuit";
}

export function formuleNights(category: FormuleLike | null | undefined, tripNights = 0): number {
  const nights = (category?.hotels || []).map((h) => Number(h.nights) || 0);
  if (!nights.length) return 0;
  return formuleMode(category, tripNights) === "circuit" ? nights.reduce((a, b) => a + b, 0) : Math.max(...nights);
}

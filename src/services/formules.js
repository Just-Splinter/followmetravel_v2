// Type d'une formule (`hotelCategories[i]` d'un package) :
//
//   séjour  — une seule ville : les hôtels de la formule sont des ALTERNATIVES
//             (Istanbul : Grand Ant ou Grand Ons…). Le client en choisit un.
//   circuit — plusieurs villes : les hôtels sont des ÉTAPES successives
//             (Bangkok puis Phuket). Le même groupe passe par chacun.
//
// `category.mode` force le type ; sinon il est déduit des villes saisies.
// Miroir côté API : api/src/reservations/formules.ts (garder aligné).

import { parsePriceCell } from "./roomTypes";

export const FORMULE_MODES = [
  { value: "", label: "Automatique (selon les villes)" },
  { value: "sejour", label: "Séjour — une ville, le client choisit un hôtel" },
  { value: "circuit", label: "Circuit — plusieurs villes, hôtels successifs" },
];

const cityKey = (city) =>
  String(city || "")
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .trim()
    .toLowerCase();

/**
 * Nuits du voyage d'après sa durée : « 08 Jours / 07 Nuits », « 8J/7N », sinon `duration`
 * (jours) − 1 ; 0 si inconnue. Sert à reconnaître les hôtels « au choix » (formuleMode).
 */
export function tripNightsOf(pkg) {
  const label = String(pkg?.durationLabel ?? "");
  const m = label.match(/(\d+)\s*(?:nuit|night|n(?![a-z]))/i);
  if (m) return Number(m[1]) || 0;
  const days = Number(pkg?.duration) || 0;
  return days > 1 ? days - 1 : 0;
}

/**
 * "sejour" | "circuit" : `mode` saisi, sinon déduit. Plusieurs villes = circuit, SAUF si chaque
 * hôtel couvre à lui seul toute la durée du voyage (`tripNights`) : ce sont alors des hôtels au
 * choix dans des quartiers différents (Dubaï : Bur Dubaï 7 n ou Al Barsha 7 n pour 7 nuits).
 */
export function formuleMode(category, tripNights = 0) {
  if (category?.mode === "sejour" || category?.mode === "circuit") return category.mode;
  const hotels = category?.hotels || [];
  const cities = new Set(hotels.map((h) => cityKey(h.city)).filter(Boolean));
  if (cities.size <= 1) return "sejour";
  if (tripNights > 0 && hotels.every((h) => (Number(h.nights) || 0) >= tripNights)) return "sejour";
  return "circuit";
}

/** Nuits de la formule : somme des étapes d'un circuit, durée du séjour sinon. */
export function formuleNights(category, tripNights = 0) {
  const nights = (category?.hotels || []).map((h) => Number(h.nights) || 0);
  if (!nights.length) return 0;
  return formuleMode(category, tripNights) === "circuit" ? nights.reduce((a, b) => a + b, 0) : Math.max(...nights);
}

/**
 * Prix par personne d'une colonne pour des hôtels réservés ensemble (miroir de groupPrice,
 * api/src/reservations/pricing.ts). Séjour : l'hôtel choisi. Circuit : le prix de la formule,
 * payé une fois — jamais la somme des étapes. L'éditeur recopie ce prix sur chaque étape ; si
 * des étapes diffèrent (anciennes saisies), le plus élevé.
 */
export function groupPrice(stages, colIdx) {
  return (stages || []).reduce((best, h) => Math.max(best, parsePriceCell(h?.cols?.[colIdx])), 0);
}

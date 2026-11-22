// Tarifs des hôtels par départ (docs/tarifs-par-depart.md) — saisie dans
// l'éditeur de package. Un départ porte `hotelSupplements` : pour chaque
// hôtel d'une formule, un supplément (ou une réduction) en DH par personne
// et par type de chambre (libellé de la colonne). Même reconnaissance de
// l'hôtel que l'API (api/src/reservations/pricing.ts : hotelRoomSupplement).
import { normLabel } from "./roomTypes";

const list = (d) => (Array.isArray(d?.hotelSupplements) ? d.hotelSupplements : []);

/** L'entrée de cet hôtel : même formule, puis id du catalogue, sinon même nom. */
function sameHotel(s, category, hotel) {
  if (normLabel(s?.category) !== normLabel(category)) return false;
  if (s.hotelId && hotel?.hotelId) return String(s.hotelId) === String(hotel.hotelId);
  return !!s.name && normLabel(s.name) === normLabel(hotel?.name);
}

/** Supplément saisi pour cet hôtel et ce type de chambre : nombre, ou "" si rien. */
export function getHotelRate(d, category, hotel, roomLabel) {
  const entry = list(d).find((s) => sameHotel(s, category, hotel));
  const hit = Object.entries(entry?.rooms || {}).find(([k]) => normLabel(k) === normLabel(roomLabel));
  const n = hit ? Number(hit[1]) : NaN;
  return Number.isFinite(n) && n !== 0 ? n : "";
}

/**
 * Nouvelle liste `hotelSupplements` après saisie d'une case. Valeur vide ou 0 :
 * la case est retirée ; un hôtel sans case est retiré de la liste.
 */
export function setHotelRate(d, category, hotel, roomLabel, value) {
  const n = value === "" || value === null || value === undefined ? 0 : Math.round(Number(value));
  const amount = Number.isFinite(n) ? n : 0;
  const others = list(d).filter((s) => !sameHotel(s, category, hotel));
  const current = list(d).find((s) => sameHotel(s, category, hotel));
  const rooms = Object.fromEntries(Object.entries(current?.rooms || {}).filter(([k]) => normLabel(k) !== normLabel(roomLabel)));
  if (amount) rooms[roomLabel] = amount;
  if (!Object.keys(rooms).length) return others;
  const entry = { category: String(category ?? ""), ...(hotel?.hotelId ? { hotelId: String(hotel.hotelId) } : {}), name: String(hotel?.name ?? ""), rooms };
  return [...others, entry];
}

/** Nombre d'hôtels avec au moins un supplément non nul (indicateur de la ligne du départ). */
export const hotelRatesCount = (d) => list(d).filter((s) => Object.values(s?.rooms || {}).some((v) => Number(v))).length;

/** Libellé et suppléments d'un départ, copiés (pour « Copier depuis » / « Appliquer aussi à »). */
export function copyRates(src) {
  return {
    label: String(src?.label ?? ""),
    hotelSupplements: list(src).map((s) => ({ ...s, rooms: { ...(s.rooms || {}) } })),
  };
}

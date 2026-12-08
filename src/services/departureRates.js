// Tarifs des hôtels par départ (docs/tarifs-par-depart.md) — saisie dans
// l'éditeur de package. Un départ porte `hotelSupplements` : pour chaque
// hôtel d'une formule, un supplément (ou une réduction) en DH par personne
// et par type de chambre (libellé de la colonne). Même reconnaissance de
// l'hôtel que l'API (api/src/reservations/pricing.ts : hotelRoomSupplement).
import { parseDDMM } from "../marketing/dates";
import { formuleMode, groupPrice, tripNightsOf } from "./formules";
import { childBand, normLabel, parsePriceCell, roomCapacity, roomTypesFor } from "./roomTypes";
import { closedFormulesOf, isFormuleClosed } from "./pricePeriods";
import { hasTariffs, tariffFromPrice } from "./tariffPeriods";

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

/* ── Saisie en prix réels (« cloner les prix par défaut puis modifier ») ───────
 * Le dashboard montre le prix par personne de chaque hôtel pour un départ, pré-rempli avec le
 * prix par défaut de la grille ; on enregistre toujours l'écart (hotelSupplements), que l'API,
 * le site et l'assistant savent déjà calculer. */

/**
 * Lignes de prix d'une formule : un hôtel par ligne (séjour), ou UNE ligne pour tout le circuit
 * (vendu au prix de la formule, les étapes ne s'additionnent pas). `stages[0]` porte l'écart.
 */
export function priceGroups(cat, tripNights = 0) {
  const hotels = cat?.hotels || [];
  if (formuleMode(cat, tripNights) === "circuit" && hotels.length > 1) {
    const route = hotels.map((h) => h.city || h.name).filter(Boolean).join(" → ");
    return [{ key: "circuit", name: `Circuit${route ? ` · ${route}` : ""}`, stages: hotels }];
  }
  return hotels.map((h, i) => ({ key: h.id || h.hotelId || i, name: h.name || `Hôtel ${i + 1}`, stages: [h] }));
}

/** Prix d'une ligne pour ce départ : prix par défaut, écart (somme des étapes) et prix réel. */
export function groupDeparturePrice(d, category, stages, roomLabel, colIdx) {
  const base = groupPrice(stages, colIdx);
  const delta = (stages || []).reduce((s, h) => s + (Number(getHotelRate(d, category, h, roomLabel)) || 0), 0);
  return { base, delta, price: Math.max(0, base + delta) };
}

/** Saisie du prix réel d'une ligne : l'écart est enregistré sur la première étape. */
export function setGroupDeparturePrice(d, category, stages, roomLabel, colIdx, value) {
  const [first, ...rest] = stages || [];
  const others = rest.reduce((s, h) => s + (Number(getHotelRate(d, category, h, roomLabel)) || 0), 0);
  return setDeparturePrice(d, category, first, roomLabel, groupPrice(stages, colIdx) + others, value);
}

/** Prix par personne de cet hôtel / type de chambre pour ce départ (défaut de la grille + écart). */
export function departurePrice(d, category, hotel, roomLabel, base) {
  return Math.max(0, Number(base || 0) + (Number(getHotelRate(d, category, hotel, roomLabel)) || 0));
}

/** Nouvelle liste `hotelSupplements` après saisie d'un prix réel ; vide ou égal au défaut = prix par défaut. */
export function setDeparturePrice(d, category, hotel, roomLabel, base, value) {
  if (value === "" || value === null || value === undefined) return setHotelRate(d, category, hotel, roomLabel, "");
  const n = Math.round(Number(value));
  if (!Number.isFinite(n)) return list(d);
  return setHotelRate(d, category, hotel, roomLabel, n - Math.round(Number(base || 0)));
}

/** Prix personnalisés de cette formule pour ce départ (nombre de cases ≠ défaut). */
export const customPricesCount = (d, category) =>
  list(d)
    .filter((s) => normLabel(s?.category) === normLabel(category))
    .reduce((n, s) => n + Object.values(s.rooms || {}).filter((v) => Number(v)).length, 0);

/** `hotelSupplements` sans les prix de cette formule : le départ revient aux prix par défaut. */
export const resetCategoryPrices = (d, category) => list(d).filter((s) => normLabel(s?.category) !== normLabel(category));

/** `hotelSupplements` de `dst` avec les prix de cette formule repris de `src` (les autres formules gardées). */
export const copyCategoryPrices = (src, dst, category) => [
  ...resetCategoryPrices(dst, category),
  ...list(src).filter((s) => normLabel(s?.category) === normLabel(category)).map((s) => ({ ...s, rooms: { ...(s.rooms || {}) } })),
];

/**
 * Prix par défaut modifié dans la grille : les départs qui ont un prix personnalisé pour cette
 * case le gardent (l'écart est recalculé) ; les autres suivent le nouveau prix par défaut.
 * Renvoie la nouvelle liste des départs, ou la même si rien ne change.
 */
export function keepCustomPrices(departures, category, hotel, roomLabel, oldBase, newBase) {
  const from = Number(oldBase) || 0;
  const to = Number(newBase) || 0;
  if (from === to || !Array.isArray(departures)) return departures;
  let changed = false;
  const next = departures.map((d) => {
    const delta = Number(getHotelRate(d, category, hotel, roomLabel)) || 0;
    if (!delta) return d;
    changed = true;
    return { ...d, hotelSupplements: setHotelRate(d, category, hotel, roomLabel, delta + from - to) };
  });
  return changed ? next : departures;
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

/* ── Écran « Dates de départ » (tableau + panneau) ─────────────────────── */

/** Supplément de cet hôtel pour ce type de chambre, en nombre (0 si rien). */
const rateOf = (d, category, hotel, label) => Number(getHotelRate(d, category, hotel, label)) || 0;

/**
 * Prix « dès » par personne d'un départ, comme l'API (pricing.ts :
 * departureFromPrice) : sans supplément par hôtel, prix « à partir de » +
 * supplément du départ ; sinon la chambre (lits, hors enfant) la moins chère,
 * suppléments compris. Les formules fermées sur ce départ (période tarifaire)
 * ne comptent pas. Calculé ici pour refléter la saisie avant l'enregistrement.
 */
export function departureFromPrice(pkg, d) {
  // Voyage à périodes : prix de la période du départ (services/tariffPeriods.js) ; sans tarif, null.
  if (hasTariffs(pkg)) return tariffFromPrice(pkg, d, tripNightsOf(pkg));
  const depSupp = Number(d?.supplement) || 0;
  const base = parsePriceCell(pkg?.basePrice);
  if (!hotelRatesCount(d) && !closedFormulesOf(d).length) return base > 0 ? base + depSupp : null;
  let best = null;
  for (const cat of pkg?.hotelCategories || []) {
    if (isFormuleClosed(d, cat.label)) continue;
    const types = roomTypesFor(cat).filter((t) => !childBand(t.label) && roomCapacity(t.label));
    const hotels = cat.hotels || [];
    const groups = formuleMode(cat, tripNightsOf(pkg)) === "circuit" ? [hotels] : hotels.map((h) => [h]);
    for (const g of groups) {
      for (const t of types) {
        // Circuit : prix de la formule (une fois), plus le supplément de chaque étape pour ce départ.
        const unit = groupPrice(g, t.colIdx);
        if (!g.length || !(unit > 0)) continue;
        const per = Math.max(0, g.reduce((s, h) => s + rateOf(d, cat.label, h, t.label), unit));
        if (best === null || per < best) best = per;
      }
    }
  }
  if (best === null) return base > 0 ? base + depSupp : null;
  return Math.max(0, best + depSupp);
}

/** Statut affiché d'un départ : date incomplète, fermé, complet, garanti, ouvert. */
export function departureStatus(d, sold = 0) {
  if (!parseDDMM(d?.from) || !parseDDMM(d?.to)) return { key: "incomplete", label: "Date incomplète" };
  if (d.closed) return { key: "closed", label: "Ventes fermées" };
  const cap = Number(d.capacity);
  if (d.capacity !== undefined && d.capacity !== null && d.capacity !== "" && cap > 0 && sold >= cap) return { key: "full", label: "Complet" };
  if (d.guaranteed) return { key: "guaranteed", label: "Garanti" };
  return { key: "open", label: "Ouvert" };
}

/** Prochaine occurrence (Date) d'un « JJ/MM » à partir de `today` ; null si la date est incomplète. */
export function nextOccurrence(ddmm, today = new Date()) {
  const p = parseDDMM(ddmm);
  if (!p) return null;
  const floor = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  const d = new Date(today.getFullYear(), p.month - 1, p.day);
  return d < floor ? new Date(today.getFullYear() + 1, p.month - 1, p.day) : d;
}

const ddmm = (date) => `${String(date.getDate()).padStart(2, "0")}/${String(date.getMonth() + 1).padStart(2, "0")}`;

/**
 * « Ajouter une série » : départs du `first` au `last` (JJ/MM, à cheval sur
 * l'année possible), tous les `everyDays` jours, chacun de `nights` nuits.
 * Les débuts déjà présents (`existing`) sont ignorés. 60 départs au plus.
 */
export function seriesDates({ first, last, everyDays = 7, nights = 7 }, existing = [], today = new Date()) {
  const start = nextOccurrence(first, today);
  const endRef = parseDDMM(last);
  if (!start || !endRef || !(everyDays >= 1) || !(nights >= 1)) return [];
  let end = new Date(start.getFullYear(), endRef.month - 1, endRef.day);
  if (end < start) end = new Date(start.getFullYear() + 1, endRef.month - 1, endRef.day);
  const taken = new Set(existing.map((x) => String(x || "").trim()));
  const out = [];
  for (let d = new Date(start); d <= end && out.length < 60; d.setDate(d.getDate() + everyDays)) {
    const from = ddmm(d);
    if (taken.has(from)) continue;
    const back = new Date(d);
    back.setDate(back.getDate() + nights);
    out.push({ from, to: ddmm(back) });
  }
  return out;
}

/** Colonne montrée dans la vue « Tarifs » : la double si elle existe, sinon la première chambre à lits. */
export function primaryRoomType(category) {
  const types = roomTypesFor(category).filter((t) => !childBand(t.label));
  return types.find((t) => roomCapacity(t.label) === 2) || types[0] || null;
}

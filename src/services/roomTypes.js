// Canonical room-type vocabulary. `label` is what actually ends up on a
// reservation's `rooms[].type` (see BookingFlow.jsx submit()) — the hotel
// catalog's room inventory must use the exact same labels, otherwise
// availability can never be matched against real bookings.
export const ROOM_TYPES = [
  { key: "triple", label: "Triple", colIdx: 0, paxPerRoom: 3 },
  { key: "double", label: "Double", colIdx: 1, paxPerRoom: 2 },
  { key: "single", label: "Single", colIdx: 2, paxPerRoom: 1 },
  { key: "child", label: "2–5 ans", colIdx: 3, paxPerRoom: 1 },
];

// Fixed columns the package editor puts before the price columns:
// "Hôtel", "Ville", "Nuits", "★" (see PackageeditorPage's priceColStart).
const PRICE_COL_START = 4;

// "2–5 ans" (en dash) / "2-5 ans" (hyphen) / " Triple " must all match the
// same classic type — headers are free text typed by an admin.
export const normLabel = (s) =>
  String(s ?? "")
    .replace(/[–—]/g, "-")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();

const CLASSIC_BY_LABEL = new Map(ROOM_TYPES.map((rt) => [normLabel(rt.label), rt]));

/**
 * The price columns a hotel-category (a "formule") actually prices, derived
 * from the package data instead of the fixed four-column vocabulary.
 *
 * `hotelCategories[]` shape written by the editor (PackageeditorPage,
 * HotelCategoryItem):
 *   { id, label, basePrice, note,
 *     tableHeaders: ["Hôtel","Ville","Nuits","★", ...priceColumnLabels],
 *     hotels: [{ id, hotelId?, name, city, nights, stars,
 *                cols: [...priceStrings],      // parallel to the price headers
 *                allotment: [...quotas],       // indexed by the same colIdx
 *                blockWhenFull }] }
 *
 * The editor lets an admin add / rename / remove price columns freely, so
 * `cols` can be longer or shorter than four and carry custom labels
 * ("Baby 1-2"). Legacy documents may have no `tableHeaders` at all, or a
 * shorter fixed prefix — the price columns are therefore taken as the LAST
 * `cols.length` headers (same rule PackagesPage's HotelsTab already uses).
 *
 * Returns `[{ key, label, colIdx, paxPerRoom }]`:
 *  - `label`  the header text, falling back to the classic label for that
 *             position when headers are missing/blank.
 *  - `paxPerRoom` the classic occupancy when the label names a classic type
 *             ("Triple" → 3), otherwise 1: nothing in the package data or in
 *             the hotel catalog (`rooms` is `[{type, price}]`) encodes the
 *             occupancy of a custom column.
 * Falls back to ROOM_TYPES when the category prices no columns at all, so
 * an empty formule still renders the four classic headers as before.
 */
export function roomTypesFor(category) {
  const hotels = category?.hotels || [];
  const headers = category?.tableHeaders || [];
  const colCount = hotels.reduce((max, h) => Math.max(max, h?.cols?.length || 0), 0);
  if (!colCount) {
    return headers.length > PRICE_COL_START
      ? roomTypesFromHeaders(headers.slice(PRICE_COL_START))
      : ROOM_TYPES;
  }
  // Price headers are the last `colCount` entries — robust whether the doc
  // came from the current editor (4-column prefix) or an older shape.
  const hasHeaders = headers.length >= colCount;
  const priceHeaders = hasHeaders ? headers.slice(headers.length - colCount) : [];
  // With no headers to go by (true legacy documents) keep rendering at least
  // the four classic columns, exactly as the hardcoded version did — a doc
  // that prices only three still shows an empty "2–5 ans" column.
  const count = hasHeaders ? colCount : Math.max(colCount, ROOM_TYPES.length);
  return roomTypesFromHeaders(Array.from({ length: count }, (_, i) => priceHeaders[i]));
}

function roomTypesFromHeaders(priceHeaders) {
  return priceHeaders.map((header, colIdx) => {
    const classicAtPos = ROOM_TYPES[colIdx];
    const label = String(header ?? "").trim() || classicAtPos?.label || `Chambre ${colIdx + 1}`;
    const classic = CLASSIC_BY_LABEL.get(normLabel(label));
    return {
      key: `c${colIdx}`,
      label,
      colIdx,
      paxPerRoom: classic ? classic.paxPerRoom : 1,
    };
  });
}

/** The columns of one hotel row that carry a real price (> 0). */
export function pricedRoomTypes(category, hotel, parse = parsePriceCell) {
  return roomTypesFor(category).filter((rt) => parse(hotel?.cols?.[rt.colIdx]) > 0);
}

/** "1 200,50" / "1200" / undefined → number. Mirrors BookingFlow's parsePrice. */
export function parsePriceCell(str) {
  return parseFloat(String(str ?? "0").replace(/\s/g, "").replace(",", ".")) || 0;
}

/* ─── Types de chambre canoniques (photos et descriptions des hôtels) ───
 * Miroir de roomCapacity() / roomDisplayName() / childBand() de
 * api/src/reservations/pricing.ts : une colonne de prix (« DBL / pers. »,
 * « TRPL », « SGL », « single », « Twin », « Quad »…) est rangée dans l'un des
 * cinq types canoniques sous lesquels la fiche hôtel du catalogue garde ses
 * photos de chambre (`roomMedia`). Les deux implémentations sont vérifiées
 * contre la même table (roomTypes.cases.js), côté site et côté API. */

/** Types canoniques, dans l'ordre d'affichage du panneau photos. */
export const CANONICAL_ROOM_TYPES = [
  { key: "single", label: "Single", beds: 1 },
  { key: "double", label: "Double", beds: 2 },
  { key: "twin", label: "Twin", beds: 2 },
  { key: "triple", label: "Triple", beds: 3 },
  { key: "quad", label: "Quadruple", beds: 4 },
];
export const CANONICAL_KEYS = CANONICAL_ROOM_TYPES.map((t) => t.key);

const BEDS = { triple: 3, double: 2, single: 1, twin: 2, quadruple: 4, quad: 4 };

/**
 * Tranche d'âge d'une colonne enfant : « 2–5 ans », « Enfant 6-11 ans », et les en-têtes des
 * brochures sans « ans » (« ENF 2-4,99 », « CHD 2-11.99 », « Child 2-11 »). Les décimales disent
 * « jusqu'à la veille de » : 4,99 = 4 ans révolus.
 */
const CHILD_BAND_YEARS = /(\d{1,2})(?:[.,]\d+)?\s*(?:-|à|a)\s*(\d{1,2})(?:[.,]\d+)?\s*ans/;
const CHILD_BAND_PREFIX = /\b(?:enf|enfants?|chd|child|children|kids?)\b\D{0,12}?(\d{1,2})(?:[.,]\d+)?\s*(?:-|à|a)\s*(\d{1,2})(?:[.,]\d+)?/;
/** « -12 ans », « moins de 12 ans », « < 12 ans » : jusqu'à la veille des 12 ans (0–11). */
const CHILD_BAND_UNDER = /(?:^|[\s(])(?:-|<|moins\s+de)\s*(\d{1,2})\s*ans\b/;
export function childBand(label) {
  const s = normLabel(label);
  const m = CHILD_BAND_YEARS.exec(s) ?? CHILD_BAND_PREFIX.exec(s);
  if (!m) {
    const under = CHILD_BAND_UNDER.exec(s);
    const n = under ? Number(under[1]) : 0;
    return n >= 1 ? { min: 0, max: n - 1 } : null;
  }
  const [min, max] = [Number(m[1]), Number(m[2])];
  return max >= min ? { min, max } : null;
}

/** Colonne de prix des bébés (« bébé », « bebe », « BB », « Baby 0-2 », « Infant »). Miroir de isInfantColumn() de l'API. */
// Pas de \b : en JavaScript, \b ne voit pas la fin de « bébé » (é n'est pas un caractère de mot).
export const isInfantColumn = (label) => /^(?:b[ée]b[ée]s?|bb|baby|infants?|inf)(?![a-zà-ÿ])/.test(normLabel(label));

/** Lits d'une chambre d'après le libellé de colonne (abréviations comprises) ; null sinon. */
export function roomCapacity(label) {
  const exact = BEDS[normLabel(label)];
  if (exact) return exact;
  const words = normLabel(label)
    .replace(/\/\s*pers\.?|par\s+pers(onne)?\.?|prix|chambres?|ch\./g, " ")
    .replace(/[^a-zà-ÿ]+/g, " ")
    .trim()
    .split(" ");
  const has = (...w) => words.some((x) => w.includes(x));
  if (has("quadruple", "quad", "qdpl", "qdl")) return 4;
  if (has("triple", "tpl", "trpl", "tripl", "trp")) return 3;
  if (has("double", "dbl", "dble", "twin", "twn")) return 2;
  if (has("single", "sgl", "individuelle", "indiv", "simple")) return 1;
  return null;
}

const BY_BEDS = { 1: "single", 2: "double", 3: "triple", 4: "quad" };

/**
 * Type canonique d'une colonne de prix : "single" | "double" | "twin" |
 * "triple" | "quad", ou null (colonne enfant, libellé qui ne nomme pas une chambre).
 */
export function canonicalRoomType(label) {
  if (childBand(label)) return null;
  if (/\btwi?n\b/.test(normLabel(label))) return "twin";
  return BY_BEDS[roomCapacity(label)] ?? null;
}

/** Types canoniques que la ligne d'hôtel tarifie réellement (ordre canonique, sans doublon). */
export function pricedCanonicalTypes(category, hotel) {
  const keys = new Set(pricedRoomTypes(category, hotel).map((rt) => canonicalRoomType(rt.label)).filter(Boolean));
  return CANONICAL_KEYS.filter((k) => keys.has(k));
}

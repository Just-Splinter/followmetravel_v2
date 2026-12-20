// Recalcul serveur du prix d'une réservation — porté tel quel depuis
// l'Appwrite Function functions/create-reservation/src/main.js.
//
import { formuleMode, tripNightsOf } from "./formules";
import { hasTariffs, soldPackage, type TariffPeriod } from "./tariffs";

// ROOM_TYPES DOIT rester aligné avec src/services/roomTypes.js : BookingFlow
// calcule le prix affiché avec cette table, et ce recalcul doit retomber sur
// le même nombre (test/pricing.test.ts compare les deux tables).

export const ROOM_TYPES = [
  { label: "Triple", colIdx: 0, paxPerRoom: 3 },
  { label: "Double", colIdx: 1, paxPerRoom: 2 },
  { label: "Single", colIdx: 2, paxPerRoom: 1 },
  { label: "2–5 ans", colIdx: 3, paxPerRoom: 1 },
];

// Colonnes fixes de l'éditeur de package avant les prix : « Hôtel », « Ville », « Nuits », « ★ ».
const PRICE_COL_START = 4;

/** « 2–5 ans » / « 2-5 ans » / « Triple » : libellés de colonne comparés sans casse ni tiret typographique. */
export const normLabel = (s: unknown) =>
  String(s ?? "")
    .replace(/[–—]/g, "-")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();

/** Lits d'une chambre selon son libellé (types classiques, et Twin / Quadruple saisis dans l'éditeur). */
const BEDS: Record<string, number> = { triple: 3, double: 2, single: 1, twin: 2, quadruple: 4, quad: 4 };

/**
 * Lits d'une chambre d'après le libellé de colonne, abréviations des agences comprises :
 * « DBL / pers. », « TRPL / pers. », « SGL », « single », « Quad »… null si le libellé ne nomme
 * pas une chambre (« Cat. », « Nouveau », colonne enfant). Sert à composer les chambres du
 * parcours de réservation ; le PRIX garde l'unité de la colonne (paxPerRoom), inchangée.
 */
export function roomCapacity(label: unknown): number | null {
  const exact = BEDS[normLabel(label)];
  if (exact) return exact;
  const words = normLabel(label)
    .replace(/\/\s*pers\.?|par\s+pers(onne)?\.?|prix|chambres?|ch\./g, " ")
    .replace(/[^a-zà-ÿ]+/g, " ")
    .trim()
    .split(" ");
  const has = (...w: string[]) => words.some((x) => w.includes(x));
  if (has("quadruple", "quad", "qdpl", "qdl")) return 4;
  if (has("triple", "tpl", "trpl", "tripl", "trp")) return 3;
  if (has("double", "dbl", "dble", "twin", "twn")) return 2;
  if (has("single", "sgl", "individuelle", "indiv", "simple")) return 1;
  return null;
}

/** Nom affiché d'une chambre : « DBL / pers. » → « Double », « TRPL » → « Triple »… sinon le libellé. */
export function roomDisplayName(label: string): string {
  const n = normLabel(label);
  if (BEDS[n]) return label;
  if (/\btwi?n\b|\btwn\b/.test(n)) return "Twin";
  const names: Record<number, string> = { 1: "Single", 2: "Double", 3: "Triple", 4: "Quadruple" };
  const cap = roomCapacity(label);
  return cap ? names[cap] : label;
}

export type CanonicalRoom = "single" | "double" | "twin" | "triple" | "quad";
const BY_BEDS: Record<number, CanonicalRoom> = { 1: "single", 2: "double", 3: "triple", 4: "quad" };

/**
 * Type canonique d'une colonne de prix, clé des photos et descriptions de chambre de la fiche
 * hôtel (`roomMedia`) : « DBL / pers. » → double, « TRPL » → triple, « Twin » → twin… null pour
 * une colonne enfant ou un libellé qui ne nomme pas une chambre. Miroir de canonicalRoomType()
 * de src/services/roomTypes.js (même table de cas : src/services/roomTypes.cases.js).
 */
export function canonicalRoomType(label: unknown): CanonicalRoom | null {
  if (childBand(label)) return null;
  if (/\btwi?n\b/.test(normLabel(label))) return "twin";
  return BY_BEDS[roomCapacity(label) ?? 0] ?? null;
}

/**
 * Tranche d'âge d'une colonne enfant : « 2–5 ans », « Enfant 6-11 ans », et les en-têtes des
 * brochures sans « ans » (« ENF 2-4,99 », « CHD 2-11.99 », « Child 2-11 »). Les décimales disent
 * « jusqu'à la veille de » : 4,99 = 4 ans révolus.
 */
const CHILD_BAND_YEARS = /(\d{1,2})(?:[.,]\d+)?\s*(?:-|à|a)\s*(\d{1,2})(?:[.,]\d+)?\s*ans/;
const CHILD_BAND_PREFIX = /\b(?:enf|enfants?|chd|child|children|kids?)\b\D{0,12}?(\d{1,2})(?:[.,]\d+)?\s*(?:-|à|a)\s*(\d{1,2})(?:[.,]\d+)?/;
/** « -12 ans », « moins de 12 ans », « < 12 ans » : jusqu'à la veille des 12 ans (0–11). */
const CHILD_BAND_UNDER = /(?:^|[\s(])(?:-|<|moins\s+de)\s*(\d{1,2})\s*ans\b/;
export function childBand(label: unknown): { min: number; max: number } | null {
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

/** Colonne de prix des bébés (« bébé », « bebe », « BB », « Baby 0-2 », « Infant ») : prix du bébé pour ce voyage. */
// Pas de \b : en JavaScript, \b ne voit pas la fin de « bébé » (é n'est pas un caractère de mot).
export const isInfantColumn = (label: unknown) => /^(?:b[ée]b[ée]s?|bb|baby|infants?|inf)(?![a-zà-ÿ])/.test(normLabel(label));

export interface CategoryRoomType {
  label: string;
  /** Colonne de prix et de contingent : position de l'en-tête parmi les colonnes de prix (cols[colIdx], allotment[colIdx]). */
  colIdx: number;
  /** Voyageurs comptés par unité (prix × qté × paxPerRoom). */
  paxPerRoom: number;
  /** Lits d'une chambre (abréviations comprises) ; null pour une colonne enfant (partage la chambre) ou inconnue. */
  beds: number | null;
  band: { min: number; max: number } | null;
  /** Nom affiché au client (« Double » pour « DBL / pers. »). */
  display: string;
}

/**
 * Colonnes de prix d'une formule, comme roomTypesFor() de src/services/roomTypes.js :
 * en-têtes de prix = les `cols.length` derniers en-têtes ; sans en-têtes, les
 * quatre colonnes classiques.
 */
export function categoryRoomTypes(category: { tableHeaders?: unknown[]; hotels?: { cols?: unknown[] }[] } | null | undefined): CategoryRoomType[] {
  const hotels = category?.hotels || [];
  const headers = Array.isArray(category?.tableHeaders) ? category!.tableHeaders! : [];
  const colCount = hotels.reduce((max, h) => Math.max(max, h?.cols?.length || 0), 0);
  const priceHeaders = colCount
    ? headers.length >= colCount ? headers.slice(headers.length - colCount) : []
    : headers.length > PRICE_COL_START ? headers.slice(PRICE_COL_START) : [];
  const count = Math.max(priceHeaders.length, priceHeaders.length ? 0 : Math.max(colCount, ROOM_TYPES.length));
  return Array.from({ length: count }, (_, i) => {
    const label = String(priceHeaders[i] ?? "").trim() || ROOM_TYPES[i]?.label || `Chambre ${i + 1}`;
    const classic = ROOM_TYPES.find((rt) => normLabel(rt.label) === normLabel(label));
    const band = childBand(label);
    const beds = band ? null : roomCapacity(label);
    // Unité du prix inchangée : types classiques et libellés exacts (Twin, Quadruple) par chambre ;
    // colonnes « DBL / pers. »… par personne (1), comme les anciens dossiers et le site.
    const paxPerRoom = classic?.paxPerRoom ?? BEDS[normLabel(label)] ?? 1;
    const finalLabel = classic?.label ?? label;
    // La colonne est TOUJOURS sa position sous les en-têtes (cols et allotment sont parallèles aux
    // en-têtes dans l'éditeur), comme roomTypesFor() du site : un « Double » placé en 1re colonne se
    // lit en cols[0], pas dans la colonne fixe des types classiques.
    return { label: finalLabel, colIdx: i, paxPerRoom, beds, band, display: band ? finalLabel : roomDisplayName(finalLabel) };
  });
}

/**
 * Colonne de prix d'une ligne de chambre (`rooms[].type`) dans une formule :
 *   1. le libellé exact d'une colonne (parcours de réservation, dashboard) ;
 *   2. une tranche enfant (« 2–5 ans ») : la colonne de la même tranche ;
 *   3. un type de chambre générique (« Double » de l'assistant IA, de l'app mobile, d'un ancien
 *      dossier) : la colonne qui loue ce type (« DBL / pers. »), la quantité restant en chambres
 *      (une Double = 2 voyageurs).
 * null si la formule ne loue pas ce type de chambre.
 */
export function resolveRoomType(category: Parameters<typeof categoryRoomTypes>[0], type: unknown): CategoryRoomType | null {
  const types = categoryRoomTypes(category);
  const n = normLabel(type);
  if (!n) return null;
  const exact = types.find((t) => normLabel(t.label) === n);
  if (exact) return exact;
  const band = childBand(type);
  if (band) return types.find((t) => t.band && t.band.min === band.min && t.band.max === band.max) ?? null;
  const want = canonicalRoomType(type);
  if (!want) return null;
  const same = (k: CanonicalRoom) => types.find((t) => canonicalRoomType(t.label) === k);
  // Une Twin se vend au prix de la Double quand la formule n'a pas de colonne Twin, et inversement.
  const col = same(want) ?? (want === "twin" ? same("double") : want === "double" ? same("twin") : undefined);
  if (!col) return null;
  return { ...col, paxPerRoom: BEDS[n] ?? 1 };
}

/** La formule a-t-elle au moins un prix de chambre saisi (toutes colonnes, enfants compris) ? */
export const categoryHasPricedRooms = (category: Parameters<typeof categoryRoomTypes>[0]) =>
  (category?.hotels || []).some((h) => categoryRoomTypes(category).some((t) => parsePrice(h?.cols?.[t.colIdx]) > 0));

// Ancienne liste par défaut (excursions d'Istanbul) que le site proposait pour
// TOUT package sans `suppliments` — y compris Bali ou la Thaïlande. Elle n'est
// plus proposée ni facturée ; elle sert seulement à relire les réservations
// faites avant (fiche PDF, facture, export planning) avec leurs libellés.
const SUPPLEMENT_LABELS: Record<string, string> = {
  excursions: "Pack excursions",
  princes: "Îles des Princes",
  bursa: "Excursion Bursa",
  shopping: "City tour & shopping",
  bosphore: "Croisière sur le Bosphore",
};

const DEFAULT_SUPPLEMENTS = [
  { key: "excursions", pricePerPax: 800 },
  { key: "princes", pricePerPax: 350 },
  { key: "bursa", pricePerPax: 250 },
  { key: "shopping", pricePerPax: 200 },
  { key: "bosphore", pricePerPax: 300 },
];

export function parseJSON<T>(val: unknown, fallback: T): T {
  if (val == null) return fallback;
  if (typeof val !== "string") return val as T;
  try {
    return (JSON.parse(val) as T) ?? fallback;
  } catch {
    return fallback;
  }
}

export const parsePrice = (str: unknown) =>
  parseFloat(String(str ?? "0").replace(/\s/g, "").replace(",", ".")) || 0;

/**
 * Prix par personne d'une colonne pour des hôtels réservés ensemble. Séjour : l'hôtel choisi
 * (un seul). Circuit : le prix de la formule, payé UNE fois — jamais la somme des étapes
 * (décision du gérant, 29/11). L'éditeur recopie ce prix sur chaque étape ; si des étapes
 * diffèrent (anciennes saisies), le plus élevé. Miroir : src/services/formules.js.
 */
export const groupPrice = (stages: { cols?: unknown[] }[], colIdx: number) =>
  stages.reduce((best, h) => Math.max(best, parsePrice(h?.cols?.[colIdx])), 0);

interface Hotel {
  hotelId?: string;
  cols?: unknown[];
}
export interface Departure {
  id?: unknown;
  from?: string;
  to?: string;
  /** Supplément (ou remise si négatif) par voyageur pour ce départ, en DH. */
  supplement?: unknown;
  /** Places vendables sur ce départ (voyageurs) ; vide = illimité. */
  capacity?: unknown;
  closed?: boolean;
  guaranteed?: boolean;
  /** Libellé du départ (« Haute saison · Noël ») : devis et facture, site si showDepartureLabels. */
  label?: unknown;
  /** Supplément (ou réduction) par hôtel et par type de chambre, en DH par personne (docs/tarifs-par-depart.md). */
  hotelSupplements?: HotelSupplement[];
  /** Formules (libellés) non proposées sur ce départ — période tarifaire du voyage (docs/tarifs-par-depart.md § 8). */
  closedFormules?: unknown[];
}

/** Formules fermées sur ce départ (libellés). Miroir : src/services/pricePeriods.js. */
export const closedFormulesOf = (d: Departure | null | undefined): string[] =>
  (Array.isArray(d?.closedFormules) ? d!.closedFormules! : []).map((f) => String(f ?? "")).filter((s) => s.trim());

/** Cette formule est-elle fermée sur ce départ ? */
export const isFormuleClosed = (d: Departure | null | undefined, label: unknown) =>
  closedFormulesOf(d).some((f) => normLabel(f) === normLabel(label));
/** Supplément d'un hôtel d'une formule pour un départ : montant par personne par libellé de colonne. */
export interface HotelSupplement {
  category?: string;
  hotelId?: string;
  name?: string;
  rooms?: Record<string, unknown>;
}
export interface PackageData {
  hotelCategories?: { label?: string; mode?: unknown; board?: string; tableHeaders?: unknown[]; hotels?: (Hotel & { name?: string; city?: string; stars?: unknown; nights?: unknown; allotment?: unknown[]; blockWhenFull?: unknown })[] }[];
  suppliments?: { id?: string; key?: string; label?: string; pricePerPax?: unknown; mandatory?: boolean }[];
  /** Sections de la fiche ; une section avec un prix (Visa 600 DH) est un frais (packageExtras). */
  sections?: { id?: string; title?: string; badge?: string; icon?: string; items?: { text?: string; icon?: string }[]; price?: unknown; mandatory?: boolean }[];
  basePrice?: unknown;
  /** Durée (« 08 Jours / 07 Nuits ») et nombre de jours : reconnaissance des hôtels au choix. */
  durationLabel?: unknown;
  duration?: unknown;
  departureDates?: Departure[];
  /** Afficher le libellé des départs sur le site (cartes de départ). */
  showDepartureLabels?: boolean;
  /** Tarifs par période (tariffs.ts) : présent = voyage à périodes, prix lus dans la période du départ. */
  tariffPeriods?: TariffPeriod[];
}
interface Body {
  totalPax?: unknown;
  supplements?: unknown;
  hotels?: unknown;
  category?: unknown;
  dateFrom?: unknown;
  dateTo?: unknown;
}

/** Le départ choisi parmi les dates du package (JJ/MM), s'il existe. */
export function findDeparture(pkgData: PackageData, dateFrom: unknown, dateTo?: unknown): Departure | null {
  const list = Array.isArray(pkgData.departureDates) ? pkgData.departureDates : [];
  return (
    list.find((d) => d.from === dateFrom && (!dateTo || !d.to || d.to === dateTo)) ??
    list.find((d) => d.from === dateFrom) ??
    null
  );
}

export const departureSupplement = (d: Departure | null) => Number(d?.supplement) || 0;

/** Libellé du départ (« Haute saison · Noël »), vide si aucun. */
export const departureLabel = (d: Departure | null | undefined) => String(d?.label ?? "").trim().slice(0, 60);

/** L'hôtel du supplément : même formule, puis id du catalogue, sinon même nom (comme matchHotel). */
function sameHotel(s: HotelSupplement, category: unknown, hotel: { hotelId?: string; name?: string }) {
  if (normLabel(s.category) !== normLabel(category)) return false;
  if (s.hotelId && hotel.hotelId) return String(s.hotelId) === String(hotel.hotelId);
  return !!s.name && normLabel(s.name) === normLabel(hotel.name);
}

/**
 * Supplément par personne d'un hôtel pour ce départ et ce type de chambre
 * (colonne de la formule), en DH ; négatif = réduction ; 0 si rien de saisi.
 */
export function hotelRoomSupplement(d: Departure | null | undefined, category: unknown, hotel: { hotelId?: string; name?: string }, roomLabel: unknown): number {
  const list = Array.isArray(d?.hotelSupplements) ? d!.hotelSupplements! : [];
  const entry = list.find((s) => s && sameHotel(s, category, hotel));
  if (!entry || !entry.rooms || typeof entry.rooms !== "object") return 0;
  const hit = Object.entries(entry.rooms).find(([k]) => normLabel(k) === normLabel(roomLabel));
  const n = hit ? Number(hit[1]) : 0;
  return Number.isFinite(n) ? Math.round(n) : 0;
}

/** Le départ a-t-il au moins un supplément par hôtel non nul ? */
export const hasHotelSupplements = (d: Departure | null | undefined) =>
  (Array.isArray(d?.hotelSupplements) ? d!.hotelSupplements! : []).some((s) => Object.values(s?.rooms || {}).some((v) => Number(v)));

/** Supplément de saison d'un hôtel d'une réservation (dossier), par ligne d'hébergement. */
export interface HotelSupplementLine {
  hotelId?: string | null;
  name: string;
  amount: number;
}

/** Prix par voyageur saisi sur une section (« 600 », « 600 DH ») ; 0 si aucun. */
export const sectionFeePrice = (section: { price?: unknown } | null | undefined) =>
  Math.max(0, Math.round(parsePrice(String(section?.price ?? "").replace(/[^\d,.\s]/g, ""))));

/** Clé stable d'un frais de section : `frais-<id>` (titre normalisé si la section n'a pas d'id). */
export const sectionFeeKey = (section: { id?: unknown; title?: unknown }, index: number) => {
  const base = String(section?.id ?? "").trim() || String(section?.title ?? "").normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || String(index);
  return `frais-${base}`;
};

export interface PackageExtra {
  key: string;
  label: string;
  pricePerPax: number;
  mandatory: boolean;
  /** activité (rubrique Activités & Sorties) ou frais (section avec un prix : visa, taxes…). */
  kind: "activity" | "fee";
  /** Objet source de l'éditeur (supplément ou section). */
  source: Record<string, unknown>;
}

/**
 * Tout ce qui s'ajoute au prix du voyage, par voyageur : les activités (`suppliments`) puis les
 * frais saisis dans une section (prix + « Obligatoire », ex. Visa 600 DH). Un seul calcul pour les
 * deux : réservation du site, devis de l'app, Concierge, devis / facture / fiche PDF.
 */
export function packageExtras(pkgData: PackageData): PackageExtra[] {
  const acts: PackageExtra[] = (Array.isArray(pkgData.suppliments) ? pkgData.suppliments : []).map((s) => ({
    key: String(s.key || s.label || ""),
    label: String(s.label || s.key || ""),
    pricePerPax: Number(s.pricePerPax) || 0,
    mandatory: s.mandatory === true,
    kind: "activity",
    source: s as Record<string, unknown>,
  }));
  const fees: PackageExtra[] = [];
  (Array.isArray(pkgData.sections) ? pkgData.sections : []).forEach((sec, i) => {
    const price = sectionFeePrice(sec);
    const label = String(sec?.title ?? "").trim();
    if (!(price > 0) || !label) return;
    fees.push({ key: sectionFeeKey(sec, i), label, pricePerPax: price, mandatory: sec.mandatory === true, kind: "fee", source: sec as Record<string, unknown> });
  });
  return [...acts, ...fees];
}

/**
 * Suppléments du package (activités et frais des sections), avec leur libellé. Package sans
 * activités : ses frais seulement, plus l'ancienne liste par défaut pour `legacy` (relecture
 * d'une réservation existante).
 */
export function supplementList(pkgData: PackageData, legacy = false) {
  const extras = packageExtras(pkgData).map(({ key, label, pricePerPax }) => ({ key, label, pricePerPax }));
  const hasActivities = Array.isArray(pkgData.suppliments) && pkgData.suppliments.length > 0;
  if (hasActivities || !legacy) return extras;
  return [...DEFAULT_SUPPLEMENTS.map((s) => ({ ...s, label: SUPPLEMENT_LABELS[s.key] ?? s.key })), ...extras];
}

/** Intitulé d'une ligne de supplément : « Frais obligatoires » / « Frais » pour un frais de section, sinon « Supplément ». */
export function extraLinePrefix(pkgData: PackageData, key: string): string {
  const fee = key ? packageExtras(pkgData).find((e) => e.kind === "fee" && e.key === key) : undefined;
  return fee ? (fee.mandatory ? "Frais obligatoires" : "Frais") : "Supplément";
}

/**
 * Lignes de suppléments avec les obligatoires ajoutés pour tous les voyageurs (`pax`) quand ils
 * manquent : devis de l'app mobile et prix du Concierge (le site les ajoute via chosenSupplements).
 */
export function withMandatoryExtras(pkgData: PackageData, raw: unknown, pax: number): { key: string; qty: number }[] {
  const list = (Array.isArray(raw) ? raw : parseJSON<unknown[]>(raw, [])) as unknown[];
  const items = (Array.isArray(list) ? list : []).map((x) => (typeof x === "object" && x !== null ? (x as { key: string; qty: number }) : { key: String(x), qty: pax }));
  for (const e of packageExtras(pkgData)) {
    if (e.mandatory && pax > 0) {
      const at = items.findIndex((x) => x.key === e.key);
      if (at >= 0) items[at] = { ...items[at], qty: pax };
      else items.push({ key: e.key, qty: pax });
    }
  }
  return items;
}

export interface SupplementLine {
  key: string;
  label: string;
  /** Nombre de voyageurs qui prennent ce supplément (pas forcément tous). */
  qty: number;
  pricePerPax: number;
  price: number;
}

/**
 * Suppléments d'une réservation en lignes normalisées (prix du catalogue).
 * Formats acceptés :
 *   - "bursa"                    ancien format : tous les voyageurs ;
 *   - { key: "bursa", qty: 2 }   nombre de voyageurs concernés (plafonné à pax) ;
 *   - { label, price }           ligne saisie au dashboard (montant libre),
 *                                ignorée quand `catalogOnly` (réservation en ligne).
 */
export function normalizeSupplements(pkgData: PackageData, raw: unknown, pax: number, catalogOnly = false): SupplementLine[] {
  const list: unknown[] = Array.isArray(raw) ? raw : parseJSON<unknown[]>(raw, []);
  if (!Array.isArray(list)) return [];
  // Réservation en ligne (catalogOnly) : seulement les suppléments du package.
  const catalog = supplementList(pkgData, !catalogOnly);
  const lines: SupplementLine[] = [];
  for (const item of list) {
    const obj = (typeof item === "object" && item !== null ? item : { key: item }) as Record<string, unknown>;
    const cat = obj.key !== undefined && obj.key !== "" ? catalog.find((s) => s.key === obj.key) : undefined;
    if (cat) {
      const wanted = obj.qty === undefined || obj.qty === null || obj.qty === "" ? pax : Math.floor(Number(obj.qty) || 0);
      const qty = Math.max(0, Math.min(wanted, pax || wanted));
      // Relecture d'un dossier : le prix unitaire enregistré à la réservation, pas celui
      // du catalogue d'aujourd'hui. Recalcul (catalogOnly) : toujours le catalogue.
      const unit = !catalogOnly && storedUnit(obj.pricePerPax) !== null ? storedUnit(obj.pricePerPax)! : cat.pricePerPax;
      if (qty > 0) lines.push({ key: String(cat.key), label: cat.label, qty, pricePerPax: unit, price: unit * qty });
    } else if (!catalogOnly && (obj.label || obj.name)) {
      const price = Number(obj.price) || 0;
      lines.push({ key: "", label: String(obj.label || obj.name), qty: Number(obj.qty) || 0, pricePerPax: Number(obj.pricePerPax) || 0, price });
    }
  }
  return lines;
}

/** Prix unitaire enregistré sur une ligne (nombre, même 0) ; null si absent. */
function storedUnit(v: unknown): number | null {
  if (v === undefined || v === null || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

/** Hôtel de la formule correspondant à une ligne de réservation (id du catalogue, sinon nom). */
export function matchHotel<T extends Hotel & { name?: string }>(hotels: T[], line: { hotelId?: string | null; name?: string }) {
  return hotels.find((h) => line.hotelId && h.hotelId === line.hotelId) ?? hotels.find((h) => !line.hotelId && line.name && h.name === line.name);
}

const roomSignature = (rooms: { type?: string; qty?: unknown }[] = []) =>
  rooms
    .filter((l) => Number(l.qty) > 0)
    .map((l) => `${l.type}:${Number(l.qty)}`)
    .sort()
    .join("|");

/**
 * Prix recalculé depuis le catalogue du package, comme BookingFlow.jsx :
 *   - mode par personne (aucune chambre tarifée) : basePrice × pax
 *   - mode chambres : Σ(prix du type × qté × pax/chambre) sur les hôtels choisis
 * plus les suppléments cochés × pax.
 *
 * Ne lève jamais. `verified: false` = forme de données non reconnue : la
 * réservation passe quand même (devis confirmé par téléphone, jamais un
 * paiement automatique) mais est marquée priceVerified:false pour l'admin.
 */
export function computeServerPrice(
  pkgData: PackageData,
  body: Body,
): {
  total: number | null;
  verified: boolean;
  reason?: string;
  departureSupplement?: number;
  pax?: number;
  supplements?: SupplementLine[];
  /** Suppléments de saison par hôtel (même ordre que body.hotels), déjà compris dans `total`. */
  hotelSupplements?: HotelSupplementLine[];
  departureLabel?: string;
} {
  // Voyage à périodes : calcul sur le voyage tel que vendu à ce départ (docs/tarifs-par-periode.md).
  if (hasTariffs(pkgData)) {
    const raw = findDeparture(pkgData, body.dateFrom, body.dateTo);
    const sold = soldPackage(pkgData, raw);
    if (!sold) return { total: null, verified: false, reason: raw ? "départ sans tarif (aucune période ne le couvre)" : "départ inconnu" };
    return computeServerPrice(sold.pkg, body);
  }
  const departure = findDeparture(pkgData, body.dateFrom, body.dateTo);
  const base = computeBasePrice(pkgData, body, departure);
  if (!base.verified || base.total === null) return base;
  // Suppléments : seulement ceux du catalogue, pour le nombre de voyageurs choisi.
  const supplements = normalizeSupplements(pkgData, body.supplements, base.pax, true);
  const suppTotal = supplements.reduce((a, s) => a + s.price, 0);
  // Supplément (ou remise) propre au départ choisi, par voyageur.
  const perPax = departureSupplement(departure);
  const hotelSupplements = base.hotelSupplements ?? [];
  const seasonTotal = hotelSupplements.reduce((a, h) => a + h.amount, 0);
  return {
    total: base.total + seasonTotal + suppTotal + perPax * base.pax,
    verified: true,
    departureSupplement: perPax,
    pax: base.pax,
    supplements,
    hotelSupplements,
    departureLabel: departureLabel(departure),
  };
}

function computeBasePrice(
  pkgData: PackageData,
  body: Body,
  departure: Departure | null = null,
): { total: number | null; verified: boolean; reason?: string; pax: number; hotelSupplements?: HotelSupplementLine[] } {
  const hotelCategories = pkgData.hotelCategories || [];
  const hasPricedRooms = hotelCategories.some((c) => categoryHasPricedRooms(c));

  if (!hasPricedRooms) {
    const ppPrice = Number(pkgData.basePrice) || 0;
    const pax = Number(body.totalPax) || 0;
    return { total: ppPrice * pax, verified: true, pax };
  }

  const bodyHotels = parseJSON<{ hotelId?: string; name?: string; rooms?: { type?: string; qty?: unknown; childBeds?: unknown; extraBedsRoomPrice?: unknown }[] }[]>(body.hotels, []);
  if (!Array.isArray(bodyHotels) || !bodyHotels.length) {
    return { total: null, verified: false, reason: "hotels payload vide ou invalide", pax: 0 };
  }

  const category = hotelCategories.find((c) => c.label === body.category);
  if (!category) return { total: null, verified: false, reason: `catégorie "${String(body.category)}" introuvable`, pax: 0 };
  if (isFormuleClosed(departure, category.label)) return { total: null, verified: false, reason: `formule "${String(category.label)}" non proposée pour ce départ`, pax: 0 };
  const mode = formuleMode(category, tripNightsOf(pkgData));

  // Séjour (une ville) : un seul hôtel, choisi parmi les alternatives.
  if (mode === "sejour" && bodyHotels.length !== 1) {
    return { total: null, verified: false, reason: "séjour : un seul hôtel attendu", pax: 0 };
  }
  // Circuit : le même groupe, donc les mêmes chambres, à chaque étape.
  if (mode === "circuit" && new Set(bodyHotels.map((h) => roomSignature(h.rooms))).size > 1) {
    return { total: null, verified: false, reason: "circuit : chambres différentes selon les étapes", pax: 0 };
  }

  let baseTotal = 0;
  let pax = 0;
  const hotelSupplements: HotelSupplementLine[] = [];
  const stages = category.hotels || [];
  for (const [i, bh] of bodyHotels.entries()) {
    const hotel = matchHotel(stages, bh);
    if (!hotel) return { total: null, verified: false, reason: `hôtel ${bh.hotelId ?? bh.name} absent de la catégorie`, pax: 0 };
    let hotelPax = 0;
    let season = 0;
    for (const line of bh.rooms || []) {
      // Colonne d'après son libellé (position sous les en-têtes), sinon le type générique (« Double »).
      const rt = resolveRoomType(category, line.type);
      if (!rt) return { total: null, verified: false, reason: `type de chambre "${line.type}" inconnu`, pax: 0 };
      // Lits d'appoint d'une Triple (ou plus) occupés par un enfant : il paie la ligne de sa colonne
      // enfant (« ENF 5-11 ans »), pas le prix de la chambre (lineRoomPax).
      const linePax = lineRoomPax(line, rt.paxPerRoom);
      // Circuit : prix de la formule, compté une fois (première étape) ; pas d'addition des étapes.
      const listed = mode === "circuit" ? groupPrice(stages, rt.colIdx) : parsePrice(hotel.cols?.[rt.colIdx]);
      const unit = mode === "circuit" && i > 0 ? 0 : listed;
      baseTotal += unit * linePax;
      // Supplément de saison de cet hôtel pour ce départ (docs/tarifs-par-depart.md) : jamais sous 0.
      const extra = departure ? Math.max(-listed, hotelRoomSupplement(departure, category.label, hotel, rt.label)) : 0;
      season += extra * linePax;
      hotelPax += linePax;
    }
    hotelSupplements.push({ hotelId: hotel.hotelId ?? null, name: String((hotel as { name?: string }).name ?? bh.name ?? ""), amount: season });
    // Circuit : les voyageurs sont comptés une fois (première étape).
    if (mode === "sejour" || i === 0) pax += hotelPax;
  }

  return { total: baseTotal, verified: true, pax, hotelSupplements };
}

/**
 * Voyageurs payés au prix d'une ligne de chambre : quantité × voyageurs par unité, moins les lits
 * d'appoint occupés par un enfant (`childBeds`), payés à part sur la ligne de sa colonne enfant,
 * plus les lits d'appoint ajoutés à ces chambres pour un enfant sans colonne enfant à son âge
 * (`extraBedsRoomPrice`, décision du gérant du 20/12 : Double + lit d'appoint), payés au prix
 * par personne de la chambre.
 */
export function lineRoomPax(line: { qty?: unknown; childBeds?: unknown; extraBedsRoomPrice?: unknown }, paxPerRoom: number): number {
  const full = (Number(line.qty) || 0) * paxPerRoom;
  const beds = Math.floor(Number(line.childBeds) || 0);
  const added = Math.max(0, Math.min(Math.floor(Number(line.extraBedsRoomPrice) || 0), 10));
  return full - Math.max(0, Math.min(beds, full)) + added;
}

/**
 * Hébergement d'un dossier avec le supplément de saison de chaque hôtel
 * (`seasonSupplement`, DH) : figé à la réservation, relu par lineItems.
 */
export function withSeasonSupplements<T extends Record<string, unknown>>(hotels: T[], lines: HotelSupplementLine[] | undefined): (T & { seasonSupplement?: number })[] {
  return hotels.map((h, i) => {
    const amount = lines?.[i]?.amount ?? 0;
    return amount ? { ...h, seasonSupplement: amount } : h;
  });
}

/**
 * Prix « dès » par personne d'un départ : la chambre la moins chère (lits,
 * hors colonnes enfant) de l'hôtel le moins cher, supplément de l'hôtel et
 * du départ compris. Départ sans supplément par hôtel : prix « à partir de »
 * du package + supplément du départ, comme avant (rien ne change). Les
 * formules fermées sur ce départ (période tarifaire) ne comptent pas.
 */
export function departureFromPrice(pkgData: PackageData, d: Departure | null, basePrice: number): number | null {
  // Voyage à périodes : la chambre la moins chère des packages et hôtels proposés dans la
  // période du départ, plus le supplément de la période ; départ sans tarif : pas de prix.
  if (hasTariffs(pkgData)) {
    const sold = soldPackage(pkgData, d);
    if (!sold) return null;
    const best = cheapestRoom(sold.pkg, sold.departure);
    // Voyage au prix par personne (aucune chambre tarifée) : prix par personne de la période.
    const perPerson = best ?? (parsePrice(sold.pkg.basePrice) > 0 ? parsePrice(sold.pkg.basePrice) : null);
    return perPerson === null ? null : Math.max(0, perPerson + departureSupplement(sold.departure));
  }
  const depSupp = departureSupplement(d);
  if (!hasHotelSupplements(d) && !closedFormulesOf(d).length) return basePrice > 0 ? basePrice + depSupp : null;
  const best = cheapestRoom(pkgData, d);
  if (best === null) return basePrice > 0 ? basePrice + depSupp : null;
  return Math.max(0, best + depSupp);
}

/** Prix par personne de la chambre la moins chère (lits, hors enfant) des packages ouverts, écarts de l'hôtel compris. */
function cheapestRoom(pkgData: PackageData, d: Departure | null): number | null {
  let best: number | null = null;
  for (const category of pkgData.hotelCategories || []) {
    if (isFormuleClosed(d, category.label)) continue;
    const types = categoryRoomTypes(category).filter((t) => t.beds && !t.band);
    const hotels = category.hotels || [];
    const stages = formuleMode(category, tripNightsOf(pkgData)) === "circuit" ? [hotels] : hotels.map((h) => [h]);
    for (const group of stages) {
      for (const t of types) {
        // Circuit : prix de la formule (une fois), plus le supplément de chaque étape pour ce départ.
        const unit = groupPrice(group, t.colIdx);
        if (!group.length || !(unit > 0)) continue;
        const per = Math.max(0, group.reduce((sum, h) => sum + hotelRoomSupplement(d, category.label, h, t.label), unit));
        if (best === null || per < best) best = per;
      }
    }
  }
  return best;
}

export interface LineItem {
  label: string;
  quantity: string;
  unit?: number;
  amount: number;
}

/**
 * Prix unitaires figés sur le dossier à la réservation (et à chaque nouveau
 * chiffrage) : devis et factures se relisent avec eux, même si le catalogue
 * change ensuite. Les sous-totaux d'hôtel et les suppléments (pricePerPax)
 * sont déjà sur leurs lignes ; seul le prix par personne du voyage manquait.
 */
export interface UnitPrices {
  /** Prix par personne du voyage (voyages sans chambres tarifées). */
  basePerPax: number;
}

export const unitPricesOf = (pkgData: PackageData): UnitPrices => ({ basePerPax: Number(pkgData.basePrice) || 0 });

/** Prix unitaires enregistrés sur le dossier, ou null (dossier antérieur). */
export function storedUnitPrices(r: Record<string, any>): UnitPrices | null {
  const u = parseJSON<Record<string, unknown> | null>(r.unitPrices, null);
  if (!u || typeof u !== "object" || Array.isArray(u)) return null;
  const base = storedUnit(u.basePerPax);
  return base === null ? null : { basePerPax: base };
}

/**
 * Détail du prix d'une réservation pour le devis et la facture. La somme des
 * lignes vaut toujours le total du dossier : un écart (prix modifié à la main
 * dans le dashboard, remise) devient une ligne « Ajustement ».
 *
 * Dossier antérieur (sans prix unitaires enregistrés) : les lignes reprennent
 * le catalogue actuel ; si elles ne retombent pas sur le total enregistré
 * (prix changé depuis), une seule ligne « Séjour » au total du dossier plutôt
 * qu'un détail faux.
 */
export function lineItems(r: Record<string, any>, pkgData: PackageData): LineItem[] {
  const stored = storedUnitPrices(r);
  const pax = Number(r.totalPax) || 0;
  const items: LineItem[] = [];
  const hotels = parseJSON<{ name?: string; rooms?: { type?: string; qty?: unknown }[]; subtotal?: unknown; pax?: unknown }[]>(r.hotels, []);
  const category = (pkgData.hotelCategories || []).find((c) => c.label === r.category);
  if (Array.isArray(hotels) && hotels.length > 1 && category && formuleMode(category, tripNightsOf(pkgData)) === "circuit") {
    // Circuit : une seule ligne, les étapes dans l'ordre.
    const rooms = (hotels[0].rooms || []).map((l) => `${Number(l.qty) || 0} × ${l.type}`).join(", ");
    items.push({
      label: `Circuit ${r.packageTitle || ""}${r.category ? ` — formule ${r.category}` : ""} : ${hotels.map((h) => h.name || "hôtel").join(" → ")}`,
      quantity: `${rooms}${pax ? ` (${pax} pers.)` : ""}`,
      amount: hotels.reduce((a, h) => a + (Number(h.subtotal) || 0), 0),
    });
  } else if (Array.isArray(hotels) && hotels.length) {
    for (const h of hotels) {
      const rooms = (h.rooms || []).map((l) => `${Number(l.qty) || 0} × ${l.type}`).join(", ");
      items.push({
        label: `Forfait ${r.packageTitle || ""}${r.category ? ` — formule ${r.category}` : ""} : ${h.name || "hébergement"}`,
        quantity: `${rooms}${h.pax ? ` (${h.pax} pers.)` : ""}`,
        amount: Number(h.subtotal) || 0,
      });
    }
  } else if (pax) {
    const unit = stored ? stored.basePerPax : Number(pkgData.basePrice) || 0;
    items.push({ label: `Forfait ${r.packageTitle || ""}`, quantity: `${pax} pers.`, unit, amount: unit * pax });
  }
  // Supplément de saison par hôtel, figé à la réservation (seasonSupplement) : ligne à part.
  if (Array.isArray(hotels) && hotels.some((h) => Number((h as { seasonSupplement?: unknown }).seasonSupplement))) {
    const what = String(r.departureLabel || "").trim() || `départ du ${r.dateFrom}`;
    const circuit = hotels.length > 1 && category && formuleMode(category, tripNightsOf(pkgData)) === "circuit";
    const groups = circuit ? [hotels] : hotels.map((h) => [h]);
    for (const g of groups) {
      const amount = g.reduce((a, h) => a + (Number((h as { seasonSupplement?: unknown }).seasonSupplement) || 0), 0);
      if (!amount) continue;
      const rooms = (g[0].rooms || []).map((l) => `${Number(l.qty) || 0} × ${l.type}`).join(", ");
      items.push({
        label: `${amount > 0 ? "Supplément" : "Réduction"} ${what} — ${g.map((h) => h.name || "hôtel").join(" → ")}`,
        quantity: rooms,
        amount,
      });
    }
  }
  for (const s of normalizeSupplements(pkgData, r.supplements, pax)) {
    items.push({
      label: `${extraLinePrefix(pkgData, s.key)} : ${s.label}`,
      quantity: s.qty ? `${s.qty} pers.` : "",
      ...(s.pricePerPax ? { unit: s.pricePerPax } : {}),
      amount: s.price,
    });
  }
  const dep = Number(r.departureSupplement) || 0;
  if (dep) {
    items.push({ label: `${dep > 0 ? "Supplément" : "Réduction"} départ du ${r.dateFrom}`, quantity: `${pax} pers.`, unit: dep, amount: dep * pax });
  }
  // Bébés au tarif agence (parcours de réservation en ligne : infants × infantPrice).
  const infants = Number(r.infants) || 0;
  const infantPrice = Number(r.infantPrice) || 0;
  if (infants > 0 && infantPrice > 0) {
    items.push({ label: "Bébés", quantity: `${infants} bébé${infants > 1 ? "s" : ""}`, unit: infantPrice, amount: infants * infantPrice });
  }
  // Remises accordées (app mobile, plafond par rôle ou validation du gérant) : une ligne chacune.
  const discounts: LineItem[] = [];
  const rawDiscounts = parseJSON<{ amount?: unknown; reason?: unknown }[]>(r.discounts, []);
  for (const d of Array.isArray(rawDiscounts) ? rawDiscounts : []) {
    const amount = Number(d?.amount) || 0;
    if (amount > 0) discounts.push({ label: `Remise${d.reason ? ` — ${String(d.reason).slice(0, 80)}` : ""}`, quantity: "", amount: -amount });
  }
  items.push(...discounts);
  const total = Number(r.totalEstimate) || 0;
  const sum = items.reduce((a, i) => a + i.amount, 0);
  if (Math.abs(total - sum) >= 1) {
    if (!stored) {
      // Dossier antérieur repricé au catalogue d'aujourd'hui : le détail ne tient plus.
      const before = total - discounts.reduce((a, i) => a + i.amount, 0);
      return [
        { label: `Séjour ${r.packageTitle || ""}${r.category ? ` — formule ${r.category}` : ""}`.trim(), quantity: pax ? `${pax} pers.` : "", amount: before },
        ...discounts,
      ];
    }
    items.push({ label: total < sum ? "Remise / ajustement" : "Ajustement", quantity: "", amount: total - sum });
  }
  return items;
}

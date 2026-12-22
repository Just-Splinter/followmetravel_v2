// Ce qui est réellement réservable pour un départ et un groupe
// (docs/parcours-reservation.md §3–4) : combinaisons de chambres qui logent
// exactement le groupe, stock des contingents, prix par personne et total
// recalculés avec les règles de prix existantes (pricing.ts, omra.ts).
// Fonctions pures : GET stay-options, POST prereservations et l'offre de
// l'équipe les partagent.

import { ACTIVE_STATUSES } from "../finance/finance.service";
import { reservationTravel } from "../finance/schedule";
import { formuleMode, formuleNights, tripNightsOf } from "../reservations/formules";
import { OMRA_ROOM_CAPACITY, OMRA_ROOM_KEYS, omraProgram, omraServerPrice, type OmraData, type OmraRoomKey } from "../reservations/omra";
import { categoryRoomTypes, closedFormulesOf, computeServerPrice, groupPrice, isInfantColumn, lineRoomPax, normLabel, packageExtras, parsePrice, type CategoryRoomType, type PackageData, type SupplementLine, departureLabel, withSeasonSupplements } from "../reservations/pricing";
import { travelPeriod } from "../reservations/travel-dates";
import { hasTariffs, soldPackage } from "../reservations/tariffs";
import type { HotelMedia, HotelPhoto } from "./hotel-media";

export const LIMITS = { adults: 20, children: 10, age: 17 };
/** Combinaisons proposées par hôtel au plus (les moins de chambres, puis les moins chères). */
export const MAX_OPTIONS = 6;
/** Enfants au tarif enfant et bébés partagent une chambre : deux au plus par chambre. */
export const MAX_SHARING_PER_ROOM = 2;
/**
 * Chambre familiale sur devis (décision du gérant, 20/12 puis 22/12/2026) : dès deux enfants, elle
 * remplace les répartitions chiffrées sur chaque carte (trop de combinaisons possibles) ; pas de
 * prix, l'équipe le met dans son offre. Un seul enfant ou moins : les chambres à prix sont proposées.
 */
export const FAMILY_ROOM_KEY = "famille";
export const FAMILY_ROOM_LABEL = "Chambre familiale";
export const FAMILY_ROOM_MIN_CHILDREN = 2;
/** Omra : le tarif enfant (childPrice) vaut jusqu'à 11 ans révolus ; au-delà, une place adulte. */
export const OMRA_CHILD_MAX_AGE = 11;

type Hotel = NonNullable<NonNullable<PackageData["hotelCategories"]>[number]["hotels"]>[number];
type Category = NonNullable<PackageData["hotelCategories"]>[number];
export type Pkg = PackageData & OmraData & { title?: string };
type Row = { id: string; data: Record<string, unknown>; created_at: Date };

/* ── Départs ─────────────────────────────────────────────────────────── */

export interface DepartureInfo {
  id: string | null;
  date: string;
  to: string;
  /** Saisie d'origine (JJ/MM) des voyages : clé du supplément de départ. */
  from: string;
  toRaw: string;
  supplement: number;
  capacity: number | null;
  closed: boolean;
  guaranteed: boolean;
  stays: { city: string; nights: number }[];
  /** Formules non proposées sur ce départ (période tarifaire) : pas de carte d'hôtel pour elles. */
  closedFormules?: string[];
  /** Voyage à périodes et aucune période ne couvre ce départ : pas en vente (`closed` aussi). */
  withoutTariff?: boolean;
  /** Libellé du départ (« Haute saison · Noël »), enregistré sur le dossier pour le devis. */
  label?: string;
}

/** Départs du voyage ou du programme Omra, année résolue au jour de l'agence `today`. */
export function departuresOf(pkg: Pkg, today: string): DepartureInfo[] {
  if (pkg.kind === "omra") {
    return omraProgram(pkg).departures.map((d) => ({ id: d.id, date: d.start, to: d.end, from: d.start, toRaw: d.end, supplement: 0, capacity: d.capacity, closed: d.closed, guaranteed: d.guaranteed, stays: d.stays }));
  }
  const ref = new Date(`${today}T00:00:00Z`);
  return (pkg.departureDates || []).flatMap((d) => {
    const period = travelPeriod(d.from, d.to, ref);
    if (!period) return [];
    const capacity = Number(d.capacity) > 0 ? Number(d.capacity) : null;
    // Voyage à périodes : supplément, libellé et packages fermés viennent de la période ; sans période, pas de vente.
    const sold = soldPackage(pkg, d);
    const dep = sold?.departure ?? d;
    const withoutTariff = hasTariffs(pkg) && !sold;
    return [{ id: d.id != null ? String(d.id) : null, date: period.travelStart, to: period.travelEnd, from: String(d.from ?? ""), toRaw: String(d.to ?? d.from ?? ""), supplement: Number(dep.supplement) || 0, capacity, closed: !!d.closed || withoutTariff, withoutTariff, guaranteed: !!d.guaranteed, stays: [], label: departureLabel(dep), closedFormules: closedFormulesOf(dep) }];
  });
}

/**
 * Le voyage tel que vendu pour ce départ (tarifs par période, tariffs.ts) : à passer aux
 * cartes d'hôtel et au calcul du prix. Ancien modèle : le voyage inchangé. Départ sans
 * tarif : aucun package (rien à vendre).
 */
export function packageForDeparture(pkg: Pkg, dep: Pick<DepartureInfo, "id" | "from" | "toRaw">): Pkg {
  if (!hasTariffs(pkg)) return pkg;
  const list = pkg.departureDates || [];
  const raw = list.find((d) => dep.id !== null && d.id != null && String(d.id) === dep.id)
    ?? list.find((d) => String(d.from ?? "") === dep.from && String(d.to ?? d.from ?? "") === dep.toRaw)
    ?? list.find((d) => String(d.from ?? "") === dep.from);
  return soldPackage(pkg, raw)?.pkg ?? { ...pkg, hotelCategories: [] };
}

export const departureOn = (pkg: Pkg, date: string, today: string) => departuresOf(pkg, today).find((d) => d.date === date) ?? null;

/* ── Dossiers actifs : places vendues et chambres tenues ─────────────── */

const onDeparture = (rows: Row[], travelStart: string) =>
  rows.filter((r) => ACTIVE_STATUSES.includes(String(r.data.status ?? "pending")) && reservationTravel(r.data, r.created_at)?.travelStart === travelStart);

export const soldPax = (rows: Row[], travelStart: string) => onDeparture(rows, travelStart).reduce((s, r) => s + (Number(r.data.totalPax) || 0), 0);

const hotelRef = (h: { hotelId?: unknown; name?: unknown }) => (h.hotelId ? String(h.hotelId) : `nom:${normLabel(h.name)}`);
export const holdKey = (h: { hotelId?: unknown; name?: unknown }, type: string) => `${hotelRef(h)}|${normLabel(type)}`;

function parseList<T>(raw: unknown): T[] {
  try {
    const v = typeof raw === "string" ? JSON.parse(raw) : raw;
    return Array.isArray(v) ? (v as T[]) : [];
  } catch {
    return [];
  }
}

/**
 * Chambres tenues sur un départ, par hôtel et type : anciens et nouveaux
 * dossiers actifs, même format `hotels[].rooms[]`. `exceptId` : le dossier
 * dont on recalcule l'offre (ses propres chambres ne comptent pas contre lui).
 */
export function heldRooms(rows: Row[], travelStart: string, exceptId?: string): Map<string, number> {
  const held = new Map<string, number>();
  for (const r of onDeparture(rows, travelStart)) {
    if (r.id === exceptId) continue;
    for (const h of parseList<{ hotelId?: string; name?: string; rooms?: { type?: string; qty?: unknown }[] }>(r.data.hotels)) {
      for (const line of h?.rooms || []) {
        const qty = Number(line?.qty) || 0;
        if (qty > 0 && line.type) held.set(holdKey(h, line.type), (held.get(holdKey(h, line.type)) ?? 0) + qty);
      }
    }
  }
  return held;
}

/* ── Groupe ──────────────────────────────────────────────────────────── */

/** « 4,9 » ou [4, 9] → âges entiers (0–17) ; null si invalide. */
export function parseAges(raw: unknown): number[] | null {
  if (raw === undefined || raw === null || raw === "") return [];
  const list = Array.isArray(raw) ? raw : String(raw).split(",");
  const ages = list.map((v) => (String(v).trim() === "" ? NaN : Number(v)));
  if (ages.length > LIMITS.children || ages.some((a) => !Number.isInteger(a) || a < 0 || a > LIMITS.age)) return null;
  return ages;
}

export interface ChildPlacement {
  age: number;
  /** Tranche tarifaire : libellé de la colonne enfant, « bébé » ou « adulte ». */
  band: string;
}

/** Un enfant de cet âge occupe-t-il un lit ? (règle de l'agence `childBedFromAge` ; 0 = pas de règle) */
export const needsBed = (age: number, bedFromAge = 0) => bedFromAge > 0 && age >= bedFromAge;

/**
 * Tranche de chaque enfant : bébé (moins de `infantMaxAge` ans), colonne enfant du voyage qui
 * couvre son âge, sinon adulte. À partir de `bedFromAge` ans (voyages, pas l'Omra), l'enfant
 * occupe un lit : il compte comme un adulte, même si une colonne enfant couvre son âge.
 */
export function childBands(pkg: Pkg, ages: number[], infantMaxAge: number, bedFromAge = 0): ChildPlacement[] {
  if (pkg.kind === "omra") {
    const childPrice = Number(pkg.childPrice) > 0;
    return ages.map((age) => ({ age, band: age < infantMaxAge ? "bébé" : childPrice && age <= OMRA_CHILD_MAX_AGE ? "enfant" : "adulte" }));
  }
  const bands = (pkg.hotelCategories || []).flatMap((c) => categoryRoomTypes(c).filter((t) => t.band && !isInfantColumn(t.label)));
  return ages.map((age) => {
    if (age < infantMaxAge) return { age, band: "bébé" };
    if (needsBed(age, bedFromAge)) return { age, band: "adulte" };
    // Plus jeune que l'âge du lit, sans colonne : dans le lit des parents, gratuit (20/12).
    return { age, band: narrowestBand(bands, age)?.label ?? (bedFromAge > 0 ? "enfant" : "adulte") };
  });
}

/** Colonne enfant qui couvre cet âge : la tranche la plus étroite (« -5 ans » avant « -12 ans » pour 3 ans). */
export function narrowestBand<T extends { band: { min: number; max: number } | null }>(types: T[], age: number): T | undefined {
  return types
    .filter((t) => t.band && age >= t.band.min && age <= t.band.max)
    .sort((a, b) => a.band!.max - a.band!.min - (b.band!.max - b.band!.min))[0];
}

/* ── Combinaisons de chambres ────────────────────────────────────────── */

export interface BedType {
  type: string;
  capacity: number;
}
export type Combination = Map<string, number>;

/** Toutes les combinaisons de chambres qui logent exactement `occupants` personnes, chaque lit occupé. */
export function exactCombinations(occupants: number, types: BedType[]): Combination[] {
  const sorted = [...types].filter((t) => t.capacity > 0).sort((a, b) => b.capacity - a.capacity);
  const out: Combination[] = [];
  const walk = (i: number, left: number, acc: [string, number][]) => {
    if (left === 0) {
      out.push(new Map(acc));
      return;
    }
    if (i >= sorted.length) return;
    const t = sorted[i];
    for (let n = Math.floor(left / t.capacity); n >= 0; n--) walk(i + 1, left - n * t.capacity, n ? [...acc, [t.type, n]] : acc);
  };
  if (occupants > 0) walk(0, occupants, []);
  return out;
}

const roomsCount = (c: Combination) => [...c.values()].reduce((a, b) => a + b, 0);

/** Clé stable d'une combinaison : « Double:1|Single:1 » (grandes chambres d'abord). */
export function optionKey(c: Combination, types: BedType[]): string {
  const cap = (t: string) => types.find((x) => x.type === t)?.capacity ?? 0;
  return [...c.entries()]
    .filter(([, q]) => q > 0)
    .sort((a, b) => cap(b[0]) - cap(a[0]) || a[0].localeCompare(b[0]))
    .map(([t, q]) => `${t}:${q}`)
    .join("|");
}

/** « Double:1|Single:1 » → combinaison ; null si la clé est mal formée. */
export function parseOptionKey(key: unknown): Combination | null {
  const s = String(key ?? "").trim();
  if (!s || s.length > 200) return null;
  const out: Combination = new Map();
  for (const part of s.split("|")) {
    const m = /^([^:|]{1,40}):(\d{1,2})$/.exec(part);
    if (!m || Number(m[2]) < 1 || out.has(m[1])) return null;
    out.set(m[1], Number(m[2]));
  }
  return out;
}

/**
 * Combinaisons affichées : au plus une chambre single (sauf personne seule), plus « chacun sa
 * chambre » (que des singles : 2 amis qui ne partagent pas) ; tout s'il n'y a rien d'autre.
 * Les moins de chambres puis les moins chères ; « chacun sa chambre » reste dans la liste.
 */
export function selectOptions<T extends { combination: Combination; total: number }>(options: T[], singles: (c: Combination) => number, occupants: number): T[] {
  // Que des singles, une par adulte (jamais un enfant seul dans sa chambre).
  const allSingles = (c: Combination) => occupants >= 2 && singles(c) === roomsCount(c) && roomsCount(c) <= occupants;
  const preferred = options.filter((o) => occupants < 2 || singles(o.combination) <= 1 || allSingles(o.combination));
  const sorted = (preferred.length ? preferred : options).sort((a, b) => roomsCount(a.combination) - roomsCount(b.combination) || a.total - b.total);
  const kept = sorted.slice(0, MAX_OPTIONS);
  const own = sorted.find((o) => allSingles(o.combination));
  if (own && !kept.includes(own)) kept[kept.length - 1] = own;
  return kept;
}

/* ── Voyage : cartes d'hôtel ─────────────────────────────────────────── */

export interface RoomLine {
  /** Libellé de la colonne de prix (clé de la combinaison et du stock). */
  type: string;
  qty: number;
  capacity: number;
  /** Nom affiché au client (« Double » pour la colonne « DBL / pers. »). */
  label: string;
  /** Lits d'appoint de ces chambres occupés par un enfant (dans la Triple, ou ajoutés à la Double). */
  childBeds?: number;
}

/**
 * Détail du prix d'une option (récapitulatif du site) : voyageurs au prix de la chambre, lits
 * d'appoint au prix de la chambre, colonnes enfant, bébés, enfants gratuits. La somme des `total`
 * fait le prix des chambres (sans supplément de saison ni de départ).
 */
export interface PriceLine {
  kind: "room" | "extraBed" | "child" | "infant" | "free";
  /** Chambre (« Double ») ou colonne enfant (« -5 Ans ») ; vide pour un bébé au tarif agence ou un enfant gratuit. */
  label: string;
  persons: number;
  unit: number;
  total: number;
}

export interface StayOption {
  key: string;
  breakdown: PriceLine[];
  rooms: RoomLine[];
  onRequest: boolean;
  perPerson: number;
  total: number;
  /** Interne : combinaison, épuisement d'un contingent bloquant, hébergement à enregistrer. */
  combination: Combination;
  blocked: boolean;
  hotels: { hotelId: string | null; name: string; rooms: { type: string; qty: number; childBeds?: number; extraBeds?: number; extraBedsRoomPrice?: number }[]; subtotal: number; pax: number; seasonSupplement?: number }[];
  pax: number;
  departureSupplement: number;
}

export interface HotelCard {
  hotelId: string;
  name: string;
  city: string;
  stars: number | null;
  nights: number;
  /** Couverture de l'hôtel du catalogue (première photo de sa galerie). */
  photo: string | null;
  /** Galerie de l'hôtel, couverture comprise (vide pour un circuit de plusieurs hôtels : la couverture suffit). */
  photos: HotelPhoto[];
  /** Interne : photo et description par type canonique (séjour ; un circuit change d'hôtel à chaque étape). */
  roomMedia: HotelMedia["rooms"];
  formula: string;
  /** Chambre familiale sur devis (FAMILY_ROOM_KEY) : dès deux enfants, à la place des options à prix. */
  familyRoom: boolean;
  /** Circuit : étapes dans l'ordre, avec la couverture et les étoiles de chaque hôtel (carrousel de la carte). */
  itinerary: { name: string; city: string; nights: number; stars: number | null; photo: string | null }[];
  options: StayOption[];
  category: string;
  mode: "sejour" | "circuit";
}

export interface TripContext {
  pkg: Pkg;
  departure: DepartureInfo;
  adults: number;
  ages: number[];
  infantMaxAge: number;
  infantPrice: number;
  /** Âge à partir duquel un enfant occupe un lit (Agency.childBedFromAge) ; absent ou 0 : pas de règle. */
  childBedFromAge?: number;
  held: Map<string, number>;
  /** Photos des hôtels du catalogue, par id (BookingRepo.hotelMedia). */
  media?: Map<string, HotelMedia>;
  /** Chambre familiale sur devis proposée dès deux enfants (Agency.familySuiteOnRequest). */
  familyRoom?: boolean;
}

const priced = (h: Hotel, colIdx: number) => parsePrice(h.cols?.[colIdx]) > 0;

/** Identifiants des cartes : hôtel du catalogue, rendu unique quand il figure dans plusieurs formules. */
function cardIds(pkg: Pkg): Map<string, string> {
  const ids = new Map<string, string>();
  const seen = new Map<string, number>();
  (pkg.hotelCategories || []).forEach((c, ci) => {
    if (formuleMode(c, tripNightsOf(pkg)) === "circuit") return;
    (c.hotels || []).forEach((h, hi) => {
      const base = h.hotelId ? String(h.hotelId) : `h${ci}-${hi}`;
      seen.set(base, (seen.get(base) ?? 0) + 1);
      ids.set(`${ci}:${hi}`, base);
    });
  });
  for (const [k, base] of ids) if ((seen.get(base) ?? 0) > 1) ids.set(k, `${base}@${k.split(":")[0]}`);
  return ids;
}

/**
 * Unités de prix d'une chambre : 1 pour une colonne au prix de la chambre (Double, Twin…), sa
 * capacité pour une colonne au prix par personne (« DBL / pers. » : 2). Les lignes enregistrées,
 * le stock et les contingents restent dans l'unité de la colonne, comme les anciens dossiers.
 */
const unitsPerRoom = (t: CategoryRoomType | undefined) => (t && t.beds ? t.beds / (t.paxPerRoom || 1) : 1);

/** Contingent par départ : chambres demandées au-delà du disponible → bloqué (contingent bloquant) ou sur demande. */
function stockOf(c: Combination, stages: Hotel[], types: CategoryRoomType[], held: Map<string, number>) {
  let blocked = false;
  let onRequest = false;
  for (const stage of stages) {
    for (const [type, qty] of c) {
      const t = types.find((x) => x.label === type);
      const quota = t ? Number(stage.allotment?.[t.colIdx]) || 0 : 0;
      if (quota <= 0) continue;
      if ((held.get(holdKey(stage, type)) ?? 0) + qty * unitsPerRoom(t) > quota) {
        if (stage.blockWhenFull) blocked = true;
        else onRequest = true;
      }
    }
  }
  return { blocked, onRequest };
}

/**
 * Sous-total d'une étape : prix de la colonne × quantité × voyageurs par unité (règle de
 * computeServerPrice). Circuit : tout le prix de la formule sur la première étape, 0 ensuite.
 */
const stageSubtotal = (stages: Hotel[], index: number, lines: { type: string; qty: number; childBeds?: number; extraBedsRoomPrice?: number }[], types: CategoryRoomType[]) =>
  index > 0
    ? 0
    : lines.reduce((sum, l) => {
        const t = types.find((x) => x.label === l.type);
        return t ? sum + groupPrice(stages, t.colIdx) * lineRoomPax(l, t.paxPerRoom) : sum;
      }, 0);

/**
 * Lits d'appoint d'une combinaison, quand il manque des chambres pour un lit d'appoint chacun : un
 * lit par chambre peut accueillir un enfant qui a son lit, au tarif de sa colonne enfant. Une
 * Triple garde deux adultes (son 3e lit pour l'enfant) ; une Double peut n'avoir qu'un adulte
 * (1 adulte + 1 enfant), au plus un lit d'appoint, en gardant toujours un adulte par chambre. Rend
 * le nombre d'enfants placés par type de chambre, dans l'ordre des chambres les plus grandes.
 */
function extraBedsFor(c: Combination, bedTypes: BedType[], kids: number): Map<string, number> {
  const out = new Map<string, number>();
  let left = kids;
  for (const t of [...bedTypes].sort((a, b) => b.capacity - a.capacity)) {
    // Triple et plus : un lit après deux adultes (capacité − 2). Double : un lit après un adulte.
    const slots = t.capacity >= 3 ? t.capacity - 2 : t.capacity - 1;
    if (left <= 0 || slots < 1) continue;
    const n = Math.min(left, (c.get(t.type) ?? 0) * slots);
    if (n > 0) out.set(t.type, n);
    left -= n;
  }
  return out;
}

/**
 * Lits d'appoint ajoutés à la chambre des parents (décision du gérant du 20/12/2026 : « Double +
 * lit enfant », pas de Triple) : un lit par chambre de deux lits ou plus, les plus petites
 * chambres d'abord. Rend, par type de chambre, la colonne enfant tarifée de chaque enfant placé
 * (null : pas de colonne pour son âge, prix par personne de la chambre) ; null si la combinaison
 * n'a pas assez de chambres pour tous.
 */
function addedBedsFor(c: Combination, bedTypes: BedType[], kids: (string | null)[]): Map<string, (string | null)[]> | null {
  const out = new Map<string, (string | null)[]>();
  let placed = 0;
  for (const t of [...bedTypes].sort((a, b) => a.capacity - b.capacity)) {
    if (t.capacity < 2 || placed >= kids.length) continue;
    const n = Math.min(kids.length - placed, c.get(t.type) ?? 0);
    if (n > 0) out.set(t.type, kids.slice(placed, placed + n));
    placed += n;
  }
  return placed >= kids.length ? out : null;
}

/** Lits d'appoint d'un type de chambre : `childBeds` (dans un lit de la Triple), `extraBeds` (ajoutés), dont `extraBedsRoomPrice` au prix de la chambre. */
type RoomExtras = { childBeds?: number; extraBeds?: number; extraBedsRoomPrice?: number };

function cardOptions(ctx: TripContext, category: Category, stages: Hotel[]): StayOption[] {
  const types = categoryRoomTypes(category);
  // Circuit : un type de chambre est proposé si la formule a un prix pour lui (pas étape par étape).
  const beds = types.filter((t) => t.beds && groupPrice(stages, t.colIdx) > 0);
  const bedTypes: BedType[] = beds.map((t) => ({ type: t.label, capacity: t.beds! }));
  const bandFor = (age: number) => narrowestBand(types.filter((t) => groupPrice(stages, t.colIdx) > 0 && !isInfantColumn(t.label)), age);
  // Colonne bébé tarifée sur ce voyage (« bebe » 1 200) : prix du bébé ; sinon le tarif de l'agence.
  const infantCol = types.find((t) => !t.beds && isInfantColumn(t.label) && groupPrice(stages, t.colIdx) > 0);
  let infants = 0;
  let asAdults = 0;
  // Plus jeune que l'âge du lit et sans colonne enfant dans cette formule : lit des parents, gratuit (20/12).
  let free = 0;
  const banded = new Map<string, number>();
  // Enfants qui ont leur lit : colonne enfant tarifée pour leur âge (« ENF 5-11 ans »), sinon null.
  const bedKids: (string | null)[] = [];
  for (const age of ctx.ages) {
    if (age < ctx.infantMaxAge) infants++;
    else if (needsBed(age, ctx.childBedFromAge)) bedKids.push(bandFor(age)?.label ?? null);
    else {
      const band = bandFor(age);
      if (band) banded.set(band.label, (banded.get(band.label) ?? 0) + 1);
      else if ((ctx.childBedFromAge ?? 0) > 0) free++;
      else asAdults++;
    }
  }
  const bandedCount = [...banded.values()].reduce((a, b) => a + b, 0);
  const sharing = infants + bandedCount + free;
  const paying = ctx.adults + asAdults + bedKids.length + bandedCount;

  const priceOption = (c: Combination, extras: Map<string, RoomExtras>, kidLines: Map<string, number>): StayOption | null => {
    const childLines = infantCol && infants ? new Map([...kidLines, [infantCol.label, infants]]) : kidLines;
    const extrasOf = (type: string) => {
      const e = extras.get(type) ?? {};
      return { ...(e.childBeds ? { childBeds: e.childBeds } : {}), ...(e.extraBeds ? { extraBeds: e.extraBeds } : {}), ...(e.extraBedsRoomPrice ? { extraBedsRoomPrice: e.extraBedsRoomPrice } : {}) };
    };
    // Lignes dans l'unité de la colonne (prix, stock, dossier) : 1 chambre « DBL / pers. » = 2 unités.
    const lines = [
      ...[...c.entries()].map(([type, qty]) => ({ type, qty: qty * unitsPerRoom(types.find((x) => x.label === type)), ...extrasOf(type) })),
      ...[...childLines.entries()].map(([type, qty]) => ({ type, qty })),
    ];
    const body = { hotels: stages.map((h) => ({ hotelId: h.hotelId, name: h.name, rooms: lines })), category: category.label, totalPax: paying, dateFrom: ctx.departure.from, dateTo: ctx.departure.toRaw, supplements: [] };
    const price = computeServerPrice(ctx.pkg, body);
    if (!price.verified || price.total === null) return null;
    const total = price.total + (infantCol ? 0 : infants * ctx.infantPrice);
    const stock = stockOf(c, stages, types, ctx.held);
    const breakdown: PriceLine[] = [];
    for (const raw of lines) {
      const l = raw as { type: string; qty: number; childBeds?: number; extraBedsRoomPrice?: number };
      const t = types.find((x) => x.label === l.type);
      if (!t) continue;
      const unit = groupPrice(stages, t.colIdx);
      if (t.beds) {
        const persons = lineRoomPax({ qty: l.qty, childBeds: l.childBeds }, t.paxPerRoom);
        if (persons > 0) breakdown.push({ kind: "room", label: t.display, persons, unit, total: unit * persons });
        const added = l.extraBedsRoomPrice ?? 0;
        if (added > 0) breakdown.push({ kind: "extraBed", label: t.display, persons: added, unit, total: unit * added });
      } else {
        breakdown.push({ kind: infantCol && t.label === infantCol.label ? "infant" : "child", label: t.label.trim(), persons: l.qty, unit, total: unit * l.qty });
      }
    }
    if (infants && !infantCol) breakdown.push({ kind: "infant", label: "", persons: infants, unit: ctx.infantPrice, total: infants * ctx.infantPrice });
    if (free) breakdown.push({ kind: "free", label: "", persons: free, unit: 0, total: 0 });
    // Affichage : lits d'appoint occupés par un enfant, dans la Triple ou ajoutés à la chambre.
    const shown = (type: string) => (extras.get(type)?.childBeds ?? 0) + (extras.get(type)?.extraBeds ?? 0);
    return {
      key: optionKey(c, bedTypes),
      breakdown,
      rooms: [...c.entries()].map(([type, qty]) => ({ type, qty, capacity: bedTypes.find((t) => t.type === type)!.capacity, label: types.find((x) => x.label === type)?.display ?? type, ...(shown(type) ? { childBeds: shown(type) } : {}) })),
      onRequest: stock.onRequest,
      blocked: stock.blocked,
      perPerson: paying ? Math.round(total / paying) : total,
      total,
      combination: c,
      // Sous-total au prix de la grille ; supplément de saison de l'hôtel à part (ligne du devis).
      hotels: withSeasonSupplements(stages.map((h, hi) => ({ hotelId: h.hotelId ? String(h.hotelId) : null, name: String(h.name ?? ""), rooms: lines, subtotal: stageSubtotal(stages, hi, lines, types), pax: paying })), price.hotelSupplements),
      pax: paying,
      departureSupplement: price.departureSupplement ?? 0,
    };
  };

  const out: StayOption[] = [];
  const fits = (c: Combination, sharers: number) => roomsCount(c) <= ctx.adults && roomsCount(c) * MAX_SHARING_PER_ROOM >= sharers;
  // 1. Enfant qui a son lit : lit d'appoint dans la chambre des parents (Double + lit enfant), au
  //    tarif de sa colonne enfant, sinon au prix par personne de la chambre.
  if (bedKids.length) {
    for (const c of exactCombinations(ctx.adults + asAdults, bedTypes)) {
      // Au moins un adulte par chambre ; enfants qui partagent et lits d'appoint : deux au plus par chambre.
      if (!fits(c, sharing + bedKids.length)) continue;
      const placed = addedBedsFor(c, bedTypes, bedKids);
      if (!placed) continue;
      const extras = new Map<string, RoomExtras>();
      const childLines = new Map(banded);
      for (const [type, kids] of placed) {
        extras.set(type, { extraBeds: kids.length, extraBedsRoomPrice: kids.filter((k) => !k).length });
        for (const k of kids) if (k) childLines.set(k, (childLines.get(k) ?? 0) + 1);
      }
      const o = priceOption(c, extras, childLines);
      if (o) out.push(o);
    }
    // Base trouvée (une chambre par enfant) : ces options suffisent, on n'ajoute que la famille.
    // Sinon (pas assez de chambres) on laisse aussi tourner la règle du 19/12 ci-dessous.
    const basePlaced = out.length > 0;
    // Répartition « famille » (ajoutée) : chaque enfant qui a une colonne enfant tarifée partage
    // une Double avec un seul adulte — adulte au tarif Double par personne, enfant au tarif de sa
    // colonne, 2e lit non facturé — les adultes restants allant en couples. Proposée seulement
    // quand les adultes restants sont en nombre pair (couples entiers, aucune chambre à un lit) et
    // sans bébé ni enfant qui partage un lit. Évite de serrer l'enfant sur un couple en laissant un
    // adulte seul : 3 adultes + 1 enfant → Double + Double, pas Double (+ lit enfant) + Single.
    const paidKids = bedKids.filter((k): k is string => !!k);
    const soloAdults = ctx.adults + asAdults - paidKids.length;
    const double = beds.filter((t) => t.beds === 2).sort((a, b) => groupPrice(stages, a.colIdx) - groupPrice(stages, b.colIdx))[0];
    if (paidKids.length === bedKids.length && !sharing && double && soloAdults >= 0 && soloAdults % 2 === 0) {
      const c: Combination = new Map([[double.label, paidKids.length + soloAdults / 2]]);
      const childLines = new Map(banded);
      for (const k of paidKids) childLines.set(k, (childLines.get(k) ?? 0) + 1);
      const o = fits(c, sharing) ? priceOption(c, new Map([[double.label, { childBeds: paidKids.length }]]), childLines) : null;
      if (o && !out.some((x) => x.key === o.key)) out.push(o);
    }
    if (basePlaced) return out;
  }
  // 2. Pas d'enfant qui a son lit, ou pas assez de chambres pour un lit d'appoint chacun (deux
  //    enfants de 5 ans ou plus avec deux parents…) : l'enfant prend un lit de la combinaison
  //    (règle du 19/12) — lit d'appoint d'une Triple au tarif enfant, sinon prix adulte.
  const bedBands = bedKids.filter((k): k is string => !!k);
  for (const c of exactCombinations(ctx.adults + asAdults + bedKids.length, bedTypes)) {
    // Au moins un adulte par chambre : jamais un enfant (ou un ado sans tarif enfant) seul.
    if (!fits(c, sharing)) continue;
    const extra = extraBedsFor(c, bedTypes, bedBands.length);
    const onExtra = new Map<string, number>();
    bedBands.slice(0, [...extra.values()].reduce((a, b) => a + b, 0)).forEach((label) => onExtra.set(label, (onExtra.get(label) ?? 0) + 1));
    const childLines = new Map(banded);
    for (const [label, n] of onExtra) childLines.set(label, (childLines.get(label) ?? 0) + n);
    const o = priceOption(c, new Map([...extra].map(([type, n]) => [type, { childBeds: n }])), childLines);
    if (o && !out.some((x) => x.key === o.key)) out.push(o);
  }
  return out;
}

/** Chambres d'une personne (1 lit) de la combinaison : d'après la capacité de la colonne, pas son nom (« Single », « SGL / pers. »). */
const singlesOf = (types: CategoryRoomType[]) => (c: Combination) =>
  [...c.entries()].filter(([t]) => types.find((x) => x.label === t)?.beds === 1 || normLabel(t) === "single").reduce((s, [, q]) => s + q, 0);

/**
 * Cartes d'hôtel du voyage pour ce départ et ce groupe. `all` : toutes les
 * combinaisons exactes, contingents bloquants compris (validation d'un choix).
 */
export function hotelCards(ctx: TripContext, all = false): HotelCard[] {
  const ids = cardIds(ctx.pkg);
  const cards: HotelCard[] = [];
  const closed = new Set((ctx.departure.closedFormules || []).map((f) => normLabel(f)));
  (ctx.pkg.hotelCategories || []).forEach((category, ci) => {
    // Formule fermée sur ce départ (période tarifaire) : ni proposée, ni acceptée à la validation.
    if (closed.has(normLabel(category.label))) return;
    const mode = formuleMode(category, tripNightsOf(ctx.pkg));
    const hotels = category.hotels || [];
    const groups = mode === "circuit" ? [{ id: `circuit-${ci}`, stages: hotels }] : hotels.map((h, hi) => ({ id: ids.get(`${ci}:${hi}`)!, stages: [h] }));
    for (const g of groups) {
      if (!g.stages.length) continue;
      const options = cardOptions(ctx, category, g.stages);
      // Dès deux enfants : côté client, uniquement la chambre familiale sur devis (22/12), sans
      // répartition chiffrée (l'équipe la chiffre dans son offre). `all` (validation d'un choix et
      // offre de l'équipe) garde toutes les combinaisons : l'équipe choisit des chambres précises à
      // proposer pour acceptation. Un seul enfant ou moins : les chambres à prix restent proposées.
      const familyRoom = !!ctx.familyRoom && ctx.ages.length >= FAMILY_ROOM_MIN_CHILDREN;
      const kept = all ? options : familyRoom ? [] : selectOptions(options.filter((o) => !o.blocked), singlesOf(categoryRoomTypes(category)), ctx.adults);
      if (!kept.length && !familyRoom) continue;
      const first = g.stages[0];
      const media = first.hotelId ? ctx.media?.get(String(first.hotelId)) : undefined;
      const single = mode !== "circuit" || g.stages.length === 1;
      cards.push({
        hotelId: g.id,
        name: mode === "circuit" ? String(category.label ?? "Circuit") : String(first.name ?? ""),
        city: String(first.city ?? ""),
        stars: Number(first.stars) || null,
        nights: mode === "circuit" ? formuleNights(category, tripNightsOf(ctx.pkg)) : Number(first.nights) || 0,
        photo: media?.photo ?? null,
        photos: single ? (media?.photos ?? []) : [],
        roomMedia: single ? (media?.rooms ?? {}) : {},
        formula: String(category.label ?? ""),
        itinerary: mode === "circuit"
          ? g.stages.map((h) => ({
              name: String(h.name ?? ""),
              city: String(h.city ?? ""),
              nights: Number(h.nights) || 0,
              stars: Number(h.stars) || null,
              photo: (h.hotelId ? ctx.media?.get(String(h.hotelId))?.photo : null) ?? null,
            }))
          : [],
        options: kept,
        familyRoom,
        category: String(category.label ?? ""),
        mode,
      });
    }
  });
  return cards;
}

/** Voyage tarifé par personne (aucune chambre tarifée) : une seule carte « package ». */
export function perPersonCard(ctx: TripContext, title: string): HotelCard | null {
  const infants = ctx.ages.filter((a) => a < ctx.infantMaxAge).length;
  const paying = ctx.adults + ctx.ages.length - infants;
  const price = computeServerPrice(ctx.pkg, { totalPax: paying, dateFrom: ctx.departure.from, dateTo: ctx.departure.toRaw, supplements: [] });
  if (!price.verified || price.total === null || !(Number(ctx.pkg.basePrice) > 0)) return null;
  const total = price.total + infants * ctx.infantPrice;
  return {
    hotelId: "package", name: title, city: "", stars: null, nights: 0, photo: null, photos: [], roomMedia: {}, formula: "", itinerary: [], category: "", mode: "sejour", familyRoom: false,
    options: [{ key: "pax", breakdown: [], rooms: [], onRequest: false, blocked: false, perPerson: paying ? Math.round(total / paying) : total, total, combination: new Map(), hotels: [], pax: paying, departureSupplement: price.departureSupplement ?? 0 }],
  };
}

export const hasPricedRooms = (pkg: Pkg) => (pkg.hotelCategories || []).some((c) => (c.hotels || []).some((h) => categoryRoomTypes(c).some((t) => priced(h, t.colIdx))));

/** Toutes les cartes du voyage (chambres, ou carte unique d'un voyage par personne). */
export function tripCards(ctx: TripContext, all = false): HotelCard[] {
  if (hasPricedRooms(ctx.pkg)) return hotelCards(ctx, all);
  const card = perPersonCard(ctx, String(ctx.pkg.title ?? "Voyage"));
  return card ? [card] : [];
}

/* ── Omra : réservation par place ────────────────────────────────────── */

export interface OmraPlace {
  type: OmraRoomKey;
  gender: "m" | "f";
  count: number;
}

export interface OmraChoice {
  formulaId: string;
  men: number;
  women: number;
  ages: number[];
  places: OmraPlace[];
  wholeRoom: boolean;
}

export function omraFormulas(pkg: Pkg, departure: DepartureInfo) {
  const stay = (city: string) => departure.stays.find((s) => s.city === city)?.nights ?? 0;
  return omraProgram(pkg).formulas
    .filter((f) => !f.closed && OMRA_ROOM_KEYS.some((k) => f.prices[k] > 0))
    .map((f) => ({
      formulaId: f.id,
      formula: f.name || "Omra",
      itinerary: [
        { name: f.makkah.name, city: "Makkah", nights: stay("makkah"), stars: f.makkah.stars },
        { name: f.madinah.name, city: "Madinah", nights: stay("madinah"), stars: f.madinah.stars },
      ].filter((s) => s.name || s.nights),
      fromPrice: Math.min(...OMRA_ROOM_KEYS.map((k) => f.prices[k]).filter((p) => p > 0)),
      prices: f.prices,
    }));
}

/** Pèlerins qui occupent une place (enfants au tarif enfant et bébés partagent celle d'un parent). */
export function omraPlacesNeeded(pkg: Pkg, men: number, women: number, ages: number[], infantMaxAge: number) {
  const bands = childBands(pkg, ages, infantMaxAge);
  return { beds: men + women + bands.filter((b) => b.band === "adulte").length, children: bands.filter((b) => b.band === "enfant").length, infants: bands.filter((b) => b.band === "bébé").length, bands };
}

/** « Chambre entière pour notre groupe » : proposée quand le groupe remplit exactement une chambre proposée. */
export const wholeRoomType = (prices: Record<OmraRoomKey, number>, beds: number): OmraRoomKey | null =>
  beds >= 2 ? (OMRA_ROOM_KEYS.find((k) => prices[k] > 0 && OMRA_ROOM_CAPACITY[k] === beds) ?? null) : null;

/**
 * Choix Omra validé et chiffré : places du même sexe (hommes, femmes,
 * enfants avec place), ou chambre entière du groupe (mixte) ; prix par
 * omraServerPrice (inchangé), enfants au tarif enfant, bébés au tarif agence.
 */
export function omraQuote(pkg: Pkg, departure: DepartureInfo, choice: OmraChoice, infant: { maxAge: number; price: number }):
  | { ok: true; total: number; pax: number; hotels: string; places: OmraPlace[]; wholeRoom: boolean; formula: string }
  | { ok: false; reason: string } {
  const formula = omraFormulas(pkg, departure).find((f) => f.formulaId === choice.formulaId);
  if (!formula) return { ok: false, reason: "Formule inconnue ou fermée." };
  const need = omraPlacesNeeded(pkg, choice.men, choice.women, choice.ages, infant.maxAge);
  if (!need.beds) return { ok: false, reason: "Au moins un pèlerin adulte." };
  const places = choice.places;
  const count = (g?: "m" | "f") => places.filter((p) => !g || p.gender === g).reduce((s, p) => s + p.count, 0);
  if (count() !== need.beds) return { ok: false, reason: `${need.beds} place(s) attendue(s), ${count()} choisie(s).` };
  if (places.some((p) => !(formula.prices[p.type] > 0))) return { ok: false, reason: "Type de place non proposé par cette formule." };
  if (choice.wholeRoom) {
    const type = wholeRoomType(formula.prices, need.beds);
    if (!type || places.some((p) => p.type !== type)) return { ok: false, reason: "Chambre entière : le groupe doit remplir exactement la chambre." };
  } else if (count("m") < choice.men || count("f") < choice.women) {
    return { ok: false, reason: "Places hommes et femmes : une par pèlerin du même sexe." };
  }
  const perType = new Map<OmraRoomKey, number>();
  for (const p of places) perType.set(p.type, (perType.get(p.type) ?? 0) + p.count);
  const rooms: { type: string; qty: number }[] = [...perType.entries()].map(([type, qty]) => ({ type, qty }));
  if (need.children) rooms.push({ type: "child", qty: need.children });
  const price = omraServerPrice(pkg, { hotels: [{ hotelId: choice.formulaId, rooms }], dateFrom: departure.date });
  if (!price.verified || price.total === null) return { ok: false, reason: price.reason ?? "Prix non vérifié." };
  return { ok: true, total: price.total + need.infants * infant.price, pax: need.beds + need.children + need.infants, hotels: price.hotels!, places, wholeRoom: choice.wholeRoom, formula: formula.formula };
}

/** Places Omra envoyées par le site → liste propre ; null si invalide. */
export function parsePlaces(raw: unknown): OmraPlace[] | null {
  if (!Array.isArray(raw) || !raw.length || raw.length > 20) return null;
  const out: OmraPlace[] = [];
  for (const p of raw as Record<string, unknown>[]) {
    const type = String(p?.type ?? "") as OmraRoomKey;
    const count = Number(p?.count);
    if (!OMRA_ROOM_KEYS.includes(type) || (p?.gender !== "m" && p?.gender !== "f") || !Number.isInteger(count) || count < 1 || count > LIMITS.adults) return null;
    out.push({ type, gender: p.gender, count });
  }
  return out;
}

/* ── Compléments par personne ────────────────────────────────────────── */

export interface SupplementDay {
  num: string;
  title: string;
  /** Activités de ce jour du programme (libellés). */
  activities: string[];
}

export interface SupplementOffer {
  id: string;
  key: string;
  label: string;
  pricePerPerson: number;
  mandatory: boolean;
  /** « activity » (Activités & Sorties) ou « fee » (frais d'une section : visa…). */
  kind: "activity" | "fee";
  /** Détail montré au client (éditeur du package) : texte, « ce qui est inclus », jours du programme liés. */
  description: string;
  includes: string[];
  days: SupplementDay[];
  /** Icône choisie au dashboard (« tabler:… » ou emoji), son dessin et sa couleur (affichés par le site, filtrés là-bas). */
  icon: string;
  iconData: unknown[] | null;
  iconColor: string;
}

type RawDay = { id?: unknown; num?: unknown; title?: unknown; activities?: { label?: unknown }[] };

/** Jours du programme liés au supplément (`dayIds`), dans l'ordre du programme. */
function linkedDays(pkg: Pkg, ids: unknown): SupplementDay[] {
  const wanted = new Set((Array.isArray(ids) ? ids : []).map((x) => String(x)));
  if (!wanted.size) return [];
  const days = Array.isArray((pkg as { days?: unknown }).days) ? ((pkg as { days: RawDay[] }).days) : [];
  return days
    .filter((d) => d && wanted.has(String(d.id)))
    .map((d) => ({
      num: String(d.num ?? "").trim(),
      title: String(d.title ?? "").trim(),
      activities: (Array.isArray(d.activities) ? d.activities : []).map((a) => String(a?.label ?? "").trim()).filter(Boolean),
    }));
}

/**
 * Compléments du voyage : activités (id stable : id de l'éditeur, sinon clé) puis frais des
 * sections (visa…, id = clé `frais-…`). Détail d'un frais : les éléments de sa section.
 */
export function supplementOffers(pkg: Pkg): SupplementOffer[] {
  return packageExtras(pkg).map((e) => {
    const raw = e.source;
    const fee = e.kind === "fee";
    const includes = fee
      ? (Array.isArray(raw.items) ? (raw.items as { text?: unknown }[]) : []).map((x) => String(x?.text ?? "").trim()).filter(Boolean)
      : (Array.isArray(raw.includes) ? (raw.includes as unknown[]) : []).map((x) => String(x ?? "").trim()).filter(Boolean);
    return {
      id: fee ? e.key : String(raw.id || e.key || ""),
      key: e.key,
      label: e.label,
      pricePerPerson: e.pricePerPax,
      mandatory: e.mandatory,
      kind: e.kind,
      description: fee ? "" : String(raw.description ?? "").trim(),
      includes,
      days: fee ? [] : linkedDays(pkg, raw.dayIds),
      icon: String(raw.icon ?? "").trim(),
      iconData: Array.isArray(raw.iconData) ? (raw.iconData as unknown[]).slice(0, 60) : null,
      iconColor: /^#[0-9a-f]{6}$/i.test(String(raw.iconColor ?? "")) ? String(raw.iconColor) : "",
    };
  }).filter((s) => s.id);
}

/**
 * Compléments choisis : `{ id, persons }`, 0 ≤ persons ≤ voyageurs ;
 * les obligatoires pour tous. Lignes au format des dossiers (SupplementLine).
 */
export function chosenSupplements(pkg: Pkg, raw: unknown, pax: number): SupplementLine[] | { error: string } {
  const offers = supplementOffers(pkg);
  const wanted = new Map<string, number>();
  for (const item of Array.isArray(raw) ? (raw as Record<string, unknown>[]) : []) {
    const offer = offers.find((o) => o.id === String(item?.id ?? ""));
    const persons = Number(item?.persons);
    if (!offer) return { error: `Complément inconnu : ${String(item?.id ?? "")}` };
    if (!Number.isInteger(persons) || persons < 0 || persons > pax) return { error: `${offer.label} : nombre de voyageurs entre 0 et ${pax}.` };
    wanted.set(offer.id, persons);
  }
  return offers
    .map((o) => ({ o, qty: o.mandatory ? pax : (wanted.get(o.id) ?? 0) }))
    .filter(({ qty }) => qty > 0)
    .map(({ o, qty }) => ({ key: o.key, label: o.label, qty, pricePerPax: o.pricePerPerson, price: o.pricePerPerson * qty }));
}


/**
 * Tarifs par période (décision du gérant du 08/12/2026, docs/tarifs-par-periode.md).
 *
 * Un voyage « à périodes » (`tariffPeriods` présent) ne porte plus de prix par défaut ni de
 * prix par départ : chaque période (nom, dates JJ/MM, supplément facultatif par personne)
 * dit quels packages (formules) sont proposés, quels hôtels de chaque package sont proposés
 * et à quels prix. Un départ prend tout de la période qui contient sa date de début ; si
 * plusieurs périodes la contiennent, la plus courte l'emporte (Noël dans « Toute l'année »).
 * Pas de période = départ non réservable (« sans tarif »).
 *
 * `soldPackage(pkg, departure)` renvoie le voyage « tel que vendu » ce jour-là, sous la forme
 * que tous les calculs existants savent lire (computeServerPrice, hotelCards, prix « dès »,
 * devis de l'app, assistant) : seuls les hôtels proposés, avec les prix de la période ; les
 * packages non proposés dans `closedFormules` du départ ; le supplément et le libellé de la
 * période sur le départ. Voyage sans `tariffPeriods` : inchangé (ancien modèle).
 *
 * Module sans dépendance (importé par pricing.ts). Miroir : src/services/tariffPeriods.js.
 */

export interface TariffHotel {
  open?: boolean;
  /** Même forme que `hotel.cols` : prix aux positions des chambres ; null = colonne non tarifaire gardée. */
  cols?: (string | number | null)[];
}
export interface TariffFormule {
  open?: boolean;
  /** Par hôtel de la formule (clé : tariffHotelKey). */
  hotels?: Record<string, TariffHotel>;
}
export interface TariffPeriod {
  id?: string;
  name?: string;
  from?: string;
  to?: string;
  /** Supplément par personne (vol de Noël…), en DH ; négatif = réduction. */
  supplement?: unknown;
  /** Voyage vendu au prix par personne (aucun prix par chambre) : le prix de la période, en DH. */
  pricePerPerson?: unknown;
  /** Par package / formule (clé : tariffFormuleKey). */
  formules?: Record<string, TariffFormule>;
}

interface CatLike { id?: unknown; label?: unknown; hotels?: HotelLike[] }
interface HotelLike { id?: unknown; hotelId?: unknown; name?: unknown; cols?: unknown[] }
interface DepLike { from?: unknown; closed?: unknown }

/** Clé d'un package dans une période : son id, sinon son libellé. */
export const tariffFormuleKey = (c: CatLike) => String(c?.id ?? c?.label ?? "");
/** Clé d'un hôtel d'un package : id de la ligne, sinon id du catalogue, sinon nom. */
export const tariffHotelKey = (h: HotelLike) => String(h?.id ?? h?.hotelId ?? h?.name ?? "");

/** Le voyage est-il tarifé par périodes ? (même vide : alors aucun départ n'est en vente). */
export const hasTariffs = (pkg: unknown): boolean => Array.isArray((pkg as { tariffPeriods?: unknown })?.tariffPeriods);

const DAYS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

/** Jour de l'année (1–365, 29/02 compté comme 28/02) d'un « JJ/MM » ; null si invalide. */
export function dayOfYear(ddmm: unknown): number | null {
  const m = /^(\d{1,2})\/(\d{1,2})$/.exec(String(ddmm ?? "").trim());
  if (!m) return null;
  const day = Number(m[1]);
  const month = Number(m[2]);
  if (month < 1 || month > 12 || day < 1 || day > (month === 2 ? 29 : DAYS[month - 1])) return null;
  return DAYS.slice(0, month - 1).reduce((a, b) => a + b, 0) + Math.min(day, DAYS[month - 1]);
}

/** Nombre de jours couverts par la période (bornes comprises, à cheval sur l'année possible) ; null si dates invalides. */
export function periodLength(p: TariffPeriod): number | null {
  const a = dayOfYear(p?.from);
  const b = dayOfYear(p?.to);
  if (a === null || b === null) return null;
  return a <= b ? b - a + 1 : 365 - a + 1 + b;
}

/** Le « JJ/MM » tombe-t-il dans la période ? */
export function inTariffPeriod(ddmm: unknown, p: TariffPeriod): boolean {
  const k = dayOfYear(ddmm);
  const a = dayOfYear(p?.from);
  const b = dayOfYear(p?.to);
  if (k === null || a === null || b === null) return false;
  return a <= b ? k >= a && k <= b : k >= a || k <= b;
}

/** Période d'une date de début : la plus courte qui la contient (à égalité, la première de la liste). */
export function tariffPeriodFor(pkg: { tariffPeriods?: unknown }, ddmm: unknown): TariffPeriod | null {
  const list = Array.isArray(pkg?.tariffPeriods) ? (pkg.tariffPeriods as TariffPeriod[]) : [];
  let best: TariffPeriod | null = null;
  let bestLen = Infinity;
  for (const p of list) {
    if (!inTariffPeriod(ddmm, p)) continue;
    const len = periodLength(p) ?? Infinity;
    if (len < bestLen) {
      best = p;
      bestLen = len;
    }
  }
  return best;
}

/** Le départ est-il en vente ? (pas fermé à la main, et une période le couvre si le voyage est à périodes). */
export const isSellable = (pkg: unknown, d: DepLike | null | undefined) =>
  !!d && !d.closed && (!hasTariffs(pkg) || !!tariffPeriodFor(pkg as { tariffPeriods?: unknown }, d.from));

/** Le départ est-il « sans tarif » (voyage à périodes, aucune période ne le couvre) ? */
export const isWithoutTariff = (pkg: unknown, d: DepLike | null | undefined) =>
  hasTariffs(pkg) && !tariffPeriodFor(pkg as { tariffPeriods?: unknown }, d?.from);

/** Prix d'une ligne d'hôtel pour la période : les positions tarifaires de la période, le reste de la ligne d'origine. */
function mergeCols(base: unknown[] | undefined, own: TariffHotel["cols"]): unknown[] {
  const out = Array.isArray(base) ? [...base] : [];
  (own || []).forEach((v, i) => {
    if (v !== null && v !== undefined) out[i] = v;
  });
  return out;
}

/** Supplément par personne de la période (0 si vide). */
export const periodSupplement = (p: TariffPeriod | null | undefined) => {
  const n = Number(p?.supplement);
  return Number.isFinite(n) ? Math.round(n) : 0;
};

/**
 * Le voyage tel que vendu pour ce départ. Ancien modèle (pas de `tariffPeriods`) : le voyage et
 * le départ inchangés. Voyage à périodes : null si le départ est absent ou sans tarif ; sinon un
 * voyage sans `tariffPeriods` (forme de l'ancien modèle, déjà calculée) dont le départ porte le
 * supplément, le libellé et les packages fermés de la période.
 */
export function soldPackage<P extends { tariffPeriods?: unknown; hotelCategories?: CatLike[]; departureDates?: D[] }, D extends DepLike>(
  pkg: P,
  departure: D | null | undefined,
): { pkg: P; departure: D | null; period: TariffPeriod | null } | null {
  if (!hasTariffs(pkg)) return { pkg, departure: departure ?? null, period: null };
  if (!departure) return null;
  const period = tariffPeriodFor(pkg, departure.from);
  if (!period) return null;
  const closed: string[] = [];
  const hotelCategories = (pkg.hotelCategories || []).map((c) => {
    const f = period.formules?.[tariffFormuleKey(c)];
    if (!f?.open) {
      closed.push(String(c.label ?? ""));
      return { ...c, hotels: [] };
    }
    const hotels = (c.hotels || [])
      .filter((h) => f.hotels?.[tariffHotelKey(h)]?.open)
      .map((h) => ({ ...h, cols: mergeCols(h.cols, f.hotels![tariffHotelKey(h)].cols) }));
    return { ...c, hotels };
  });
  const sold = {
    ...departure,
    supplement: periodSupplement(period),
    label: String(period.name ?? "").trim(),
    hotelSupplements: [],
    closedFormules: closed,
  } as D;
  const perPerson = Number(period.pricePerPerson);
  const next = {
    ...pkg,
    ...(Number.isFinite(perPerson) && perPerson > 0 ? { basePrice: perPerson } : {}),
    hotelCategories,
    departureDates: (pkg.departureDates || []).map((d) => (d === departure ? sold : d)),
  } as P;
  delete (next as { tariffPeriods?: unknown }).tariffPeriods;
  return { pkg: next, departure: sold, period };
}

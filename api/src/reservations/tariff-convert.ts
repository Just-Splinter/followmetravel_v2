/**
 * Passage d'un voyage de l'ancien modèle (prix par défaut des hôtels + écarts et supplément par
 * départ) aux tarifs par période (tariffs.ts, docs/tarifs-par-periode.md), sans changer un prix :
 *
 * - une période « Toute l'année » (01/01 → 31/12) avec les prix actuels des hôtels, tous les
 *   packages et tous les hôtels proposés ;
 * - pour chaque suite de départs qui avaient un traitement à part (écarts par hôtel, supplément,
 *   libellé, packages fermés), une période courte (de la date du premier à celle du dernier) avec
 *   les prix réels de ces départs ; plus courte, elle l'emporte sur « Toute l'année ».
 *
 * `verifyConversion` recalcule, pour chaque départ, package, hôtel (ou circuit) et type de chambre,
 * le prix serveur d'une réservation avant et après : la conversion n'est appliquée que si tout
 * est identique (script cli/convert-tariffs.ts).
 */
import { formuleMode, tripNightsOf } from "./formules";
import {
  categoryHasPricedRooms,
  categoryRoomTypes,
  closedFormulesOf,
  computeServerPrice,
  departureFromPrice,
  groupPrice,
  hotelRoomSupplement,
  parsePrice,
  type Departure,
  type PackageData,
} from "./pricing";
import { hasTariffs, tariffFormuleKey, tariffHotelKey, type TariffFormule, type TariffPeriod } from "./tariffs";
import { nextOccurrence } from "./travel-dates";

type Cat = NonNullable<PackageData["hotelCategories"]>[number];
type Hotel = NonNullable<Cat["hotels"]>[number];

/** Le départ avait-il un traitement à part (écart, supplément, libellé, package fermé) ? */
function signature(d: Departure): string {
  const rates = (Array.isArray(d.hotelSupplements) ? d.hotelSupplements : [])
    .map((s) => ({ c: String(s?.category ?? ""), h: String(s?.hotelId ?? s?.name ?? ""), r: Object.entries(s?.rooms || {}).filter(([, v]) => Number(v)).sort() }))
    .filter((s) => s.r.length)
    .sort((a, b) => `${a.c}|${a.h}`.localeCompare(`${b.c}|${b.h}`));
  const supp = Number(d.supplement) || 0;
  const label = String(d.label ?? "").trim();
  const closed = closedFormulesOf(d).sort();
  if (!rates.length && !supp && !label && !closed.length) return "";
  return JSON.stringify({ rates, supp, label, closed });
}

/** Prix d'une cellule pour ce départ (prix de la grille + écart de l'hôtel, jamais sous 0), au format de la grille. */
function cellFor(d: Departure | null, cat: Cat, h: Hotel, colIdx: number, roomLabel: string): unknown {
  const raw = h.cols?.[colIdx];
  const listed = parsePrice(raw);
  const extra = d ? hotelRoomSupplement(d, cat.label, h as { hotelId?: string; name?: string }, roomLabel) : 0;
  if (!extra) return raw ?? "";
  return String(Math.max(0, listed + Math.max(-listed, extra)));
}

/** Formules (packages) d'une période : prix réels de ce départ (null : prix actuels de la grille). */
function formulesFor(pkg: PackageData, d: Departure | null): Record<string, TariffFormule> {
  const out: Record<string, TariffFormule> = {};
  const closed = d ? closedFormulesOf(d) : [];
  for (const cat of pkg.hotelCategories || []) {
    const types = categoryRoomTypes(cat);
    const hotels = cat.hotels || [];
    const circuit = formuleMode(cat, tripNightsOf(pkg)) === "circuit" && hotels.length > 1;
    const width = Math.max(0, ...hotels.map((h) => (Array.isArray(h.cols) ? h.cols.length : 0)));
    const entry: TariffFormule = { open: !closed.some((c) => c.trim().toLowerCase() === String(cat.label ?? "").trim().toLowerCase()), hotels: {} };
    for (const h of hotels) {
      const cols: (string | number | null)[] = Array.from({ length: width }, () => null);
      for (const t of types) {
        // Circuit : prix actuels des étapes ; les écarts du départ sont reportés juste en dessous.
        cols[t.colIdx] = circuit ? ((h.cols?.[t.colIdx] as string | number | undefined) ?? "") : (cellFor(d, cat, h, t.colIdx, t.label) as string | number);
      }
      entry.hotels![tariffHotelKey(h)] = { open: true, cols };
    }
    // Circuit avec écarts : un prix pour tout le circuit = prix de la formule + écarts de chaque
    // étape (règle de computeServerPrice), posé sur toutes les étapes (le prix de la formule est leur maximum).
    if (circuit && d) {
      for (const t of types) {
        const listed = groupPrice(hotels, t.colIdx);
        const extras = hotels.reduce((s, x) => s + Math.max(-listed, hotelRoomSupplement(d, cat.label, x as { hotelId?: string; name?: string }, t.label)), 0);
        if (!extras) continue;
        for (const x of hotels) entry.hotels![tariffHotelKey(x)].cols![t.colIdx] = String(Math.max(0, listed + extras));
      }
    }
    out[tariffFormuleKey(cat)] = entry;
  }
  return out;
}

export interface ConvertedPeriod {
  name: string;
  from: string;
  to: string;
  departures: string[];
  supplement: number;
}

/**
 * Voyage converti (copie) et résumé des périodes créées ; `null` si le voyage est déjà à
 * périodes. Voyage sans aucune chambre tarifée : ses périodes portent le prix par personne.
 */
export function convertToTariffs(pkg: PackageData & Record<string, unknown>, today = new Date()): { data: PackageData & Record<string, unknown>; periods: ConvertedPeriod[] } | null {
  if (hasTariffs(pkg)) return null;
  // Voyage au prix par personne (aucun prix par chambre) : ce prix passe dans chaque période.
  const perPerson = (pkg.hotelCategories || []).some((c) => categoryHasPricedRooms(c)) ? null : parsePrice(pkg.basePrice) || null;
  const deps = [...(pkg.departureDates || [])];
  const when = (d: Departure) => nextOccurrence(d.from, today)?.getTime() ?? Infinity;
  const sorted = deps.filter((d) => nextOccurrence(d.from, today)).sort((a, b) => when(a) - when(b));

  // Suites de départs consécutifs (dans l'ordre des dates) au même traitement à part.
  const groups: Departure[][] = [];
  let current: Departure[] = [];
  let currentSig = "";
  for (const d of sorted) {
    const sig = signature(d);
    if (sig && sig === currentSig) current.push(d);
    else {
      if (current.length) groups.push(current);
      current = sig ? [d] : [];
      currentSig = sig;
    }
  }
  if (current.length) groups.push(current);

  const base: TariffPeriod = { id: "base", name: "Toute l'année", from: "01/01", to: "31/12", supplement: 0, ...(perPerson ? { pricePerPerson: perPerson } : {}), formules: formulesFor(pkg, null) };
  const periods: TariffPeriod[] = [base];
  const summary: ConvertedPeriod[] = [{ name: base.name!, from: base.from!, to: base.to!, departures: [], supplement: 0 }];
  groups.forEach((g, i) => {
    const first = g[0];
    const last = g[g.length - 1];
    const supp = Number(first.supplement) || 0;
    const label = String(first.label ?? "").trim();
    const name = label || (supp ? `Supplément ${supp > 0 ? "+" : ""}${supp} DH` : "Tarif spécial");
    periods.push({ id: `p${i + 1}`, name, from: String(first.from), to: String(last.from), supplement: supp, ...(perPerson ? { pricePerPerson: perPerson } : {}), formules: formulesFor(pkg, first) });
    summary.push({ name, from: String(first.from), to: String(last.from), departures: g.map((d) => `${d.from} → ${d.to}`), supplement: supp });
  });

  const departureDates = deps.map((d) => {
    const next: Departure & Record<string, unknown> = { ...d };
    for (const k of ["supplement", "hotelSupplements", "label", "closedFormules", "periodId", "periodOwn"]) delete next[k];
    return next;
  });
  const data = { ...pkg, departureDates, tariffPeriods: periods };
  delete (data as Record<string, unknown>).pricePeriods;
  // Départs qui tombent dans « Toute l'année » : comptés pour le résumé.
  summary[0].departures = deps.filter((d) => !groups.some((g) => g.includes(d))).map((d) => `${d.from} → ${d.to}`);
  return { data, periods: summary };
}

export interface PriceCheck {
  departure: string;
  formule: string;
  hotel: string;
  room: string;
  before: number | null;
  after: number | null;
}

/**
 * Prix serveur d'une réservation (1 chambre de chaque type, pour chaque hôtel ou circuit de chaque
 * package, à chaque départ) avant et après la conversion. `mismatches` vide = mêmes prix partout.
 * `fromPrice` : prix « dès » des départs (affichage) qui changent, pour information.
 */
export function verifyConversion(before: PackageData, after: PackageData) {
  const mismatches: PriceCheck[] = [];
  const fromPrice: { departure: string; before: number | null; after: number | null }[] = [];
  let checked = 0;
  const base = parsePrice(before.basePrice);
  const priced = (before.hotelCategories || []).some((c) => categoryHasPricedRooms(c));
  for (const d of before.departureDates || []) {
    // Voyage au prix par personne : prix de 2 voyageurs.
    if (!priced) {
      const body = { totalPax: 2, dateFrom: d.from, dateTo: d.to };
      const a = computeServerPrice(before, body);
      const b = computeServerPrice(after, body);
      checked += 1;
      if (a.total !== b.total || a.verified !== b.verified) mismatches.push({ departure: `${d.from} → ${d.to}`, formule: "(prix par personne)", hotel: "", room: "2 voyageurs", before: a.total, after: b.total });
    }
    for (const cat of before.hotelCategories || []) {
      const hotels = cat.hotels || [];
      const circuit = formuleMode(cat, tripNightsOf(before)) === "circuit" && hotels.length > 1;
      const groups = circuit ? [hotels] : hotels.map((h) => [h]);
      for (const g of groups) {
        for (const t of categoryRoomTypes(cat).filter((x) => x.beds && !x.band)) {
          if (!g.some((h) => parsePrice(h.cols?.[t.colIdx]) > 0)) continue;
          const body = {
            category: cat.label,
            dateFrom: d.from,
            dateTo: d.to,
            hotels: JSON.stringify(g.map((h) => ({ hotelId: (h as { hotelId?: string }).hotelId, name: (h as { name?: string }).name, rooms: [{ type: t.label, qty: 1 }] }))),
          };
          const a = computeServerPrice(before, body);
          const b = computeServerPrice(after, body);
          checked += 1;
          if (a.total !== b.total || a.verified !== b.verified) {
            mismatches.push({ departure: `${d.from} → ${d.to}`, formule: String(cat.label ?? ""), hotel: g.map((h) => (h as { name?: string }).name).join(" + "), room: t.label, before: a.total, after: b.total });
          }
        }
      }
    }
    const fa = departureFromPrice(before, d, base);
    const fb = departureFromPrice(after, (after.departureDates || []).find((x) => x.from === d.from && x.to === d.to) ?? null, base);
    if (fa !== fb) fromPrice.push({ departure: `${d.from} → ${d.to}`, before: fa, after: fb });
  }
  return { checked, mismatches, fromPrice };
}

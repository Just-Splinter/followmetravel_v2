import { isOmraData } from "../reservations/omra";
import { findDeparture, type PackageData } from "../reservations/pricing";
import { addDays, daysBetween, nextOccurrence } from "../reservations/travel-dates";
import { Layout, frDate } from "./layout";

// Vols et hôtels par étape du départ (opérations du départ, éditeur de
// package : departureDates[].flights / stays ; Omra : vols du programme)
// pour les documents remis au client (fiche de réservation, programme).
// Dates saisies en JJ/MM : rapportées à l'année du départ du dossier.

export interface CatalogueHotel {
  name?: string;
  city?: string;
  address?: string;
  phone?: string;
}

export interface DepartureFlight {
  number: string;
  route: string;
  /** Date ISO quand elle se lit (JJ/MM, AAAA-MM-JJ), sinon null. */
  date: string | null;
  /** Saisie d'origine (« 25 NOV » d'un flyer Omra), affichée si la date ne se lit pas. */
  dateText: string;
  dep: string;
  arr: string;
}

export interface DepartureStay {
  city: string;
  hotel: string;
  hotelId: string | null;
  address: string;
  phone: string;
  from: string | null;
  to: string | null;
  nights: number;
}

export interface DepartureDetails {
  flights: DepartureFlight[];
  stays: DepartureStay[];
}

const str = (v: unknown) => (v === undefined || v === null ? "" : String(v)).trim();
const list = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? v.filter((x) => x && typeof x === "object") : []);

/**
 * Date d'un vol ou d'une étape : ISO gardée, JJ/MM rapportée au départ. La
 * référence recule d'un mois : un vol la veille du départ reste dans la même
 * année ; un retour après le 31/12 passe à l'année suivante.
 */
export function anchorDate(value: unknown, travelStart: string | null | undefined): string | null {
  const s = str(value);
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  if (!travelStart || !/^\d{4}-\d{2}-\d{2}$/.test(travelStart)) return null;
  const d = nextOccurrence(s, new Date(`${addDays(travelStart, -30)}T00:00:00Z`));
  return d ? d.toISOString().slice(0, 10) : null;
}

/** Départ du package (ou du programme Omra) correspondant au dossier. */
export function reservationDeparture(pkg: PackageData & Record<string, any>, r: Record<string, any>, travelStart: string | null | undefined): Record<string, any> | null {
  if (isOmraData(pkg)) {
    const deps = list(pkg.v === 2 ? pkg.departures : pkg.dates);
    return deps.find((d) => travelStart && anchorDate(d.from, travelStart) === travelStart) ?? null;
  }
  const byDate = r.dateFrom ? findDeparture(pkg, r.dateFrom, r.dateTo) : null;
  if (byDate) return byDate as Record<string, any>;
  return list(pkg.departureDates).find((d) => travelStart && anchorDate(d.from, travelStart) === travelStart) ?? null;
}

/** Ids catalogue (collection `hotels`) des étapes du départ, à charger avant departureDetails. */
export function departureHotelIds(dep: Record<string, any> | null): string[] {
  return [...new Set(list(dep?.stays).map((s) => str(s.hotelId)).filter(Boolean))];
}

export function departureDetails(
  pkg: PackageData & Record<string, any>,
  dep: Record<string, any> | null,
  travelStart: string | null | undefined,
  catalogue: Map<string, CatalogueHotel> = new Map(),
): DepartureDetails {
  // Omra : vols du programme (un seul jeu de vols par programme), sauf vols propres au départ.
  const rawFlights = list(dep?.flights).length ? list(dep?.flights) : isOmraData(pkg) ? list((pkg as Record<string, unknown>).flights) : [];
  const flights = rawFlights
    .map((f) => ({ number: str(f.number), route: str(f.route), date: anchorDate(f.date, travelStart), dateText: str(f.date), dep: str(f.dep), arr: str(f.arr) }))
    .filter((f) => f.number || f.route);
  // Étapes : seulement celles qui nomment un hôtel (les séjours Omra Makkah / Madinah
  // n'en ont pas : leurs hôtels sont ceux de la formule, sur la fiche).
  const stays = list(dep?.stays)
    .map((s) => {
      const id = str(s.hotelId);
      const cat = id ? catalogue.get(id) : undefined;
      const from = anchorDate(s.from, travelStart);
      const to = anchorDate(s.to, from ?? travelStart);
      const nights = Number(s.nights) || (from && to ? Math.max(0, daysBetween(from, to)) : 0);
      return {
        city: str(s.city) || str(cat?.city),
        hotel: str(cat?.name) || str(s.hotel),
        hotelId: id || null,
        address: str(cat?.address),
        phone: str(cat?.phone),
        from,
        to,
        nights,
      };
    })
    .filter((s) => s.hotel);
  return { flights, stays };
}

/**
 * Sections « Vols » et « Hébergement » (rien si le départ n'en a pas).
 * `stays: false` : vols seuls — le programme du voyage ne cite pas
 * l'hébergement (demande du gérant du 30/11/2026).
 */
export function renderDepartureSections(l: Layout, d: DepartureDetails, opts: { stays?: boolean } = {}) {
  if (d.flights.length) {
    l.section("Vols");
    l.table(
      [
        { header: "Vol", width: 16 },
        { header: "Trajet", width: 36 },
        { header: "Date", width: 18 },
        { header: "Départ", width: 15, align: "center" },
        { header: "Arrivée", width: 15, align: "center" },
      ],
      d.flights.map((f) => [f.number || "—", f.route || "—", f.date ? frDate(f.date) : f.dateText || "—", f.dep || "—", f.arr || "—"]),
    );
    l.paragraph("Horaires en heure locale, sous réserve de modification par la compagnie aérienne.", { muted: true, size: 8.5 });
  }
  if (opts.stays !== false && d.stays.length) {
    l.section("Hébergement");
    l.table(
      [
        { header: "Ville", width: 15 },
        { header: "Hôtel", width: 25 },
        { header: "Adresse / téléphone", width: 30 },
        { header: "Du", width: 11 },
        { header: "Au", width: 11 },
        { header: "Nuits", width: 8, align: "center" },
      ],
      d.stays.map((s) => [
        s.city || "—",
        s.hotel,
        [s.address, s.phone && `Tél. ${s.phone}`].filter(Boolean).join("\n") || "—",
        frDate(s.from),
        frDate(s.to),
        s.nights ? String(s.nights) : "—",
      ]),
    );
  }
}

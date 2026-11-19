import { isOmraData, omraStays, type OmraData } from "../reservations/omra";
import { matchHotel, type PackageData } from "../reservations/pricing";
import { addDays, daysBetween } from "../reservations/travel-dates";

// Hébergement d'un dossier pour les vouchers et la fiche : un bloc par hôtel
// et par ville, avec ses dates, ses nuits et sa restauration.
//   - voyage : hôtels du dossier retrouvés dans la formule (id du catalogue,
//     sinon nom — un hôtel saisi à la main garde ville, nuits et dates) ;
//   - Omra : la formule est UNE ligne du dossier (prix, chambres) qui porte
//     un séjour par ville (`stays`, écrit à la réservation) ; dossiers plus
//     anciens sans `stays` : séjours relus dans le programme (formule + départ).

export interface DossierHotel {
  name?: string;
  hotelId?: string;
  rooms?: { type?: string; qty?: unknown }[];
  stays?: unknown;
}

export interface HotelStay {
  /** Ligne `hotels` du dossier dont vient le bloc (paramètre `hotel` du voucher). */
  hotelIndex: number;
  name: string;
  city: string;
  stars: number | null;
  nights: number;
  checkIn: string | null;
  checkOut: string | null;
  /** Restauration (formule du voyage, repas de l'hôtel Omra) ; vide si inconnue. */
  board: string;
  rooms: { type?: string; qty?: unknown }[];
}

const ISO = /^\d{4}-\d{2}-\d{2}/;
const isoOrNull = (v: unknown) => (typeof v === "string" && ISO.test(v) ? v.slice(0, 10) : null);
const str = (v: unknown) => (v === undefined || v === null ? "" : String(v)).trim();

export function hotelStays(
  r: Record<string, any>,
  pkg: PackageData & Record<string, any>,
  hotels: DossierHotel[],
  travel: { travelStart?: string | null; travelEnd?: string | null } | null | undefined,
): HotelStay[] {
  const category = (pkg.hotelCategories || []).find((c) => c.label === r.category);
  const omra = isOmraData(pkg);
  const blocks: HotelStay[] = [];
  hotels.forEach((h, i) => {
    if (!h) return;
    const rooms = Array.isArray(h.rooms) ? h.rooms : [];
    const stored = Array.isArray(h.stays) ? (h.stays as Record<string, unknown>[]).filter((s) => s && typeof s === "object") : [];
    const perCity = stored.length ? stored : omra ? omraStays(pkg as OmraData, h.hotelId, travel?.travelStart || r.dateFrom) : [];
    if (perCity.length) {
      for (const s of perCity as Record<string, unknown>[]) {
        blocks.push({
          hotelIndex: i,
          name: str(s.name) || str(h.name),
          city: str(s.city),
          stars: Number(s.stars) || null,
          nights: Number(s.nights) || 0,
          checkIn: isoOrNull(s.checkIn),
          checkOut: isoOrNull(s.checkOut),
          board: str(s.board),
          rooms,
        });
      }
      return;
    }
    const row = category ? matchHotel(category.hotels || [], h) : undefined;
    blocks.push({
      hotelIndex: i,
      name: str(h.name) || str(row?.name),
      city: str(row?.city),
      stars: Number(row?.stars) || null,
      nights: Number(row?.nights) || 0,
      checkIn: null,
      checkOut: null,
      board: str(category?.board),
      rooms,
    });
  });
  // Dates successives : départ du voyage, puis fin du séjour précédent ; le dernier
  // séjour sans nuits connues s'arrête au retour.
  let cursor = travel?.travelStart ?? null;
  blocks.forEach((b, n) => {
    if (!b.checkIn) b.checkIn = cursor;
    if (!b.checkOut && b.checkIn && b.nights) b.checkOut = addDays(b.checkIn, b.nights);
    if (!b.checkOut && n === blocks.length - 1 && b.checkIn && travel?.travelEnd && travel.travelEnd > b.checkIn) b.checkOut = travel.travelEnd;
    if (!b.nights && b.checkIn && b.checkOut) b.nights = Math.max(0, daysBetween(b.checkIn, b.checkOut));
    cursor = b.checkOut;
  });
  return blocks;
}

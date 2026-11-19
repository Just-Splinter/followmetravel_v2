// Prix serveur d'une réservation Omra — mêmes règles que omraTotal() de
// src/services/omra.js : prix par personne de la formule choisie selon
// l'occupation de la chambre, + enfants × childPrice. Le front envoie
//   hotels: [{ hotelId: <id de formule>, rooms: [{ type: "quad"|"triple"|"double"|"single"|"child", qty }] }]
// et dateFrom = début d'un départ du programme (ISO).

const ROOMS = [
  { key: "quad", label: "Chambre quadruple" },
  { key: "triple", label: "Chambre triple" },
  { key: "double", label: "Chambre double" },
  { key: "single", label: "Chambre individuelle" },
] as const;
type RoomKey = (typeof ROOMS)[number]["key"];

const num = (v: unknown) => {
  const n = Number(String(v ?? "").replace(/[\s\u00a0\u202f,]/g, ""));
  return Number.isFinite(n) && n > 0 ? n : 0;
};

const hotelName = (h?: { name?: unknown; nameLatin?: unknown }) => String(h?.nameLatin || h?.name || "").trim();

type OmraHotel = { name?: unknown; nameLatin?: unknown; stars?: unknown };
type OmraDeparture = { id?: unknown; from?: unknown; to?: unknown; capacity?: unknown; closed?: unknown; guaranteed?: unknown; stays?: { city?: unknown; nights?: unknown }[] };

export interface OmraData {
  kind?: unknown;
  v?: unknown;
  year?: unknown;
  departures?: OmraDeparture[];
  dates?: OmraDeparture[];
  nightsMakkah?: unknown;
  nightsMadinah?: unknown;
  formulas?: { id?: unknown; makkah?: OmraHotel; madinah?: OmraHotel; prices?: Record<string, unknown>; closed?: unknown; tierId?: unknown }[];
  pricing?: { key?: unknown; price?: unknown }[];
  makkahHotel?: OmraHotel;
  madinahHotel?: OmraHotel;
  childPrice?: unknown;
}

export const isOmraData = (d: unknown): d is OmraData => !!d && typeof d === "object" && (d as OmraData).kind === "omra";

/** « 10/03 » + année → ISO ; ISO inchangé. */
function iso(v: unknown, year: number): string {
  const s = String(v ?? "").trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const m = s.match(/^(\d{1,2})[/.-](\d{1,2})(?:[/.-](\d{4}))?$/);
  if (!m) return "";
  return `${m[3] || year}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
}

/** Places d'une chambre selon l'occupation (réservation par place, docs/parcours-reservation.md §3). */
export const OMRA_ROOM_CAPACITY: Record<RoomKey, number> = { quad: 4, triple: 3, double: 2, single: 1 };
export const OMRA_ROOM_KEYS = ROOMS.map((r) => r.key);
export type OmraRoomKey = RoomKey;

export interface OmraProgram {
  formulas: {
    id: string;
    name: string;
    makkah: { name: string; stars: number | null };
    madinah: { name: string; stars: number | null };
    prices: Record<RoomKey, number>;
    closed: boolean;
  }[];
  starts: string[];
  /** Départs (ISO), capacité en pèlerins, séjours ordonnés Makkah / Madinah. */
  departures: { id: string | null; start: string; end: string; capacity: number | null; closed: boolean; guaranteed: boolean; stays: { city: string; nights: number }[] }[];
}

const omraHotelInfo = (h?: OmraHotel) => ({ name: hotelName(h), stars: num(h?.stars) || null });
const formulaName = (makkah?: OmraHotel, madinah?: OmraHotel) =>
  [hotelName(makkah) && `Makkah — ${hotelName(makkah)}`, hotelName(madinah) && `Madinah — ${hotelName(madinah)}`].filter(Boolean).join(" · ");

function departuresOf(list: OmraDeparture[] | undefined, year: number, fallbackStays: { city: string; nights: number }[]) {
  return (list || [])
    .map((x) => {
      const start = iso(x.from, year);
      const stays = Array.isArray(x.stays) ? x.stays.map((s) => ({ city: String(s?.city ?? ""), nights: num(s?.nights) })).filter((s) => s.city) : fallbackStays;
      return { id: x.id != null ? String(x.id) : null, start, end: iso(x.to, year) || start, capacity: num(x.capacity) || null, closed: x.closed === true, guaranteed: x.guaranteed === true, stays };
    })
    .filter((x) => x.start);
}

/** Formules et départs du programme (v2, ou v1 vu comme une formule « v1 »). */
export function omraProgram(d: OmraData): OmraProgram {
  const year = num(d.year) || new Date().getFullYear();
  if (d.v === 2) {
    const departures = departuresOf(d.departures, year, []);
    return {
      formulas: (d.formulas || []).map((f) => ({
        id: String(f.id ?? ""),
        name: formulaName(f.makkah, f.madinah),
        makkah: omraHotelInfo(f.makkah),
        madinah: omraHotelInfo(f.madinah),
        prices: Object.fromEntries(ROOMS.map((r) => [r.key, num(f.prices?.[r.key])])) as Record<RoomKey, number>,
        closed: f.closed === true,
      })),
      starts: departures.map((x) => x.start),
      departures,
    };
  }
  const prices = Object.fromEntries(ROOMS.map((r) => [r.key, 0])) as Record<RoomKey, number>;
  for (const p of d.pricing || []) if (ROOMS.some((r) => r.key === p.key)) prices[p.key as RoomKey] = num(p.price);
  const stays = [num(d.nightsMakkah) && { city: "makkah", nights: num(d.nightsMakkah) }, num(d.nightsMadinah) && { city: "madinah", nights: num(d.nightsMadinah) }].filter(Boolean) as { city: string; nights: number }[];
  const departures = departuresOf(d.dates, year, stays);
  return {
    formulas: [{ id: "v1", name: formulaName(d.makkahHotel, d.madinahHotel), makkah: omraHotelInfo(d.makkahHotel), madinah: omraHotelInfo(d.madinahHotel), prices, closed: false }],
    starts: departures.map((x) => x.start),
    departures,
  };
}

export interface OmraPrice {
  total: number | null;
  verified: boolean;
  reason?: string;
  /** Formule fermée par l'agence : refusée à la réservation et au devis. */
  closed?: boolean;
  pax?: number;
  /** Pas de suppléments ni de supplément de départ pour l'Omra (forme commune avec computeServerPrice). */
  departureSupplement?: number;
  supplements?: undefined;
  /** Hébergement réécrit pour le dossier : libellés français, sous-total serveur. */
  hotels?: string;
}

/** Recalcul du prix d'une réservation Omra. Ne lève jamais (verified:false = forme non reconnue). */
export function omraServerPrice(d: OmraData, body: { hotels?: unknown; dateFrom?: unknown }): OmraPrice {
  const fail = (reason: string): OmraPrice => ({ total: null, verified: false, reason });
  let hotels: unknown = body.hotels;
  if (typeof hotels === "string") {
    try {
      hotels = JSON.parse(hotels);
    } catch {
      return fail("omra : hotels illisible");
    }
  }
  if (!Array.isArray(hotels) || hotels.length !== 1) return fail("omra : une formule attendue");
  const choice = hotels[0] as { hotelId?: unknown; rooms?: { type?: unknown; qty?: unknown }[] };
  const prog = omraProgram(d);
  const formula = prog.formulas.find((f) => f.id === String(choice.hotelId ?? ""));
  if (!formula) return fail(`omra : formule ${String(choice.hotelId)} introuvable`);
  if (formula.closed) return { total: null, verified: false, reason: "omra : formule fermée à la réservation", closed: true };
  const start = iso(body.dateFrom, num(d.year) || new Date().getFullYear());
  if (prog.starts.length && !prog.starts.includes(start)) return fail(`omra : départ ${String(body.dateFrom)} introuvable`);

  let total = 0;
  let pax = 0;
  const rooms: { type: string; qty: number }[] = [];
  for (const line of Array.isArray(choice.rooms) ? choice.rooms : []) {
    const qty = Math.floor(num(line.qty));
    if (!qty) continue;
    if (line.type === "child") {
      const price = num(d.childPrice);
      if (!price) return fail("omra : pas de tarif enfant");
      total += price * qty;
      pax += qty;
      rooms.push({ type: "Enfant", qty });
      continue;
    }
    const room = ROOMS.find((r) => r.key === line.type);
    if (!room) return fail(`omra : chambre « ${String(line.type)} » inconnue`);
    const price = formula.prices[room.key];
    if (!price) return fail(`omra : chambre ${room.key} non proposée par cette formule`);
    total += price * qty;
    pax += qty;
    rooms.push({ type: room.label, qty });
  }
  if (!pax) return fail("omra : aucun voyageur");
  return {
    total,
    verified: true,
    pax,
    hotels: JSON.stringify([{ hotelId: formula.id, name: formula.name || "Omra", rooms, subtotal: total, pax }]),
  };
}

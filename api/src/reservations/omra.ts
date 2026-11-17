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

export interface OmraData {
  kind?: unknown;
  v?: unknown;
  year?: unknown;
  departures?: { from?: unknown; to?: unknown }[];
  dates?: { from?: unknown; to?: unknown }[];
  formulas?: { id?: unknown; makkah?: { name?: unknown; nameLatin?: unknown }; madinah?: { name?: unknown; nameLatin?: unknown }; prices?: Record<string, unknown>; closed?: unknown; tierId?: unknown }[];
  pricing?: { key?: unknown; price?: unknown }[];
  makkahHotel?: { name?: unknown };
  madinahHotel?: { name?: unknown };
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

/** Formules et départs du programme (v2, ou v1 vu comme une formule « v1 »). */
function program(d: OmraData) {
  const year = num(d.year) || new Date().getFullYear();
  if (d.v === 2) {
    return {
      formulas: (d.formulas || []).map((f) => ({
        id: String(f.id ?? ""),
        name: [hotelName(f.makkah) && `Makkah — ${hotelName(f.makkah)}`, hotelName(f.madinah) && `Madinah — ${hotelName(f.madinah)}`].filter(Boolean).join(" · "),
        prices: Object.fromEntries(ROOMS.map((r) => [r.key, num(f.prices?.[r.key])])) as Record<RoomKey, number>,
        closed: f.closed === true,
      })),
      starts: (d.departures || []).map((x) => iso(x.from, year)).filter(Boolean),
    };
  }
  const prices = Object.fromEntries(ROOMS.map((r) => [r.key, 0])) as Record<RoomKey, number>;
  for (const p of d.pricing || []) if (ROOMS.some((r) => r.key === p.key)) prices[p.key as RoomKey] = num(p.price);
  return {
    formulas: [{ id: "v1", name: [hotelName(d.makkahHotel) && `Makkah — ${hotelName(d.makkahHotel)}`, hotelName(d.madinahHotel) && `Madinah — ${hotelName(d.madinahHotel)}`].filter(Boolean).join(" · "), prices, closed: false }],
    starts: (d.dates || []).map((x) => iso(x.from, year)).filter(Boolean),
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
  const prog = program(d);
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

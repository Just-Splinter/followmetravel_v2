import type { HotelSearch, RawHotelOffer } from "../suppliers.model";
import type { ConnectorContext, SupplierConnector } from "./connector";

/**
 * Fournisseur de démonstration : offres d'hôtels fictives, stables d'une
 * recherche à l'autre, pour faire tourner le mapping, les prix et le
 * planificateur avant le premier vrai contrat. Codes volontairement « à la
 * manière » d'un grossiste (DBL.ST, HB, AI…), dont certains inhabituels, pour
 * remplir la file « à mapper ». Ne jamais l'activer en production.
 */
interface DemoHotel {
  code: string;
  name: string;
  stars: number;
  dest: [string, string];
  country: string;
  base: number;
  rooms: [string, string, number][];
  boards: [string, string, number][];
}

const HOTELS: DemoHotel[] = [
  { code: "DM-TUN-001", name: "[DÉMO] Dar El Médina", stars: 4, dest: ["TUN", "Tunis"], country: "TN", base: 62, rooms: [["DBL.ST", "Double Standard", 1], ["TPL.ST", "Triple Standard", 1.35]], boards: [["BB", "Bed & Breakfast", 0]] },
  { code: "DM-HAM-001", name: "[DÉMO] Club Hammamet Plage", stars: 4, dest: ["HAM", "Hammamet"], country: "TN", base: 74, rooms: [["DBL.ST", "Double Standard", 1], ["FAM.SU", "Family Suite", 1.8]], boards: [["HB", "Half Board", 14], ["AI", "All Inclusive", 32]] },
  { code: "DM-HAM-002", name: "[DÉMO] Résidence Yasmine", stars: 3, dest: ["HAM", "Hammamet"], country: "TN", base: 48, rooms: [["APT.1B", "Apartment 1 bedroom", 1.2]], boards: [["RO", "Room Only", 0]] },
  { code: "DM-IST-001", name: "[DÉMO] Sultanahmet Boutique", stars: 4, dest: ["IST", "Istanbul"], country: "TR", base: 88, rooms: [["DBL.DX", "Double Deluxe", 1], ["TWN.ST", "Twin Standard", 0.95]], boards: [["BB", "Bed & Breakfast", 0]] },
  { code: "DM-IST-002", name: "[DÉMO] Galata Suites", stars: 5, dest: ["IST", "Istanbul"], country: "TR", base: 140, rooms: [["JS.SV", "Junior Suite Sea View", 1.6]], boards: [["BB", "Bed & Breakfast", 0], ["HB", "Half Board", 22]] },
];

const DAY = 86_400_000;
const isoDay = (t: number) => new Date(t).toISOString().slice(0, 10);

export function demoOffers(search: HotelSearch): RawHotelOffer[] {
  const nights = Math.max(1, Math.round((Date.parse(search.checkOut) - Date.parse(search.checkIn)) / DAY));
  const persons = search.rooms.reduce((n, r) => n + r.adults + r.children.length, 0) || 2;
  const roomsCount = Math.max(1, search.rooms.length);
  const city = (search.city ?? "").toLowerCase();
  return HOTELS.filter((h) => h.country === search.country && (!city || h.dest[1].toLowerCase().includes(city))).map((h) => ({
    destinationCode: h.dest[0],
    destinationLabel: h.dest[1],
    hotelCode: h.code,
    hotelName: h.name,
    stars: h.stars,
    address: `${h.dest[1]} (adresse de démonstration)`,
    rooms: h.rooms.flatMap(([roomCode, roomLabel, factor]) =>
      h.boards.map(([boardCode, boardLabel, supplement], i) => {
        const perNight = (h.base * factor + supplement * Math.max(1, persons / roomsCount)) * roomsCount;
        const refundable = i % 2 === 0;
        return {
          rateKey: `demo|${h.code}|${roomCode}|${boardCode}|${search.checkIn}|${search.checkOut}|${persons}`,
          roomCode,
          roomLabel,
          boardCode,
          boardLabel,
          net: { amount: Math.round(perNight * nights * 100) / 100, currency: "EUR" },
          refundable,
          freeCancellationUntil: refundable ? isoDay(Date.parse(search.checkIn) - 7 * DAY) : null,
          statusCode: h.stars >= 5 ? "RQ" : "OK",
        };
      }),
    ),
  }));
}

export const demoConnector: SupplierConnector = {
  id: "demo",
  label: "Fournisseur de démonstration (données fictives)",
  kinds: ["hotel"],
  credentialFields: [],
  settingFields: [],
  async testConnection(ctx: ConnectorContext) {
    return ctx.environment === "live"
      ? { ok: false, message: "Le fournisseur de démonstration ne s'utilise qu'en environnement « test »." }
      : { ok: true, message: "Connexion simulée réussie (données fictives)." };
  },
  async searchHotels(ctx: ConnectorContext, search: HotelSearch) {
    if (ctx.environment === "live") throw new Error("Fournisseur de démonstration interdit en environnement « live ».");
    return demoOffers(search);
  },
};

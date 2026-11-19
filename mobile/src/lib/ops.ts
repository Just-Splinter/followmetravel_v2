import type { Pilgrim, PilgrimStep, Rooming, RoomingTraveler, RoomKind, TripFlight } from '@/api/types';

/**
 * Pure rules of lots 3 and 4 (display and preparation only: the API checks and decides).
 */

// ---------------------------------------------------------------- Omra pilgrim (U-OMRA-01)

export type PilgrimCheck = 'passport' | 'photo' | 'visa' | 'vaccine' | 'briefing' | 'balance';
export const PILGRIM_CHECKS: PilgrimCheck[] = ['passport', 'photo', 'visa', 'vaccine', 'briefing', 'balance'];

/** Which of the six steps before departure are done for a pilgrim (mockup: « 4 sur 6 faites »). */
export function pilgrimDone(p: Pick<Pilgrim, 'passportOk' | 'steps' | 'balanceDue'>): Record<PilgrimCheck, boolean> {
  return {
    passport: p.passportOk,
    photo: p.steps.photo?.status === 'received',
    visa: p.steps.visa?.status === 'accepted',
    vaccine: p.steps.vaccine?.status === 'received',
    briefing: p.steps.briefing?.status === 'attended',
    balance: !(p.balanceDue > 0),
  };
}

export const pilgrimDoneCount = (p: Pick<Pilgrim, 'passportOk' | 'steps' | 'balanceDue'>) => Object.values(pilgrimDone(p)).filter(Boolean).length;

/** The statuses a step may take (the API's values). */
export const STEP_STATUSES: Record<PilgrimStep, string[]> = {
  photo: ['missing', 'received'],
  visa: ['todo', 'submitted', 'accepted', 'refused'],
  vaccine: ['missing', 'received'],
  briefing: ['invited', 'attended', 'absent'],
};

/** Group view (mockup Groupe): who still blocks the departure, most steps missing first. */
export function sortPilgrims(list: Pilgrim[]): Pilgrim[] {
  return [...list].sort((a, b) => pilgrimDoneCount(a) - pilgrimDoneCount(b) || a.name.localeCompare(b.name));
}

// ---------------------------------------------------------------- rooming (U-ROOM-01)

export const ROOM_SIZE: Record<RoomKind, number> = { quad: 4, triple: 3, double: 2, single: 1 };
export const roomCapacity = (type: string) => ROOM_SIZE[type as RoomKind] ?? 4;

/** The key the API uses for a traveller of a departure: "dossierId:travelerId". */
export const travelerKey = (t: RoomingTraveler) => `${t.dossierId}:${t.travelerId ?? ''}`;

/** Every traveller of the departure, from the rooming list (rooms then unassigned). */
export function departureTravelers(r: Rooming): RoomingTraveler[] {
  const seen = new Set<string>();
  const out: RoomingTraveler[] = [];
  for (const h of r.hotels) for (const room of h.rooms) for (const t of room.travelers) if (!seen.has(travelerKey(t))) (seen.add(travelerKey(t)), out.push(t));
  for (const t of r.unassigned) if (!seen.has(travelerKey(t))) (seen.add(travelerKey(t)), out.push(t));
  return out;
}

/** Puts an unassigned traveller in a room of every hotel that has the same room (same position), if there is space. */
export function assignTraveler(r: Rooming, traveler: RoomingTraveler, roomIndex: number): Rooming | null {
  const key = travelerKey(traveler);
  const hotels = r.hotels.map((h) => {
    const room = h.rooms[roomIndex];
    if (!room || room.travelers.length >= roomCapacity(room.type) || room.travelers.some((t) => travelerKey(t) === key)) return h;
    return { ...h, rooms: h.rooms.map((x, i) => (i === roomIndex ? { ...x, travelers: [...x.travelers, traveler] } : x)) };
  });
  if (hotels.every((h, i) => h === r.hotels[i])) return null;
  return { ...r, hotels, unassigned: r.unassigned.filter((t) => travelerKey(t) !== key) };
}

/** Rooms that still have space in the first hotel (positions), for the « Attribuer » sheet. */
export function roomsWithSpace(r: Rooming): { index: number; type: string; free: number; names: string[] }[] {
  const first = r.hotels[0];
  if (!first) return [];
  return first.rooms.map((room, index) => ({ index, type: room.type, free: roomCapacity(room.type) - room.travelers.length, names: room.travelers.map((t) => t.name) })).filter((x) => x.free > 0);
}

// ---------------------------------------------------------------- roll call

/** The body of POST …/roll-calls: the keys of the absent travellers. */
export const rollCallBody = (absent: Set<string>) => ({ absent: [...absent].sort() });

// ---------------------------------------------------------------- flights and hotels of a trip

/**
 * The next flight of a trip still upcoming or under way (today ≤ return): the first one dated
 * today or later (the API sorts them). -1 once the group is back, or when no date is entered.
 */
export function nextFlightIndex(flights: Pick<TripFlight, 'date'>[], tripEnd: string, today: string): number {
  if (today > tripEnd) return -1;
  return flights.findIndex((f) => !!f.date && f.date >= today);
}

/** A maps search for a hotel (Apple Maps on iOS, the maps app chosen on Android). No native module. */
export function mapsUrl(os: string, hotel: string | null, address: string): string {
  const q = encodeURIComponent([hotel, address].filter(Boolean).join(', '));
  return os === 'ios' ? `https://maps.apple.com/?q=${q}` : `geo:0,0?q=${q}`;
}

// ---------------------------------------------------------------- money display (lot 4)

/** Cash gap shown before closing: counted − expected (the API computes the real one at closing). */
export function cashGap(expected: number, counted: number | null): number | null {
  if (counted === null || !Number.isFinite(counted)) return null;
  return Math.round((counted - expected) * 100) / 100;
}

export const marginTone = (pct: number | null): 'green' | 'amber' | 'red' => (pct === null ? 'amber' : pct < 0 ? 'red' : pct < 10 ? 'amber' : 'green');

/** The last n months as YYYY-MM, current first (accounting export). */
export function lastMonths(now: Date, n = 3): string[] {
  const out: string[] = [];
  for (let i = 0; i < n; i++) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    out.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`);
  }
  return out;
}

/** A calendar day moved by n days (cash day navigation). */
export function shiftDay(iso: string, n: number): string {
  const [y, m, d] = iso.split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 1, d + n));
  return date.toISOString().slice(0, 10);
}

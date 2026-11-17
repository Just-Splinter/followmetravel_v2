import type { QuoteOptions, QuoteRequest, RoomType } from '@/api/types';

/**
 * The quote builder (spec M4, U-QUOTE-01). The app only assembles the request; the price is the
 * server's (computeServerPrice / omraServerPrice), identical to the online booking.
 */

const ISO = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MONTH = /^(\d{1,2})\/(\d{1,2})(?:\/(\d{4}))?$/;
const ROOM_TYPES: RoomType[] = ['single', 'double', 'triple', 'quad'];

const parse = (raw: unknown): Record<string, unknown> => {
  if (raw && typeof raw === 'object') return raw as Record<string, unknown>;
  if (typeof raw !== 'string') return {};
  try {
    const v = JSON.parse(raw);
    return v && typeof v === 'object' ? (v as Record<string, unknown>) : {};
  } catch {
    return {};
  }
};

/** "14/02" → next 14 February on or after `today` (ISO); ISO dates are kept. */
export function departureIso(from: string, today: Date = new Date()): string | null {
  if (ISO.test(from)) return from;
  const m = DAY_MONTH.exec(from.trim());
  if (!m) return null;
  const day = Number(m[1]);
  const month = Number(m[2]);
  let year = m[3] ? Number(m[3]) : today.getFullYear();
  const pad = (n: number) => String(n).padStart(2, '0');
  const todayIso = `${today.getFullYear()}-${pad(today.getMonth() + 1)}-${pad(today.getDate())}`;
  let iso = `${year}-${pad(month)}-${pad(day)}`;
  if (!m[3] && iso < todayIso) {
    year += 1;
    iso = `${year}-${pad(month)}-${pad(day)}`;
  }
  return iso;
}

/**
 * What a package offers, from its catalogue document (GET /v1/collections/products/documents/:id,
 * blob in `data`): open departures in date order, formulas (hotel categories) and their hotels.
 */
export function quoteOptionsFromDocument(doc: Record<string, unknown>, today: Date = new Date()): QuoteOptions {
  const blob = parse(doc.data);
  const departures = (Array.isArray(blob.departureDates) ? blob.departureDates : [])
    .map((d) => d as { from?: unknown; to?: unknown; closed?: unknown })
    .filter((d) => typeof d.from === 'string' && d.from)
    .map((d) => ({ from: String(d.from), iso: departureIso(String(d.from), today), to: typeof d.to === 'string' ? d.to : null, closed: d.closed === true }))
    .sort((a, b) => String(a.iso ?? a.from).localeCompare(String(b.iso ?? b.from)));
  const categories = (Array.isArray(blob.hotelCategories) ? blob.hotelCategories : []).map((c, index) => {
    const cat = c as { label?: unknown; hotels?: unknown };
    const hotels = (Array.isArray(cat.hotels) ? cat.hotels : []).map((h, i) => ({ index: i, name: String((h as { name?: unknown }).name ?? `Hôtel ${i + 1}`) }));
    return { index, label: String(cat.label ?? `Formule ${index + 1}`), hotels };
  });
  return {
    packageId: String(doc.$id ?? doc.id ?? ''),
    title: String(doc.title ?? blob.title ?? ''),
    departures,
    categories,
    roomTypes: ['double', 'single', 'triple'],
  };
}

export interface QuoteState {
  prospectId?: string | null;
  packageId: string;
  departureFrom: string | null;
  categoryIndex: number | null;
  hotelIndex: number | null;
  rooms: Partial<Record<RoomType, number>>;
  children: number;
}

/** Travellers implied by the rooms (2 per double, 3 per triple…) plus the children. */
export function paxOf(rooms: Partial<Record<RoomType, number>>, children = 0): number {
  const per: Record<RoomType, number> = { single: 1, double: 2, triple: 3, quad: 4 };
  return ROOM_TYPES.reduce((n, t) => n + (rooms[t] ?? 0) * per[t], 0) + Math.max(0, children);
}

export type QuoteProblem = 'departure' | 'rooms' | 'closed';

/** Why the quote cannot be asked yet (null when ready). */
export function quoteProblem(state: QuoteState, options: QuoteOptions | null): QuoteProblem | null {
  if (!state.departureFrom) return 'departure';
  if (options?.departures.find((d) => d.from === state.departureFrom)?.closed) return 'closed';
  if (paxOf(state.rooms) === 0) return 'rooms';
  return null;
}

/** The body of POST /v1/quotes (api/src/mobile/quote.core.ts › QuoteInput). */
export function buildQuoteRequest(state: QuoteState): QuoteRequest {
  const rooms = ROOM_TYPES.filter((t) => (state.rooms[t] ?? 0) > 0).map((type) => ({ type, qty: Math.floor(state.rooms[type] ?? 0) }));
  return {
    ...(state.prospectId ? { prospectId: state.prospectId } : {}),
    packageId: state.packageId,
    departureFrom: state.departureFrom ?? '',
    ...(state.categoryIndex !== null ? { category: state.categoryIndex } : {}),
    ...(state.hotelIndex !== null ? { hotels: [state.hotelIndex] } : {}),
    rooms,
    children: Math.max(0, Math.floor(state.children)),
  };
}

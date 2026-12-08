import { formuleMode, tripNightsOf } from "../reservations/formules";
import { isOmraData, omraServerPrice, type OmraData } from "../reservations/omra";
import { categoryHasPricedRooms, computeServerPrice, isFormuleClosed, lineItems, parseJSON, unitPricesOf, withMandatoryExtras, withSeasonSupplements, type Departure, type LineItem, type PackageData } from "../reservations/pricing";
import { isWithoutTariff } from "../reservations/tariffs";
import { parseDayMonth, travelPeriod } from "../reservations/travel-dates";

/**
 * Devis et modification de dossier : demande construite pour le recalcul
 * serveur (computeServerPrice / omraServerPrice — les mêmes que la
 * réservation en ligne : le prix du devis est celui du site), lignes du
 * devis et lien de réservation pré-rempli. Fonctions pures, testées dans
 * api/test/mobile-quotes.test.ts (U-QUOTE-01, U-QUOTE-02, U-CHG-01).
 */

export interface RoomLine {
  type: string;
  qty: number;
}

export interface QuoteInput {
  packageId: string;
  /** Départ : date AAAA-MM-JJ ou JJ/MM du catalogue. */
  departureFrom: string;
  /** Formule : libellé ou index (voyages) ; id de formule (Omra : sinon hotels[0]). */
  category?: string | number | null;
  /** Hôtels : ids, noms ou index dans la formule ; ou lignes complètes { hotelId, rooms }. Omra : id de la formule. */
  hotels?: unknown;
  /** Chambres : [{ type: "double" | "Double" | "triple" | "single" | "quad", qty }]. */
  rooms?: RoomLine[];
  /** Enfants (2–5 ans ; Omra : tarif enfant). */
  children?: number;
  /** Voyages au prix par personne (sans chambres tarifées). */
  pax?: number;
  supplements?: unknown;
}

export interface PricedQuote {
  verified: boolean;
  reason?: string;
  /** Formule Omra fermée ou départ fermé : pas de devis. */
  closed?: boolean;
  total: number;
  lines: LineItem[];
  omra: boolean;
  pax: number;
  adults: number;
  departure: Departure | null;
  departureIndex: number | null;
  categoryIndex: number | null;
  hotelIndex: number | null;
  travelStart: string | null;
  travelEnd: string | null;
  /** Dossier « fictif » au format des réservations (PDF devis, nouvelle réservation, modification). */
  reservation: Record<string, unknown>;
}

const ROOM_ALIAS: Record<string, string> = { triple: "Triple", double: "Double", single: "Single", individuelle: "Single", child: "2–5 ans", enfant: "2–5 ans" };
const PAX_PER_ROOM: Record<string, number> = { quad: 4, triple: 3, double: 2, single: 1, child: 1 };

/** Départ du catalogue (index compris) pour une date AAAA-MM-JJ ou JJ/MM. */
export function resolveDeparture(pkg: PackageData, raw: string, reference = new Date()): { departure: Departure; index: number } | null {
  const list = Array.isArray(pkg.departureDates) ? pkg.departureDates : [];
  const s = String(raw ?? "").trim();
  let index = list.findIndex((d) => d.from === s);
  if (index < 0 && /^\d{4}-\d{2}-\d{2}$/.test(s)) {
    const [y, m, d] = s.split("-").map(Number);
    index = list.findIndex((dep) => {
      const p = parseDayMonth(dep.from);
      return !!p && p.day === d && p.month === m && (!p.year || p.year === y);
    });
    if (index < 0) index = list.findIndex((dep) => travelPeriod(dep.from, dep.to, reference)?.travelStart === s);
  }
  return index >= 0 ? { departure: list[index], index } : null;
}

const roomLines = (rooms: unknown): RoomLine[] =>
  (Array.isArray(rooms) ? rooms : [])
    .map((r) => ({ type: String((r as RoomLine)?.type ?? "").trim(), qty: Math.floor(Number((r as RoomLine)?.qty) || 0) }))
    .filter((r) => r.type && r.qty > 0);

/** Prix serveur d'une demande de devis (ou d'une modification). */
export function priceQuote(pkgRow: { id: string; data: Record<string, unknown> }, input: QuoteInput, reference = new Date(), opts: { allowClosedDeparture?: boolean } = {}): PricedQuote {
  const blob = parseJSON<PackageData & Record<string, unknown>>(pkgRow.data.data, {});
  const omraBlob = blob as unknown as OmraData;
  const isOmra = isOmraData(omraBlob);
  const title = String(pkgRow.data.title ?? "");
  const children = Math.max(0, Math.floor(Number(input.children) || 0));
  const rooms = roomLines(input.rooms);
  const fail = (reason: string, extra: Partial<PricedQuote> = {}): PricedQuote => ({
    verified: false, reason, total: 0, lines: [], omra: isOmra, pax: 0, adults: 0, departure: null, departureIndex: null, categoryIndex: null, hotelIndex: null, travelStart: null, travelEnd: null, reservation: {}, ...extra,
  });

  if (isOmra) {
    const formula = typeof input.hotels === "string" ? input.hotels : Array.isArray(input.hotels) ? String((input.hotels[0] as { hotelId?: unknown })?.hotelId ?? input.hotels[0] ?? "") : String(input.category ?? "");
    const start = /^\d{4}-\d{2}-\d{2}$/.test(input.departureFrom) ? input.departureFrom : "";
    const omraRooms = [...rooms.map((r) => ({ type: r.type.toLowerCase(), qty: r.qty })), ...(children ? [{ type: "child", qty: children }] : [])];
    const price = omraServerPrice(omraBlob, { hotels: [{ hotelId: formula, rooms: omraRooms }], dateFrom: start || input.departureFrom });
    if (!price.verified || price.total === null) return fail(price.reason ?? "prix Omra non vérifiable", { omra: true, closed: !!price.closed });
    const adults = omraRooms.filter((r) => r.type !== "child").reduce((s, r) => s + r.qty, 0);
    const period = start ? { travelStart: start, travelEnd: null } : { travelStart: null, travelEnd: null };
    const reservation = { packageId: pkgRow.id, packageTitle: title, category: formula, hotels: price.hotels, dateFrom: start || input.departureFrom, dateTo: "", totalPax: price.pax, supplements: [], departureSupplement: 0, unitPrices: unitPricesOf(blob), totalEstimate: price.total, priceVerified: true, ...(start ? { travelStart: start } : {}) };
    return { verified: true, total: price.total, lines: lineItems(reservation, blob), omra: true, pax: price.pax ?? 0, adults, departure: null, departureIndex: null, categoryIndex: null, hotelIndex: null, ...period, reservation };
  }

  const dep = resolveDeparture(blob, input.departureFrom, reference);
  if (!dep) return fail(`départ « ${input.departureFrom} » absent du catalogue`);
  if (dep.departure.closed && !opts.allowClosedDeparture) return fail("départ fermé à la réservation", { closed: true, departure: dep.departure, departureIndex: dep.index });
  // Voyage à périodes : aucune période ne couvre ce départ, il n'a pas de prix.
  if (isWithoutTariff(blob, dep.departure)) return fail("départ sans tarif (aucune période ne le couvre)", { closed: true, departure: dep.departure, departureIndex: dep.index });
  const categories = blob.hotelCategories || [];
  const catIdx = typeof input.category === "number" ? input.category
    : input.category !== undefined && input.category !== null && input.category !== "" ? categories.findIndex((c) => c.label === input.category || String(categories.indexOf(c)) === String(input.category))
    : categories.length ? 0 : -1;
  const category = catIdx >= 0 ? categories[catIdx] : undefined;
  const priced = categories.some((c) => categoryHasPricedRooms(c));

  let bodyHotels: { hotelId?: string; name?: string; rooms: RoomLine[] }[] = [];
  let hotelIndex: number | null = null;
  let pax = 0;
  if (priced) {
    if (!category) return fail(`formule « ${String(input.category)} » introuvable`);
    // Période tarifaire : formule non proposée sur ce départ.
    if (isFormuleClosed(dep.departure, category.label)) return fail(`formule « ${String(category.label)} » non proposée pour ce départ`, { closed: true, departure: dep.departure, departureIndex: dep.index });
    const list = category.hotels || [];
    const wanted = Array.isArray(input.hotels) ? input.hotels : input.hotels !== undefined && input.hotels !== null ? [input.hotels] : formuleMode(category, tripNightsOf(blob)) === "circuit" ? list.map((_, i) => i) : [0];
    const lines = [...rooms.map((r) => ({ type: ROOM_ALIAS[r.type.toLowerCase()] ?? r.type, qty: r.qty })), ...(children ? [{ type: "2–5 ans", qty: children }] : [])];
    for (const w of wanted) {
      if (w && typeof w === "object" && Array.isArray((w as { rooms?: unknown }).rooms)) {
        const o = w as { hotelId?: string; name?: string; rooms: unknown };
        bodyHotels.push({ hotelId: o.hotelId, name: o.name, rooms: roomLines(o.rooms) });
        continue;
      }
      const i = typeof w === "number" ? w : list.findIndex((h) => h.hotelId === w || h.name === w);
      const h = list[i];
      if (!h) return fail(`hôtel « ${String(w)} » absent de la formule`);
      if (hotelIndex === null) hotelIndex = i;
      bodyHotels.push({ hotelId: h.hotelId, name: h.name, rooms: lines });
    }
    if (formuleMode(category, tripNightsOf(blob)) === "circuit") hotelIndex = null;
  } else {
    pax = Math.max(0, Math.floor(Number(input.pax) || 0)) || rooms.reduce((s, r) => s + r.qty * (PAX_PER_ROOM[r.type.toLowerCase()] ?? 1), 0) + children;
    if (!pax) return fail("nombre de voyageurs manquant");
  }
  const body = { totalPax: pax, supplements: input.supplements ?? [], hotels: bodyHotels, category: category?.label, dateFrom: dep.departure.from, dateTo: dep.departure.to };
  // Frais obligatoires (visa…) et activités obligatoires : pour tous les voyageurs, comme sur le site.
  const first = computeServerPrice(blob, body);
  const price = first.verified ? computeServerPrice(blob, { ...body, supplements: withMandatoryExtras(blob, body.supplements, first.pax ?? pax) }) : first;
  if (!price.verified || price.total === null) return fail(price.reason ?? "prix non vérifiable", { departure: dep.departure, departureIndex: dep.index });
  const travelers = price.pax ?? pax;
  const suppTotal = (price.supplements ?? []).reduce((s, x) => s + x.price, 0);
  const season = (price.hotelSupplements ?? []).reduce((s, h) => s + h.amount, 0);
  const base = price.total - suppTotal - season - (price.departureSupplement ?? 0) * travelers;
  // Supplément de saison de chaque hôtel à part (ligne du devis), comme le parcours du site.
  const hotelsJson = withSeasonSupplements(bodyHotels.map((h, i) => ({ ...h, subtotal: i === 0 ? base : 0, pax: travelers })), price.hotelSupplements);
  const period = travelPeriod(dep.departure.from, dep.departure.to, reference);
  const reservation = {
    packageId: pkgRow.id, packageTitle: title, category: category?.label ?? null, hotels: JSON.stringify(hotelsJson), dateFrom: dep.departure.from, dateTo: dep.departure.to ?? dep.departure.from,
    ...(period ?? {}), totalPax: travelers, supplements: price.supplements ?? [], departureSupplement: price.departureSupplement ?? 0, ...(price.departureLabel ? { departureLabel: price.departureLabel } : {}), unitPrices: unitPricesOf(blob), totalEstimate: price.total, priceVerified: true,
  };
  return {
    verified: true, total: price.total, lines: lineItems(reservation, blob), omra: false, pax: travelers, adults: Math.max(0, travelers - children),
    departure: dep.departure, departureIndex: dep.index, categoryIndex: category ? catIdx : null, hotelIndex,
    travelStart: period?.travelStart ?? null, travelEnd: period?.travelEnd ?? null, reservation,
  };
}

/**
 * Lien de réservation pré-rempli, comme bookingPath() du site : départ,
 * formule, hôtel, voyageurs (U-QUOTE-02). Omra : page de réservation Omra.
 */
export function quoteBookingUrl(siteUrl: string, packageId: string, q: Pick<PricedQuote, "omra" | "departureIndex" | "categoryIndex" | "hotelIndex" | "adults">, quoteId: string): string {
  const site = siteUrl.replace(/\/$/, "");
  const u = new URL(q.omra ? `${site}/omra/reserver/${encodeURIComponent(packageId)}` : `${site}/reserver/${encodeURIComponent(packageId)}`);
  if (!q.omra) {
    if (q.departureIndex !== null) u.searchParams.set("depart", String(q.departureIndex));
    if (q.adults > 0) u.searchParams.set("adults", String(q.adults));
    if (q.categoryIndex !== null) u.searchParams.set("formule", String(q.categoryIndex));
    if (q.hotelIndex !== null) u.searchParams.set("hotel", String(q.hotelIndex));
  }
  u.searchParams.set("quote", quoteId);
  u.searchParams.set("utm_source", "devis");
  u.searchParams.set("utm_medium", "app");
  u.searchParams.set("utm_campaign", "devis");
  return u.toString();
}

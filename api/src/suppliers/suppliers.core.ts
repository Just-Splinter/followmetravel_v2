/**
 * Intégration fournisseurs — règles pures, testées dans test/suppliers.test.ts :
 * validation de la configuration, prix de vente en dirhams (change + revente),
 * choix de la règle de revente, application du mapping aux offres brutes.
 */
import {
  BOARDS, BOOKING_STATUSES, MAPPING_ENTITIES, ROOM_TYPES, SUPPLIER_KINDS, type HotelOffer, type MappingEntity, type Money,
  type PriceBreakdown, type RawHotelOffer, type SupplierKind,
} from "./suppliers.model";

export type Result<T> = { value: T } | { error: string };

const clip = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");

/* ── Configuration ──────────────────────────────────────────────────── */

export interface SupplierInput {
  id: string;
  name: string;
  kind: SupplierKind;
  connector: string;
  environment: "test" | "live";
  enabled: boolean;
  priority: number;
  currency: string;
  settings: Record<string, string>;
}

export function validateSupplier(id: string, body: Record<string, unknown>, connectors: string[]): Result<SupplierInput> {
  const sid = String(id ?? "").toLowerCase();
  if (!/^[a-z0-9][a-z0-9-]{1,39}$/.test(sid)) return { error: "Identifiant : lettres minuscules, chiffres et tirets (2 à 40)." };
  const name = clip(body.name, 80);
  if (!name) return { error: "Nom du fournisseur obligatoire." };
  const kind = String(body.kind ?? "") as SupplierKind;
  if (!SUPPLIER_KINDS.includes(kind)) return { error: "Type de fournisseur inconnu." };
  const connector = String(body.connector ?? "");
  if (!connectors.includes(connector)) return { error: "Connecteur inconnu." };
  const environment = body.environment === "live" ? "live" : "test";
  const priority = Number(body.priority ?? 100);
  if (!Number.isInteger(priority) || priority < 0 || priority > 1000) return { error: "Priorité : un entier entre 0 et 1000." };
  const currency = String(body.currency ?? "EUR").toUpperCase();
  if (!/^[A-Z]{3}$/.test(currency)) return { error: "Devise : code ISO à trois lettres (EUR, USD…)." };
  const settings: Record<string, string> = {};
  const raw = body.settings && typeof body.settings === "object" ? (body.settings as Record<string, unknown>) : {};
  for (const [k, v] of Object.entries(raw).slice(0, 20)) {
    if (!/^[a-zA-Z][a-zA-Z0-9_]{0,39}$/.test(k)) continue;
    const s = clip(v, 300);
    if (k.toLowerCase().includes("url") && s && !/^https:\/\//.test(s)) return { error: `${k} : une adresse https:// attendue.` };
    if (s) settings[k] = s;
  }
  return { value: { id: sid, name, kind, connector, environment, enabled: body.enabled === true, priority, currency, settings } };
}

export interface FxInput {
  currency: string;
  rateToMad: number;
  marginPercent: number;
}

export function validateFx(currency: string, body: Record<string, unknown>): Result<FxInput> {
  const c = String(currency ?? "").toUpperCase();
  if (!/^[A-Z]{3}$/.test(c) || c === "MAD") return { error: "Devise : code ISO à trois lettres, autre que MAD." };
  const rate = Number(body.rateToMad);
  if (!Number.isFinite(rate) || rate <= 0 || rate > 1000) return { error: "Taux : combien de dirhams vaut une unité (ex. 10,85 pour 1 EUR)." };
  const margin = Number(body.marginPercent ?? 0);
  if (!Number.isFinite(margin) || margin < 0 || margin > 50) return { error: "Marge de change : entre 0 et 50 %." };
  return { value: { currency: c, rateToMad: rate, marginPercent: margin } };
}

export const MARKUP_UNITS = ["booking", "person", "night", "person_night"] as const;
export type MarkupUnit = (typeof MARKUP_UNITS)[number];

export interface MarkupRule {
  id: string;
  supplierId: string | null;
  kind: SupplierKind;
  countryCode: string | null;
  percent: number;
  fixedMad: number;
  unit: MarkupUnit;
}

export function validateMarkup(body: Record<string, unknown>): Result<Omit<MarkupRule, "id">> {
  const kind = String(body.kind ?? "") as SupplierKind;
  if (!SUPPLIER_KINDS.includes(kind)) return { error: "Type de produit inconnu." };
  const supplierId = body.supplierId ? String(body.supplierId).toLowerCase() : null;
  const countryCode = body.countryCode ? String(body.countryCode).toUpperCase() : null;
  if (countryCode && !/^[A-Z]{2}$/.test(countryCode)) return { error: "Pays : code ISO à deux lettres." };
  const percent = Number(body.percent ?? 0);
  if (!Number.isFinite(percent) || percent < 0 || percent > 200) return { error: "Marge : entre 0 et 200 %." };
  const fixedMad = Number(body.fixedMad ?? 0);
  if (!Number.isFinite(fixedMad) || fixedMad < 0 || fixedMad > 100_000) return { error: "Montant fixe invalide." };
  const unit = String(body.unit ?? "booking") as MarkupUnit;
  if (!MARKUP_UNITS.includes(unit)) return { error: "Unité du montant fixe inconnue." };
  if (percent === 0 && fixedMad === 0) return { error: "Une marge à 0 % et 0 DH ne sert à rien : renseignez l'un des deux." };
  return { value: { supplierId, kind, countryCode, percent, fixedMad, unit } };
}

/* ── Prix de vente ──────────────────────────────────────────────────── */

/** La règle la plus précise : fournisseur + pays (3) > fournisseur (2) > pays (1) > générale (0). */
export function pickRule(rules: MarkupRule[], ctx: { supplierId: string; kind: SupplierKind; country: string }): MarkupRule | null {
  let best: MarkupRule | null = null;
  let bestScore = -1;
  for (const r of rules) {
    if (r.kind !== ctx.kind) continue;
    if (r.supplierId && r.supplierId !== ctx.supplierId) continue;
    if (r.countryCode && r.countryCode !== ctx.country) continue;
    const score = (r.supplierId ? 2 : 0) + (r.countryCode ? 1 : 0);
    if (score > bestScore) {
      best = r;
      bestScore = score;
    }
  }
  return best;
}

export interface FxRate {
  rateToMad: number;
  marginPercent: number;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * Prix de vente en DH. `null` si la devise n'a pas de taux : l'offre n'est alors
 * pas montrée (jamais de prix inventé).
 */
export function sellPrice(
  net: Money,
  fx: Record<string, FxRate>,
  rules: MarkupRule[],
  ctx: { supplierId: string; kind: SupplierKind; country: string; persons: number; nights: number },
): PriceBreakdown | null {
  const currency = net.currency.toUpperCase();
  const rate = currency === "MAD" ? { rateToMad: 1, marginPercent: 0 } : fx[currency];
  if (!rate || !(net.amount >= 0)) return null;
  const netMad = net.amount * rate.rateToMad;
  const fxMarginMad = netMad * (rate.marginPercent / 100);
  const rule = pickRule(rules, ctx);
  let markupMad = 0;
  if (rule) {
    const mult = { booking: 1, person: ctx.persons, night: ctx.nights, person_night: ctx.persons * ctx.nights }[rule.unit];
    markupMad = (netMad + fxMarginMad) * (rule.percent / 100) + rule.fixedMad * Math.max(1, mult);
  }
  return {
    netMad: round2(netMad),
    fxMarginMad: round2(fxMarginMad),
    markupMad: round2(markupMad),
    totalMad: Math.ceil(netMad + fxMarginMad + markupMad - 1e-9),
    ruleId: rule?.id ?? null,
  };
}

/* ── Mapping ────────────────────────────────────────────────────────── */

/** Valeur interne acceptée pour chaque entité. */
export function validInternalValue(entity: MappingEntity, value: string): boolean {
  switch (entity) {
    case "destination":
      return /^[A-Z]{2}(:[^:]{1,60})?$/.test(value);
    case "hotel":
      return value === "supplier" || /^catalog:[a-zA-Z0-9._-]{1,40}$/.test(value);
    case "room":
      return value in ROOM_TYPES;
    case "board":
      return value in BOARDS;
    case "status":
      return value in BOOKING_STATUSES;
  }
}

export const isMappingEntity = (v: unknown): v is MappingEntity => MAPPING_ENTITIES.includes(v as MappingEntity);

/** Table de mapping d'un fournisseur, rangée par entité : code externe → valeur interne (seulement « mapped »). */
export type MappingTable = Record<MappingEntity, Map<string, string>>;

export const emptyTable = (): MappingTable => ({ destination: new Map(), hotel: new Map(), room: new Map(), board: new Map(), status: new Map() });

export interface UnmappedCode {
  entity: MappingEntity;
  code: string;
  label: string;
  sample: Record<string, unknown>;
}

const nightsBetween = (a: string, b: string) => Math.max(1, Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000));

/**
 * Applique le mapping et les prix. Une chambre n'est gardée que si la
 * destination, l'hôtel, le type de chambre, la pension et le statut sont tous
 * mappés et si son prix est calculable ; tout code inconnu est renvoyé dans
 * `unmapped` (file « à mapper »).
 */
export function mapHotelOffers(
  supplierId: string,
  raw: RawHotelOffer[],
  table: MappingTable,
  pricing: { fx: Record<string, FxRate>; rules: MarkupRule[] },
  search: { checkIn: string; checkOut: string; persons: number },
): { offers: HotelOffer[]; unmapped: UnmappedCode[]; dropped: { reason: string; count: number }[] } {
  const unmapped = new Map<string, UnmappedCode>();
  const note = (entity: MappingEntity, code: string, label: string, sample: Record<string, unknown>) => {
    const key = `${entity}|${code}`;
    if (!unmapped.has(key)) unmapped.set(key, { entity, code, label, sample });
  };
  const drops = new Map<string, number>();
  const drop = (reason: string, n = 1) => drops.set(reason, (drops.get(reason) ?? 0) + n);
  const nights = nightsBetween(search.checkIn, search.checkOut);
  const offers: HotelOffer[] = [];

  for (const h of raw) {
    const dest = table.destination.get(h.destinationCode);
    const hotel = table.hotel.get(h.hotelCode);
    if (!dest) note("destination", h.destinationCode, h.destinationLabel, { hotel: h.hotelName });
    if (!hotel) note("hotel", h.hotelCode, h.hotelName, { stars: h.stars, address: h.address ?? "", destination: h.destinationLabel });
    if (!dest || !hotel) {
      drop("hotel_or_destination_unmapped", h.rooms.length);
      for (const r of h.rooms) {
        if (!table.room.has(r.roomCode)) note("room", r.roomCode, r.roomLabel, { hotel: h.hotelName });
        if (!table.board.has(r.boardCode)) note("board", r.boardCode, r.boardLabel, {});
        if (!table.status.has(r.statusCode)) note("status", r.statusCode, r.statusCode, {});
      }
      continue;
    }
    const [country, city = ""] = dest.split(":");
    const rooms: HotelOffer["rooms"] = [];
    for (const r of h.rooms) {
      const room = table.room.get(r.roomCode);
      const board = table.board.get(r.boardCode);
      const status = table.status.get(r.statusCode);
      if (!room) note("room", r.roomCode, r.roomLabel, { hotel: h.hotelName });
      if (!board) note("board", r.boardCode, r.boardLabel, {});
      if (!status) note("status", r.statusCode, r.statusCode, {});
      if (!room || !board || !status) {
        drop("room_unmapped");
        continue;
      }
      const price = sellPrice(r.net, pricing.fx, pricing.rules, { supplierId, kind: "hotel", country, persons: search.persons, nights });
      if (!price) {
        drop(`fx_missing_${r.net.currency.toUpperCase()}`);
        continue;
      }
      rooms.push({ rateKey: r.rateKey, room, board, status, refundable: r.refundable, freeCancellationUntil: r.freeCancellationUntil, net: r.net, price });
    }
    if (!rooms.length) continue;
    rooms.sort((a, b) => a.price.totalMad - b.price.totalMad);
    offers.push({
      supplierId,
      hotelCode: h.hotelCode,
      hotel: hotel === "supplier"
        ? { source: "supplier", catalogId: null, name: h.hotelName, stars: h.stars }
        : { source: "catalog", catalogId: hotel.slice("catalog:".length), name: h.hotelName, stars: h.stars },
      country,
      city: city || h.destinationLabel,
      rooms,
    });
  }
  return { offers, unmapped: [...unmapped.values()], dropped: [...drops.entries()].map(([reason, count]) => ({ reason, count })) };
}

/** Validation d'une recherche d'hôtels venue de l'admin (et plus tard du planificateur). */
export function validateHotelSearch(body: Record<string, unknown>): Result<{ country: string; city: string; checkIn: string; checkOut: string; rooms: { adults: number; children: number[] }[] }> {
  const country = String(body.country ?? "").toUpperCase();
  if (!/^[A-Z]{2}$/.test(country)) return { error: "Pays : code ISO à deux lettres." };
  const day = /^\d{4}-\d{2}-\d{2}$/;
  const checkIn = String(body.checkIn ?? "");
  const checkOut = String(body.checkOut ?? "");
  if (!day.test(checkIn) || !day.test(checkOut) || checkOut <= checkIn) return { error: "Dates : arrivée puis départ (AAAA-MM-JJ), départ après l'arrivée." };
  if (nightsBetween(checkIn, checkOut) > 30) return { error: "30 nuits au plus." };
  const rooms = (Array.isArray(body.rooms) ? body.rooms : [{ adults: 2, children: [] }]).slice(0, 5).map((r) => {
    const x = (r ?? {}) as Record<string, unknown>;
    const adults = Math.min(6, Math.max(1, Number(x.adults) || 1));
    const children = (Array.isArray(x.children) ? x.children : []).map(Number).filter((a) => Number.isInteger(a) && a >= 0 && a < 18).slice(0, 4);
    return { adults, children };
  });
  return { value: { country, city: clip(body.city, 60), checkIn, checkOut, rooms } };
}

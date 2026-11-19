import type { Row } from "../collections/documents.service";
import { reservationTravel } from "../finance/schedule";
import { parseJSON } from "../reservations/pricing";
import { addDays, daysBetween } from "../reservations/travel-dates";
import { participantsOf, type Participant } from "./dossiers.core";
import { passportStatus } from "./rules";

/**
 * Règles des lots 3 et 4 (départs, Omra, voyage, caisse, rentabilité) —
 * fonctions pures, testées dans api/test/mobile-ops.test.ts.
 */

const OPEN = ["pending", "confirmed", "paid"];
const round2 = (n: number) => Math.round(n * 100) / 100;

/* ── Départ : dossiers et voyageurs ───────────────────────────────────── */

/** Dossiers actifs d'un départ (package + date de départ figée). */
export function departureRows(rows: Row[], start: string, statuses = OPEN): Row[] {
  return rows.filter((r) => statuses.includes(String(r.data.status ?? "pending")) && reservationTravel(r.data, r.created_at)?.travelStart === start);
}

export interface DepartureTraveler {
  dossierId: string;
  travelerId: string;
  name: string;
  participant: Participant & Record<string, unknown>;
  phone: string | null;
}

/** Voyageurs d'un départ (voyageurs non saisis : lignes « à compléter »). */
export function departureTravelers(rows: Row[]): DepartureTraveler[] {
  const out: DepartureTraveler[] = [];
  for (const r of rows) {
    const people = participantsOf(r.data);
    const pax = Math.max(Number(r.data.totalPax) || 0, people.length);
    for (let i = 0; i < pax; i++) {
      const p = (people[i] ?? {}) as Participant & Record<string, unknown>;
      out.push({ dossierId: r.id, travelerId: String(p.id ?? i), name: String(p.fullName ?? "").trim() || `${String(r.data.userName ?? "Client")} — voyageur ${i + 1}`, participant: p, phone: (p.phone as string) || null });
    }
  }
  return out;
}

/* ── Omra : étapes du pèlerin ─────────────────────────────────────────── */

export const OMRA_STEPS = {
  photo: ["missing", "received"],
  visa: ["todo", "submitted", "accepted", "refused"],
  vaccine: ["missing", "received"],
  briefing: ["invited", "attended", "absent"],
} as const;
export type OmraStep = keyof typeof OMRA_STEPS;

export interface PilgrimSteps {
  photo: { status: string; at?: string | null; fileId?: string | null };
  visa: { status: string; submittedAt?: string | null; decidedAt?: string | null; note?: string | null; fileId?: string | null };
  vaccine: { status: string; at?: string | null; fileId?: string | null };
  briefing: { status: string; at?: string | null };
}

export function stepsOf(p: Record<string, unknown>): PilgrimSteps {
  const o = (p.omra && typeof p.omra === "object" ? p.omra : {}) as Record<string, Record<string, unknown>>;
  const s = (k: OmraStep, def: string) => ({ ...(o[k] ?? {}), status: OMRA_STEPS[k].includes(o[k]?.status as never) ? String(o[k].status) : def });
  return { photo: s("photo", "missing"), visa: s("visa", "todo"), vaccine: s("vaccine", "missing"), briefing: s("briefing", "invited") } as PilgrimSteps;
}

/** Nouvelle valeur d'une étape (null : statut invalide). */
export function applyStep(current: PilgrimSteps, step: string, status: string, at: string, extra: { fileId?: string | null; note?: string | null }): PilgrimSteps | null {
  if (!(step in OMRA_STEPS) || !OMRA_STEPS[step as OmraStep].includes(status as never)) return null;
  const next = structuredClone(current) as PilgrimSteps & Record<string, Record<string, unknown>>;
  if (step === "visa") {
    next.visa = { ...next.visa, status, ...(status === "submitted" ? { submittedAt: at } : {}), ...(status === "accepted" || status === "refused" ? { decidedAt: at } : {}), ...(extra.note !== undefined ? { note: extra.note } : {}), ...(extra.fileId ? { fileId: extra.fileId } : {}) };
  } else {
    next[step] = { ...next[step], status, at, ...(extra.fileId ? { fileId: extra.fileId } : {}) };
  }
  return next;
}

/** « 38 visas acceptés sur 41 » : synthèse du groupe. */
export function pilgrimSummary(pilgrims: { passportOk: boolean; steps: PilgrimSteps }[]) {
  const count = (f: (p: { passportOk: boolean; steps: PilgrimSteps }) => boolean) => pilgrims.filter(f).length;
  return {
    total: pilgrims.length,
    visaAccepted: count((p) => p.steps.visa.status === "accepted"),
    visaPending: count((p) => p.steps.visa.status === "todo" || p.steps.visa.status === "submitted"),
    visaRefused: count((p) => p.steps.visa.status === "refused"),
    vaccineMissing: count((p) => p.steps.vaccine.status !== "received"),
    photoMissing: count((p) => p.steps.photo.status !== "received"),
    passportMissing: count((p) => !p.passportOk),
  };
}

export function pilgrimView(t: DepartureTraveler, travelEnd: string | null, months: number, balanceDue: number) {
  return { dossierId: t.dossierId, travelerId: t.travelerId, name: t.name, passportOk: passportStatus(t.participant.passportNumber, t.participant.passportExpiry, travelEnd, months).valid, steps: stepsOf(t.participant), balanceDue };
}

/* ── Voyage en cours ──────────────────────────────────────────────────── */

/** Jour du voyage (1 = jour du départ) et nuits ; null hors des dates. Bornes incluses. */
export function tripDay(start: string, end: string, today: string): { day: number; nights: number } | null {
  if (today < start || today > end) return null;
  return { day: daysBetween(start, today) + 1, nights: Math.max(0, daysBetween(start, end)) };
}

export interface Stay {
  city?: string;
  hotel?: string;
  /** Hôtel du catalogue (collection `hotels`) ; sinon `hotel` est un texte libre. */
  hotelId?: string;
  from?: string;
  to?: string;
}

/** Séjour en cours (bornes incluses : jour d'arrivée et jour de départ de l'hôtel). */
export function currentStay<S extends { from?: string | null; to?: string | null }>(stays: S[] | undefined, today: string): S | null {
  return (Array.isArray(stays) ? stays : []).find((s) => s?.from && s?.to && today >= String(s.from).slice(0, 10) && today <= String(s.to).slice(0, 10)) ?? null;
}

/** Vol d'un départ, tel que l'app le lit (date ISO, heures telles que saisies). */
export interface TripFlight {
  number: string | null;
  route: string | null;
  date: string | null;
  dep: string | null;
  arr: string | null;
}

/** Étape d'hébergement d'un départ ; `address`, `phone`, `stars` viennent du catalogue des hôtels. */
export interface TripStay {
  city: string | null;
  hotel: string | null;
  hotelId: string | null;
  from: string | null;
  to: string | null;
  address: string | null;
  phone: string | null;
  stars: number | null;
  current: boolean;
}

/** Fiche du catalogue des hôtels (champs utiles au voyage). */
export interface CatalogueHotel {
  name?: unknown;
  city?: unknown;
  address?: unknown;
  phone?: unknown;
  stars?: unknown;
}

const text = (v: unknown, max = 200): string | null => {
  const s = typeof v === "string" ? v.trim() : typeof v === "number" && Number.isFinite(v) ? String(v) : "";
  return s ? s.slice(0, max) : null;
};
/** Clé de tri d'une heure « 9:05 », « 09h05 » → « 09:05 » (affichage : valeur saisie). */
const timeKey = (v: string | null) => {
  const m = v?.match(/^(\d{1,2})\s*[:hH.]\s*(\d{2})/);
  return m ? `${m[1].padStart(2, "0")}:${m[2]}` : v ?? "";
};
/** Tri : les dates absentes en dernier, ordre de saisie conservé à égalité. */
const byDate = (a: string | null, b: string | null) => (a === b ? 0 : !a ? 1 : !b ? -1 : a.localeCompare(b));

/** Vols saisis au dashboard : champs normalisés, lignes vides écartées, tri par date puis heure de départ. */
export function normalizeFlights(raw: unknown, iso: (v: unknown) => string | null): TripFlight[] {
  return (Array.isArray(raw) ? raw : [])
    .filter((f): f is Record<string, unknown> => !!f && typeof f === "object")
    .map((f) => ({ number: text(f.number, 20), route: text(f.route, 80), date: iso(f.date), dep: text(f.dep, 10), arr: text(f.arr, 10) }))
    .filter((f) => f.number || f.route || f.date || f.dep || f.arr)
    .map((f, i) => ({ f, i }))
    .sort((a, b) => byDate(a.f.date, b.f.date) || timeKey(a.f.dep).localeCompare(timeKey(b.f.dep)) || a.i - b.i)
    .map(({ f }) => f);
}

/**
 * Étapes d'hébergement : dates ISO, tri par arrivée, hôtel du catalogue résolu
 * (son nom l'emporte sur le texte saisi). Une étape sans `hotelId` garde son texte libre.
 */
export function normalizeStays(raw: unknown, iso: (v: unknown) => string | null, hotels: Map<string, CatalogueHotel>, today: string): TripStay[] {
  const stays = (Array.isArray(raw) ? raw : [])
    .filter((s): s is Record<string, unknown> => !!s && typeof s === "object")
    .map((s) => {
      const hotelId = text(s.hotelId, 100);
      const h = hotelId ? hotels.get(hotelId) : undefined;
      const stars = Number(h?.stars);
      return {
        city: text(s.city, 60) ?? text(h?.city, 60), hotel: text(h?.name) ?? text(s.hotel), hotelId,
        from: iso(s.from), to: iso(s.to),
        address: text(h?.address, 300), phone: text(h?.phone, 30), stars: Number.isInteger(stars) && stars >= 1 && stars <= 5 ? stars : null,
        current: false,
      };
    })
    .filter((s) => s.city || s.hotel || s.from || s.to)
    .map((s, i) => ({ s, i }))
    .sort((a, b) => byDate(a.s.from, b.s.from) || a.i - b.i)
    .map(({ s }) => s);
  const now = currentStay(stays, today);
  if (now) now.current = true;
  return stays;
}

/* ── Liste des chambres ───────────────────────────────────────────────── */

export const ROOM_KINDS = ["quad", "triple", "double", "single"] as const;
export const ROOM_SIZE: Record<string, number> = { quad: 4, triple: 3, double: 2, single: 1 };

export interface RoomingTraveler {
  dossierId: string;
  travelerId?: string;
  name: string;
}
export interface Rooming {
  hotels: { name: string; city?: string; rooms: { type: string; travelers: RoomingTraveler[] }[] }[];
}

const travelerKey = (t: { dossierId: string; travelerId?: string; name?: string }) => `${t.dossierId}:${t.travelerId ?? t.name ?? ""}`;

/** Voyageurs du départ sans chambre (dans au moins un hôtel de la liste). */
export function unassigned(rooming: Rooming, travelers: DepartureTraveler[]): RoomingTraveler[] {
  if (!rooming.hotels.length) return travelers.map((t) => ({ dossierId: t.dossierId, travelerId: t.travelerId, name: t.name }));
  const placed = new Set<string>();
  for (const h of rooming.hotels) for (const r of h.rooms) for (const t of r.travelers) placed.add(travelerKey(t));
  return travelers.filter((t) => !placed.has(travelerKey(t))).map((t) => ({ dossierId: t.dossierId, travelerId: t.travelerId, name: t.name }));
}

/**
 * Liste envoyée par l'app → liste validée : types connus, voyageurs du
 * départ seulement, pas plus de voyageurs que la chambre n'en accueille,
 * un voyageur dans une seule chambre par hôtel. Erreur lisible sinon.
 */
export function parseRooming(raw: unknown, travelers: DepartureTraveler[]): Rooming | { error: string } {
  const hotels = Array.isArray((raw as Rooming)?.hotels) ? (raw as Rooming).hotels : Array.isArray(raw) ? (raw as Rooming["hotels"]) : null;
  if (!hotels) return { error: "hotels : liste attendue." };
  const known = new Map(travelers.map((t) => [travelerKey(t), t]));
  const out: Rooming = { hotels: [] };
  for (const h of hotels.slice(0, 10)) {
    const name = String(h?.name ?? "").trim().slice(0, 120);
    if (!name) return { error: "Nom d'hôtel manquant." };
    const seen = new Set<string>();
    const rooms = [];
    for (const r of Array.isArray(h.rooms) ? h.rooms.slice(0, 200) : []) {
      if (!ROOM_KINDS.includes(r?.type as never)) return { error: `Type de chambre inconnu : ${String(r?.type)}.` };
      const list: RoomingTraveler[] = [];
      for (const t of Array.isArray(r.travelers) ? r.travelers : []) {
        const k = travelerKey(t);
        const real = known.get(k);
        if (!real) return { error: `Voyageur inconnu sur ce départ : ${String(t?.name ?? t?.travelerId ?? "")}.` };
        if (seen.has(k)) return { error: `${real.name} est dans deux chambres de ${name}.` };
        seen.add(k);
        list.push({ dossierId: real.dossierId, travelerId: real.travelerId, name: real.name });
      }
      if (list.length > ROOM_SIZE[r.type]) return { error: `Chambre ${r.type} : ${list.length} voyageurs pour ${ROOM_SIZE[r.type]} places.` };
      rooms.push({ type: r.type, travelers: list });
    }
    out.hotels.push({ name, city: String(h.city ?? "").slice(0, 60) || undefined, rooms });
  }
  return out;
}

/* ── Caisse ───────────────────────────────────────────────────────────── */

export const CASH_METHODS = ["cash", "transfer", "card", "cheque"] as const;
export const contractMethod = (m: unknown) => (m === "check" ? "cheque" : m === "credit" ? "credit" : CASH_METHODS.includes(m as never) ? String(m) : "other");
/** Règlement par avoir : diminue le reste dû du dossier, mais ce n'est pas un encaissement. */
export const isCreditPayment = (p: { method?: unknown }) => p.method === "credit";

/**
 * Totaux par mode = somme des encaissements du jour ; espèces attendues =
 * encaissements − dépenses et remboursements en espèces. Les règlements par
 * avoir ne sont ni des espèces ni un encaissement (creditsApplied à part).
 */
export function cashTotals(allPayments: { amount: number; method: string }[], expenses: { amount: number; method: string }[]) {
  const byMethod: Record<string, number> = { cash: 0, transfer: 0, card: 0, cheque: 0 };
  const payments = allPayments.filter((p) => !isCreditPayment(p));
  const creditsApplied = round2(allPayments.filter(isCreditPayment).reduce((s, p) => s + p.amount, 0));
  for (const p of payments) {
    const m = contractMethod(p.method);
    byMethod[m] = round2((byMethod[m] ?? 0) + p.amount);
  }
  const cashOut = expenses.filter((e) => contractMethod(e.method) === "cash").reduce((s, e) => s + e.amount, 0);
  return { byMethod, creditsApplied, collected: round2(payments.reduce((s, p) => s + p.amount, 0)), expenses: round2(expenses.reduce((s, e) => s + e.amount, 0)), expectedCash: round2(byMethod.cash - cashOut) };
}

/* ── Avoirs ───────────────────────────────────────────────────────────── */

export const creditNumber = (year: number, n: number) => `AV-${year}-${String(n).padStart(4, "0")}`;

export function creditStatus(c: { status: string; expires_at: string | Date }, today: string): "open" | "used" | "expired" {
  if (c.status === "used") return "used";
  const d = c.expires_at;
  const exp = d instanceof Date ? `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}` : String(d).slice(0, 10);
  return exp < today ? "expired" : "open";
}

/* ── Rentabilité ──────────────────────────────────────────────────────── */

export interface SupplierCost {
  supplier?: string;
  label?: string;
  amount?: unknown;
  perPax?: unknown;
  dueDate?: string;
  paidAt?: string | null;
}

export const supplierCostsOf = (raw: unknown): SupplierCost[] => {
  const v = parseJSON<SupplierCost[]>(raw, []);
  return Array.isArray(v) ? v.filter((c) => c && Number(c.amount) > 0) : [];
};

/** Coûts fournisseurs d'un départ : fixes (groupe) et variables (par voyageur). */
export function splitCosts(costs: SupplierCost[]) {
  return {
    fixed: round2(costs.filter((c) => !c.perPax).reduce((s, c) => s + Number(c.amount), 0)),
    perPax: round2(costs.filter((c) => !!c.perPax).reduce((s, c) => s + Number(c.amount), 0)),
  };
}

/**
 * Point mort : places à vendre pour couvrir les coûts fixes =
 * ⌈ coûts fixes ÷ (prix moyen − coût variable par voyageur) ⌉.
 * 0 sans coût fixe ; null si chaque voyageur coûte autant ou plus qu'il ne
 * rapporte (jamais rentable) ou sans prix.
 */
export function breakEvenSeats(fixedCosts: number, avgPrice: number, variablePerPax: number): number | null {
  if (!(fixedCosts > 0)) return 0;
  const unit = avgPrice - variablePerPax;
  if (!(avgPrice > 0) || !(unit > 0)) return null;
  return Math.ceil(fixedCosts / unit - 1e-9);
}

/** Échéances fournisseurs non réglées dans les N prochains jours (montant × voyageurs si « par voyageur »). */
export function supplierDues(departures: { title: string; start: string; pax: number; costs: SupplierCost[] }[], today: string, days = 30) {
  const until = addDays(today, days);
  const out: { name: string; label: string; amount: number; dueDate: string; departure: string }[] = [];
  for (const d of departures) {
    for (const c of d.costs) {
      if (c.paidAt || !c.dueDate || c.dueDate > until) continue;
      out.push({ name: String(c.supplier ?? ""), label: String(c.label ?? ""), amount: round2(Number(c.amount) * (c.perPax ? Math.max(0, d.pax) : 1)), dueDate: c.dueDate, departure: `${d.title} — ${d.start}` });
    }
  }
  return out.sort((a, b) => a.dueDate.localeCompare(b.dueDate));
}

/* ── Équipe ───────────────────────────────────────────────────────────── */

export function median(values: number[]): number | null {
  const v = values.filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  if (!v.length) return null;
  const mid = Math.floor(v.length / 2);
  return v.length % 2 ? v[mid] : (v[mid - 1] + v[mid]) / 2;
}

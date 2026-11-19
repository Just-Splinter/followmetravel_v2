import type { Agency } from "../agency/agency";
import type { Row } from "../collections/documents.service";
import { financeOf } from "../finance/schedule";
import { parseJSON } from "../reservations/pricing";
import { phoneKey, toE164 } from "./rules";
import { bookingSortKey, summaryBooking, type SummaryBooking } from "./booking.core";
import { STAGES, isStage, stageOf, type Stage } from "./stage";

/**
 * Dossiers de l'app (réservations et prospects) : résumé, filtres, tri,
 * pagination par curseur, compteurs du pipeline — fonctions pures, testées
 * dans api/test/mobile-dossiers.test.ts. Les compteurs et les listes viennent
 * des mêmes résumés : ils correspondent toujours.
 */

export type DossierSource = "site" | "chat" | "whatsapp" | "quote" | "manual";

export interface DossierSummary {
  id: string;
  kind: "reservation" | "prospect";
  ref: string | null;
  clientName: string;
  phone: string | null;
  title: string;
  dateFrom: string | null;
  pax: number;
  total: number;
  paid: number;
  stage: Stage;
  status: string;
  isNew: boolean;
  overdue: boolean;
  assignedTo: string | null;
  source: DossierSource;
  updatedAt: string;
  /** Pré-réservation du parcours en ligne (docs/parcours-reservation.md) ; absent pour les autres dossiers. */
  booking?: SummaryBooking;
}

/** Résumé + éléments internes utiles aux écrans (jamais renvoyés tels quels). */
export interface DossierItem {
  summary: DossierSummary;
  email: string | null;
  overdueAmount: number;
  remaining: number;
  packageId: string | null;
  travelStart: string | null;
  travelEnd: string | null;
  createdAt: string;
  /** Voyageurs sans passeport complet (réservations). */
  missingPassports: number;
  /** Encaissements (date, montant) : chiffres du jour et du mois. */
  payments: { date: string; amount: number; method: string }[];
}

export interface Participant {
  id?: string;
  fullName?: string;
  phone?: string;
  email?: string;
  passportNumber?: string;
  passportExpiry?: string;
  birthDate?: string;
  type?: string;
}

export const participantsOf = (data: Record<string, unknown>): Participant[] => {
  const list = parseJSON<Participant[]>(data.participants, []);
  return Array.isArray(list) ? list.filter((p) => p && typeof p === "object") : [];
};

const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);

export function reservationSource(data: Record<string, unknown>): DossierSource {
  if (data.source === "chat" || data.source === "whatsapp") return data.source;
  if (data.quoteId) return "quote";
  // Pré-réservation du site : envoyée sans compte client, elle vient bien du site.
  if (data.bookingFlow === "prereservation") return "site";
  return data.userId ? "site" : "manual";
}

export function prospectSource(data: Record<string, unknown>): DossierSource {
  const s = String(data.source ?? "");
  if (s === "chat" || s === "whatsapp") return s;
  if (s === "quote") return "quote";
  if (s === "contact" || s === "newsletter") return "site";
  return "manual";
}

export function reservationItem(row: Pick<Row, "id" | "data" | "created_at" | "updated_at">, agency: Agency, today: string, now = Date.now()): DossierItem {
  const d = row.data;
  const f = financeOf(d, row.created_at, agency, today);
  const people = participantsOf(d);
  const lead = people[0] ?? {};
  const pax = Number(d.totalPax) || people.length || 0;
  const complete = people.filter((p) => str(p.passportNumber) && str(p.passportExpiry)).length;
  const summary: DossierSummary = {
    id: row.id,
    kind: "reservation",
    ref: str(d.ref),
    clientName: str(d.userName) ?? str(lead.fullName) ?? "Client",
    phone: toE164(lead.phone) ?? str(lead.phone),
    title: str(d.packageTitle) ?? "Voyage",
    dateFrom: f.travel?.travelStart ?? null,
    pax,
    total: f.total,
    paid: f.paid,
    stage: stageOf({ kind: "reservation", status: d.status as string, total: f.total, paid: f.paid, travelStart: f.travel?.travelStart, travelEnd: f.travel?.travelEnd, today }),
    status: String(d.status ?? "pending"),
    isNew: !d.openedAt,
    overdue: f.overdue > 0 && ["pending", "confirmed", "paid"].includes(String(d.status ?? "pending")),
    assignedTo: str(d.assignedTo),
    source: reservationSource(d),
    updatedAt: row.updated_at.toISOString(),
  };
  const booking = summaryBooking(d, row.created_at, now);
  if (booking) summary.booking = booking;
  return {
    summary,
    email: str(d.userEmail) ?? str(lead.email),
    overdueAmount: summary.overdue ? f.overdue : 0,
    remaining: f.remaining,
    packageId: str(d.packageId),
    travelStart: f.travel?.travelStart ?? null,
    travelEnd: f.travel?.travelEnd ?? null,
    createdAt: row.created_at.toISOString(),
    missingPassports: Math.max(0, pax - complete),
    payments: parseJSON<{ date?: unknown; amount?: unknown; method?: unknown }[]>(d.payments, [])
      .filter((p) => p && typeof p.date === "string")
      .map((p) => ({ date: String(p.date).slice(0, 10), amount: Number(p.amount) || 0, method: String(p.method ?? "other") })),
  };
}

/* ── Prospects (fiches `clients`) ─────────────────────────────────────── */

export interface LeadRequest {
  destination: string | null;
  dates: string | null;
  pax: number | null;
  budget: string | null;
  message: string | null;
}

/** Notes d'une fiche : « [source — AAAA-MM-JJ(— auteur)] texte » par entrée (format des formulaires du site). */
export function parseNotes(notes: unknown): { at: string | null; source: string | null; author: string | null; text: string }[] {
  const out: { at: string | null; source: string | null; author: string | null; text: string }[] = [];
  for (const line of String(notes ?? "").split("\n")) {
    const m = /^\[([^\]—]+?) — (\d{4}-\d{2}-\d{2})(?: — ([^\]]+))?\]\s?(.*)$/.exec(line);
    if (m) out.push({ source: m[1].trim(), at: m[2], author: m[3]?.trim() ?? null, text: m[4].trim() });
    else if (line.trim() && out.length) out[out.length - 1].text = `${out[out.length - 1].text}\n${line.trim()}`.trim();
    else if (line.trim()) out.push({ source: null, at: null, author: null, text: line.trim() });
  }
  return out;
}

const field = (text: string, label: string) => new RegExp(`${label} : ([^·\\n]+)`).exec(text)?.[1]?.trim() ?? null;

/** Demande du prospect : structurée (formulaires récents) ou relue dans ses notes. */
export function leadRequest(data: Record<string, unknown>): LeadRequest {
  const r = (data.request && typeof data.request === "object" ? data.request : null) as Record<string, unknown> | null;
  const pax = (v: unknown) => {
    const n = parseInt(String(v ?? ""), 10);
    return Number.isFinite(n) && n > 0 ? n : null;
  };
  if (r) return { destination: str(r.destination), dates: str(r.dates), pax: pax(r.pax), budget: str(r.budget), message: str(r.message) };
  const entries = parseNotes(data.notes).filter((e) => e.source && e.source !== "newsletter" && e.source !== "note");
  const last = entries[entries.length - 1]?.text ?? "";
  const [first, ...rest] = last.split("\n");
  const structured = /(Destination|Période|Voyageurs|Budget) : /.test(first);
  return {
    destination: field(last, "Destination"),
    dates: field(last, "Période"),
    pax: pax(field(last, "Voyageurs")),
    budget: field(last, "Budget"),
    message: (structured ? rest.join("\n") : last).trim() || null,
  };
}

/** Une fiche client est un prospect si elle n'est pas une simple inscription à la newsletter. */
export function isProspectRow(data: Record<string, unknown>): boolean {
  if (data.source === "newsletter" && !data.request && !parseNotes(data.notes).some((e) => e.source && e.source !== "newsletter")) return false;
  return true;
}

export function prospectItem(row: Pick<Row, "id" | "data" | "created_at" | "updated_at">, today: string, quoteSent: boolean): DossierItem {
  const d = row.data;
  const req = leadRequest(d);
  const lost = !!(d.lost && typeof d.lost === "object");
  const summary: DossierSummary = {
    id: row.id,
    kind: "prospect",
    ref: null,
    clientName: str(d.name) ?? str(d.email) ?? "Prospect",
    phone: toE164(d.phone) ?? str(d.phone),
    title: req.destination ?? "Demande de voyage",
    dateFrom: null,
    pax: req.pax ?? 0,
    total: 0,
    paid: 0,
    stage: stageOf({ kind: "prospect", lost, quoteSent, today }),
    status: lost ? "lost" : "open",
    isNew: !d.openedAt,
    overdue: false,
    assignedTo: str(d.assignedTo),
    source: prospectSource(d),
    updatedAt: row.updated_at.toISOString(),
  };
  return { summary, email: str(d.email), overdueAmount: 0, remaining: 0, packageId: null, travelStart: null, travelEnd: null, createdAt: row.created_at.toISOString(), missingPassports: 0, payments: [] };
}

/** Clés (email, téléphone) des clients qui ont déjà une réservation : leurs fiches ne sont plus des prospects. */
export function reservationKeys(items: DossierItem[]) {
  const emails = new Set<string>();
  const phones = new Set<string>();
  for (const i of items) {
    if (i.email) emails.add(i.email.toLowerCase());
    const k = phoneKey(i.summary.phone);
    if (k) phones.add(k);
  }
  return { emails, phones };
}

export function hasReservation(data: Record<string, unknown>, keys: { emails: Set<string>; phones: Set<string> }) {
  const email = str(data.email)?.toLowerCase();
  const phone = phoneKey(data.phone);
  return (!!email && keys.emails.has(email)) || (!!phone && keys.phones.has(phone));
}

/* ── Filtres, tri, curseur ────────────────────────────────────────────── */

export interface DossierQuery {
  stage?: string | null;
  filter?: string | null;
  q?: string | null;
  userId: string;
}

export function matchesQuery(i: DossierItem, q: string): boolean {
  const text = q.trim().toLowerCase();
  if (!text) return true;
  const key = phoneKey(q);
  if (key && i.summary.phone && phoneKey(i.summary.phone) === key) return true;
  const hay = [i.summary.clientName, i.summary.ref, i.summary.title, i.email].filter(Boolean).join(" ").toLowerCase();
  return hay.includes(text);
}

export function filterDossiers(items: DossierItem[], o: DossierQuery): DossierItem[] {
  // `stage=new` (cible « À traiter » de l'écran Aujourd'hui) = filter=new.
  const stage = o.stage === "new" ? null : o.stage;
  const filter = o.stage === "new" ? "new" : o.filter;
  return items.filter((i) => {
    if (stage && isStage(stage) && i.summary.stage !== stage) return false;
    if (filter === "new" && !i.summary.isNew) return false;
    if (filter === "overdue" && !i.summary.overdue) return false;
    if (filter === "mine" && i.summary.assignedTo !== o.userId) return false;
    // File des pré-réservations en cours (étude, offre, acompte, reçu à vérifier).
    if (filter === "prereservation" && !i.summary.booking?.step) return false;
    if (o.q && !matchesQuery(i, o.q)) return false;
    return true;
  });
}

/** Nouveaux d'abord, puis modifiés le plus récemment ; id pour départager. */
export function compareDossiers(a: DossierSummary, b: DossierSummary): number {
  if (a.isNew !== b.isNew) return a.isNew ? -1 : 1;
  if (a.updatedAt !== b.updatedAt) return a.updatedAt < b.updatedAt ? 1 : -1;
  const ka = `${a.kind}:${a.id}`;
  const kb = `${b.kind}:${b.id}`;
  return ka < kb ? 1 : ka > kb ? -1 : 0;
}

type CursorKey = Pick<DossierSummary, "isNew" | "updatedAt" | "kind" | "id">;

export const encodeCursor = (s: CursorKey) => Buffer.from(JSON.stringify([s.isNew ? 1 : 0, s.updatedAt, s.kind, s.id])).toString("base64url");

export function decodeCursor(raw: unknown): CursorKey | null {
  if (typeof raw !== "string" || !raw || raw.length > 300) return null;
  try {
    const [n, u, k, i] = JSON.parse(Buffer.from(raw, "base64url").toString("utf8"));
    if (typeof u !== "string" || (k !== "reservation" && k !== "prospect") || typeof i !== "string") return null;
    return { isNew: n === 1, updatedAt: u, kind: k, id: i };
  } catch {
    return null;
  }
}

/** Page suivant le curseur (clé du dernier élément de la page précédente). */
export function pageOf(items: DossierSummary[], cursor: unknown, limit: number): { items: DossierSummary[]; nextCursor: string | null } {
  const sorted = [...items].sort(compareDossiers);
  const after = decodeCursor(cursor);
  const start = after ? sorted.filter((s) => compareDossiers(s as DossierSummary, after as DossierSummary) > 0) : sorted;
  const page = start.slice(0, limit);
  return { items: page, nextCursor: start.length > limit ? encodeCursor(page[page.length - 1]) : null };
}

/**
 * File des pré-réservations (`filter=prereservation`) : à étudier d'abord, les plus anciennes en
 * tête (délai d'alerte), puis les reçus à vérifier, puis offres et acomptes par échéance.
 */
export function compareBooking(a: Pick<DossierSummary, "id" | "booking">, b: Pick<DossierSummary, "id" | "booking">): number {
  const [ra, ka] = a.booking ? bookingSortKey(a.booking) : [9, ""];
  const [rb, kb] = b.booking ? bookingSortKey(b.booking) : [9, ""];
  if (ra !== rb) return ra - rb;
  if (ka !== kb) return ka < kb ? -1 : 1;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

type BookingCursor = { rank: number; key: string; id: string };
const bookingCursorOf = (s: Pick<DossierSummary, "id" | "booking">): BookingCursor => {
  const [rank, key] = s.booking ? bookingSortKey(s.booking) : [9, ""];
  return { rank, key, id: s.id };
};
const compareToCursor = (s: DossierSummary, c: BookingCursor) => {
  const k = bookingCursorOf(s);
  if (k.rank !== c.rank) return k.rank - c.rank;
  if (k.key !== c.key) return k.key < c.key ? -1 : 1;
  return k.id < c.id ? -1 : k.id > c.id ? 1 : 0;
};

/** Page de la file des pré-réservations, curseur propre à ce tri (`["b", rang, clé, id]`). */
export function bookingPageOf(items: DossierSummary[], cursor: unknown, limit: number): { items: DossierSummary[]; nextCursor: string | null } {
  const sorted = [...items].sort(compareBooking);
  let after: BookingCursor | null = null;
  if (typeof cursor === "string" && cursor && cursor.length <= 300) {
    try {
      const [tag, rank, key, id] = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8"));
      if (tag === "b" && typeof rank === "number" && typeof key === "string" && typeof id === "string") after = { rank, key, id };
    } catch {
      after = null;
    }
  }
  const start = after ? sorted.filter((s) => compareToCursor(s, after!) > 0) : sorted;
  const page = start.slice(0, limit);
  const last = page[page.length - 1];
  const encode = (c: BookingCursor) => Buffer.from(JSON.stringify(["b", c.rank, c.key, c.id])).toString("base64url");
  return { items: page, nextCursor: start.length > limit && last ? encode(bookingCursorOf(last)) : null };
}

export function pipelineCounts(items: DossierItem[]): Record<Stage, number> {
  const counts = Object.fromEntries(STAGES.map((s) => [s, 0])) as Record<Stage, number>;
  for (const i of items) counts[i.summary.stage]++;
  return counts;
}

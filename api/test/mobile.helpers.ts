// Outils des tests de l'app mobile : dépôt en mémoire (mêmes méthodes que
// MobileRepo, verrou par dossier pour simuler SELECT … FOR UPDATE, clé
// unique des encaissements), fiche agence, appelants par rôle, services
// assemblés comme dans AppModule.
import { vi } from "vitest";
import { DEFAULT_AGENCY, type Agency } from "../src/agency/agency";
import type { Row } from "../src/collections/documents.service";
import type { Caller } from "../src/collections/policies";
import { ApiError, notFound } from "../src/common/errors";
import { ApprovalsService } from "../src/mobile/approvals.service";
import { ChangesService } from "../src/mobile/changes.service";
import { ClientsService } from "../src/mobile/clients.service";
import { DossiersService } from "../src/mobile/dossiers.service";
import { MobileRepo, compactReservation, type ApprovalRow, type PaymentRef, type PaymentTx, type PendingReply, type QuoteRow } from "../src/mobile/mobile.repo";
import { DeparturesService, KpisService, TodayService } from "../src/mobile/overview.service";
import { PaymentsService } from "../src/mobile/payments.service";
import { QuotesService } from "../src/mobile/quotes.service";
import { TravelersService } from "../src/mobile/travelers.service";
import { todayIso, addDays } from "../src/reservations/travel-dates";
import type { Config } from "../src/config";

export const caller = (id: string, roles: Caller["roles"], name = id): Caller => ({ id, name, roles, isAdmin: roles.includes("admin"), isStaff: roles.length > 0 });
export const ADMIN = caller("admin1", ["admin"], "Gérant");
export const AGENT = caller("agent1", ["agent"], "Nadia");
export const AGENT2 = caller("agent2", ["agent"], "Karim");
export const COMPTA = caller("compta1", ["accounting"], "Comptable");

export const TODAY = todayIso();
export const inDays = (n: number) => addDays(TODAY, n);
/** JJ/MM d'une date AAAA-MM-JJ. */
export const ddmm = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;

let seq = 0;
export const nextId = (p = "id") => `${p}${String(++seq).padStart(6, "0")}`;

export class MemRepo extends MobileRepo {
  tables = new Map<string, Map<string, Row>>();
  refs = new Map<string, PaymentRef>();
  approvalRows: ApprovalRow[] = [];
  quoteRows: QuoteRow[] = [];
  replies: PendingReply[] = [];
  pending = { replies: 0, posts: 0, campaigns: 0, requests: 0 };
  users = new Map<string, string>([["admin1", "Gérant"], ["agent1", "Nadia"], ["agent2", "Karim"], ["compta1", "Comptable"]]);
  conversations: { id: string; channel: string; status: string; last_message_at: Date | null; unread: number; contact_id: string; summary: string | null; phone: string | null }[] = [];
  private locks = new Map<string, Promise<void>>();
  /** Pause dans la transaction (tests de concurrence). */
  txDelay = 0;

  constructor() {
    super(null as never, null as never);
  }

  col(name: string) {
    if (!this.tables.has(name)) this.tables.set(name, new Map());
    return this.tables.get(name)!;
  }

  put(collection: string, id: string, data: Record<string, unknown>, created = new Date(Date.now() - 86_400_000), updated?: Date) {
    const row: Row = { collection, id, data: { ...data }, created_at: created, updated_at: updated ?? created };
    this.col(collection).set(id, row);
    return row;
  }

  // Même projection que la base (RES_COMPACT) : un champ oublié dans la requête casse les tests.
  override async reservations() { return [...this.col("reservations").values()].map((r) => ({ ...r, data: compactReservation(r.data) })); }
  override async reservationsOfPackage(packageId: string) { return [...this.col("reservations").values()].filter((r) => r.data.packageId === packageId).map((r) => ({ ...r, data: { ...r.data } })); }
  override async clients() { return [...this.col("clients").values()].map((r) => ({ ...r, data: { ...r.data } })); }
  override async products() { return [...this.col("products").values()]; }
  override async findRow(collection: string, id: string) {
    const r = this.col(collection).get(id);
    if (!r) throw notFound("document_not_found", "Document introuvable.");
    return { ...r, data: structuredClone(r.data) };
  }
  override async findRowOrNull(collection: string, id: string) { return this.findRow(collection, id).catch(() => null); }
  override async patch(collection: string, id: string, patch: Record<string, unknown>) {
    const r = this.col(collection).get(id);
    if (!r) throw notFound("document_not_found", "Document introuvable.");
    r.data = { ...r.data, ...structuredClone(patch) };
    r.updated_at = new Date();
  }
  /** Relecture sous verrou (DocumentsService.mutateLocked) : une écriture à la fois par document. */
  override async mutateLocked<T>(collection: string, id: string, fn: (row: Row) => Promise<{ patch: Record<string, unknown> | null; result: T }> | { patch: Record<string, unknown> | null; result: T }): Promise<T> {
    const key = `${collection}/${id}`;
    const previous = this.locks.get(key) ?? Promise.resolve();
    let release!: () => void;
    const mine = new Promise<void>((r) => (release = r));
    this.locks.set(key, previous.then(() => mine));
    await previous;
    try {
      const r = this.col(collection).get(id);
      if (!r) throw notFound("document_not_found", "Document introuvable.");
      const { patch, result } = await fn(structuredClone(r));
      if (patch && Object.keys(patch).length) await this.patch(collection, id, patch);
      return result;
    } finally {
      release();
    }
  }
  override async unset(collection: string, id: string, keys: string[]) {
    const r = this.col(collection).get(id)!;
    for (const k of keys) delete r.data[k];
  }
  override async insert(collection: string, id: string, data: Record<string, unknown>) {
    if (this.col(collection).has(id)) throw new ApiError(409, "document_already_exists", "existe");
    this.put(collection, id, data, new Date(), new Date());
  }
  override async markOpened(collection: string, id: string, at: string, by: string) {
    const r = this.col(collection).get(id)!;
    if (r.data.openedAt) return false;
    r.data = { ...r.data, openedAt: at, openedBy: by };
    return true;
  }
  audits: { collection: string; id: string; at: Date; user_name: string | null; action: string; changes: Record<string, unknown> | null; message: string | null }[] = [];
  override async auditOf(collection: string, id: string) { return this.audits.filter((a) => a.collection === collection && a.id === id); }
  override async clientIdFor(email: string | null, key: string | null) {
    const rows = [...this.col("clients").values()].sort((a, b) => a.created_at.getTime() - b.created_at.getTime());
    const byEmail = email ? rows.find((r) => String(r.data.email ?? "").toLowerCase() === email) : undefined;
    const byPhone = key ? rows.find((r) => String(r.data.phone ?? "").replace(/[^0-9]/g, "").slice(-9) === key) : undefined;
    return (byEmail ?? byPhone)?.id ?? null;
  }
  override async userNames(ids: string[]) { return new Map(ids.filter((i) => this.users.has(i)).map((i) => [i, this.users.get(i)!])); }
  override async staffIds() { return [...this.users.keys()]; }

  override async paymentByRef(ref: string) { return this.refs.get(ref) ?? null; }
  override async withReservationLock<T>(id: string, fn: (tx: PaymentTx) => Promise<T>): Promise<T> {
    const previous = this.locks.get(id) ?? Promise.resolve();
    let release!: () => void;
    const current = new Promise<void>((r) => (release = r));
    this.locks.set(id, previous.then(() => current));
    await previous;
    const before = this.col("reservations").get(id);
    if (!before) {
      release();
      throw notFound("document_not_found", "Dossier introuvable.");
    }
    const snapshot = structuredClone(before.data);
    const staged: { refs: PaymentRef[]; patch: Record<string, unknown> | null } = { refs: [], patch: null };
    try {
      const result = await fn({
        reservation: { ...before, data: snapshot },
        paymentByRef: async (ref) => this.refs.get(ref) ?? staged.refs.find((r) => r.client_ref === ref) ?? null,
        insertRef: async (r) => {
          if (this.refs.has(r.client_ref)) return false;
          staged.refs.push({ ...r, created_at: new Date() });
          return true;
        },
        patchReservation: async (patch) => {
          if (this.txDelay) await new Promise((res) => setTimeout(res, this.txDelay));
          staged.patch = patch;
        },
      });
      // COMMIT
      for (const r of staged.refs) this.refs.set(r.client_ref, r);
      if (staged.patch) await this.patch("reservations", id, staged.patch);
      return result;
    } finally {
      release();
    }
  }

  override async pendingCounts() { return { ...this.pending, requests: this.approvalRows.filter((a) => a.status === "pending").length }; }
  override async pendingReplies() { return this.replies; }
  override async pendingPosts() { return []; }
  override async pendingCampaigns() { return []; }
  override async approvals(status: string | null) { return this.approvalRows.filter((a) => !status || a.status === status); }
  override async approval(id: string) { return this.approvalRows.find((a) => a.id === id) ?? null; }
  override async approvalsOf(reservationId: string) { return this.approvalRows.filter((a) => a.reservation_id === reservationId); }
  override async insertApproval(a: Pick<ApprovalRow, "id" | "kind" | "reservation_id" | "payload" | "requested_by" | "requested_by_name">) {
    if (this.approvalRows.some((x) => x.reservation_id === a.reservation_id && x.kind === a.kind && x.status === "pending")) {
      throw new ApiError(409, "request_pending", "Une demande de ce type attend déjà la validation du gérant pour ce dossier.");
    }
    const row: ApprovalRow = { ...a, status: "pending", created_at: new Date(), decided_by: null, decided_by_name: null, decided_at: null, decision_note: null };
    this.approvalRows.push(row);
    return row;
  }
  override async decideApproval(id: string, d: { status: "approved" | "rejected"; by: string; byName: string; note: string | null }) {
    const a = this.approvalRows.find((x) => x.id === id && x.status === "pending");
    if (!a) return null;
    Object.assign(a, { status: d.status, decided_by: d.by, decided_by_name: d.byName, decided_at: new Date(), decision_note: d.note });
    return a;
  }
  override async reopenApproval(id: string) {
    const a = this.approvalRows.find((x) => x.id === id);
    if (a) Object.assign(a, { status: "pending", decided_by: null, decided_by_name: null, decided_at: null });
  }
  override async insertQuote(q: Omit<QuoteRow, "created_at" | "sent_at" | "sent_channel">) {
    const row: QuoteRow = { ...q, data: structuredClone(q.data), created_at: new Date(), sent_at: null, sent_channel: null };
    this.quoteRows.push(row);
    return row;
  }
  override async quote(id: string) { return this.quoteRows.find((q) => q.id === id) ?? null; }
  override async quotesOf(prospectId: string) { return this.quoteRows.filter((q) => q.prospect_id === prospectId); }
  override async markQuoteSent(id: string, channel: string) {
    const q = this.quoteRows.find((x) => x.id === id)!;
    Object.assign(q, { sent_at: new Date(), sent_channel: channel });
  }
  override async quotesSent() {
    return new Map(this.quoteRows.filter((q) => q.prospect_id && q.sent_at).map((q) => [q.prospect_id!, q.sent_at!.toISOString()]));
  }
  override async conversationsOf(o: { phone: string | null }) { return this.conversations.filter((c) => c.phone && c.phone === o.phone); }
}

export function agencyOf(overrides: Partial<Agency> = {}): Agency {
  return { ...DEFAULT_AGENCY, ...overrides };
}

/** Package « séjour » : une formule, un hôtel (Double 5 000 DH / pers., Triple 4 500, Single 6 990), un départ. */
export function sejourPackage(repo: MemRepo, id: string, o: { start: string; capacity?: number; closed?: boolean; title?: string; policy?: unknown } = { start: inDays(40) }) {
  const blob = {
    hotelCategories: [{ label: "Confort", hotels: [{ hotelId: "h1", name: "Hôtel Bosphore", city: "Istanbul", cols: ["4500", "5000", "6990", "2000"] }] }],
    departureDates: [{ id: "d1", from: ddmm(o.start), to: ddmm(addDays(o.start, 7)), capacity: o.capacity ?? 45, ...(o.closed ? { closed: true } : {}), guaranteed: true }],
    ...(o.policy ? { cancellationPolicy: o.policy } : {}),
  };
  return repo.put("products", id, { title: o.title ?? "Istanbul 8J/7N", status: "published", basePrice: 4500, data: JSON.stringify(blob) });
}

/** Réservation au format du dashboard (payments en chaîne JSON). */
export function reservation(repo: MemRepo, id: string, o: Record<string, unknown> & { start?: string; total?: number; paid?: number[]; created?: Date } = {}, createdAt?: Date) {
  const start = o.start ?? inDays(40);
  const { start: _s, total, paid, created, ...rest } = o;
  return repo.put("reservations", id, {
    ref: `FMT-${id.toUpperCase()}`,
    packageId: "pkg1",
    packageTitle: "Istanbul 8J/7N",
    category: "Confort",
    hotels: JSON.stringify([{ hotelId: "h1", name: "Hôtel Bosphore", rooms: [{ type: "Double", qty: 1 }], subtotal: total ?? 10000, pax: 2 }]),
    dateFrom: ddmm(start),
    dateTo: ddmm(addDays(start, 7)),
    travelStart: start,
    travelEnd: addDays(start, 7),
    totalPax: 2,
    totalEstimate: total ?? 10000,
    status: "confirmed",
    userName: "Sara Bennani",
    userEmail: "sara@example.com",
    participants: JSON.stringify([{ fullName: "Sara Bennani", phone: "0612345678", passportNumber: "VX1234542", passportExpiry: "2031-03-01" }, { fullName: "Omar Bennani" }]),
    payments: JSON.stringify((paid ?? []).map((amount, i) => ({ id: `p${id}${i}`, amount, method: "cash", date: TODAY }))),
    openedAt: "2026-01-01T00:00:00.000Z",
    ...rest,
  }, created ?? createdAt);
}

export interface Env {
  repo: MemRepo;
  agency: Agency;
  audit: { record: ReturnType<typeof vi.fn> };
  docs: { afterUpdate: ReturnType<typeof vi.fn> };
  push: { notifyStaff: ReturnType<typeof vi.fn> };
  emails: { sendPaymentReceipt: ReturnType<typeof vi.fn>; sendForReservation: ReturnType<typeof vi.fn>; sendToClient: ReturnType<typeof vi.fn>; sendReservationDocuments: ReturnType<typeof vi.fn> };
  reservations: { issueInvoice: ReturnType<typeof vi.fn> };
  finance: { upcomingDepartures: ReturnType<typeof vi.fn> };
  chat: Record<string, ReturnType<typeof vi.fn>>;
  dossiers: DossiersService;
  today: TodayService;
  departures: DeparturesService;
  kpis: KpisService;
  payments: PaymentsService;
  changes: ChangesService;
  quotes: QuotesService;
  approvals: ApprovalsService;
  travelers: TravelersService;
  clients: ClientsService;
}

export const config = { cookie: { secret: "s".repeat(64) }, apiPublicUrl: "https://api.test", seo: { siteUrl: "https://www.followmetravel.ma" } } as unknown as Config;

export function setup(agencyOverrides: Partial<Agency> = {}): Env {
  const repo = new MemRepo();
  const agency = agencyOf(agencyOverrides);
  const agencyService = { get: vi.fn(async () => agency) };
  const audit = { record: vi.fn(async () => {}) };
  const docs = { afterUpdate: vi.fn() };
  const push = { notifyStaff: vi.fn(async () => {}) };
  const emails = {
    sendPaymentReceipt: vi.fn(async () => ({ sent: true, to: "sara@example.com" })),
    sendForReservation: vi.fn(async () => ({ sent: true })),
    sendToClient: vi.fn(async (o: { to: string }) => ({ sent: true, to: o.to })),
    sendReservationDocuments: vi.fn(async () => ({ sent: true, to: "sara@example.com" })),
  };
  const reservations = { issueInvoice: vi.fn(async () => ({ invoiceNumber: "F2026-0001", invoiceDate: TODAY, created: true })) };
  const finance = { upcomingDepartures: vi.fn(async () => []) };
  const chat = { approve: vi.fn(async () => ({ decision: "sent" })), rejectSuggestion: vi.fn(async () => ({ run: {} })), contactByPhone: vi.fn(async () => null), contactByUser: vi.fn(async () => null), settings: vi.fn(async () => ({})), updateContact: vi.fn(async () => ({})) };
  const dossiers = new DossiersService(repo, agencyService as never, audit as never, finance as never);
  const today = new TodayService(dossiers, repo);
  const departures = new DeparturesService(repo, dossiers, audit as never);
  const kpis = new KpisService(dossiers, repo);
  const payments = new PaymentsService(repo, docs as never, agencyService as never, audit as never, reservations as never, dossiers, today, emails as never, chat as never);
  const changes = new ChangesService(repo, agencyService as never, audit as never, dossiers, today, push as never, emails as never);
  const quotes = new QuotesService(repo, audit as never, dossiers, config, undefined, emails as never, undefined, undefined);
  const approvals = new ApprovalsService(repo, changes, chat as never, undefined, undefined, today);
  const travelers = new TravelersService(repo, agencyService as never, audit as never, dossiers, emails as never, undefined, quotes, undefined);
  const clients = new ClientsService(repo, dossiers, audit as never, chat as never);
  return { repo, agency, audit, docs, push, emails, reservations, finance, chat, dossiers, today, departures, kpis, payments, changes, quotes, approvals, travelers, clients };
}

export const auditText = (env: Env) => JSON.stringify(env.audit.record.mock.calls);
export const errOf = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (e) {
    const err = e as { getStatus?: () => number; getResponse?: () => unknown };
    return { status: err.getStatus?.() ?? 0, body: (err.getResponse?.() ?? {}) as Record<string, unknown> };
  }
  throw new Error("aucune erreur levée");
};

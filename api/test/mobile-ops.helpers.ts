// Outils des tests des lots 3 et 4 : dépôt en mémoire (mêmes méthodes
// qu'OpsRepo), services assemblés comme dans AppModule, WhatsApp simulé
// (file d'envoi en mémoire : aucun message réel).
import { vi } from "vitest";
import { ApiError } from "../src/common/errors";
import { CatalogueService } from "../src/mobile/catalogue.service";
import { OmraOpsService } from "../src/mobile/omra.service";
import type { Rooming } from "../src/mobile/ops.core";
import { OpsRepo, isoDay, type ClosingRow, type CreditRow, type CreditUseRow, type ExpenseRow, type IncidentRow, type RollCallRow } from "../src/mobile/ops.repo";
import { TripsService } from "../src/mobile/trips.service";
import { WhatsappService } from "../src/whatsapp/whatsapp.service";
import { config, setup as baseSetup, type Env } from "./mobile.helpers";

export class MemOpsRepo extends OpsRepo {
  depOps = new Map<string, { guide: { name: string; phone: string } | null; rooming: Rooming | null }>();
  calls: RollCallRow[] = [];
  incidentRows: IncidentRow[] = [];
  links: { code: string; package_id: string; channel: string; target_url: string; created_by: string }[] = [];
  clicks: { code: string }[] = [];
  views = new Map<string, number>();
  expenseRows: ExpenseRow[] = [];
  closingRows: ClosingRow[] = [];
  creditRows: CreditRow[] = [];
  counter = 0;
  staffRows = [
    { id: "admin1", name: "Gérant", email: "a@x", labels: ["admin"] },
    { id: "agent1", name: "Nadia", email: "n@x", labels: ["agent"] },
    { id: "agent2", name: "Karim", email: "k@x", labels: ["agent"] },
    { id: "compta1", name: "Comptable", email: "c@x", labels: ["accounting"] },
  ];
  convs: { id: string; assigned_to: string | null; created_at: Date; first_human_response_at: Date | null; first_agent_response_at: Date | null; human_messages: number; reservation_id: string | null }[] = [];
  waitingRows: { id: string; client: string | null; last_inbound_at: Date; assigned_to: string | null }[] = [];

  constructor() {
    super(null as never);
  }

  override async departureOps(p: string, s: string) { return this.depOps.get(`${p}|${s}`) ?? null; }
  override async saveDepartureOps(p: string, s: string, field: "guide" | "rooming", value: unknown) {
    const cur = this.depOps.get(`${p}|${s}`) ?? { guide: null, rooming: null };
    this.depOps.set(`${p}|${s}`, { ...cur, [field]: structuredClone(value) });
  }
  override async rollCalls(p: string, s: string) { return this.calls.filter((c) => c.package_id === p && isoDay(c.start) === s).reverse(); }
  override async insertRollCall(r: Omit<RollCallRow, "at">) {
    const row = { ...r, at: new Date() };
    this.calls.push(row);
    return row;
  }
  override async incidents(p: string, s: string) { return this.incidentRows.filter((i) => i.package_id === p && isoDay(i.start) === s); }
  override async incident(id: string) {
    const i = this.incidentRows.find((x) => x.id === id);
    return i ? structuredClone(i) : null;
  }
  override async insertIncident(i: Pick<IncidentRow, "id" | "package_id" | "start" | "kind" | "title" | "detail" | "traveler_ids" | "created_by" | "created_by_name">) {
    const row: IncidentRow = { ...i, status: "open", note: null, created_at: new Date(), updated_at: new Date() };
    this.incidentRows.push(row);
    return row;
  }
  override async updateIncident(id: string, status: string, note: string | null) {
    const i = this.incidentRows.find((x) => x.id === id);
    if (i) Object.assign(i, { status, note: note ?? i.note, updated_at: new Date() });
    return i ?? null;
  }
  override async openIncidents() {
    const m = new Map<string, number>();
    for (const i of this.incidentRows.filter((x) => x.status === "open")) m.set(`${i.package_id}|${isoDay(i.start)}`, (m.get(`${i.package_id}|${isoDay(i.start)}`) ?? 0) + 1);
    return m;
  }
  override async insertShareLink(l: { code: string; packageId: string; channel: string; targetUrl: string; by: string }) {
    if (this.links.some((x) => x.code === l.code)) return false;
    this.links.push({ code: l.code, package_id: l.packageId, channel: l.channel, target_url: l.targetUrl, created_by: l.by });
    return true;
  }
  override async shareClicks(code: string) { return this.clicks.filter((c) => c.code === code).length; }
  override async packageViews() { return this.views; }
  override async expenses(from: string, to: string, userId: string | null) { return this.expenseRows.filter((e) => isoDay(e.day) >= from && isoDay(e.day) <= to && (!userId || e.created_by === userId)); }
  override async expenseByRef(ref: string) { return this.expenseRows.find((e) => e.client_ref === ref) ?? null; }
  override async insertExpense(e: Omit<ExpenseRow, "created_at">) {
    await new Promise((r) => setTimeout(r, 1));
    if (e.client_ref && this.expenseRows.some((x) => x.client_ref === e.client_ref)) return false;
    this.expenseRows.push({ ...e, created_at: new Date() });
    return true;
  }
  override async closings(day: string) { return this.closingRows.filter((c) => isoDay(c.day) === day); }
  override async close(c: Pick<ClosingRow, "user_id" | "expected_cash" | "counted_cash" | "gap" | "totals" | "note" | "closed_by"> & { day: string }) {
    const cur = this.closingRows.find((x) => isoDay(x.day) === c.day && x.user_id === c.user_id);
    if (cur && !cur.reopened_at) throw new ApiError(409, "cash_closed", "Cette caisse est déjà clôturée pour ce jour.");
    const row: ClosingRow = { ...c, closed_at: new Date(), reopened_at: null, reopened_by: null, reopen_note: null };
    if (cur) Object.assign(cur, row);
    else this.closingRows.push(row);
    return cur ?? row;
  }
  override async reopen(day: string, userId: string, by: string, note: string | null) {
    const cur = this.closingRows.find((x) => isoDay(x.day) === day && x.user_id === userId && !x.reopened_at);
    if (!cur) return null;
    Object.assign(cur, { reopened_at: new Date(), reopened_by: by, reopen_note: note });
    return cur;
  }
  override async insertCredit(c: Omit<CreditRow, "number" | "status" | "used_at" | "used_reservation_id" | "created_at">, year: number) {
    const row: CreditRow = { ...c, number: `AV-${year}-${String(++this.counter).padStart(4, "0")}`, used_amount: 0, status: "open", used_at: null, used_reservation_id: null, created_at: new Date() };
    this.creditRows.push(row);
    return row;
  }
  override async credits() { return [...this.creditRows].reverse(); }
  uses: CreditUseRow[] = [];
  private creditLock: Promise<unknown> = Promise.resolve();
  override async credit(id: string) {
    const c = this.creditRows.find((x) => x.id === id || x.number === id);
    return c ? { ...c } : null;
  }
  override async useCredit(creditId: string, ref: string, reservationId: string, maxAmount: number, by: string) {
    // Verrou de l'avoir (SELECT … FOR UPDATE) : les utilisations passent l'une après l'autre.
    const run = this.creditLock.then(async () => {
      await new Promise((r) => setTimeout(r, 2));
      const credit = this.creditRows.find((x) => x.id === creditId)!;
      const existing = this.uses.find((u) => u.client_ref === ref);
      if (existing) return { use: existing, created: false, credit: { ...credit } };
      const remaining = Math.round((Number(credit.amount) - Number(credit.used_amount ?? 0)) * 100) / 100;
      if (remaining <= 0) return { error: "credit_used" as const };
      const amount = Math.round(Math.min(remaining, maxAmount) * 100) / 100;
      if (amount <= 0) return { error: "nothing_due" as const };
      const use: CreditUseRow = { client_ref: ref, credit_id: creditId, reservation_id: reservationId, amount, created_by: by, created_at: new Date() };
      this.uses.push(use);
      credit.used_amount = Number(credit.used_amount ?? 0) + amount;
      credit.status = Number(credit.used_amount) >= Number(credit.amount) - 0.005 ? "used" : "open";
      return { use, created: true, credit: { ...credit } };
    });
    this.creditLock = run.catch(() => null);
    return run;
  }
  override async revertCreditUse(ref: string) {
    const use = this.uses.find((u) => u.client_ref === ref);
    if (!use) return;
    this.uses = this.uses.filter((u) => u !== use);
    const credit = this.creditRows.find((x) => x.id === use.credit_id)!;
    credit.used_amount = Math.max(0, Number(credit.used_amount ?? 0) - Number(use.amount));
    credit.status = "open";
  }
  override async creditsCreated(from: string, to: string) { return this.creditRows.filter((c) => c.created_at.toISOString().slice(0, 10) >= from && c.created_at.toISOString().slice(0, 10) <= to); }
  override async staff() { return this.staffRows; }
  override async conversationStats() { return this.convs; }
  override async waiting() { return this.waitingRows; }
  override async recentActions() { return [{ at: new Date(), user_name: "Nadia", message: "Encaissement de 100 DH", action: "update", collection: "reservations" }]; }
  override async conversation(id: string) { return this.convs.find((c) => c.id === id) ?? null; }
  override async assignConversation(id: string, userId: string) {
    const c = this.convs.find((x) => x.id === id);
    if (c) c.assigned_to = userId;
  }
}

export interface OpsEnv extends Env {
  ops: MemOpsRepo;
  omra: OmraOpsService;
  trips: TripsService;
  catalogue: CatalogueService;
  wa: { contacts: Map<string, Record<string, unknown>>; outbox: Record<string, unknown>[]; templates: Map<string, Record<string, unknown>>; triggers: Record<string, unknown>[] };
  mailer: { send: ReturnType<typeof vi.fn> };
  reviews: { get: ReturnType<typeof vi.fn> };
}

/** Contact WhatsApp avec accords (suivi du dossier, offres). */
export const waContact = (id: string, phone: string, o: { utility?: boolean; marketing?: boolean; blocked?: boolean } = {}) => ({
  id, phone_e164: phone, blocked: !!o.blocked, user_id: null, profile_name: id,
  utility_opt_in_at: o.utility ? new Date("2026-10-01") : null, utility_opt_out_at: null,
  marketing_status: o.marketing ? "opted_in" : "unknown",
});

export function setupOps(agency = {}): OpsEnv {
  const env = baseSetup(agency);
  const ops = new MemOpsRepo();
  const wa = { contacts: new Map<string, Record<string, unknown>>(), outbox: [] as Record<string, unknown>[], templates: new Map<string, Record<string, unknown>>(), triggers: [] as Record<string, unknown>[] };
  const chatStore = {
    contactByPhone: vi.fn(async (phone: string) => wa.contacts.get(phone) ?? null),
    contactByUser: vi.fn(async () => null),
    template: vi.fn(async (name: string, lang: string) => wa.templates.get(`${name}|${lang}`) ?? null),
    enqueue: vi.fn(async (job: Record<string, unknown>) => {
      if (wa.outbox.some((j) => j.dedupe_key === job.dedupe_key)) return null;
      wa.outbox.push(job);
      return job;
    }),
  };
  const whatsapp = {
    consentIssue: (c: never, category: string) => WhatsappService.prototype.consentIssue.call(null, c, category),
    reservationValues: vi.fn(async (r: Record<string, unknown>, extra: Record<string, string>) => ({ client_first_name: String(r.userName ?? "").split(" ")[0], reservation_ref: String(r.ref ?? ""), ...extra })),
    enqueueTrigger: vi.fn(async (key: string, r: Record<string, unknown>, extra: Record<string, string>, dedupe: string) => {
      wa.triggers.push({ key, reservationId: r.$id, extra, dedupe });
      return { queued: true };
    }),
  };
  const mailer = { send: vi.fn(async () => {}) };
  const reviews = { get: vi.fn(async () => ({ enabled: true, rating: 4.8, count: 120, url: "https://maps/fmt", writeUrl: "https://g.page/r/write", reviews: [{ id: "g1", author: "Amine", rating: 5, text: "Parfait", time: "2026-11-10T10:00:00Z" }] })) };
  const agencyService = { get: vi.fn(async () => env.agency) };
  const omra = new OmraOpsService(env.repo, env.audit as never, agencyService as never, env.dossiers, env.push as never);
  const trips = new TripsService(env.repo, ops, agencyService as never, env.audit as never, env.dossiers, config, env.push as never, chatStore as never, whatsapp as never, mailer as never, reviews as never);
  const catalogue = new CatalogueService(env.repo, ops, env.audit as never, env.dossiers, config);
  return { ...env, ops, omra, trips, catalogue, wa, mailer, reviews };
}

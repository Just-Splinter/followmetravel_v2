// Requêtes SQL des lots 3 et 4 et des réserves de sécurité rejouées sur un
// vrai PostgreSQL (migrations 001 → 015), schéma jetable. Lancé seulement si
// TEST_DATABASE_URL est défini (voir mobile.pg.test.ts).
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { AgencyService } from "../src/agency/agency";
import { AuditService } from "../src/audit/audit.service";
import { MobileSessionsService, REFRESH_GRACE_MS, parseDevice } from "../src/auth/mobile-sessions";
import type { UserRow } from "../src/auth/users";
import { DocumentsService } from "../src/collections/documents.service";
import type { Config } from "../src/config";
import { DbService } from "../src/db/db.service";
import { FinanceService } from "../src/finance/finance.service";
import { CatalogueService } from "../src/mobile/catalogue.service";
import { DossiersService } from "../src/mobile/dossiers.service";
import { AccountingService, CashService, ProfitabilityService, TeamService } from "../src/mobile/lot4.service";
import { MobileRepo } from "../src/mobile/mobile.repo";
import { OpsRepo } from "../src/mobile/ops.repo";
import { KpisService } from "../src/mobile/overview.service";
import { PaymentsService } from "../src/mobile/payments.service";
import { TripsService } from "../src/mobile/trips.service";
import { ExpoPushService } from "../src/push/expo.service";
import { ReservationsService } from "../src/reservations/reservations.service";
import { addDays, todayIso } from "../src/reservations/travel-dates";
import { ADMIN, AGENT, COMPTA, ddmm } from "./mobile.helpers";

const URL_ = process.env.TEST_DATABASE_URL;
const SCHEMA = "mobile_ops_it";
const TODAY = todayIso();
const config = { cookie: { secret: "s".repeat(64) }, apiPublicUrl: "https://api.test", seo: { siteUrl: "https://site.test" } } as Config;

describe.skipIf(!URL_)("SQL des lots 3 et 4 sur PostgreSQL", () => {
  let admin: Pool;
  let db: DbService;
  let docs: DocumentsService;
  let repo: MobileRepo;
  let ops: OpsRepo;
  let audit: AuditService;
  let agency: AgencyService;
  let dossiers: DossiersService;
  const start = addDays(TODAY, -1);

  beforeAll(async () => {
    admin = new Pool({ connectionString: URL_ });
    await admin.query(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`);
    await admin.query(`CREATE SCHEMA ${SCHEMA}`);
    const sep = URL_!.includes("?") ? "&" : "?";
    db = new DbService({ databaseUrl: `${URL_}${sep}options=-c%20search_path%3D${SCHEMA}` } as Config);
    await db.onModuleInit();
    audit = new AuditService(db);
    agency = new AgencyService(db);
    docs = new DocumentsService(db, audit, agency);
    repo = new MobileRepo(db, docs);
    ops = new OpsRepo(db);
    dossiers = new DossiersService(repo, agency, audit);
    await db.query(`INSERT INTO users (id, email, name, labels) VALUES ('admin1', 'a@fmt.ma', 'Gérant', '{admin}'), ('agent1', 'n@fmt.ma', 'Nadia', '{agent}'), ('compta1', 'c@fmt.ma', 'Compta', '{accounting}')`);
    await docs.insert("products", "pkg1", { title: "Istanbul", status: "active", basePrice: 5000, data: JSON.stringify({ hotelCategories: [{ label: "Confort", hotels: [{ hotelId: "h1", name: "Bosphore", cols: ["4500", "5000", "6990", "2000"] }] }], departureDates: [{ from: ddmm(start), to: ddmm(addDays(start, 7)), capacity: 30, supplierCosts: [{ supplier: "Bus", label: "Transferts", amount: 3000, dueDate: addDays(TODAY, 3) }] }] }) });
    await docs.insert("reservations", "r1", { ref: "FMT-1", packageId: "pkg1", packageTitle: "Istanbul", status: "confirmed", totalEstimate: 10000, totalPax: 2, dateFrom: ddmm(start), travelStart: start, travelEnd: addDays(start, 7), assignedTo: "agent1", participants: JSON.stringify([{ fullName: "Sara", phone: "0612345678" }, { fullName: "Omar" }]), payments: "[]", hotels: JSON.stringify([{ name: "Bosphore", rooms: [{ type: "Double", qty: 1 }] }]) });
  }, 120_000);

  afterAll(async () => {
    await db?.onModuleDestroy();
    await admin?.query(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`);
    await admin?.end();
  });

  it("migrations 015 et 016 appliquées", async () => {
    expect((await db.query("SELECT version FROM schema_migrations")).rows.map((r) => r.version)).toEqual(expect.arrayContaining(["015_mobile_ops.sql", "016_credit_uses.sql"]));
  });

  it("sessions : jeton remplacé rejoué après la grâce → famille révoquée", async () => {
    const sessions = new MobileSessionsService(db);
    let now = Date.now();
    sessions.now = () => now;
    const user = (await db.query<UserRow>("SELECT * FROM users WHERE id = 'agent1'")).rows[0];
    const { token: old } = await sessions.create(user, parseDevice({ id: "device-ops-0001", platform: "ios" }) as never, {});
    const r = await sessions.resolve(old);
    if (!("session" in r)) throw new Error("session attendue");
    const { token: fresh } = await sessions.refresh(r.session, {});
    now += REFRESH_GRACE_MS + 5000;
    expect(await sessions.resolve(old)).toEqual({ error: "session_revoked" });
    expect(await sessions.resolve(fresh)).toEqual({ error: "session_revoked" });
    expect((await db.query("SELECT count(*)::int AS n FROM sessions WHERE family_id IS NOT NULL AND revoked_at IS NULL")).rows[0].n).toBe(0);
  });

  it("historique des notifications en arabe", async () => {
    const transport = { post: vi.fn(async () => ({ status: 200, json: { data: [] } })) };
    const expo = new ExpoPushService(db, transport as never, {} as Config);
    await expo.deliver([{ messageId: "m1", type: "reservation_new", title: "Nouvelle réservation", body: "Bali", titleAr: "حجز جديد", bodyAr: "بالي", webUrl: "/dashboard/reservations?open=r1", userIds: ["agent1"] }]);
    expect((await expo.inbox("agent1", undefined, "ar")).items[0]).toMatchObject({ title: "حجز جديد", body: "بالي" });
    expect((await expo.inbox("agent1")).items[0].title).toBe("Nouvelle réservation");
  });

  it("voyage : accompagnateur, chambres, appels, incidents ; partage par lien court compté", async () => {
    const trips = new TripsService(repo, ops, agency, audit, dossiers, config);
    await trips.setGuide("pkg1", start, ADMIN, { name: "Youssef", phone: "0661000000" });
    await trips.rollCall("pkg1", start, AGENT, { absent: ["r1:1"] });
    const i = await trips.createIncident("pkg1", start, AGENT, { kind: "hotel", title: "Clim en panne" });
    await trips.updateIncident("pkg1", start, i.id, AGENT, { status: "closed", note: "Changement de chambre" });
    const t = await trips.trip("pkg1", start);
    expect(t).toMatchObject({ guide: { name: "Youssef" }, rollCalls: [{ present: 1, absent: ["Omar"] }] });
    expect((await trips.active())[0]).toMatchObject({ packageId: "pkg1", travelers: 2, openIncidents: 0 });
    const saved = await trips.saveRooming("pkg1", start, AGENT, { hotels: [{ name: "Bosphore", rooms: [{ type: "double", travelers: [{ dossierId: "r1", travelerId: "0" }] }] }] });
    expect(saved.unassigned.map((x) => x.name)).toEqual(["Omar"]);
    expect((await trips.rooming("pkg1", start)).saved).toBe(true);
    const catalogue = new CatalogueService(repo, ops, audit, dossiers, config);
    const share = await catalogue.share("pkg1", AGENT, { channel: "whatsapp" });
    await db.query("INSERT INTO social_clicks (code, ua_hash) VALUES ($1, 'x'), ($1, 'y')", [share.code]);
    expect(await catalogue.shareStats(share.code)).toEqual({ code: share.code, clicks: 2 });
    expect((await catalogue.list(undefined))[0]).toMatchObject({ id: "pkg1", views30d: 0 });
  });

  it("caisse : dépenses idempotentes, clôture verrouillée, réouverture ; encaissement refusé si clos", async () => {
    const cash = new CashService(repo, ops, audit, dossiers);
    const key = "11111111-0000-4000-8000-000000000001";
    const results = await Promise.all([1, 2, 3].map(() => cash.addExpense(AGENT, key, { label: "Taxi", amount: 100, method: "cash" })));
    expect(results.map((r) => r.status).sort()).toEqual([200, 200, 201]);
    expect((await db.query("SELECT count(*)::int AS n FROM cash_expenses")).rows[0].n).toBe(1);
    await cash.close(AGENT, { date: TODAY, countedCash: 0 });
    await expect(cash.close(AGENT, { date: TODAY, countedCash: 0 })).rejects.toMatchObject({ status: 409 });
    const reservations = new ReservationsService(db, docs, {} as never, audit, agency, {} as Config);
    const payments = new PaymentsService(repo, docs, agency, audit, reservations, dossiers, undefined, undefined, undefined, ops);
    await expect(payments.record("r1", AGENT, "22222222-0000-4000-8000-000000000002", { amount: 100, method: "cash" })).rejects.toMatchObject({ status: 409 });
    expect(await cash.reopen(ADMIN, { date: TODAY, userId: "agent1", note: "Recompté" })).toMatchObject({ reopenedAt: expect.any(String) });
    expect((await payments.record("r1", AGENT, "22222222-0000-4000-8000-000000000002", { amount: 100, method: "cash" })).status).toBe(201);
    expect((await cash.close(AGENT, { date: TODAY, countedCash: 0 })).gap).toBe(0);
  });

  it("avoirs numérotés, export comptable, rentabilité = planning, équipe", async () => {
    const c1 = await ops.insertCredit({ id: "cr1", reservation_id: "r1", client_name: "Sara", client_email: null, amount: 1000, expires_at: addDays(TODAY, 365), created_by: "admin1" }, 2026);
    const c2 = await ops.insertCredit({ id: "cr2", reservation_id: "r1", client_name: "Sara", client_email: null, amount: 500, expires_at: addDays(TODAY, 365), created_by: "admin1" }, 2026);
    expect([c1.number, c2.number]).toEqual(["AV-2026-0001", "AV-2026-0002"]);
    const accounting = new AccountingService(repo, ops, audit);
    expect((await accounting.credits("open")).length).toBe(2);
    const m = await accounting.month(TODAY.slice(0, 7));
    expect(m.credits).toHaveLength(2);
    expect(m.payments.map((p) => p.amount)).toEqual([100]);
    expect((await accounting.export(COMPTA, TODAY.slice(0, 7), "csv")).buffer.toString()).toContain("avoir;");
    const finance = new FinanceService(docs, agency, {} as never);
    const profit = new ProfitabilityService(repo, finance, agency);
    const p = await profit.view(addDays(TODAY, -30), addDays(TODAY, 60));
    const line = (await finance.planning(addDays(TODAY, -30), addDays(TODAY, 60))).departures.find((d) => d.packageId === "pkg1")!;
    expect(p.departures.find((d) => d.packageId === "pkg1")).toMatchObject({ revenue: line.revenue, costs: line.costs, margin: line.margin, breakEvenSeats: 1 });
    expect(p.cashflow30d.suppliers).toEqual([expect.objectContaining({ name: "Bus", amount: 3000 })]);
    const team = new TeamService(repo, ops, audit, dossiers, new KpisService(dossiers, repo));
    const t = await team.view("month");
    expect(t.members.map((x) => x.userId).sort()).toEqual(["admin1", "agent1", "compta1"]);
    expect(t.agent.conversations).toBe(0);
    expect(await team.reassign(ADMIN, { kind: "dossier", id: "r1", toUserId: "admin1" })).toMatchObject({ from: "agent1", to: "admin1" });
  });
  it("avoir utilisé sur un autre dossier du même client (paiement credit, idempotent)", async () => {
    await docs.insert("reservations", "r2", { ref: "FMT-2", packageId: "pkg1", status: "confirmed", totalEstimate: 1200, totalPax: 1, travelStart: addDays(TODAY, 40), travelEnd: addDays(TODAY, 47), participants: JSON.stringify([{ fullName: "Sara", phone: "+212612345678" }]), payments: "[]" });
    const reservations = new ReservationsService(db, docs, {} as never, audit, agency, {} as Config);
    const payments = new PaymentsService(repo, docs, agency, audit, reservations, dossiers, undefined, undefined, undefined, ops);
    const accounting = new AccountingService(repo, ops, audit, payments, agency);
    const key = "33333333-0000-4000-8000-000000000003";
    const runs = await Promise.all([1, 2].map(() => accounting.applyCredit("cr1", COMPTA, key, { reservationId: "r2" })));
    expect(runs.map((r) => r.status).sort()).toEqual([200, 201]);
    expect((await db.query("SELECT used_amount, status FROM credits WHERE id = 'cr1'")).rows[0]).toEqual({ used_amount: "1000.00", status: "used" });
    const second = await accounting.applyCredit("cr2", COMPTA, "33333333-0000-4000-8000-000000000004", { reservationId: "r2" });
    expect(second.body).toMatchObject({ payment: { amount: 200, method: "credit" }, credit: { remaining: 300, status: "open" } });
    expect((await db.query("SELECT count(*)::int AS n FROM credit_uses")).rows[0].n).toBe(2);
    expect(JSON.parse(String((await repo.findRow("reservations", "r2")).data.payments)).map((p: { method: string }) => p.method)).toEqual(["credit", "credit"]);
    await ops.revertCreditUse("33333333-0000-4000-8000-000000000004");
    expect((await db.query("SELECT used_amount, status FROM credits WHERE id = 'cr2'")).rows[0]).toEqual({ used_amount: "0.00", status: "open" });
  });
});

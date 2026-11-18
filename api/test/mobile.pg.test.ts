// Requêtes SQL de l'app mobile rejouées sur un vrai PostgreSQL (migrations
// 001 → 014 comprises), dans un schéma jetable. Lancé seulement si
// TEST_DATABASE_URL est défini, ex. :
//   docker run -d --name fmt-pg -e POSTGRES_PASSWORD=x -p 5491:5432 postgres:16-alpine
//   TEST_DATABASE_URL=postgres://postgres:x@localhost:5491/postgres npx vitest run test/mobile.pg.test.ts
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { AgencyService } from "../src/agency/agency";
import { AuditService } from "../src/audit/audit.service";
import { MobileSessionsService, parseDevice } from "../src/auth/mobile-sessions";
import type { UserRow } from "../src/auth/users";
import { DocumentsService } from "../src/collections/documents.service";
import type { Config } from "../src/config";
import { DbService } from "../src/db/db.service";
import { ChangesService } from "../src/mobile/changes.service";
import { DossiersService } from "../src/mobile/dossiers.service";
import { MobileRepo } from "../src/mobile/mobile.repo";
import { TodayService } from "../src/mobile/overview.service";
import { PaymentsService } from "../src/mobile/payments.service";
import { ExpoPushService } from "../src/push/expo.service";
import { PushService } from "../src/push/push.service";
import { ReservationsService } from "../src/reservations/reservations.service";
import { addDays, todayIso } from "../src/reservations/travel-dates";
import { ADMIN, AGENT, COMPTA, ddmm } from "./mobile.helpers";
import { purge, seed } from "../src/cli/seed-e2e";

const URL_ = process.env.TEST_DATABASE_URL;
const SCHEMA = "mobile_it";
const TODAY = todayIso();

describe.skipIf(!URL_)("SQL de l'app mobile sur PostgreSQL", () => {
  let admin: Pool;
  let db: DbService;
  let docs: DocumentsService;
  let repo: MobileRepo;
  let audit: AuditService;
  let agency: AgencyService;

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
    await db.query(`INSERT INTO users (id, email, name, labels) VALUES ('admin1', 'a@fmt.ma', 'Gérant', '{admin}'), ('agent1', 'n@fmt.ma', 'Nadia', '{agent}'), ('compta1', 'c@fmt.ma', 'Compta', '{accounting}'), ('client1', 'cl@x.ma', 'Client', '{}')`);
    const start = addDays(TODAY, 20);
    await docs.insert("products", "pkg1", { title: "Istanbul", status: "published", data: JSON.stringify({ hotelCategories: [{ label: "Confort", hotels: [{ hotelId: "h1", name: "Bosphore", cols: ["4500", "5000", "6990", "2000"] }] }], departureDates: [{ from: ddmm(start), to: ddmm(addDays(start, 7)), capacity: 40 }] }) });
    await docs.insert("reservations", "r1", { ref: "FMT-1", packageId: "pkg1", packageTitle: "Istanbul", status: "confirmed", totalEstimate: 10000, totalPax: 2, dateFrom: ddmm(start), dateTo: ddmm(addDays(start, 7)), travelStart: start, travelEnd: addDays(start, 7), userEmail: "sara@x.ma", userName: "Sara", participants: JSON.stringify([{ fullName: "Sara", phone: "0612345678" }]), payments: JSON.stringify([{ id: "p0", amount: 1000, method: "cash", date: TODAY }]), openedAt: "2026-01-01" });
    await docs.insert("clients", "c1", { name: "Leila", email: "leila@x.ma", phone: "0655443322", source: "quote", notes: "[quote — 2026-11-16] Destination : Bali" });
  }, 120_000);

  afterAll(async () => {
    await db?.onModuleDestroy();
    await admin?.query(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`);
    await admin?.end();
  });

  it("migration 014 : prospects existants marqués ouverts, tables créées", async () => {
    const { rows } = await db.query<{ version: string }>("SELECT version FROM schema_migrations");
    expect(rows.map((r) => r.version)).toContain("014_mobile.sql");
    for (const t of ["push_devices", "push_expo_tickets", "push_inbox", "reservation_payments", "quotes", "approval_requests"]) {
      expect((await db.query("SELECT to_regclass($1) AS t", [t])).rows[0].t).toBe(t);
    }
  });

  it("sessions mobiles : création, lecture, glissement, rotation, révocation, appareils", async () => {
    const sessions = new MobileSessionsService(db);
    const user = (await db.query<UserRow>("SELECT * FROM users WHERE id = 'agent1'")).rows[0];
    const device = parseDevice({ id: "device-pg-0001", name: "iPhone", platform: "ios", appVersion: "1.0.0" }) as never;
    const { token } = await sessions.create(user, device, { ip: "1.2.3.4" });
    const r = await sessions.resolve(token);
    if (!("session" in r)) throw new Error("session attendue");
    expect(r.user.id).toBe("agent1");
    const { token: fresh } = await sessions.refresh(r.session, {});
    expect("user" in (await sessions.resolve(fresh))).toBe(true);
    expect((await sessions.devices("agent1", r.session)).map((d) => d.id)).toEqual(["device-pg-0001"]);
    await db.query("INSERT INTO push_devices (id, user_id, device_id, expo_token) VALUES ('pd1', 'agent1', 'device-pg-0001', 'ExponentPushToken[pgpgpgpgpg01]')");
    expect(await sessions.revokeDevice("agent1", "device-pg-0001")).toEqual({ name: "iPhone" });
    expect(await sessions.resolve(fresh)).toEqual({ error: "session_revoked" });
    expect((await db.query("SELECT count(*)::int AS n FROM push_devices")).rows[0].n).toBe(0);
    // La session du site (cookie) ignore les sessions révoquées.
    expect((await db.query("SELECT count(*)::int AS n FROM sessions WHERE revoked_at IS NOT NULL")).rows[0].n).toBeGreaterThan(0);
  });

  it("Expo : jetons, envoi par lots, tickets, reçus, historique ; membres joignables (PushService)", async () => {
    const transport = { post: vi.fn(async (url: string, body: any) => (Array.isArray(body) ? { status: 200, json: { data: body.map((_: unknown, i: number) => ({ status: "ok", id: `t${i}` })) } } : { status: 200, json: { data: { t0: { status: "error", details: { error: "DeviceNotRegistered" } } } } })) };
    const expo = new ExpoPushService(db, transport as never, {} as Config);
    await expo.register(AGENT, null, { deviceId: "device-pg-0002", expoPushToken: "ExponentPushToken[pgpgpgpgpg02]", locale: "ar" });
    await expo.register(ADMIN, null, { deviceId: "device-pg-0003", expoPushToken: "ExponentPushToken[pgpgpgpgpg02]" });
    expect((await db.query("SELECT user_id FROM push_devices")).rows).toEqual([{ user_id: "admin1" }]);
    await db.query("INSERT INTO push_messages (id, kind, title) VALUES ('m1', 'event', 'T')");
    expect(await expo.deliver([{ messageId: "m1", type: "reservation_new", title: "T", body: "B", webUrl: "/dashboard/reservations?open=r1", userIds: ["admin1", "agent1"] }])).toEqual({ sent: 1, failed: 0, removed: 0 });
    expect((await expo.inbox("agent1")).items).toEqual([expect.objectContaining({ type: "reservation_new", url: "fmtagence://dossier/r1", readAt: null })]);
    expect(await expo.markRead("agent1", "all")).toEqual({ updated: 1 });
    const push = new PushService({ cookie: { secret: "s".repeat(64) }, secrets: { encryptionKey: "" } } as Config, db, {} as never);
    const members = () => (push as unknown as { subscribedMembers(): Promise<{ id: string }[]> }).subscribedMembers();
    // agent1 : sessions révoquées et plus de jeton ; admin1 : jeton Expo → seul joignable.
    expect((await members()).map((m) => m.id)).toEqual(["admin1"]);
    expo.now = () => Date.now() + 20 * 60_000;
    expect(await expo.checkReceipts()).toEqual({ checked: 1, removed: 1 });
    expect(await members()).toEqual([]);
  });

  it("dépôt mobile : index, ouverture, validations, devis, conversations", async () => {
    expect((await repo.reservations())[0].data).toMatchObject({ ref: "FMT-1", status: "confirmed", payments: expect.any(String) });
    expect(await repo.markOpened("clients", "c1", new Date().toISOString(), "agent1")).toBe(true);
    expect(await repo.markOpened("clients", "c1", new Date().toISOString(), "agent1")).toBe(false);
    await repo.patch("clients", "c1", { lost: { reason: "prix" } });
    await repo.unset("clients", "c1", ["lost"]);
    expect((await repo.findRow("clients", "c1")).data.lost).toBeUndefined();
    expect(await repo.pendingCounts()).toEqual({ replies: 0, posts: 0, campaigns: 0, requests: 0 });
    expect(await repo.pendingReplies()).toEqual([]);
    expect(await repo.pendingPosts()).toEqual([]);
    expect(await repo.pendingCampaigns()).toEqual([]);
    const a = await repo.insertApproval({ id: "ap1", kind: "discount", reservation_id: "r1", payload: { amount: 10 }, requested_by: "agent1", requested_by_name: "Nadia" });
    expect(a.status).toBe("pending");
    await expect(repo.insertApproval({ id: "ap2", kind: "discount", reservation_id: "r1", payload: {}, requested_by: "agent1", requested_by_name: "Nadia" })).rejects.toMatchObject({ status: 409 });
    expect((await repo.decideApproval("ap1", { status: "approved", by: "admin1", byName: "Gérant", note: null }))?.status).toBe("approved");
    expect(await repo.decideApproval("ap1", { status: "rejected", by: "admin1", byName: "Gérant", note: null })).toBeNull();
    await repo.reopenApproval("ap1");
    expect((await repo.approvals("pending")).map((x) => x.id)).toEqual(["ap1"]);
    expect((await repo.approvalsOf("r1")).length).toBe(1);
    await repo.insertQuote({ id: "q1", prospect_id: "c1", package_id: "pkg1", departure_from: TODAY, total: 12000, data: { lines: [] }, booking_url: "https://x", created_by: "agent1", created_by_name: "Nadia" });
    await repo.markQuoteSent("q1", "email");
    expect([...(await repo.quotesSent()).keys()]).toEqual(["c1"]);
    expect((await repo.quotesOf("c1"))[0].sent_channel).toBe("email");
    expect(await repo.conversationsOf({ phone: "+212612345678", email: "sara@x.ma", userId: null, reservationIds: ["r1"] })).toEqual([]);
    expect((await repo.userNames(["agent1"])).get("agent1")).toBe("Nadia");
    expect((await repo.staffIds()).sort()).toEqual(["admin1", "agent1", "compta1"]);
    expect((await repo.reservationsOfPackage("pkg1")).map((r) => r.id)).toEqual(["r1"]);
  });

  it("Aujourd'hui et dossiers sur la vraie base", async () => {
    const dossiers = new DossiersService(repo, agency, audit);
    const today = new TodayService(dossiers, repo);
    const t = (await today.today(ADMIN, "agency")) as { kpis: { collectedToday: number }; departures: { packageId: string; sold: number }[] };
    expect(t.kpis.collectedToday).toBe(1000);
    expect(t.departures).toEqual([expect.objectContaining({ packageId: "pkg1", sold: 2 })]);
    expect((await dossiers.list(AGENT, {})).items.map((i) => i.id).sort()).toEqual(["c1", "r1"]);
  });

  it("encaissement idempotent : même clé ×5 en parallèle (verrou FOR UPDATE + clé unique) → un seul paiement", async () => {
    const dossiers = new DossiersService(repo, agency, audit);
    const reservations = new ReservationsService(db, docs, {} as never, audit, agency, {} as Config);
    const payments = new PaymentsService(repo, docs, agency, audit, reservations, dossiers);
    const key = "5d6c7b8a-1111-4222-8333-944455556666";
    const results = await Promise.all(Array.from({ length: 5 }, () => payments.record("r1", COMPTA, key, { amount: 500, method: "cash" })));
    expect(results.filter((r) => r.status === 201)).toHaveLength(1);
    expect(new Set(results.map((r) => r.body.payment.id)).size).toBe(1);
    const row = await repo.findRow("reservations", "r1");
    expect(JSON.parse(String(row.data.payments))).toHaveLength(2);
    expect((await db.query("SELECT count(*)::int AS n FROM reservation_payments")).rows[0].n).toBe(1);
    // Deux clés en parallèle : sérialisées sur le dossier, la seconde voit le reste dû à jour.
    const [a, b] = await Promise.allSettled([
      payments.record("r1", COMPTA, "aaaaaaaa-0000-4000-8000-000000000001", { amount: 8000, method: "cash" }),
      payments.record("r1", COMPTA, "aaaaaaaa-0000-4000-8000-000000000002", { amount: 8000, method: "cash" }),
    ]);
    expect([a.status, b.status].sort()).toEqual(["fulfilled", "rejected"]);
    // Soldé (1000 + 500 + 8000 = 9500, reste 500) : pas encore de facture.
    expect((await repo.findRow("reservations", "r1")).data.invoiceNumber).toBeUndefined();
    await payments.record("r1", COMPTA, "aaaaaaaa-0000-4000-8000-000000000003", { amount: 500, method: "card" });
    expect((await repo.findRow("reservations", "r1")).data.invoiceNumber).toMatch(/^F\d{4}-0001$/);
  });

  it("remise appliquée puis annulation : écritures et journal", async () => {
    const dossiers = new DossiersService(repo, agency, audit);
    const changes = new ChangesService(repo, agency, audit, dossiers);
    await docs.insert("reservations", "r2", { ref: "FMT-2", packageId: "pkg1", status: "confirmed", totalEstimate: 5000, totalPax: 1, dateFrom: "01/01", travelStart: addDays(TODAY, 40), travelEnd: addDays(TODAY, 47), payments: "[]" });
    expect((await changes.discount("r2", ADMIN, { amount: 500, reason: "Geste" })).applied).toBe(true);
    expect((await changes.cancel("r2", ADMIN, { dryRun: false, reason: "Client", settlement: "credit" })).applied).toBe(true);
    const row = await repo.findRow("reservations", "r2");
    expect(row.data).toMatchObject({ status: "cancelled", totalEstimate: 4500 });
    expect((await audit.list({ collection: "reservations", documentId: "r2", limit: 10, offset: 0 })).total).toBe(2);
    // Relance marketing par email : requête du contrôle de consentement.
    await repo.patch("clients", "c1", { emailOptOutAt: new Date().toISOString() });
    expect((await db.query("SELECT 1 FROM documents WHERE collection = 'clients' AND lower(data->>'email') = lower($1) AND data ? 'emailOptOutAt' LIMIT 1", ["LEILA@x.ma"])).rowCount).toBe(1);
  });
  it("données E2E : seed idempotent (toutes les étapes) puis purge de tout ce qui est [TEST]", async () => {
    process.env.E2E_PASSWORD = "Test-e2e-2026";
    await seed(db.pool);
    await seed(db.pool);
    const dossiers = new DossiersService(repo, agency, audit);
    const counts = await dossiers.counts(ADMIN, false);
    for (const stage of ["prospect", "quote", "reserved", "confirmed", "paid", "travelling", "completed", "cancelled", "lost"]) expect(counts[stage as keyof typeof counts], stage).toBeGreaterThan(0);
    expect((await db.query("SELECT count(*)::int AS n FROM users WHERE email LIKE '%@test.followmetravel.ma'")).rows[0].n).toBe(4);
    await purge(db.pool);
    expect((await db.query("SELECT count(*)::int AS n FROM documents WHERE id LIKE 'test-%'")).rows[0].n).toBe(0);
    expect((await db.query("SELECT count(*)::int AS n FROM users WHERE email LIKE '%@test.followmetravel.ma'")).rows[0].n).toBe(0);
    expect((await repo.findRow("reservations", "r1")).data.ref).toBe("FMT-1");
  });
  it("écarts de l'app : message entrant des validations, fiche client du dossier, journal par action, confirmation", async () => {
    await db.query("INSERT INTO chat_contacts (id, phone_e164, profile_name) VALUES ('kgap', '+212600000077', 'Leila')");
    await db.query("INSERT INTO chat_conversations (id, channel, contact_id) VALUES ('cgap', 'whatsapp', 'kgap')");
    await db.query("INSERT INTO chat_messages (id, conversation_id, channel, direction, body, origin, created_at) VALUES ('m1', 'cgap', 'whatsapp', 'in', 'Ancien message', 'contact', now() - interval '2 hours'), ('m2', 'cgap', 'whatsapp', 'in', '', 'contact', now() - interval '1 hour'), ('m3', 'cgap', 'whatsapp', 'in', 'Après la suggestion', 'contact', now() + interval '1 hour')");
    await db.query("UPDATE chat_messages SET transcript = 'Combien pour Bali ?' WHERE id = 'm2'");
    await db.query("INSERT INTO chat_agent_runs (id, conversation_id, channel, mode, proposed_reply, decision) VALUES ('rungap', 'cgap', 'whatsapp', 'suggestion', 'Bonjour', 'pending')");
    const replies = await repo.pendingReplies();
    expect(replies.find((r) => r.id === "rungap")).toMatchObject({ incoming_text: "Combien pour Bali ?" });
    await docs.insert("clients", "kmail", { name: "Sara", email: "Sara@X.ma" });
    await docs.insert("clients", "kphone", { name: "Omar", phone: "+212 677 88 99 00" });
    expect(await repo.clientIdFor("sara@x.ma", null)).toBe("kmail");
    expect(await repo.clientIdFor(null, "677889900")).toBe("kphone");
    expect(await repo.clientIdFor("nobody@x.ma", "600000000")).toBeNull();
    await audit.record({ caller: AGENT, collection: "reservations", documentId: "r1", action: "passport_viewed", message: "vu" });
    const journal = await audit.list({ action: "passport_viewed", collection: "reservations", userId: "agent1", limit: 10, offset: 0 });
    expect(journal.entries.map((e) => e.action)).toEqual(["passport_viewed"]);
    await docs.insert("reservations", "rconf", { ref: "FMT-C", status: "pending", totalEstimate: 1000, totalPax: 1, payments: "[]" });
    const changes = new ChangesService(repo, agency, audit, new DossiersService(repo, agency, audit));
    expect(await changes.confirm("rconf", ADMIN)).toMatchObject({ status: "confirmed" });
    expect((await repo.findRow("reservations", "rconf")).data).toMatchObject({ status: "confirmed", confirmedBy: "admin1" });
  });
});

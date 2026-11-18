import { describe, expect, it } from "vitest";
import { DEFAULT_AGENCY } from "../src/agency/agency";
import { assertSafeConnection, assertSafeTarget, E2E_CLIENT, E2E_DAYS, E2E_REPLY, E2E_TEMPLATES, closeTestMobileSessions, e2eTravelerName, resetCreatedReservations, resetTestCash, seedChat, seedPlan } from "../src/cli/seed-e2e";
import { isProspectRow, prospectItem, reservationItem } from "../src/mobile/dossiers.core";
import { STAGES } from "../src/mobile/stage";

const TODAY = "2026-11-17";

describe("données E2E (api/src/cli/seed-e2e.ts)", () => {
  it("refuse la production", () => {
    const ok = { E2E_SEED: "1" } as NodeJS.ProcessEnv;
    expect(() => assertSafeTarget("postgres://u:p@localhost:5432/fmt_recette", ok)).not.toThrow();
    expect(() => assertSafeTarget("postgres://u:p@localhost:5432/fmt_recette", {} as NodeJS.ProcessEnv)).toThrow(/E2E_SEED/);
    expect(() => assertSafeTarget("postgres://u:p@localhost:5432/fmt", { ...ok, NODE_ENV: "production" })).toThrow(/production/);
    expect(() => assertSafeTarget("postgres://followmetravel:x@postgres.followmetravel.svc.cluster.local:5432/followmetravel", ok)).toThrow(/production/);
    expect(() => assertSafeTarget("postgres://u:p@db-prod.example.com/app", ok)).toThrow(/production/);
    expect(() => assertSafeTarget(undefined, ok)).toThrow(/DATABASE_URL/);
  });

  it("serveur partagé avec la prod : rôle et schéma de recette exigés", async () => {
    const shared = "postgres://fmt_recette:x@postgres.followmetravel.svc.cluster.local:5432/followmetravel";
    const env = { E2E_SEED: "1", E2E_SCHEMA: "recette" } as NodeJS.ProcessEnv;
    expect(() => assertSafeTarget(shared, env)).not.toThrow();
    expect(() => assertSafeTarget(shared, { E2E_SEED: "1" } as NodeJS.ProcessEnv)).toThrow(/production/);
    expect(() => assertSafeTarget(shared, { ...env, E2E_SCHEMA: "public" })).toThrow(/production/);
    expect(() => assertSafeTarget(shared.replace("fmt_recette", "followmetravel"), env)).toThrow(/production/);

    const db = (schema: string, readable: number) => ({ query: async () => ({ rows: [{ schema, readable }] }) });
    await expect(assertSafeConnection(db("recette", 0), shared, env)).resolves.toBeUndefined();
    await expect(assertSafeConnection(db("public", 0), shared, env)).rejects.toThrow(/schéma/);
    await expect(assertSafeConnection(db("recette", 3), shared, env)).rejects.toThrow(/lire 3/);
    // Autre serveur (base jetable) : pas de vérification supplémentaire.
    await expect(assertSafeConnection(db("public", 9), "postgres://u:p@localhost:5432/fmt_recette", env)).resolves.toBeUndefined();
  });

  it("préfixe [TEST], ids test-…, toutes les étapes du pipeline couvertes", () => {
    const plan = seedPlan(TODAY);
    expect(plan.docs.every((d) => d.id.startsWith("test-"))).toBe(true);
    expect(plan.docs.filter((d) => d.collection === "products").every((d) => String(d.data.title).startsWith("[TEST] "))).toBe(true);
    expect(plan.docs.filter((d) => d.collection === "products")).toHaveLength(4);
    const created = (n: number) => new Date(Date.parse(`${TODAY}T10:00:00Z`) - n * 86_400_000);
    const quoted = new Set(plan.quotes.map((q) => q.prospectId));
    const stages = plan.docs.flatMap((d) => {
      const row = { id: d.id, data: d.data, created_at: created(d.createdDaysAgo), updated_at: created(0) };
      if (d.collection === "reservations") return [reservationItem(row, DEFAULT_AGENCY, TODAY).summary];
      if (d.collection === "clients" && isProspectRow(d.data)) return [prospectItem(row, TODAY, quoted.has(d.id)).summary];
      return [];
    });
    expect(stages).toHaveLength(12);
    expect(new Set(stages.map((s) => s.stage))).toEqual(new Set(STAGES));
    expect(stages.some((s) => s.overdue)).toBe(true);
    expect(stages.filter((s) => s.isNew).length).toBeGreaterThanOrEqual(2);
    expect(stages.every((s) => s.clientName.startsWith("[TEST]"))).toBe(true);
  });

  it("données des parcours E-04, E-10, E-11 et E-19", () => {
    const plan = seedPlan(TODAY);
    const doc = (collection: string, id: string) => plan.docs.find((d) => d.collection === collection && d.id === id)!;
    // E-04 / E-19 : fiche client (pas un prospect) au téléphone du premier voyageur de test-res-02.
    const client = doc("clients", E2E_CLIENT.id);
    expect(isProspectRow(client.data)).toBe(false);
    const res02 = JSON.parse(String(doc("reservations", "test-res-02").data.participants));
    expect(res02[0].phone).toBe(E2E_CLIENT.phone);
    expect(client.data.phone).toBe(E2E_CLIENT.phone);
    // E-10 : Bali a un second départ ouvert (JJ/MM du catalogue), celui que run.sh calcule.
    const bali = JSON.parse(String(doc("products", "test-pkg-bali").data.data)).departureDates;
    expect(bali.map((x: { from: string }) => x.from)).toEqual(["12/12", "19/12"]);
    expect(E2E_DAYS.otherDeparture).toBe(32);
    // E-11 : dossier confirmé, acompte versé, départ à J+20, qui est un départ du voyage.
    const res09 = doc("reservations", "test-res-09").data;
    expect(res09).toMatchObject({ status: "confirmed", travelStart: "2026-12-07", packageId: "test-pkg-istanbul" });
    expect(JSON.parse(String(res09.payments))[0].amount).toBe(4000);
    const istanbul = JSON.parse(String(doc("products", "test-pkg-istanbul").data.data)).departureDates;
    expect(istanbul.map((x: { from: string }) => x.from)).toContain("07/12");
    const row = { id: "test-res-09", data: res09, created_at: new Date(`${TODAY}T10:00:00Z`), updated_at: new Date(`${TODAY}T10:00:00Z`) };
    expect(reservationItem(row, DEFAULT_AGENCY, TODAY).summary.stage).not.toBe("ended");
  });

  it("seedChat : contact (offres acceptées), conversation hors fenêtre, modèles approuvés, rejouable", async () => {
    const calls: { sql: string; params: unknown[] }[] = [];
    const pool = { query: async (sql: string, params: unknown[] = []) => (calls.push({ sql, params }), { rows: [] }) };
    await seedChat(pool as never);
    const contact = calls.find((c) => c.sql.includes("INSERT INTO chat_contacts"))!;
    expect(contact.sql).toContain("'opted_in'");
    expect(contact.sql).toMatch(/ON CONFLICT \(id\) DO UPDATE SET[\s\S]*marketing_status = 'opted_in'/);
    expect(contact.params).toContain(E2E_CLIENT.phone);
    const conv = calls.find((c) => c.sql.includes("INSERT INTO chat_conversations"))!;
    expect(conv.sql).toContain("csw_expires_at");
    expect(conv.sql).toContain("now() - interval '1 day'");
    expect(calls.some((c) => c.sql.startsWith("DELETE FROM chat_messages"))).toBe(true);
    const templates = calls.filter((c) => c.sql.includes("INSERT INTO wa_templates"));
    expect(templates.map((t) => t.params[1])).toEqual(E2E_TEMPLATES.map((t) => t.name));
    expect(templates.every((t) => t.sql.includes("'APPROVED'"))).toBe(true);
    expect(E2E_TEMPLATES.map((t) => t.category).sort()).toEqual(["MARKETING", "UTILITY"]);
    // E-16 : suggestion de l'assistant remise en attente sur une conversation du chat du site.
    const run = calls.find((c) => c.sql.includes("INSERT INTO chat_agent_runs"))!;
    expect(run.params.slice(0, 2)).toEqual([E2E_REPLY.runId, E2E_REPLY.conversationId]);
    expect(run.sql).toMatch(/'web', 'suggestion'[\s\S]*'pending'[\s\S]*DO UPDATE SET decision = 'pending'/);
    expect(calls.find((c) => c.sql.includes("INSERT INTO chat_conversations") && c.params[0] === E2E_REPLY.conversationId)!.sql).toContain("'web'");
  });

  it("create-reservation [libellé] : voyageurs distinctifs, libellé contrôlé", () => {
    expect(e2eTravelerName("E20", "A")).toBe("[TEST] Voyageur E20 A");
    expect(e2eTravelerName(undefined, "B")).toBe("[TEST] Voyageur E2E B");
    expect(e2eTravelerName("x; DROP TABLE", "A")).toBe("[TEST] Voyageur E2E A");
  });

  it("seed : les réservations créées par les parcours sont supprimées (le départ d'Istanbul ne se remplit pas)", async () => {
    const calls: { sql: string; params: unknown[] }[] = [];
    const pool = {
      query: async (sql: string, params: unknown[] = []) => {
        calls.push({ sql, params });
        return { rows: sql.startsWith("DELETE FROM documents") ? [{ id: "6afd7d08" }, { id: "6afd899e" }] : [] };
      },
    };
    expect(await resetCreatedReservations(pool as never)).toBe(2);
    const del = calls[0];
    expect(del.sql).toContain("id NOT LIKE 'test-%'");
    expect(del.sql).toContain("data->>'packageId' LIKE 'test-%'");
    expect(del.params).toEqual(["%@test.followmetravel.ma"]);
    expect(calls.slice(1).map((c) => c.params[0])).toEqual([["6afd7d08", "6afd899e"], ["6afd7d08", "6afd899e"]]);
  });

  it("seed : sessions mobiles des comptes de test fermées (liste des appareils remise à zéro)", async () => {
    const calls: { sql: string; params: unknown[] }[] = [];
    const pool = { query: async (sql: string, params: unknown[] = []) => (calls.push({ sql, params }), { rows: [], rowCount: 12 }) };
    expect(await closeTestMobileSessions(pool as never)).toBe(12);
    expect(calls[0].sql).toContain("provider = 'mobile' AND revoked_at IS NULL");
    expect(calls[0].params).toEqual(["%@test.followmetravel.ma"]);
  });

  it("seed : caisse des comptes de test remise à zéro (dépenses et clôtures des parcours seulement)", async () => {
    const calls: { sql: string; params: unknown[] }[] = [];
    const pool = { query: async (sql: string, params: unknown[] = []) => (calls.push({ sql, params }), { rows: [], rowCount: sql.includes("cash_expenses") ? 5 : 1 }) };
    expect(await resetTestCash(pool as never)).toEqual({ expenses: 5, closings: 1 });
    expect(calls[0].sql).toMatch(/^DELETE FROM cash_expenses WHERE created_by IN \(SELECT id FROM users WHERE lower\(email\) LIKE \$1\)$/);
    // closed_by est le nom de qui a clôturé : la clôture d'un comptable de test est retrouvée par son nom.
    expect(calls[1].sql).toContain("DELETE FROM cash_closings WHERE closed_by IN (SELECT name FROM users WHERE lower(email) LIKE $1)");
    expect(calls[1].sql).toContain("OR user_id IN (SELECT id FROM users");
    expect(calls.every((c) => JSON.stringify(c.params) === JSON.stringify(["%@test.followmetravel.ma"]))).toBe(true);
  });
});

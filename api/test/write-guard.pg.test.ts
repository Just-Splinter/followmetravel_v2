// Écritures gardées et relecture sous verrou rejouées sur un vrai PostgreSQL (audit C2/C3).
// Lancé seulement si TEST_DATABASE_URL est défini (voir mobile.pg.test.ts).
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AgencyService } from "../src/agency/agency";
import { AuditService } from "../src/audit/audit.service";
import { DocumentsService } from "../src/collections/documents.service";
import type { Caller } from "../src/collections/policies";
import type { Config } from "../src/config";
import { DbService } from "../src/db/db.service";

const URL_ = process.env.TEST_DATABASE_URL;
const SCHEMA = "write_guard_it";
const admin: Caller = { id: "admin1", roles: ["admin"], isAdmin: true, isStaff: true };

describe.skipIf(!URL_)("écritures gardées sur PostgreSQL", () => {
  let pool: Pool;
  let db: DbService;
  let docs: DocumentsService;

  beforeAll(async () => {
    pool = new Pool({ connectionString: URL_ });
    await pool.query(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`);
    await pool.query(`CREATE SCHEMA ${SCHEMA}`);
    const sep = URL_!.includes("?") ? "&" : "?";
    db = new DbService({ databaseUrl: `${URL_}${sep}options=-c%20search_path%3D${SCHEMA}` } as Config);
    await db.onModuleInit();
    docs = new DocumentsService(db, new AuditService(db), new AgencyService(db));
    await docs.insert("reservations", "r1", { status: "pending", payments: JSON.stringify([{ id: "p0", amount: 1000 }]), meta: { b: 2, a: 1 } });
    await docs.insert("products", "pkg1", { title: "Istanbul", data: JSON.stringify({ departureDates: [{ from: "27/12", closed: false }] }) });
  }, 120_000);

  afterAll(async () => {
    await db?.onModuleDestroy();
    await pool?.query(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`);
    await pool?.end();
  });

  it("C2 : deux conseillers saisissent un paiement depuis la même version → le second est refusé, aucun paiement perdu", async () => {
    const read = await docs.findRow("reservations", "r1");
    const before = read.data.payments;
    await docs.update("reservations", "r1", { payments: JSON.stringify([{ id: "p0", amount: 1000 }, { id: "a", amount: 500 }]) }, admin, { expect: { payments: before } });
    await expect(
      docs.update("reservations", "r1", { payments: JSON.stringify([{ id: "p0", amount: 1000 }, { id: "b", amount: 300 }]) }, admin, { expect: { payments: before } }),
    ).rejects.toMatchObject({ status: 409 });
    expect(JSON.parse(String((await docs.findRow("reservations", "r1")).data.payments)).map((p: { id: string }) => p.id)).toEqual(["p0", "a"]);
  });

  it("valeur jsonb : ordre des clés indifférent ; champ absent = null ; autres champs libres", async () => {
    await expect(docs.update("reservations", "r1", { meta: { a: 1, b: 3 } }, admin, { expect: { meta: { a: 1, b: 2 }, missing: null } })).resolves.toBeTruthy();
    // Le statut a bougé (tâche de fond) : enregistrer les paiements passe quand même.
    await docs.patch("reservations", "r1", { status: "paid" });
    const cur = await docs.findRow("reservations", "r1");
    await expect(docs.update("reservations", "r1", { notes: "ok" }, admin, { expect: { notes: null } })).resolves.toBeTruthy();
    expect((await docs.findRow("reservations", "r1")).data).toMatchObject({ status: "paid", notes: "ok", payments: cur.data.payments });
  });

  it("C3 : version lue à la milliseconde ; une écriture sous verrou entre-temps fait refuser l'éditeur", async () => {
    const opened = (await docs.findRow("products", "pkg1")).updated_at.toISOString();
    // L'app ferme le départ du 27/12 (relecture sous verrou).
    await docs.mutateLocked("products", "pkg1", (row) => {
      const blob = JSON.parse(String(row.data.data));
      blob.departureDates[0].closed = true;
      return { patch: { data: JSON.stringify(blob) }, result: null };
    });
    await expect(docs.update("products", "pkg1", { data: JSON.stringify({ departureDates: [{ from: "27/12", closed: false }] }) }, admin, { expectUpdatedAt: opened })).rejects.toMatchObject({ status: 409 });
    expect(String((await docs.findRow("products", "pkg1")).data.data)).toContain('"closed":true');
    const fresh = (await docs.findRow("products", "pkg1")).updated_at.toISOString();
    await expect(docs.update("products", "pkg1", { title: "Istanbul 8J" }, admin, { expectUpdatedAt: fresh })).resolves.toBeTruthy();
  });

  it("C3 : deux écritures serveur simultanées sous verrou ne s'écrasent pas", async () => {
    const bump = (key: string) =>
      docs.mutateLocked("products", "pkg1", async (row) => {
        const blob = JSON.parse(String(row.data.data));
        await new Promise((r) => setTimeout(r, 30));
        blob[key] = true;
        return { patch: { data: JSON.stringify(blob) }, result: null };
      });
    await Promise.all([bump("a"), bump("b")]);
    const blob = JSON.parse(String((await docs.findRow("products", "pkg1")).data.data));
    expect(blob).toMatchObject({ a: true, b: true });
  });
});

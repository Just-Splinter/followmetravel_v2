// Écritures concurrentes (audit C2/C3) : le dashboard envoie les champs modifiés avec la valeur
// lue (expect) ou la version lue (expectUpdatedAt) ; l'API refuse (409) au lieu d'écraser.
import { describe, expect, it, vi } from "vitest";
import { DocumentsService, guardConflicts, parseWriteGuard } from "../src/collections/documents.service";
import type { Caller } from "../src/collections/policies";

const admin: Caller = { id: "admin1", roles: ["admin"], isAdmin: true, isStaff: true };
const agent: Caller = { id: "agent1", roles: ["agent"], isAdmin: false, isStaff: true };
const AT = new Date("2026-11-24T10:00:00.123Z");

function service(data: Record<string, unknown>, { updateRows = 1 } = {}) {
  const row = { collection: "reservations", id: "r1", data, created_at: new Date("2026-11-01T00:00:00Z"), updated_at: AT };
  const query = vi.fn(async (sql: string, _params?: unknown[]) => (/^\s*UPDATE/i.test(sql) ? { rows: updateRows ? [{ ...row, updated_at: new Date() }] : [] } : { rows: [row] }));
  const svc = new DocumentsService({ query } as never, { record: vi.fn(async () => undefined) } as never, {} as never);
  return { svc, query, updates: () => query.mock.calls.filter(([sql]) => /^\s*UPDATE/i.test(String(sql))) };
}

describe("garde d'écriture", () => {
  it("lit expect / expectUpdatedAt et refuse le reste", () => {
    expect(parseWriteGuard({ data: {} })).toBeUndefined();
    expect(parseWriteGuard({ expect: { payments: "[]" } })).toEqual({ expect: { payments: "[]" } });
    expect(parseWriteGuard({ expectUpdatedAt: "2026-11-24T10:00:00.123Z" })).toEqual({ expectUpdatedAt: "2026-11-24T10:00:00.123Z" });
    expect(() => parseWriteGuard({ expect: ["x"] })).toThrow();
    expect(() => parseWriteGuard({ expect: { "a'; drop": 1 } })).toThrow();
    expect(() => parseWriteGuard({ expectUpdatedAt: "hier" })).toThrow();
  });

  it("compare les valeurs lues (ordre des clés indifférent, absent = null) et la version", () => {
    const row = { data: { payments: [{ amount: 1, id: "p" }], status: "pending" }, updated_at: AT };
    expect(guardConflicts(row, { expect: { payments: [{ id: "p", amount: 1 }], notes: null } })).toEqual([]);
    expect(guardConflicts(row, { expect: { status: "confirmed" } })).toEqual(["status"]);
    expect(guardConflicts(row, { expectUpdatedAt: AT.toISOString() })).toEqual([]);
    expect(guardConflicts(row, { expectUpdatedAt: "2026-11-24T09:00:00.000Z" })).toEqual(["$updatedAt"]);
  });

  it("C2 : un reçu déposé entre-temps → 409, rien n'est écrit", async () => {
    const { svc, updates } = service({ status: "pending", bookingStep: "payment_review", payments: "[]", paymentProofs: '[{"id":"rc1"}]' });
    const stale = svc.update("reservations", "r1", { payments: '[{"amount":500}]' }, admin, { expect: { payments: '[{"amount":200}]' } });
    await expect(stale).rejects.toMatchObject({ status: 409 });
    expect(updates()).toHaveLength(0);
  });

  it("C2 : seuls les champs modifiés partent, l'UPDATE porte la condition sur leur valeur lue", async () => {
    const { svc, updates } = service({ status: "pending", payments: "[]", paymentProofs: '[{"id":"rc1"}]' });
    await svc.update("reservations", "r1", { payments: '[{"amount":500}]' }, admin, { expect: { payments: "[]" } });
    const [sql, params] = updates()[0] as [string, unknown[]];
    expect(sql).toMatch(/coalesce\(data->\$4, 'null'::jsonb\) = \$5::jsonb/);
    expect(params).toEqual(["reservations", "r1", JSON.stringify({ payments: '[{"amount":500}]' }), "payments", JSON.stringify("[]")]);
  });

  it("écriture simultanée (l'UPDATE conditionnel ne trouve plus la ligne) → 409", async () => {
    const { svc } = service({ status: "pending", payments: "[]" }, { updateRows: 0 });
    await expect(svc.update("reservations", "r1", { payments: "[1]" }, admin, { expect: { payments: "[]" } })).rejects.toMatchObject({ status: 409 });
  });

  it("conseiller : enregistrer un paiement ne renvoie plus le statut → plus de 403 quand le statut a changé seul", async () => {
    const { svc } = service({ status: "paid", payments: "[]" });
    await expect(svc.update("reservations", "r1", { payments: "[1]" }, agent, { expect: { payments: "[]" } })).resolves.toBeTruthy();
  });

  it("C3 : éditeur de voyage ouvert avant une modification faite ailleurs → 409", async () => {
    const { svc, updates } = service({ data: "{}" });
    await expect(svc.update("products", "r1", { data: '{"title":"x"}' }, admin, { expectUpdatedAt: "2026-11-24T09:59:00.000Z" })).rejects.toMatchObject({ status: 409 });
    expect(updates()).toHaveLength(0);
    await svc.update("products", "r1", { data: '{"title":"x"}' }, admin, { expectUpdatedAt: AT.toISOString() });
    expect(String(updates()[0][0])).toMatch(/date_trunc\('milliseconds', updated_at\) = \$4::timestamptz/);
  });
});

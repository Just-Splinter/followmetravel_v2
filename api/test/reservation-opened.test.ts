import { describe, expect, it, vi } from "vitest";
import { RESERVATION_PRIVATE_FIELDS, type Caller } from "../src/collections/policies";
import { ReservationsService } from "../src/reservations/reservations.service";

const caller = { id: "u-admin", isAdmin: true } as unknown as Caller;

const service = (updatedRows: unknown[], existing: Record<string, unknown> = {}) => {
  const db = { query: vi.fn().mockResolvedValue({ rows: updatedRows }) };
  const docs = { findRow: vi.fn().mockResolvedValue({ data: existing }) };
  const audit = { record: vi.fn().mockResolvedValue(undefined) };
  const svc = new ReservationsService(db as never, docs as never, {} as never, audit as never, {} as never, {} as never);
  return { svc, db, docs, audit };
};

describe("ReservationsService.markOpened", () => {
  it("première ouverture : enregistrée une fois, sans toucher à updated_at, tracée au journal", async () => {
    const { svc, db, audit } = service([{ data: {} }]);
    const out = await svc.markOpened("r1", caller);
    expect(out).toMatchObject({ openedBy: "u-admin", first: true });
    const [sql, params] = db.query.mock.calls[0];
    expect(sql).toContain("NOT (data ? 'openedAt')");
    expect(sql).not.toContain("updated_at");
    expect(params[0]).toBe("r1");
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({ documentId: "r1", message: "Dossier ouvert pour la première fois" }));
  });

  it("déjà ouverte : renvoie la première ouverture, pas de nouvelle entrée au journal", async () => {
    const { svc, audit } = service([], { openedAt: "2026-11-01T10:00:00.000Z", openedBy: "u-agent" });
    expect(await svc.markOpened("r1", caller)).toEqual({ openedAt: "2026-11-01T10:00:00.000Z", openedBy: "u-agent", first: false });
    expect(audit.record).not.toHaveBeenCalled();
  });

  it("champs internes : jamais visibles ni modifiables par le client", () => {
    expect(RESERVATION_PRIVATE_FIELDS).toEqual(expect.arrayContaining(["openedAt", "openedBy"]));
  });
});

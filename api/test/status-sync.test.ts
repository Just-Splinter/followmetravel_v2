// Statuts d'après le terrain : « Payée » quand le solde est encaissé, « Terminée » le lendemain du
// retour d'un dossier soldé ; un client revenu qui doit encore de l'argent reste « Confirmée ».
// Plus de changement libre du statut par l'API générique, sauf correction du gérant.
import { describe, expect, it, vi } from "vitest";
import { DEFAULT_AGENCY } from "../src/agency/agency";
import { DocumentsService } from "../src/collections/documents.service";
import type { Caller, Role } from "../src/collections/policies";
import { autoStatus } from "../src/reservations/status-sync";
import { addDays } from "../src/reservations/travel-dates";

const TODAY = "2026-11-19";
const dossier = (o: { status?: string; total?: number; paid?: number; start?: string; end?: string; bookingStep?: string }) => ({
  status: o.status ?? "confirmed",
  totalEstimate: o.total ?? 10000,
  travelStart: o.start ?? addDays(TODAY, 20),
  travelEnd: o.end ?? addDays(o.start ?? addDays(TODAY, 20), 7),
  payments: JSON.stringify(o.paid ? [{ id: "p1", amount: o.paid, method: "cash", date: TODAY }] : []),
  ...(o.bookingStep ? { bookingStep: o.bookingStep, bookingFlow: "prereservation" } : {}),
});
const auto = (d: Record<string, unknown>, today = TODAY) => autoStatus(d, new Date("2026-10-01T10:00:00Z"), DEFAULT_AGENCY, today);

describe("statuts automatiques", () => {
  it("solde encaissé avant le départ → Payée ; voyage fini et soldé → Terminée (depuis Confirmée ou Payée)", () => {
    expect(auto(dossier({ paid: 10000 }))).toMatchObject({ to: "paid" });
    expect(auto(dossier({ paid: 10000, start: addDays(TODAY, -10), end: addDays(TODAY, -1) }))).toMatchObject({ to: "completed" });
    expect(auto(dossier({ status: "paid", paid: 10000, start: addDays(TODAY, -10), end: addDays(TODAY, -1) }))).toMatchObject({ to: "completed" });
    expect(auto(dossier({ status: "paid", paid: 10000 }))).toBeNull();
  });

  it("le jour du retour : pas encore Terminée ; le lendemain oui", () => {
    const d = dossier({ paid: 10000, start: addDays(TODAY, -7), end: TODAY });
    expect(auto(d)).toMatchObject({ to: "paid" });
    expect(auto(d, addDays(TODAY, 1))).toMatchObject({ to: "completed" });
  });

  it("client revenu qui doit encore de l'argent : reste Confirmée (relances) ; sans prix : le gérant décide", () => {
    expect(auto(dossier({ paid: 4000, start: addDays(TODAY, -10), end: addDays(TODAY, -1) }))).toBeNull();
    expect(auto(dossier({ paid: 4000 }))).toBeNull();
    expect(auto(dossier({ total: 0, paid: 0, start: addDays(TODAY, -10), end: addDays(TODAY, -1) }))).toBeNull();
  });

  it("en attente, annulée, ou pré-réservation encore dans son parcours : rien", () => {
    expect(auto(dossier({ status: "pending", paid: 10000 }))).toBeNull();
    expect(auto(dossier({ status: "cancelled", paid: 10000 }))).toBeNull();
    expect(auto(dossier({ paid: 10000, bookingStep: "payment_review" }))).toBeNull();
  });
});

const as = (...roles: Role[]): Caller => ({ id: roles.join("-") || "client", roles, isAdmin: roles.includes("admin"), isStaff: roles.length > 0 });
function docs(stored: Record<string, unknown>) {
  const row = { collection: "reservations", id: "r1", data: stored, created_at: new Date(), updated_at: new Date() };
  const query = vi.fn(async () => ({ rows: [row] }));
  return new DocumentsService({ query } as never, { record: vi.fn(async () => undefined) } as never, { get: vi.fn(async () => DEFAULT_AGENCY) } as never);
}

describe("changement libre du statut (API générique)", () => {
  it("conseiller et comptable : refusé (actions du dossier) ; même statut renvoyé avec le reste : accepté", async () => {
    for (const c of [as("agent"), as("accounting")]) {
      await expect(docs({ status: "confirmed" }).update("reservations", "r1", { status: "cancelled" }, c)).rejects.toMatchObject({ status: 403 });
      await expect(docs({ status: "pending" }).update("reservations", "r1", { status: "paid" }, c)).rejects.toMatchObject({ status: 403 });
      await expect(docs({ status: "confirmed" }).update("reservations", "r1", { status: "confirmed", notes: "x" }, c)).resolves.toBeTruthy();
    }
  });

  it("gérant : correction possible", async () => {
    await expect(docs({ status: "completed" }).update("reservations", "r1", { status: "confirmed" }, as("admin"))).resolves.toBeTruthy();
  });
});

describe("tâche de fond : statuts automatiques sur tous les dossiers", () => {
  it("ancien dossier soldé → Payée une seule fois, journalisé, sans e-mail ; client qui doit encore → inchangé", async () => {
    const { setup } = await import("./booking.helpers");
    const { svc, repo, audit, sent } = setup();
    const start = addDays(new Date(svc.now()).toISOString().slice(0, 10), 30);
    repo.put("reservations", "old-paid", dossier({ paid: 10000, start }));
    repo.put("reservations", "old-owing", dossier({ paid: 3000, start }));
    const run = await svc.syncStatuses();
    expect(run).toEqual([{ id: "old-paid", action: "status_paid", done: true }]);
    expect(repo.rows.get("reservations|old-paid")!.data).toMatchObject({ status: "paid", paidAt: expect.any(String), statusAutoAt: expect.any(String) });
    expect(repo.rows.get("reservations|old-owing")!.data.status).toBe("confirmed");
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({ documentId: "old-paid", changes: { status: ["confirmed", "paid"] } }));
    expect(sent()).toEqual([]);
    expect(await svc.syncStatuses()).toEqual([]);
  });
});

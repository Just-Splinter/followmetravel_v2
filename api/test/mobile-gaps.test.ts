// Écarts relevés par l'équipe de l'app (mobile/README.md, « différences restantes »).
import { describe, expect, it, vi } from "vitest";
import { AuthController } from "../src/auth/auth.controller";
import { MobileController } from "../src/mobile/mobile.controller";
import { kpiInsights, previousPeriod, variationPct } from "../src/mobile/kpis.core";
import { deepLinkFor } from "../src/push/expo";
import { buildStaffNotification } from "../src/push/push.core";
import { OmraOpsService } from "../src/mobile/omra.service";
import { addDays } from "../src/reservations/travel-dates";
import { ADMIN, AGENT, COMPTA, TODAY, auditText, errOf, inDays, reservation, sejourPackage, setup } from "./mobile.helpers";
import { setupOps } from "./mobile-ops.helpers";

describe("1 · validations : message du client avec la réponse de l'assistant", () => {
  it("incoming = dernier message entrant (texte, canal, date) ; null s'il n'y en a pas", async () => {
    const env = setup();
    const base = { conversation_id: "c1", channel: "whatsapp", decision: "pending", proposed_reply: "Bonjour, le départ du 5 décembre est à 13 980 DH.", intent: "pricing", validator: { ok: true }, created_at: new Date(), contact_name: "Leila", phone: "+212600000001", csw_expires_at: new Date(Date.now() + 3_600_000), assigned_to: null, reservation_id: null };
    env.repo.replies = [
      { ...base, id: "run1", incoming_text: "Salam, combien pour Istanbul en décembre ?", incoming_at: new Date("2026-11-18T08:00:00Z") },
      { ...base, id: "run2", conversation_id: "c2", channel: "web", incoming_text: null, incoming_at: null },
    ];
    const list = await env.approvals.list(AGENT, "replies");
    expect(list.items[0]).toMatchObject({ id: "run1", text: base.proposed_reply, incoming: { text: "Salam, combien pour Istanbul en décembre ?", channel: "whatsapp", at: "2026-11-18T08:00:00.000Z" } });
    expect(list.items[1].incoming).toBeNull();
  });
});

describe("3 et 11 · fiche dossier : clientId et omraAlert", () => {
  it("fiche client par email, sinon par téléphone ; null si aucune ; signalement Omra exposé", async () => {
    const env = setup();
    sejourPackage(env.repo, "pkg1");
    reservation(env.repo, "r1", { omraAlert: { kind: "visa_refused", travelerId: "1", at: "2026-11-17T10:00:00Z", by: "agent1" } });
    reservation(env.repo, "r2", { userEmail: "inconnu@example.com", participants: JSON.stringify([{ fullName: "X", phone: "0655000000" }]) });
    env.repo.put("clients", "k-phone", { name: "Sara", phone: "+212 612 345 678" });
    env.repo.put("clients", "k-mail", { name: "Sara B.", email: "SARA@example.com" });
    const d1 = await env.dossiers.detail("r1", AGENT);
    expect(d1.clientId).toBe("k-mail");
    expect(d1.omraAlert).toEqual({ kind: "visa_refused", travelerId: "1", at: "2026-11-17T10:00:00Z", by: "agent1" });
    const d2 = await env.dossiers.detail("r2", AGENT);
    expect(d2).toMatchObject({ clientId: null, omraAlert: null });
    env.repo.col("clients").delete("k-mail");
    expect((await env.dossiers.detail("r1", AGENT)).clientId).toBe("k-phone");
  });
});

describe("4 · pilotage : séries, provenance, variation", () => {
  it("période précédente de même durée ; variation en %", () => {
    expect(previousPeriod("2026-11-01", "2026-11-18")).toEqual({ from: "2026-10-14", to: "2026-10-31" });
    expect(previousPeriod("2026-11-12", "2026-11-18")).toEqual({ from: "2026-11-05", to: "2026-11-11" });
    expect(variationPct(150, 100)).toBe(50);
    expect(variationPct(80, 100)).toBe(-20);
    expect(variationPct(10, 0)).toBeNull();
  });

  it("séries par jour (CA, encaissé hors avoirs, nouveaux dossiers), sources, variation", async () => {
    const env = setup();
    sejourPackage(env.repo, "pkg1");
    const at = (n: number) => new Date(Date.parse(`${addDays(TODAY, n)}T09:00:00Z`));
    reservation(env.repo, "a", { total: 10000, source: "whatsapp", payments: JSON.stringify([{ id: "p1", amount: 3000, method: "cash", date: TODAY }, { id: "p2", amount: 500, method: "credit", date: TODAY }]) }, at(0));
    reservation(env.repo, "b", { total: 5000, userId: "u1" }, at(-1));
    reservation(env.repo, "c", { total: 7000, status: "cancelled" }, at(-1));
    reservation(env.repo, "old", { total: 4000, userId: "u2" }, at(-10));
    env.repo.put("clients", "k1", { name: "L", source: "quote", notes: "[quote — 2026-11-18] Destination : Bali" }, at(0));
    const k = (await env.kpis.kpis(ADMIN, "week")) as Record<string, any>;
    expect(k.series).toHaveLength(7);
    expect(k.series.at(-1)).toEqual({ date: TODAY, revenue: 10000, collected: 3000, newDossiers: 2, reservations: 1 });
    expect(k.series.at(-2)).toMatchObject({ date: addDays(TODAY, -1), revenue: 5000, newDossiers: 2, reservations: 1 });
    expect(k.sources).toEqual(expect.arrayContaining([
      { source: "whatsapp", dossiers: 1, reservations: 1, revenue: 10000 },
      { source: "site", dossiers: 1, reservations: 1, revenue: 5000 },
      { source: "quote", dossiers: 1, reservations: 0, revenue: 0 },
    ]));
    expect(k.sources.some((s: { source: string; reservations: number }) => s.source === "manual" && s.reservations === 1)).toBe(false); // annulé exclu
    expect(k.previous).toMatchObject({ from: addDays(TODAY, -13), to: addDays(TODAY, -7), reservations: 1, sales: 4000 });
    expect(k.variation).toMatchObject({ sales: 275, reservations: 100 });
    expect(k.agency.collected).toBe(3000);
  });

  it("conseiller : séries et sources sur ses seuls dossiers", async () => {
    const env = setup();
    sejourPackage(env.repo, "pkg1");
    reservation(env.repo, "mine", { total: 6000, assignedTo: "agent1" }, new Date());
    reservation(env.repo, "theirs", { total: 9000, assignedTo: "agent2" }, new Date());
    const k = (await env.kpis.kpis(AGENT, "week")) as Record<string, any>;
    expect(k.series.at(-1).revenue).toBe(6000);
    expect(k.sources.reduce((s: number, x: { revenue: number }) => s + x.revenue, 0)).toBe(6000);
    expect(kpiInsights([], [], TODAY, TODAY).series).toEqual([{ date: TODAY, revenue: 0, collected: 0, newDossiers: 0, reservations: 0 }]);
  });
});

describe("8 · remise : aperçu dryRun", () => {
  it("montant, plafond, validation nécessaire — rien n'est écrit", async () => {
    const env = setup();
    sejourPackage(env.repo, "pkg1");
    reservation(env.repo, "r1", { total: 13980 });
    expect(await env.changes.discount("r1", AGENT, { dryRun: true, percent: 8 })).toEqual({ dryRun: true, applied: false, amount: 1118.4, percent: 8, cumulativePercent: 8, ceiling: 5, action: "request", requiresApproval: true, totalAfter: 12861.6 });
    expect(await env.changes.discount("r1", AGENT, { dryRun: true, amount: 500 })).toMatchObject({ action: "apply", requiresApproval: false, totalAfter: 13480 });
    expect(await env.changes.discount("r1", COMPTA, { dryRun: true, amount: 10 })).toMatchObject({ action: "forbidden", requiresApproval: false });
    expect(await env.changes.discount("r1", ADMIN, { dryRun: true, percent: 30 })).toMatchObject({ action: "apply", ceiling: null });
    expect(env.repo.col("reservations").get("r1")!.data.totalEstimate).toBe(13980);
    expect(env.repo.approvalRows).toHaveLength(0);
    expect(env.audit.record).not.toHaveBeenCalled();
  });
});

describe("9 · annulation : grille des paliers et palier appliqué", () => {
  it("dryRun et application renvoient la grille (agence ou package) et le remboursement / avoir calculés", async () => {
    const env = setup();
    sejourPackage(env.repo, "pkg1", { start: inDays(20) });
    reservation(env.repo, "r1", { total: 13980, paid: [8000], start: inDays(20) });
    const p = await env.changes.cancel("r1", ADMIN, { dryRun: true, settlement: "partial", refundAmount: 1000 });
    expect(p).toMatchObject({
      daysBefore: 20, feePercent: 30, fee: 4194, refundable: 3806, refundAmount: 1000, creditAmount: 2806, policySource: "agency",
      appliedTier: { daysBefore: 15, feePercent: 30 },
      tiers: [{ daysBefore: 30, feePercent: 10 }, { daysBefore: 15, feePercent: 30 }, { daysBefore: 7, feePercent: 50 }, { daysBefore: 0, feePercent: 100 }],
    });
    sejourPackage(env.repo, "pkg2", { start: inDays(20), policy: [{ daysBefore: 10, feePercent: 20 }, { daysBefore: 0, feePercent: 60 }] });
    reservation(env.repo, "r2", { packageId: "pkg2", total: 10000, paid: [10000], start: inDays(20) });
    const applied = await env.changes.cancel("r2", ADMIN, { dryRun: false, reason: "Client", settlement: "refund" });
    expect(applied).toMatchObject({ applied: true, policySource: "package", appliedTier: { daysBefore: 10, feePercent: 20 }, tiers: [{ daysBefore: 10, feePercent: 20 }, { daysBefore: 0, feePercent: 60 }], refundAmount: 8000 });
  });
});

describe("10 · voyage en cours : voyageurs pour l'appel", () => {
  it("travelers reste un nombre ; la liste donne dossierId, travelerId, nom, téléphone", async () => {
    const env = setupOps();
    sejourPackage(env.repo, "pkg1", { start: inDays(-1) });
    reservation(env.repo, "r1", { start: inDays(-1) });
    expect((await env.trips.active())[0].travelers).toBe(2);
    expect(await env.trips.travelers("pkg1", inDays(-1))).toEqual([
      { dossierId: "r1", travelerId: "0", name: "Sara Bennani", phone: "+212612345678" },
      { dossierId: "r1", travelerId: "1", name: "Omar Bennani", phone: null },
    ]);
  });
});

describe("11 · lien de l'incident en voyage", () => {
  it("fmtagence://trips/<packageId>/<from>", () => {
    const n = buildStaffNotification("trip_incident", { packageId: "pkg1", travelStart: "2026-11-17", incidentKind: "baggage" });
    expect(deepLinkFor("trip_incident", n.url)).toBe("fmtagence://trips/pkg1/2026-11-17");
    // Autres liens de départ inchangés.
    expect(deepLinkFor("other", "/dashboard/departures?packageId=pkg1")).toBe("fmtagence://departures/pkg1");
  });
});

describe("13 · étapes Omra : certificat de vaccin, photo, visa", () => {
  it("fileId du bucket privé accepté et renvoyé ; fichier public ou inconnu refusé", async () => {
    const env = setupOps();
    env.repo.put("products", "om1", { title: "Omra", status: "published", data: JSON.stringify({ kind: "omra", v: 2, departures: [{ id: "d", from: inDays(30), to: inDays(44) }], formulas: [{ id: "f1", prices: { double: 18000 } }] }) });
    reservation(env.repo, "o1", { packageId: "om1", start: inDays(30) });
    const storage = { locate: vi.fn(async (id: string) => (id.startsWith("priv") ? "private" : id.startsWith("pub") ? "public" : null)) };
    const omra = new OmraOpsService(env.repo, env.audit as never, { get: async () => env.agency } as never, env.dossiers, env.push as never, storage as never);
    const out = await omra.updateStep("o1", "0", AGENT, { step: "vaccine", status: "received", fileId: "privVac1" });
    expect(out.steps.vaccine).toMatchObject({ status: "received", fileId: "privVac1" });
    expect((await omra.updateStep("o1", "0", AGENT, { step: "photo", status: "received", fileId: "privPhoto" })).steps.photo.fileId).toBe("privPhoto");
    expect((await omra.updateStep("o1", "0", AGENT, { step: "visa", status: "accepted", fileId: "privVisa" })).steps.visa).toMatchObject({ status: "accepted", fileId: "privVisa" });
    expect((await errOf(omra.updateStep("o1", "0", AGENT, { step: "vaccine", status: "received", fileId: "pubVac" }))).body.type).toBe("file_not_private");
    expect((await errOf(omra.updateStep("o1", "0", AGENT, { step: "vaccine", status: "received", fileId: "../x" }))).body.type).toBe("file_invalid");
    const p = await omra.pilgrims("om1", inDays(30));
    expect(p.pilgrims[0].steps).toMatchObject({ vaccine: { fileId: "privVac1" }, photo: { fileId: "privPhoto" }, visa: { fileId: "privVisa" } });
  });
});

describe("6 · journal des passeports affichés en clair", () => {
  function controller() {
    const audit = { list: vi.fn(async () => ({ total: 0, entries: [] })) };
    const ctrl = new MobileController(...(Array.from({ length: 7 }, () => ({})) as never as [never, never, never, never, never, never, never]), {} as never, audit as never);
    return { ctrl, audit };
  }
  const req = (id: string, labels: string[]) => ({ user: { id, name: id, email: `${id}@x`, labels } }) as never;

  it("conseiller et comptable : les leurs seulement ; gérant : tous ou un membre", async () => {
    const { ctrl, audit } = controller();
    await ctrl.passportJournal(req("agent1", ["agent"]), "admin1", "500");
    expect(audit.list).toHaveBeenLastCalledWith({ action: "passport_viewed", collection: "reservations", userId: "agent1", limit: 100, offset: 0 });
    await ctrl.passportJournal(req("compta1", ["accounting"]));
    expect(audit.list).toHaveBeenLastCalledWith(expect.objectContaining({ userId: "compta1", limit: 50 }));
    await ctrl.passportJournal(req("admin1", ["admin"]));
    expect(audit.list).toHaveBeenLastCalledWith(expect.objectContaining({ userId: undefined }));
    await ctrl.passportJournal(req("admin1", ["admin"]), "agent1", "20");
    expect(audit.list).toHaveBeenLastCalledWith(expect.objectContaining({ userId: "agent1", limit: 20 }));
    expect(() => ctrl.passportJournal(req("client", []))).toThrow();
  });
});

describe("7 · confirmer un dossier", () => {
  it("pending → confirmed, journal (frise), suites du dashboard (push / WhatsApp, email) ; déjà confirmé → 409", async () => {
    const env = setup();
    sejourPackage(env.repo, "pkg1");
    reservation(env.repo, "r1", { status: "pending" });
    const docs = { afterUpdate: vi.fn() };
    (env.changes as unknown as { docs: unknown }).docs = docs;
    // Sans acompte : le conseiller et la comptable ne confirment pas, le gérant oui.
    expect((await errOf(env.changes.confirm("r1", AGENT))).status).toBe(403);
    expect((await errOf(env.changes.confirm("r1", COMPTA))).status).toBe(403);
    const out = await env.changes.confirm("r1", ADMIN);
    expect(out).toMatchObject({ id: "r1", status: "confirmed", confirmedAt: expect.any(String), finance: { total: 10000 } });
    expect(env.repo.col("reservations").get("r1")!.data).toMatchObject({ status: "confirmed", confirmedBy: "admin1" });
    expect(docs.afterUpdate).toHaveBeenCalledWith("reservations", "r1", expect.objectContaining({ status: "pending" }), expect.objectContaining({ status: "confirmed" }), ADMIN);
    expect(env.emails.sendForReservation).toHaveBeenCalledWith("reservation_confirmed", expect.objectContaining({ $id: "r1", status: "confirmed" }), {}, ADMIN);
    expect(env.audit.record).toHaveBeenCalledWith(expect.objectContaining({ documentId: "r1", changes: { status: ["pending", "confirmed"] } }));
    expect((await errOf(env.changes.confirm("r1", ADMIN))).body.type).toBe("already_confirmed");
    // Acompte reçu : le conseiller confirme.
    reservation(env.repo, "r3", { status: "pending", paid: [10000] });
    expect(await env.changes.confirm("r3", AGENT)).toMatchObject({ id: "r3", status: "confirmed" });
    reservation(env.repo, "r2", { status: "cancelled" });
    expect((await errOf(env.changes.confirm("r2", ADMIN))).body.type).toBe("not_confirmable");
    expect(auditText(env)).toContain("Dossier confirmé depuis l'application mobile");
  });
});

describe("14 · préférence messageSignature", () => {
  it("enregistrée et relue telle quelle (préférences du compte, session de l'app)", async () => {
    let prefs: Record<string, unknown> = { theme: "dark" };
    const auth = { updatePrefs: vi.fn(async (_id: string, p: Record<string, unknown>) => { prefs = p; return { id: "agent1", email: "a@x", name: "Nadia", labels: ["agent"], prefs, created_at: new Date(), updated_at: new Date(), password_updated_at: null, accessed_at: null, status: true, email_verification: true }; }) };
    const ctrl = new AuthController(auth as never, { cookie: {} } as never);
    const user = { id: "agent1", prefs } as never;
    const out = await ctrl.updatePrefs({ user } as never, { prefs: { theme: "dark", messageSignature: "Nadia — Follow Me Travel" } });
    expect(out.prefs).toEqual({ theme: "dark", messageSignature: "Nadia — Follow Me Travel" });
    expect(ctrl.prefs({ user: { prefs } } as never)).toEqual({ theme: "dark", messageSignature: "Nadia — Follow Me Travel" });
  });
});

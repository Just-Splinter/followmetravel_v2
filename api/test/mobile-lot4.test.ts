// Lot 4 : caisse (dépenses idempotentes, clôture, réouverture, totaux par
// mode), remboursements, avoirs, export comptable, rentabilité, équipe.
import ExcelJS from "exceljs";
import { describe, expect, it, vi } from "vitest";
import { FinanceService } from "../src/finance/finance.service";
import { AccountingService, CashService, ProfitabilityService, TeamService } from "../src/mobile/lot4.service";
import { breakEvenSeats, cashTotals, creditNumber, creditStatus, median, splitCosts, supplierDues } from "../src/mobile/ops.core";
import { ADMIN, AGENT, AGENT2, COMPTA, TODAY, auditText, ddmm, errOf, inDays, reservation, sejourPackage } from "./mobile.helpers";
import { setupOps } from "./mobile-ops.helpers";

const KEY = (n: number) => `0000000${n}-aaaa-4bbb-8ccc-dddddddddddd`;

function setup(agency = {}) {
  const env = setupOps(agency);
  const agencyService = { get: vi.fn(async () => env.agency) };
  // FinanceService réel sur les documents en mémoire (même planning que le dashboard).
  const docs = {
    allRows: vi.fn(async (collection: string, _where?: string, params: unknown[] = []) => {
      const rows = [...env.repo.col(collection).values()];
      const statuses = params.find((p) => Array.isArray(p)) as string[] | undefined;
      return statuses ? rows.filter((r) => statuses.includes(String(r.data.status))) : rows;
    }),
    findRow: vi.fn(async (c: string, id: string) => env.repo.findRow(c, id)),
  };
  const finance = new FinanceService(docs as never, agencyService as never, {} as never);
  // Les dossiers de l'app voient les avoirs et la caisse.
  (env.changes as unknown as { ops: unknown }).ops = env.ops;
  (env.payments as unknown as { ops: unknown }).ops = env.ops;
  const cash = new CashService(env.repo, env.ops, env.audit as never, env.dossiers, env.today);
  const accounting = new AccountingService(env.repo, env.ops, env.audit as never, env.payments, agencyService as never);
  const profitability = new ProfitabilityService(env.repo, finance, agencyService as never);
  const team = new TeamService(env.repo, env.ops, env.audit as never, env.dossiers, env.kpis, env.push as never);
  return { ...env, planning: finance, cash, accounting, profitability, team };
}

describe("caisse du jour", () => {
  function seed() {
    const env = setup();
    sejourPackage(env.repo, "pkg1");
    reservation(env.repo, "r1", { total: 20000 });
    return env;
  }

  it("dépense idempotente : même clé rejouée (y compris en parallèle) → une seule dépense", async () => {
    const env = seed();
    const body = { label: "Taxi aéroport", amount: 150, method: "cash", date: TODAY, receiptFileId: "f1" };
    const results = await Promise.all([1, 2, 3].map(() => env.cash.addExpense(AGENT, KEY(1), body)));
    expect(results.map((r) => r.status).sort()).toEqual([200, 200, 201]);
    expect(new Set(results.map((r) => r.body.id)).size).toBe(1);
    expect(env.ops.expenseRows).toHaveLength(1);
    expect((await errOf(env.cash.addExpense(AGENT, undefined, body))).body.type).toBe("idempotency_key_required");
    expect((await errOf(env.cash.addExpense(AGENT, KEY(2), { ...body, amount: -1 }))).status).toBe(400);
  });

  it("totaux par mode = somme des encaissements du jour ; espèces attendues = espèces − dépenses en espèces", async () => {
    const env = seed();
    await env.payments.record("r1", AGENT, KEY(3), { amount: 3000, method: "cash" });
    await env.payments.record("r1", AGENT, KEY(4), { amount: 2000, method: "card" });
    await env.payments.record("r1", COMPTA, KEY(5), { amount: 1000, method: "cheque" });
    await env.cash.addExpense(AGENT, KEY(6), { label: "Timbres", amount: 50, method: "cash" });
    const agency = await env.cash.view(ADMIN, { date: TODAY });
    expect(agency.byMethod).toEqual({ cash: 3000, transfer: 0, card: 2000, cheque: 1000 });
    expect(agency.collected).toBe(agency.payments.reduce((s, p) => s + p.amount, 0));
    expect(agency.expectedCash).toBe(2950);
    // Conseiller : sa caisse seulement, même s'il demande celle d'un autre.
    const mine = await env.cash.view(AGENT, { date: TODAY, userId: "compta1" });
    expect(mine).toMatchObject({ userId: "agent1", byMethod: { cash: 3000, card: 2000, cheque: 0 }, expectedCash: 2950, refundsDue: [] });
    expect(cashTotals([{ amount: 10, method: "check" }], [{ amount: 3, method: "card" }])).toMatchObject({ byMethod: { cheque: 10 }, expectedCash: 0 });
  });

  it("clôture : écart, verrouillage (dépenses et encaissements refusés), réouverture par le gérant seulement, journal", async () => {
    const env = seed();
    await env.payments.record("r1", AGENT, KEY(7), { amount: 1000, method: "cash" });
    const closed = await env.cash.close(AGENT, { date: TODAY, countedCash: 980, note: "pièce manquante" });
    expect(closed).toMatchObject({ expectedCash: 1000, countedCash: 980, gap: -20, closedBy: "Nadia" });
    expect(auditText(env)).toContain("attendu 1000 DH, compté 980 DH, écart -20 DH");
    expect((await errOf(env.cash.close(AGENT, { date: TODAY, countedCash: 1000 }))).body.type).toBe("cash_closed");
    expect((await errOf(env.cash.addExpense(AGENT, KEY(8), { label: "x", amount: 10, method: "cash" }))).body.type).toBe("cash_closed");
    expect((await errOf(env.payments.record("r1", AGENT, KEY(9), { amount: 10, method: "cash" }))).body.type).toBe("cash_closed");
    // Un collègue (autre caisse) n'est pas bloqué.
    expect((await env.cash.addExpense(AGENT2, KEY(10), { label: "y", amount: 10, method: "cash" })).status).toBe(201);
    expect((await errOf(env.cash.reopen(AGENT, { date: TODAY, userId: "agent1", note: "erreur" }))).status).toBe(403);
    expect((await errOf(env.cash.reopen(ADMIN, { date: TODAY, userId: "agent1" }))).body.type).toBe("reason_required");
    await env.cash.reopen(ADMIN, { date: TODAY, userId: "agent1", note: "Recompté" });
    expect(auditText(env)).toContain("rouverte — Recompté");
    expect((await env.cash.addExpense(AGENT, KEY(8), { label: "x", amount: 10, method: "cash" })).status).toBe(201);
    // Clôture de l'agence : verrouille tout le monde.
    await env.cash.close(ADMIN, { date: TODAY, countedCash: 0 });
    expect((await errOf(env.cash.addExpense(AGENT2, KEY(11), { label: "z", amount: 10, method: "cash" }))).body.type).toBe("cash_closed");
  });
});

describe("annulation avec avoir et remboursement", () => {
  it("avoir numéroté AV-AAAA-NNNN, liste par statut ; remboursement « à payer » exécuté une fois (sortie de caisse)", async () => {
    const env = setup();
    sejourPackage(env.repo, "pkg1", { start: inDays(60) });
    reservation(env.repo, "r1", { total: 10000, paid: [5000], start: inDays(60) });
    reservation(env.repo, "r2", { total: 10000, paid: [5000], start: inDays(60) });
    const credit = await env.changes.cancel("r1", ADMIN, { dryRun: false, reason: "Client", settlement: "credit" });
    expect(credit).toMatchObject({ creditAmount: 4000, creditNumber: `AV-${TODAY.slice(0, 4)}-0001` });
    expect(env.repo.col("reservations").get("r1")!.data.cancellation).toMatchObject({ creditNumber: `AV-${TODAY.slice(0, 4)}-0001` });
    expect(await env.accounting.credits("open")).toEqual([expect.objectContaining({ number: `AV-${TODAY.slice(0, 4)}-0001`, amount: 4000, dossierId: "r1", status: "open" })]);
    expect(await env.accounting.credits("expired")).toEqual([]);
    expect(creditNumber(2027, 12)).toBe("AV-2027-0012");
    expect(creditStatus({ status: "open", expires_at: "2026-01-01" }, TODAY)).toBe("expired");

    await env.changes.cancel("r2", ADMIN, { dryRun: false, reason: "Client", settlement: "refund" });
    expect((await env.cash.view(COMPTA, { date: TODAY })).refundsDue).toEqual([expect.objectContaining({ dossierId: "r2", amount: 4000 })]);
    expect((await errOf(env.cash.executeRefund("r2", AGENT, KEY(1), { method: "transfer" }))).status).toBe(403);
    const done = await env.cash.executeRefund("r2", COMPTA, KEY(1), { method: "transfer" });
    expect(done).toMatchObject({ status: 201, body: { kind: "refund", amount: 4000, method: "transfer" } });
    expect((await env.cash.executeRefund("r2", COMPTA, KEY(1), { method: "transfer" })).status).toBe(200);
    expect((await errOf(env.cash.executeRefund("r2", COMPTA, KEY(2), { method: "transfer" }))).body.type).toBe("no_refund_due");
    expect(env.repo.col("reservations").get("r2")!.data.cancellation).toMatchObject({ refundStatus: "paid", refundMethod: "transfer" });
    expect((await env.cash.view(COMPTA, { date: TODAY })).refundsDue).toEqual([]);
  });
});

describe("export comptable", () => {
  function seed() {
    const env = setup();
    const month = TODAY.slice(0, 7);
    sejourPackage(env.repo, "pkg1");
    reservation(env.repo, "r1", { total: 9000, invoiceNumber: `F${TODAY.slice(0, 4)}-0007`, invoiceDate: TODAY, payments: JSON.stringify([{ id: "p1", amount: 9000, method: "check", date: TODAY }]) });
    reservation(env.repo, "r2", { total: 5000, payments: JSON.stringify([{ id: "p2", amount: 1000, method: "cash", date: TODAY }, { id: "old", amount: 700, method: "cash", date: "2020-01-05" }]) });
    return { env, month };
  }

  it("contenu : factures, avoirs, encaissements par mode, dépenses ; synthèse", async () => {
    const { env, month } = seed();
    await env.cash.addExpense(AGENT, KEY(1), { label: "Fournitures", amount: 200, method: "card" });
    await env.ops.insertCredit({ id: "c1", reservation_id: "r9", client_name: "Leila", client_email: null, amount: 1500, expires_at: inDays(365), created_by: "admin1" }, 2026);
    const m = await env.accounting.month(month);
    expect(m.invoices).toEqual([{ number: `F${TODAY.slice(0, 4)}-0007`, date: TODAY, dossier: "FMT-R1", client: "Sara Bennani", total: 9000 }]);
    expect(m.payments.map((p) => [p.id, p.method, p.amount])).toEqual([["p1", "cheque", 9000], ["p2", "cash", 1000]]);
    expect(m.credits).toEqual([expect.objectContaining({ number: "AV-2026-0001", amount: 1500 })]);
    expect(m.summary).toMatchObject({ byMethod: { cash: 1000, cheque: 9000 }, collected: 10000, expenses: 200, invoiced: 9000, credited: 1500 });

    const xlsx = await env.accounting.export(COMPTA, month, "xlsx");
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(xlsx.buffer as never);
    expect(wb.worksheets.map((w) => w.name)).toEqual(["Synthèse", "Factures", "Avoirs", "Encaissements", "Dépenses"]);
    expect(wb.getWorksheet("Encaissements")!.rowCount).toBe(3);
    const csv = (await env.accounting.export(ADMIN, month, "csv")).buffer.toString("utf8");
    expect(csv.charCodeAt(0)).toBe(0xfeff);
    expect(csv).toContain("encaissement;" + TODAY + ";p1;FMT-R1;Sara Bennani;;cheque;9000.00");
    expect(csv).toContain("avoir;");
    expect(csv).toContain("depense;" + TODAY + ";;;;Fournitures;card;-200.00");
    expect(auditText(env)).toContain(`Export comptable ${month} (xlsx)`);
  });

  it("droits : conseiller refusé ; mois invalide", async () => {
    const { env, month } = seed();
    expect((await errOf(env.accounting.export(AGENT, month, "xlsx"))).status).toBe(403);
    expect((await errOf(env.accounting.export(ADMIN, "2026-13", "csv"))).status).toBe(400);
  });
});

describe("rentabilité", () => {
  it.each([
    [0, 5000, 1000, 0],
    [-10, 5000, 1000, 0],
    [12000, 5000, 1000, 3],
    [12001, 5000, 1000, 4],
    [8000, 5000, 1000, 2],
    [10000, 5000, 5000, null],
    [10000, 5000, 6000, null],
    [10000, 0, 0, null],
  ])("point mort : fixes %d, prix moyen %d, variable %d → %s", (fixed, avg, variable, expected) => {
    expect(breakEvenSeats(fixed, avg, variable)).toBe(expected);
  });

  it("coûts fournisseurs : fixes / par voyageur ; échéances à 30 jours non réglées", () => {
    const costs = [{ supplier: "Hôtel", label: "Chambres", amount: 400, perPax: true, dueDate: inDays(10) }, { supplier: "Bus", label: "Transferts", amount: 3000, dueDate: inDays(40) }, { supplier: "Guide", label: "Forfait", amount: 1000, dueDate: inDays(5), paidAt: inDays(-1) }];
    expect(splitCosts(costs)).toEqual({ fixed: 4000, perPax: 400 });
    expect(supplierDues([{ title: "Istanbul", start: inDays(20), pax: 10, costs }], TODAY)).toEqual([{ name: "Hôtel", label: "Chambres", amount: 4000, dueDate: inDays(10), departure: `Istanbul — ${inDays(20)}` }]);
    expect(median([5, 1, 3])).toBe(3);
    expect(median([4, 1, 3, 2])).toBe(2.5);
    expect(median([])).toBeNull();
  });

  it("mêmes chiffres que le planning des départs ; point mort et trésorerie", async () => {
    const env = setup();
    const start = inDays(20);
    sejourPackage(env.repo, "pkg1", { start, capacity: 20 });
    const pkg = env.repo.col("products").get("pkg1")!;
    const blob = JSON.parse(String(pkg.data.data));
    blob.departureDates[0].supplierCosts = [{ supplier: "Hôtel", label: "Chambres", amount: 2000, perPax: true, dueDate: inDays(15) }, { supplier: "Bus", label: "Transferts", amount: 9000, dueDate: inDays(5) }];
    pkg.data.data = JSON.stringify(blob);
    reservation(env.repo, "r1", { start, total: 10000, totalPax: 2, costs: JSON.stringify([{ amount: 6000 }]) });
    reservation(env.repo, "r2", { start, total: 15000, totalPax: 3, paid: [15000] });
    const from = inDays(-30);
    const to = inDays(180);
    const p = await env.profitability.view(from, to);
    const planning = await env.planning.planning(from, to);
    const line = planning.departures.find((d) => d.packageId === "pkg1")!;
    const dep = p.departures.find((d) => d.packageId === "pkg1")!;
    expect([dep.revenue, dep.costs, dep.margin, dep.sold]).toEqual([line.revenue, line.costs, line.margin, line.pax]);
    // Coûts = dossier (6000) + départ (9000 fixes + 2000 × 5 voyageurs).
    expect(line).toMatchObject({ dossierCosts: 6000, departureCosts: 19000, supplierFixed: 9000, supplierPerPax: 2000 });
    expect(dep).toMatchObject({ revenue: 25000, costs: 25000, margin: 0, marginPct: 0, capacity: 20, daysLeft: 20, breakEvenSeats: 3 });
    expect(p.totals).toMatchObject({ revenue: 25000, costs: 25000, margin: 0, marginPct: 0 });
    expect(p.cashflow30d.toPay).toBe(9000 + 2000 * 5);
    expect(p.cashflow30d.toCollect).toBeGreaterThan(0);
  });
});

describe("équipe", () => {
  function seed() {
    const env = setup({ monthlyTargets: { agency: null, users: { agent1: 50000 } } });
    sejourPackage(env.repo, "pkg1");
    reservation(env.repo, "r1", { assignedTo: "agent1", total: 12000, created: new Date() });
    reservation(env.repo, "r2", { assignedTo: "agent2", total: 8000, paid: [8000], created: new Date() });
    reservation(env.repo, "r3", { source: "whatsapp", total: 5000, created: new Date() });
    const now = Date.now();
    env.ops.convs.push(
      { id: "c1", assigned_to: "agent1", created_at: new Date(now - 3_600_000), first_human_response_at: new Date(now - 3_000_000), first_agent_response_at: new Date(now - 3_590_000), human_messages: 2, reservation_id: "r1" },
      { id: "c2", assigned_to: null, created_at: new Date(now - 7_200_000), first_human_response_at: null, first_agent_response_at: new Date(now - 7_170_000), human_messages: 0, reservation_id: null },
    );
    env.ops.waitingRows.push({ id: "c2", client: "Leila", last_inbound_at: new Date(now - 25 * 60_000), assigned_to: null });
    return env;
  }

  it("vue du gérant : membres, assistant, en attente, actions récentes", async () => {
    const env = seed();
    const t = await env.team.view("month");
    const nadia = t.members.find((m) => m.userId === "agent1")!;
    expect(nadia).toMatchObject({ name: "Nadia", role: "agent", dossiers: 1, revenue: 12000, firstResponseMedianMin: 10, objective: 50000, achieved: 0 });
    expect(t.members.find((m) => m.userId === "agent2")).toMatchObject({ revenue: 8000, achieved: 8000 });
    expect(t.agent).toEqual({ conversations: 2, firstResponseMedianSec: 20, resolvedWithoutHumanPct: 50, revenueAttributed: 5000 });
    expect(t.waiting).toEqual([{ conversationId: "c2", client: "Leila", sinceMin: 25, assignedTo: null }]);
    expect(t.recentActions[0]).toMatchObject({ who: "Nadia" });
  });

  it("conseiller : ses propres chiffres seulement", async () => {
    const env = seed();
    const me = (await env.team.me(AGENT, "month")) as Record<string, any>;
    expect(me.scope).toBe("me");
    expect(me).not.toHaveProperty("team");
    expect(me).not.toHaveProperty("agency");
    expect(me.mine).toMatchObject({ reservations: 1, sales: 12000, objective: 50000 });
    // Même pour le gérant : « me/kpis » ne renvoie que ses propres chiffres.
    expect(((await env.team.me(ADMIN, "month")) as Record<string, any>).mine.reservations).toBe(0);
  });

  it("réaffectation : dossier et conversation, journal, push au nouveau responsable seulement", async () => {
    const env = seed();
    expect(await env.team.reassign(ADMIN, { kind: "dossier", id: "r1", toUserId: "agent2" })).toEqual({ kind: "dossier", id: "r1", from: "agent1", to: "agent2" });
    expect(env.repo.col("reservations").get("r1")!.data.assignedTo).toBe("agent2");
    expect(env.push.notifyStaff).toHaveBeenCalledWith("dossier_assigned", expect.objectContaining({ reservationId: "r1", assignKind: "dossier", recipients: ["agent2"], actorId: "admin1" }));
    expect(env.audit.record).toHaveBeenCalledWith(expect.objectContaining({ collection: "reservations", documentId: "r1", changes: { assignedTo: ["agent1", "agent2"] } }));
    await env.team.reassign(ADMIN, { kind: "conversation", id: "c2", toUserId: "agent1" });
    expect(env.ops.convs.find((c) => c.id === "c2")!.assigned_to).toBe("agent1");
    expect(auditText(env)).toContain("Conversation confiée à Nadia");
    expect((await errOf(env.team.reassign(ADMIN, { kind: "dossier", id: "r1", toUserId: "inconnu" }))).status).toBe(400);
    expect(ddmm("2026-12-05")).toBe("05/12");
  });
});

describe("utilisation d'un avoir", () => {
  function seed() {
    const env = setup();
    sejourPackage(env.repo, "pkg1", { start: inDays(60) });
    // Dossier annulé du client (source de l'avoir), puis ses nouveaux dossiers ; un dossier d'un autre client.
    reservation(env.repo, "src", { status: "cancelled", userId: "u-sara", userEmail: "sara@example.com" });
    reservation(env.repo, "small", { total: 3000, userId: "u-sara", userEmail: "sara@example.com" });
    reservation(env.repo, "big", { total: 20000, paid: [5000], userId: "u-sara", userEmail: "sara@example.com" });
    reservation(env.repo, "other", { total: 9000, userId: "u-omar", userEmail: "omar@example.com", participants: JSON.stringify([{ fullName: "Omar", phone: "0699999999" }]) });
    env.ops.creditRows.push({ id: "cr1", number: "AV-2026-0001", reservation_id: "src", client_name: "Sara", client_email: "sara@example.com", amount: 8000, used_amount: 0, expires_at: inDays(300), status: "open", used_at: null, used_reservation_id: null, created_by: "admin1", created_at: new Date() });
    return env;
  }
  const payments = (env: ReturnType<typeof seed>, id: string) => JSON.parse(String(env.repo.col("reservations").get(id)!.data.payments)) as Record<string, unknown>[];

  it("utilisation partielle : paiement « credit », reste de l'avoir ouvert ; puis totale : avoir « used »", async () => {
    const env = seed();
    const first = await env.accounting.applyCredit("cr1", COMPTA, KEY(1), { reservationId: "small" });
    expect(first.status).toBe(201);
    expect(first.body).toMatchObject({ payment: { amount: 3000, method: "credit" }, finance: { remaining: 0 }, credit: { number: "AV-2026-0001", used: 3000, remaining: 5000, status: "open" } });
    expect(payments(env, "small")[0]).toMatchObject({ amount: 3000, method: "credit", creditNumber: "AV-2026-0001" });
    expect(auditText(env)).toContain("Avoir AV-2026-0001 utilisé : 3000 DH sur le dossier FMT-SMALL (reste 5000 DH)");
    const second = await env.accounting.applyCredit("cr1", ADMIN, KEY(2), { reservationId: "big" });
    expect(second.body).toMatchObject({ payment: { amount: 5000, method: "credit" }, finance: { remaining: 10000 }, credit: { remaining: 0, status: "used" } });
    expect(await env.accounting.credits("used")).toEqual([expect.objectContaining({ number: "AV-2026-0001", used: 8000 })]);
    expect((await errOf(env.accounting.applyCredit("cr1", ADMIN, KEY(3), { reservationId: "big" }))).body.type).toBe("credit_used");
  });

  it("autre client refusé (409 credit_other_client) ; avoir expiré ; conseiller refusé ; rien à régler", async () => {
    const env = seed();
    expect(await errOf(env.accounting.applyCredit("cr1", ADMIN, KEY(1), { reservationId: "other" }))).toMatchObject({ status: 409, body: { type: "credit_other_client" } });
    expect((await errOf(env.accounting.applyCredit("cr1", AGENT, KEY(1), { reservationId: "small" }))).status).toBe(403);
    reservation(env.repo, "paid", { total: 1000, paid: [1000], userId: "u-sara" });
    expect((await errOf(env.accounting.applyCredit("cr1", ADMIN, KEY(4), { reservationId: "paid" }))).body.type).toBe("nothing_due");
    env.ops.creditRows[0].expires_at = inDays(-1);
    expect((await errOf(env.accounting.applyCredit("cr1", ADMIN, KEY(5), { reservationId: "small" }))).body.type).toBe("credit_expired");
    expect(env.ops.uses).toHaveLength(0);
  });

  it("idempotent : même clé rejouée, y compris en parallèle → un seul paiement, avoir débité une fois", async () => {
    const env = seed();
    env.repo.txDelay = 3;
    const results = await Promise.all([1, 2, 3].map(() => env.accounting.applyCredit("cr1", COMPTA, KEY(7), { reservationId: "big" })));
    expect(results.map((r) => r.status).sort()).toEqual([200, 200, 201]);
    expect(payments(env, "big").filter((p) => p.method === "credit")).toHaveLength(1);
    expect(env.ops.creditRows[0]).toMatchObject({ used_amount: 8000, status: "used" });
    expect(env.ops.uses).toHaveLength(1);
  });

  it("caisse : un règlement par avoir n'est ni des espèces ni un encaissement", async () => {
    const env = seed();
    await env.payments.record("big", COMPTA, KEY(8), { amount: 500, method: "cash" });
    await env.accounting.applyCredit("cr1", COMPTA, KEY(9), { reservationId: "small" });
    const day = await env.cash.view(ADMIN, { date: TODAY });
    // 5 000 DH en espèces déjà sur « big » aujourd'hui + 500 DH : l'avoir (3 000 DH) n'y figure pas.
    expect(day).toMatchObject({ byMethod: { cash: 5500, transfer: 0, card: 0, cheque: 0 }, collected: 5500, expectedCash: 5500, creditsApplied: 3000 });
    expect(cashTotals([{ amount: 100, method: "cash" }, { amount: 900, method: "credit" }], [])).toMatchObject({ collected: 100, expectedCash: 100, creditsApplied: 900 });
    env.today.invalidate();
    env.dossiers.invalidate();
    const today = (await env.today.today(ADMIN, "agency")) as { kpis: { collectedToday: number } };
    expect(today.kpis.collectedToday).toBe(5500);
    // Journée close : l'avoir reste utilisable (aucun mouvement de caisse).
    await env.cash.close(ADMIN, { date: TODAY, countedCash: 5500 });
    expect((await env.accounting.applyCredit("cr1", COMPTA, KEY(10), { reservationId: "big" })).status).toBe(201);
  });
});

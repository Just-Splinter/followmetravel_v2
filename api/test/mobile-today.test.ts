import { describe, expect, it } from "vitest";
import { buildToday, effectiveScope } from "../src/mobile/today";
import { addDays } from "../src/reservations/travel-dates";
import { ADMIN, AGENT, COMPTA, TODAY, inDays, reservation, sejourPackage, setup } from "./mobile.helpers";

function seed(targets = { agency: 600000, users: { agent1: 224000 } }) {
  const env = setup({ monthlyTargets: targets });
  const { repo } = env;
  sejourPackage(repo, "pkg1", { start: inDays(8), capacity: 45 });
  // Encaissements : aujourd'hui, ce mois, le mois dernier (même période).
  const prevMonthDay = `${addDays(`${TODAY.slice(0, 7)}-01`, -1).slice(0, 8)}01`;
  reservation(repo, "r1", { status: "confirmed", start: inDays(8), assignedTo: "agent1", payments: JSON.stringify([{ id: "a", amount: 4000, method: "cash", date: TODAY }, { id: "b", amount: 1000, method: "card", date: prevMonthDay }]) });
  reservation(repo, "r2", { status: "confirmed", start: inDays(8), payments: JSON.stringify([{ id: "c", amount: 6000, method: "transfer", date: TODAY }]) });
  reservation(repo, "r3", { status: "pending", start: inDays(90), openedAt: undefined });
  repo.put("clients", "c1", { name: "Leila", phone: "0655443322", source: "quote", notes: "[quote — 2026-11-16] Destination : Bali" }, new Date());
  repo.pending = { replies: 4, posts: 1, campaigns: 2, requests: 0 };
  return env;
}

describe("U-TODAY-02 · « Aujourd'hui » selon le rôle", () => {
  it("gérant : argent de l'agence, objectif, évolution ; portée agence par défaut", async () => {
    const env = seed();
    const t = (await env.today.today(ADMIN, undefined)) as ReturnType<typeof buildToday>;
    expect(t.scope).toBe("agency");
    expect(t.kpis).toMatchObject({ collectedToday: 10000, monthTarget: 600000, newReservations: 1, newProspects: 1 });
    expect(t.kpis.collectedMonth).toBeGreaterThanOrEqual(10000);
    expect(t.todo.map((x) => x.kind)).toEqual(["new_reservations", "agent_replies", "missing_passports", "posts_to_approve"]);
  });

  it("conseiller : jamais l'argent de l'agence, son objectif et ses encaissements ; portée « me » forcée", async () => {
    const env = seed();
    const t = (await env.today.today(AGENT, "agency")) as ReturnType<typeof buildToday>;
    expect(t.scope).toBe("me");
    expect(t.kpis).toMatchObject({ collectedMonth: null, collectedToday: null, monthTarget: null, deltaPrevMonthPct: null });
    expect(t.mine).toEqual({ objective: 224000, achieved: 4000 });
    expect(JSON.stringify(t.kpis)).not.toContain("10000");
    // Pas de posts à valider pour un conseiller.
    expect(t.todo.map((x) => x.kind)).not.toContain("posts_to_approve");
  });

  it("comptable : encaissements oui, objectif non ; pas de réponses de l'assistant", async () => {
    const env = seed();
    const t = (await env.today.today(COMPTA, "me")) as ReturnType<typeof buildToday>;
    expect(t.scope).toBe("agency");
    expect(t.kpis.collectedToday).toBe(10000);
    expect(t.kpis.monthTarget).toBeNull();
    expect(t.todo.map((x) => x.kind)).not.toContain("agent_replies");
  });

  it("portée : le gérant peut choisir « me »", () => {
    expect(effectiveScope(ADMIN, "me")).toBe("me");
    expect(effectiveScope(AGENT, "agency")).toBe("me");
    expect(effectiveScope(COMPTA, "me")).toBe("agency");
  });
});

describe("U-TODAY-01 · « À traiter » et départs", () => {
  it("libellés, cibles, regroupement réservations + prospects ; départ avec passeports manquants", async () => {
    const env = seed();
    const t = (await env.today.today(ADMIN, "agency")) as ReturnType<typeof buildToday>;
    expect(t.todo[0]).toMatchObject({ kind: "new_reservations", count: 2, label: "1 réservation et 1 prospect", target: { screen: "dossiers", params: { filter: "new" } } });
    expect(t.todo.find((x) => x.kind === "agent_replies")).toMatchObject({ count: 4, target: { screen: "approvals" } });
    expect(t.todo.find((x) => x.kind === "missing_passports")).toMatchObject({ count: 2, target: { screen: "departure", params: { packageId: "pkg1", from: inDays(8) } } });
    expect(t.departures).toEqual([{ packageId: "pkg1", title: "Istanbul 8J/7N", from: inDays(8), to: inDays(15), sold: 4, capacity: 45, missingPassports: 2, unpaidBalances: 2, daysLeft: 8, guaranteed: true }]);
  });

  it("une seule série de requêtes, puis cache 30 s par membre", async () => {
    const env = seed();
    let calls = 0;
    const original = env.repo.reservations.bind(env.repo);
    env.repo.reservations = async () => {
      calls++;
      return original();
    };
    await env.today.today(ADMIN, "agency");
    await env.today.today(ADMIN, "agency");
    expect(calls).toBe(1);
    env.today.invalidate();
    env.dossiers.invalidate();
    await env.today.today(ADMIN, "agency");
    expect(calls).toBe(2);
  });

  it("pas d'objectif saisi : null", async () => {
    const env = seed({ agency: null as never, users: {} as never });
    const t = (await env.today.today(ADMIN, "agency")) as ReturnType<typeof buildToday>;
    expect(t.kpis.monthTarget).toBeNull();
    expect(t.mine.objective).toBeNull();
  });
});

describe("pilotage (kpis) selon le rôle", () => {
  it("conseiller : « Mes chiffres » seulement, sans rentabilité ni équipe (E-17)", async () => {
    const env = seed();
    const k = (await env.kpis.kpis(AGENT, "month")) as Record<string, any>;
    expect(k.scope).toBe("me");
    expect(k).not.toHaveProperty("agency");
    expect(k).not.toHaveProperty("team");
    expect(k.mine.objective).toBe(224000);
  });
  it("gérant : agence, trésorerie par mode, équipe ; comptable : trésorerie", async () => {
    const env = seed();
    const k = (await env.kpis.kpis(ADMIN, "week")) as Record<string, any>;
    expect(k.treasury.byMethod).toMatchObject({ cash: 4000, transfer: 6000 });
    expect(k.team.map((m: { userId: string }) => m.userId)).toEqual(["agent1"]);
    const c = (await env.kpis.kpis(COMPTA, "year")) as Record<string, any>;
    expect(Object.keys(c).sort()).toEqual(["from", "period", "previous", "role", "scope", "series", "sources", "to", "treasury", "variation"]);
  });
});

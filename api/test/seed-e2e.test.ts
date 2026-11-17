import { describe, expect, it } from "vitest";
import { DEFAULT_AGENCY } from "../src/agency/agency";
import { assertSafeTarget, seedPlan } from "../src/cli/seed-e2e";
import { prospectItem, reservationItem } from "../src/mobile/dossiers.core";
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
      if (d.collection === "clients") return [prospectItem(row, TODAY, quoted.has(d.id)).summary];
      return [];
    });
    expect(stages).toHaveLength(11);
    expect(new Set(stages.map((s) => s.stage))).toEqual(new Set(STAGES));
    expect(stages.some((s) => s.overdue)).toBe(true);
    expect(stages.filter((s) => s.isNew).length).toBeGreaterThanOrEqual(2);
    expect(stages.every((s) => s.clientName.startsWith("[TEST]"))).toBe(true);
  });
});

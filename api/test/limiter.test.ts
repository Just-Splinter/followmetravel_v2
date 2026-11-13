import { describe, expect, it } from "vitest";
import { Limiter } from "../src/common/limiter";

describe("Limiter", () => {
  it("n'exécute jamais plus de `max` tâches à la fois, dans l'ordre d'arrivée", async () => {
    const limiter = new Limiter(2);
    let active = 0;
    let peak = 0;
    const order: number[] = [];
    const task = (i: number) => limiter.run(async () => {
      active += 1;
      peak = Math.max(peak, active);
      await new Promise((r) => setTimeout(r, 10));
      order.push(i);
      active -= 1;
      return i;
    });
    expect(await Promise.all([0, 1, 2, 3, 4].map(task))).toEqual([0, 1, 2, 3, 4]);
    expect(peak).toBe(2);
    expect(order.slice(0, 2).sort()).toEqual([0, 1]);
  });

  it("libère la place même si la tâche échoue", async () => {
    const limiter = new Limiter(1);
    await expect(limiter.run(async () => { throw new Error("x"); })).rejects.toThrow("x");
    expect(await limiter.run(async () => "ok")).toBe("ok");
  });
});

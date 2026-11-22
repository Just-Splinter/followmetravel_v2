// Acompte propre au voyage (éditeur de package › Réservation en ligne) : utilisé par le site, recopié
// sur le dossier, appliqué par l'échéancier ; vide ou invalide → acompte de l'agence.
import { describe, expect, it } from "vitest";
import { DEFAULT_AGENCY } from "../src/agency/agency";
import { defaultSchedule, depositPercentOf, scheduleOverrides } from "../src/finance/schedule";
import { TRIP, prebook, setup } from "./booking.helpers";

describe("acompte par voyage", () => {
  it("pourcentage entier de 1 à 100, sinon celui de l'agence", () => {
    expect(depositPercentOf({ depositPercent: 50 })).toBe(50);
    expect(depositPercentOf({ depositPercent: "40" })).toBe(40);
    for (const v of [undefined, "", 0, -5, 150, "abc"]) expect(depositPercentOf({ depositPercent: v })).toBeNull();
    expect(scheduleOverrides({ depositPercent: 50 }).depositPercent).toBe(50);
  });

  it("échéancier : acompte du voyage à la place de celui de l'agence", () => {
    const withTrip = defaultSchedule(10000, "2026-11-01", "2026-12-20", DEFAULT_AGENCY, { depositPercent: 50 });
    expect(withTrip[0]).toMatchObject({ id: "deposit", label: "Acompte 50 %", amount: 5000 });
    const agency = defaultSchedule(10000, "2026-11-01", "2026-12-20", DEFAULT_AGENCY);
    expect(agency[0]).toMatchObject({ label: `Acompte ${DEFAULT_AGENCY.depositPercent} %`, amount: (10000 * DEFAULT_AGENCY.depositPercent) / 100 });
  });

  it("réservation en ligne : le site affiche l'acompte du voyage, le dossier le garde", async () => {
    const env = setup();
    env.repo.put("products", "p1", { title: "Istanbul", status: "published", data: JSON.stringify({ ...TRIP, depositPercent: 50 }) });
    const stay = await env.svc.stayOptions("p1", { date: "2026-12-13", adults: "2" });
    expect(stay.deposit).toEqual({ percent: 50, full: false });
    const out = await env.svc.create(prebook({}), null);
    expect(env.repo.rows.get(`reservations|${out.id}`)!.data.depositPercent).toBe(50);
  });
  it("solde J-x déjà atteint : le site annonce le règlement en une fois, comme l'échéancier du dossier", async () => {
    const env = setup();
    // Solde 70 jours avant le départ (réglage du voyage) : pour le 13/12, il est déjà dû.
    env.repo.put("products", "p1", { title: "Istanbul", status: "published", data: JSON.stringify({ ...TRIP, balanceDaysBeforeDeparture: 70 }) });
    const stay = await env.svc.stayOptions("p1", { date: "2026-12-13", adults: "2" });
    expect(stay.deposit.full).toBe(true);
  });
});

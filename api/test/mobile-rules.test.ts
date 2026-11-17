import { describe, expect, it } from "vitest";
import { DEFAULT_CANCELLATION } from "../src/agency/agency";
import { cancellationFeePercent, cancellationQuote, discountDecision, maskPassport, passportStatus, phoneKey, toE164 } from "../src/mobile/rules";
import { STAGES, stageOf, timelineOf } from "../src/mobile/stage";

const TODAY = "2026-11-17";

describe("U-PIPE-01 · étape d'un dossier (stageOf)", () => {
  const res = (o: Record<string, unknown>) => stageOf({ kind: "reservation", today: TODAY, travelStart: "2026-12-05", travelEnd: "2026-12-12", total: 13980, paid: 0, ...o });
  it.each([
    ["pending", { status: "pending" }, "reserved"],
    ["pending déjà payé (reste pending)", { status: "pending", paid: 13980 }, "reserved"],
    ["confirmé avec reste à payer", { status: "confirmed", paid: 4000 }, "confirmed"],
    ["confirmé et soldé", { status: "confirmed", paid: 13980 }, "paid"],
    ["confirmé et trop payé", { status: "confirmed", paid: 14000 }, "paid"],
    ["statut paid", { status: "paid", paid: 0 }, "paid"],
    ["premier jour du voyage", { status: "paid", travelStart: TODAY, travelEnd: "2026-11-24" }, "travelling"],
    ["dernier jour du voyage", { status: "confirmed", travelStart: "2026-11-10", travelEnd: TODAY }, "travelling"],
    ["lendemain du retour", { status: "paid", travelStart: "2026-11-01", travelEnd: "2026-11-16" }, "completed"],
    ["statut completed", { status: "completed" }, "completed"],
    ["annulé (même en voyage)", { status: "cancelled", travelStart: TODAY }, "cancelled"],
    ["sans dates", { status: "confirmed", travelStart: null, travelEnd: null, paid: 1 }, "confirmed"],
    ["total nul, confirmé", { status: "confirmed", total: 0 }, "confirmed"],
  ])("%s", (_l, o, expected) => {
    expect(res(o)).toBe(expected);
  });

  it.each([
    [{}, "prospect"],
    [{ quoteSent: true }, "quote"],
    [{ lost: true, quoteSent: true }, "lost"],
  ])("prospect %j → %s", (o, expected) => {
    expect(stageOf({ kind: "prospect", today: TODAY, ...o })).toBe(expected);
  });

  it("toutes les étapes du contrat existent", () => {
    expect(STAGES).toEqual(["prospect", "quote", "reserved", "confirmed", "paid", "travelling", "completed", "cancelled", "lost"]);
  });

  it("frise : création, confirmation (journal), soldé au paiement qui atteint le total, départ", () => {
    const t = timelineOf({
      kind: "reservation", createdAt: "2026-10-01T09:00:00.000Z", status: "paid", total: 10000, travelStart: "2026-11-15", travelEnd: "2026-11-22", today: TODAY,
      statusChanges: [{ at: "2026-10-02T10:00:00.000Z", to: "confirmed" }],
      payments: [{ date: "2026-10-03", amount: 3000 }, { date: "2026-11-01", amount: 7000 }],
    });
    expect(t.map((x) => x.stage)).toEqual(["reserved", "confirmed", "paid", "travelling"]);
    expect(t.find((x) => x.stage === "paid")?.at).toBe("2026-11-01");
  });

  it("frise d'un dossier annulé, d'un prospect perdu", () => {
    expect(timelineOf({ kind: "reservation", createdAt: "2026-10-01", status: "cancelled", cancelledAt: "2026-10-05", today: TODAY }).map((x) => x.stage)).toEqual(["reserved", "cancelled"]);
    expect(timelineOf({ kind: "prospect", createdAt: "2026-10-01", quoteSentAt: "2026-10-02", lostAt: "2026-10-09", today: TODAY }).map((x) => x.stage)).toEqual(["prospect", "quote", "lost"]);
  });
});

describe("U-SEARCH-01 · numéros marocains en E.164", () => {
  it.each([
    ["0612345678", "+212612345678"],
    ["06 12 34 56 78", "+212612345678"],
    ["06-12-34-56-78", "+212612345678"],
    ["612345678", "+212612345678"],
    ["+212612345678", "+212612345678"],
    ["+212 612 345 678", "+212612345678"],
    ["00212612345678", "+212612345678"],
    ["+2120612345678", "+212612345678"],
    ["0712345678", "+212712345678"],
    ["0522123456", "+212522123456"],
    ["+33612345678", "+33612345678"],
  ])("%s → %s", (raw, e164) => {
    expect(toE164(raw)).toBe(e164);
  });

  it.each(["Sara", "FMT-20261117-K4PZ", "12", "", "06 12"])("« %s » n'est pas un numéro", (raw) => {
    expect(toE164(raw)).toBeNull();
  });

  it("« 0612345678 » et « +212 612 345 678 » ont la même clé de recherche", () => {
    expect(phoneKey("0612345678")).toBe(phoneKey("+212 612 345 678"));
    expect(phoneKey("0612345678")).toBe("612345678");
  });
});

describe("U-CXL-01 · palier du barème d'annulation selon la date", () => {
  it.each([
    [60, 10], [31, 10], [30, 10], [29, 30], [20, 30], [15, 30], [14, 50], [8, 50], [7, 50], [6, 100], [1, 100], [0, 100], [-1, 100], [-30, 100],
  ])("J-%i → %i %%", (days, fee) => {
    expect(cancellationFeePercent(DEFAULT_CANCELLATION, days)).toBe(fee);
  });

  it("barème du package (non trié) prioritaire, palier le plus proche appliqué", () => {
    const policy = [{ daysBefore: 0, feePercent: 80 }, { daysBefore: 45, feePercent: 0 }, { daysBefore: 20, feePercent: 25 }];
    expect(cancellationFeePercent(policy, 50)).toBe(0);
    expect(cancellationFeePercent(policy, 44)).toBe(25);
    expect(cancellationFeePercent(policy, 3)).toBe(80);
  });

  it("critère SPECS : à J-20, un dossier de 13 980 DH → frais de 30 % calculés serveur", () => {
    const q = cancellationQuote({ total: 13980, paid: 8000, travelStart: "2026-12-07", today: TODAY, policy: DEFAULT_CANCELLATION, settlement: "refund" });
    expect(q).toMatchObject({ daysBefore: 20, feePercent: 30, fee: 4194, paid: 8000, refundable: 3806, refundAmount: 3806, creditAmount: 0, creditExpiresAt: null });
  });

  it("avoir 12 mois ; partiel : remboursement plafonné, le reste en avoir ; frais > payé → rien à rendre", () => {
    const credit = cancellationQuote({ total: 10000, paid: 5000, travelStart: "2027-02-01", today: TODAY, policy: DEFAULT_CANCELLATION, settlement: "credit" });
    expect(credit).toMatchObject({ feePercent: 10, fee: 1000, refundable: 4000, refundAmount: 0, creditAmount: 4000, creditExpiresAt: "2027-11-17" });
    const partial = cancellationQuote({ total: 10000, paid: 5000, travelStart: "2027-02-01", today: TODAY, policy: DEFAULT_CANCELLATION, settlement: "partial", refundAmount: 9999 });
    expect(partial).toMatchObject({ refundAmount: 4000, creditAmount: 0 });
    const partial2 = cancellationQuote({ total: 10000, paid: 5000, travelStart: "2027-02-01", today: TODAY, policy: DEFAULT_CANCELLATION, settlement: "partial", refundAmount: 1500 });
    expect(partial2).toMatchObject({ refundAmount: 1500, creditAmount: 2500 });
    const late = cancellationQuote({ total: 10000, paid: 3000, travelStart: "2026-11-20", today: TODAY, policy: DEFAULT_CANCELLATION, settlement: "refund" });
    expect(late).toMatchObject({ feePercent: 100, fee: 10000, refundable: 0 });
  });
});

describe("U-DISC-01 · plafond de remise par rôle", () => {
  const ceilings = { agent: 5, accounting: 0 };
  it("gérant : sans plafond", () => {
    expect(discountDecision({ roles: ["admin"], ceilings, baseTotal: 10000, alreadyDiscounted: 0, amount: 3000 })).toMatchObject({ action: "apply", percent: 30, ceiling: null });
  });
  it("conseiller : 5 % appliqué, 8 % → demande au gérant (critère SPECS)", () => {
    expect(discountDecision({ roles: ["agent"], ceilings, baseTotal: 13980, alreadyDiscounted: 0, amount: 699 }).action).toBe("apply");
    expect(discountDecision({ roles: ["agent"], ceilings, baseTotal: 13980, alreadyDiscounted: 0, amount: 1118.4 })).toMatchObject({ action: "request", percent: 8, ceiling: 5 });
  });
  it("le plafond porte sur le cumul des remises du dossier", () => {
    expect(discountDecision({ roles: ["agent"], ceilings, baseTotal: 10000, alreadyDiscounted: 400, amount: 200 })).toMatchObject({ action: "request", cumulativePercent: 6 });
  });
  it("comptable sans plafond : refusé ; avec plafond : comme un conseiller ; conseiller à 0 % : toujours une demande", () => {
    expect(discountDecision({ roles: ["accounting"], ceilings, baseTotal: 10000, alreadyDiscounted: 0, amount: 1 }).action).toBe("forbidden");
    expect(discountDecision({ roles: ["accounting"], ceilings: { agent: 5, accounting: 2 }, baseTotal: 10000, alreadyDiscounted: 0, amount: 200 }).action).toBe("apply");
    expect(discountDecision({ roles: ["agent"], ceilings: { agent: 0, accounting: 0 }, baseTotal: 10000, alreadyDiscounted: 0, amount: 1 }).action).toBe("request");
  });
});

describe("U-PASS-01 / U-PASS-02 · passeports", () => {
  it("masquage : 2 premiers et 2 derniers caractères", () => {
    expect(maskPassport("VX1234542")).toBe("VX•••••42");
    expect(maskPassport("ab 12 34")).toBe("AB•••34");
    expect(maskPassport("")).toBeNull();
    expect(maskPassport("AB1")).toBe("•••");
  });
  it("validité : au moins 6 mois après le retour, motif sinon", () => {
    expect(passportStatus("VX1", "2031-03-01", "2026-12-12", 6)).toEqual({ valid: true, reason: null });
    expect(passportStatus("VX1", "2027-06-12", "2026-12-12", 6)).toEqual({ valid: true, reason: null });
    expect(passportStatus("VX1", "2027-06-11", "2026-12-12", 6).reason).toContain("moins de 6 mois");
    expect(passportStatus("VX1", "2026-12-01", "2026-12-12", 6).reason).toContain("expiré avant la date de retour");
    expect(passportStatus("", "2031-01-01", "2026-12-12", 6)).toEqual({ valid: false, reason: "passeport à compléter" });
  });
});

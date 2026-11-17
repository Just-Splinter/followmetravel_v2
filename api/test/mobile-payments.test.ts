import { describe, expect, it } from "vitest";
import { parsePaymentInput } from "../src/mobile/payments.service";
import { parseJSON } from "../src/reservations/pricing";
import { AGENT, COMPTA, TODAY, auditText, errOf, inDays, reservation, sejourPackage, setup } from "./mobile.helpers";

const KEY = "3f1c2a9e-8b7d-4c6e-9f0a-1b2c3d4e5f60";
const KEY2 = "7a6b5c4d-3e2f-4a1b-8c9d-0e1f2a3b4c5d";

function seed() {
  const env = setup();
  sejourPackage(env.repo, "pkg1", { start: inDays(40) });
  reservation(env.repo, "r1", { total: 13980, paid: [4000] });
  return env;
}
const paymentsOf = (env: ReturnType<typeof seed>) => parseJSON<Record<string, unknown>[]>(env.repo.col("reservations").get("r1")!.data.payments, []);

describe("encaissement idempotent (U-PAY-02, E-08)", () => {
  it("201 : paiement ajouté au dossier (format du dashboard), finance à jour, effets existants", async () => {
    const env = seed();
    const out = await env.payments.record("r1", AGENT, KEY, { amount: 2000, method: "cash", date: TODAY, note: "agence" });
    expect(out.status).toBe(201);
    expect(out.body.payment).toMatchObject({ amount: 2000, method: "cash", date: TODAY, by: "Nadia", clientRef: KEY });
    expect(out.body.finance).toMatchObject({ total: 13980, paid: 6000, remaining: 7980 });
    expect(out.body.finance).not.toHaveProperty("margin");
    const list = paymentsOf(env);
    expect(list).toHaveLength(2);
    expect(list[1]).toMatchObject({ id: out.body.payment.id, $id: out.body.payment.id, amount: 2000, method: "cash", clientRef: KEY });
    // Push « paiement enregistré » + WhatsApp selon l'accord : DocumentsService.afterUpdate (logique du dashboard).
    expect(env.docs.afterUpdate).toHaveBeenCalledWith("reservations", "r1", expect.any(Object), { payments: expect.any(String) }, AGENT);
    expect(env.emails.sendPaymentReceipt).toHaveBeenCalledWith("r1", out.body.payment.id, AGENT);
    expect(out.body.receipt).toBe("email");
    expect(auditText(env)).toContain("Encaissement de 2000 DH (cash)");
    expect(env.reservations.issueInvoice).not.toHaveBeenCalled();
  });

  it("même clé rejouée trois fois → un seul paiement, 200 avec le même paiement", async () => {
    const env = seed();
    const first = await env.payments.record("r1", AGENT, KEY, { amount: 2000, method: "cash" });
    const second = await env.payments.record("r1", AGENT, KEY, { amount: 2000, method: "cash" });
    const third = await env.payments.record("r1", AGENT, KEY, { amount: 9999, method: "card" });
    expect([first.status, second.status, third.status]).toEqual([201, 200, 200]);
    expect(second.body.payment).toEqual(first.body.payment);
    expect(third.body.payment.id).toBe(first.body.payment.id);
    expect(paymentsOf(env)).toHaveLength(2);
    expect(env.docs.afterUpdate).toHaveBeenCalledTimes(1);
  });

  it("concurrence : même clé envoyée 5 fois en parallèle (deux pods) → un seul paiement", async () => {
    const env = seed();
    env.repo.txDelay = 5;
    const results = await Promise.all(Array.from({ length: 5 }, () => env.payments.record("r1", AGENT, KEY, { amount: 1000, method: "cash" })));
    expect(results.filter((r) => r.status === 201)).toHaveLength(1);
    expect(new Set(results.map((r) => r.body.payment.id)).size).toBe(1);
    expect(paymentsOf(env)).toHaveLength(2);
  });

  it("concurrence : deux clés différentes → deux paiements, sans perte d'écriture ; le second contrôle le reste dû à jour", async () => {
    const env = seed();
    env.repo.txDelay = 5;
    const [a, b] = await Promise.all([
      env.payments.record("r1", AGENT, KEY, { amount: 5000, method: "cash" }),
      errOf(env.payments.record("r1", COMPTA, KEY2, { amount: 5000, method: "cash" })).catch(() => null),
    ]);
    expect(a.status).toBe(201);
    // 4000 + 5000 payés, reste 4980 : le second (5000) dépasse → 409 overpay.
    expect(b).toMatchObject({ status: 409, body: { type: "overpay", remaining: 4980 } });
    expect(paymentsOf(env)).toHaveLength(2);
  });

  it("clé obligatoire ; clé déjà utilisée pour un autre dossier → 409", async () => {
    const env = seed();
    reservation(env.repo, "r2", { total: 5000 });
    expect((await errOf(env.payments.record("r1", AGENT, undefined, { amount: 10, method: "cash" }))).body.type).toBe("idempotency_key_required");
    await env.payments.record("r1", AGENT, KEY, { amount: 10, method: "cash" });
    expect(await errOf(env.payments.record("r2", AGENT, KEY, { amount: 10, method: "cash" }))).toMatchObject({ status: 409, body: { type: "idempotency_conflict" } });
  });
});

describe("U-PAY-03 · contrôle du montant", () => {
  it("au-delà du reste dû sans confirmation → 409 overpay avec le reste ; confirmé → accepté", async () => {
    const env = seed();
    const err = await errOf(env.payments.record("r1", AGENT, KEY, { amount: 10000, method: "cash" }));
    expect(err).toMatchObject({ status: 409, body: { type: "overpay", remaining: 9980 } });
    expect(paymentsOf(env)).toHaveLength(1);
    const ok = await env.payments.record("r1", AGENT, KEY2, { amount: 10000, method: "cash", confirmOverpay: true });
    expect(ok.status).toBe(201);
    expect(ok.body.finance.remaining).toBe(0);
  });

  it("dossier soldé → facture émise (logique existante, numéro attribué par l'API)", async () => {
    const env = seed();
    await env.payments.record("r1", COMPTA, KEY, { amount: 9980, method: "card" });
    expect(env.reservations.issueInvoice).toHaveBeenCalledWith("r1");
    expect(auditText(env)).toContain("Facture F2026-0001 émise (dossier soldé)");
  });

  it("virement au-delà du seuil sans photo du reçu → 400 ; avec photo → accepté ; chèque stocké « check » comme le dashboard", async () => {
    const env = seed();
    expect(await errOf(env.payments.record("r1", AGENT, KEY, { amount: 6000, method: "transfer" }))).toMatchObject({ status: 400, body: { type: "receipt_required" } });
    expect((await env.payments.record("r1", AGENT, KEY, { amount: 5000, method: "transfer" })).status).toBe(201); // au seuil : pas obligatoire
    const withPhoto = await env.payments.record("r1", AGENT, KEY2, { amount: 4980, method: "cheque", receiptFileId: "f123abc" });
    expect(withPhoto.body.payment).toMatchObject({ method: "cheque", receiptFileId: "f123abc" });
    expect(paymentsOf(env).at(-1)).toMatchObject({ method: "check", receiptFileId: "f123abc" });
  });

  it("dossier annulé → 409 ; validations du corps", async () => {
    const env = seed();
    reservation(env.repo, "rx", { status: "cancelled" });
    expect((await errOf(env.payments.record("rx", AGENT, KEY, { amount: 10, method: "cash" }))).body.type).toBe("reservation_cancelled");
    expect(() => parsePaymentInput({ amount: -1, method: "cash" })).toThrow();
    expect(() => parsePaymentInput({ amount: 10.123, method: "cash" })).toThrow();
    expect(() => parsePaymentInput({ amount: 10, method: "bitcoin" })).toThrow();
    expect(() => parsePaymentInput({ amount: 10, method: "cash", date: "2099-01-01" })).toThrow();
    expect(parsePaymentInput({ amount: 10.5, method: "cheque" }, TODAY)).toMatchObject({ amount: 10.5, method: "check", date: TODAY, confirmOverpay: false });
  });

  it("reçu par WhatsApp (accord « suivi du dossier ») plutôt que par email", async () => {
    const env = seed();
    env.chat.settings.mockResolvedValue({ triggers: { payment_recorded: { enabled: true, template: "paiement_recu", language: "fr" } } });
    env.chat.contactByPhone.mockResolvedValue({ id: "k1", utility_opt_in_at: new Date(), utility_opt_out_at: null, blocked: false });
    const out = await env.payments.record("r1", AGENT, KEY, { amount: 100, method: "cash" });
    expect(out.body.receipt).toBe("whatsapp");
    expect(env.chat.contactByPhone).toHaveBeenCalledWith("+212612345678");
    expect(env.emails.sendPaymentReceipt).not.toHaveBeenCalled();
  });
});

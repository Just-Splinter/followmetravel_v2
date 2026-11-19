// Alignements demandés par l'équipe de l'app (contrat docs/mobile/API_CONTRACT.md).
import { describe, expect, it, vi } from "vitest";
import { conflict, mobileErrorBody } from "../src/common/mobile-errors";
import { deepLinkFor } from "../src/push/expo";
import { STAFF_EVENTS, buildStaffNotification } from "../src/push/push.core";
import { StorageController } from "../src/storage/storage.controller";
import type { buildToday } from "../src/mobile/today";
import { ADMIN, AGENT, COMPTA, TODAY, inDays, reservation, sejourPackage, setup } from "./mobile.helpers";

describe("fiche dossier : liste des paiements (onglet Paiements, E-08)", () => {
  it("finance.payments au format du contrat, encaissement de l'app compris", async () => {
    const env = setup();
    sejourPackage(env.repo, "pkg1", { start: inDays(40) });
    reservation(env.repo, "r1", { total: 10000, payments: JSON.stringify([{ id: "p1", $id: "p1", amount: 3000, method: "check", date: "2026-11-01", reference: "CHQ1" }]) });
    await env.payments.record("r1", AGENT, "11111111-2222-4333-8444-555555555555", { amount: 1000, method: "cash", date: TODAY });
    const d = await env.dossiers.detail("r1", AGENT);
    expect(d.finance.payments).toEqual([
      { id: "p1", amount: 3000, method: "cheque", date: "2026-11-01", by: null, clientRef: null, receiptFileId: null },
      { id: expect.any(String), amount: 1000, method: "cash", date: TODAY, by: "Nadia", clientRef: "11111111-2222-4333-8444-555555555555", receiptFileId: null },
    ]);
  });
});

describe("« Aujourd'hui » : réglages pour l'app", () => {
  it("seuil du reçu de virement, plafond de remise du rôle, objectif du membre", async () => {
    const env = setup({ monthlyTargets: { agency: 500000, users: { agent1: 150000 } }, transferReceiptRequiredAbove: 3000 });
    const t = async (c: typeof ADMIN) => ((await env.today.today(c, undefined)) as ReturnType<typeof buildToday>).settings;
    const delays = { offerAcceptHours: 2, paymentDelayHours: 28, reviewAlertHours: 2 };
    expect(await t(AGENT)).toEqual({ transferReceiptRequiredAbove: 3000, discountCeilingPercent: 5, monthlyTarget: 150000, ...delays });
    expect(await t(COMPTA)).toEqual({ transferReceiptRequiredAbove: 3000, discountCeilingPercent: 0, monthlyTarget: null, ...delays });
    expect((await t(ADMIN)).discountCeilingPercent).toBeNull();
  });

  it("cible des nouveaux : { screen: dossiers, params: { filter: new } } ; départ en AAAA-MM-JJ accepté par le détail", async () => {
    const env = setup();
    sejourPackage(env.repo, "pkg1", { start: inDays(10) });
    reservation(env.repo, "r1", { start: inDays(10), openedAt: undefined });
    const today = (await env.today.today(ADMIN, "agency")) as ReturnType<typeof buildToday>;
    expect(today.todo[0].target).toEqual({ screen: "dossiers", params: { filter: "new" } });
    const from = today.departures[0].from;
    expect(from).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect((await env.departures.detail("pkg1", from)).sold).toBe(2);
    // JJ/MM (ancien format) toléré.
    expect((await env.departures.detail("pkg1", `${from.slice(8, 10)}/${from.slice(5, 7)}`)).from).toBe(from);
  });
});

describe("dépassement du reste dû : 409 { type: overpay, remaining }", () => {
  it("format mobile", () => {
    expect(mobileErrorBody(409, conflict("overpay", "Trop", { remaining: 4980 }).getResponse())).toMatchObject({ statusCode: 409, type: "overpay", code: "overpay", remaining: 4980 });
  });
});

describe("notifications : data.url toujours présent", () => {
  it.each(STAFF_EVENTS.map((e) => e.key))("%s", (event) => {
    const n = buildStaffNotification(event, { reservationId: "r1", conversationId: "c1", postId: "p1", clientId: "k1" });
    expect(deepLinkFor(event, n.url)).toMatch(/^fmtagence:\/\/(dossier|prospect|messages|approvals|departures|today)(\/.+)?$/);
    expect(deepLinkFor(event, null)).toMatch(/^fmtagence:\/\//);
  });
});

describe("photo de reçu : POST /v1/storage/files", () => {
  it("toute l'équipe (comptable comprise), champ file, purpose/reservationId acceptés, réponse { id }, pas de copies pour le site", async () => {
    const storage = { put: vi.fn(async () => {}), putPrivate: vi.fn(async () => {}), putVariants: vi.fn(async () => [640]), publicUrl: (id: string) => `https://s3/${id}` };
    const ctrl = new StorageController(storage as never);
    const file = { buffer: Buffer.from("jpeg"), mimetype: "image/jpeg", originalname: "recu.jpg", size: 120_000 } as Express.Multer.File;
    const req = { user: { id: "compta1", labels: ["accounting"], name: "C", email: "c@x" } } as never;
    const out = await ctrl.upload(file, { purpose: "payment_receipt", reservationId: "r1" }, req);
    expect(out.id).toBe(out.$id);
    expect(out.id).toMatch(/^[a-f0-9]{20}$/);
    expect(storage.putVariants).not.toHaveBeenCalled();
    // Pièce sensible : bucket privé, aucune URL publique.
    expect(storage.putPrivate).toHaveBeenCalledTimes(1);
    expect(storage.put).not.toHaveBeenCalled();
    expect(out).toMatchObject({ url: null, private: true });
    await ctrl.upload(file, {}, req);
    expect(storage.putVariants).toHaveBeenCalledTimes(1);
    await expect(ctrl.upload(file, {}, { user: { id: "client", labels: [], name: "x", email: "x@x" } } as never)).rejects.toMatchObject({ status: 403 });
  });
});

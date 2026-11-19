// Pré-réservations dans l'app mobile (docs/parcours-reservation.md §9) : bloc `booking` des
// résumés et de la fiche, file « À étudier », ligne d'« Aujourd'hui », actions de l'équipe avec
// le jeton porteur de l'app. Les dossiers sont créés par le vrai BookingService (dépôt en
// mémoire) puis recopiés dans le dépôt de l'app : même forme que la base.
import { describe, expect, it, vi } from "vitest";
import { BookingController } from "../src/booking/booking.controller";
import { dossierToken } from "../src/booking/dossier-link";
import { mobileErrorBody } from "../src/common/mobile-errors";
import { bookingPageOf, type DossierSummary } from "../src/mobile/dossiers.core";
import type { buildToday } from "../src/mobile/today";
import { ALWAYS_OPEN, file, prebook, setup as bookingSetup } from "./booking.helpers";
import { ADMIN, AGENT, COMPTA, reservation, setup as mobileSetup } from "./mobile.helpers";

const T0 = Date.parse("2026-11-19T10:00:00Z");
const at = (h: number) => new Date(T0 + h * 3_600_000).toISOString();
const agent = { id: "agent1", name: "Nadia", roles: ["agent"], isAdmin: false, isStaff: true } as never;
const token = (id: string) => dossierToken(id, "secret-de-test");
/** Un voyageur en Single dans l'hôtel B (contingent non bloquant) : la capacité du départ suffit. */
const solo = (n: number) => ({ adults: 1, hotelId: "h2", optionKey: "Single:1", contact: { name: `Client ${n}`, phone: `+21266100000${n}`, email: `c${n}@ex.ma` } });

/** Le parcours (BookingService) et l'app (DossiersService…) sur les mêmes dossiers. */
function world() {
  const b = bookingSetup({ agency: { openingHours: ALWAYS_OPEN as never } });
  const m = mobileSetup({ openingHours: ALWAYS_OPEN as never });
  let now = T0;
  b.svc.now = () => new Date(now);
  m.dossiers.now = () => now;
  m.today.now = () => now;
  const sync = () => {
    for (const r of b.repo.rows.values()) if (r.collection === "reservations") m.repo.put("reservations", r.id, structuredClone(r.data), r.created_at, r.updated_at);
    m.dossiers.invalidate();
    m.today.invalidate();
  };
  const create = async (body: Record<string, unknown> = {}) => {
    const out = await b.svc.create(prebook(body), null);
    b.repo.rows.get(`reservations|${out.id}`)!.created_at = new Date(now);
    sync();
    return out.id;
  };
  const advance = (hours: number) => {
    now += hours * 3_600_000;
    m.dossiers.invalidate();
    m.today.invalidate();
  };
  return { b, m, sync, create, advance };
}

describe("projection des réservations de l'app (RES_COMPACT)", () => {
  it("garde tout ce que lisent le résumé, les finances et le parcours : même résumé que le dossier complet", async () => {
    const { compactReservation } = await import("../src/mobile/mobile.repo");
    const { reservationItem } = await import("../src/mobile/dossiers.core");
    const w = world();
    const id = await w.create();
    const row = w.m.repo.col("reservations").get(id)!;
    const agency = await (w.m.dossiers as unknown as { agencyService: { get(): Promise<never> } }).agencyService.get();
    const today = at(0).slice(0, 10);
    const full = reservationItem(row, agency, today, T0);
    const compact = reservationItem({ ...row, data: compactReservation(row.data) }, agency, today, T0);
    expect(compact).toEqual(full);
    expect(compact.summary.booking?.step).toBe("review");
  });
});

describe("résumé des dossiers : bloc booking", () => {
  it("pré-réservation : étape, réception, échéance d'étude, alerte ; ancien dossier sans bloc (contrat inchangé)", async () => {
    const w = world();
    const id = await w.create();
    reservation(w.m.repo, "legacy1", { status: "pending" });
    const list = await w.m.dossiers.list(ADMIN, {});
    const pre = list.items.find((d) => d.id === id)!;
    expect(pre).toMatchObject({ stage: "reserved", status: "pending", source: "site", overdue: false, booking: { step: "review", receivedAt: at(0), dueAt: at(2), reviewOverdue: false, proofsToCheck: 0, cancelReason: null } });
    expect("booking" in list.items.find((d) => d.id === "legacy1")!).toBe(false);
    w.advance(2.5);
    const late = (await w.m.dossiers.list(ADMIN, { filter: "prereservation" })).items[0];
    expect(late.booking).toMatchObject({ step: "review", reviewOverdue: true });
  });

  it("file filter=prereservation : en cours seulement ; à étudier (plus anciennes d'abord), reçus, puis offres par échéance", async () => {
    const w = world();
    const offered = await w.create();
    w.advance(1);
    const old = await w.create(solo(1));
    w.advance(1);
    const recent = await w.create(solo(2));
    const declined = await w.create(solo(3));
    await w.b.svc.offer(offered, agent, {});
    await w.b.svc.decline(declined, agent, { reason: "Hôtel complet" });
    w.sync();
    reservation(w.m.repo, "legacy1", { status: "pending" });
    const ids = (await w.m.dossiers.list(ADMIN, { filter: "prereservation" })).items.map((d) => d.id);
    expect(ids).toEqual([old, recent, offered]);
    // Pagination par curseur propre au tri.
    const p1 = await w.m.dossiers.list(ADMIN, { filter: "prereservation", limit: 2 });
    expect(p1.items.map((d) => d.id)).toEqual([old, recent]);
    const p2 = await w.m.dossiers.list(ADMIN, { filter: "prereservation", limit: 2, cursor: p1.nextCursor });
    expect(p2).toEqual({ items: [expect.objectContaining({ id: offered })], nextCursor: null });
    // Le refus garde son motif dans le résumé (liste générale).
    const all = await w.m.dossiers.list(ADMIN, {});
    expect(all.items.find((d) => d.id === declined)!.booking).toMatchObject({ step: null, cancelReason: "declined" });
  });

  it("curseur de la file : clé propre, curseur d'une autre liste ignoré", () => {
    const s = (id: string, step: "review" | "offer", receivedAt: string, dueAt: string | null) =>
      ({ id, booking: { step, receivedAt, dueAt, reviewOverdue: false, proofsToCheck: 0, cancelReason: null } }) as DossierSummary;
    const items = [s("c", "offer", at(0), at(5)), s("b", "offer", at(0), at(3)), s("a", "review", at(1), at(3))];
    expect(bookingPageOf(items, null, 10).items.map((i) => i.id)).toEqual(["a", "b", "c"]);
    expect(bookingPageOf(items, "pas-un-curseur", 10).items).toHaveLength(3);
  });
});

describe("fiche dossier : bloc booking selon l'étape", () => {
  it("à étudier : demande du client (chambres, hôtel, total, compléments, voyageurs, note), délais de l'agence, renvoi", async () => {
    const w = world();
    const id = await w.create();
    const d = await w.m.dossiers.detail(id, AGENT);
    expect(d.booking).toMatchObject({
      step: "review", status: "pending", kind: "trip", receivedAt: at(0), reviewDueAt: at(2), reviewOverdue: false,
      request: {
        hotelId: "h1", hotelName: "Hôtel A", formula: "Confort", rooms: [expect.objectContaining({ type: "Double", qty: 1 })], onRequest: false,
        party: expect.objectContaining({ adults: 2, total: 2 }), supplements: [{ label: "Croisière", persons: 1, pricePerPerson: 300, total: 300 }], notes: "Lit bébé si possible",
      },
      offer: null, paymentDueAt: null, paymentProofs: [], cancellation: null,
      resend: ["prereservation_received"], defaults: { acceptHours: 2, payHours: 28, reviewAlertHours: 2 },
    });
    expect(d.booking!.request.total).toBeGreaterThan(0);
    reservation(w.m.repo, "legacy1", { status: "pending" });
    expect((await w.m.dossiers.detail("legacy1", AGENT)).booking).toBeNull();
  });

  it("offre envoyée : version, échéance d'acceptation, délai de paiement, note ; alternative à prix fixé", async () => {
    const w = world();
    const id = await w.create();
    await w.b.svc.offer(id, agent, { total: 25000, note: "Vue mer", acceptHours: 4, payHours: 10 });
    w.sync();
    const d = await w.m.dossiers.detail(id, AGENT);
    expect(d.booking).toMatchObject({ step: "offer", dueAt: at(4), offer: { version: 2, alternative: true, acceptBy: at(4), payHours: 10, note: "Vue mer", total: 25000, acceptedAt: null }, resend: ["offer_sent"] });
    expect(d.booking!.offer!.changes.join(" ")).toMatch(/Prix total/);
    // Ce que le client avait demandé reste lisible.
    expect(d.booking!.request.total).not.toBe(25000);
  });

  it("reçu déposé : à vérifier, lien de lecture audité (lien signé), acompte ; refusé : motif et nouvelle échéance", async () => {
    const w = world();
    const id = await w.create();
    await w.b.svc.offer(id, agent, {});
    await w.b.svc.accept(id, token(id), null, { offerVersion: 1 });
    await w.b.svc.uploadProof(id, token(id), null, file(), { amount: "6390", method: "transfer" });
    w.sync();
    const d = await w.m.dossiers.detail(id, COMPTA);
    const proof = w.b.repo.get(id).paymentProofs as { id: string; fileId: string }[];
    expect(d.summary.booking).toMatchObject({ step: "payment_review", proofsToCheck: 1, dueAt: null });
    expect(d.booking).toMatchObject({
      step: "payment_review", paymentDueAt: null, resend: ["payment_proof_received"],
      paymentProofs: [{ id: proof[0].id, amount: 6390, method: "transfer", status: "pending", reason: null, fileId: proof[0].fileId, fileUrl: `/v1/files/${proof[0].fileId}/url?dossierId=${id}` }],
    });
    expect(d.booking!.deposit).toBeGreaterThan(0);
    await w.b.svc.rejectProof(id, proof[0].id, agent, { reason: "Illisible", payHours: 5 });
    w.sync();
    const after = await w.m.dossiers.detail(id, COMPTA);
    expect(after.booking).toMatchObject({ step: "payment", paymentDueAt: at(5), dueAt: at(5), paymentProofs: [{ status: "rejected", reason: "Illisible" }], resend: ["payment_proof_rejected", "offer_accepted"] });
  });

  it("annulé : motif lisible (refus de l'agence, délai dépassé, annulation du client)", async () => {
    const w = world();
    const declined = await w.create();
    await w.b.svc.decline(declined, agent, { reason: "Hôtel complet" });
    const expired = await w.create(solo(4));
    await w.b.svc.offer(expired, agent, {});
    const byClient = await w.create(solo(5));
    await w.b.svc.cancelByClient(byClient, token(byClient), null, { reason: "Changement de dates" });
    w.advance(3);
    await w.b.svc.runLifecycle();
    w.sync();
    const view = async (id: string) => (await w.m.dossiers.detail(id, ADMIN)).booking!;
    expect(await view(declined)).toMatchObject({ step: null, status: "cancelled", cancelReason: "declined", cancellation: { reason: "declined", note: "Hôtel complet" }, resend: ["prereservation_declined"] });
    expect(await view(expired)).toMatchObject({ cancelReason: "offer_expired", cancellation: { reason: "offer_expired" }, resend: ["prereservation_expired"] });
    expect(await view(byClient)).toMatchObject({ cancelReason: "client_cancelled", cancellation: { reason: "client_cancelled", note: "Changement de dates" }, resend: [] });
  });

  it("Omra : places demandées par sexe, pèlerins hommes / femmes", async () => {
    const w = world();
    const id = await w.create({ packageId: "om1", date: "2026-12-20", adults: undefined, men: 1, women: 2, hotelId: undefined, optionKey: undefined, formulaId: "f1", places: [{ type: "triple", gender: "f", count: 2 }, { type: "triple", gender: "m", count: 1 }], supplements: [] });
    const d = await w.m.dossiers.detail(id, AGENT);
    expect(d.booking).toMatchObject({ kind: "omra", request: { party: expect.objectContaining({ men: 1, women: 2 }), places: expect.arrayContaining([expect.objectContaining({ type: "triple", gender: "f", count: 2 })]) } });
  });
});

describe("« Aujourd'hui » : pré-réservations à étudier", () => {
  it("compte, en retard, reçus à vérifier, cible de la file ; délais de l'agence dans les réglages", async () => {
    const w = world();
    const first = await w.create();
    w.advance(3);
    await w.create(solo(6));
    const paying = await w.create(solo(7));
    await w.b.svc.offer(paying, agent, {});
    await w.b.svc.accept(paying, token(paying), null, { offerVersion: 1 });
    await w.b.svc.uploadProof(paying, token(paying), null, file(), {});
    w.sync();
    const today = (await w.m.today.today(ADMIN, "agency")) as ReturnType<typeof buildToday>;
    expect(today.todo.find((t) => t.kind === "prereservations")).toEqual({
      kind: "prereservations", count: 3, review: 2, overdue: 1, proofs: 1, oldestAt: at(0),
      label: "2 pré-réservations à étudier et 1 reçu à vérifier", target: { screen: "dossiers", params: { filter: "prereservation" } },
    });
    expect(today.settings).toMatchObject({ offerAcceptHours: 2, paymentDelayHours: 28, reviewAlertHours: 2 });
    // Comptable : les reçus seulement.
    w.m.today.invalidate();
    const compta = (await w.m.today.today(COMPTA, "agency")) as ReturnType<typeof buildToday>;
    expect(compta.todo.find((t) => t.kind === "prereservations")).toMatchObject({ count: 1, review: 0, overdue: 0, proofs: 1 });
    // Conseiller : les siennes et celles que personne n'a prises (pas celles d'un collègue).
    w.m.repo.col("reservations").get(first)!.data.assignedTo = "agent2";
    w.m.dossiers.invalidate();
    w.m.today.invalidate();
    const mine = (await w.m.today.today(AGENT, "me")) as ReturnType<typeof buildToday>;
    expect(mine.todo.find((t) => t.kind === "prereservations")).toMatchObject({ review: 1, overdue: 0, proofs: 1 });
  });

  it("rien à étudier : pas de ligne", async () => {
    const w = world();
    reservation(w.m.repo, "legacy1", { status: "pending" });
    const today = (await w.m.today.today(ADMIN, "agency")) as ReturnType<typeof buildToday>;
    expect(today.todo.some((t) => t.kind === "prereservations")).toBe(false);
  });
});

describe("actions de l'équipe depuis l'app (jeton porteur)", () => {
  const bearerUser = (labels: string[]) => ({ user: { id: "agent1", name: "Nadia", email: "n@fmt.ma", labels }, headers: { authorization: "Bearer tok", "x-fmt-client": "mobile" } }) as never;

  it("offre, refus, reçu refusé, renvoi : acceptés avec req.user du jeton ; listes de l'app rafraîchies", async () => {
    const w = world();
    const id = await w.create();
    const dossiers = { invalidate: vi.fn() };
    const today = { invalidate: vi.fn() };
    const ctrl = new BookingController(w.b.svc, dossiers as never, today as never);
    const out = await ctrl.offer(id, { note: "OK" }, bearerUser(["agent"]));
    expect(out).toMatchObject({ step: "offer", offer: { version: 1, note: "OK" } });
    expect(dossiers.invalidate).toHaveBeenCalled();
    expect(today.invalidate).toHaveBeenCalled();
    expect(await ctrl.resend(id, { trigger: "offer_sent" }, bearerUser(["agent"]))).toMatchObject({ sent: true });
    const other = await w.create(solo(8));
    expect(await ctrl.decline(other, { reason: "Complet" }, bearerUser(["admin"]))).toMatchObject({ status: "cancelled" });
  });

  it("droits : comptable refusée pour l'offre (403), client sans rôle 403, sans session 401 ; erreurs au format de l'app", async () => {
    const w = world();
    const id = await w.create();
    const ctrl = new BookingController(w.b.svc);
    expect(() => ctrl.offer(id, {}, bearerUser(["accounting"]))).toThrow(expect.objectContaining({ status: 403 }));
    expect(() => ctrl.offer(id, {}, bearerUser([]))).toThrow(expect.objectContaining({ status: 403 }));
    expect(() => ctrl.offer(id, {}, { user: null } as never)).toThrow(expect.objectContaining({ status: 401 }));
    // Étape déjà passée : 409 invalid_step, lu par l'app comme { type, code }.
    await ctrl.offer(id, {}, bearerUser(["agent"]));
    const err = (await ctrl.offer(id, {}, bearerUser(["agent"])).then(() => null, (e: unknown) => e)) as { getStatus(): number; getResponse(): unknown };
    expect(err.getStatus()).toBe(409);
    expect(mobileErrorBody(409, err.getResponse())).toMatchObject({ statusCode: 409, type: "invalid_step", code: "invalid_step" });
  });
});

import { describe, expect, it } from "vitest";
import { lineItems, parseJSON } from "../src/reservations/pricing";
import { priceQuote, quoteBookingUrl } from "../src/mobile/quote.core";
import { ADMIN, AGENT, COMPTA, TODAY, auditText, ddmm, errOf, inDays, reservation, sejourPackage, setup } from "./mobile.helpers";

function seed(agency = {}) {
  const env = setup(agency);
  sejourPackage(env.repo, "pkg1", { start: inDays(20) });
  reservation(env.repo, "r1", { total: 13980, paid: [8000], start: inDays(20) });
  return env;
}
const row = (env: ReturnType<typeof seed>, id = "r1") => env.repo.col("reservations").get(id)!.data;

describe("annulation (M7, E-11)", () => {
  it("aperçu à J-20 : 30 % de 13 980 DH, identique à l'application et au document", async () => {
    const env = seed();
    const preview = await env.changes.cancel("r1", AGENT, { dryRun: true, settlement: "credit" });
    expect(preview).toMatchObject({ dryRun: true, daysBefore: 20, feePercent: 30, fee: 4194, paid: 8000, refundable: 3806, settlement: "credit", creditAmount: 3806 });
    expect(row(env).status).toBe("confirmed");
  });

  it("gérant : annulation avec avoir, raison obligatoire, places rendues, email d'annulation existant", async () => {
    const env = seed();
    expect((await errOf(env.changes.cancel("r1", ADMIN, { dryRun: false, settlement: "credit" }))).body.type).toBe("reason_required");
    const out = await env.changes.cancel("r1", ADMIN, { dryRun: false, reason: "Raison de santé", settlement: "credit" });
    expect(out).toMatchObject({ applied: true, creditAmount: 3806, creditExpiresAt: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/) });
    expect(row(env)).toMatchObject({ status: "cancelled", cancellation: { reason: "Raison de santé", feePercent: 30, creditAmount: 3806, refundStatus: "none" } });
    expect(env.emails.sendForReservation).toHaveBeenCalledWith("reservation_cancelled", expect.objectContaining({ $id: "r1" }), {}, ADMIN);
    expect(auditText(env)).toContain("places rendues au départ");
    // Le dossier annulé ne compte plus dans les places vendues du départ.
    expect((await env.departures.detail("pkg1", inDays(20))).sold).toBe(0);
  });

  it("conseiller (annulation soumise au gérant) : demande créée, push au gérant ; validée → annulée", async () => {
    const env = seed();
    const out = await env.changes.cancel("r1", AGENT, { dryRun: false, reason: "Visa refusé", settlement: "refund" });
    expect(out).toMatchObject({ applied: false, request: { status: "pending" } });
    expect(row(env).status).toBe("confirmed");
    expect(env.push.notifyStaff).toHaveBeenCalledWith("approval_requested", expect.objectContaining({ reservationId: "r1", requestKind: "cancel", actorId: "agent1" }));
    expect((await errOf(env.changes.cancel("r1", AGENT, { dryRun: false, reason: "bis" }))).status).toBe(409);
    const list = await env.approvals.list(ADMIN, "requests");
    expect(list.items).toHaveLength(1);
    expect((await errOf(env.approvals.decide("request", out.request!.id, AGENT, { decision: "approve" }))).status).toBe(403);
    await env.approvals.decide("request", out.request!.id, ADMIN, { decision: "approve" });
    expect(row(env)).toMatchObject({ status: "cancelled", cancellation: { requestedBy: "agent1", refundAmount: 3806, refundStatus: "to_pay" } });
    expect((await errOf(env.approvals.decide("request", out.request!.id, ADMIN, { decision: "approve" }))).body.type).toBe("stale");
  });

  it("conseiller sans validation requise : annulation directe ; comptable : refusé", async () => {
    const env = seed({ cancellationRequiresAdmin: false });
    expect((await errOf(env.changes.cancel("r1", COMPTA, { dryRun: false, reason: "x" }))).status).toBe(403);
    expect((await env.changes.cancel("r1", AGENT, { dryRun: false, reason: "Client", settlement: "refund" })).applied).toBe(true);
  });
});

describe("remise (M7, E-12)", () => {
  it("conseiller dans son plafond : appliquée, ligne « Remise » sur la facture, total diminué", async () => {
    const env = seed();
    const out = await env.changes.discount("r1", AGENT, { percent: 4, reason: "Fidélité" });
    expect(out).toMatchObject({ applied: true, total: 13420.8, discount: { amount: 559.2, percent: 4, reason: "Fidélité", by: "agent1" } });
    const lines = lineItems(row(env), {});
    expect(lines.find((l) => l.label === "Remise — Fidélité")).toMatchObject({ amount: -559.2 });
    expect(lines.reduce((s, l) => s + l.amount, 0)).toBeCloseTo(13420.8, 2);
  });

  it("8 % par un conseiller plafonné à 5 % : pas appliquée tant que le gérant n'a pas validé (critère SPECS)", async () => {
    const env = seed();
    const out = await env.changes.discount("r1", AGENT, { percent: 8, reason: "Concurrence" });
    expect(out).toMatchObject({ applied: false, percent: 8, ceiling: 5, request: { status: "pending" } });
    expect(row(env).totalEstimate).toBe(13980);
    const id = out.request!.id;
    await env.approvals.decide("request", id, ADMIN, { decision: "approve" });
    expect(row(env).totalEstimate).toBe(12861.6);
    expect(parseJSON<{ by: string; approvedBy: string }[]>(row(env).discounts, [])[0]).toMatchObject({ by: "agent1", approvedBy: "admin1" });
    expect(auditText(env)).toContain("demande de Nadia validée");
  });

  it("refus du gérant : rien d'appliqué ; comptable sans plafond : 403 ; motif obligatoire", async () => {
    const env = seed();
    const out = await env.changes.discount("r1", AGENT, { amount: 2000, reason: "Geste" });
    await env.approvals.decide("request", out.request!.id, ADMIN, { decision: "reject", text: "Trop élevé" });
    expect(row(env).totalEstimate).toBe(13980);
    expect(env.repo.approvalRows[0]).toMatchObject({ status: "rejected", decision_note: "Trop élevé" });
    expect((await errOf(env.changes.discount("r1", COMPTA, { amount: 10, reason: "x" }))).status).toBe(403);
    expect((await errOf(env.changes.discount("r1", ADMIN, { amount: 10 }))).body.type).toBe("reason_required");
    expect((await env.changes.discount("r1", ADMIN, { percent: 20, reason: "Gérant" })).applied).toBe(true);
  });
});

describe("modification (U-CHG-01, E-10)", () => {
  it("aperçu : ancien prix, nouveau prix, écart ; application → fiche à revalider", async () => {
    const env = seed();
    reservation(env.repo, "r2", { total: 10000, start: inDays(20), clientValidatedAt: "2026-11-01T00:00:00Z" });
    const preview = await env.changes.change("r2", AGENT, { dryRun: true, hotels: [{ hotelId: "h1", rooms: [{ type: "Triple", qty: 1 }] }] });
    // Triple : 4 500 DH × 3 voyageurs.
    expect(preview).toMatchObject({ dryRun: true, before: { total: 10000 }, after: { total: 13500 }, delta: 3500, requiresClientValidation: true });
    expect(row(env, "r2").totalEstimate).toBe(10000);
    const applied = await env.changes.change("r2", AGENT, { dryRun: false, hotels: [{ hotelId: "h1", rooms: [{ type: "Triple", qty: 1 }] }] });
    expect(applied.finance).toMatchObject({ total: 13500 });
    expect(row(env, "r2")).toMatchObject({ totalEstimate: 13500, totalPax: 3, clientValidatedAt: null });
    expect((await errOf(env.changes.change("r2", COMPTA, { dryRun: false }))).status).toBe(403);
  });

  it("changement de date vers un départ complet → 409", async () => {
    const env = seed();
    const full = inDays(60);
    const pkg = env.repo.col("products").get("pkg1")!;
    const blob = JSON.parse(String(pkg.data.data));
    blob.departureDates.push({ from: ddmm(full), to: ddmm(inDays(67)), capacity: 2 });
    pkg.data.data = JSON.stringify(blob);
    reservation(env.repo, "other", { start: full, totalPax: 2 });
    expect((await errOf(env.changes.change("r1", ADMIN, { dryRun: false, dateFrom: full }))).body.type).toBe("departure_full");
  });
});

describe("devis (U-QUOTE-01, U-QUOTE-02)", () => {
  it("prix serveur identique à celui de la réservation, lignes, lien pré-rempli (départ, formule, hôtel, voyageurs)", async () => {
    const env = seed();
    const q = await env.quotes.create(AGENT, { packageId: "pkg1", departureFrom: inDays(20), category: "Confort", hotels: ["h1"], rooms: [{ type: "double", qty: 1 }], children: 1 });
    // 2 adultes en double (5 000) + 1 enfant 2–5 ans (2 000).
    expect(q.total).toBe(12000);
    expect(q.lines.reduce((s: number, l: any) => s + l.amount, 0)).toBe(12000);
    const url = new URL(q.bookingUrl!);
    expect(url.pathname).toBe("/reserver/pkg1");
    expect(Object.fromEntries(url.searchParams)).toMatchObject({ depart: "0", formule: "0", hotel: "0", adults: "2", quote: q.id });
    expect(q.pdfUrl).toMatch(/^https:\/\/api\.test\/v1\/quotes\/.+\/pdf\?exp=\d+&t=/);
    const link = new URL(q.pdfUrl);
    expect(env.quotes.validLink(q.id, link.searchParams.get("exp"), link.searchParams.get("t"))).toBe(true);
    expect(env.quotes.validLink(q.id, link.searchParams.get("exp"), "faux")).toBe(false);
  });

  it("construction de la demande : départ JJ/MM ou ISO, formule par index, prix par personne, erreurs claires", () => {
    const pkg = { id: "p", data: { title: "Bali", data: JSON.stringify({ basePrice: 9000, departureDates: [{ from: "10/08", to: "20/08" }, { from: "01/09", to: "10/09" }] }) } };
    const a = priceQuote(pkg, { packageId: "p", departureFrom: "01/09", pax: 3 });
    expect(a).toMatchObject({ verified: true, total: 27000, departureIndex: 1, adults: 3 });
    expect(quoteBookingUrl("https://site.ma/", "p", a, "q1")).toBe("https://site.ma/reserver/p?depart=1&adults=3&quote=q1&utm_source=devis&utm_medium=app&utm_campaign=devis");
    expect(priceQuote(pkg, { packageId: "p", departureFrom: "02/02", pax: 1 })).toMatchObject({ verified: false, reason: expect.stringContaining("absent du catalogue") });
    expect(priceQuote(pkg, { packageId: "p", departureFrom: "10/08" })).toMatchObject({ verified: false, reason: "nombre de voyageurs manquant" });
  });

  it("Omra : prix par formule et occupation, lien de la page Omra", () => {
    const pkg = { id: "om", data: { title: "Omra Ramadan", data: JSON.stringify({ kind: "omra", v: 2, year: 2027, departures: [{ from: "2027-03-01", to: "2027-03-15" }], formulas: [{ id: "f1", makkah: { name: "Hilton" }, prices: { quad: 15000, double: 19000 } }], childPrice: 9000 }) } };
    const q = priceQuote(pkg, { packageId: "om", departureFrom: "2027-03-01", hotels: "f1", rooms: [{ type: "double", qty: 2 }], children: 1 });
    expect(q).toMatchObject({ verified: true, omra: true, total: 47000, pax: 3, adults: 2 });
    expect(quoteBookingUrl("https://site.ma", "om", q, "q2")).toMatch(/^https:\/\/site\.ma\/omra\/reserver\/om\?quote=q2/);
  });

  it("envoi par email (PDF + lien) ; le prospect passe à l'étape « devis »", async () => {
    const env = seed();
    env.repo.put("clients", "c1", { name: "Leila", email: "leila@example.com", phone: "0655443322", source: "quote" });
    const pdf = { renderQuote: async () => ({ buffer: Buffer.from("%PDF"), filename: "Devis.pdf" }) };
    (env.quotes as any).pdf = pdf;
    const q = await env.quotes.create(AGENT, { prospectId: "c1", packageId: "pkg1", departureFrom: inDays(20), rooms: [{ type: "Double", qty: 1 }] });
    expect((await env.dossiers.counts(ADMIN, false)).prospect).toBe(1);
    const sent = await env.quotes.send(q.id, AGENT, { channel: "email" });
    expect(sent).toMatchObject({ sent: true, channel: "email", to: "leila@example.com" });
    expect(env.emails.sendToClient).toHaveBeenCalledWith(expect.objectContaining({ to: "leila@example.com", attachments: [{ filename: "Devis.pdf", content: expect.any(Buffer) }] }));
    expect(await env.dossiers.counts(ADMIN, false)).toMatchObject({ prospect: 0, quote: 1 });
    expect((await errOf(env.quotes.send(q.id, AGENT, { channel: "whatsapp" }))).status).toBe(400); // WhatsApp indisponible dans ce montage
    expect(TODAY).toBeTruthy();
  });
});

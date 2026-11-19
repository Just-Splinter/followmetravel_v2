// Lot 3 : Omra (formules, prix, étapes), voyage (actifs, incidents, message
// groupé), retour, catalogue et partage, liste des chambres.
import ExcelJS from "exceljs";
import { describe, expect, it, vi } from "vitest";
import { applyStep, currentStay, parseRooming, pilgrimSummary, stepsOf, tripDay, unassigned } from "../src/mobile/ops.core";
import { priceQuote } from "../src/mobile/quote.core";
import { ReservationsService } from "../src/reservations/reservations.service";
import { addDays } from "../src/reservations/travel-dates";
import { ADMIN, AGENT, COMPTA, TODAY, auditText, errOf, inDays, reservation, sejourPackage } from "./mobile.helpers";
import { setupOps, waContact } from "./mobile-ops.helpers";

const OMRA_START = inDays(30);

function omraProgram(env: ReturnType<typeof setupOps>, closed = false) {
  env.repo.put("products", "om1", {
    title: "Omra Ramadan", status: "published",
    data: JSON.stringify({ kind: "omra", v: 2, year: Number(OMRA_START.slice(0, 4)), hijriYear: "1448", tiers: [{ id: "t1", fr: "Confort" }],
      departures: [{ id: "d1", from: OMRA_START, to: addDays(OMRA_START, 14), capacity: 45, stays: [{ city: "makkah", from: OMRA_START, to: addDays(OMRA_START, 7) }] }],
      formulas: [{ id: "f1", tierId: "t1", makkah: { name: "Hilton Makkah" }, madinah: { name: "Pullman" }, prices: { quad: 15000, triple: 16500, double: 18900, single: 0 }, ...(closed ? { closed: true } : {}) }],
      childPrice: 9000 }),
  });
  reservation(env.repo, "o1", { packageId: "om1", packageTitle: "Omra Ramadan", start: OMRA_START, totalEstimate: 37800, totalPax: 2, hotels: JSON.stringify([{ hotelId: "f1", name: "Makkah", rooms: [{ type: "Chambre double", qty: 2 }], subtotal: 37800 }]),
    participants: JSON.stringify([{ fullName: "Ahmed", phone: "0611000001", passportNumber: "AA1", passportExpiry: "2031-01-01" }, { fullName: "Fatima" }]) });
}

describe("Omra : formules et prix", () => {
  it("vue du programme : vendus par départ et par formule", async () => {
    const env = setupOps();
    omraProgram(env);
    const v = await env.omra.view("om1");
    expect(v).toMatchObject({ id: "om1", hijriYear: "1448", status: "published", lastSeats: false, departures: [{ from: OMRA_START, sold: 2, capacity: 45 }], formulas: [{ id: "f1", tierLabel: "Confort", makkah: "Hilton Makkah", sold: 2, closed: false }] });
  });

  it("formule fermée : refusée à la réservation publique (409) et au devis", async () => {
    const env = setupOps();
    omraProgram(env, true);
    const docs = { findRow: vi.fn(async () => env.repo.col("products").get("om1")) };
    const svc = new ReservationsService({} as never, docs as never, {} as never, {} as never, { get: async () => env.agency } as never, { recaptcha: { disabled: true } } as never);
    const err = await errOf(svc.create({ packageId: "om1", dateFrom: OMRA_START, dateTo: addDays(OMRA_START, 14), totalPax: 2, hotels: [{ hotelId: "f1", rooms: [{ type: "double", qty: 2 }] }] }, { id: "u1", email: "c@x", name: "C" } as never));
    expect(err).toMatchObject({ status: 409, body: { type: "formula_closed" } });
    expect(priceQuote(env.repo.col("products").get("om1")!, { packageId: "om1", departureFrom: OMRA_START, hotels: "f1", rooms: [{ type: "double", qty: 2 }] })).toMatchObject({ verified: false, closed: true });
    expect(await errOf(env.quotes.create(AGENT, { packageId: "om1", departureFrom: OMRA_START, hotels: "f1", rooms: [{ type: "double", qty: 2 }] }))).toMatchObject({ status: 409, body: { type: "formula_closed" } });
    // Rouverte : de nouveau proposée.
    await env.omra.patchFormula("om1", "f1", ADMIN, { closed: false });
    expect((await env.quotes.create(AGENT, { packageId: "om1", departureFrom: OMRA_START, hotels: "f1", rooms: [{ type: "double", qty: 2 }] })).total).toBe(37800);
  });

  it("prix de dernière minute : confirmation exigée, journal ancien → nouveau, dossiers existants inchangés", async () => {
    const env = setupOps();
    omraProgram(env);
    expect((await errOf(env.omra.patchFormula("om1", "f1", ADMIN, { prices: { double: 17900 } }))).body.type).toBe("confirm_required");
    const v = await env.omra.patchFormula("om1", "f1", ADMIN, { prices: { double: 17900 }, confirm: true });
    expect(v.formulas[0].prices.double).toBe(17900);
    expect(env.audit.record).toHaveBeenCalledWith(expect.objectContaining({ collection: "products", documentId: "om1", changes: { "prix double": [18900, 17900] } }));
    expect(auditText(env)).toContain("prix double 18900 → 17900");
    expect(env.repo.col("reservations").get("o1")!.data.totalEstimate).toBe(37800);
    expect((await env.quotes.create(AGENT, { packageId: "om1", departureFrom: OMRA_START, hotels: "f1", rooms: [{ type: "double", qty: 2 }] })).total).toBe(35800);
    expect((await errOf(env.omra.patchFormula("om1", "f1", ADMIN, { prices: { penthouse: 1 }, confirm: true }))).status).toBe(400);
  });

  it("statut et « dernières places » du programme (admin)", async () => {
    const env = setupOps();
    omraProgram(env);
    expect(await env.omra.patchProgram("om1", ADMIN, { lastSeats: true, status: "draft" })).toMatchObject({ lastSeats: true, status: "draft" });
  });
});

describe("Omra : étapes des pèlerins", () => {
  it("agrégation du groupe et transitions d'étape", () => {
    const base = stepsOf({});
    expect(base).toMatchObject({ photo: { status: "missing" }, visa: { status: "todo" }, vaccine: { status: "missing" }, briefing: { status: "invited" } });
    const submitted = applyStep(base, "visa", "submitted", "2026-11-17T10:00:00Z", {})!;
    expect(submitted.visa).toMatchObject({ status: "submitted", submittedAt: "2026-11-17T10:00:00Z" });
    expect(applyStep(base, "visa", "lost", "x", {})).toBeNull();
    expect(applyStep(base, "passport", "received", "x", {})).toBeNull();
    const pilgrims = [
      { passportOk: true, steps: { ...base, visa: { status: "accepted" }, photo: { status: "received" }, vaccine: { status: "received" } } },
      { passportOk: false, steps: { ...base, visa: { status: "submitted" } } },
      { passportOk: true, steps: { ...base, visa: { status: "refused" }, vaccine: { status: "received" } } },
    ];
    expect(pilgrimSummary(pilgrims)).toEqual({ total: 3, visaAccepted: 1, visaPending: 1, visaRefused: 1, vaccineMissing: 1, photoMissing: 2, passportMissing: 1 });
  });

  it("visa refusé une 2e fois (redéposé puis refusé) : le gérant est alerté à nouveau", async () => {
    const env = setupOps();
    omraProgram(env);
    await env.omra.updateStep("o1", "1", AGENT, { step: "visa", status: "refused", at: "2026-11-10T10:00:00Z" });
    await env.omra.updateStep("o1", "1", AGENT, { step: "visa", status: "todo", at: "2026-11-12T10:00:00Z" });
    await env.omra.updateStep("o1", "1", AGENT, { step: "visa", status: "refused", at: "2026-11-15T10:00:00Z" });
    const keys = (env.push.notifyStaff as unknown as { mock: { calls: [string, { dedupeKey: string }][] } }).mock.calls.filter((c) => c[0] === "omra_visa_refused").map((c) => c[1].dedupeKey);
    expect(keys).toEqual(["visa-refused:o1:1:2026-11-10T10:00:00Z", "visa-refused:o1:1:2026-11-15T10:00:00Z"]);
  });

  it("visa refusé → push « omra_visa_refused » vers le dossier, dossier signalé, journal ; synthèse à jour", async () => {
    const env = setupOps();
    omraProgram(env);
    await env.omra.updateStep("o1", "0", AGENT, { step: "visa", status: "submitted" });
    expect(env.push.notifyStaff).not.toHaveBeenCalled();
    const out = await env.omra.updateStep("o1", "1", AGENT, { step: "visa", status: "refused", note: "Dossier incomplet" });
    expect(out).toMatchObject({ alert: true, steps: { visa: { status: "refused", note: "Dossier incomplet" } } });
    expect(env.push.notifyStaff).toHaveBeenCalledWith("omra_visa_refused", expect.objectContaining({ reservationId: "o1", dedupeKey: expect.stringMatching(/^visa-refused:o1:1:\d{4}-\d{2}-\d{2}T/) }));
    // Même refus renvoyé (double appui) : pas de nouvelle alerte.
    await env.omra.updateStep("o1", "1", AGENT, { step: "visa", status: "refused" });
    expect(env.push.notifyStaff).toHaveBeenCalledTimes(1);
    expect(env.repo.col("reservations").get("o1")!.data.omraAlert).toMatchObject({ kind: "visa_refused", travelerId: "1" });
    expect(auditText(env)).toContain("Omra — Fatima : visa → refused");
    const p = await env.omra.pilgrims("om1", OMRA_START);
    expect(p.summary).toMatchObject({ total: 2, visaPending: 1, visaRefused: 1, passportMissing: 1 });
    expect(p.pilgrims[0]).toMatchObject({ dossierId: "o1", travelerId: "0", name: "Ahmed", passportOk: true, balanceDue: 37800 });
    expect((await errOf(env.omra.updateStep("o1", "0", AGENT, { step: "vaccine", status: "done" }))).body.type).toBe("step_invalid");
    sejourPackage(env.repo, "pkg1");
    reservation(env.repo, "r1");
    expect((await errOf(env.omra.updateStep("r1", "0", AGENT, { step: "visa", status: "accepted" }))).body.type).toBe("not_omra");
  });
});

describe("voyages en cours (bornes incluses)", () => {
  it.each([
    [inDays(0), inDays(7), true, 1],
    [inDays(-7), inDays(0), true, 8],
    [inDays(-3), inDays(4), true, 4],
    [inDays(1), inDays(8), false, null],
    [inDays(-8), inDays(-1), false, null],
  ])("départ %s, retour %s → en cours : %s", (start, end, active, day) => {
    expect(!!tripDay(start, end, TODAY)).toBe(active);
    expect(tripDay(start, end, TODAY)?.day ?? null).toBe(day);
  });

  it("liste : seuls les départs du jour sont renvoyés, avec voyageurs et incidents ouverts", async () => {
    const env = setupOps();
    sejourPackage(env.repo, "pkg1", { start: inDays(-2) });
    reservation(env.repo, "now1", { start: inDays(-2), totalPax: 3 });
    reservation(env.repo, "now2", { start: inDays(-2), totalPax: 2 });
    reservation(env.repo, "later", { start: inDays(1) });
    reservation(env.repo, "past", { start: inDays(-10) });
    reservation(env.repo, "cancel", { start: inDays(-2), status: "cancelled" });
    await env.trips.createIncident("pkg1", inDays(-2), AGENT, { kind: "baggage", title: "Valise perdue" });
    const active = await env.trips.active();
    expect(active).toEqual([{ packageId: "pkg1", from: inDays(-2), to: inDays(5), title: "Istanbul 8J/7N", travelers: 5, day: 3, nights: 7, openIncidents: 1 }]);
    expect(currentStay([{ city: "makkah", from: inDays(-2), to: TODAY }], TODAY)).toMatchObject({ city: "makkah" });
    expect(currentStay([{ city: "madinah", from: inDays(1), to: inDays(5) }], TODAY)).toBeNull();
  });
});

describe("incidents et appels", () => {
  it("incident : push « trip_incident », journal, statut", async () => {
    const env = setupOps();
    sejourPackage(env.repo, "pkg1", { start: inDays(-1) });
    reservation(env.repo, "r1", { start: inDays(-1) });
    const i = await env.trips.createIncident("pkg1", inDays(-1), AGENT, { kind: "flight_delay", title: "Vol retour retardé de 3 h", detail: "TK 617" });
    expect(env.push.notifyStaff).toHaveBeenCalledWith("trip_incident", expect.objectContaining({ packageId: "pkg1", travelStart: inDays(-1), incidentKind: "flight_delay" }));
    const done = await env.trips.updateIncident("pkg1", inDays(-1), i.id, AGENT, { status: "handled", note: "Hôtel prolongé" });
    expect(done).toMatchObject({ status: "handled", note: "Hôtel prolongé" });
    expect(auditText(env)).toContain("open → handled");
    expect((await errOf(env.trips.createIncident("pkg1", inDays(-1), AGENT, { kind: "storm", title: "x" }))).status).toBe(400);
  });

  it("appel du matin : présents / absents, voyageurs du départ seulement ; accompagnateur (admin)", async () => {
    const env = setupOps();
    sejourPackage(env.repo, "pkg1", { start: inDays(-1) });
    reservation(env.repo, "r1", { start: inDays(-1) });
    const call = await env.trips.rollCall("pkg1", inDays(-1), AGENT, { absent: ["r1:1"] });
    expect(call).toMatchObject({ present: 1, absent: ["Omar Bennani"] });
    expect((await errOf(env.trips.rollCall("pkg1", inDays(-1), AGENT, { absent: ["autre:0"] }))).status).toBe(400);
    const t = await env.trips.setGuide("pkg1", inDays(-1), ADMIN, { name: "Youssef", phone: "0661000000" });
    expect(t).toMatchObject({ day: 2, guide: { name: "Youssef", phone: "+212661000000" }, rollCalls: [{ present: 1, absent: ["Omar Bennani"] }] });
    expect(t.emergency.map((e) => e.label)).toContain("Accompagnateur Youssef");
  });
});

describe("message groupé (consentement « suivi »)", () => {
  function seed() {
    const env = setupOps();
    sejourPackage(env.repo, "pkg1", { start: inDays(-1) });
    reservation(env.repo, "a", { start: inDays(-1), participants: JSON.stringify([{ fullName: "A", phone: "0600000001" }]) });
    reservation(env.repo, "b", { start: inDays(-1), participants: JSON.stringify([{ fullName: "B", phone: "0600000002" }]) });
    reservation(env.repo, "c", { start: inDays(-1), participants: JSON.stringify([{ fullName: "C", phone: "0600000003" }]) });
    reservation(env.repo, "d", { start: inDays(-1), participants: JSON.stringify([{ fullName: "D" }]) });
    env.wa.contacts.set("+212600000001", waContact("k1", "+212600000001", { utility: true }));
    env.wa.contacts.set("+212600000002", waContact("k2", "+212600000002", { marketing: true }));
    env.wa.contacts.set("+212600000003", waContact("k3", "+212600000003", { utility: true, blocked: true }));
    env.wa.templates.set("info_groupe|fr", { name: "info_groupe", status: "APPROVED", category: "UTILITY" });
    env.wa.templates.set("promo|fr", { name: "promo", status: "APPROVED", category: "MARKETING" });
    return env;
  }

  it("dryRun : destinataires avec accord, sans accord exclus ; aucun envoi", async () => {
    const env = seed();
    expect(await env.trips.broadcast("pkg1", inDays(-1), AGENT, { templateName: "info_groupe", variables: { heure: "8h" }, dryRun: true })).toEqual({ dryRun: true, recipients: 1, withoutConsent: 3, queued: 0 });
    expect(env.wa.outbox).toHaveLength(0);
  });

  it("envoi : mis en file d'envoi (jamais d'envoi réel ici) pour les seuls voyageurs avec accord, journalisé", async () => {
    const env = seed();
    const out = await env.trips.broadcast("pkg1", inDays(-1), AGENT, { templateName: "info_groupe", variables: { heure: "8h" } });
    expect(out).toMatchObject({ recipients: 1, withoutConsent: 3, queued: 1 });
    expect(env.wa.outbox).toEqual([expect.objectContaining({ contact_id: "k1", reservation_id: "a", template_name: "info_groupe", category: "UTILITY", payload: { values: expect.objectContaining({ heure: "8h", reservation_ref: "FMT-A" }) } })]);
    expect(auditText(env)).toContain("1 envoi(s), 3 sans accord");
    expect((await errOf(env.trips.broadcast("pkg1", inDays(-1), AGENT, { templateName: "promo" }))).body.type).toBe("template_category");
    expect((await errOf(env.trips.broadcast("pkg1", inDays(-1), AGENT, { templateName: "inconnu" }))).body.type).toBe("template_not_approved");
  });

  it("proposition du prochain voyage : accord « offres » seulement (MARKETING)", async () => {
    const env = seed();
    sejourPackage(env.repo, "pkg2", { start: inDays(60), title: "Bali" });
    const out = await env.trips.offer("pkg1", inDays(-1), AGENT, { packageId: "pkg2", templateName: "promo", dryRun: true });
    expect(out).toMatchObject({ recipients: 1, withoutConsent: 3 });
  });
});

describe("retour : avis", () => {
  it("demande d'avis J+1 après le retour, une seule fois par client, selon le déclencheur existant", async () => {
    const env = setupOps();
    sejourPackage(env.repo, "pkg1", { start: inDays(-8) });
    reservation(env.repo, "r1", { start: inDays(-8), userId: "u1" }); // retour hier
    reservation(env.repo, "r2", { start: inDays(-8), userId: "u1" }); // même client
    reservation(env.repo, "r3", { start: inDays(-3), userId: "u3" }); // retour dans 4 jours
    expect(await env.trips.sendReviewRequests()).toEqual({ candidates: 1, queued: 1 });
    expect(env.wa.triggers).toEqual([expect.objectContaining({ key: "reservation_completed", dedupe: "review:u1", extra: { review_url: "https://g.page/r/write" } })]);
    expect(await env.trips.sendReviewRequests()).toEqual({ candidates: 0, queued: 0 });
    const r = await env.trips.returnView("pkg1", inDays(-8));
    expect(r.reviewRequests).toMatchObject({ sent: 1, reviews: 120, average: 4.8 });
    expect(r.recentReviews[0]).toMatchObject({ author: "Amine", rating: 5 });
  });
});

describe("liste des chambres", () => {
  function seed() {
    const env = setupOps();
    sejourPackage(env.repo, "pkg1", { start: inDays(20) });
    reservation(env.repo, "r1", { start: inDays(20) });
    reservation(env.repo, "r2", { start: inDays(20), totalPax: 3, hotels: JSON.stringify([{ name: "Hôtel Bosphore", rooms: [{ type: "Double", qty: 1 }] }]), participants: JSON.stringify([{ fullName: "X1" }, { fullName: "X2" }, { fullName: "X3" }]) });
    return env;
  }

  it("proposition depuis les dossiers : non-affectés détectés", async () => {
    const env = seed();
    const r = await env.trips.rooming("pkg1", inDays(20));
    expect(r.saved).toBe(false);
    expect(r.hotels[0].rooms).toHaveLength(2);
    expect(r.unassigned.map((t) => t.name)).toEqual(["X3"]);
  });

  it("enregistrement contrôlé (capacité, voyageurs inconnus, doublons), puis non-affectés", async () => {
    const env = seed();
    const travelers = [{ dossierId: "r1", travelerId: "0", name: "Sara Bennani" }, { dossierId: "r1", travelerId: "1", name: "Omar Bennani" }];
    expect((await errOf(env.trips.saveRooming("pkg1", inDays(20), AGENT, { hotels: [{ name: "H", rooms: [{ type: "single", travelers }] }] }))).body.type).toBe("rooming_invalid");
    expect((await errOf(env.trips.saveRooming("pkg1", inDays(20), AGENT, { hotels: [{ name: "H", rooms: [{ type: "double", travelers: [{ dossierId: "zz", travelerId: "0" }] }] }] }))).status).toBe(400);
    const saved = await env.trips.saveRooming("pkg1", inDays(20), AGENT, { hotels: [{ name: "Hôtel Bosphore", city: "Istanbul", rooms: [{ type: "double", travelers }, { type: "triple", travelers: [{ dossierId: "r2", travelerId: "0" }] }] }] });
    expect(saved.unassigned.map((t) => t.name)).toEqual(["X2", "X3"]);
    expect((await env.trips.rooming("pkg1", inDays(20))).saved).toBe(true);
    expect(parseRooming({ hotels: [{ name: "H", rooms: [{ type: "double", travelers: [travelers[0]] }, { type: "single", travelers: [travelers[0]] }] }] }, [{ ...travelers[0], participant: {}, phone: null }])).toMatchObject({ error: expect.stringContaining("deux chambres") });
    expect(unassigned({ hotels: [] }, [{ dossierId: "a", travelerId: "0", name: "A", participant: {}, phone: null }])).toHaveLength(1);
  });

  it("export PDF et Excel, envoi au fournisseur (email simulé, journal)", async () => {
    const env = seed();
    const pdf = await env.trips.exportRooming("pkg1", inDays(20), "pdf");
    expect(pdf.buffer.subarray(0, 4).toString()).toBe("%PDF");
    const xlsx = await env.trips.exportRooming("pkg1", inDays(20), "xlsx");
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(xlsx.buffer as never);
    expect(wb.worksheets.map((w) => w.name)).toEqual(["Hôtel Bosphore", "Sans chambre"]);
    expect(wb.getWorksheet("Sans chambre")!.getRow(2).getCell(1).value).toBe("X3");
    await env.trips.sendRooming("pkg1", inDays(20), AGENT, { supplier: "hotel", email: "resa@hotel.com" });
    expect(env.mailer.send).toHaveBeenCalledWith(expect.objectContaining({ to: "resa@hotel.com", attachments: [expect.objectContaining({ filename: expect.stringMatching(/\.pdf$/) }), expect.objectContaining({ filename: expect.stringMatching(/\.xlsx$/) })] }));
    expect(auditText(env)).toContain("envoyée au fournisseur (hôtel) : resa@hotel.com");
  });
});

describe("catalogue léger et partage", () => {
  it("liste, filtres, dernières places (conseiller), publication (gérant seulement)", async () => {
    const env = setupOps();
    sejourPackage(env.repo, "pkg1", { start: inDays(20), capacity: 2 });
    sejourPackage(env.repo, "pkg2", { start: inDays(40), title: "Bali" });
    reservation(env.repo, "r1", { start: inDays(20) });
    env.ops.views.set("pkg1", 31);
    const all = await env.catalogue.list(undefined);
    expect(all[0]).toMatchObject({ id: "pkg1", kind: "package", status: "published", fromPrice: 4500, nextDeparture: { from: inDays(20), sold: 2, capacity: 2, closed: false }, views30d: 31, sales30d: 1 });
    expect((await env.catalogue.list("full")).map((i) => i.id)).toEqual(["pkg1"]);
    expect((await env.catalogue.patch("pkg2", AGENT, { lastSeats: true })).lastSeats).toBe(true);
    expect((await errOf(env.catalogue.patch("pkg2", AGENT, { status: "draft" }))).status).toBe(403);
    expect((await env.catalogue.patch("pkg2", ADMIN, { status: "draft" })).status).toBe("draft");
    expect((await env.catalogue.list("draft")).map((i) => i.id)).toEqual(["pkg2"]);
    expect((await env.catalogue.patch("pkg2", ADMIN, { status: "published" })).status).toBe("published");
    expect(env.repo.col("products").get("pkg2")!.data.status).toBe("active");
    expect((await env.catalogue.list("lastSeats")).map((i) => i.id)).toEqual(["pkg2"]);
  });

  it("prix : même calcul que la mise à jour en masse, confirmation, journal", async () => {
    const env = setupOps();
    sejourPackage(env.repo, "pkg1");
    expect((await errOf(env.catalogue.price("pkg1", ADMIN, { percent: 10 }))).body.type).toBe("confirm_required");
    expect(await env.catalogue.price("pkg1", ADMIN, { newFromPrice: 4950, confirm: true })).toEqual({ id: "pkg1", before: 4500, after: 4950 });
    const blob = JSON.parse(String(env.repo.col("products").get("pkg1")!.data.data));
    expect(blob.hotelCategories[0].hotels[0].cols[1]).toBe("5500");
    expect(auditText(env)).toContain("4500 → 4950 DH");
  });

  it("partage : lien court /go/<code> créé (cible avec suivi) et clics comptés", async () => {
    const env = setupOps();
    sejourPackage(env.repo, "pkg1", { start: inDays(20) });
    const s = await env.catalogue.share("pkg1", AGENT, { channel: "whatsapp" });
    expect(s.url).toBe(`https://www.followmetravel.ma/go/${s.code}`);
    expect(s.text).toContain("Istanbul 8J/7N — dès 4 500 DH");
    expect(env.ops.links[0]).toMatchObject({ code: s.code, package_id: "pkg1", channel: "whatsapp", target_url: expect.stringContaining("utm_source=partage&utm_medium=whatsapp") });
    env.ops.clicks.push({ code: s.code }, { code: s.code });
    expect(await env.catalogue.shareStats(s.code)).toEqual({ code: s.code, clicks: 2 });
    expect(COMPTA.roles).toEqual(["accounting"]);
  });
});

describe("groupe sur place : vols et hôtels saisis sur le web (JJ/MM)", () => {
  it("séjour en cours et vols rapportés à l'année du départ", async () => {
    const env = setupOps();
    const start = inDays(-2);
    sejourPackage(env.repo, "pkg1", { start });
    const pkg = env.repo.col("products").get("pkg1")!;
    const blob = JSON.parse(String(pkg.data.data));
    const dm = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
    blob.departureDates[0].stays = [{ city: "Istanbul", hotel: "Bosphore", from: dm(start), to: dm(inDays(1)) }, { city: "Cappadoce", hotel: "Cave", from: dm(inDays(1)), to: dm(inDays(5)) }];
    blob.departureDates[0].flights = [{ number: "TK 617", route: "CMN → IST", date: dm(start), dep: "10:30", arr: "16:45" }];
    pkg.data.data = JSON.stringify(blob);
    reservation(env.repo, "r1", { start });
    const t = await env.trips.trip("pkg1", start);
    expect(t.currentStay).toEqual({ city: "Istanbul", hotel: "Bosphore", from: start, to: inDays(1) });
    expect(t.flights).toEqual([{ number: "TK 617", route: "CMN → IST", date: start, dep: "10:30", arr: "16:45" }]);
    expect(t.stays.map((s) => [s.hotel, s.current])).toEqual([["Bosphore", true], ["Cave", false]]);
    expect(t.day).toBe(3);
  });

  it("vols normalisés, triés par date puis heure ; lignes vides écartées ; année du départ", async () => {
    const env = setupOps();
    // Départ du 28/12 (le prochain) : le retour du 04/01 tombe l'année suivante.
    const y = Number(TODAY.slice(0, 4)) + (TODAY > `${TODAY.slice(0, 4)}-12-28` ? 1 : 0);
    const start = `${y}-12-28`;
    sejourPackage(env.repo, "pkg1", { start });
    const pkg = env.repo.col("products").get("pkg1")!;
    const blob = JSON.parse(String(pkg.data.data));
    blob.departureDates[0].flights = [
      { number: "TK 618", route: "IST → CMN", date: "04/01", dep: "18:00", arr: "20:10" },
      { number: " TK 1971 ", route: "IST → NAV", date: "28/12", dep: "19:40", arr: "21:00", extra: "ignoré" },
      { number: "TK 617", route: "CMN → IST", date: start, dep: "9:05", arr: "16:45" },
      { number: "", route: "", date: "", dep: "", arr: "" },
      "n'importe quoi",
      { number: "XX 1", date: "date inconnue" },
    ];
    pkg.data.data = JSON.stringify(blob);
    const t = await env.trips.trip("pkg1", start);
    expect(t.flights).toEqual([
      { number: "TK 617", route: "CMN → IST", date: start, dep: "9:05", arr: "16:45" },
      { number: "TK 1971", route: "IST → NAV", date: start, dep: "19:40", arr: "21:00" },
      { number: "TK 618", route: "IST → CMN", date: `${y + 1}-01-04`, dep: "18:00", arr: "20:10" },
      { number: "XX 1", route: null, date: null, dep: null, arr: null },
    ]);
  });

  it("hôtels : catalogue résolu par hotelId (nom, adresse, téléphone, étoiles), texte libre gardé sinon, tri par arrivée", async () => {
    const env = setupOps();
    const start = inDays(-1);
    sejourPackage(env.repo, "pkg1", { start });
    env.repo.put("hotels", "h-cave", { name: "Cave Suites Göreme", city: "Cappadoce", address: "Gaferli Mah., Göreme", stars: 4, phone: "+90 384 271 2800" });
    env.repo.put("hotels", "h-bos", { name: "Bosphore Palace", city: "Istanbul", address: "Sultanahmet, Istanbul", stars: "5" });
    const pkg = env.repo.col("products").get("pkg1")!;
    const blob = JSON.parse(String(pkg.data.data));
    const dm = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
    blob.departureDates[0].stays = [
      { city: "Cappadoce", hotel: "Cave (ancien libellé)", hotelId: "h-cave", from: dm(inDays(2)), to: dm(inDays(5)) },
      { city: "Istanbul", hotel: "Bosphore", hotelId: "h-bos", from: dm(start), to: dm(inDays(2)) },
      { city: "Izmir", hotel: "Pension du port", from: dm(inDays(5)), to: dm(inDays(6)) },
      { city: "Ankara", hotel: "Hôtel supprimé", hotelId: "h-gone", from: dm(inDays(6)), to: dm(inDays(6)) },
    ];
    pkg.data.data = JSON.stringify(blob);
    const t = await env.trips.trip("pkg1", start);
    expect(t.stays).toEqual([
      { city: "Istanbul", hotel: "Bosphore Palace", hotelId: "h-bos", from: start, to: inDays(2), address: "Sultanahmet, Istanbul", phone: null, stars: 5, current: true },
      { city: "Cappadoce", hotel: "Cave Suites Göreme", hotelId: "h-cave", from: inDays(2), to: inDays(5), address: "Gaferli Mah., Göreme", phone: "+90 384 271 2800", stars: 4, current: false },
      { city: "Izmir", hotel: "Pension du port", hotelId: null, from: inDays(5), to: inDays(6), address: null, phone: null, stars: null, current: false },
      { city: "Ankara", hotel: "Hôtel supprimé", hotelId: "h-gone", from: inDays(6), to: inDays(6), address: null, phone: null, stars: null, current: false },
    ]);
    expect(t.currentStay).toEqual({ city: "Istanbul", hotel: "Bosphore Palace", from: start, to: inDays(2) });
  });

  it("rien de saisi : listes vides, pas de séjour en cours", async () => {
    const env = setupOps();
    const start = inDays(10);
    sejourPackage(env.repo, "pkg1", { start });
    const t = await env.trips.trip("pkg1", start);
    expect(t).toMatchObject({ flights: [], stays: [], currentStay: null });
  });
});

import { describe, it, expect } from "vitest";
import {
  bookingErrorKind,
  countdownParts,
  departureOptions,
  depositAmount,
  dossierStage,
  dossierTimeline,
  formatCountdown,
  formatDeadline,
  nearestDeparture,
  normalizeDossier,
  normalizePhone,
  normalizeStayOptions,
  offerDefaults,
  omraPilgrims,
  omraPlaces,
  omraPlacesTotal,
  optionLabel,
  prereservationBody,
  needsList,
  normalizeRequiredDocs,
  recapTotals,
  resendTriggers,
  reviewQueue,
  reviewOverdue,
  stayQuery,
  stepDeadline,
  supplementPersons,
  travelerDocStatus,
  validateContact,
  wholeRoomType,
  offerComparison,
  isMasked,
} from "./bookingLogic";

const STAY = {
  packageId: "p1",
  kind: "trip",
  mode: "sejour",
  departure: { date: "2026-12-13", to: "2026-12-22", remaining: 14, supplement: 500, guaranteed: true, closed: false },
  pax: { adults: 2, children: [{ age: 4, band: "2–5 ans" }], infants: 1, total: 3 },
  hotels: [
    { hotelId: "h1", name: "Riad", city: "Fès", stars: 4, nights: 9, photo: "x", formula: "Confort", options: [{ key: "Double:1|Single:1", rooms: [{ type: "Double", qty: 1, capacity: 2 }], onRequest: true, perPerson: 14900, total: 29800 }] },
    { hotelId: "h2", name: "Vide", options: [] },
  ],
  supplements: [
    { id: "s1", label: "Excursion", pricePerPerson: 450, mandatory: false },
    { id: "s2", label: "Visa", pricePerPerson: 300, mandatory: true },
  ],
  deposit: { percent: 30 },
  balanceDaysBeforeDeparture: 15,
  requiredDocuments: ["passport", { kind: "other", label: "Attestation" }, "bogus"],
};

describe("normalizeStayOptions", () => {
  it("garde les hôtels qui ont une combinaison, enfants par âge, pièces exigées", () => {
    const s = normalizeStayOptions(STAY);
    expect(s.hotels.map((h) => h.hotelId)).toEqual(["h1"]);
    expect(s.hotels[0].options[0]).toMatchObject({ key: "Double:1|Single:1", onRequest: true, perPerson: 14900, total: 29800 });
    expect(s.pax).toEqual({ adults: 2, children: [{ age: 4, band: "2–5 ans" }], infants: 1, total: 3 });
    expect(s.requiredDocuments).toEqual([{ kind: "passport", label: "" }, { kind: "other", label: "Attestation" }]);
    expect(s.omra).toBeNull();
  });
  it("photos de l'hôtel (objets ou URL) et photo / description de chaque chambre", () => {
    const s = normalizeStayOptions({
      hotels: [{
        hotelId: "h1", name: "A", photo: "https://m/a.jpg",
        photos: [{ url: "https://m/a.jpg", alt: "Façade" }, "https://m/b.jpg", { url: "" }],
        options: [{ key: "Double:1", rooms: [{ type: "DBL / pers.", qty: 1, capacity: 2, label: "Double", photo: "https://m/d.jpg", description: "Lit queen" }, { type: "Single", qty: 1, photo: null, description: null }] }],
      }],
    });
    expect(s.hotels[0].photos).toEqual([{ url: "https://m/a.jpg", alt: "Façade" }, { url: "https://m/b.jpg", alt: "" }]);
    expect(s.hotels[0].options[0].rooms.map((r) => [r.label, r.photo, r.description])).toEqual([["Double", "https://m/d.jpg", "Lit queen"], ["Single", "", ""]]);
    // Ancienne API (sans galerie) : liste vide.
    expect(normalizeStayOptions({ hotels: [{ hotelId: "h1", options: [{ key: "x" }] }] }).hotels[0].photos).toEqual([]);
  });
  it("tolère une réponse vide", () => {
    const s = normalizeStayOptions(null);
    expect(s.hotels).toEqual([]);
    expect(s.requiredDocuments).toEqual([]);
    expect(s.mode).toBe("sejour");
    expect(s.cancellation).toEqual([]);
  });
  it("barème d'annulation : lignes lisibles de l'API", () => {
    const s = normalizeStayOptions({ cancellation: ["Plus de 30 jours avant le départ : 10 % du prix", "", 42] });
    expect(s.cancellation).toEqual(["Plus de 30 jours avant le départ : 10 % du prix", "42"]);
  });
  it("libellé de combinaison", () => {
    expect(optionLabel({ rooms: [{ type: "Double", qty: 1 }, { type: "Single", qty: 1 }] })).toBe("1 Double + 1 Single");
    expect(optionLabel({ rooms: [{ type: "DBL / pers.", label: "Double", qty: 1 }] })).toBe("1 Double");
  });
  it("query : âges valides seulement", () => {
    expect(stayQuery({ kind: "trip", date: "2026-12-13", adults: 2, ages: [4, "", 30] })).toEqual({ date: "2026-12-13", children: "4,11", adults: "2" });
  });
});

describe("Omra : places", () => {
  it("pèlerins, bébés sans place", () => {
    const list = omraPilgrims({ men: 1, women: 1, ages: [1, 7] });
    expect(list.map((p) => p.gender)).toEqual(["m", "f", "child"]);
  });
  it("places agrégées par type et sexe ; chambre entière", () => {
    const list = omraPilgrims({ men: 1, women: 2, ages: [] });
    expect(omraPlaces(list, { m0: "double", f0: "quad", f1: "quad" })).toEqual([{ type: "double", gender: "m", count: 1 }, { type: "quad", gender: "f", count: 2 }]);
    expect(omraPlaces(list, {}, { wholeRoom: true })).toEqual([{ type: "triple", gender: "m", count: 1 }, { type: "triple", gender: "f", count: 2 }]);
    expect(wholeRoomType(5)).toBeNull();
  });
  it("total des places, supplément de départ compris", () => {
    const types = [{ type: "quad", pricePerPerson: 15000 }, { type: "double", pricePerPerson: 19000 }];
    expect(omraPlacesTotal([{ type: "quad", count: 2 }, { type: "double", count: 1 }], types, 100)).toBe(2 * 15100 + 19100);
  });
});

describe("récapitulatif", () => {
  const s = normalizeStayOptions(STAY);
  it("compléments : bornés au groupe, obligatoires fixés", () => {
    expect(supplementPersons(s.supplements, { s1: 5, s2: 0 }, 2)).toEqual({ s1: 2, s2: 2 });
    expect(supplementPersons(s.supplements, { s1: -1 }, 2)).toEqual({ s1: 0, s2: 2 });
  });
  it("total = séjour + compléments ; supplément de départ détaillé sans double compte", () => {
    const r = recapTotals({ stayTotal: 29800, supplements: s.supplements, chosen: { s1: 1 }, paxTotal: 2, departureSupplement: 500, depositPercent: 30 });
    expect(r.departureTotal).toBe(1000);
    expect(r.roomsTotal).toBe(28800);
    expect(r.supplementsTotal).toBe(450 + 600);
    expect(r.total).toBe(30850);
    expect(r.deposit).toBe(Math.round(30850 * 0.3));
  });
  it("acompte borné à 0..100 %", () => {
    expect(depositAmount(1000, 150)).toBe(1000);
    expect(depositAmount(1000, -5)).toBe(0);
  });
});

describe("départs", () => {
  it("voyage (dates ISO de l'API) et Omra, passés retirés, triés", () => {
    const list = departureOptions(
      {
        trip: [{ from: "13/12", to: "22/12", when: new Date(2026, 11, 13) }],
        availability: [{ from: "13/12", to: "22/12", start: "2026-12-13", end: "2026-12-22", remaining: 4, supplement: 200, guaranteed: true, closed: false }],
        omra: [{ from: "2026-12-01", to: "2026-12-15" }, { from: "2026-01-01" }],
      },
      "2026-11-19"
    );
    expect(list.map((d) => d.date)).toEqual(["2026-12-01", "2026-12-13"]);
    expect(list[1]).toMatchObject({ remaining: 4, supplement: 200, guaranteed: true, label: "13/12 → 22/12" });
  });
  it("prix « dès » et libellé du départ (tarifs par départ), absents si l'API ne les donne pas", () => {
    const trip = [{ from: "20/12", to: "27/12", when: new Date(2026, 11, 20) }];
    const withPrice = departureOptions({ trip, availability: [{ from: "20/12", to: "27/12", start: "2026-12-20", end: "2026-12-27", fromPrice: 8900, label: "Haute saison · Noël" }] }, "2026-11-19");
    expect(withPrice[0]).toMatchObject({ fromPrice: 8900, season: "Haute saison · Noël" });
    const without = departureOptions({ trip, availability: [] }, "2026-11-19");
    expect(without[0]).toMatchObject({ fromPrice: null, season: "" });
  });
  it("départ ouvert le plus proche", () => {
    const opts = [{ date: "2026-12-01", closed: true }, { date: "2026-12-20" }, { date: "2027-02-01" }];
    expect(nearestDeparture(opts, "2026-12-02")).toBe("2026-12-20");
    expect(nearestDeparture(opts, "bad")).toBeNull();
  });
});

describe("coordonnées", () => {
  it("téléphone marocain → +212", () => {
    expect(normalizePhone("06 12 34 56 78")).toBe("+212612345678");
    expect(normalizePhone("+212 6 12 34 56 78")).toBe("+212612345678");
    expect(normalizePhone("00212612345678")).toBe("+212612345678");
    expect(normalizePhone("+212 0612345678")).toBe("+212612345678");
    expect(normalizePhone("+33 6 12 34 56 78")).toBe("+33612345678");
    expect(normalizePhone("12345")).toBe("");
    expect(normalizePhone("0812345678")).toBe("");
  });
  it("nom, téléphone et e-mail obligatoires", () => {
    expect(validateContact({ name: "Sara", phone: "0612345678", email: "s@x.ma" })).toEqual({});
    expect(validateContact({ name: "", phone: "1", email: "" })).toEqual({ name: "pr_err_name", phone: "pr_err_phone", email: "pr_err_email" });
  });
  it("corps voyage (contrat §10)", () => {
    const s = normalizeStayOptions(STAY);
    const body = prereservationBody({
      kind: "trip", packageId: "p1", date: "2026-12-13", adults: 2, ages: [4, 1],
      selection: { hotelId: "h1", optionKey: "Double:1|Single:1" },
      supplements: s.supplements, chosen: {}, paxTotal: 4,
      contact: { name: " Sara ", phone: "06 12 34 56 78", email: "s@x.ma " },
      whatsappConsent: 1, notes: "  ", recaptchaToken: "tok", clientTotal: 30400,
    });
    expect(body).toEqual({
      packageId: "p1", date: "2026-12-13", adults: 2, children: [4, 1], hotelId: "h1", optionKey: "Double:1|Single:1",
      supplements: [{ id: "s2", persons: 4 }],
      contact: { name: "Sara", phone: "+212612345678", email: "s@x.ma" },
      whatsappConsent: true, recaptchaToken: "tok", clientTotal: 30400,
    });
  });
  it("corps Omra (contrat §10)", () => {
    const body = prereservationBody({
      kind: "omra", packageId: "o1", date: "2026-12-01", men: 1, women: 2, ages: [7], formulaId: "f1",
      places: [{ type: "quad", gender: "f", count: 2 }], wholeRoom: false, supplements: [], paxTotal: 4,
      contact: { name: "A", phone: "0612345678", email: "a@b.ma" }, notes: "Fauteuil", clientTotal: 1,
    });
    expect(body).toMatchObject({ men: 1, women: 2, children: [7], formulaId: "f1", places: [{ type: "quad", gender: "f", count: 2 }], wholeRoom: false, notes: "Fauteuil", whatsappConsent: false });
    expect(body).not.toHaveProperty("hotelId");
    expect(body).not.toHaveProperty("conversationId");
  });
  it("besoins de la famille : cases cochées seulement, clés connues", () => {
    const base = { kind: "omra", packageId: "o1", date: "2026-12-01", men: 1, women: 0, ages: [], formulaId: "f1", places: [], supplements: [], paxTotal: 1, contact: { name: "A", phone: "0612345678", email: "a@b.ma" } };
    expect(prereservationBody({ ...base, needs: { adjacentRooms: true, cot: false, familySuite: true, autre: true } }).needs).toEqual({ adjacentRooms: true, familySuite: true });
    expect(prereservationBody({ ...base, needs: { cot: false } })).not.toHaveProperty("needs");
    expect(prereservationBody(base)).not.toHaveProperty("needs");
    expect(needsList({ cot: true, adjacentRooms: true }).map((n) => n.key)).toEqual(["adjacentRooms", "cot"]);
    expect(needsList('{"familySuite":true}').map((n) => n.key)).toEqual(["familySuite"]);
    expect(needsList(null)).toEqual([]);
  });
  it("attribution transmise seulement si présente (conversation, devis)", () => {
    const base = { kind: "omra", packageId: "o1", date: "2026-12-01", men: 1, women: 0, ages: [], formulaId: "f1", places: [], supplements: [], paxTotal: 1, contact: { name: "A", phone: "0612345678", email: "a@b.ma" } };
    expect(prereservationBody({ ...base, conversationId: "c123", quoteId: "q456" })).toMatchObject({ conversationId: "c123", quoteId: "q456" });
    expect(prereservationBody({ ...base, conversationId: "", quoteId: undefined })).not.toHaveProperty("quoteId");
  });
});

describe("pièces « autre » multiples (miroir de l'API)", () => {
  it("emplacement par rang, libellé vide ou en double sans emplacement", () => {
    const docs = normalizeRequiredDocs(["passport", { kind: "other", label: "Attestation" }, { kind: "other", label: "Relevé" }, { kind: "other", label: "" }, { kind: "other", label: "relevé" }]);
    expect(docs.map((d) => d.slot || d.kind)).toEqual(["passport", "other", "other2", "other", "other"]);
  });
  it("dépôt de la 2e pièce « autre » sous other2, reconnu dans la vue de l'API", () => {
    const traveler = { documents: { other: null, other2: null }, docList: [{ kind: "other", label: "Attestation", received: false }, { kind: "other", slot: "other2", label: "Relevé", received: true }] };
    const st = travelerDocStatus(traveler, [{ kind: "other", label: "Attestation" }, { kind: "other", label: "Relevé" }]);
    expect(st.map((s) => [s.label, s.uploadKinds, s.done])).toEqual([["Attestation", ["other"], false], ["Relevé", ["other2"], true]]);
  });
});

describe("erreurs de l'API", () => {
  it("type du contrat, sinon code HTTP", () => {
    expect(bookingErrorKind({ code: 409, type: "room_unavailable" })).toBe("room_unavailable");
    expect(bookingErrorKind({ cause: { code: 409, type: "offer_expired" } })).toBe("offer_expired");
    expect(bookingErrorKind({ code: 400, type: "general_argument_invalid" })).toBe("validation");
    expect(bookingErrorKind({ code: 429 })).toBe("rate_limited");
    expect(bookingErrorKind({ code: 0, type: "network_error" })).toBe("network");
    expect(bookingErrorKind({ code: 500 })).toBe("unknown");
  });
});

describe("échéances", () => {
  const now = Date.parse("2026-11-19T10:00:00Z");
  it("compte à rebours", () => {
    const p = countdownParts("2026-11-19T11:05:30Z", now);
    expect(p).toMatchObject({ expired: false, days: 0, hours: 1, minutes: 5, urgent: false });
    expect(formatCountdown(p)).toBe("1 h 05 min");
    expect(formatCountdown(countdownParts("2026-11-20T14:00:00Z", now))).toBe("1 j 4 h");
    expect(formatCountdown(countdownParts("2026-11-19T10:12:00Z", now))).toBe("12 min");
    expect(formatCountdown(countdownParts("2026-11-19T10:00:20Z", now))).toBe("moins d'une minute");
    expect(countdownParts("2026-11-19T10:30:00Z", now).urgent).toBe(true);
    expect(countdownParts("2026-11-19T09:00:00Z", now).expired).toBe(true);
    expect(countdownParts("n/a", now)).toBeNull();
  });
  it("date et heure exactes, au décalage écrit par l'API (pas la tzdata du navigateur)", () => {
    expect(formatDeadline("2026-11-20T10:30:00+00:00")).toBe("vendredi 20 novembre · 10:30");
    expect(formatDeadline("2026-11-20T10:30:00Z")).toBe("vendredi 20 novembre · 10:30");
    expect(formatDeadline("2027-02-20T10:30:00+01:00")).toBe("samedi 20 février · 10:30");
    expect(formatDeadline("x")).toBe("");
  });
});

const view = (over = {}) =>
  normalizeDossier({
    id: "r1", ref: "FMT-1", status: "pending", bookingStep: "review", totalPax: 2,
    amounts: { total: 30000, deposit: 9000, paid: 0, remaining: 30000 },
    travelers: [{ id: "t1", fullName: "A", documents: { passport: { name: "p.pdf" }, photo: {} } }, { id: "t2", fullName: "B" }],
    requiredDocuments: ["passport_or_cin", "photo"],
    ...over,
  });

describe("dossier client — vue de l'API (api/src/booking/dossier.ts)", () => {
  const api = normalizeDossier({
    id: "r9", ref: "FMT-9", status: "pending", step: "offer", kind: "trip",
    departure: { date: "2026-12-13", to: "2026-12-22" }, pax: { total: 2 },
    deadlines: { acceptBy: "2026-11-20T10:30:00+00:00", paymentDueAt: null },
    request: { hotelName: "Riad A", rooms: [{ type: "Double", qty: 1 }], total: 29800 },
    offer: { version: 2, alternative: true, hotelName: "Riad B", rooms: [{ type: "Double", qty: 1 }], total: 31000, changes: ["Hôtel : Riad B au lieu de Riad A"] },
    requiredDocuments: ["passport_or_cin", "photo"],
    travelers: [{ id: "t1", type: "adult", passportNumber: "••••567", cinNumber: null, documents: [{ kind: "passport_or_cin", label: "Passeport ou CIN", received: true, at: "x" }, { kind: "photo", label: "Photo", received: false, at: null }] }],
    stay: { hotels: [{ name: "Riad B", rooms: [{ type: "Double", qty: 1 }] }] },
    sends: [{ at: "2026-11-19T10:00:00Z", channel: "whatsapp", kind: "offer_sent", status: "sent" }],
  });
  it("étape, échéances, offre et demande", () => {
    expect(api.bookingStep).toBe("offer");
    expect(api.travelStart).toBe("2026-12-13");
    expect(api.offer).toMatchObject({ version: 2, alternative: true, acceptBy: "2026-11-20T10:30:00+00:00", total: 31000 });
    expect(api.offer.changes[0].text).toBe("Hôtel : Riad B au lieu de Riad A");
    expect(offerComparison(api, (n) => `${n} DH`)).toEqual([{ key: "hotel", before: "Riad A", after: "Riad B" }, { key: "total", before: "29800 DH", after: "31000 DH" }]);
  });
  it("pièces reçues par pièce exigée, numéros masqués, envois", () => {
    const st = travelerDocStatus(api.travelers[0], api.requiredDocuments);
    expect(st.map((s) => [s.kind, s.done])).toEqual([["passport_or_cin", true], ["photo", false]]);
    expect(isMasked(api.travelers[0].passportNumber)).toBe(true);
    expect(api.hotels[0].name).toBe("Riad B");
    expect(api.messages[0]).toMatchObject({ trigger: "offer_sent", channel: "whatsapp" });
  });
});

describe("dossier client", () => {
  it("normalise : offre alternative, reçus, pièces jointes de la réservation", () => {
    const d = normalizeDossier({
      $id: "r2", status: "pending", bookingStep: "offer", totalPax: 1,
      offer: { version: 2, acceptBy: "2026-11-20T10:30:00Z", changes: [{ label: "Chambre", before: "Double", after: "Triple" }] },
      paymentProofs: [{ id: "pp", status: "rejected", reason: "Illisible" }],
      participants: JSON.stringify([{ fullName: "X" }]), attachments: [{ key: "cin:0" }], requiredDocuments: ["cin"],
    });
    expect(d.id).toBe("r2");
    expect(d.offer).toMatchObject({ version: 2, alternative: true, changes: [{ label: "Chambre", before: "Double", after: "Triple" }] });
    expect(d.paymentProofs[0]).toMatchObject({ status: "rejected", reason: "Illisible" });
    expect(d.travelers[0].documents.cin).not.toBeNull();
    expect(d.cancellation).toBeNull();
  });
  it("pièces par voyageur : manquantes et déposées", () => {
    const d = view();
    expect(travelerDocStatus(d.travelers[0], d.requiredDocuments).map((s) => s.done)).toEqual([true, true]);
    expect(travelerDocStatus(d.travelers[1], d.requiredDocuments).map((s) => [s.kind, s.done])).toEqual([["passport_or_cin", false], ["photo", false]]);
    expect(travelerDocStatus(d.travelers[1], d.requiredDocuments)[0].uploadKinds).toEqual(["passport", "cin"]);
  });
  it("frise : étude, offre, paiement, paiement à vérifier", () => {
    expect(dossierTimeline(view()).map((s) => s.state)).toEqual(["current", "todo", "todo", "todo", "todo", "todo"]);
    expect(dossierTimeline(view({ bookingStep: "offer", offer: { acceptBy: "x" } }))[1].state).toBe("current");
    expect(dossierTimeline(view({ bookingStep: "payment_review" })).slice(0, 3).map((s) => s.state)).toEqual(["done", "done", "current"]);
    expect(dossierStage(view({ bookingStep: "payment_review" }))).toBe("payment_review");
  });
  it("frise : confirmé, solde et pièces", () => {
    expect(dossierTimeline(view({ status: "confirmed", bookingStep: null })).map((s) => s.state)).toEqual(["done", "done", "done", "done", "current", "current"]);
    const all = view({ status: "paid", travelers: [{ id: "t1", documents: { cin: {}, photo: {} } }, { id: "t2", documents: { passport: {}, photo: {} } }] });
    expect(dossierTimeline(all).every((s) => s.state === "done")).toBe(true);
  });
  it("frise : annulations (motif)", () => {
    const states = (reason) => dossierTimeline(view({ status: "cancelled", cancellation: { reason } })).map((s) => s.state);
    expect(states("declined")).toEqual(["failed", "todo", "todo", "todo", "todo", "todo"]);
    expect(states("offer_expired")).toEqual(["done", "failed", "todo", "todo", "todo", "todo"]);
    expect(states("payment_expired")).toEqual(["done", "done", "failed", "todo", "todo", "todo"]);
  });
});

describe("équipe", () => {
  it("messages à renvoyer selon l'étape", () => {
    expect(resendTriggers({ status: "pending", bookingStep: "review" })).toEqual(["prereservation_received"]);
    expect(resendTriggers({ status: "pending", bookingStep: "payment_review" })).toEqual(["payment_proof_received"]);
    expect(resendTriggers({ status: "cancelled", cancellation: JSON.stringify({ reason: "declined" }) })).toEqual(["prereservation_declined"]);
    expect(resendTriggers({ status: "confirmed" })).toEqual([]);
    expect(resendTriggers({ status: "confirmed", offer: { sentAt: "x" } })).toEqual(["reservation_confirmed", "documents_request"]);
  });
  it("délais par défaut et échéance suivie (aucune en paiement à vérifier)", () => {
    expect(offerDefaults({})).toEqual({ acceptHours: 2, payHours: 28 });
    expect(offerDefaults({ offerAcceptHours: 4, paymentDelayHours: 48 })).toEqual({ acceptHours: 4, payHours: 48 });
    expect(stepDeadline({ status: "pending", bookingStep: "offer", offer: JSON.stringify({ acceptBy: "A" }) })).toBe("A");
    expect(stepDeadline({ status: "pending", bookingStep: "payment", paymentDueAt: "B" })).toBe("B");
    expect(stepDeadline({ status: "pending", bookingStep: "payment_review", paymentDueAt: "B" })).toBeNull();
  });
  it("file « À étudier » : plus anciens d'abord, délai d'alerte", () => {
    const now = Date.parse("2026-11-19T12:00:00Z");
    const q = reviewQueue([
      { $id: "a", status: "pending", bookingStep: "review", $createdAt: "2026-11-19T11:30:00Z" },
      { $id: "b", status: "pending", bookingStep: "review", $createdAt: "2026-11-19T09:00:00Z" },
      { $id: "c", status: "pending", bookingStep: "offer", $createdAt: "2026-11-19T08:00:00Z" },
    ], 2, now);
    expect(q.map((x) => [x.r.$id, x.ageMin, x.overdue])).toEqual([["b", 180, true], ["a", 30, false]]);
  });
  it("retard d'étude : l'heure d'alerte de l'API (heures d'ouverture) l'emporte sur les heures pleines", () => {
    const now = Date.parse("2026-11-19T12:00:00Z");
    // Reçue la veille à 18 h 30, agence fermée la nuit : l'alerte de l'API tombe à 10 h 30 → en retard.
    expect(reviewOverdue({ reviewDueAt: "2026-11-19T10:30:00Z" }, 1050, 2, now)).toBe(true);
    // Reçue depuis 5 h pleines mais la nuit ne compte pas : alerte à 13 h → pas encore en retard.
    expect(reviewOverdue({ reviewDueAt: "2026-11-19T13:00:00Z" }, 300, 2, now)).toBe(false);
    // Ancien dossier sans heure d'alerte : heures pleines.
    expect(reviewOverdue({}, 180, 2, now)).toBe(true);
  });
});

describe("tarifs par départ : récapitulatif de la réservation", () => {
  it("lit le supplément de saison de l'option, le libellé du départ et le règlement en une fois", () => {
    const s = normalizeStayOptions({
      departure: { date: "2026-12-27", label: "Haute saison · Noël" },
      deposit: { percent: 30, full: true },
      hotels: [{ hotelId: "h", name: "H", options: [{ key: "k", perPerson: 8700, total: 17400, seasonSupplement: 1600 }] }],
    });
    expect(s.departure.label).toBe("Haute saison · Noël");
    expect(s.deposit).toEqual({ percent: 30, full: true });
    expect(s.hotels[0].options[0].seasonSupplement).toBe(1600);
    expect(normalizeStayOptions({}).deposit).toEqual({ percent: 0, full: false });
  });
  it("détaille la saison et le départ ; règlement total quand le solde est déjà dû", () => {
    const base = { stayTotal: 17400, paxTotal: 2, departureSupplement: 300, seasonSupplement: 1600, depositPercent: 30 };
    expect(recapTotals(base)).toMatchObject({ roomsTotal: 15200, seasonTotal: 1600, departureTotal: 600, total: 17400, deposit: 5220, fullPayment: false });
    expect(recapTotals({ ...base, fullPayment: true })).toMatchObject({ deposit: 17400, fullPayment: true });
  });
});

describe("chambre familiale sur devis (dès deux enfants)", () => {
  it("carte gardée même sans chambre à prix ; sélection par la clé « famille », sans prix", async () => {
    const { FAMILY_ROOM_KEY, findSelection: find, normalizeStayOptions: norm } = await import("./bookingLogic");
    const s = norm({ hotels: [{ hotelId: "h1", name: "A", options: [], familyRoom: true }, { hotelId: "h2", name: "B", options: [] }] });
    expect(s.hotels.map((h) => h.hotelId)).toEqual(["h1"]);
    expect(find(s, { hotelId: "h1", optionKey: FAMILY_ROOM_KEY })).toMatchObject({ option: { familyRoom: true, total: 0, rooms: [] } });
    expect(find(s, { hotelId: "h2", optionKey: FAMILY_ROOM_KEY })).toBeNull();
  });
});

describe("détail du prix (prix adulte, dès)", () => {
  it("prix adulte = plus bas prix par personne des chambres ; « dès » de la carte sur ce prix, sinon la moyenne", async () => {
    const { adultPrice, cheapestPerPerson: cheapest, mixedAdultPrices, normalizeStayOptions: norm } = await import("./bookingLogic");
    const s = norm({ hotels: [{ hotelId: "h1", name: "Grand Ons", options: [
      { key: "Double:1", perPerson: 6600, total: 26400, rooms: [{ type: "Double", qty: 1 }], breakdown: [
        { kind: "room", label: "Double", persons: 2, unit: 8000, total: 16000 },
        { kind: "child", label: "-5 Ans", persons: 2, unit: 5200, total: 10400 },
        { kind: "bizarre", label: "x", persons: 1, unit: 1, total: 1 },
      ] },
      { key: "Double:1|Single:1", perPerson: 9000, total: 27000, rooms: [], breakdown: [
        { kind: "room", label: "Double", persons: 1, unit: 8000, total: 8000 },
        { kind: "room", label: "Single", persons: 1, unit: 9850, total: 9850 },
      ] },
    ] }] });
    const [a, b] = s.hotels[0].options;
    expect(a.breakdown.map((x) => x.kind)).toEqual(["room", "child"]);
    expect(adultPrice(a)).toBe(8000);
    expect(mixedAdultPrices(a)).toBe(false);
    expect(mixedAdultPrices(b)).toBe(true);
    expect(cheapest(s.hotels[0])).toBe(8000);
    expect(cheapest({ options: [{ perPerson: 6600, breakdown: [] }] })).toBe(6600);
  });
});

describe("avantage enfant (badge gratuit / réduit)", () => {
  it("compte les enfants gratuits et la meilleure remise par rapport au prix adulte", async () => {
    const { childDeal } = await import("./bookingLogic");
    // Double + 1 lit enfant à tarif réduit, et un bébé gratuit.
    const reducedAndFree = { breakdown: [
      { kind: "room", label: "Double", persons: 2, unit: 8000, total: 16000 },
      { kind: "child", label: "-5 Ans", persons: 1, unit: 4800, total: 4800 }, // 40 % de remise
      { kind: "infant", label: "", persons: 1, unit: 0, total: 0 },
    ] };
    expect(childDeal(reducedAndFree)).toEqual({ free: 1, reduced: 1, pct: 40 });
    // Enfant « dans le lit des parents » gratuit (ligne free) : compté comme gratuit, pas réduit.
    const freeOnly = { breakdown: [
      { kind: "room", label: "Double", persons: 2, unit: 8000, total: 16000 },
      { kind: "free", label: "", persons: 1, unit: 0, total: 0 },
    ] };
    expect(childDeal(freeOnly)).toEqual({ free: 1, reduced: 0, pct: 0 });
    // Enfant au prix adulte (aucune remise) : ni gratuit ni réduit.
    const noDeal = { breakdown: [
      { kind: "room", label: "Double", persons: 1, unit: 8000, total: 8000 },
      { kind: "extraBed", label: "Triple", persons: 1, unit: 8000, total: 8000 },
    ] };
    expect(childDeal(noDeal)).toEqual({ free: 0, reduced: 0, pct: 0 });
    // Bébé payant (infant avec un prix) : pas gratuit.
    const paidInfant = { breakdown: [
      { kind: "room", label: "Double", persons: 2, unit: 8000, total: 16000 },
      { kind: "infant", label: "", persons: 1, unit: 1200, total: 1200 },
    ] };
    expect(childDeal(paidInfant)).toEqual({ free: 0, reduced: 0, pct: 0 });
  });
});

describe("tranches des enfants sur lit d'appoint (childBedBands)", () => {
  it("renvoie les colonnes enfant distinctes du détail, et rien sans tranche", async () => {
    const { childBedBands } = await import("./bookingLogic");
    const banded = { breakdown: [
      { kind: "room", label: "Double", persons: 1, unit: 8000, total: 8000 },
      { kind: "child", label: "-12 ans", persons: 1, unit: 6500, total: 6500 },
    ] };
    expect(childBedBands(banded)).toEqual(["-12 ans"]);
    // Lit d'appoint au prix de la chambre (kind extraBed, sans colonne) : aucune tranche.
    const roomPrice = { breakdown: [
      { kind: "room", label: "Triple", persons: 2, unit: 8000, total: 16000 },
      { kind: "extraBed", label: "Triple", persons: 1, unit: 8000, total: 8000 },
    ] };
    expect(childBedBands(roomPrice)).toEqual([]);
    expect(childBedBands({})).toEqual([]);
  });
});

describe("brouillon d'abandon (relance)", () => {
  it("corps du brouillon : voyage, groupe partiel, e-mail ; draftId optionnel", async () => {
    const { bookingDraftBody } = await import("./bookingLogic");
    const trip = bookingDraftBody({ kind: "trip", packageId: "p1", date: "2026-12-13", adults: 2, ages: [4, "", 9], selection: { hotelId: "h1", optionKey: "Double:1" }, contact: { name: " Sara ", email: " a@b.ma " } });
    expect(trip).toEqual({ packageId: "p1", date: "2026-12-13", children: [4, 9], adults: 2, hotelId: "h1", optionKey: "Double:1", contact: { name: "Sara", email: "a@b.ma" } });
    const draft2 = bookingDraftBody({ kind: "trip", draftId: "abc123", packageId: "p1", date: "", contact: { email: "x@y.ma" } });
    expect(draft2.draftId).toBe("abc123");
    const omra = bookingDraftBody({ kind: "omra", packageId: "o1", date: "2026-12-20", men: 1, women: 2, formulaId: "f1", contact: { email: "a@b.ma" } });
    expect(omra).toMatchObject({ men: 1, women: 2, formulaId: "f1" });
    expect(omra.hotelId).toBeUndefined();
  });
  it("optionCompare : moins cher + écart (façon Expedia)", async () => {
    const { optionCompare } = await import("./bookingLogic");
    const opts = [
      { key: "a", total: 22000 },
      { key: "b", total: 20970 },
      { key: "c", total: 24000 },
      { key: "fam", familyRoom: true, total: 0 },
    ];
    const cmp = optionCompare(opts);
    expect(cmp.cheapestKey).toBe("b");
    expect(cmp.delta).toEqual({ a: 1030, c: 3030 });
    // Une seule option chiffrée : pas de repère.
    expect(optionCompare([{ key: "a", total: 20000 }])).toEqual({ cheapestKey: null, delta: {} });
    expect(optionCompare([])).toEqual({ cheapestKey: null, delta: {} });
  });
  it("prereservationBody transmet draftId quand présent", async () => {
    const { prereservationBody } = await import("./bookingLogic");
    const base = { kind: "trip", packageId: "p1", date: "2026-12-13", adults: 2, ages: [], selection: { hotelId: "h1", optionKey: "Double:1" }, supplements: [], chosen: {}, paxTotal: 2, contact: { name: "Sara", phone: "+212661234567", email: "a@b.ma" } };
    expect(prereservationBody({ ...base, draftId: "draft123" }).draftId).toBe("draft123");
    expect("draftId" in prereservationBody(base)).toBe(false);
  });
});

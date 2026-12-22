import { describe, expect, it } from "vitest";
import { DEFAULT_AGENCY } from "../src/agency/agency";
import { expectSql } from "../src/booking/booking.repo";
import { clientDocumentTypes, roomsText } from "../src/booking/dossier";
import { dossierToken, dossierUrl, validDossierToken } from "../src/booking/dossier-link";
import { depositAmount, nextAction, reminderDue } from "../src/booking/lifecycle";
import { openingSchedule } from "../src/booking/opening-hours";
import { RESERVATION_PRIVATE_FIELDS } from "../src/collections/policies";
import { dossierLinkSecret } from "../src/config";
import { financeOf } from "../src/finance/schedule";
import { documentList } from "../src/mobile/documents.core";
import { stageOf } from "../src/mobile/stage";
import { ALWAYS_OPEN, file, prebook, setup } from "./booking.helpers";

const T0 = "2026-11-19T10:00:00Z";
const hoursAfter = (h: number, from = T0) => new Date(Date.parse(from) + h * 3_600_000).toISOString();

async function created(o: Parameters<typeof setup>[0] = {}, body: Record<string, unknown> = {}) {
  const env = setup(o);
  const out = await env.svc.create(prebook(body), null);
  return { ...env, id: out.id, out };
}
const token = (id: string) => dossierToken(id, "secret-de-test");

describe("lien du dossier (HMAC)", () => {
  it("jeton déterministe, propre à l'id et au secret ; comparaison stricte", () => {
    const id = "6a1f2b3c4d5e6f708192";
    const t = dossierToken(id, "s1");
    expect(t).toHaveLength(32);
    expect(validDossierToken(id, t, "s1")).toBe(true);
    expect(validDossierToken(id, t, "s2")).toBe(false);
    expect(validDossierToken("6a1f2b3c4d5e6f708193", t, "s1")).toBe(false);
    expect(validDossierToken(id, t.slice(0, 31), "s1")).toBe(false);
    expect(validDossierToken(id, undefined, "s1")).toBe(false);
    expect(validDossierToken("../etc", t, "s1")).toBe(false);
    expect(dossierUrl("https://site.test/", id, "s1")).toBe(`https://site.test/dossier/${id}?t=${t}`);
  });
  it("DOSSIER_LINK_SECRET obligatoire en production, valeur de développement ailleurs", () => {
    expect(() => dossierLinkSecret({ NODE_ENV: "production" })).toThrow("DOSSIER_LINK_SECRET");
    expect(dossierLinkSecret({ NODE_ENV: "production", DOSSIER_LINK_SECRET: " abc " })).toBe("abc");
    expect(dossierLinkSecret({})).toBe("dev-only-dossier-link-secret");
  });
});

describe("GET /v1/packages/:id/stay-options", () => {
  it("départ, groupe, cartes d'hôtel sans champ interne, compléments, acompte, pièces", async () => {
    const { svc } = setup();
    const out = await svc.stayOptions("p1", { date: "2026-12-13", adults: "2", children: "4" });
    expect(out).toMatchObject({
      packageId: "p1", kind: "trip", mode: "sejour",
      departure: { date: "2026-12-13", to: "2026-12-20", remaining: 6, supplement: 500, guaranteed: true, closed: false },
      pax: { adults: 2, children: [{ age: 4, band: "2–5 ans" }], infants: 0, total: 3 },
      supplements: [{ id: "s1", label: "Croisière", pricePerPerson: 300, mandatory: false }],
      deposit: { percent: 30 }, balanceDaysBeforeDeparture: 15, requiredDocuments: ["passport"],
    });
    // Barème d'annulation visible dès le choix (lignes lisibles de l'agence par défaut).
    expect(out.cancellation).toHaveLength(4);
    expect(out.cancellation[0]).toMatch(/Plus de 30 jours.*10 %/);
    expect(out.cancellation.at(-1)).toMatch(/aucun remboursement/);
    const h1 = out.hotels.find((h) => h.hotelId === "h1")!;
    expect(h1).toMatchObject({ photo: "https://media.test/h1.jpg", formula: "Confort" });
    expect(Object.keys(h1.options[0]).sort()).toEqual(["breakdown", "key", "onRequest", "perPerson", "rooms", "seasonSupplement", "total"]);
    // Détail du prix pour le récapitulatif : voyageurs au prix de la chambre (pas de champ interne).
    expect(h1.options[0].breakdown.every((b: { kind: string }) => ["room", "extraBed", "child", "infant", "free"].includes(b.kind))).toBe(true);
    // Dès deux enfants : la carte ne propose que la chambre familiale sur devis (aucune option chiffrée).
    const famille = await svc.stayOptions("p1", { date: "2026-12-13", adults: "2", children: "4,8" });
    expect(famille.hotels.find((h) => h.hotelId === "h1")).toMatchObject({ familyRoom: true, options: [] });
  });
  it("erreurs : voyage inconnu ou brouillon 404, départ fermé 409, date inconnue 400", async () => {
    const { svc } = setup();
    await expect(svc.stayOptions("nope", { date: "2026-12-13", adults: 2 })).rejects.toMatchObject({ status: 404 });
    await expect(svc.stayOptions("draft", { date: "2026-12-13", adults: 2 })).rejects.toMatchObject({ status: 404 });
    await expect(svc.stayOptions("p1", { date: "2026-12-20", adults: 2 })).rejects.toMatchObject({ status: 409, response: { type: "departure_closed" } });
    await expect(svc.stayOptions("p1", { date: "2026-12-14", adults: 2 })).rejects.toMatchObject({ status: 400, response: { type: "validation" } });
    await expect(svc.stayOptions("p1", { date: "2026-12-13", adults: 0 })).rejects.toMatchObject({ status: 400 });
  });
  it("Omra : pas de cartes d'hôtel, types de place de la formule et chambre entière", async () => {
    const { svc } = setup();
    const out = await svc.stayOptions("om1", { date: "2026-12-20", men: "1", women: "1", children: "7" });
    expect(out).toMatchObject({ kind: "omra", mode: "omra", hotels: [], pax: { men: 1, women: 1, children: [{ age: 7, band: "enfant" }], total: 3 }, requiredDocuments: ["passport", "photo", "vaccine"] });
    expect("omra" in out && out.omra).toMatchObject({ formulaId: "f1", wholeRoom: true, placeTypes: [{ type: "quad", pricePerPerson: 14700, available: 40, onRequest: false }, { type: "triple" }, { type: "double" }] });
  });
});

describe("relance d'abandon (brouillon → un e-mail)", () => {
  const draftBody = (over: Record<string, unknown> = {}) => ({
    packageId: "p1", date: "2026-12-13", adults: 2, children: [4], hotelId: "h1", optionKey: "Double:1",
    contact: { name: "Sara", email: "Sara@Example.ma" }, ...over,
  });

  it("enregistre un brouillon, relance une seule fois une fois le délai atteint", async () => {
    const { svc, repo, emails, advance } = setup();
    const { id, saved } = await svc.saveDraft(draftBody());
    expect(saved).toBe(true);
    expect(repo.draft(id!)).toMatchObject({ status: "pending", email: "sara@example.ma", packageId: "p1", prefill: { date: "2026-12-13", adults: 2, hotelId: "h1", ages: [4] } });

    // Avant le délai (2 h d'ouverture par défaut) : rien ne part.
    expect(await svc.runAbandonedRecovery()).toEqual([]);
    expect(emails.sendPrereservationAbandoned).not.toHaveBeenCalled();

    // Après le délai : un e-mail, avec le lien pour reprendre, puis plus rien.
    advance(3);
    const first = await svc.runAbandonedRecovery();
    expect(first).toEqual([{ id, action: "abandoned_recovery", done: true }]);
    expect(emails.sendPrereservationAbandoned).toHaveBeenCalledTimes(1);
    expect(emails.sendPrereservationAbandoned.mock.calls[0][0]).toMatchObject({
      to: "sara@example.ma", packageTitle: "Istanbul",
      recoverUrl: expect.stringContaining("/reserver/p1?"),
    });
    expect(emails.sendPrereservationAbandoned.mock.calls[0][0].recoverUrl).toContain("date=2026-12-13");
    expect(repo.draft(id!)).toMatchObject({ status: "emailed" });
    expect(await svc.runAbandonedRecovery()).toEqual([]);
    expect(emails.sendPrereservationAbandoned).toHaveBeenCalledTimes(1);
  });

  it("met à jour le même brouillon et ne relance pas après conversion", async () => {
    const { svc, repo, emails, advance } = setup();
    const { id } = await svc.saveDraft(draftBody());
    const again = await svc.saveDraft(draftBody({ draftId: id, adults: 3 }));
    expect(again.id).toBe(id);
    expect(repo.draft(id!)).toMatchObject({ prefill: { adults: 3 } });
    // La demande est envoyée (draftId) : le brouillon passe « converti ».
    await svc.create(prebook({ draftId: id }), null);
    expect(repo.draft(id!)).toMatchObject({ status: "converted" });
    advance(3);
    expect(await svc.runAbandonedRecovery()).toEqual([]);
    expect(emails.sendPrereservationAbandoned).not.toHaveBeenCalled();
  });

  it("relance désactivée : aucun brouillon enregistré, aucun envoi", async () => {
    const { svc, emails, advance } = setup({ agency: { abandonedRecovery: false } });
    expect(await svc.saveDraft(draftBody())).toEqual({ id: null, saved: false });
    advance(3);
    expect(await svc.runAbandonedRecovery()).toEqual([]);
    expect(emails.sendPrereservationAbandoned).not.toHaveBeenCalled();
  });

  it("e-mail invalide ou voyage inconnu : refusé", async () => {
    const { svc } = setup();
    await expect(svc.saveDraft(draftBody({ contact: { email: "pasunemail" } }))).rejects.toMatchObject({ status: 400 });
    await expect(svc.saveDraft(draftBody({ packageId: "inconnu" }))).rejects.toMatchObject({ status: 404 });
  });
});

describe("POST /v1/prereservations", () => {
  it("dossier pending / review, prix recalculé, chambres tenues, messages client et équipe", async () => {
    const { repo, id, out, sent, chat, audit, push } = await created();
    expect(out).toMatchObject({ ref: expect.stringMatching(/^FMT-/), accessUrl: `https://site.test/dossier/${id}?t=${token(id)}` });
    const d = repo.get(id);
    expect(d).toMatchObject({
      bookingFlow: "prereservation", bookingStep: "review", status: "pending", kind: "trip", totalPax: 2,
      totalEstimate: 2 * 10000 + 2 * 500 + 300, clientEstimate: 1, priceVerified: true,
      userEmail: "sara@example.ma", userName: "Sara Bennani", contactPhone: "+212661234567", userId: null,
      travelStart: "2026-12-13", dateFrom: "13/12", balanceDaysBeforeDeparture: 15, requiredDocuments: [{ kind: "passport" }],
      request: { hotelId: "h1", optionKey: "Double:1", onRequest: false }, reviewDueAt: hoursAfter(2),
      participants: [{ id: "t1", type: "adult", fullName: "Sara Bennani" }, { id: "t2", type: "adult" }],
    });
    expect(JSON.parse(String(d.hotels))).toEqual([{ hotelId: "h1", name: "Hôtel A", rooms: [{ type: "Double", qty: 1 }], subtotal: 20000, pax: 2 }]);
    expect(repo.locks).toEqual(["p1|2026-12-13"]);
    expect(sent()).toEqual(["prereservation_received", "prereservation_admin"]);
    expect(chat.recordConsent).toHaveBeenCalledWith("+212661234567", { utility: true }, "prereservation_form", expect.anything(), expect.anything());
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({ action: "create", documentId: id }));
    expect(push.notifyStaff).toHaveBeenCalledWith("reservation_new", expect.objectContaining({ reservationId: id }));
  });
  it("contingent bloquant épuisé par un premier dossier : 409 room_unavailable", async () => {
    const { svc } = await created();
    await expect(svc.create(prebook(), null)).rejects.toMatchObject({ status: 409, response: { type: "room_unavailable" } });
  });
  it("contingent non bloquant dépassé : accepté, « disponibilité à confirmer »", async () => {
    const { svc, repo } = await created({}, { hotelId: "h2" });
    const again = await svc.create(prebook({ hotelId: "h2" }), null);
    expect(repo.get(again.id)).toMatchObject({ onRequest: true });
  });
  it("capacité du départ en voyageurs : 409 departure_full", async () => {
    const { svc } = setup();
    await expect(svc.create(prebook({ adults: 7, optionKey: "Triple:2|Single:1" }), null)).rejects.toMatchObject({ status: 409, response: { type: "departure_full" } });
  });
  it("validation : e-mail, téléphone, combinaison, compléments", async () => {
    const { svc } = setup();
    const bad = async (b: Record<string, unknown>) => expect(svc.create(prebook(b), null)).rejects.toMatchObject({ status: 400, response: { type: "validation" } });
    await bad({ contact: { name: "Sara", phone: "+212661234567", email: "" } });
    await bad({ contact: { name: "Sara", phone: "abc", email: "s@x.ma" } });
    await bad({ optionKey: "Single:1" });
    await bad({ optionKey: "n'importe quoi" });
    await bad({ hotelId: "zz" });
    await bad({ supplements: [{ id: "s1", persons: 3 }] });
  });
  it("enfant de 6 ans (lit à partir de 5 ans) : Double + lit d'appoint, pas de Triple (décision du 20/12)", async () => {
    const { svc, repo } = setup();
    await expect(svc.create(prebook({ children: [6], optionKey: "Triple:1" }), null)).rejects.toMatchObject({ status: 400 });
    const out = await svc.create(prebook({ children: [6] }), null);
    expect(repo.get(out.id)).toMatchObject({ totalPax: 3, request: { optionKey: "Double:1" } });
    // Règle désactivée (0) : la colonne enfant décide, comme avant.
    const off = setup({ agency: { childBedFromAge: 0 } });
    const legacy = await off.svc.create(prebook({ children: [4] }), null);
    expect(off.repo.get(legacy.id)).toMatchObject({ totalPax: 3, request: { optionKey: "Double:1" } });
  });
  it("besoins de la famille enregistrés (clés connues) et repris dans l'historique", async () => {
    const { repo, id, audit } = await created({}, { children: [3], needs: { cot: true, adjacentRooms: false, familySuite: true, piscine: true } });
    expect(repo.get(id).needs).toEqual({ cot: true, familySuite: true });
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({ message: expect.stringContaining("lit bébé, suite familiale demandée") }));
    const plain = await created({ now: undefined }, { hotelId: "h2" });
    expect(plain.repo.get(plain.id)).not.toHaveProperty("needs");
  });
  it("client connecté avec le même e-mail : dossier rattaché à son compte", async () => {
    const { svc, repo } = setup();
    const out = await svc.create(prebook(), { id: "u1", email: "sara@example.ma", name: "Sara" } as never);
    expect(repo.get(out.id).userId).toBe("u1");
  });
  it("Omra par place : prix serveur, places et chambre entière enregistrées", async () => {
    const { svc, repo } = setup();
    const out = await svc.create(prebook({ packageId: "om1", date: "2026-12-20", adults: undefined, men: 1, women: 1, children: [7], formulaId: "f1", places: [{ type: "double", gender: "m", count: 1 }, { type: "double", gender: "f", count: 1 }], hotelId: undefined, optionKey: undefined, supplements: [] }), null);
    expect(repo.get(out.id)).toMatchObject({ kind: "omra", totalPax: 3, totalEstimate: 2 * 17200 + 9000, omraPlaces: [{ type: "double", gender: "m", count: 1 }, { type: "double", gender: "f", count: 1 }], wholeRoom: false, requiredDocuments: [{ kind: "passport" }, { kind: "photo" }, { kind: "vaccine", label: expect.any(String) }] });
  });
});

describe("dossier client : accès et vue", () => {
  it("par jeton, ou par session du même e-mail confirmé, ou par le compte qui l'a créé ; sinon 404", async () => {
    const { svc, repo, id } = await created();
    await expect(svc.view(id, token(id))).resolves.toMatchObject({ id, step: "review" });
    await expect(svc.view(id, "x".repeat(32))).rejects.toMatchObject({ status: 404 });
    await expect(svc.view(id, undefined, { id: "u9", email: "SARA@example.ma", email_verification: true } as never)).resolves.toMatchObject({ id });
    await expect(svc.view(id, undefined, { id: "u9", email: "autre@example.ma", email_verification: true } as never)).rejects.toMatchObject({ status: 404 });
    // Compte créé sur le site avec cet email, pas encore confirmé : rien sans le lien.
    await expect(svc.view(id, undefined, { id: "u9", email: "sara@example.ma", email_verification: false } as never)).rejects.toMatchObject({ status: 404 });
    // Dossier fait depuis ce compte : visible même avant confirmation.
    repo.get(id).userId = "u9";
    await expect(svc.view(id, undefined, { id: "u9", email: "sara@example.ma", email_verification: false } as never)).resolves.toMatchObject({ id });
  });
  it("jamais de champ privé ; montants, PDF, historique des envois", async () => {
    const { svc, repo, id } = await created();
    Object.assign(repo.get(id), { costs: [{ amount: 9999 }], internalNotes: "client difficile", assignedTo: "agent1", remindersSent: "[]", openedAt: "x", openedBy: "agent1" });
    const view = await svc.view(id, token(id));
    const json = JSON.stringify(view);
    for (const f of [...RESERVATION_PRIVATE_FIELDS, "client difficile", "9999"]) expect(json).not.toContain(f);
    expect(view.amounts).toMatchObject({ total: 21300, paid: 0, remaining: 21300 });
    expect(view.paymentInstructions).toBeNull();
    expect(view.documents.map((d) => d.type)).toEqual(["programme", "cgv"]);
    expect(view.documents[0].url).toBe(`https://api.test/v1/dossiers/${id}/documents/programme?t=${token(id)}`);
    expect(view.sends[0]).toMatchObject({ channel: "email", status: "sent" });
  });
});

describe("offre, alternative, acceptation", () => {
  const admin = { id: "agent1", name: "Nadia", roles: ["agent"], isAdmin: false, isStaff: true } as never;

  it("offre telle quelle : version 1, délai par défaut (2 h d'ouverture), e-mail avec PDF", async () => {
    const { svc, repo, id, sent } = await created();
    const out = await svc.offer(id, admin, { note: "Vue mer confirmée" });
    expect(out.offer).toMatchObject({ version: 1, alternative: false, acceptBy: hoursAfter(2), payHours: 28, note: "Vue mer confirmée", changes: [] });
    expect(repo.get(id).bookingStep).toBe("offer");
    expect(sent()).toContain("offer_sent");
    await expect(svc.offer(id, admin, {})).rejects.toMatchObject({ status: 409 });
  });
  it("chambre familiale sur devis : demande sans prix d'hébergement, l'offre porte le prix (version 1), puis parcours normal", async () => {
    const { svc, repo, id } = await created({}, { children: [6, 8], optionKey: "famille" });
    expect(repo.get(id)).toMatchObject({ familyRoom: true, totalEstimate: 300, request: { optionKey: "famille", familyRoom: true, rooms: [{ type: "Chambre familiale", qty: 1 }] } });
    expect(JSON.parse(repo.get(id).hotels as string)).toEqual([{ hotelId: "h1", name: "Hôtel A", rooms: [{ type: "Chambre familiale", qty: 1 }], subtotal: 0, pax: 4 }]);
    expect((await svc.view(id, token(id))).amounts).toMatchObject({ onQuote: true });
    await expect(svc.offer(id, admin, {})).rejects.toMatchObject({ status: 400 });
    const out = await svc.offer(id, admin, { total: 40000 });
    expect(out.offer).toMatchObject({ version: 1, alternative: false, total: 40000, changes: [] });
    expect(repo.get(id).totalEstimate).toBe(40000);
    expect((await svc.view(id, token(id))).amounts).toMatchObject({ onQuote: false, total: 40000 });
  });
  it("chambre familiale : pas avec un seul enfant", async () => {
    const { svc } = setup();
    await expect(svc.create(prebook({ children: [6], optionKey: "famille" }), null)).rejects.toMatchObject({ status: 400 });
  });
  it("option fournisseur plus proche : c'est elle qui fixe l'échéance", async () => {
    const { svc, id } = await created();
    const out = await svc.offer(id, admin, { acceptHours: 10, supplierOptionUntil: hoursAfter(1) });
    expect(out.offer.acceptBy).toBe(hoursAfter(1));
  });
  it("alternative : autres chambres, prix recalculé, version 2 et écarts listés ; le client accepte CETTE version", async () => {
    const { svc, repo, id, advance } = await created();
    const out = await svc.offer(id, admin, { rooms: [{ type: "Single", qty: 2 }] });
    expect(out.offer).toMatchObject({ version: 2, alternative: true, total: 2 * 13000 + 2 * 500 + 300 });
    expect(out.offer.changes.join(" ")).toContain("1 × Double → 2 × Single");
    expect(repo.get(id).totalEstimate).toBe(27300);
    await expect(svc.accept(id, token(id), null, { offerVersion: 1 })).rejects.toMatchObject({ status: 409, response: { type: "offer_changed" } });
    advance(1);
    const view = await svc.accept(id, token(id), null, { offerVersion: 2 });
    expect(view).toMatchObject({ step: "payment", offer: { acceptedVersion: 2 }, paymentInstructions: expect.stringContaining("référence") });
    expect(repo.get(id)).toMatchObject({ paymentDueAt: hoursAfter(29), clientValidatedAt: hoursAfter(1) });
  });
  it("prix fixé par l'équipe", async () => {
    const { svc, repo, id } = await created();
    await svc.offer(id, admin, { total: 20000 });
    expect(repo.get(id)).toMatchObject({ totalEstimate: 20000, offer: { version: 2, changes: ["Prix total : 21300 DH → 20000 DH"] } });
  });
  it("acceptation hors délai : 409 offer_expired ; double clic : sans effet", async () => {
    const { svc, id, advance, sent } = await created();
    await svc.offer(id, admin, {});
    await svc.accept(id, token(id), null, { offerVersion: 1 });
    await svc.accept(id, token(id), null, { offerVersion: 1 });
    expect(sent().filter((t) => t === "offer_accepted")).toHaveLength(1);
    const other = await created();
    await other.svc.offer(other.id, admin, {});
    other.advance(3);
    await expect(other.svc.accept(other.id, token(other.id), null, { offerVersion: 1 })).rejects.toMatchObject({ status: 409, response: { type: "offer_expired" } });
    advance(0);
  });
  it("refus de l'équipe : annulé, motif declined, chambres libérées", async () => {
    const { svc, repo, id, sent } = await created();
    await svc.decline(id, admin, { reason: "Hôtel complet" });
    expect(repo.get(id)).toMatchObject({ status: "cancelled", bookingStep: null, cancellation: { reason: "declined", note: "Hôtel complet" } });
    expect(sent()).toContain("prereservation_declined");
    await expect(svc.create(prebook(), null)).resolves.toMatchObject({ id: expect.any(String) });
  });
});

describe("paiement : reçu du client, refus du reçu", () => {
  const agent = { id: "compta1", name: "Compta", roles: ["accounting"], isAdmin: false, isStaff: true } as never;
  async function inPayment() {
    const env = await created();
    await env.svc.offer(env.id, agent, {});
    await env.svc.accept(env.id, token(env.id), null, { offerVersion: 1 });
    return env;
  }
  it("reçu déposé : bucket privé, étape payment_review, e-mail et alerte équipe", async () => {
    const { svc, repo, id, storage, push, sent } = await inPayment();
    const view = await svc.uploadProof(id, token(id), null, file(), { amount: "6390", method: "transfer" });
    expect(storage.putPrivate).toHaveBeenCalledTimes(1);
    expect(view).toMatchObject({ step: "payment_review", paymentProofs: [{ amount: 6390, method: "transfer", status: "pending" }] });
    expect(repo.get(id).bookingStep).toBe("payment_review");
    expect(sent()).toContain("payment_proof_received");
    expect(push.notifyStaff).toHaveBeenCalledWith("payment_proof_received", expect.objectContaining({ reservationId: id }));
  });
  it("fichier refusé (type, taille) ; dépôt hors étape refusé", async () => {
    const { svc, id } = await inPayment();
    await expect(svc.uploadProof(id, token(id), null, file("image/svg+xml"), {})).rejects.toMatchObject({ status: 400 });
    await expect(svc.uploadProof(id, token(id), null, file("application/pdf", 11 * 1024 * 1024), {})).rejects.toMatchObject({ status: 400 });
    const fresh = await created();
    await expect(fresh.svc.uploadProof(fresh.id, token(fresh.id), null, file(), {})).rejects.toMatchObject({ status: 409 });
  });
  it("reçu refusé : retour à payment avec une nouvelle échéance, client prévenu", async () => {
    const { svc, repo, id, advance, sent } = await inPayment();
    await svc.uploadProof(id, token(id), null, file(), {});
    advance(5);
    const proofId = (repo.get(id).paymentProofs as { id: string }[])[0].id;
    const out = await svc.rejectProof(id, proofId, agent, { reason: "Illisible", payHours: 4 });
    expect(out).toEqual({ step: "payment", paymentDueAt: hoursAfter(9) });
    expect(repo.get(id)).toMatchObject({ bookingStep: "payment", paymentProofs: [{ status: "rejected", reason: "Illisible" }] });
    expect(sent()).toContain("payment_proof_rejected");
    await expect(svc.rejectProof(id, proofId, agent, { reason: "x" })).rejects.toMatchObject({ status: 409 });
  });
});

describe("tâche de fond (idempotente)", () => {
  const agent = { id: "agent1", name: "Nadia", roles: ["agent"], isAdmin: false, isStaff: true } as never;

  it("alerte équipe après le délai d'étude, puis chaque jour ; jamais de libération automatique", async () => {
    const { svc, repo, id, advance, sent, push } = await created();
    expect((await svc.runLifecycle()).count).toBe(0);
    advance(2);
    expect((await svc.runLifecycle()).report).toEqual([{ id, action: "review_overdue", done: true }]);
    expect((await svc.runLifecycle()).count).toBe(0);
    expect(sent().filter((t) => t === "review_overdue")).toHaveLength(1);
    expect(push.notifyStaff).toHaveBeenCalledWith("prereservation_overdue", expect.objectContaining({ reservationId: id }));
    advance(23);
    expect((await svc.runLifecycle()).count).toBe(0);
    advance(1);
    expect((await svc.runLifecycle()).report).toEqual([{ id, action: "review_overdue", done: true }]);
    expect(sent().filter((t) => t === "review_overdue")).toHaveLength(2);
    advance(24 * 10);
    await svc.runLifecycle();
    // Dix jours plus tard : toujours à l'étude, places toujours tenues.
    expect(repo.get(id)).toMatchObject({ status: "pending", bookingStep: "review", reviewAlertCount: 3 });
  });

  it("offre : rappel à mi-délai, puis 30 min avant, puis expiration (chambres libérées)", async () => {
    const { svc, repo, id, advance, sent } = await created();
    await svc.offer(id, agent, { acceptHours: 4 });
    advance(1);
    expect((await svc.runLifecycle()).count).toBe(0);
    advance(1);
    await svc.runLifecycle();
    await svc.runLifecycle();
    expect(sent().filter((t) => t === "offer_reminder")).toHaveLength(1);
    advance(1.6);
    await svc.runLifecycle();
    expect(sent().filter((t) => t === "offer_reminder")).toHaveLength(2);
    advance(0.5);
    await svc.runLifecycle();
    await svc.runLifecycle();
    expect(repo.get(id)).toMatchObject({ status: "cancelled", cancellation: { reason: "offer_expired" } });
    expect(sent().filter((t) => t === "prereservation_expired")).toHaveLength(1);
    await expect(svc.create(prebook(), null)).resolves.toBeTruthy();
  });

  it("acompte atteint (paiement enregistré par l'équipe) : confirmé, confirmation finale et pièces demandées", async () => {
    const { svc, repo, id, sent } = await created();
    await svc.offer(id, agent, {});
    await svc.accept(id, token(id), null, { offerVersion: 1 });
    await svc.uploadProof(id, token(id), null, file(), {});
    const deposit = depositAmount(repo.get(id), new Date(), DEFAULT_AGENCY);
    expect(deposit).toBe(Math.round(21300 * 0.3));
    Object.assign(repo.get(id), { payments: JSON.stringify([{ id: "pay1", amount: deposit, date: "2026-11-19", method: "transfer" }]) });
    await svc.runLifecycle();
    await svc.runLifecycle();
    expect(repo.get(id)).toMatchObject({ status: "confirmed", bookingStep: null, confirmedAt: expect.any(String), paymentProofs: [{ status: "accepted" }] });
    expect(sent().filter((t) => t === "reservation_confirmed" || t === "documents_request")).toEqual(["reservation_confirmed", "documents_request"]);
  });

  it("paiement : expiration sans reçu ; « paiement à vérifier » n'expire jamais", async () => {
    const a = await created();
    await a.svc.offer(a.id, agent, {});
    await a.svc.accept(a.id, token(a.id), null, { offerVersion: 1 });
    a.advance(15);
    await a.svc.runLifecycle();
    a.advance(14);
    await a.svc.runLifecycle();
    expect(a.repo.get(a.id)).toMatchObject({ status: "cancelled", cancellation: { reason: "payment_expired" } });
    expect(a.sent()).toContain("payment_reminder_deadline");

    const b = await created();
    await b.svc.offer(b.id, agent, {});
    await b.svc.accept(b.id, token(b.id), null, { offerVersion: 1 });
    await b.svc.uploadProof(b.id, token(b.id), null, file(), {});
    b.advance(500);
    await b.svc.runLifecycle();
    expect(b.repo.get(b.id)).toMatchObject({ status: "pending", bookingStep: "payment_review" });
  });

  it("confirmé à la main dans le dashboard : étape close, pièces demandées une fois", async () => {
    const { svc, repo, id, sent } = await created();
    repo.get(id).status = "confirmed";
    await svc.runLifecycle();
    await svc.runLifecycle();
    expect(repo.get(id)).toMatchObject({ bookingStep: null, confirmedAt: expect.any(String) });
    expect(sent().filter((t) => t === "documents_request")).toHaveLength(1);
  });

  it("pièces manquantes : relance hebdomadaire, arrêtée à J-x", async () => {
    const { svc, repo, id, advance, sent } = await created({ now: "2026-11-01T10:00:00Z" });
    Object.assign(repo.get(id), { status: "confirmed", bookingStep: null, confirmedAt: "2026-11-01T10:00:00Z" });
    advance(24 * 6);
    await svc.runLifecycle();
    expect(sent()).not.toContain("documents_reminder");
    advance(24);
    await svc.runLifecycle();
    await svc.runLifecycle();
    expect(sent().filter((t) => t === "documents_reminder")).toHaveLength(1);
    advance(24 * 7);
    await svc.runLifecycle();
    expect(sent().filter((t) => t === "documents_reminder")).toHaveLength(2);
    // 29/11 : départ le 13/12, solde J-15 passé → plus de relance.
    advance(24 * 14);
    await svc.runLifecycle();
    expect(sent().filter((t) => t === "documents_reminder")).toHaveLength(2);
  });
});

describe("attribution de la pré-réservation", () => {
  it("conversation WhatsApp d'origine et devis de l'app gardés ; identifiants inconnus ou mal formés ignorés", async () => {
    const { repo, id, chat } = await created({}, { conversationId: "conv12345678", quoteId: "quote1234567" });
    expect(repo.get(id)).toMatchObject({ source: "whatsapp", conversationId: "conv12345678", quoteId: "quote1234567" });
    expect(chat.updateConversation).toHaveBeenCalledWith("conv12345678", { reservation_id: id });
    const other = await created({}, { conversationId: "inconnue12345", quoteId: "x; DROP" });
    expect(other.repo.get(other.id).source).toBeUndefined();
    expect(other.repo.get(other.id).quoteId).toBeUndefined();
  });
});

describe("annulation par le client", () => {
  it("tant que rien n'est payé : chambres libérées, journal, équipe prévenue ; pas après un reçu", async () => {
    const { svc, repo, id, audit } = await created();
    const view = await svc.cancelByClient(id, token(id), null, { reason: "Changement de dates" });
    expect(view.cancellation).toMatchObject({ reason: "client_cancelled" });
    expect(repo.get(id)).toMatchObject({ status: "cancelled", bookingStep: null });
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({ documentId: id, message: expect.stringContaining("annulée par le client") }));
    // Rejouée : sans effet ni erreur.
    await expect(svc.cancelByClient(id, token(id), null, {})).resolves.toMatchObject({ cancellation: { reason: "client_cancelled" } });

    const other = await created();
    Object.assign(other.repo.get(other.id), { bookingStep: "payment_review" });
    await expect(other.svc.cancelByClient(other.id, token(other.id), null, {})).rejects.toMatchObject({ status: 409 });
    await expect(other.svc.cancelByClient(other.id, "jeton-faux", null, {})).rejects.toMatchObject({ status: 404 });
  });
});

describe("voyageurs et pièces après confirmation", () => {
  async function confirmed() {
    const env = await created();
    Object.assign(env.repo.get(env.id), { status: "confirmed", bookingStep: null, confirmedAt: T0 });
    return env;
  }
  it("identité : seulement après confirmation, numéros masqués, jamais au journal", async () => {
    const before = await created();
    await expect(before.svc.updateTraveler(before.id, "t1", token(before.id), null, { fullName: "Sara Bennani" })).rejects.toMatchObject({ status: 409 });
    const { svc, id, audit } = await confirmed();
    const t = await svc.updateTraveler(id, "t2", token(id), null, { civility: "M.", fullName: "Karim Bennani", birthDate: "1985-04-02", nationality: "Marocaine", passportNumber: "ab 1234567", passportExpiry: "2031-01-01" });
    expect(t).toMatchObject({ id: "t2", civility: "M.", fullName: "Karim Bennani", passportNumber: "••••••567", passportExpiry: "2031-01-01" });
    expect(JSON.stringify(audit.record.mock.calls)).not.toContain("AB1234567");
    await expect(svc.updateTraveler(id, "t2", token(id), null, { passportExpiry: "2026-12-25" })).rejects.toMatchObject({ status: 400, response: { type: "passport_expiry" } });
    await expect(svc.updateTraveler(id, "t2", token(id), null, { birthDate: "02/04/1985" })).rejects.toMatchObject({ status: 400 });
    await expect(svc.updateTraveler(id, "t9", token(id), null, {})).rejects.toMatchObject({ status: 404 });
  });
  it("pièce déposée : bucket privé, pièce jointe <type>:<voyageur>, type exigé seulement, audité", async () => {
    const { svc, repo, id, storage, audit } = await confirmed();
    const t = await svc.uploadDocument(id, "t1", token(id), null, file("application/pdf"), "passport");
    expect(t.documents).toEqual([expect.objectContaining({ kind: "passport", received: true })]);
    expect(storage.putPrivate).toHaveBeenCalled();
    expect((repo.get(id).attachments as { key: string; by: string }[])[0]).toMatchObject({ key: "passport:t1", by: "client" });
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({ action: "document", documentId: id }));
    await expect(svc.uploadDocument(id, "t1", token(id), null, file(), "vaccine")).rejects.toMatchObject({ status: 400 });
    // App mobile : la liste des documents suit les pièces exigées du dossier.
    expect(documentList(repo.get(id)).filter((x) => x.family === "client").map((x) => [x.key, x.status])).toEqual([["passport:t1", "received"], ["passport:t2", "expected"]]);
  });
  it("deux pièces déposées en même temps (deux voyageurs) : les deux sont gardées", async () => {
    const { svc, repo, id } = await confirmed();
    await Promise.all([
      svc.uploadDocument(id, "t1", token(id), null, file("application/pdf"), "passport"),
      svc.uploadDocument(id, "t2", token(id), null, file("application/pdf"), "passport"),
    ]);
    expect((repo.get(id).attachments as { key: string }[]).map((a) => a.key).sort()).toEqual(["passport:t1", "passport:t2"]);
  });
});

describe("renvoyer un message", () => {
  const agent = { id: "agent1", name: "Nadia", roles: ["agent"], isAdmin: false, isStaff: true } as never;
  it("selon l'état du dossier ; renvoi WhatsApp non dédoublonné", async () => {
    const { svc, id, emails } = await created();
    await expect(svc.resend(id, agent, { trigger: "offer_sent" })).rejects.toMatchObject({ status: 409 });
    await expect(svc.resend(id, agent, { trigger: "nope" })).rejects.toMatchObject({ status: 400 });
    await svc.resend(id, agent, { trigger: "prereservation_received" });
    expect(emails.sendForReservation.mock.calls.at(-1)?.[2]).toMatchObject({ message_key: expect.stringMatching(/^resend:/), dossier_url: expect.stringContaining(id) });
  });
});

describe("règles pures", () => {
  it("rappels : 30 min avant, mi-délai seulement s'il est distinct", () => {
    expect(reminderDue(120, 90, { half: false, last: false })).toBeNull();
    expect(reminderDue(120, 60, { half: false, last: false })).toBe("half");
    expect(reminderDue(120, 60, { half: true, last: false })).toBeNull();
    expect(reminderDue(120, 30, { half: false, last: false })).toBe("last");
    expect(reminderDue(50, 25, { half: false, last: false })).toBe("last");
    expect(reminderDue(50, 26, { half: false, last: false })).toBe("last");
    expect(reminderDue(120, 0, { half: false, last: false })).toBeNull();
  });
  it("anciens dossiers (sans bookingStep) : jamais touchés par la tâche", () => {
    const ctx = { now: new Date(), agency: DEFAULT_AGENCY, schedule: openingSchedule(ALWAYS_OPEN as never, []), missingDocuments: 3 };
    expect(nextAction({ status: "pending", reviewDueAt: "2020-01-01" }, new Date(), ctx)).toBeNull();
    expect(nextAction({ status: "confirmed", confirmedAt: "2020-01-01" }, new Date(), ctx)).toBeNull();
  });
  it("app mobile : les sous-étapes restent « réservé »", () => {
    for (const step of ["review", "offer", "payment", "payment_review"]) {
      expect(stageOf({ kind: "reservation", status: "pending", total: 1000, paid: 0, today: "2026-11-19", travelStart: "2026-12-13", travelEnd: "2026-12-20", ...{ bookingStep: step } })).toBe("reserved");
    }
  });
  it("échéancier : acompte dû à l'échéance de paiement, solde J-x du dossier", () => {
    const f = financeOf({ totalEstimate: 10000, travelStart: "2027-03-01", paymentDueAt: "2026-11-21T09:00:00Z", balanceDaysBeforeDeparture: 20 }, new Date("2026-11-19T10:00:00Z"), DEFAULT_AGENCY, "2026-11-19");
    expect(f.installments.map((i) => [i.id, i.dueDate, i.amount])).toEqual([["deposit", "2026-11-21", 3000], ["balance", "2027-02-09", 7000]]);
    const legacy = financeOf({ totalEstimate: 10000, travelStart: "2027-03-01" }, new Date("2026-11-19T10:00:00Z"), DEFAULT_AGENCY, "2026-11-19");
    expect(legacy.installments.map((i) => i.dueDate)).toEqual(["2026-11-22", "2027-02-14"]);
  });
  it("avant l'acceptation : rien n'est en retard, pas de date côté client (encours, relances, app)", () => {
    const flow = { bookingFlow: "prereservation", status: "pending", bookingStep: "review", totalEstimate: 10000, travelStart: "2027-03-01", balanceDaysBeforeDeparture: 15 };
    // Dix jours après la demande, toujours à l'étude : l'acompte « création + 3 j » n'est pas en retard.
    const f = financeOf(flow, new Date("2026-11-19T10:00:00Z"), DEFAULT_AGENCY, "2026-11-29");
    expect(f.overdue).toBe(0);
    expect(f.installments[0]).toMatchObject({ id: "deposit", status: "upcoming", awaitingAcceptance: true, label: expect.stringContaining("après acceptation") });
    // Ancien dossier en attente : comportement inchangé (en retard après le délai d'acompte).
    expect(financeOf({ status: "pending", totalEstimate: 10000, travelStart: "2027-03-01" }, new Date("2026-11-19T10:00:00Z"), DEFAULT_AGENCY, "2026-11-29").overdue).toBe(3000);
    // Offre acceptée : l'échéance réelle s'applique.
    const accepted = financeOf({ ...flow, bookingStep: "payment", paymentDueAt: "2026-11-21T09:00:00Z" }, new Date("2026-11-19T10:00:00Z"), DEFAULT_AGENCY, "2026-11-29");
    expect(accepted.installments[0]).toMatchObject({ dueDate: "2026-11-21", status: "overdue" });
    expect(accepted.installments[0].awaitingAcceptance).toBeUndefined();
  });
  it("chambres affichées au client : choisies (« 1 × Double »), pas les lignes de prix par personne", () => {
    const d = { hotels: [{ name: "The Marmaray", rooms: [{ type: "DBL / pers.", qty: 2 }] }], request: { hotelName: "The Marmaray", rooms: [{ type: "DBL / pers.", qty: 1, capacity: 2, label: "Double" }] } };
    expect(roomsText(d)).toBe("The Marmaray : 1 × Double");
    // Ancien dossier : lignes telles quelles.
    expect(roomsText({ hotels: d.hotels })).toBe("The Marmaray : 2 × DBL / pers.");
  });
  it("documents du dossier selon l'étape (pas de facture avant l'acceptation)", () => {
    const at = (status: string, bookingStep: string | null, extra = {}) => clientDocumentTypes({ status, bookingStep, ...extra });
    expect(at("pending", "review")).toEqual(["programme", "cgv"]);
    expect(at("pending", "offer")).toEqual(["programme", "cgv", "reservation", "echeancier"]);
    expect(at("pending", "payment")).toEqual(["programme", "cgv", "reservation", "echeancier", "facture"]);
    expect(at("pending", "payment_review")).toContain("facture");
    expect(at("confirmed", null)).toEqual(["programme", "cgv", "reservation", "echeancier", "facture", "contrat"]);
    expect(at("paid", null)).toContain("voucher");
    expect(at("cancelled", null)).toEqual(["programme", "cgv"]);
    expect(at("cancelled", null, { offer: { version: 1 } })).toEqual(["programme", "cgv", "reservation"]);
  });
  it("transitions SQL : étape attendue, clé absente, champ inchangé", () => {
    const { sql, params } = expectSql({ status: "pending", steps: ["offer", null], absent: { field: "deadlineReminders", key: "k" }, same: { field: "reviewAlertedAt", value: null } }, 3);
    expect(sql).toBe("coalesce(data->>'status', 'pending') = $3 AND coalesce(data->>'bookingStep', '') = ANY($4::text[]) AND NOT coalesce((data->$5) ? $6, false) AND data->>$7 IS NOT DISTINCT FROM $8::text");
    expect(params).toEqual(["pending", ["offer", ""], "deadlineReminders", "k", "reviewAlertedAt", null]);
  });
});

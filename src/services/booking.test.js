import { afterEach, describe, it, expect, vi } from "vitest";
import { API_URL } from "./api";
import {
  acceptOffer,
  accessPath,
  cancelDossier,
  createPrereservation,
  declinePrereservation,
  getDossier,
  getStayOptions,
  rejectPaymentProof,
  resendBookingEmail,
  saveTraveler,
  sendOffer,
  uploadPaymentProof,
  uploadTravelerDocument,
} from "./booking";

const ok = (body, status = 200) => vi.fn(async () => new Response(JSON.stringify(body), { status }));
const url = (fetch, i) => String(fetch.mock.calls[i][0]);
const json = (fetch, i) => JSON.parse(fetch.mock.calls[i][1].body);

describe("client API du parcours de réservation", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("stay-options voyage : âges des enfants en liste", async () => {
    const fetch = ok({ packageId: "p1", hotels: [{ hotelId: "h1", options: [{ key: "Double:1", total: 100, onRequest: true }] }, { hotelId: "h2", options: [] }] });
    vi.stubGlobal("fetch", fetch);
    const s = await getStayOptions("p 1", { kind: "trip", date: "2026-12-13", adults: 2, ages: [4, 9] });
    expect(url(fetch, 0)).toBe(`${API_URL}/v1/packages/p%201/stay-options?date=2026-12-13&children=4%2C9&adults=2`);
    expect(s.hotels).toHaveLength(1);
    expect(s.hotels[0].options[0].onRequest).toBe(true);
  });

  it("stay-options Omra : hommes, femmes, formule", async () => {
    const fetch = ok({ kind: "omra", omra: { placeTypes: [{ type: "quad", pricePerPerson: 15000 }], wholeRoom: true } });
    vi.stubGlobal("fetch", fetch);
    const s = await getStayOptions("o1", { kind: "omra", date: "2026-12-01", men: 1, women: 2, ages: [], formulaId: "f1" });
    expect(url(fetch, 0)).toBe(`${API_URL}/v1/packages/o1/stay-options?date=2026-12-01&men=1&women=2&formulaId=f1`);
    expect(s.omra).toEqual({ placeTypes: [{ type: "quad", pricePerPerson: 15000, available: null, onRequest: false }], wholeRoom: true });
  });

  it("pré-réservation : POST JSON, erreurs typées", async () => {
    vi.stubGlobal("fetch", ok({ id: "r1", ref: "FMT-1", accessUrl: "https://site/dossier/r1?t=abc" }, 201));
    expect(await createPrereservation({ packageId: "p1" })).toEqual({ id: "r1", ref: "FMT-1", accessUrl: "https://site/dossier/r1?t=abc" });
    vi.stubGlobal("fetch", ok({ message: "Plus de chambre", code: 409, type: "room_unavailable" }, 409));
    await expect(createPrereservation({})).rejects.toMatchObject({ code: 409, type: "room_unavailable" });
  });

  it("dossier : jeton en query, acceptation versionnée, voyageur, pièces et reçu en multipart", async () => {
    const fetch = ok({ id: "r1", status: "pending", bookingStep: "payment_review" });
    vi.stubGlobal("fetch", fetch);
    const d = await getDossier("r1", "tok");
    expect(d.bookingStep).toBe("payment_review");
    expect(url(fetch, 0)).toBe(`${API_URL}/v1/dossiers/r1?t=tok`);

    await acceptOffer("r1", "tok", 2);
    expect(url(fetch, 1)).toBe(`${API_URL}/v1/dossiers/r1/accept?t=tok`);
    expect(json(fetch, 1)).toEqual({ offerVersion: 2 });

    await saveTraveler("r1", "t1", null, { fullName: "A" });
    expect(url(fetch, 2)).toBe(`${API_URL}/v1/dossiers/r1/travelers/t1`);
    expect(fetch.mock.calls[2][1].method).toBe("PUT");

    const file = new Blob(["x"], { type: "application/pdf" });
    await uploadTravelerDocument("r1", "t1", "tok", { file, kind: "vaccine" });
    expect(url(fetch, 3)).toBe(`${API_URL}/v1/dossiers/r1/travelers/t1/documents?t=tok`);
    expect(fetch.mock.calls[3][1].body.get("kind")).toBe("vaccine");
    expect(fetch.mock.calls[3][1].headers["Content-Type"]).toBeUndefined();

    await uploadPaymentProof("r1", "tok", { file, amount: 9000, method: "" });
    expect(url(fetch, 4)).toBe(`${API_URL}/v1/dossiers/r1/payment-proofs?t=tok`);
    const form = fetch.mock.calls[4][1].body;
    expect(form.get("amount")).toBe("9000");
    expect(form.has("method")).toBe(false);

    await cancelDossier("r1", "tok", "Changement de dates");
    expect(url(fetch, 5)).toBe(`${API_URL}/v1/dossiers/r1/cancel?t=tok`);
    expect(fetch.mock.calls[5][1].method).toBe("POST");
    expect(json(fetch, 5)).toEqual({ reason: "Changement de dates" });
    await cancelDossier("r1", "tok", "");
    expect(json(fetch, 6)).toEqual({});
  });

  it("équipe : offre telle quelle ou alternative, refus, reçu refusé, renvoi", async () => {
    const fetch = ok({});
    vi.stubGlobal("fetch", fetch);
    await sendOffer("r1", { acceptHours: 3, payHours: "", note: " ok " });
    expect(url(fetch, 0)).toBe(`${API_URL}/v1/reservations/r1/offer`);
    expect(json(fetch, 0)).toEqual({ acceptHours: 3, note: "ok" });
    await sendOffer("r1", { rooms: [{ type: "Triple", qty: "1" }, { type: "", qty: 1 }], hotelId: "h2", total: "31000", supplierOptionUntil: "2026-11-21T12:00:00+00:00" });
    expect(json(fetch, 1)).toEqual({ rooms: [{ type: "Triple", qty: 1 }], hotelId: "h2", total: 31000, supplierOptionUntil: "2026-11-21T12:00:00+00:00" });
    await declinePrereservation("r1", " Complet ");
    expect(json(fetch, 2)).toEqual({ reason: "Complet" });
    await rejectPaymentProof("r1", "pp1", { reason: "Illisible", payHours: 4 });
    expect(url(fetch, 3)).toBe(`${API_URL}/v1/reservations/r1/payment-proofs/pp1/reject`);
    expect(json(fetch, 3)).toEqual({ reason: "Illisible", payHours: 4 });
    await resendBookingEmail("r1", "offer_sent");
    expect(json(fetch, 4)).toEqual({ trigger: "offer_sent" });
  });

  it("accessUrl → chemin du site", () => {
    expect(accessPath("https://followmetravel.ma/dossier/r1?t=abc", "r1")).toBe("/dossier/r1?t=abc");
    expect(accessPath("", "r1")).toBe("/dossier/r1");
    expect(accessPath(undefined)).toBe("/profil");
  });
});

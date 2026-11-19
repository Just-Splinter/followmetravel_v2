import { afterEach, describe, it, expect, vi } from "vitest";
import { API_URL } from "./api";
import {
  acceptOffer,
  accessPath,
  createPrereservation,
  declinePrereservation,
  getDossier,
  getStayOptions,
  resendBookingEmail,
  saveTraveler,
  sendOffer,
  uploadTravelerDocument,
} from "./booking";

const ok = (body, status = 200) => vi.fn(async () => new Response(JSON.stringify(body), { status }));

describe("client API du parcours de réservation", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("stay-options : query du contrat, réponse normalisée", async () => {
    const fetch = ok({ packageId: "p1", hotels: [{ hotelId: "h1", options: [{ key: "Double:1", total: 100 }] }, { hotelId: "h2", options: [] }] });
    vi.stubGlobal("fetch", fetch);
    const s = await getStayOptions("p 1", { date: "2026-12-13", adults: 2, children: 1 });
    expect(String(fetch.mock.calls[0][0])).toBe(`${API_URL}/v1/packages/p%201/stay-options?date=2026-12-13&adults=2&children=1`);
    expect(s.hotels).toHaveLength(1);
  });

  it("pré-réservation : POST JSON, erreurs typées", async () => {
    vi.stubGlobal("fetch", ok({ id: "r1", ref: "FMT-1", accessUrl: "https://site/dossier/r1?t=abc" }, 201));
    expect(await createPrereservation({ packageId: "p1" })).toEqual({ id: "r1", ref: "FMT-1", accessUrl: "https://site/dossier/r1?t=abc" });
    vi.stubGlobal("fetch", ok({ message: "Plus de chambre", code: 409, type: "room_unavailable" }, 409));
    await expect(createPrereservation({})).rejects.toMatchObject({ code: 409, type: "room_unavailable" });
  });

  it("dossier : jeton en query, accept, voyageur, pièce multipart", async () => {
    const fetch = ok({ id: "r1", status: "pending", bookingStep: "offer" });
    vi.stubGlobal("fetch", fetch);
    const d = await getDossier("r1", "tok");
    expect(d.bookingStep).toBe("offer");
    expect(String(fetch.mock.calls[0][0])).toBe(`${API_URL}/v1/dossiers/r1?t=tok`);

    await acceptOffer("r1", "tok");
    expect(String(fetch.mock.calls[1][0])).toBe(`${API_URL}/v1/dossiers/r1/accept?t=tok`);
    expect(fetch.mock.calls[1][1].method).toBe("POST");

    await saveTraveler("r1", "t1", null, { fullName: "A" });
    expect(String(fetch.mock.calls[2][0])).toBe(`${API_URL}/v1/dossiers/r1/travelers/t1`);
    expect(fetch.mock.calls[2][1]).toMatchObject({ method: "PUT", body: JSON.stringify({ fullName: "A" }) });

    const file = new Blob(["x"], { type: "application/pdf" });
    await uploadTravelerDocument("r1", "t1", "tok", { file, kind: "cin" });
    const [url, init] = fetch.mock.calls[3];
    expect(String(url)).toBe(`${API_URL}/v1/dossiers/r1/travelers/t1/documents?t=tok`);
    expect(init.body).toBeInstanceOf(FormData);
    expect(init.body.get("kind")).toBe("cin");
    expect(init.headers["Content-Type"]).toBeUndefined();
  });

  it("équipe : offre, refus, renvoi", async () => {
    const fetch = ok({});
    vi.stubGlobal("fetch", fetch);
    await sendOffer("r1", { acceptHours: 3, payHours: "", note: " ok " });
    expect(String(fetch.mock.calls[0][0])).toBe(`${API_URL}/v1/reservations/r1/offer`);
    expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({ acceptHours: 3, note: "ok" });
    await declinePrereservation("r1", " Complet ");
    expect(JSON.parse(fetch.mock.calls[1][1].body)).toEqual({ reason: "Complet" });
    await resendBookingEmail("r1", "offer_sent");
    expect(String(fetch.mock.calls[2][0])).toBe(`${API_URL}/v1/reservations/r1/resend`);
    expect(JSON.parse(fetch.mock.calls[2][1].body)).toEqual({ trigger: "offer_sent" });
  });

  it("accessUrl → chemin du site", () => {
    expect(accessPath("https://followmetravel.ma/dossier/r1?t=abc", "r1")).toBe("/dossier/r1?t=abc");
    expect(accessPath("", "r1")).toBe("/dossier/r1");
    expect(accessPath(undefined)).toBe("/profil");
  });
});

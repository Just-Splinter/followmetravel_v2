import { describe, expect, it } from "vitest";
import { EMPTY_FLIGHT, EMPTY_HOTEL, customTripLead, flightErrors, flightLead, frDay, hotelErrors, hotelLead, isTripType, nightsBetween } from "./requests";
import { REQUEST_TEXT } from "./requestI18n";

const TODAY = "2026-11-28";
const who = { name: "Salma B.", email: "Salma@Example.ma", phone: "06 12 34 56 78" };

describe("demande de billet", () => {
  const ok = { ...EMPTY_FLIGHT, ...who, from: "Casablanca (CMN)", to: "Istanbul", depart: "2026-12-12", ret: "2026-12-19", adults: "2", children: "1", infants: "1", cabin: "business", message: "Vol du matin si possible." };

  it("valide une demande complète", () => {
    expect(flightErrors(ok, TODAY)).toEqual({});
    expect(flightErrors({ ...ok, trip: "ow", ret: "" }, TODAY)).toEqual({});
  });

  it("signale les champs manquants ou incohérents", () => {
    expect(flightErrors(EMPTY_FLIGHT, TODAY)).toEqual({ from: "required", to: "required", depart: "required", ret: "required", name: "required", email: "required", phone: "required" });
    expect(flightErrors({ ...ok, depart: "2026-11-01" }, TODAY).depart).toBe("past");
    expect(flightErrors({ ...ok, ret: "2026-12-01" }, TODAY).ret).toBe("order");
    expect(flightErrors({ ...ok, adults: "0" }, TODAY).adults).toBe("count");
    expect(flightErrors({ ...ok, infants: "3" }, TODAY).infants).toBe("infants");
    expect(flightErrors({ ...ok, email: "salma@" }, TODAY).email).toBe("email");
    expect(flightErrors({ ...ok, phone: "0612" }, TODAY).phone).toBe("phone");
    expect(flightErrors({ ...ok, depart: "2026-02-30" }, TODAY).depart).toBe("required");
  });

  it("construit la demande de devis : champs structurés et message pour l'équipe", () => {
    const lead = flightLead(ok, "ar");
    expect(lead).toMatchObject({
      source: "quote",
      subject: "Demande de billet d'avion",
      name: "Salma B.",
      email: "salma@example.ma",
      phone: "06 12 34 56 78",
      destination: "Vol Casablanca (CMN) → Istanbul",
      period: "12/12/2026 → 19/12/2026",
      travelers: "4",
    });
    expect(lead.message).toBe(
      [
        "Demande de billet d'avion (sur demande, prix à confirmer par un conseiller)",
        "Trajet : aller-retour",
        "Départ : Casablanca (CMN)",
        "Destination : Istanbul",
        "Aller : 12/12/2026",
        "Retour : 19/12/2026",
        "Voyageurs : 2 adultes, 1 enfant (2-11 ans), 1 bébé (moins de 2 ans)",
        "Classe : Affaires",
        "Langue du site : arabe",
        "",
        "Message du client :",
        "Vol du matin si possible.",
      ].join("\n"),
    );
  });

  it("aller simple : pas de retour, une seule date", () => {
    const lead = flightLead({ ...ok, trip: "ow", ret: "2026-12-19", children: "0", infants: "0", adults: "1", message: "" });
    expect(lead.period).toBe("12/12/2026 (aller simple)");
    expect(lead.travelers).toBe("1");
    expect(lead.message).toContain("Trajet : aller simple");
    expect(lead.message).not.toContain("Retour");
    expect(lead.message).toContain("Voyageurs : 1 adulte\n");
    expect(lead.message).not.toContain("Message du client");
  });
});

describe("demande d'hôtel", () => {
  const ok = { ...EMPTY_HOTEL, ...who, destination: "Marrakech", checkin: "2026-12-20", checkout: "2026-12-23", rooms: "2", adults: "4", children: "1", category: "5", budget: "1500 DH / nuit" };

  it("valide et signale les erreurs", () => {
    expect(hotelErrors(ok, TODAY)).toEqual({});
    expect(hotelErrors(EMPTY_HOTEL, TODAY)).toEqual({ destination: "required", checkin: "required", checkout: "required", name: "required", email: "required", phone: "required" });
    expect(hotelErrors({ ...ok, checkout: "2026-12-20" }, TODAY).checkout).toBe("order");
    expect(hotelErrors({ ...ok, checkin: "2026-10-01" }, TODAY).checkin).toBe("past");
    expect(hotelErrors({ ...ok, rooms: "5" }, TODAY).adults).toBe("rooms");
    expect(hotelErrors({ ...ok, rooms: "0" }, TODAY).rooms).toBe("count");
  });

  it("construit la demande de devis", () => {
    const lead = hotelLead(ok, "fr");
    expect(lead).toMatchObject({
      source: "quote",
      subject: "Demande d'hôtel",
      destination: "Hôtel Marrakech",
      period: "20/12/2026 → 23/12/2026 (3 nuits)",
      travelers: "5",
      budget: "1500 DH / nuit",
    });
    expect(lead.message).toContain("Chambres : 2");
    expect(lead.message).toContain("Voyageurs : 4 adultes, 1 enfant");
    expect(lead.message).toContain("Catégorie souhaitée : 5 étoiles");
    expect(lead.message).toContain("Budget : 1500 DH / nuit");
    expect(lead.message).toContain("Langue du site : français");
  });
});

describe("voyage sur mesure typé", () => {
  const data = { name: "A", email: "a@b.ma", phone: "", destination: "Bali", period: "août", travelers: "2", budget: "", message: "Hôtel calme." };
  it("met le type de voyage en tête du message et dans l'objet, sans toucher aux champs structurés", () => {
    const lead = customTripLead(data, "noces");
    expect(lead).toMatchObject({ source: "quote", destination: "Bali", period: "août", travelers: "2", subject: "Voyage sur mesure — Voyage de noces" });
    expect(lead.message).toBe("Type de voyage : Voyage de noces\nHôtel calme.");
  });
  it("sans type : la demande d'avant, inchangée", () => {
    expect(customTripLead(data, "")).toEqual({ source: "quote", ...data });
    expect(customTripLead({ ...data, message: "" }, "groupe").message).toBe("Type de voyage : Groupe / entreprise");
  });
  it("reconnaît les types de l'URL", () => {
    expect(isTripType("groupe")).toBe(true);
    expect(isTripType("circuit-prive")).toBe(true);
    expect(isTripType("toString")).toBe(false);
    expect(isTripType("")).toBe(false);
  });
});

describe("dates", () => {
  it("formate et compte les nuits", () => {
    expect(frDay("2026-12-05")).toBe("05/12/2026");
    expect(nightsBetween("2026-12-30", "2027-01-02")).toBe(3);
    expect(nightsBetween("2026-12-30", "2026-12-30")).toBe(0);
    expect(nightsBetween("", "2026-12-30")).toBe(0);
  });
});

describe("traductions du Lot 1", () => {
  it("chaque texte existe en français, en anglais et en arabe", () => {
    const fr = Object.keys(REQUEST_TEXT.fr).sort();
    expect(Object.keys(REQUEST_TEXT.en).sort()).toEqual(fr);
    expect(Object.keys(REQUEST_TEXT.ar).sort()).toEqual(fr);
    for (const code of ["fr", "en", "ar"]) for (const k of fr) expect(REQUEST_TEXT[code][k].trim(), `${code}.${k}`).not.toBe("");
  });
});

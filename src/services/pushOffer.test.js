import { describe, expect, it } from "vitest";
import { DISMISS_DAYS, destinationInterest, interestCovered, offerDecision } from "./pushOffer";
import { pushT } from "../marketing/pushI18n";

const base = { env: "default", key: "trip:turquie", interest: { destinations: ["turquie"] } };

describe("encarts « Être prévenu »", () => {
  it("jamais si le navigateur ne sait pas ou a bloqué ; iPhone : explication", () => {
    expect(offerDecision(base)).toBe("show");
    expect(offerDecision({ ...base, env: "granted" })).toBe("show");
    for (const env of ["unsupported", "ios-old", "denied"]) expect(offerDecision({ ...base, env })).toBe("hide");
    expect(offerDecision({ ...base, env: "ios-install" })).toBe("ios");
  });

  it("une seule proposition par visite, « Non merci » gardé 90 jours", () => {
    expect(offerDecision({ ...base, sessionOffer: "omra:omra" })).toBe("hide");
    expect(offerDecision({ ...base, sessionOffer: "trip:turquie" })).toBe("show");
    const now = Date.parse("2026-11-14T10:00:00Z");
    expect(offerDecision({ ...base, now, dismissedAt: now - 10 * 86_400_000 })).toBe("hide");
    expect(offerDecision({ ...base, now, dismissedAt: now - (DISMISS_DAYS + 1) * 86_400_000 })).toBe("show");
  });

  it("rien si l'intérêt est déjà suivi sur ce navigateur", () => {
    expect(interestCovered({ destinations: ["turquie"] }, { destinations: ["turquie"] })).toBe(true);
    expect(interestCovered({ destinations: ["egypte"] }, { destinations: ["turquie"] })).toBe(false);
    expect(interestCovered({ omra: true }, { omra: true })).toBe(true);
    expect(offerDecision({ ...base, known: { destinations: ["turquie"] } })).toBe("hide");
  });

  it("identifiant de destination : id du catalogue, sinon le pays", () => {
    expect(destinationInterest("6a0f2c", "Turquie")).toBe("6a0f2c");
    expect(destinationInterest("", "Côte d'Ivoire")).toBe("pays:cote-d-ivoire");
    expect(destinationInterest(null, "")).toBeNull();
  });

  it("textes FR / EN / AR avec variables, repli sur le français", () => {
    expect(pushT("fr")("offer_trip_t", { place: "en Turquie" })).toBe("Être prévenu des prochains départs en Turquie");
    expect(pushT("en")("offer_trip_t", { name: "Turkey" })).toBe("Get notified of upcoming departures to Turkey");
    expect(pushT("ar")("offer_btn")).toBe("أعلمني");
    expect(pushT("xx")("offer_btn")).toBe("Me prévenir");
    expect(pushT("ar")("ios_steps")).toHaveLength(3);
  });
});

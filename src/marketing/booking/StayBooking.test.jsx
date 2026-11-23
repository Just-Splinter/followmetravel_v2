import { describe, it, expect, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { BOOKING_TEXT } from "./bookingI18n";

vi.mock("react-google-recaptcha-v3", () => ({ useGoogleReCaptcha: () => ({ executeRecaptcha: null }) }));
vi.mock("../../context/EventsContext", () => ({ useEvents: () => ({ trackBookingStep() {}, trackAbandon() {}, trackPayment() {} }) }));
vi.mock("../Header", () => ({ default: () => null }));
vi.mock("../Sections", () => ({ Footer: () => null }));
vi.mock("../ui", () => ({ Arrow: () => null }));
vi.mock("../i18n", () => ({ useLocale: () => ({ t: (k) => BOOKING_TEXT.fr[k] ?? k, locale: "fr", isRTL: false }) }));

const { default: StayBooking } = await import("./StayBooking");

const departures = [
  { date: "2026-12-13", to: "2026-12-22", label: "13/12 → 22/12", remaining: 3, supplement: 500, guaranteed: true, closed: false },
  { date: "2027-01-10", to: "", label: "", remaining: 0, supplement: 0, guaranteed: false, closed: true },
];
const render = (props) => renderToStaticMarkup(<MemoryRouter><StayBooking pkg={{ id: "p1", title: "Istanbul" }} departures={departures} onBack={() => {}} {...props} /></MemoryRouter>);

describe("StayBooking (premier rendu)", () => {
  it("voyage : départs, voyageurs, âges des enfants, mention sans paiement", () => {
    const html = render({ kind: "trip", prefill: { date: "2026-12-13", adults: 2, ages: [4, ""] } });
    expect(html).toContain("Votre départ");
    // Date venue de la fiche voyage : sa carte seule + « Changer de date » (les autres dans la fenêtre).
    expect(html).toContain("is-summary");
    expect(html).toContain("Changer de date");
    expect(html).not.toContain("Complet");
    expect(html).toContain("3 places");
    expect(html).toContain("Âge de l&#x27;enfant 2");
    expect(html).toContain("Indiquez l&#x27;âge de chaque enfant");
    expect(html).toContain("Aucun paiement maintenant.");
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Continuer/);
  });
  it("voyage sans date choisie : toutes les dates, par mois, en choix exclusif", () => {
    const html = render({ kind: "trip", departures: [...departures, { date: "2026-12-27", to: "2027-01-03", remaining: 9, closed: false }] });
    expect(html).toContain('role="radiogroup"');
    expect(html).not.toContain('aria-checked="true"');
    expect(html).not.toContain("Changer de date");
    expect(html).toContain("Complet");
    expect(html.match(/class="mk-pk-month-h"[^>]*>([^<]+)</g).map((m) => m.split(">")[1].replace("<", ""))).toEqual(["décembre 2026", "janvier 2027"]);
  });
  it("Omra : formules, hommes et femmes", () => {
    const html = render({ kind: "omra", formulas: [{ id: "f1", label: "Confort", hotels: [{ city: "makkah", cityLabel: "La Mecque", name: "Hilton", stars: 5 }], from: 15000 }] });
    expect(html).toContain("Votre formule");
    expect(html).toContain("La Mecque · Hilton");
    expect(html).toContain("Hommes");
    expect(html).toContain("Femmes");
  });
  it("aucun départ ouvert", () => {
    expect(render({ kind: "trip", departures: [] })).toContain("Aucun départ ouvert");
  });
});

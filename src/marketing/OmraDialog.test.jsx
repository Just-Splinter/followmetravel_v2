import { describe, it, expect, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

// t renvoie la clé : on vérifie la structure du parcours (pas les traductions).
vi.mock("./i18n", () => ({ useLocale: () => ({ t: (k) => k, locale: "fr", isRTL: false }) }));
vi.mock("./ui", () => ({ Arrow: () => null }));

const { default: OmraDialog } = await import("./OmraDialog");

const dep = (id, from, to) => ({ id, from, to, label: "", stays: [{ city: "makkah", nights: 5 }, { city: "madinah", nights: 4 }] });
const prog = (id, deps) => ({
  $id: id,
  year: 2027,
  hijriYear: "",
  text: { fr: { title: `Programme ${id}`, subtitle: "Makkah et Madinah", includes: ["Vol", "Visa"], notes: [] }, ar: { title: `برنامج ${id}` }, en: {} },
  airline: "Royal Air Maroc",
  departureCity: "Casablanca",
  duration: "10 jours",
  tiers: [],
  formulas: [{ id: "f1", tierId: "", makkah: { name: "Hilton", nameLatin: "Hilton", stars: 5, meals: "half" }, madinah: { name: "Anwar", nameLatin: "Anwar", stars: 4, meals: "half" }, prices: { quad: 10000, triple: 12000, double: 15000, single: 20000 } }],
  childPrice: 5000,
  extraNote: "",
  flights: [],
  departures: deps,
});

const render = (props) => renderToStaticMarkup(<OmraDialog onClose={() => {}} onReserve={() => {}} {...props} />);

describe("OmraDialog (parcours du modal)", () => {
  it("programme à plusieurs départs : on arrive sur le choix de la date, pas encore de réservation", () => {
    const p = prog("A", [dep("d1", "2027-01-16", "2027-01-30"), dep("d2", "2027-02-10", "2027-02-24")]);
    const html = render({ programs: [p], initialId: "A" });
    expect(html).toContain("om-dategrid");
    expect(html).toContain("om-date"); // cartes de dates
    expect(html).not.toContain("om-dlg-foot"); // pas de Réserver tant que la date n'est pas choisie
    expect(html).toContain('aria-label="om_pick_date"');
  });

  it("un seul départ : pré-sélectionné, on voit le détail + Réserver", () => {
    const p = prog("B", [dep("d1", "2027-01-16", "2027-01-30")]);
    const html = render({ programs: [p], initialId: "B" });
    expect(html).toContain("om-dlg-foot");
    expect(html).toContain("om_pk_book"); // bouton Réserver
    expect(html).toContain("om-dlg-chosen"); // bandeau « date choisie »
    expect(html).toContain("om-ftable"); // tableau des formules dans le détail
  });

  it("ouvert sans programme et plusieurs programmes : étape de choix du programme", () => {
    const html = render({ programs: [prog("A", [dep("d1", "2027-01-16", "2027-01-30")]), prog("B", [dep("d2", "2027-02-10", "2027-02-24")])] });
    expect(html).toContain("om-dlg-progs");
    expect((html.match(/class="om-dlg-prog"/g) || []).length).toBe(2); // une entrée (bouton) par programme
    expect(html).toContain("Programme A");
    expect(html).toContain("Programme B");
  });

  it("programme unique sans date initiale : on saute le choix du programme (direct sur la date)", () => {
    const html = render({ programs: [prog("A", [dep("d1", "2027-01-16", "2027-01-30"), dep("d2", "2027-02-10", "2027-02-24")])] });
    expect(html).not.toContain("om-dlg-progs"); // pas d'étape programme pour un seul programme
    expect(html).toContain("om-dategrid");
  });
});

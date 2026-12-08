import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import TariffPeriods from "./TariffPeriods";

const HEADERS = ["Hôtel", "Ville", "Nuits", "★", "Double", "Triple", "Single"];
const confort = {
  id: "c1", label: "Confort 4★", tableHeaders: HEADERS, mode: "sejour",
  hotels: [{ id: "h1", name: "Vatan Asur", cols: ["7750", "7650", "10150"] }, { id: "h2", name: "The Parma", cols: ["7900", "7750", "9900"] }],
};
const premium = { id: "c2", label: "Premium 5★", tableHeaders: HEADERS, mode: "sejour", hotels: [{ id: "h3", name: "Cher Hotel", cols: ["9000", "8750", "11650"] }] };
const noel = {
  id: "noel", name: "Noël", from: "20/12", to: "05/01", supplement: 300,
  formules: { c1: { open: true, hotels: { h1: { open: true, cols: ["8900", "8800", "11500"] }, h2: { open: false } } }, c2: { open: false } },
};
const base = { id: "base", name: "Toute l'année", from: "01/01", to: "31/12", formules: {} };
const deps = [{ from: "13/12", to: "20/12" }, { from: "27/12", to: "03/01" }];
const render = (pkg) => renderToStaticMarkup(<TariffPeriods pkg={pkg} onPeriods={() => {}} />);

describe("Tarifs par période (éditeur)", () => {
  it("sans période : choix de créer « Toute l'année » avec les prix actuels", () => {
    const html = render({ hotelCategories: [confort], departureDates: deps, tariffPeriods: [] });
    expect(html).toContain("Aucune période");
    expect(html).toContain("Créer « Toute l&#x27;année » avec les prix actuels");
    expect(html).toContain("2 départs sans tarif");
  });
  it("onglets, en-tête de la période, packages proposés / non proposés, hôtels cochés et prix", () => {
    const html = render({ hotelCategories: [confort, premium], departureDates: deps, tariffPeriods: [noel, base] });
    expect(html).toContain("Noël<small>20/12 → 05/01 · 1 départ</small>");
    expect(html).toContain("Toute l&#x27;année<small>01/01 → 31/12 · 1 départ</small>");
    expect(html).toContain("S&#x27;applique à <b>1 départ</b>");
    expect(html).toContain("Supplément / pers.");
    expect(html).toContain('value="8900"');
    expect(html).toContain("non proposé</small>");
    expect(html).toContain("Pas vendu pendant cette période");
    expect(html).toContain("+ Nouveau package pour cette période");
  });
  it("voyage au prix par personne : champ « Prix par personne »", () => {
    const pp = { id: "e", label: "4★", tableHeaders: HEADERS, hotels: [{ id: "a", name: "A", cols: ["0", "0", "0"] }] };
    const html = render({ basePrice: 8990, hotelCategories: [pp], departureDates: deps, tariffPeriods: [{ ...base, pricePerPerson: 8990 }] });
    expect(html).toContain("Prix par personne (DH)");
    expect(html).toContain('value="8990"');
  });
});

import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

import { FormuleDatesPrices } from "./DeparturePrices";
import { setDeparturePrice } from "../../services/departureRates";

const cat = {
  label: "Package Economique Trip",
  tableHeaders: ["Hôtel", "Ville", "Nuits", "★", "DBL / pers.", "TRPL / pers.", "SGL / pers."],
  hotels: [{ id: "a", hotelId: "ons", name: "GRAND ONS HOTEL", cols: ["7600", "6990", "9400"] }],
};
const plain = { id: "d1", from: "05/12", to: "12/12" };
const noel = { id: "d2", from: "27/12", to: "04/01", label: "Haute saison · Noël", supplement: 300, hotelSupplements: setDeparturePrice({}, cat.label, cat.hotels[0], "DBL / pers.", 7600, 8200) };

describe("Hôtels & Formules — onglet « Par date de départ »", () => {
  it("prix par défaut repris (clone) pour un départ sans changement", () => {
    const html = renderToStaticMarkup(<FormuleDatesPrices category={cat} departures={[plain, noel]} onChange={() => {}} />);
    expect(html).toContain("Prix par défaut (aucun changement)");
    expect(html).toContain('value="7600"');
    expect(html).toContain('value="6990"');
    expect(html).not.toContain("is-custom");
    // Le départ de Noël, personnalisé, est signalé dans la liste des départs.
    expect(html).toContain("ed-fdp-dot");
  });

  it("départ personnalisé : prix réel, case en orange, écart affiché, supplément du départ rappelé", () => {
    const html = renderToStaticMarkup(<FormuleDatesPrices category={cat} departures={[noel]} onChange={() => {}} />);
    expect(html).toContain('value="8200"');
    expect(html).toContain("is-custom");
    expect(html).toMatch(/\+600 vs défaut \(7\s600\)/u);
    expect(html).toContain("1 prix propre");
    expect(html).toContain("Haute saison · Noël");
    expect(html).toContain("+300 DH / pers.");
  });

  it("ouvert depuis « Modifier les prix » d'un départ : ce départ est sélectionné ; appliquer aux autres proposé", () => {
    const html = renderToStaticMarkup(<FormuleDatesPrices category={cat} departures={[plain, noel]} onChange={() => {}} focusDepId="d2" />);
    expect(html).toMatch(/aria-selected="true" class="is-on">27 déc\./);
    expect(html).toContain('value="8200"');
    expect(html).toContain("Appliquer ces prix à d&#x27;autres départs");
  });

  it("sans dates : invitation à en créer", () => {
    expect(renderToStaticMarkup(<FormuleDatesPrices category={cat} departures={[]} onChange={() => {}} />)).toContain("Ajoutez d&#x27;abord des dates");
  });
});

import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

import PricePeriods from "./PricePeriods";
import { FormuleDatesPrices } from "./DeparturePrices";
import { setDeparturePrice } from "../../services/departureRates";
import { applyPeriods } from "../../services/pricePeriods";

const eco = {
  id: "c1",
  label: "Package Economique Trip",
  tableHeaders: ["Hôtel", "Ville", "Nuits", "★", "DBL / pers.", "TRPL / pers.", "SGL / pers."],
  hotels: [{ id: "a", hotelId: "ons", name: "GRAND ONS HOTEL", cols: ["7600", "6990", "9400"] }],
};
const lux = { ...eco, id: "c2", label: "Package Luxe", hotels: [{ id: "b", hotelId: "rit", name: "RITZ", cols: ["12000", "11000", "15000"] }] };
const noel = {
  id: "p1", name: "Noël", from: "20/12", to: "05/01",
  hotelSupplements: setDeparturePrice({}, eco.label, eco.hotels[0], "DBL / pers.", 7600, 8400),
  closedFormules: ["Package Luxe"],
};
const deps = [{ id: "d1", from: "12/12", to: "19/12" }, { id: "d2", from: "27/12", to: "03/01" }];

describe("rubrique « Périodes tarifaires »", () => {
  it("période : départs concernés, formules cochées, grille de la formule proposée", () => {
    const html = renderToStaticMarkup(<PricePeriods periods={[noel]} categories={[eco, lux]} departures={deps} onChange={() => {}} />);
    expect(html).toContain("S&#x27;applique à <b>1 départ</b>");
    expect(html).toContain("27/12 → 03/01");
    expect(html).toContain("Formules proposées pendant la période");
    // Luxe décochée : pas de grille ; Économique : 1 prix modifié, 8 400 dans la case.
    expect(html).toContain("Prix · Package Economique Trip");
    expect(html).not.toContain("Prix · Package Luxe");
    expect(html).toContain("1 prix modifié");
    expect(html).toContain('value="8400"');
  });

  it("aucune période : bouton d'ajout ; chevauchement signalé", () => {
    expect(renderToStaticMarkup(<PricePeriods periods={[]} categories={[eco]} departures={deps} onChange={() => {}} />)).toContain("+ Ajouter une période");
    const fetes = { id: "p2", name: "Fêtes", from: "25/12", to: "31/12", hotelSupplements: [] };
    expect(renderToStaticMarkup(<PricePeriods periods={[noel, fetes]} categories={[eco]} departures={deps} onChange={() => {}} />)).toContain("se chevauchent");
  });

  it("onglet « Par date de départ » d'un départ de la période : origine des prix et formule fermée", () => {
    const filled = applyPeriods(deps, [noel]);
    const eHtml = renderToStaticMarkup(<FormuleDatesPrices category={eco} departures={filled} onChange={() => {}} focusDepId="d2" />);
    expect(eHtml).toContain("Prix donnés par la période tarifaire");
    const lHtml = renderToStaticMarkup(<FormuleDatesPrices category={lux} departures={filled} onChange={() => {}} focusDepId="d2" />);
    expect(lHtml).toContain("Formule non proposée pour ce départ");
  });
});

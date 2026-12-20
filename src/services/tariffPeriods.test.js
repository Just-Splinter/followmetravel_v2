import { describe, expect, it } from "vitest";
import {
  colsFromHotel, departuresWithoutTariff, duplicatePeriod, firstPeriod, hotelPrice, isPerPersonTrip, legacyDepartures, periodDepartures, periodsFromLegacy,
  setFormuleOpen, setHotelOpen, setHotelPrice, soldPackage, tariffBasePrice, tariffFromPrice, tariffPeriodFor,
} from "./tariffPeriods";

// Même voyage-type que api/test/tariffs.test.ts : les deux moteurs doivent donner les mêmes résultats.
const HEADERS = ["Hôtel", "Ville", "Nuits", "★", "Double", "Triple", "Single"];
const confort = {
  id: "c1", label: "Confort 4★", tableHeaders: HEADERS, mode: "sejour",
  hotels: [
    { id: "h1", hotelId: "vat", name: "Vatan Asur", cols: ["7750", "7650", "10150"] },
    { id: "h2", hotelId: "mar", name: "The Marmaray", cols: ["7900", "7750", "9900"] },
  ],
};
const premium = { id: "c2", label: "Premium 5★", tableHeaders: HEADERS, mode: "sejour", hotels: [{ id: "h3", hotelId: "cher", name: "Cher Hotel", cols: ["9000", "8750", "11650"] }] };
const toute = {
  id: "base", name: "Toute l'année", from: "01/01", to: "31/12",
  formules: {
    c1: { open: true, hotels: { h1: { open: true, cols: ["7750", "7650", "10150"] }, h2: { open: true, cols: ["7900", "7750", "9900"] } } },
    c2: { open: true, hotels: { h3: { open: true, cols: ["9000", "8750", "11650"] } } },
  },
};
const noel = {
  id: "noel", name: "Noël", from: "20/12", to: "05/01", supplement: 300,
  formules: { c1: { open: true, hotels: { h1: { open: true, cols: ["8900", "8800", "11500"] }, h2: { open: false } } }, c2: { open: false } },
};
const PKG = {
  basePrice: 7650, hotelCategories: [confort, premium],
  departureDates: [{ id: "d1", from: "13/12", to: "20/12" }, { id: "d2", from: "27/12", to: "03/01" }, { id: "d3", from: "10/03", to: "17/03" }],
  tariffPeriods: [toute, noel],
};

describe("moteur (miroir de l'API)", () => {
  it("période la plus courte ; voyage tel que vendu", () => {
    expect(tariffPeriodFor(PKG, "27/12").name).toBe("Noël");
    const sold = soldPackage(PKG, PKG.departureDates[1]);
    expect(sold.pkg.hotelCategories.map((c) => c.hotels.map((h) => h.name))).toEqual([["Vatan Asur"], []]);
    expect(sold.departure).toMatchObject({ supplement: 300, label: "Noël", closedFormules: ["Premium 5★"] });
  });
  it("prix « dès » des départs et du voyage (comme l'API)", () => {
    expect(tariffFromPrice(PKG, PKG.departureDates[0])).toBe(7650);
    expect(tariffFromPrice(PKG, PKG.departureDates[1])).toBe(9100);
    const winterOnly = { ...PKG, tariffPeriods: [{ ...toute, from: "01/11", to: "28/02" }, noel] };
    expect(tariffFromPrice(winterOnly, PKG.departureDates[2])).toBeNull();
    expect(departuresWithoutTariff(winterOnly).map((d) => d.from)).toEqual(["10/03"]);
    expect(tariffBasePrice(PKG)).toBe(7650);
  });
  it("départs de chaque période", () => {
    expect(periodDepartures(PKG, noel).map((d) => d.from)).toEqual(["27/12"]);
    expect(periodDepartures(PKG, toute).map((d) => d.from)).toEqual(["13/12", "10/03"]);
  });
});

describe("éditeur", () => {
  it("première période : « Toute l'année » avec les prix de la grille ; colonnes de texte laissées à null", () => {
    const dakhla = { hotelCategories: [{ id: "k", label: "Eco", tableHeaders: ["Hôtel", "Ville", "Nuits", "★", "Pension", "Single", "Double / pers."], hotels: [{ id: "x", name: "Calipau", cols: ["Demi-pension", "2500", "1990"] }] }] };
    expect(colsFromHotel(dakhla.hotelCategories[0], dakhla.hotelCategories[0].hotels[0])).toEqual([null, "2500", "1990"]);
    const p = firstPeriod(PKG, "p");
    expect(p).toMatchObject({ name: "Toute l'année", from: "01/01", to: "31/12" });
    expect(p.formules.c1.hotels.h2).toEqual({ open: true, cols: ["7900", "7750", "9900"] });
  });
  it("voyage au prix par personne : la période porte ce prix", () => {
    const pp = { basePrice: 8990, hotelCategories: [{ id: "e", label: "4★", tableHeaders: HEADERS, hotels: [{ id: "a", name: "A", cols: ["0", "0", "0"] }] }] };
    expect(isPerPersonTrip(pp)).toBe(true);
    expect(firstPeriod(pp, "p").pricePerPerson).toBe(8990);
  });
  it("activer un package, cocher un hôtel, taper un prix ; circuit = même prix sur chaque étape", () => {
    const empty = { id: "ete", name: "Été", from: "01/07", to: "31/08", formules: {} };
    const opened = setFormuleOpen(empty, premium, true);
    expect(opened.formules.c2).toEqual({ open: true, hotels: { h3: { open: true, cols: ["9000", "8750", "11650"] } } });
    const off = setHotelOpen(opened, premium, premium.hotels[0], false);
    expect(off.formules.c2.hotels.h3.open).toBe(false);
    const priced = setHotelPrice(opened, premium, premium.hotels, 0, "9900");
    expect(hotelPrice(priced, premium, premium.hotels[0], 0)).toBe("9900");
    const circuit = { id: "ci", label: "Circuit", tableHeaders: HEADERS, hotels: [{ id: "s1", name: "Caire", cols: ["9000", "8800", "12000"] }, { id: "s2", name: "Louxor", cols: ["9000", "8800", "12000"] }] };
    const both = setHotelPrice(setFormuleOpen(empty, circuit, true), circuit, circuit.hotels, 0, "9500");
    expect([both.formules.ci.hotels.s1.cols[0], both.formules.ci.hotels.s2.cols[0]]).toEqual(["9500", "9500"]);
  });
  it("dupliquer : mêmes packages et prix, dates à choisir", () => {
    const copy = duplicatePeriod(noel, "n2", "Noël 2");
    expect(copy).toMatchObject({ id: "n2", name: "Noël 2", from: "", to: "", supplement: 300 });
    expect(copy.formules).toEqual(noel.formules);
    expect(copy.formules).not.toBe(noel.formules);
  });
});

describe("restes de l'ancien système sur les départs (cas du Séjour à Istanbul du 16/12)", () => {
  const withLegacy = {
    ...PKG,
    departureDates: [
      ...PKG.departureDates,
      { id: "j1", from: "22/01", to: "29/01", supplement: 300 },
      { id: "j2", from: "23/01", to: "30/01", supplement: 300 },
      { id: "j3", from: "27/01", to: "03/02" },
    ],
  };
  it("signalés : supplément saisi sur le départ, ignoré par les périodes", () => {
    expect(legacyDepartures(withLegacy).map((d) => d.from)).toEqual(["22/01", "23/01"]);
    expect(legacyDepartures({ ...withLegacy, tariffPeriods: undefined })).toEqual([]);
    expect(tariffFromPrice(withLegacy, withLegacy.departureDates[3])).toBe(7650); // les 300 DH ne comptent pas
  });
  it("« Transformer en période » : « Supplément +300 DH » du 22/01 au 23/01, prix de « Toute l'année » + 300", () => {
    let n = 0;
    const out = periodsFromLegacy(withLegacy, () => `x${++n}`);
    expect(out.created).toHaveLength(1);
    expect(out.created[0]).toMatchObject({ name: "Supplément +300 DH", from: "22/01", to: "23/01", supplement: 300 });
    expect(out.created[0].formules).toEqual(toute.formules);
    const next = { ...withLegacy, tariffPeriods: out.periods, departureDates: out.departures };
    expect(legacyDepartures(next)).toEqual([]);
    expect(tariffFromPrice(next, next.departureDates[3])).toBe(7650 + 300);
    expect(tariffFromPrice(next, next.departureDates[5])).toBe(7650);
    expect(tariffPeriodFor(next, "27/12").name).toBe("Noël");
  });
});

describe("prix enfant manquants (alerte de l'éditeur)", () => {
  // Données d'Istanbul au 20/12 : colonnes enfant en ÉCONOMIQUES seulement, vides en « Vacances scolaire ».
  const H = ["Hôtel", "Ville", "Nuits", "★"];
  const ECO = { id: 131, label: "ÉCONOMIQUES 3*", tableHeaders: [...H, "Double / personne", "Triple / personne", "Single", "-5 Ans ", "-12 ans", "bebe"], hotels: [
    { id: 129, name: "Grand Ons", city: "Istanbul", nights: 7, cols: ["8000", "7850", "9850", "0", "0", "0"] },
    { id: 130, name: "Grand Ant", city: "Istanbul", nights: 7, cols: ["8050", "7850", "9850", "0", "0", "0"] },
  ] };
  const CONF = { id: 136, label: "CONFORT 4*", tableHeaders: [...H, "Double / personne", "Triple / personne", "Single"], hotels: [{ id: 132, name: "Marmaray", city: "Istanbul", nights: 7, cols: ["6990", "6990", "10150"] }] };
  const open = (cols) => ({ open: true, cols });
  const pkg = {
    hotelCategories: [ECO, CONF],
    tariffPeriods: [
      { id: "jan", name: "Janvier 2027", from: "01/01", to: "31/12", formules: {
        131: { open: true, hotels: { 129: open(["8000", "7850", "9850", "5200", "6500", "1200"]), 130: open(["8050", "7850", "9850", "5200", "", "1200"]) } },
        136: { open: true, hotels: { 132: open(["6990", "6990", "10150"]) } },
      } },
      { id: "vac", name: "Vacances scolaire", from: "22/01", to: "25/01", formules: {
        131: { open: true, hotels: { 129: open(["8000", "7850", "9850"]), 130: open(["8050", "7850", "9850"]) } },
        136: { open: false, hotels: {} },
      } },
    ],
  };

  it("package sans colonne enfant, colonnes vides ou à 0 dans une période (grille à 0 comprise)", async () => {
    const { childPriceAlerts, childColumns } = await import("./tariffPeriods");
    expect(childColumns(ECO).map((t) => t.label.trim())).toEqual(["-5 Ans", "-12 ans", "bebe"]);
    const { none, items } = childPriceAlerts(pkg);
    expect(none).toBe(false);
    expect(items).toEqual([
      { periodId: "jan", period: "Janvier 2027", formule: "ÉCONOMIQUES 3*", kind: "missing", hotels: [{ hotel: "Grand Ant", columns: ["-12 ans"] }] },
      { periodId: "jan", period: "Janvier 2027", formule: "CONFORT 4*", kind: "noColumns" },
      { periodId: "vac", period: "Vacances scolaire", formule: "ÉCONOMIQUES 3*", kind: "missing", hotels: [
        { hotel: "Grand Ons", columns: ["-5 Ans", "-12 ans", "bebe"] },
        { hotel: "Grand Ant", columns: ["-5 Ans", "-12 ans", "bebe"] },
      ] },
    ]);
  });

  it("aucune colonne enfant dans le voyage : une information, pas d'alerte par package", async () => {
    const { childPriceAlerts } = await import("./tariffPeriods");
    expect(childPriceAlerts({ hotelCategories: [CONF], tariffPeriods: [{ id: "a", name: "A", from: "01/01", to: "31/12", formules: { 136: { open: true, hotels: { 132: open(["6990", "6990", "10150"]) } } } }] })).toEqual({ none: true, items: [] });
    expect(childPriceAlerts({ hotelCategories: [ECO] })).toEqual({ none: false, items: [] });
  });
});

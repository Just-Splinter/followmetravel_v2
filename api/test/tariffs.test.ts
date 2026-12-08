import { describe, expect, it } from "vitest";
import { priceChange } from "../src/finance/bulk-price";
import { departureOn, departuresOf, packageForDeparture, tripCards, type Pkg, type TripContext } from "../src/booking/stay";
import { computeServerPrice, departureFromPrice, type PackageData } from "../src/reservations/pricing";
import { convertToTariffs, verifyConversion } from "../src/reservations/tariff-convert";
import { isSellable, periodLength, soldPackage, tariffPeriodFor, type TariffPeriod } from "../src/reservations/tariffs";

// Tarifs par période (docs/tarifs-par-periode.md, décision du gérant du 08/12/2026).
const TODAY = "2026-11-19";
const HEADERS = ["Hôtel", "Ville", "Nuits", "★", "Double", "Triple", "Single"];
const confort = {
  id: "c1", label: "Confort 4★", tableHeaders: HEADERS, mode: "sejour",
  hotels: [
    { id: "h1", hotelId: "vat", name: "Vatan Asur", city: "Istanbul", nights: 7, cols: ["7750", "7650", "10150"] },
    { id: "h2", hotelId: "mar", name: "The Marmaray", city: "Istanbul", nights: 7, cols: ["7900", "7750", "9900"] },
  ],
};
const premium = { id: "c2", label: "Premium 5★", tableHeaders: HEADERS, mode: "sejour", hotels: [{ id: "h3", hotelId: "cher", name: "Cher Hotel", city: "Istanbul", nights: 7, cols: ["9000", "8750", "11650"] }] };
const cols = (d: string, t: string, s: string) => [d, t, s];
const toute: TariffPeriod = {
  id: "base", name: "Toute l'année", from: "01/01", to: "31/12",
  formules: {
    c1: { open: true, hotels: { h1: { open: true, cols: cols("7750", "7650", "10150") }, h2: { open: true, cols: cols("7900", "7750", "9900") } } },
    c2: { open: true, hotels: { h3: { open: true, cols: cols("9000", "8750", "11650") } } },
  },
};
const noel: TariffPeriod = {
  id: "noel", name: "Noël", from: "20/12", to: "05/01", supplement: 300,
  formules: {
    c1: { open: true, hotels: { h1: { open: true, cols: cols("8900", "8800", "11500") }, h2: { open: false } } },
    c2: { open: false },
  },
};
const PKG: Pkg & PackageData = {
  title: "Istanbul", basePrice: 7650, hotelCategories: [confort, premium], suppliments: [],
  departureDates: [{ id: "d1", from: "13/12", to: "20/12" }, { id: "d2", from: "27/12", to: "03/01" }, { id: "d3", from: "10/03", to: "17/03" }],
  tariffPeriods: [toute, noel],
};
const ONLY_WINTER: Pkg & PackageData = { ...PKG, tariffPeriods: [{ ...toute, id: "hiver", name: "Hiver", from: "01/11", to: "28/02" }, noel] };
const body = (category: string, hotelId: string, type: string, dateFrom: string) => ({ category, dateFrom, hotels: JSON.stringify([{ hotelId, rooms: [{ type, qty: 1 }] }]) });
const ctx = (pkg: Pkg, date: string): TripContext => {
  const departure = departureOn(pkg, date, TODAY)!;
  return { pkg: packageForDeparture(pkg, departure), departure, adults: 2, ages: [], infantMaxAge: 2, infantPrice: 0, held: new Map() };
};

describe("période d'un départ", () => {
  it("la plus courte qui contient la date de début l'emporte ; passage d'année", () => {
    expect(tariffPeriodFor(PKG, "13/12")?.name).toBe("Toute l'année");
    expect(tariffPeriodFor(PKG, "27/12")?.name).toBe("Noël");
    expect(tariffPeriodFor(PKG, "03/01")?.name).toBe("Noël");
    expect(periodLength(noel)).toBe(17);
    expect(tariffPeriodFor(ONLY_WINTER, "10/03")).toBeNull();
  });
  it("pas de période = pas en vente ; ancien modèle inchangé", () => {
    expect(isSellable(ONLY_WINTER, { from: "10/03" })).toBe(false);
    expect(isSellable(PKG, { from: "10/03" })).toBe(true);
    expect(isSellable(PKG, { from: "27/12", closed: true })).toBe(false);
    expect(isSellable({}, { from: "10/03" })).toBe(true);
  });
});

describe("voyage tel que vendu", () => {
  it("Noël : seuls les packages et hôtels proposés, prix, supplément et libellé de la période", () => {
    const sold = soldPackage(PKG, PKG.departureDates![1])!;
    expect(sold.pkg.hotelCategories!.map((c) => (c.hotels || []).map((h) => h.name))).toEqual([["Vatan Asur"], []]);
    expect(sold.pkg.hotelCategories![0].hotels![0].cols).toEqual(["8900", "8800", "11500"]);
    expect(sold.departure).toMatchObject({ supplement: 300, label: "Noël", closedFormules: ["Premium 5★"] });
    expect("tariffPeriods" in sold.pkg).toBe(false);
  });
  it("ancien modèle : rien ne change", () => {
    const legacy = { ...PKG, tariffPeriods: undefined };
    delete (legacy as { tariffPeriods?: unknown }).tariffPeriods;
    expect(soldPackage(legacy, legacy.departureDates![1])!.pkg).toBe(legacy);
  });
  it("voyage au prix par personne : prix de la période", () => {
    const pp: PackageData = { basePrice: 8990, hotelCategories: [{ label: "4★", tableHeaders: HEADERS, hotels: [{ name: "A", cols: ["0", "0", "0"] }] }], departureDates: [{ from: "07/12", to: "13/12" }], tariffPeriods: [{ id: "b", name: "Toute l'année", from: "01/01", to: "31/12", pricePerPerson: 9500, formules: {} }] };
    expect(computeServerPrice(pp, { totalPax: 2, dateFrom: "07/12" })).toMatchObject({ total: 19000, verified: true });
    expect(departureFromPrice(pp, pp.departureDates![0], 8990)).toBe(9500);
  });
});

describe("réservation et prix serveur", () => {
  it("cartes « Choisissez votre package » de la période", () => {
    expect(tripCards(ctx(PKG, "2026-12-13")).map((c) => c.name)).toEqual(["Vatan Asur", "The Marmaray", "Cher Hotel"]);
    expect(tripCards(ctx(PKG, "2026-12-27")).map((c) => c.name)).toEqual(["Vatan Asur"]);
  });
  it("prix de la période + supplément par personne ; hôtel ou package non proposé refusé", () => {
    expect(computeServerPrice(PKG, body("Confort 4★", "vat", "Double", "13/12"))).toMatchObject({ total: 15500, verified: true });
    expect(computeServerPrice(PKG, body("Confort 4★", "vat", "Double", "27/12"))).toMatchObject({ total: 2 * 8900 + 2 * 300, verified: true, departureLabel: "Noël" });
    expect(computeServerPrice(PKG, body("Confort 4★", "mar", "Double", "27/12")).verified).toBe(false);
    expect(computeServerPrice(PKG, body("Premium 5★", "cher", "Double", "27/12")).verified).toBe(false);
  });
  it("départ sans tarif : fermé, pas de prix", () => {
    const dep = departuresOf(ONLY_WINTER, TODAY).find((d) => d.from === "10/03")!;
    expect(dep).toMatchObject({ closed: true, withoutTariff: true });
    expect(computeServerPrice(ONLY_WINTER, body("Confort 4★", "vat", "Double", "10/03"))).toMatchObject({ total: null, verified: false });
    expect(departureFromPrice(ONLY_WINTER, ONLY_WINTER.departureDates![2], 7650)).toBeNull();
  });
  it("prix « dès » : chambre la moins chère proposée dans la période, supplément compris", () => {
    expect(departureFromPrice(PKG, PKG.departureDates![0], 7650)).toBe(7650);
    expect(departureFromPrice(PKG, PKG.departureDates![1], 7650)).toBe(8800 + 300);
  });
});

describe("conversion de l'ancien modèle", () => {
  const circuit = {
    id: "c9", label: "Circuit 4★", tableHeaders: HEADERS, mode: "circuit",
    hotels: [{ id: "s1", name: "Caire Hotel", cols: ["9000", "8800", "12000"] }, { id: "s2", name: "Louxor Hotel", cols: ["9000", "8800", "12000"] }],
  };
  const legacy: PackageData & Record<string, unknown> = {
    basePrice: 7650, durationLabel: "8 Jours / 7 Nuits", hotelCategories: [confort, premium, circuit], suppliments: [],
    departureDates: [
      { id: "a", from: "13/12", to: "20/12" },
      { id: "b", from: "25/12", to: "01/01", label: "Vacance New Year", hotelSupplements: [{ category: "Confort 4★", hotelId: "vat", name: "Vatan Asur", rooms: { Double: 1150 } }, { category: "Circuit 4★", name: "Louxor Hotel", rooms: { Double: 500 } }] },
      { id: "c", from: "22/01", to: "29/01", supplement: 300 },
      { id: "d", from: "23/01", to: "30/01", supplement: 300 },
      { id: "e", from: "27/01", to: "03/02" },
    ],
  };
  const out = convertToTariffs(legacy, new Date("2026-12-08T12:00:00Z"))!;
  it("« Toute l'année » + une période par suite de départs à part", () => {
    expect(out.periods.map((p) => `${p.name} ${p.from}→${p.to} (${p.departures.length})`)).toEqual([
      "Toute l'année 01/01→31/12 (2)",
      "Vacance New Year 25/12→25/12 (1)",
      "Supplément +300 DH 22/01→23/01 (2)",
    ]);
    expect(out.data.departureDates!.every((d) => d.supplement === undefined && d.hotelSupplements === undefined && d.label === undefined)).toBe(true);
  });
  it("mêmes prix de réservation partout (séjour, circuit, supplément)", () => {
    const check = verifyConversion(legacy, out.data);
    expect(check.checked).toBeGreaterThan(40);
    expect(check.mismatches).toEqual([]);
  });
  it("voyage déjà à périodes : rien à faire", () => {
    expect(convertToTariffs(out.data)).toBeNull();
  });
});

describe("mise à jour des prix en masse", () => {
  it("fait évoluer les prix des chambres et le supplément de chaque période", () => {
    const data = { data: JSON.stringify(PKG) };
    const { patch } = priceChange(data, { percent: 10, amount: 0, roundTo: 50, apply: { rooms: true, departures: true } });
    const blob = JSON.parse(patch.data);
    expect(blob.tariffPeriods[1].formules.c1.hotels.h1.cols).toEqual(["9800", "9700", "12650"]);
    expect(blob.tariffPeriods[1].supplement).toBe(350);
  });
});

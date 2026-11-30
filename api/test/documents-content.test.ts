import { afterEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_AGENCY } from "../src/agency/agency";
import { priceQuote } from "../src/mobile/quote.core";
import { anchorDate, departureDetails, reservationDeparture } from "../src/pdf/departure";
import { Layout } from "../src/pdf/layout";
import { PdfService } from "../src/pdf/pdf.service";
import { hotelStays } from "../src/pdf/stays";
import { omraServerPrice, omraStays } from "../src/reservations/omra";
import { lineItems, normalizeSupplements, unitPricesOf } from "../src/reservations/pricing";

// Contenu des documents : restauration et séjours des vouchers, Omra par ville,
// prix figés des devis / factures, vols et hôtels du départ (fiche, programme).

const PKG = {
  basePrice: 1000,
  hotelCategories: [
    {
      label: "Confort",
      board: "Demi-pension",
      hotels: [
        { hotelId: "h-ist", name: "Hôtel Bosphore", city: "Istanbul", stars: 4, nights: 4, cols: ["1000", "1500", "2000"] },
        { name: "Riad Cappadoce", city: "Göreme", stars: 3, nights: 3, cols: ["900", "1200", "1800"] },
      ],
    },
  ],
  departureDates: [
    {
      from: "05/12", to: "12/12",
      flights: [
        { number: "TK 618", route: "CMN → IST", date: "05/12", dep: "10:30", arr: "16:45" },
        { number: "TK 617", route: "IST → CMN", date: "12/12", dep: "08:00", arr: "11:10" },
      ],
      stays: [
        { city: "Istanbul", hotel: "Saisi à la main", hotelId: "cat-1", from: "05/12", to: "09/12" },
        { city: "Göreme", hotel: "Riad Cappadoce", from: "09/12", to: "12/12" },
      ],
    },
    { from: "28/12", to: "04/01", flights: [{ number: "AT 900", route: "CMN → IST", date: "27/12", dep: "23:50", arr: "05:10" }, { number: "AT 901", route: "IST → CMN", date: "04/01", dep: "07:00", arr: "10:00" }] },
  ],
};

const NOV = {
  kind: "omra", v: 2, year: 2026, childPrice: 9000,
  departures: [
    { id: "d1", from: "2026-11-25", to: "2026-12-09", stays: [{ city: "makkah", nights: 8 }, { city: "madinah", from: "2026-12-03", to: "2026-12-09" }] },
    { id: "d2", from: "2026-11-28", to: "2026-12-08", stays: [{ city: "madinah", nights: 4 }, { city: "makkah", nights: 6 }] },
  ],
  flights: [{ route: "CASA/JEDDAH", date: "25 NOV", number: "AT 252", dep: "02H35", arr: "10H45" }],
  formulas: [
    { id: "f1", makkah: { name: "اعمار الديوان", nameLatin: "Emaar Diwan", stars: 5, meals: "breakfast" }, madinah: { name: "اعمار طيبة", nameLatin: "Emaar Taiba", stars: 4, meals: "half" }, prices: { quad: 14700, triple: 15500, double: 17200, single: 0 } },
  ],
};

/* ── PdfService avec des doubles (aucune base, aucun réseau) ─────────── */

function pdfService(rows: Record<string, Record<string, unknown>>) {
  const docs = {
    findRow: async (collection: string, id: string) => {
      const data = rows[`${collection}/${id}`];
      if (!data) throw new Error("introuvable");
      return { collection, id, data, created_at: new Date("2026-10-01T10:00:00Z"), updated_at: new Date("2026-10-01T10:00:00Z") };
    },
  };
  const agency = { get: async () => ({ ...DEFAULT_AGENCY, tradeName: "Agence Test", phones: ["+212 600 000 000"] }) };
  const db = { query: async () => ({ rows: [], rowCount: 0 }) };
  return new PdfService(docs as never, agency as never, db as never);
}

/** Ce que le document écrit : sections, couples libellé / valeur, tableaux. */
function capture() {
  const sections: string[] = [];
  const pairs: [string, unknown][][] = [];
  const tables: string[][][] = [];
  vi.spyOn(Layout.prototype, "section").mockImplementation(function (this: Layout, title: string) {
    sections.push(title);
  });
  vi.spyOn(Layout.prototype, "keyValues").mockImplementation(function (this: Layout, p: [string, unknown][]) {
    pairs.push(p);
  });
  const table = Layout.prototype.table;
  vi.spyOn(Layout.prototype, "table").mockImplementation(function (this: Layout, cols, rows, opts) {
    tables.push(rows);
    return table.call(this, cols, rows, opts);
  });
  return { sections, pairs, tables };
}

afterEach(() => vi.restoreAllMocks());

/* ── 1. Voucher : restauration de la formule, hôtels saisis à la main ── */

describe("vouchers et hébergement d'un voyage", () => {
  const r = {
    category: "Confort", travelStart: "2026-12-05", travelEnd: "2026-12-12",
    hotels: [{ hotelId: "h-ist", name: "Hôtel Bosphore", rooms: [{ type: "Double", qty: 1 }] }, { name: "Riad Cappadoce", rooms: [{ type: "Double", qty: 1 }] }],
  };

  it("restauration de la formule ; hôtel sans id retrouvé par son nom (ville, nuits, dates)", () => {
    const stays = hotelStays(r, PKG, r.hotels, { travelStart: r.travelStart, travelEnd: r.travelEnd });
    expect(stays).toEqual([
      expect.objectContaining({ hotelIndex: 0, name: "Hôtel Bosphore", city: "Istanbul", stars: 4, nights: 4, checkIn: "2026-12-05", checkOut: "2026-12-09", board: "Demi-pension" }),
      expect.objectContaining({ hotelIndex: 1, name: "Riad Cappadoce", city: "Göreme", stars: 3, nights: 3, checkIn: "2026-12-09", checkOut: "2026-12-12", board: "Demi-pension" }),
    ]);
  });

  it("le PDF du voucher imprime la restauration de la formule, plus « Petit déjeuner » en dur", async () => {
    const svc = pdfService({ "reservations/r1": { ...r, ref: "FMT-1", packageId: "p1", status: "paid", hotels: JSON.stringify(r.hotels) }, "products/p1": { data: JSON.stringify(PKG) } });
    const out = capture();
    const doc = await svc.render("voucher", "r1");
    expect(doc.buffer.subarray(0, 4).toString()).toBe("%PDF");
    const regimes = out.pairs.map((p) => Object.fromEntries(p)).map((kv) => [kv["Hôtel"], kv["Ville"], kv["Nuits"], kv["Régime"]]);
    expect(regimes).toEqual([["Hôtel Bosphore (4*)", "Istanbul", "4", "Demi-pension"], ["Riad Cappadoce (3*)", "Göreme", "3", "Demi-pension"]]);
    expect(out.sections).toContain("Voucher 2 / 2");
  });
});

/* ── 2. Omra : un hôtel par ville ─────────────────────────────────────── */

describe("Omra : Makkah et Madinah sont deux hôtels", () => {
  it("la réservation écrit un séjour par ville (formule + séjours du départ), l'entrée de prix reste unique", () => {
    const out = omraServerPrice(NOV, { dateFrom: "2026-11-25", hotels: [{ hotelId: "f1", rooms: [{ type: "double", qty: 2 }] }] });
    const stored = JSON.parse(out.hotels!);
    expect(stored).toHaveLength(1);
    expect(stored[0]).toMatchObject({ hotelId: "f1", subtotal: 34400, pax: 2 });
    expect(stored[0].stays).toEqual([
      { city: "Makkah", name: "Emaar Diwan", stars: 5, nights: 8, checkIn: "2026-11-25", checkOut: "2026-12-03", board: "Petit-déjeuner" },
      { city: "Madinah", name: "Emaar Taiba", stars: 4, nights: 6, checkIn: "2026-12-03", checkOut: "2026-12-09", board: "Demi-pension" },
    ]);
    // Ordre du départ (Madinah d'abord), nuits enchaînées.
    expect(omraStays(NOV, "f1", "2026-11-28").map((s) => [s.city, s.checkIn, s.checkOut])).toEqual([["Madinah", "2026-11-28", "2026-12-02"], ["Makkah", "2026-12-02", "2026-12-08"]]);
  });

  it("vouchers : un par ville avec dates, nuits et repas ; ancien dossier sans séjours relu dans le programme", async () => {
    const legacyHotels = [{ hotelId: "f1", name: "Makkah — Emaar Diwan · Madinah — Emaar Taiba", rooms: [{ type: "Chambre double", qty: 2 }], subtotal: 34400, pax: 2 }];
    const blocks = hotelStays({ category: "f1" }, NOV, legacyHotels, { travelStart: "2026-11-25", travelEnd: "2026-12-09" });
    expect(blocks.map((b) => [b.hotelIndex, b.city, b.name, b.nights, b.checkIn, b.checkOut, b.board])).toEqual([
      [0, "Makkah", "Emaar Diwan", 8, "2026-11-25", "2026-12-03", "Petit-déjeuner"],
      [0, "Madinah", "Emaar Taiba", 6, "2026-12-03", "2026-12-09", "Demi-pension"],
    ]);
    // Programme sans la formule (supprimée) : un seul bloc, du départ au retour (comme avant).
    expect(hotelStays({}, { kind: "omra", v: 2 }, legacyHotels, { travelStart: "2026-11-25", travelEnd: "2026-12-09" })).toEqual([
      expect.objectContaining({ name: legacyHotels[0].name, checkIn: "2026-11-25", checkOut: "2026-12-09", nights: 14 }),
    ]);

    const svc = pdfService({
      "reservations/o1": { ref: "OMR-1", packageId: "omra1", status: "paid", category: "f1", travelStart: "2026-11-25", travelEnd: "2026-12-09", dateFrom: "2026-11-25", totalPax: 2, totalEstimate: 34400, hotels: JSON.stringify(legacyHotels) },
      "products/omra1": { data: JSON.stringify(NOV) },
    });
    const out = capture();
    await svc.render("voucher", "o1", { hotel: 0 });
    expect(out.sections.filter((s) => s.startsWith("Voucher"))).toEqual(["Voucher 1 / 2", "Voucher 2 / 2"]);
    expect(out.pairs.map((p) => Object.fromEntries(p)["Ville"])).toEqual(["Makkah", "Madinah"]);
    expect(out.pairs.map((p) => Object.fromEntries(p)["Régime"])).toEqual(["Petit-déjeuner", "Demi-pension"]);
  });
});

/* ── 3. Devis et factures : prix figés à la réservation ───────────────── */

describe("devis et factures : prix unitaires du dossier, pas du catalogue d'aujourd'hui", () => {
  const pkgAtBooking = { basePrice: 1000, suppliments: [{ key: "bursa", label: "Excursion Bursa", pricePerPax: 250 }] };
  const pkgNow = { basePrice: 1400, suppliments: [{ key: "bursa", label: "Excursion Bursa", pricePerPax: 400 }] };
  const supplements = normalizeSupplements(pkgAtBooking, [{ key: "bursa", qty: 2 }], 2, true);
  const r = { packageTitle: "Istanbul", totalPax: 2, supplements, unitPrices: unitPricesOf(pkgAtBooking), totalEstimate: 2500 };

  it("lignes au prix de la réservation après une hausse du catalogue : elles somment au total", () => {
    const items = lineItems(r, pkgNow);
    expect(items.map((i) => [i.label, i.unit, i.amount])).toEqual([
      ["Forfait Istanbul", 1000, 2000],
      ["Supplément : Excursion Bursa", 250, 500],
    ]);
    // Écart réel (geste commercial saisi à la main) : toujours une ligne d'ajustement.
    expect(lineItems({ ...r, totalEstimate: 2300 }, pkgNow).at(-1)).toMatchObject({ label: "Remise / ajustement", amount: -200 });
  });

  it("ancien dossier sans prix enregistrés : catalogue actuel s'il retombe sur le total, sinon une ligne « Séjour »", () => {
    const legacy = { packageTitle: "Istanbul", category: "Confort", totalPax: 2, supplements: [{ key: "bursa", qty: 2 }], totalEstimate: 2500 };
    expect(lineItems(legacy, pkgAtBooking).map((i) => i.amount)).toEqual([2000, 500]);
    const after = lineItems({ ...legacy, discounts: [{ amount: 100, reason: "Fidélité" }], totalEstimate: 2400 }, pkgNow);
    expect(after).toEqual([
      { label: "Séjour Istanbul — formule Confort", quantity: "2 pers.", amount: 2500 },
      { label: "Remise — Fidélité", quantity: "", amount: -100 },
    ]);
    expect(after.reduce((s, i) => s + i.amount, 0)).toBe(2400);
  });

  it("bébés de la réservation en ligne : leur ligne, plus d'ajustement", () => {
    const items = lineItems({ ...r, infants: 1, infantPrice: 300, totalEstimate: 2800 }, pkgNow);
    expect(items.at(-1)).toEqual({ label: "Bébés", quantity: "1 bébé", unit: 300, amount: 300 });
    expect(items.some((i) => /ajustement/i.test(i.label))).toBe(false);
  });

  it("devis de l'app mobile : prix unitaires enregistrés dans le dossier fictif", () => {
    const q = priceQuote({ id: "p1", data: { title: "Java", data: JSON.stringify({ basePrice: 1000, departureDates: [{ from: "04/07", to: "11/07" }] }) } }, { packageId: "p1", departureFrom: "04/07", pax: 2 }, new Date("2026-05-01T00:00:00Z"));
    expect(q.verified).toBe(true);
    expect(q.reservation.unitPrices).toEqual({ basePerPax: 1000 });
    expect(lineItems(q.reservation, { basePrice: 2000 })[0]).toMatchObject({ unit: 1000, amount: 2000 });
  });
});

/* ── 4. Vols et hôtels du départ sur les documents client ─────────────── */

describe("vols et hôtels par étape du départ", () => {
  it("dates JJ/MM rapportées à l'année du départ (veille du départ, retour après le 31/12)", () => {
    expect(anchorDate("05/12", "2026-12-05")).toBe("2026-12-05");
    expect(anchorDate("27/12", "2026-12-28")).toBe("2026-12-27");
    expect(anchorDate("04/01", "2026-12-28")).toBe("2027-01-04");
    expect(anchorDate("2027-01-04", "2026-12-28")).toBe("2027-01-04");
    expect(anchorDate("25 NOV", "2026-11-25")).toBeNull();
  });

  it("départ du dossier, hôtel du catalogue résolu (nom, adresse, téléphone)", () => {
    const dep = reservationDeparture(PKG, { dateFrom: "05/12", dateTo: "12/12" }, "2026-12-05");
    const out = departureDetails(PKG, dep, "2026-12-05", new Map([["cat-1", { name: "Hôtel Bosphore Palace", address: "Sultanahmet, Istanbul", phone: "+90 212 000 00 00" }]]));
    expect(out.flights.map((f) => [f.number, f.date, f.dep, f.arr])).toEqual([["TK 618", "2026-12-05", "10:30", "16:45"], ["TK 617", "2026-12-12", "08:00", "11:10"]]);
    expect(out.stays).toEqual([
      { city: "Istanbul", hotel: "Hôtel Bosphore Palace", hotelId: "cat-1", address: "Sultanahmet, Istanbul", phone: "+90 212 000 00 00", from: "2026-12-05", to: "2026-12-09", nights: 4 },
      { city: "Göreme", hotel: "Riad Cappadoce", hotelId: null, address: "", phone: "", from: "2026-12-09", to: "2026-12-12", nights: 3 },
    ]);
    // Départ retrouvé par sa date réelle quand dateFrom est en ISO.
    expect(reservationDeparture(PKG, { dateFrom: "2026-12-28" }, "2026-12-28")?.from).toBe("28/12");
    // Omra : vols du programme, date du flyer gardée telle quelle.
    const omra = departureDetails(NOV, reservationDeparture(NOV, {}, "2026-11-25"), "2026-11-25");
    expect(omra.flights).toEqual([{ number: "AT 252", route: "CASA/JEDDAH", date: null, dateText: "25 NOV", dep: "02H35", arr: "10H45" }]);
    expect(omra.stays).toEqual([]);
  });

  it("fiche de réservation : « Vols » et « Hébergement » ; programme : vols sans hébergement", async () => {
    const rows = {
      "reservations/r2": { ref: "FMT-2", packageId: "p1", packageTitle: "Istanbul", status: "confirmed", category: "Confort", dateFrom: "05/12", dateTo: "12/12", travelStart: "2026-12-05", travelEnd: "2026-12-12", totalPax: 2, totalEstimate: 3000, hotels: JSON.stringify([{ hotelId: "h-ist", name: "Hôtel Bosphore", rooms: [{ type: "Double", qty: 1 }], subtotal: 3000 }]) },
      "products/p1": { data: JSON.stringify(PKG) },
      "hotels/cat-1": { name: "Hôtel Bosphore Palace", city: "Istanbul", address: "Sultanahmet", phone: "+90 212 000 00 00" },
    };
    for (const type of ["reservation", "programme"] as const) {
      const out = capture();
      const doc = await pdfService(rows).render(type, "r2");
      expect(doc.buffer.subarray(0, 4).toString()).toBe("%PDF");
      expect(out.tables.flat()).toEqual(expect.arrayContaining([["TK 618", "CMN → IST", "05/12/2026", "10:30", "16:45"]]));
      if (type === "reservation") {
        expect(out.sections).toEqual(expect.arrayContaining(["Vols", "Hébergement"]));
        expect(out.tables.flat()).toEqual(expect.arrayContaining([["Istanbul", "Hôtel Bosphore Palace", "Sultanahmet\nTél. +90 212 000 00 00", "05/12/2026", "09/12/2026", "4"]]));
      } else {
        // Programme seul (demande du gérant du 30/11) : vols, aucune section d'hébergement.
        expect(out.sections).toContain("Vols");
        expect(out.sections.some((x) => x.startsWith("Hébergement"))).toBe(false);
      }
      vi.restoreAllMocks();
    }
    // Départ sans vols ni étapes : pas de section vide.
    const out = capture();
    await pdfService({ ...rows, "products/p1": { data: JSON.stringify({ ...PKG, departureDates: [{ from: "05/12", to: "12/12" }] }) } }).render("reservation", "r2");
    expect(out.sections).not.toContain("Vols");
  });
});

/* ── Programme d'un voyage du catalogue, sans dossier (WhatsApp) ─────── */

describe("programme du voyage sans dossier (envoyé sur WhatsApp)", () => {
  it("voyage : en bref, itinéraire, inclus, sans hébergement ni prix ; Omra : départs à venir, hôtels Makkah / Madinah", async () => {
    const days = [{ num: "1", title: "Arrivée à Istanbul", activities: [{ label: "Transfert à l'hôtel" }, { label: "Croisière", optional: true }] }];
    const rows = {
      "products/p1": { title: "Istanbul & Cappadoce", status: "active", data: JSON.stringify({ ...PKG, durationLabel: "8 jours", days, sections: [{ title: "Inclus", items: [{ text: "Vols" }] }] }) },
      "products/o1": { title: "Omra", status: "active", data: JSON.stringify({ ...NOV, departures: [...NOV.departures, { id: "d3", from: "2099-03-01", to: "2099-03-12", stays: [{ city: "makkah", nights: 6 }, { city: "madinah", nights: 5 }] }], text: { fr: { title: "Omra de printemps", includes: ["Visa", "Vols"] } } }) },
    };
    let out = capture();
    const trip = await pdfService(rows).renderPackageProgramme("p1");
    expect(trip.buffer.subarray(0, 4).toString()).toBe("%PDF");
    expect(trip.filename).toBe("Programme-Istanbul-Cappadoce.pdf");
    expect(out.sections).toEqual(expect.arrayContaining(["En bref", "Itinéraire", "Inclus"]));
    expect(out.sections.some((x) => x.startsWith("Hébergement"))).toBe(false);
    expect(JSON.stringify(out.tables)).not.toMatch(/1000|1500/);
    vi.restoreAllMocks();

    out = capture();
    const omra = await pdfService(rows).renderPackageProgramme("o1");
    expect(omra.buffer.subarray(0, 4).toString()).toBe("%PDF");
    expect(omra.title).toBe("Omra de printemps");
    expect(out.sections).toEqual(expect.arrayContaining(["Prochains départs", "Hébergement", "Inclus"]));
    // Départs à venir triés (aucun antérieur à aujourd'hui), prix absents.
    expect(out.tables[0].at(-1)).toEqual(["01/03/2099", "12/03/2099", expect.stringContaining("6 n.")]);
    const today = new Date().toISOString().slice(0, 10);
    for (const [start] of out.tables[0]) expect(start.split("/").reverse().join("-") >= today).toBe(true);
    expect(JSON.stringify(out.tables)).not.toMatch(/14700|15500/);
  });
});

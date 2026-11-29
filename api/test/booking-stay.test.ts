import { describe, expect, it } from "vitest";
import {
  chosenSupplements,
  childBands,
  departureOn,
  departuresOf,
  exactCombinations,
  heldRooms,
  omraFormulas,
  omraQuote,
  optionKey,
  parseAges,
  parseOptionKey,
  parsePlaces,
  soldPax,
  supplementOffers,
  tripCards,
  wholeRoomType,
  type Pkg,
  type TripContext,
} from "../src/booking/stay";
import { omraServerPrice } from "../src/reservations/omra";
import { categoryRoomTypes, computeServerPrice } from "../src/reservations/pricing";

const TODAY = "2026-11-19";
const HEADERS = ["Hôtel", "Ville", "Nuits", "★", "Triple", "Double", "Single", "2–5 ans"];
const PKG: Pkg = {
  title: "Istanbul",
  hotelCategories: [{
    label: "Confort",
    tableHeaders: HEADERS,
    hotels: [
      { hotelId: "h1", name: "Hôtel A", city: "Istanbul", nights: 7, stars: 4, cols: ["9000", "10000", "13000", "5000"], allotment: [0, 2, 0, 0], blockWhenFull: true },
      { hotelId: "h2", name: "Hôtel B", city: "Istanbul", nights: 7, stars: 5, cols: ["", "12000", "16000", ""], allotment: [0, 1, 1, 0], blockWhenFull: false },
    ],
  }],
  departureDates: [{ id: "d1", from: "13/12", to: "20/12", supplement: 500, capacity: 10, guaranteed: true }, { id: "d2", from: "10/01", to: "17/01" }],
  suppliments: [
    { id: "s1", key: "bosphore", label: "Croisière sur le Bosphore", pricePerPax: 300 },
    { id: "s2", key: "visa", label: "Visa", pricePerPax: 200, mandatory: true },
  ],
};
const dep = departureOn(PKG, "2026-12-13", TODAY)!;
const ctx = (o: Partial<TripContext> = {}): TripContext => ({ pkg: PKG, departure: dep, adults: 2, ages: [], infantMaxAge: 2, infantPrice: 0, held: new Map(), ...o });
const keys = (pkg: Pkg, c: Partial<TripContext>, hotelId: string) => tripCards({ ...ctx(c), pkg }).find((h) => h.hotelId === hotelId)?.options.map((o) => o.key) ?? [];
const row = (id: string, data: Record<string, unknown>) => ({ id, data: { status: "pending", packageId: "p1", ...data }, created_at: new Date("2026-11-18T10:00:00Z") });

describe("départs : année résolue côté API", () => {
  it("JJ/MM → prochaine occurrence ; janvier passe à l'année suivante", () => {
    expect(departuresOf(PKG, TODAY).map((d) => [d.date, d.to])).toEqual([["2026-12-13", "2026-12-20"], ["2027-01-10", "2027-01-17"]]);
    expect(dep).toMatchObject({ supplement: 500, capacity: 10, guaranteed: true, closed: false, from: "13/12" });
  });
  it("Omra : dates ISO, capacité en pèlerins, séjours", () => {
    const omra = departuresOf(OMRA, TODAY)[0];
    expect(omra).toMatchObject({ date: "2026-11-25", to: "2026-12-09", capacity: 40, stays: [{ city: "makkah", nights: 8 }, { city: "madinah", nights: 6 }] });
  });
});

describe("combinaisons de chambres", () => {
  const trip = [{ type: "Triple", capacity: 3 }, { type: "Double", capacity: 2 }, { type: "Single", capacity: 1 }];
  const all = (n: number, types = trip) => exactCombinations(n, types).map((c) => optionKey(c, types)).sort();
  it("chaque lit occupé, aucune autre forme", () => {
    expect(all(1)).toEqual(["Single:1"]);
    expect(all(2)).toEqual(["Double:1", "Single:2"]);
    expect(all(3)).toEqual(["Double:1|Single:1", "Single:3", "Triple:1"]);
    expect(all(4)).toContain("Double:2");
    expect(all(4).every((k) => [...parseOptionKey(k)!].reduce((s, [t, q]) => s + q * trip.find((x) => x.type === t)!.capacity, 0) === 4)).toBe(true);
    expect(all(0)).toEqual([]);
  });
  it("Omra : la quadruple compte", () => {
    const omra = [{ type: "Quadruple", capacity: 4 }, ...trip];
    expect(all(4, omra)).toEqual(expect.arrayContaining(["Quadruple:1", "Double:2", "Triple:1|Single:1"]));
  });
  it("clé stable aller-retour, clés mal formées refusées", () => {
    expect(optionKey(parseOptionKey("Single:1|Double:1")!, trip)).toBe("Double:1|Single:1");
    for (const bad of ["", "Double", "Double:0", "Double:1|Double:1", "x".repeat(300)]) expect(parseOptionKey(bad)).toBeNull();
  });
  it("affichage : 2 → Double ou chacun sa chambre ; 3 → Triple, Double + Single ou 3 Singles ; 4 → 2 Doubles, Triple + Single ou 4 Singles", () => {
    expect(keys(PKG, { adults: 1 }, "h1")).toEqual(["Single:1"]);
    expect(keys(PKG, { adults: 2 }, "h1")).toEqual(["Double:1", "Single:2"]);
    expect(keys(PKG, { adults: 3 }, "h1")).toEqual(["Triple:1", "Double:1|Single:1", "Single:3"]);
    expect(keys(PKG, { adults: 4 }, "h1").sort()).toEqual(["Double:2", "Single:4", "Triple:1|Single:1"]);
  });
  it("plus rien avec une seule single : deux singles proposées", () => {
    const held = new Map([["h1|double", 2]]);
    expect(keys(PKG, { adults: 2, held }, "h1")).toEqual(["Single:2"]);
  });
  it("Twin proposé quand le voyage en a (2 personnes)", () => {
    const pkg: Pkg = { ...PKG, hotelCategories: [{ label: "Twin", tableHeaders: ["Hôtel", "Ville", "Nuits", "★", "Double", "Twin"], hotels: [{ hotelId: "t1", name: "T", city: "X", cols: ["8000", "7500"] }] }] };
    expect(keys(pkg, { adults: 2 }, "t1").sort()).toEqual(["Double:1", "Twin:1"]);
    expect(categoryRoomTypes(pkg.hotelCategories![0]).map((t) => [t.label, t.beds])).toEqual([["Double", 2], ["Twin", 2]]);
  });
});

describe("prix : mêmes règles que pricing.ts", () => {
  it("par personne et total, supplément de départ compris", () => {
    const h1 = tripCards(ctx()).find((h) => h.hotelId === "h1")!;
    expect(h1).toMatchObject({ name: "Hôtel A", city: "Istanbul", stars: 4, nights: 7, formula: "Confort", itinerary: [] });
    expect(h1.options[0]).toMatchObject({ key: "Double:1", rooms: [{ type: "Double", qty: 1, capacity: 2 }], total: 2 * 10000 + 2 * 500, perPerson: 10500, onRequest: false });
    const legacy = computeServerPrice(PKG, { hotels: [{ hotelId: "h1", rooms: [{ type: "Double", qty: 1 }] }], category: "Confort", dateFrom: "13/12", dateTo: "20/12" });
    expect(legacy.total).toBe(h1.options[0].total);
  });
  it("enfants par âge : bébé gratuit sans lit, 2–5 ans au tarif enfant, au-delà un lit au tarif adulte", () => {
    expect(childBands(PKG, [1, 4, 9], 2)).toEqual([{ age: 1, band: "bébé" }, { age: 4, band: "2–5 ans" }, { age: 9, band: "adulte" }]);
    const h1 = tripCards(ctx({ ages: [1, 4, 9] })).find((h) => h.hotelId === "h1")!;
    const triple = h1.options.find((o) => o.key === "Triple:1")!;
    expect(triple.total).toBe(9000 * 3 + 5000 + 500 * 4);
    expect(triple.pax).toBe(4);
    expect(triple.hotels[0].rooms).toEqual([{ type: "Triple", qty: 1 }, { type: "2–5 ans", qty: 1 }]);
    // Hôtel B sans tarif enfant : l'enfant de 4 ans prend un lit au tarif adulte.
    const h2 = tripCards(ctx({ ages: [4] })).find((h) => h.hotelId === "h2")!;
    expect(h2.options.map((o) => o.key)).toEqual(["Double:1|Single:1"]);
  });
  it("tarif bébé de l'agence ajouté au total", () => {
    const h1 = tripCards(ctx({ ages: [0], infantPrice: 1500 })).find((h) => h.hotelId === "h1")!;
    expect(h1.options[0].total).toBe(2 * 10000 + 2 * 500 + 1500);
  });
  it("au plus deux enfants ou bébés partagent une chambre", () => {
    expect(keys(PKG, { adults: 1, ages: [0, 3, 4] }, "h1")).toEqual([]);
    expect(keys(PKG, { adults: 1, ages: [0, 3] }, "h1")).toEqual(["Single:1"]);
  });
  it("voyage tarifé par personne : une carte unique", () => {
    const pkg: Pkg = { title: "Week-end", basePrice: 3000, departureDates: [{ from: "13/12", to: "15/12", supplement: 100 }] };
    const cards = tripCards({ ...ctx(), pkg, departure: departureOn(pkg, "2026-12-13", TODAY)!, ages: [5] });
    expect(cards).toHaveLength(1);
    expect(cards[0].options[0]).toMatchObject({ key: "pax", total: 3 * 3100, perPerson: 3100 });
  });
});

describe("colonnes abrégées des agences (« DBL / pers. », « TRPL », « single »)", () => {
  // Structure réelle d'un voyage en prod (Istanbul) : prix par personne, libellés abrégés, une
  // colonne d'information « Cat. » sans chambre.
  const REAL: Pkg = {
    title: "Séjour à Istanbul",
    hotelCategories: [
      { label: "Confort", tableHeaders: ["Hôtel", "Ville", "Nuits", "★", "DBL / pers.", "TRPL / pers.", "single"], hotels: [{ hotelId: "m1", name: "The Marmaray", cols: ["7750", "7600", "9800"], allotment: [], blockWhenFull: false }] },
      { label: "Premium", tableHeaders: ["Hôtel", "Ville", "Nuits", "★", "DBL / pers.", "TRPL / pers.", "SGL / pers."], hotels: [{ hotelId: "p1", name: "Golden Age", cols: ["9250", "8900", "12350"], allotment: [4, 0, 0], blockWhenFull: true }] },
    ],
    departureDates: [{ id: "d1", from: "13/12", to: "20/12", capacity: 10 }],
  };
  const real = (o: Partial<TripContext> = {}) => tripCards({ ...ctx(o), pkg: REAL, departure: departureOn(REAL, "2026-12-13", TODAY)! });

  it("capacité reconnue, nom affiché propre, unité du prix inchangée (par personne)", () => {
    const types = categoryRoomTypes(REAL.hotelCategories![1]);
    expect(types.map((t) => [t.label, t.beds, t.paxPerRoom, t.display])).toEqual([
      ["DBL / pers.", 2, 1, "Double"], ["TRPL / pers.", 3, 1, "Triple"], ["SGL / pers.", 1, 1, "Single"],
    ]);
  });
  it("2 adultes : une chambre double au prix par personne × 2, dans chaque formule", () => {
    const cards = real();
    expect(cards.map((c) => c.formula)).toEqual(["Confort", "Premium"]);
    const marmaray = cards[0].options.find((o) => o.key === "DBL / pers.:1")!;
    expect(marmaray).toMatchObject({ total: 2 * 7750, perPerson: 7750, rooms: [{ type: "DBL / pers.", qty: 1, capacity: 2, label: "Double" }] });
    // Enregistré dans l'unité de la colonne (2 personnes au tarif DBL) : le recalcul donne le même prix.
    expect(marmaray.hotels[0].rooms).toEqual([{ type: "DBL / pers.", qty: 2 }]);
    expect(computeServerPrice(REAL, { hotels: [{ hotelId: "m1", rooms: marmaray.hotels[0].rooms }], category: "Confort", dateFrom: "13/12", dateTo: "20/12" }).total).toBe(marmaray.total);
  });
  it("2 adultes + 1 enfant sans tarif enfant : triple, ou double + single — plus jamais 3 singles", () => {
    const opts = real({ ages: [4] })[0].options.map((o) => [o.key, o.total]);
    expect(opts).toEqual([["TRPL / pers.:1", 3 * 7600], ["DBL / pers.:1|Single:1", 2 * 7750 + 9800]]);
  });
  it("ancien dossier « 1× TRPL / pers. » (1 personne) : prix inchangé", () => {
    expect(computeServerPrice(REAL, { hotels: [{ hotelId: "m1", rooms: [{ type: "TRPL / pers.", qty: 1 }] }], category: "Confort", dateFrom: "13/12", dateTo: "20/12" }).total).toBe(7600);
  });
  it("contingent par personne : 4 places DBL = 2 chambres doubles", () => {
    const held = heldRooms([row("x", { travelStart: "2026-12-13", hotels: [{ hotelId: "p1", name: "Golden Age", rooms: [{ type: "DBL / pers.", qty: 2 }] }] })], "2026-12-13");
    expect(real({ held }).find((c) => c.hotelId === "p1")!.options.map((o) => o.key)).toContain("DBL / pers.:1");
    const full = heldRooms([row("x", { travelStart: "2026-12-13", hotels: [{ hotelId: "p1", name: "Golden Age", rooms: [{ type: "DBL / pers.", qty: 4 }] }] })], "2026-12-13");
    expect(real({ held: full }).find((c) => c.hotelId === "p1")?.options.map((o) => o.key) ?? []).not.toContain("DBL / pers.:1");
  });
});

describe("stock par départ", () => {
  const rows = [
    row("r1", { dateFrom: "13/12", dateTo: "20/12", travelStart: "2026-12-13", totalPax: 2, hotels: JSON.stringify([{ hotelId: "h1", rooms: [{ type: "Double", qty: 1 }] }]) }),
    row("r2", { travelStart: "2026-12-13", totalPax: 2, hotels: [{ hotelId: "h1", rooms: [{ type: "Double", qty: 1 }] }, { hotelId: "h2", rooms: [{ type: "Double", qty: 1 }] }] }),
    row("r3", { status: "cancelled", travelStart: "2026-12-13", totalPax: 4, hotels: [{ hotelId: "h1", rooms: [{ type: "Double", qty: 2 }] }] }),
    row("r4", { travelStart: "2027-01-10", totalPax: 2, hotels: [{ hotelId: "h1", rooms: [{ type: "Double", qty: 1 }] }] }),
    row("r5", { travelStart: "2026-12-13", status: "confirmed", totalPax: 1, hotels: [{ name: "Hôtel Sans Id", rooms: [{ type: "Single", qty: 1 }] }] }),
  ];
  it("chambres tenues : dossiers actifs du même départ, anciens et nouveaux ensemble", () => {
    const held = heldRooms(rows, "2026-12-13");
    expect(held.get("h1|double")).toBe(2);
    expect(held.get("h2|double")).toBe(1);
    expect(held.get("nom:hôtel sans id|single")).toBe(1);
    expect(heldRooms(rows, "2026-12-13", "r1").get("h1|double")).toBe(1);
    expect(soldPax(rows, "2026-12-13")).toBe(5);
  });
  it("contingent bloquant épuisé : la combinaison disparaît ; non bloquant : « sur demande »", () => {
    const held = heldRooms(rows, "2026-12-13");
    const cards = tripCards(ctx({ held }));
    expect(cards.find((h) => h.hotelId === "h1")?.options.map((o) => o.key)).toEqual(["Single:2"]);
    expect(cards.find((h) => h.hotelId === "h2")?.options[0]).toMatchObject({ key: "Double:1", onRequest: true });
    // Validation d'un choix : la combinaison épuisée reste connue, marquée bloquée.
    expect(tripCards(ctx({ held }), true).find((h) => h.hotelId === "h1")?.options.find((o) => o.key === "Double:1")?.blocked).toBe(true);
  });
  it("hôtel sans combinaison : absent ; plus rien → liste vide", () => {
    const cat = PKG.hotelCategories![0];
    const noSingle: Pkg = { ...PKG, hotelCategories: [{ ...cat, hotels: [cat.hotels![0], { ...cat.hotels![1], cols: ["", "12000", "", ""] }] }] };
    expect(tripCards({ ...ctx({ adults: 1 }), pkg: noSingle }).map((h) => h.hotelId)).toEqual(["h1"]);
    expect(tripCards(ctx({ adults: 1, ages: [0, 1, 0] }))).toEqual([]);
  });
});

describe("circuit : une seule carte avec l'itinéraire", () => {
  const CIRCUIT: Pkg = {
    ...PKG,
    hotelCategories: [{
      label: "Découverte", tableHeaders: HEADERS,
      hotels: [
        { hotelId: "c1", name: "Istanbul Inn", city: "Istanbul", nights: 3, cols: ["4000", "5000", "7000", ""], allotment: [0, 1, 0, 0], blockWhenFull: true },
        { hotelId: "c2", name: "Cappadoce Cave", city: "Cappadoce", nights: 2, cols: ["", "3000", "4000", ""] },
      ],
    }],
  };
  it("prix de la formule payé une fois (jamais la somme des étapes), stock par étape", () => {
    const [card] = tripCards({ ...ctx({ adults: 2 }), pkg: CIRCUIT });
    expect(card).toMatchObject({ hotelId: "circuit-0", name: "Découverte", nights: 5, itinerary: [{ name: "Istanbul Inn", city: "Istanbul", nights: 3 }, { name: "Cappadoce Cave", city: "Cappadoce", nights: 2 }] });
    // Étapes aux prix différents (ancienne saisie) : le plus élevé, une fois — pas 5000 + 3000.
    expect(card.options[0]).toMatchObject({ key: "Double:1", total: 2 * 5000 + 2 * 500 });
    expect(card.options[0].hotels.map((h) => h.subtotal)).toEqual([10000, 0]);
    const held = new Map([["c1|double", 1]]);
    expect(tripCards({ ...ctx({ adults: 2, held }), pkg: CIRCUIT })[0].options.map((o) => o.key)).toEqual(["Single:2"]);
  });
});

const OMRA: Pkg = {
  kind: "omra", v: 2, year: 2026, childPrice: 9000,
  departures: [{ id: "d1", from: "2026-11-25", to: "2026-12-09", capacity: 40, stays: [{ city: "makkah", nights: 8 }, { city: "madinah", nights: 6 }] }],
  formulas: [
    { id: "f1", makkah: { name: "Emaar Diwan", stars: 4 }, madinah: { name: "Emaar Taiba" }, prices: { quad: 14700, triple: 15500, double: 17200, single: 0 } },
    { id: "f2", makkah: { name: "Fairmont" }, madinah: { name: "" }, prices: { quad: 26800 }, closed: true },
  ],
};

describe("Omra : réservation par place", () => {
  const oDep = departureOn(OMRA, "2026-11-25", TODAY)!;
  const quote = (o: Partial<Parameters<typeof omraQuote>[2]>) => omraQuote(OMRA, oDep, { formulaId: "f1", men: 1, women: 2, ages: [], places: [], wholeRoom: false, ...o }, { maxAge: 2, price: 0 });
  it("formules ouvertes avec l'itinéraire Makkah / Madinah", () => {
    expect(omraFormulas(OMRA, oDep)).toEqual([expect.objectContaining({ formulaId: "f1", fromPrice: 14700, itinerary: [{ name: "Emaar Diwan", city: "Makkah", nights: 8, stars: 4 }, { name: "Emaar Taiba", city: "Madinah", nights: 6, stars: null }] })]);
  });
  it("places du même sexe : prix identique à omraServerPrice", () => {
    const out = quote({ places: [{ type: "quad", gender: "m", count: 1 }, { type: "double", gender: "f", count: 2 }] });
    const legacy = omraServerPrice(OMRA, { dateFrom: "2026-11-25", hotels: [{ hotelId: "f1", rooms: [{ type: "quad", qty: 1 }, { type: "double", qty: 2 }] }] });
    expect(out).toMatchObject({ ok: true, total: legacy.total, pax: 3 });
  });
  it("enfants : tarif enfant sans place jusqu'à 11 ans, place au-delà, bébés au tarif agence", () => {
    expect(childBands(OMRA, [1, 7, 14], 2).map((c) => c.band)).toEqual(["bébé", "enfant", "adulte"]);
    const out = quote({ men: 1, women: 1, ages: [1, 7, 14], places: [{ type: "triple", gender: "m", count: 2 }, { type: "triple", gender: "f", count: 1 }] });
    expect(out).toMatchObject({ ok: true, total: 15500 * 3 + 9000, pax: 5 });
  });
  it("refus : nombre de places, sexe, type non proposé, formule fermée", () => {
    expect(quote({ places: [{ type: "quad", gender: "m", count: 2 }] })).toMatchObject({ ok: false });
    expect(quote({ places: [{ type: "quad", gender: "m", count: 3 }] })).toMatchObject({ ok: false, reason: expect.stringContaining("même sexe") });
    expect(quote({ places: [{ type: "single", gender: "m", count: 1 }, { type: "double", gender: "f", count: 2 }] })).toMatchObject({ ok: false, reason: expect.stringContaining("non proposé") });
    expect(quote({ formulaId: "f2", places: [{ type: "quad", gender: "m", count: 3 }] })).toMatchObject({ ok: false, reason: expect.stringContaining("Formule") });
  });
  it("chambre entière : groupe mixte qui remplit exactement la chambre", () => {
    expect(wholeRoomType({ quad: 1, triple: 1, double: 1, single: 0 }, 3)).toBe("triple");
    expect(wholeRoomType({ quad: 1, triple: 0, double: 1, single: 1 }, 3)).toBeNull();
    expect(quote({ wholeRoom: true, places: [{ type: "triple", gender: "m", count: 2 }, { type: "triple", gender: "f", count: 1 }] })).toMatchObject({ ok: true, wholeRoom: true });
    expect(quote({ wholeRoom: true, places: [{ type: "quad", gender: "m", count: 3 }] })).toMatchObject({ ok: false });
  });
  it("places : forme validée", () => {
    expect(parsePlaces([{ type: "quad", gender: "f", count: 2 }])).toEqual([{ type: "quad", gender: "f", count: 2 }]);
    for (const bad of [[], [{ type: "suite", gender: "f", count: 1 }], [{ type: "quad", gender: "x", count: 1 }], [{ type: "quad", gender: "m", count: 0 }], "x"]) expect(parsePlaces(bad)).toBeNull();
  });
});

describe("groupe et compléments", () => {
  it("âges : liste « 4,9 » ou tableau, entiers de 0 à 17", () => {
    expect(parseAges("4,9")).toEqual([4, 9]);
    expect(parseAges([0, 17])).toEqual([0, 17]);
    expect(parseAges(undefined)).toEqual([]);
    for (const bad of ["4,x", [18], [2.5], "1,1,1,1,1,1,1,1,1,1,1"]) expect(parseAges(bad)).toBeNull();
  });
  it("compléments par personne ; obligatoires pour tous", () => {
    expect(chosenSupplements(PKG, [{ id: "s1", persons: 1 }], 3)).toEqual([
      { key: "bosphore", label: "Croisière sur le Bosphore", qty: 1, pricePerPax: 300, price: 300 },
      { key: "visa", label: "Visa", qty: 3, pricePerPax: 200, price: 600 },
    ]);
    expect(chosenSupplements(PKG, [{ id: "s2", persons: 0 }], 2)).toEqual([{ key: "visa", label: "Visa", qty: 2, pricePerPax: 200, price: 400 }]);
    expect(chosenSupplements(PKG, [{ id: "s1", persons: 4 }], 3)).toMatchObject({ error: expect.stringContaining("entre 0 et 3") });
    expect(chosenSupplements(PKG, [{ id: "zz", persons: 1 }], 3)).toMatchObject({ error: expect.stringContaining("inconnu") });
  });
  it("détail d'un complément : texte, inclus, jours du programme liés (dans l'ordre du programme)", () => {
    const pkg: Pkg = {
      ...PKG,
      days: [
        { id: 1, num: "01", title: "Arrivée", activities: [{ label: "Transfert" }] },
        { id: 6, num: "06", title: "Bosphore by Night", activities: [{ label: "Croisière dîner" }, { label: "Spectacles traditionnels" }, { label: " " }] },
      ],
      suppliments: [
        { id: "s1", key: "bosphore", label: "Croisière sur le Bosphore", pricePerPax: 300, description: " Soirée sur le Bosphore. ", includes: ["Dîner", "", "Spectacle"], dayIds: [6, 99] },
        { id: "s2", key: "visa", label: "Visa", pricePerPax: 200, mandatory: true },
      ],
    } as Pkg;
    const [cruise, visa] = supplementOffers(pkg);
    expect(cruise).toMatchObject({ description: "Soirée sur le Bosphore.", includes: ["Dîner", "Spectacle"], days: [{ num: "06", title: "Bosphore by Night", activities: ["Croisière dîner", "Spectacles traditionnels"] }] });
    expect(visa).toMatchObject({ description: "", includes: [], days: [] });
  });
});

describe("tarifs des hôtels par départ (docs/tarifs-par-depart.md)", () => {
  const noel: Pkg = {
    ...PKG,
    departureDates: [{ id: "d1", from: "13/12", to: "20/12", supplement: 500, label: "Haute saison · Noël", hotelSupplements: [{ category: "Confort", hotelId: "h1", name: "Hôtel A", rooms: { Double: 1000, Single: 2000 } }] }],
  };
  const d = departureOn(noel, "2026-12-13", TODAY)!;

  it("le départ porte son libellé (enregistré sur le dossier)", () => {
    expect(d.label).toBe("Haute saison · Noël");
    expect(departureOn(PKG, "2026-12-13", TODAY)!.label).toBe("");
  });

  it("packages disponibles : prix du départ, supplément de l'hôtel à part dans l'hébergement", () => {
    const a = tripCards({ ...ctx(), pkg: noel, departure: d }).find((h) => h.hotelId === "h1")!;
    const dbl = a.options.find((o) => o.rooms.length === 1 && o.rooms[0].type === "Double" && o.rooms[0].qty === 1)!;
    // 2 × 10 000 + 2 × 1 000 (hôtel) + 2 × 500 (départ)
    expect(dbl.total).toBe(23000);
    expect(dbl.hotels[0]).toMatchObject({ subtotal: 20000, seasonSupplement: 2000 });
    // Hôtel B : pas de supplément propre, seulement celui du départ.
    const b = tripCards({ ...ctx(), pkg: noel, departure: d }).find((h) => h.hotelId === "h2")!;
    const bDbl = b.options.find((o) => o.rooms.length === 1 && o.rooms[0].type === "Double")!;
    expect(bDbl.total).toBe(25000);
    expect(bDbl.hotels[0].seasonSupplement).toBeUndefined();
  });
});

describe("2 adultes : « chacun sa chambre » toujours proposé", () => {
  it("Double et 2 Single (colonne « Single » ou « SGL / pers. ») ; pas de mélange à 2 singles", () => {
    expect(keys(PKG, { adults: 2 }, "h1")).toEqual(["Double:1", "Single:2"]);
    const sgl: Pkg = { ...PKG, hotelCategories: [{ ...PKG.hotelCategories![0], tableHeaders: ["Hôtel", "Ville", "Nuits", "★", "TRPL / pers.", "DBL / pers.", "SGL / pers.", "2–5 ans"] }] };
    expect(keys(sgl, { adults: 2 }, "h1")).toEqual(["DBL / pers.:1", "SGL / pers.:2"]);
    // 4 adultes : 2 Doubles, Double + 2 Singles écarté, 4 Singles proposé.
    const four = keys(PKG, { adults: 4 }, "h1");
    expect(four).toContain("Single:4");
    expect(four.some((k) => /Single:2/.test(k) && /Double/.test(k))).toBe(false);
  });
});

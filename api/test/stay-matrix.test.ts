// Combinaisons de chambres proposées à la réservation : matrice de cas (grilles de colonnes,
// 1 à 6 adultes, enfants de tous âges, circuit) et règles qui doivent toujours tenir.
import { writeFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { MAX_OPTIONS, departureOn, tripCards, type Pkg, type TripContext } from "../src/booking/stay";
import { categoryRoomTypes } from "../src/reservations/pricing";

const TODAY = "2026-11-19";
const DEP = [{ id: "d1", from: "13/12", to: "20/12" }];
const sejour = (headers: string[], cols: string[], extra: Partial<Pkg> = {}): Pkg => ({
  title: "Test",
  hotelCategories: [{ label: "F", tableHeaders: ["Hôtel", "Ville", "Nuits", "★", ...headers], hotels: [{ hotelId: "h1", name: "H", city: "X", nights: 7, stars: 4, cols }] }],
  departureDates: DEP,
  ...extra,
});
const GRIDS: Record<string, Pkg> = {
  "Triple/Double/Single/2–5 ans": sejour(["Triple", "Double", "Single", "2–5 ans"], ["9000", "10000", "13000", "5000"]),
  "abrégées / pers. + Enfant 2-11 ans": sejour(["TRPL / pers.", "DBL / pers.", "SGL / pers.", "Enfant 2-11 ans"], ["7600", "7800", "9900", "4000"]),
  "Double + Twin (sans single)": sejour(["Double", "Twin"], ["8000", "7500"]),
  "Quad/Triple/Double/Single": sejour(["Quadruple", "Triple", "Double", "Single"], ["7000", "8000", "9000", "12000"]),
  "single non tarifée (0)": sejour(["Double", "Single"], ["9000", "0"]),
  "Double seule": sejour(["Double"], ["9000"]),
  circuit: {
    title: "Circuit",
    hotelCategories: [{
      label: "Confort", mode: "circuit", tableHeaders: ["Hôtel", "Ville", "Nuits", "★", "Triple", "Double", "Single", "Enfant 4-11 ans"],
      hotels: ["Le Caire", "Assouan", "Hurghada"].map((city, i) => ({ hotelId: `c${i}`, name: `H${i}`, city, nights: [3, 3, 2][i], cols: ["17900", "17900", "21500", "8700"] })),
    }],
    departureDates: DEP,
  } as Pkg,
};
const AGES = [[], [1], [4], [8], [4, 8], [0, 4], [13], [3, 3, 3], [0, 0]];

const ctx = (pkg: Pkg, adults: number, ages: number[]): TripContext => ({
  pkg, departure: departureOn(pkg, "2026-12-13", TODAY)!, adults, ages, infantMaxAge: 2, infantPrice: 500, held: new Map(),
});

describe("matrice des combinaisons de chambres", () => {
  const report: string[] = [];
  for (const [grid, pkg] of Object.entries(GRIDS)) {
    const types = categoryRoomTypes(pkg.hotelCategories![0]);
    const priced = (label: string) => Number(pkg.hotelCategories![0].hotels![0].cols![types.find((t) => t.label === label)!.colIdx]) > 0;
    const single = types.find((t) => t.beds === 1 && priced(t.label));
    for (let adults = 1; adults <= 6; adults++) {
      for (const ages of AGES) {
        it(`${grid} · ${adults} adulte(s) · âges [${ages.join(",")}]`, () => {
          const cards = tripCards(ctx(pkg, adults, ages));
          const opts = cards[0]?.options ?? [];
          const infants = ages.filter((a) => a < 2).length;
          report.push(`${grid} | ${adults}A [${ages}] → ${opts.map((o) => `${o.key}=${o.total}`).join("  ") || "(aucune)"}`);
          // Règles qui doivent toujours tenir.
          expect(opts.length).toBeLessThanOrEqual(MAX_OPTIONS);
          expect(new Set(opts.map((o) => o.key)).size).toBe(opts.length);
          for (const o of opts) {
            const rooms = o.rooms.reduce((s, r) => s + r.qty, 0);
            // Chaque chambre a au moins un adulte : jamais un enfant seul.
            expect(rooms, `${o.key} : plus de chambres que d'adultes`).toBeLessThanOrEqual(adults);
            // Le total correspond au prix par personne (arrondi) et compte les bébés au tarif agence.
            expect(o.total).toBeGreaterThan(0);
            expect(Math.abs(o.perPerson * o.pax - o.total)).toBeLessThanOrEqual(o.pax);
            expect(o.total).toBeGreaterThanOrEqual(infants * 500);
          }
          // Adultes seuls : la chambre de chacun est proposée quand une single est tarifée.
          if (!ages.length && single) {
            if (adults === 1) expect(opts.map((o) => o.key)).toContain(`${single.label}:1`);
            else expect(opts.map((o) => o.key), "chacun sa chambre").toContain(`${single.label}:${adults}`);
          }
          // Un groupe d'adultes sans enfant trouve toujours au moins une chambre si la grille le permet.
          if (!ages.length && (single || adults % 2 === 0 || types.some((t) => (t.beds ?? 0) >= 3 && priced(t.label)))) {
            expect(opts.length, "aucune chambre proposée").toBeGreaterThan(0);
          }
        });
      }
    }
  }
  it("rapport", () => {
    expect(report.length).toBeGreaterThan(0);
    if (process.env.STAY_MATRIX_OUT) require("node:fs").writeFileSync(process.env.STAY_MATRIX_OUT, report.join("\n"));
  });
});

/*
 * Règle de l'agence « lit enfant à partir de 5 ans » (childBedFromAge) : un enfant de 5 ans ou
 * plus occupe un lit. Jamais trois dans une Double : chambre Triple ou une chambre de plus. Plus
 * jeune, il partage le lit des parents au tarif de la colonne enfant qui couvre son âge.
 */
describe("enfants : lit à partir de 5 ans (childBedFromAge)", () => {
  // Grille de la brochure Dubaï : colonnes enfant sans « ans ».
  const DUBAI = sejour(["DOUBLE", "TRIPLE (avec extra bed)", "SINGLE", "ENF 2-4,99", "ENF 5-11,99"], ["12400", "12400", "16500", "9900", "10400"]);
  const withRule = (pkg: Pkg, adults: number, ages: number[], bed = 5) => tripCards({ ...ctx(pkg, adults, ages), childBedFromAge: bed })[0]?.options ?? [];
  const keys = (opts: { key: string }[]) => opts.map((o) => o.key).sort();
  const beds = (o: { rooms: { qty: number; capacity: number }[] }) => o.rooms.reduce((s, r) => s + r.qty * r.capacity, 0);

  it("2 parents + enfant de 6 ans : Triple ou Double + Single, jamais une Double seule", () => {
    const opts = withRule(DUBAI, 2, [6]);
    expect(keys(opts)).toEqual(["Double:1|Single:1", "TRIPLE (avec extra bed):1"].sort());
    for (const o of opts) expect(beds(o), o.key).toBe(3);
    // Triple : l'enfant est sur le lit d'appoint, au tarif ENF 5-11,99 (décision du gérant, 19/12).
    const triple = opts.find((o) => o.key.startsWith("TRIPLE"))!;
    expect(triple.total).toBe(2 * 12400 + 10400);
    expect(triple.rooms[0]).toMatchObject({ qty: 1, childBeds: 1 });
    expect(triple.hotels[0].rooms).toEqual([{ type: "TRIPLE (avec extra bed)", qty: 3, childBeds: 1 }, { type: "ENF 5-11,99", qty: 1 }]);
    expect(triple.hotels[0].subtotal).toBe(triple.total);
    // Double + Single : l'enfant a un lit ordinaire, au prix adulte.
    expect(opts.find((o) => o.key === "Double:1|Single:1")!.total).toBe(2 * 12400 + 16500);
  });

  it("Quadruple : deux lits d'appoint, deux enfants au tarif enfant ; sans colonne enfant, prix adulte", () => {
    const QUAD = sejour(["Quadruple", "Triple", "Double", "Single", "Enfant 5-11 ans"], ["7000", "8000", "9000", "12000", "4000"]);
    const quad = withRule(QUAD, 2, [6, 8]).find((o) => o.key === "Quadruple:1")!;
    expect(quad.total).toBe(4 * 7000 - 2 * 7000 + 2 * 4000);
    // 1 adulte + 2 enfants dans une Triple : un seul lit d'appoint, l'autre enfant au prix Triple.
    const one = withRule(QUAD, 1, [6, 8]).find((o) => o.key === "Triple:1")!;
    expect(one.total).toBe(2 * 8000 + 4000);
    // Enfant de 13 ans : aucune colonne ne le couvre, prix adulte.
    expect(withRule(QUAD, 2, [13]).find((o) => o.key === "Triple:1")!.total).toBe(3 * 8000);
  });

  it("2 parents + enfant de 4 ans : il partage la Double au tarif ENF 2-4,99", () => {
    const opts = withRule(DUBAI, 2, [4]);
    expect(keys(opts)).toContain("Double:1");
    expect(opts.find((o) => o.key === "Double:1")!.total).toBe(2 * 12400 + 9900);
  });

  it("enfant de 5 ans pile : il occupe un lit", () => {
    const opts = withRule(DUBAI, 2, [5]);
    expect(keys(opts)).not.toContain("Double:1");
    for (const o of opts) expect(beds(o)).toBe(3);
  });

  it("2 parents + 6 ans + 3 ans + bébé : le 6 ans a un lit, les plus jeunes partagent", () => {
    for (const o of withRule(DUBAI, 2, [6, 3, 1])) expect(beds(o), o.key).toBe(3);
  });

  it("sans Triple tarifée : deux chambres (Double + Single), la règle tient sur toutes les grilles", () => {
    for (const [grid, pkg] of Object.entries(GRIDS)) {
      for (let adults = 1; adults <= 4; adults++) {
        for (const ages of [[5], [8], [13], [5, 8], [4, 8]]) {
          const big = ages.filter((a) => a >= 5).length;
          for (const o of withRule(pkg, adults, ages)) {
            if (o.key === "pax") continue;
            expect(beds(o), `${grid} ${adults}A [${ages}] ${o.key}`).toBeGreaterThanOrEqual(adults + big);
          }
        }
      }
    }
  });

  it("règle désactivée (0) : comportement d'avant, la colonne enfant décide", () => {
    const pkg = GRIDS["abrégées / pers. + Enfant 2-11 ans"];
    expect(keys(withRule(pkg, 2, [8], 0))).toContain("DBL / pers.:1");
    expect(keys(withRule(pkg, 2, [8], 5))).not.toContain("DBL / pers.:1");
  });
});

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
            // Le détail du prix fait le prix des chambres (bébés au tarif agence compris).
            if (o.key !== "pax") expect(o.breakdown.reduce((s, b) => s + b.total, 0), `${o.key} : détail`).toBe(o.hotels[0].subtotal + infants * 500);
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
 * plus a son lit — un lit d'appoint dans la chambre des parents (Double + lit enfant, décision du
 * 20/12), au tarif de sa colonne enfant, sinon au prix par personne de la chambre. Pas assez de
 * chambres pour un lit d'appoint chacun : règle du 19/12 (lit de la Triple, ou une chambre de
 * plus). Plus jeune, il partage le lit des parents au tarif de la colonne enfant de son âge.
 */
describe("enfants : lit à partir de 5 ans (childBedFromAge)", () => {
  // Grille de la brochure Dubaï : colonnes enfant sans « ans ».
  const DUBAI = sejour(["DOUBLE", "TRIPLE (avec extra bed)", "SINGLE", "ENF 2-4,99", "ENF 5-11,99"], ["12400", "12400", "16500", "9900", "10400"]);
  const withRule = (pkg: Pkg, adults: number, ages: number[], bed = 5) => tripCards({ ...ctx(pkg, adults, ages), childBedFromAge: bed })[0]?.options ?? [];
  const keys = (opts: { key: string }[]) => opts.map((o) => o.key).sort();
  const beds = (o: { rooms: { qty: number; capacity: number }[] }) => o.rooms.reduce((s, r) => s + r.qty * r.capacity, 0);
  /** Lits d'appoint ajoutés aux chambres (Double + lit enfant). */
  const added = (o: { hotels: { rooms: { extraBeds?: number }[] }[] }) => (o.hotels[0]?.rooms ?? []).reduce((s, l) => s + (l.extraBeds ?? 0), 0);

  it("2 parents + enfant de 6 ans : Double + lit d'appoint seule, au tarif ENF 5-11,99 (décision du 20/12)", () => {
    const opts = withRule(DUBAI, 2, [6]);
    expect(keys(opts)).toEqual(["Double:1"]);
    const [double] = opts;
    expect(double.total).toBe(2 * 12400 + 10400);
    expect(double.rooms[0]).toMatchObject({ qty: 1, childBeds: 1 });
    expect(double.hotels[0].rooms).toEqual([{ type: "Double", qty: 1, extraBeds: 1 }, { type: "ENF 5-11,99", qty: 1 }]);
    expect(double.hotels[0].subtotal).toBe(double.total);
    expect(double.pax).toBe(3);
  });

  it("enfant sans colonne à son âge (13 ans) : lit d'appoint au prix Double par personne", () => {
    const opts = withRule(DUBAI, 2, [13]);
    expect(keys(opts)).toEqual(["Double:1"]);
    expect(opts[0].total).toBe(3 * 12400);
    expect(opts[0].hotels[0].rooms).toEqual([{ type: "Double", qty: 1, extraBeds: 1, extraBedsRoomPrice: 1 }]);
    expect(opts[0].hotels[0].subtotal).toBe(opts[0].total);
  });

  it("Quadruple : deux lits d'appoint, deux enfants au tarif enfant ; sans colonne enfant, prix adulte", () => {
    const QUAD = sejour(["Quadruple", "Triple", "Double", "Single", "Enfant 5-11 ans"], ["7000", "8000", "9000", "12000", "4000"]);
    const quad = withRule(QUAD, 2, [6, 8]).find((o) => o.key === "Quadruple:1")!;
    expect(quad.total).toBe(4 * 7000 - 2 * 7000 + 2 * 4000);
    // 1 adulte + 2 enfants dans une Triple : un seul lit d'appoint, l'autre enfant au prix Triple.
    const one = withRule(QUAD, 1, [6, 8]).find((o) => o.key === "Triple:1")!;
    expect(one.total).toBe(2 * 8000 + 4000);
    // Enfant de 13 ans : aucune colonne ne le couvre, lit d'appoint dans la Double au prix Double.
    expect(withRule(QUAD, 2, [13]).map((o) => [o.key, o.total])).toEqual([["Double:1", 3 * 9000]]);
  });

  const FAMILLE = sejour(["Triple", "Double", "Single", "Enfant 5-11 ans"], ["9000", "10000", "13000", "5000"]);

  it("3 adultes + 1 enfant : Double (2 ad.) + Double (1 ad. + enfant) proposée, le 3e adulte avec l'enfant", () => {
    const opts = withRule(FAMILLE, 3, [6]);
    const fam = opts.find((o) => o.key === "Double:2")!;
    expect(fam).toBeTruthy();
    // 3 adultes au tarif Double par personne + 1 enfant au tarif enfant (2e lit de la Double non facturé).
    expect(fam.total).toBe(3 * 10000 + 5000);
    expect(fam.rooms).toEqual([{ type: "Double", qty: 2, capacity: 2, label: "Double", childBeds: 1 }]);
    expect(fam.hotels[0].subtotal).toBe(fam.total);
    expect(fam.pax).toBe(4);
    // On garde aussi la Triple (tous ensemble, moins chère).
    expect(opts.map((o) => o.key)).toContain("Triple:1");
  });

  it("2 adultes + 2 enfants : uniquement la chambre familiale sur devis (22/12), pas de répartition chiffrée", () => {
    // Prod (chambre familiale activée) : dès 2 enfants, aucune option chiffrée, seulement le devis.
    const card = tripCards({ ...ctx(FAMILLE, 2, [6, 8]), childBedFromAge: 5, familyRoom: true })[0];
    expect(card).toMatchObject({ familyRoom: true, options: [] });
    // Repli si l'agence désactive la chambre familiale : 2 Doubles au tarif enfant, jamais 4 × plein tarif adulte.
    const fallback = withRule(FAMILLE, 2, [6, 8]).find((o) => o.key === "Double:2")!;
    expect(fallback.total).toBe(2 * 10000 + 2 * 5000);
    expect(fallback.total).not.toBe(4 * 10000);
    expect(fallback.rooms).toEqual([{ type: "Double", qty: 2, capacity: 2, label: "Double", childBeds: 2 }]);
  });

  it("2 adultes + 1 enfant : une seule Double + lit enfant, pas de couple séparé", () => {
    expect(keys(withRule(FAMILLE, 2, [6]))).toEqual(["Double:1"]);
  });

  it("2 parents + enfant de 4 ans : il partage la Double au tarif ENF 2-4,99", () => {
    const opts = withRule(DUBAI, 2, [4]);
    expect(keys(opts)).toContain("Double:1");
    expect(opts.find((o) => o.key === "Double:1")!.total).toBe(2 * 12400 + 9900);
  });

  it("enfant de 5 ans pile : il a son lit (lit d'appoint)", () => {
    const opts = withRule(DUBAI, 2, [5]);
    expect(keys(opts)).toEqual(["Double:1"]);
    expect(added(opts[0])).toBe(1);
  });

  it("2 parents + 6 ans + 3 ans + bébé : le 6 ans a un lit, les plus jeunes partagent", () => {
    for (const o of withRule(DUBAI, 2, [6, 3, 1])) expect(beds(o) + added(o), o.key).toBe(3);
  });

  it("sans Triple tarifée : deux chambres (Double + Single), la règle tient sur toutes les grilles", () => {
    for (const [grid, pkg] of Object.entries(GRIDS)) {
      for (let adults = 1; adults <= 4; adults++) {
        for (const ages of [[5], [8], [13], [5, 8], [4, 8]]) {
          const big = ages.filter((a) => a >= 5).length;
          for (const o of withRule(pkg, adults, ages)) {
            if (o.key === "pax") continue;
            expect(beds(o) + added(o), `${grid} ${adults}A [${ages}] ${o.key}`).toBeGreaterThanOrEqual(adults + big);
            // Un lit d'appoint ajouté par chambre au plus, jamais dans une single.
            expect(added(o), `${grid} ${adults}A [${ages}] ${o.key}`).toBeLessThanOrEqual(o.rooms.filter((r) => r.capacity >= 2).reduce((s, r) => s + r.qty, 0));
          }
        }
      }
    }
  });

  it("grille d'Istanbul (« -5 Ans », « -12 ans », « bebe ») : la tranche la plus étroite, le bébé au prix du voyage", () => {
    const IST = sejour(["Double / personne", "Triple / personne", "Single", "-5 Ans ", "-12 ans", "bebe"], ["8000", "7850", "9850", "5200", "6500", "1200"]);
    const one = (ages: number[]) => withRule(IST, 2, ages).map((o) => [o.key, o.total, added(o)]);
    // 6 ans : lit d'appoint dans la Double, au tarif « -12 ans ».
    expect(one([6])).toEqual([["Double / personne:1", 2 * 8000 + 6500, 1]]);
    // 3 ans : dans le lit des parents, au tarif « -5 Ans » (plus étroit que « -12 ans »).
    expect(one([3])[0]).toEqual(["Double / personne:1", 2 * 8000 + 5200, 0]);
    // Bébé : 1 200 DH (colonne du voyage), pas le tarif de l'agence (500).
    expect(one([1])[0]).toEqual(["Double / personne:1", 2 * 8000 + 1200, 0]);
    // 13 ans : aucune tranche, lit d'appoint au prix Double par personne.
    expect(one([13])).toEqual([["Double / personne:1", 3 * 8000, 1]]);
    // Détail affiché au client : adultes au prix Double, enfant « -12 ans » sur le lit d'appoint, bébé au prix du voyage.
    expect(withRule(IST, 2, [6, 1])[0].breakdown).toEqual([
      { kind: "room", label: "Double", persons: 2, unit: 8000, total: 16000 },
      { kind: "child", label: "-12 ans", persons: 1, unit: 6500, total: 6500 },
      { kind: "infant", label: "bebe", persons: 1, unit: 1200, total: 1200 },
    ]);
    expect(withRule(IST, 2, [13])[0].breakdown).toEqual([
      { kind: "room", label: "Double", persons: 2, unit: 8000, total: 16000 },
      { kind: "extraBed", label: "Double", persons: 1, unit: 8000, total: 8000 },
    ]);
    const [o] = withRule(IST, 2, [6, 1]);
    expect(o.hotels[0].rooms).toEqual([{ type: "Double / personne", qty: 2, extraBeds: 1 }, { type: "-12 ans", qty: 1 }, { type: "bebe", qty: 1 }]);
    expect(o.hotels[0].subtotal).toBe(o.total);
    // Sans prix dans la colonne bébé : tarif de l'agence.
    const noBaby = sejour(["Double / personne", "Single", "-12 ans", "bebe"], ["8000", "9850", "6500", "0"]);
    expect(withRule(noBaby, 2, [1])[0].total).toBe(2 * 8000 + 500);
  });

  it("moins de 5 ans sans colonne enfant dans la formule : lit des parents, gratuit (20/12)", () => {
    const CONF = sejour(["Double / personne", "Triple / personne", "Single"], ["9000", "8700", "12000"]);
    expect(withRule(CONF, 2, [3]).map((o) => [o.key, o.total])[0]).toEqual(["Double / personne:1", 2 * 9000]);
    // 3 et 7 ans : plus de Triple à quatre ; Double + lit d'appoint (7 ans au prix Double), le petit gratuit.
    expect(withRule(CONF, 2, [3, 7]).map((o) => [o.key, o.total, added(o)])).toEqual([["Double / personne:1", 3 * 9000, 1]]);
  });

  it("chambre familiale sur devis : dès deux enfants, uniquement le devis (pas de répartition chiffrée)", () => {
    const CONF = sejour(["Double / personne", "Triple / personne", "Single"], ["9000", "8700", "12000"]);
    const cards = (adults: number, ages: number[], familyRoom = true) => tripCards({ ...ctx(CONF, adults, ages), childBedFromAge: 5, familyRoom });
    expect(cards(2, [6])[0].familyRoom).toBe(false);
    // Deux enfants : la chambre familiale sur devis remplace les options chiffrées (22/12).
    expect(cards(2, [6, 8])[0]).toMatchObject({ familyRoom: true, options: [] });
    // 1 adulte + 3 enfants qui ont leur lit : aucune chambre à prix, la carte reste pour la chambre familiale.
    expect(cards(1, [6, 8, 10])[0]).toMatchObject({ familyRoom: true, options: [] });
    // Réglage de l'agence désactivé : pas de chambre familiale.
    expect(cards(2, [6, 8], false)[0].familyRoom).toBe(false);
  });

  it("règle désactivée (0) : comportement d'avant, la colonne enfant décide", () => {
    const pkg = GRIDS["abrégées / pers. + Enfant 2-11 ans"];
    expect(keys(withRule(pkg, 2, [8], 0))).toContain("DBL / pers.:1");
    expect(added(withRule(pkg, 2, [8], 0)[0])).toBe(0);
    // Règle à 5 ans : même chambre, mais avec un lit d'appoint pour l'enfant.
    expect(withRule(pkg, 2, [8], 5).map((o) => [o.key, added(o)])).toEqual([["DBL / pers.:1", 1]]);
  });
});

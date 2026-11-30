import { describe, expect, it } from "vitest";
import {
  activeFilterCount, boardKey, durationKey, matchesFilters, monthsBetween, readFilters, searchFacets, toggleIn, tripDepartures, tripFacts, tripNights, writeFilters,
} from "./searchFilters";

const TODAY = new Date(2026, 10, 28); // 28/11/2026

const istanbul = {
  durationLabel: "08 Jours / 07 Nuits",
  departureDates: [
    { from: "12/12", to: "19/12", guaranteed: true },
    { from: "26/12", to: "02/01" },
    { from: "10/01", to: "17/01", closed: true },
  ],
  hotelCategories: [
    { label: "4 Étoiles", board: "Petit-déjeuner", hotels: [{ name: "A", city: "Istanbul", stars: 4, nights: 7 }] },
    { label: "5 Étoiles", board: "Demi-pension", hotels: [{ name: "B", city: "Istanbul", stars: 5, nights: 7 }] },
  ],
};
const dakhla = {
  durationLabel: "4 jours",
  departureDates: [{ from: "15/01", to: "18/01" }],
  hotelCategories: [{ label: "Standard", board: "Pension complète", hotels: [{ name: "C", city: "Dakhla", stars: 4, nights: 3 }] }],
};
const chine = {
  durationLabel: "",
  departureDates: [{ from: "05/03", to: "17/03", guaranteed: true }],
  hotelCategories: [{ label: "Circuit 4*", hotels: [{ city: "Pékin", nights: 4 }, { city: "Shanghai", nights: 8 }] }],
};

describe("données d'un voyage", () => {
  it("lit les nuits du libellé, sinon des formules, sinon du premier départ", () => {
    expect(tripNights(istanbul)).toBe(7);
    expect(tripNights(dakhla)).toBe(3);
    expect(tripNights(chine)).toBe(12); // circuit : somme des étapes
    expect(tripNights({ departureDates: [{ from: "28/12", to: "04/01" }] })).toBe(7);
    expect(tripNights({})).toBe(0);
  });

  it("classe la durée : courte, une semaine, longue", () => {
    expect(durationKey(3)).toBe("courte");
    expect(durationKey(4)).toBe("courte");
    expect(durationKey(5)).toBe("semaine");
    expect(durationKey(8)).toBe("semaine");
    expect(durationKey(9)).toBe("longue");
    expect(durationKey(0)).toBe("");
  });

  it("reconnaît les pensions saisies en texte libre", () => {
    expect(boardKey("Demi-pension")).toBe("hb");
    expect(boardKey("demi pension")).toBe("hb");
    expect(boardKey("Half board")).toBe("hb");
    expect(boardKey("Petit déjeuner")).toBe("bb");
    expect(boardKey("Pension complète")).toBe("fb");
    expect(boardKey("Tout compris")).toBe("ai");
    expect(boardKey("All inclusive")).toBe("ai");
    expect(boardKey("Logement seul")).toBe("ro");
    expect(boardKey("نصف إقامة")).toBe("hb");
    expect(boardKey("Dîner spectacle")).toBeNull();
    expect(boardKey("")).toBeNull();
  });

  it("garde les départs à venir et ouverts, avec leur mois et la mention garanti", () => {
    expect(tripDepartures(istanbul.departureDates, TODAY)).toEqual([
      { month: "2026-12", guaranteed: true },
      { month: "2026-12", guaranteed: false },
    ]);
    // « JJ/MM » déjà passé cette année : l'an prochain ; date ISO passée : retirée.
    expect(tripDepartures([{ from: "01/11" }, { from: "2026-11-01" }, { from: "2027-02-03" }], TODAY)).toEqual([
      { month: "2027-11", guaranteed: false },
      { month: "2027-02", guaranteed: false },
    ]);
  });

  it("résume le voyage : départs, durée, pensions, étoiles", () => {
    expect(tripFacts(istanbul, TODAY)).toMatchObject({ nights: 7, duration: "semaine", boards: ["bb", "hb"], stars: [4, 5] });
    expect(tripFacts(chine, TODAY)).toMatchObject({ duration: "longue", boards: [], stars: [4] }); // étoiles lues dans « Circuit 4* »
  });
});

describe("valeurs proposées par les filtres", () => {
  const all = [istanbul, dakhla, chine].map((d) => tripFacts(d, TODAY));

  it("ne propose un filtre qu'avec au moins 2 valeurs", () => {
    const f = searchFacets(all);
    expect(f.months.map((m) => m.key)).toEqual(["2026-12", "2027-01", "2027-03"]);
    expect(f.durations).toEqual([{ key: "courte", count: 1 }, { key: "semaine", count: 1 }, { key: "longue", count: 1 }]);
    expect(f.boards.map((b) => b.key)).toEqual(["bb", "hb", "fb"]);
    expect(f.stars).toEqual([{ key: 5, count: 1 }, { key: 4, count: 3 }]);
    expect(f.guaranteed).toEqual({ show: true, count: 2 });
  });

  it("masque un filtre à une seule valeur, ou « garanti » quand il ne départage rien", () => {
    const f = searchFacets([tripFacts(dakhla, TODAY)]);
    expect(f.months).toEqual([]);
    expect(f.durations).toEqual([]);
    expect(f.boards).toEqual([]);
    expect(f.stars).toEqual([]);
    expect(f.guaranteed.show).toBe(false);
    expect(searchFacets([tripFacts(istanbul, TODAY), tripFacts(chine, TODAY)]).guaranteed.show).toBe(false); // tous en ont
  });

  it("garde une valeur choisie même absente du catalogue, pour pouvoir la retirer", () => {
    const f = searchFacets([tripFacts(dakhla, TODAY)], { months: ["2026-08"], guaranteed: true });
    expect(f.months).toEqual([{ key: "2027-01", count: 1 }, { key: "2026-08", count: 0 }].sort((a, b) => a.key.localeCompare(b.key)));
    expect(f.guaranteed).toEqual({ show: true, count: 0 });
  });
});

describe("filtrage", () => {
  const ist = tripFacts(istanbul, TODAY);
  it("combine les filtres (et), les valeurs d'un même filtre (ou)", () => {
    expect(matchesFilters(ist, {})).toBe(true);
    expect(matchesFilters(ist, { months: ["2026-12"] })).toBe(true);
    expect(matchesFilters(ist, { months: ["2027-01"] })).toBe(false); // départ de janvier fermé
    expect(matchesFilters(ist, { months: ["2027-01", "2026-12"] })).toBe(true);
    expect(matchesFilters(ist, { durations: ["courte"] })).toBe(false);
    expect(matchesFilters(ist, { boards: ["fb", "hb"] })).toBe(true);
    expect(matchesFilters(ist, { stars: [3] })).toBe(false);
    expect(matchesFilters(ist, { stars: [5], boards: ["bb"], durations: ["semaine"] })).toBe(true);
  });
  it("mois et départ garanti portent sur le même départ", () => {
    const t = tripFacts({ departureDates: [{ from: "12/12", guaranteed: true }, { from: "15/01" }] }, TODAY);
    expect(matchesFilters(t, { months: ["2026-12"], guaranteed: true })).toBe(true);
    expect(matchesFilters(t, { months: ["2027-01"], guaranteed: true })).toBe(false);
    expect(matchesFilters(t, { guaranteed: true })).toBe(true);
  });
});

describe("filtres dans l'URL", () => {
  it("reprend le mois des dates de la recherche de l'accueil", () => {
    expect(readFilters(new URLSearchParams("date=2026-12-14&adults=2")).months).toEqual(["2026-12"]);
    expect(readFilters("date=2026-12-28&dateTo=2027-01-04").months).toEqual(["2026-12", "2027-01"]);
    expect(monthsBetween("2026-12-28", "2026-12-01")).toEqual(["2026-12"]); // retour avant l'aller : ignoré
    expect(monthsBetween("2026-01-01", "2028-01-01")).toHaveLength(12);
    expect(monthsBetween("n'importe", "")).toEqual([]);
  });

  it("lit tous les filtres et ignore les valeurs inconnues", () => {
    const f = readFilters("dest=d1&country=Turquie&ville=Istanbul&adventures=a1,a2&mois=2026-12,2026-13,x&duree=semaine,zzz&garanti=1&pension=hb,xx&etoiles=5,9,4.5");
    expect(f).toEqual({
      dest: "d1", country: "Turquie", city: "Istanbul", adventures: ["a1", "a2"], months: ["2026-12"], durations: ["semaine"], guaranteed: true, boards: ["hb"], stars: [5],
    });
    expect(activeFilterCount(f)).toBe(10);
    expect(writeFilters(new URLSearchParams(), f).get("ville")).toBe("Istanbul");
  });

  it("« mois= » vide : le mois de l'accueil a été retiré", () => {
    expect(readFilters("date=2026-12-14&mois=").months).toEqual([]);
  });

  it("écrit les filtres en gardant les autres paramètres", () => {
    const next = writeFilters(new URLSearchParams("apercu&date=2026-12-14&adults=2&dest=old"), {
      dest: "", months: ["2026-12", "2027-01"], durations: ["courte"], guaranteed: true, boards: ["bb"], stars: [4, 5],
    });
    expect(next.get("apercu")).toBe("");
    expect(next.get("adults")).toBe("2");
    expect(next.get("date")).toBe("2026-12-14");
    expect(next.has("dest")).toBe(false);
    expect(next.get("mois")).toBe("2026-12,2027-01");
    expect(next.get("duree")).toBe("courte");
    expect(next.get("garanti")).toBe("1");
    expect(next.get("pension")).toBe("bb");
    expect(next.get("etoiles")).toBe("4,5");
    expect(readFilters(next)).toMatchObject({ months: ["2026-12", "2027-01"], stars: [4, 5] });
  });

  it("n'écrit pas le mois quand il est celui de l'accueil ; l'écrit vide quand il est retiré", () => {
    expect(writeFilters("date=2026-12-14", { months: ["2026-12"] }).has("mois")).toBe(false);
    const cleared = writeFilters("date=2026-12-14", { months: [] });
    expect(cleared.get("mois")).toBe("");
    expect(readFilters(cleared).months).toEqual([]);
    expect(writeFilters("", { months: [] }).toString()).toBe("");
  });

  it("ajoute ou retire une valeur d'un choix multiple", () => {
    expect(toggleIn(["a"], "b")).toEqual(["a", "b"]);
    expect(toggleIn(["a", "b"], "a")).toEqual(["b"]);
  });
});

// Runs with plain `node --test src/services/pdfIngest.test.js` (node:test,
// no vitest APIs — excluded from the vitest glob in vite.config.js).
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { analyzePdf, diffTaxonomy, buildPackageData, normalizeName, normalizePriceHeader, sameCountry, taxonomyCreatePayload, nightsOfDuration } from "./pdfIngest.js";

// The model chain / retry logic now lives in the API (api/test/ai.test.ts);
// here only the client side: one POST to /v1/ai/pdf-package, no key, no prompt.
describe("analyzePdf", () => {
  it("sends the extracted content to the API and returns its answer", async () => {
    const calls = [];
    const answer = { basic: { title: "Séjour test" }, data: {}, _model: "m" };
    const request = async (...args) => {
      calls.push(args);
      return answer;
    };
    assert.equal(await analyzePdf({ text: "contenu", images: ["data:image/jpeg;base64,AA=="] }, { request }), answer);
    assert.deepEqual(calls, [["POST", "/v1/ai/pdf-package", { body: { text: "contenu", images: ["data:image/jpeg;base64,AA=="] } }]]);
  });

  it("accepts a plain string (text-only path)", async () => {
    let sent;
    await analyzePdf("texte", { request: async (_m, _p, opts) => (sent = opts.body) });
    assert.deepEqual(sent, { text: "texte", images: [] });
  });

  it("propagates API errors (e.g. 503 when the API has no key)", async () => {
    const err = Object.assign(new Error("Import PDF indisponible"), { code: 503 });
    await assert.rejects(analyzePdf({ text: "x" }, { request: async () => { throw err; } }), /indisponible/);
  });
});

describe("diffTaxonomy — destination = pays", () => {
  const ctx = {
    countryOptions: ["Maroc", "Turquie", "Émirats Arabes Unis", "Égypte"],
    continents: ["Europe", "Asie", "Afrique"],
    destinations: [{ $id: "d-tr", name: "Turquie" }, { $id: "d-eg", name: "Égypte" }],
    adventures: [{ $id: "t-plage", name: "Plage" }, { $id: "t-culture", name: "Culture" }],
  };

  it("rattache le voyage à la destination du pays (accents, casse, alias) ; les villes ne sont jamais créées", () => {
    const { matches, missing } = diffTaxonomy(
      { country: "Egypt", continent: "AFRIQUE", cities: ["Le Caire", "Louxor"], destinations: ["Le Caire"], adventures: [] },
      ctx
    );
    assert.equal(matches.country, "Égypte");
    assert.equal(matches.continent, "Afrique");
    assert.equal(matches.destinationId, "d-eg");
    assert.deepEqual(missing, []);
  });

  it("pays sans destination : une seule création proposée, au nom du pays", () => {
    const { matches, missing } = diffTaxonomy({ country: "Espagne", cities: ["Séville", "Grenade", "Malaga"] }, { ...ctx, countryOptions: [...ctx.countryOptions, "Espagne"] });
    assert.equal(matches.destinationId, "");
    assert.deepEqual(missing, [{ type: "destinations", typeLabel: "Destination (pays)", name: "Espagne" }]);
  });

  it("thèmes : tous ceux reconnus sont gardés, les inconnus proposés une seule fois", () => {
    const { matches, missing } = diffTaxonomy({ adventures: ["plage", "Culture", "Plage", "Lune de miel", "lune de miel"] }, ctx);
    assert.deepEqual(matches.adventureIds, ["t-plage", "t-culture"]);
    assert.deepEqual(missing, [{ type: "adventures", typeLabel: "Thème", name: "Lune de miel" }]);
  });

  it("anciennes réponses avec « tours » : ignorées (rubrique Circuits retirée)", () => {
    const { missing } = diffTaxonomy({ tours: ["Pack Discover"] }, ctx);
    assert.deepEqual(missing, []);
  });

  it("alias de pays et créations : destination et thème publiés", () => {
    assert.equal(sameCountry("Emirats arabes unis", "UAE"), true);
    assert.equal(sameCountry("Maroc", "Égypte"), false);
    assert.deepEqual(taxonomyCreatePayload("destinations", "Égypte"), { name: "Égypte", emoji: "", status: "published" });
    assert.deepEqual(taxonomyCreatePayload("adventures", "Plage"), { name: "Plage", emoji: "", status: "published" });
  });
});

describe("colonnes de prix et circuits", () => {
  it("colonnes enfant avec tranche d'âge reconnue par le calcul", () => {
    assert.equal(normalizePriceHeader("Enfant de 4 à 11 ans avec lit supplémentaire"), "Enfant 4-11 ans avec lit supplémentaire");
    assert.equal(normalizePriceHeader("Enfant de moins de 4 ans"), "Enfant de 2-3 ans");
    assert.equal(normalizePriceHeader("2 à 11 ans"), "Enfant 2-11 ans");
    assert.equal(normalizePriceHeader("Double"), "Double");
  });

  it("nuits annoncées par la durée", () => {
    assert.equal(nightsOfDuration("09 Jours / 08 Nuits"), 8);
    assert.equal(nightsOfDuration("8J/7N"), 7);
    assert.equal(nightsOfDuration("08 Jours / 07 Nuitées"), 7);
    assert.equal(nightsOfDuration(""), 0);
  });

  it("circuit Égypte : prix de la formule (global ou recopié) sur chaque étape, jamais réparti ni additionné", () => {
    const formula = (prices, cols) => ({
      label: "Confort 4★", mode: "circuit", board: "PDJ au Caire, pension complète en croisière",
      tableHeaders: ["Hôtel", "Ville", "Nuits", "★", "Triple", "Double", "Single", "Enfant de 4 à 11 ans", "Enfant de moins de 4 ans"],
      prices,
      hotels: [
        { name: "AZAL", city: "Le Caire", stars: 4, nights: 2, cols },
        { name: "Croisière 5★", city: "Assouan - Louxor", stars: 5, nights: 3, cols },
        { name: "Stella Garden", city: "Hurghada", stars: 5, nights: 3, cols },
      ],
    });
    const PRICES = ["17900", "17900", "21500", "13900", "8700"];
    for (const cat of [formula(PRICES, []), formula([], PRICES)]) {
      const warnings = [];
      const data = buildPackageData({ basic: {}, data: { durationLabel: "09 Jours / 08 Nuits", hotelCategories: [cat] } }, { warnings });
      const c = data.hotelCategories[0];
      assert.equal(c.mode, "circuit");
      assert.equal(c.board, "PDJ au Caire, pension complète en croisière");
      assert.deepEqual(c.tableHeaders.slice(4), ["Triple", "Double", "Single", "Enfant 4-11 ans", "Enfant de 2-3 ans"]);
      assert.deepEqual(c.hotels.map((h) => h.cols[1]), ["17900", "17900", "17900"]);
      assert.deepEqual(c.hotels.map((h) => h.cols[2]), ["21500", "21500", "21500"]);
      assert.equal(warnings.length, 0);
    }
  });

  it("circuit aux prix d'étape différents : prix le plus élevé partout, avec avertissement", () => {
    const warnings = [];
    const data = buildPackageData({ basic: {}, data: { hotelCategories: [{
      label: "Sud", mode: "circuit", tableHeaders: ["Hôtel", "Ville", "Nuits", "★", "Double"],
      hotels: [{ name: "A", city: "Arfoud", nights: 1, cols: ["1500"] }, { name: "B", city: "Ouarzazate", nights: 1, cols: ["1800"] }],
    }] } }, { warnings });
    assert.deepEqual(data.hotelCategories[0].hotels.map((h) => h.cols[0]), ["1800", "1800"]);
    assert.equal(warnings.length, 1);
    assert.match(warnings[0], /prix de la formule/);
  });

  it("avertit : nuits ≠ durée, colonne non reconnue, prix hors DH", () => {
    const warnings = [];
    buildPackageData({ basic: {}, data: {
      durationLabel: "8J/7N",
      days: [{ title: "J1" }, { title: "J2" }],
      hotelCategories: [{ label: "F", mode: "circuit", tableHeaders: ["Double", "Enfant"], hotels: [
        { name: "A", city: "X", nights: 3, cols: ["100", "50"] }, { name: "B", city: "Y", nights: 2, cols: ["200", "60"] },
      ] }],
      suppliments: [{ label: "Bateau", pricePerPax: 50, currency: "USD", days: [2] }],
    } }, { warnings });
    assert.ok(warnings.some((w) => /totalisent 5 nuits alors que la durée annonce 7/.test(w)));
    assert.ok(warnings.some((w) => /« Enfant » n'est ni une chambre ni une tranche d'âge/.test(w)));
    assert.ok(warnings.some((w) => /Bateau.*à saisir en DH/.test(w)));
  });
});

describe("buildPackageData", () => {
  it("assembles an editor-shaped blob with ids and defaults", () => {
    const data = buildPackageData({
      basic: { title: "Test", basePrice: 1000 },
      data: {
        destination: "TEST",
        sections: [{ title: "Inclus", items: [{ text: "Vol" }] }],
        days: [{ title: "Jour 1", activities: [{ label: "Arrivée" }] }],
        hotelCategories: [{ label: "4★", tableHeaders: ["Hôtel", "Ville", "Nuits", "★", "Double"], hotels: [{ name: "H1", cols: ["500"] }] }],
        departureDates: [{ from: "01/06", to: "08/06", label: "Vacances", supplement: 300 }, { from: "bad", to: "date" }],
        suppliments: [{ label: "Excursion", pricePerPax: 300, mandatory: false, description: "Sortie en mer.", includes: ["Déjeuner"], days: [1] }],
      },
    });
    assert.equal(typeof data.sections[0].id, "number");
    assert.equal(data.days[0].image, null);
    assert.deepEqual(data.hotelCategories[0].hotels[0].allotment, []);
    assert.equal(data.hotelCategories[0].hotels[0].blockWhenFull, false);
    assert.deepEqual(data.hotelCategories[0].hotels[0].cols, ["500"]);
    assert.equal(data.departureDates.length, 1); // invalid DD/MM dropped
    // Tarifs par période : le libellé et le supplément passent du départ à une période.
    assert.equal(data.departureDates[0].label, undefined);
    assert.equal(data.departureDates[0].supplement, undefined);
    assert.deepEqual(data.tariffPeriods.map((p) => [p.name, p.from, p.to, p.supplement]), [["Toute l'année", "01/01", "31/12", 0], ["Vacances", "01/06", "01/06", 300]]);
    const sup = data.suppliments[0];
    assert.equal(sup.pricePerPax, 300);
    assert.equal(sup.description, "Sortie en mer.");
    assert.deepEqual(sup.includes, ["Déjeuner"]);
    assert.deepEqual(sup.dayIds, [data.days[0].id]);
    assert.equal(sup.mandatory, undefined);
    assert.equal(data.hotelCategories[0].mode, "sejour");
    assert.equal(data.tabs.length, 4);
    assert.equal(data.basePrice, 1000);
  });
});

describe("import : frais de visa imprimé dans la brochure", () => {
  it("section avec un prix → frais (obligatoire si indiqué), badge vidé, à vérifier", () => {
    const warnings = [];
    const data = buildPackageData({ basic: {}, data: { sections: [
      { title: "Visa", icon: "🛂", badge: "600 DH", price: 600, mandatory: true, items: [{ text: "Passeport" }] },
      { title: "Non inclus", items: [{ text: "Pourboires" }] },
    ] } }, { warnings });
    const [visa, other] = data.sections;
    assert.equal(visa.price, "600");
    assert.equal(visa.mandatory, true);
    assert.equal(visa.badge, "");
    assert.equal(other.price, undefined);
    assert.equal(warnings.length, 1);
    assert.match(warnings[0], /Visa.*600 DH.*obligatoire/);
  });
});

describe("import : tarifs par période (brochure du Séjour à Istanbul)", () => {
  const H = ["Hôtel", "Ville", "Nuits", "★", "Double", "Triple", "Single"];
  const hotel = (name, cols) => ({ name, city: "Istanbul", stars: 4, nights: 7, cols });
  const llm = {
    basic: { title: "Séjour à Istanbul 8J/7N" },
    data: {
      durationLabel: "08 Jours / 07 Nuits",
      hotelCategories: [
        { label: "Économique 3★", mode: "sejour", tableHeaders: H, hotels: [hotel("GRAND ANT", ["7600", "7000", "9400"]), hotel("GRAND ONS", ["7550", "7450", "9300"])] },
        { label: "Confort 4★", mode: "sejour", tableHeaders: H, hotels: [hotel("GRAND DURMAZ", ["8650", "8400", "11250"]), hotel("THE MARMARAY", ["7900", "7750", "9900"]), hotel("VATAN ASUR", ["7750", "7650", "10150"]), hotel("KONAK", ["8700", "8400", "11450"])] },
        { label: "Premium 5★", mode: "sejour", tableHeaders: H, hotels: [hotel("POINT HOTEL", ["10150", "9750", "14050"]), hotel("CHER HOTEL", ["9000", "8750", "11650"])] },
      ],
      departureDates: [
        { from: "15/12", to: "22/12" }, { from: "25/12", to: "01/01" }, { from: "27/12", to: "03/01" },
        { from: "22/01", to: "29/01", supplement: 300 }, { from: "23/01", to: "30/01", supplement: 300 }, { from: "27/01", to: "03/02" },
      ],
      pricePeriods: [{
        name: "New Year", from: "25/12", to: "29/12", supplement: 0,
        formules: [
          { label: "Confort 4★", hotels: [{ name: "GRAND DURMAZ", cols: ["10200", "9650", "13700"] }, { name: "THE MARMARAY", cols: ["8800", "8700", "11350"] }, { name: "VATAN ASUR", cols: ["8900", "8800", "11500"] }] },
          { label: "Premium 5★", hotels: [{ name: "POINT HOTEL", cols: ["12650", "11650", "18850"] }] },
        ],
      }],
    },
  };
  const warnings = [];
  const data = buildPackageData(llm, { warnings });
  const cat = (label) => data.hotelCategories.find((c) => c.label === label);
  const hid = (label, name) => String(cat(label).hotels.find((h) => h.name === name).id);
  const per = (name) => data.tariffPeriods.find((p) => p.name === name);

  it("« Toute l'année » = grille principale, tout proposé", () => {
    const base = per("Toute l'année");
    assert.deepEqual([base.from, base.to], ["01/01", "31/12"]);
    assert.equal(Object.values(base.formules).every((f) => f.open && Object.values(f.hotels).every((h) => h.open)), true);
    assert.deepEqual(base.formules[String(cat("Confort 4★").id)].hotels[hid("Confort 4★", "KONAK")].cols, ["8700", "8400", "11450"]);
  });

  it("« New Year » : seuls les packages et hôtels de la grille spéciale, à ses prix (comme la config faite à la main)", () => {
    const ny = per("New Year");
    assert.deepEqual([ny.from, ny.to, ny.supplement], ["25/12", "29/12", 0]);
    assert.equal(ny.formules[String(cat("Économique 3★").id)].open, false);
    const confort = ny.formules[String(cat("Confort 4★").id)];
    assert.equal(confort.open, true);
    assert.deepEqual(confort.hotels[hid("Confort 4★", "GRAND DURMAZ")], { open: true, cols: ["10200", "9650", "13700"] });
    assert.equal(confort.hotels[hid("Confort 4★", "KONAK")].open, false);
    const premium = ny.formules[String(cat("Premium 5★").id)];
    assert.deepEqual(premium.hotels[hid("Premium 5★", "POINT HOTEL")], { open: true, cols: ["12650", "11650", "18850"] });
    assert.equal(premium.hotels[hid("Premium 5★", "CHER HOTEL")].open, false);
  });

  it("départs à +300 DH : une période « Supplément +300 DH » (grille principale + 300), plus rien sur les départs", () => {
    const sup = per("Supplément +300 DH");
    assert.deepEqual([sup.from, sup.to, sup.supplement], ["22/01", "23/01", 300]);
    assert.equal(sup.formules[String(cat("Économique 3★").id)].open, true);
    assert.equal(data.departureDates.some((d) => d.supplement || d.label), false);
    assert.equal(data.tariffPeriods.length, 3);
    assert.ok(warnings.some((w) => w.startsWith("Tarifs par période créés")));
  });

  it("grille spéciale qui cite un package ou un hôtel inconnu : avertissement", () => {
    const w = [];
    buildPackageData({ data: { ...llm.data, pricePeriods: [{ name: "Été", from: "01/07", to: "31/08", formules: [{ label: "Luxe", hotels: [] }, { label: "Confort 4★", hotels: [{ name: "HILTON", cols: ["1"] }] }] }] } }, { warnings: w });
    assert.ok(w.some((x) => x.includes("« Luxe » n'existe pas")));
    assert.ok(w.some((x) => x.includes("« HILTON » n'existe pas")));
  });
});

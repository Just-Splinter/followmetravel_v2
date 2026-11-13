// Runs with plain `node --test src/services/pdfIngest.test.js` (node:test,
// no vitest APIs — excluded from the vitest glob in vite.config.js).
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { analyzePdf, diffTaxonomy, buildPackageData, normalizeName } from "./pdfIngest.js";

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

describe("diffTaxonomy", () => {
  const ctx = {
    countryOptions: ["Maroc", "Turquie", "Émirats Arabes Unis"],
    continents: ["Europe", "Asie", "Afrique"],
    destinations: [{ $id: "d1", name: "Istanbul" }],
    tours: [],
    adventures: [],
  };

  it("matches case/accent-insensitively and lists only true misses", () => {
    const { matches, missing } = diffTaxonomy(
      { country: "turquie", continent: "ASIE", destinations: ["ISTANBUL", "Bursa"], tours: [], adventures: [] },
      ctx
    );
    assert.equal(matches.country, "Turquie");
    assert.equal(matches.continent, "Asie");
    assert.equal(matches.destinationId, "d1");
    assert.deepEqual(missing, [{ type: "destinations", typeLabel: "Destination", name: "Bursa" }]);
  });

  it("dedupes repeated missing values", () => {
    const { missing } = diffTaxonomy(
      { destinations: ["Dubaï", "dubai"], tours: [], adventures: [] },
      ctx
    );
    // "Dubaï" vs "dubai" normalize identically — one checklist entry only
    assert.equal(missing.filter((m) => normalizeName(m.name) === "dubai").length, 1);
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
        departureDates: [{ from: "01/06", to: "08/06" }, { from: "bad", to: "date" }],
        suppliments: [{ label: "Excursion", pricePerPax: 300 }],
      },
    });
    assert.equal(typeof data.sections[0].id, "number");
    assert.equal(data.days[0].image, null);
    assert.deepEqual(data.hotelCategories[0].hotels[0].allotment, []);
    assert.equal(data.hotelCategories[0].hotels[0].blockWhenFull, false);
    assert.deepEqual(data.hotelCategories[0].hotels[0].cols, ["500"]);
    assert.equal(data.departureDates.length, 1); // invalid DD/MM dropped
    assert.equal(data.tabs.length, 4);
    assert.equal(data.basePrice, 1000);
  });
});

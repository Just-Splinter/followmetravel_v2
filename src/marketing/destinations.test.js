import { describe, expect, it } from "vitest";
import { slugify } from "./seo";
import { slugify as apiSlugify } from "../../api/src/common/slug";
import {
  displayYear,
  inPlace,
  destinationDefaults,
  destinationEntries,
  destinationPath,
  destinationsWithTrips,
  faqJsonLd,
  fullSeoTitle,
  introParagraphs,
  isOmraDestination,
  mergeSeoFields,
  packagesForDestination,
} from "./destinations";
import { customIntro, destinationPageForPackage, indexSeoPages, seoFaq, withSeo } from "../services/seoPages";

const NOW = new Date(2026, 10, 13); // 13 nov. 2026

const pkg = (id, extra = {}, data = {}) => ({
  $id: id,
  title: `Voyage ${id}`,
  status: "published",
  basePrice: 10000,
  country: "",
  destinations: "",
  data: JSON.stringify(data),
  ...extra,
});

describe("slug des pages destination", () => {
  it("retire accents et casse comme l'API (api/src/common/slug.ts)", () => {
    expect(slugify("Thaïlande")).toBe("thailande");
    expect(slugify("Égypte")).toBe("egypte");
    expect(slugify("Émirats")).toBe("emirats");
    expect(slugify("Émirats Arabes Unis")).toBe("emirats-arabes-unis");
    expect(slugify("Singapour & Kuala Lumpur")).toBe("singapour-et-kuala-lumpur");
    for (const name of ["Thaïlande", "Égypte", "Émirats", "Arabie Saoudite", "Côte d'Ivoire", "Singapour & Kuala Lumpur", "  Bali — Évasion  "]) {
      expect(slugify(name)).toBe(apiSlugify(name));
    }
  });
  it("construit le chemin /voyages-organises/<slug>", () => {
    expect(destinationPath("Thaïlande")).toBe("/voyages-organises/thailande");
    expect(destinationPath("Indonésie")).toBe("/voyages-organises/indonesie");
  });
});

describe("rattachement des packages à une destination", () => {
  const thai = { $id: "d-thai", name: "Thaïlande", status: "published" };
  const products = [
    pkg("a", { destinations: "d-thai", country: "Thaïlande" }),
    pkg("b", { destinations: "", country: "thailande" }), // pas de destination : pays = nom
    pkg("c", { destinations: "d-bali", country: "Thaïlande" }), // destination renseignée ailleurs : exclu
    pkg("d", { destinations: ["d-thai", "d-x"] }), // liste : la première
    pkg("i", { destinations: "d-supprimee", country: "Thaïlande" }), // destination inconnue : pays
    pkg("e", { destinations: "d-thai", status: "draft" }), // non publié
    pkg("f", { destinations: "d-thai", unpublishAt: "2026-11-01" }), // retiré
    pkg("g", { destinations: "d-thai", publishAt: "2026-12-01" }), // programmé plus tard
    pkg("h", { destinations: "d-thai", status: "active" }),
    { $id: "hero", title: "Hero", status: "draft", data: JSON.stringify({ kind: "hero-slide" }), country: "Thaïlande" },
  ];
  it("par id, à défaut par pays, packages publiés seulement", () => {
    const known = new Set(["d-thai", "d-bali", "d-x"]);
    expect(packagesForDestination(thai, products, NOW, known).map((p) => p.$id)).toEqual(["a", "b", "d", "i", "h"]);
  });
  it("liste les destinations ayant au moins un package, hors Omra et brouillons", () => {
    const destinations = [
      thai,
      { $id: "d-kerala", name: "Kerala", status: "published" },
      { $id: "d-ar", name: "Arabie Saoudite", status: "published", listing: "Omra" },
      { $id: "d-draft", name: "Japon", status: "draft" },
      { $id: "d-off", name: "Pérou", status: "inactive" },
    ];
    const list = [...products.filter((p) => p.$id !== "i"), pkg("j", { country: "Japon" }), pkg("o", { destinations: "d-ar" }), pkg("p", { country: "Pérou" })];
    const entries = destinationEntries(destinations, list, NOW);
    expect(entries.map((e) => e.slug)).toEqual(["thailande"]);
    expect(entries[0].path).toBe("/voyages-organises/thailande");
    // « c » pointe vers une destination absente de la liste : rattaché par son pays (règle de l'API).
    expect(entries[0].packages.map((p) => p.$id)).toEqual(["a", "b", "c", "d", "h"]);
  });
  it("suggestions de la recherche : destinations avec un voyage en ligne, Omra comprise", () => {
    const destinations = [
      thai,
      { $id: "d-ar", name: "Arabie Saoudite", status: "published" },
      { $id: "d-vide", name: "Kenya", status: "published" },
      { $id: "d-draft", name: "Japon", status: "draft" },
    ];
    const list = [pkg("a", { destinations: "d-thai" }), pkg("o", { destinations: "d-ar" }), pkg("j", { country: "Japon" })];
    expect(destinationsWithTrips(destinations, list, NOW).map((d) => d.$id)).toEqual(["d-thai", "d-ar"]);
  });
  it("reconnaît la destination Omra", () => {
    expect(isOmraDestination({ name: "Arabie Saoudite" })).toBe(true);
    expect(isOmraDestination({ name: "La Mecque", listing: "Omra" })).toBe(true);
    expect(isOmraDestination({ name: "Omra" })).toBe(true);
    expect(isOmraDestination({ name: "Égypte" })).toBe(false);
  });
});

describe("textes par défaut d'une destination", () => {
  const packages = [
    pkg("a", { title: "Grand Tour de Thaïlande", basePrice: 14900 }, { departureDates: [{ from: "02/03" }, { from: "20/11" }], sections: [{ title: "Offre comprend", items: [{ text: "Vols aller-retour" }, { text: "Hôtels 4*" }] }] }),
    pkg("b", { title: "Thaïlande du Nord", basePrice: 16500 }, { departureDates: [{ from: "15/12" }] }),
  ];
  const f = destinationDefaults("Thaïlande", packages, { now: NOW, agency: { depositPercent: 30, balanceDaysBeforeDeparture: 30 } });

  it("suit les formules de l'API (titre, description, H1)", () => {
    expect(f.title).toBe("Voyage organisé Thaïlande au départ du Maroc (2026)");
    expect(f.h1).toBe("Voyage organisé Thaïlande au départ du Maroc");
    expect(f.description).toBe(
      "Circuits et séjours en Thaïlande au départ de Casablanca : départs 2026, prix dès 14 900 DH, vols et hôtels inclus, paiement en plusieurs fois."
    );
    expect(f.description.length).toBeLessThanOrEqual(160);
    expect(f.keywords[0]).toBe("voyage organisé thaïlande");
    expect(f.noindex).toBe(false);
  });
  it("tire prix et dates du catalogue, sans affirmation de visa", () => {
    const paras = introParagraphs(f.intro);
    expect(paras).toHaveLength(2);
    expect(paras[0]).toContain("2 circuits au programme (Grand Tour de Thaïlande, Thaïlande du Nord)");
    // Prochaines dates à partir du 13/11/2026 : 20/11, 15/12, puis 02/03/2027.
    expect(paras[1]).toBe(
      "Prochains départs : 20 novembre 2026, 15 décembre 2026, 2 mars 2027. Prix à partir de 14 900 DH par personne, règlement possible en plusieurs fois."
    );
    expect(f.faq.find((x) => /visa/i.test(x.q)).a).toBe("Nos conseillers vous indiquent les formalités de visa à jour pour les passeports marocains.");
    expect(f.faq.find((x) => /plusieurs fois/.test(x.q)).a).toBe("Oui : un acompte de 30 % à la réservation, puis le solde au plus tard 30 jours avant le départ.");
    expect(f.faq.find((x) => /comprend/.test(x.q)).a).toBe("Vols aller-retour, Hôtels 4*.");
    expect(f.faq.length).toBeLessThanOrEqual(8);
  });
  it("préfère les départs réels de l'API et l'année du prochain départ", () => {
    const deps = [
      { packageId: "a", start: "2027-01-10", price: 15400, closed: false },
      { packageId: "a", start: "2027-02-01", price: 14900, closed: true },
      { packageId: "zz", start: "2026-12-01", price: 9000, closed: false },
    ];
    const g = destinationDefaults("Thaïlande", packages, { now: NOW, departures: deps });
    expect(g.title).toBe("Voyage organisé Thaïlande au départ du Maroc (2027)");
    expect(g.faq.find((x) => /dates/.test(x.q)).a).toBe("Prochains départs depuis Casablanca : 10 janvier 2027 (15 400 DH).");
  });
  it("prépositions et prix absent", () => {
    expect(inPlace("Bali")).toBe("à Bali");
    expect(inPlace("Kerala")).toBe("au Kerala");
    expect(inPlace("Maldives")).toBe("aux Maldives");
    expect(inPlace("Égypte")).toBe("en Égypte");
    const g = destinationDefaults("Bali", [pkg("z", { basePrice: 0 })], { now: NOW });
    expect(g.description).toBe("Circuits et séjours à Bali au départ de Casablanca : départs 2026, vols et hôtels inclus, paiement en plusieurs fois.");
    expect(g.faq.some((x) => /prix/i.test(x.q))).toBe(false);
    expect(displayYear([], "2026-11-13")).toBe(2026);
  });
});

describe("champs SEO effectifs et titre complet", () => {
  it("une valeur vide garde la valeur par défaut", () => {
    const d = { title: "A", description: "B", h1: "C", intro: "D", faq: [{ q: "q", a: "a" }], keywords: [], noindex: false };
    expect(mergeSeoFields(d, { title: "", description: "Neuve", faq: [], noindex: true })).toEqual({ ...d, description: "Neuve", noindex: true });
  });
  it("ajoute la marque si le total tient en 65 caractères", () => {
    expect(fullSeoTitle("Voyage organisé Bali")).toBe("Voyage organisé Bali | Follow Me Travel");
    const long = "Voyage organisé Thaïlande au départ du Maroc (2026)";
    expect(fullSeoTitle(long)).toBe(long);
  });
  it("produit le JSON-LD FAQPage", () => {
    expect(faqJsonLd([])).toBeNull();
    expect(faqJsonLd([{ q: "Q ?", a: "R." }]).mainEntity[0]).toEqual({ "@type": "Question", name: "Q ?", acceptedAnswer: { "@type": "Answer", text: "R." } });
  });
});

describe("pages SEO de l'API côté site", () => {
  const seo = indexSeoPages([
    { key: "home", type: "static", path: "/", fullTitle: "Accueil | Follow Me Travel", fields: { description: "Desc", noindex: false } },
    { key: "destination:d-thai", type: "destination", path: "/voyages-organises/thailande", entityId: "d-thai", label: "Thaïlande", fields: {} },
    { key: "destination:d-indo", type: "destination", path: "/voyages-organises/indonesie", entityId: "d-indo", label: "Indonésie", fields: {} },
  ]);
  it("trouve la page destination d'un voyage (id, puis pays)", () => {
    expect(destinationPageForPackage(seo, { destinations: "d-thai", country: "Indonésie" }).path).toBe("/voyages-organises/thailande");
    expect(destinationPageForPackage(seo, { destinations: "", country: "Indonesie" }).path).toBe("/voyages-organises/indonesie");
    expect(destinationPageForPackage(seo, { destinations: "d-bali", country: "Indonésie" }).path).toBe("/voyages-organises/indonesie");
    expect(destinationPageForPackage(seo, { destinations: "d-bali", country: "Turquie" })).toBeNull();
    expect(destinationPageForPackage(null, { destinations: "d-thai" })).toBeNull();
  });
  it("passe le titre complet tel quel à usePageMeta, ou garde les valeurs de la page", () => {
    expect(withSeo(seo.byKey.get("home"), undefined, undefined, { path: "/" })).toEqual(["Accueil | Follow Me Travel", "Desc", { path: "/", exactTitle: true, noindex: false }]);
    expect(withSeo(null, "T", "D", { path: "/x" })).toEqual(["T", "D", { path: "/x" }]);
  });
});

describe("FAQ et intro publiées (fiche voyage, Omra, accueil, recherche)", () => {
  const faq = [{ q: "Q ?", a: "R." }, { q: "Sans réponse ?", a: "" }];
  it("FAQ de l'API (questions complètes), sinon rien : affichage et FAQPage suivent la même liste", () => {
    expect(seoFaq({ fields: { faq } })).toEqual([{ q: "Q ?", a: "R." }]);
    expect(seoFaq(null)).toEqual([]);
    expect(seoFaq({ fields: {} })).toEqual([]);
    expect(faqJsonLd(seoFaq({ fields: { faq: [] } }))).toBeNull();
  });
  it("intro « En bref » seulement si personnalisée et différente des textes déjà affichés", () => {
    const page = { custom: ["intro"], fields: { intro: "Bangkok et les îles.\n\nDépart le 10 janvier 2027." } };
    expect(customIntro(page, ["Autre accroche"])).toBe("Bangkok et les îles.\n\nDépart le 10 janvier 2027.");
    expect(customIntro({ ...page, custom: [] })).toBe("");
    expect(customIntro({ custom: ["intro"], fields: { intro: "Accroche" } }, ["  accroche "])).toBe("");
    expect(customIntro(null)).toBe("");
  });
});

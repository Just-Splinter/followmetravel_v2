import { describe, expect, it } from "vitest";
import {
  agentKpis, clusterTotals, coverageOf, filterKeywords, linkedKeywords, paginate, proposalSummary, rankKeywords, rankOpportunities, significantWords, sortKeywords,
} from "./seoAgentDash";

// Pages publiques (GET /v1/seo/pages), forme réduite.
const PAGES = [
  { key: "home", type: "static", path: "/", label: "Accueil", fullTitle: "Agence de voyage à Casablanca : voyages organisés, circuits et Omra", fields: { description: "Agence de voyages à Casablanca.", keywords: ["agence de voyage casablanca"] } },
  { key: "omra", type: "static", path: "/omra", label: "Omra", fullTitle: "Omra 2027 : prix et programmes au départ de Casablanca", fields: { description: "Omra 2027 avec Follow Me Travel.", keywords: ["omra 2027", "prix omra"] } },
  { key: "destination:thai", type: "destination", path: "/voyages-organises/thailande", label: "Thaïlande", fullTitle: "Voyage organisé Thaïlande au départ du Maroc (2027)", fields: { description: "Circuits et séjours en Thaïlande.", keywords: ["circuit thaïlande"] } },
  { key: "package:bali", type: "package", path: "/voyages/bali/bali-evasion", label: "Bali Évasion", fullTitle: "Bali Évasion — voyage organisé Indonésie | Follow Me Travel", fields: { description: "Rizières et plages de Bali, vols inclus.", keywords: [] } },
];

const KEYWORDS = [
  { query: "voyage organisé thailande", lang: "fr", score: 87, cluster: "Thaïlande" },
  { query: "omra", lang: "fr", score: 95, cluster: "omra" },
  { query: "voyages organisés thaïlande prix", lang: "fr", score: 40, cluster: "Thaïlande" },
  { query: "voyage organisé egypte", lang: "fr", score: 70, cluster: "Égypte" },
  { query: "circuit egypte casablanca", lang: "fr", score: 30, cluster: "Égypte" },
  { query: "عمرة 2027", lang: "ar", score: 60, cluster: "omra" },
  { query: "agence de voyage casablanca", lang: "fr", score: 50, cluster: "agence locale" },
  { query: "rizières bali", lang: "fr", score: 12, cluster: "Bali" },
];

describe("couverture des mots-clés par les pages du site", () => {
  it("mots significatifs : accents, pluriels et mots vides ignorés", () => {
    expect(significantWords("Voyages organisés en Thaïlande")).toEqual(["voyage", "organise", "thailande"]);
  });

  it("titre, puis mots-clés, puis description ; expression exacte ou tous les mots", () => {
    expect(coverageOf("voyage organisé thailande", PAGES)).toMatchObject({ key: "destination:thai", where: "titre" });
    expect(coverageOf("circuit thaïlande", PAGES)).toMatchObject({ key: "destination:thai", where: "mots-clés" });
    expect(coverageOf("rizières bali", PAGES)).toMatchObject({ key: "package:bali", where: "description" });
    // Plusieurs pages contiennent « omra » : celle dont le titre commence par la requête gagne.
    expect(coverageOf("omra", PAGES)).toMatchObject({ key: "omra", where: "titre" });
    expect(coverageOf("voyage organisé egypte", PAGES)).toBeNull();
    expect(coverageOf("عمرة 2027", PAGES)).toBeNull();
    expect(coverageOf("", PAGES)).toBeNull();
  });

  it("classement : rang par score, couverture calculée, thématiques totalisées", () => {
    const ranked = rankKeywords(KEYWORDS, PAGES);
    expect(ranked.map((k) => k.rank)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(ranked[0]).toMatchObject({ query: "omra", rank: 1, coverage: { key: "omra" } });
    expect(ranked.find((k) => k.query === "voyages organisés thaïlande prix").coverage).toBeNull(); // « prix » absent de la page
    expect(clusterTotals(ranked).slice(0, 3)).toEqual([
      { cluster: "omra", total: 155, count: 2 },
      { cluster: "Thaïlande", total: 127, count: 2 },
      { cluster: "Égypte", total: 100, count: 2 },
    ]);
  });

  it("filtres, tri par colonne et pagination à 25 lignes", () => {
    const ranked = rankKeywords(KEYWORDS, PAGES);
    expect(filterKeywords(ranked, { coverage: "uncovered" }).map((k) => k.query)).toEqual(["voyage organisé egypte", "عمرة 2027", "voyages organisés thaïlande prix", "circuit egypte casablanca"]);
    expect(filterKeywords(ranked, { lang: "ar" })).toHaveLength(1);
    expect(filterKeywords(ranked, { cluster: "Égypte", q: "casa" }).map((k) => k.query)).toEqual(["circuit egypte casablanca"]);
    expect(sortKeywords(ranked, "score", "asc")[0].query).toBe("rizières bali");
    expect(sortKeywords(ranked, "query", "asc")[0].query).toBe("agence de voyage casablanca");
    const many = Array.from({ length: 60 }, (_, i) => ({ rank: i + 1 }));
    expect(paginate(many, 3, 25)).toMatchObject({ page: 3, pages: 3, total: 60 });
    expect(paginate(many, 3, 25).rows).toHaveLength(10);
    expect(paginate(many, 9, 25).page).toBe(3);
    expect(paginate([], 1, 25)).toMatchObject({ page: 1, pages: 1, rows: [] });
  });
});

describe("opportunités : mots-clés liés, priorité, type et action", () => {
  const ranked = rankKeywords(KEYWORDS, PAGES);

  it("requêtes citées et thématique nommée", () => {
    const linked = linkedKeywords({ title: "Égypte très demandée", detail: "« voyage organisé egypte » (70)" }, ranked);
    expect(linked.map((k) => k.query)).toEqual(["voyage organisé egypte", "circuit egypte casablanca"]);
    // Thématiques générales (« prix ») jamais rattachées par leur nom.
    expect(linkedKeywords({ title: "Mettre en avant les prix", detail: "" }, [{ query: "voyage pas cher", cluster: "prix", score: 9 }])).toEqual([]);
  });

  it("triées par priorité (somme des scores liés) ; produit absent, contenu à enrichir, page à créer", () => {
    const out = rankOpportunities([
      { title: "Destination demandée absente du catalogue : Égypte", detail: "Requêtes : « voyage organisé egypte » (70), « circuit egypte casablanca » (30)." },
      { title: "Omra : enrichir la page", detail: "« omra » (95), « عمرة 2027 » (60)" },
      { title: "Page Thaïlande prix", detail: "« voyages organisés thaïlande prix » (40)" },
      { title: "Lune de miel : offre à concevoir", detail: "« lune de miel maldives » (25)" },
      { detail: "sans titre" },
    ], [...ranked, { query: "lune de miel maldives", lang: "fr", score: 25, cluster: "Maldives", coverage: null }]);
    expect(out.map((o) => [o.title, o.priority, o.type])).toEqual([
      ["Omra : enrichir la page", 155, "enrich"],
      // La thématique nommée (Thaïlande) rattache aussi « voyage organisé thailande », déjà couvert.
      ["Page Thaïlande prix", 127, "enrich"],
      ["Destination demandée absente du catalogue : Égypte", 100, "missing"],
      ["Lune de miel : offre à concevoir", 25, "create"],
    ]);
    expect(out[0].action).toEqual({ label: "Enrichir la page « Omra »", to: "/dashboard/seo?page=omra" });
    expect(out[2]).toMatchObject({ typeLabel: "Destination ou produit absent", action: { to: "/dashboard/packages?new=1" } });
    expect(out[3]).toMatchObject({ typeLabel: "Page à créer", action: { to: "/dashboard/packages" } });
    expect(rankOpportunities(null, ranked)).toEqual([]);
    // Peu de mots-clés couverts, mais le texte demande d'enrichir une page existante.
    const few = rankOpportunities([{ title: "Omra : compléter la FAQ", detail: "« omra » (95), « عمرة 2027 » (60), « voyage organisé egypte » (70)" }], ranked)[0];
    expect(few).toMatchObject({ type: "enrich", action: { to: "/dashboard/seo?page=omra" } });
  });
});

describe("indicateurs du bandeau", () => {
  it("mots-clés, langues, thématiques, couverture, opportunités, propositions par statut", () => {
    const ranked = rankKeywords(KEYWORDS, PAGES);
    const proposals = [{ status: "pending" }, { status: "pending" }, { status: "accepted" }, { status: "rejected" }];
    expect(agentKpis({ keywords: ranked, opportunities: [{}, {}], proposals })).toEqual({
      keywords: 8, fr: 7, ar: 1, clusters: 5, covered: 4, uncovered: 4, coverageRate: 50, opportunities: 2, pending: 2, accepted: 1, rejected: 1,
    });
    expect(agentKpis()).toMatchObject({ keywords: 0, coverageRate: 0, pending: 0 });
  });

  it("proposition : type de page et champs réellement modifiés", () => {
    const p = proposalSummary({ key: "destination:thai", current: { title: "A", h1: "B" }, proposed: { title: "A2", h1: "B" } });
    expect(p).toMatchObject({ pageType: "Destination", changed: ["title"], changedCount: 1 });
    expect(proposalSummary({ key: "home", current: {}, proposed: {} }).pageType).toBe("Page fixe");
  });
});

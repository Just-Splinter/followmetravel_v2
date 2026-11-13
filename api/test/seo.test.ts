import { HttpException } from "@nestjs/common";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { packagePath, slugify } from "../src/common/slug";
import type { Config } from "../src/config";
import {
  BRAND_SUFFIX, CatalogInput, Departure, Doc, MAX_FULL_TITLE, OverrideRow, VISA_SENTENCE, buildModel, containsKeyword, fullTitleOf,
  mergeFields, packageSeo, packageTitle, pageChecks, sanitizeFields,
} from "../src/seo/seo.core";
import { ldKit, renderSitemap, renderSnapshot } from "../src/seo/seo.render";
import { INDEXNOW_URL, SeoService } from "../src/seo/seo.service";
import {
  NO_AI_MESSAGE, SeoAgentService, clusterOf, numbersIn, placesOf, researchSeeds, scoreSuggestions, validateAgentOutput,
} from "../src/seo/seo.agent";
import { SeoController } from "../src/seo/seo.controller";

const SITE = "https://www.followmetravel.ma";
const TODAY = "2026-11-13";

/* ── Données de test (même forme que la base) ───────────────────────── */

const pkgDoc = (id: string, attrs: Record<string, unknown>, data: Record<string, unknown> = {}): Doc => ({
  $id: id,
  $createdAt: "2026-10-01T10:00:00.000Z",
  $updatedAt: "2026-10-19T17:00:00.000Z",
  status: "published",
  ...attrs,
  data: JSON.stringify(data),
});

const PRODUCTS: Doc[] = [
  pkgDoc("pkg-thai", { title: "Grand Tour de Thaïlande", country: "Thaïlande", basePrice: 14900, destinations: "dest-thai", $updatedAt: "2026-11-01T09:00:00.000Z" }, {
    durationLabel: "10 jours / 9 nuits",
    tagline: "Bangkok, Chiang Mai et les îles du Sud",
    heroBg: "https://img.test/thai.jpg",
    gallery: [{ url: "https://img.test/thai-2.jpg" }],
    days: [{ title: "Arrivée à Bangkok" }, { title: "Bangkok" }, { title: "Chiang Mai", activities: [{ label: "Temples" }] }, { title: "Phuket" }],
    sections: [{ title: "Le prix comprend", items: [{ text: "Vols aller-retour" }, { text: "Hôtels 4 étoiles" }] }],
  }),
  pkgDoc("pkg-bali", { title: "Bali Évasion", country: "Indonésie", basePrice: 13900, destinations: "dest-bali" }, { durationLabel: "9 jours / 7 nuits" }),
  pkgDoc("pkg-java", { title: "Java Volcans", country: "Indonésie", basePrice: 15800, destinations: "" }, { durationLabel: "8 jours" }),
  pkgDoc("pkg-xss", { title: 'Séjour <script>alert("x")</script> & "Spa"', country: "Turquie", basePrice: 6990, status: "active" }, { tagline: "Istanbul <b>la magnifique</b>" }),
  pkgDoc("pkg-draft", { title: "Brouillon", country: "Japon", status: "draft" }),
  pkgDoc("pkg-future", { title: "Futur", country: "Japon", publishAt: "2099-01-01" }),
  pkgDoc("omra-1", { title: "Omra Ramadan 2027", status: "published", basePrice: 18500 }, { kind: "omra", year: 2027, pricing: [{ price: 18500 }, { price: 21000 }], dates: [{ from: "2027-02-10", to: "2027-02-25", label: "Ramadan" }] }),
  pkgDoc("hero-1", { title: "Hero", status: "draft" }, { kind: "hero-slide" }),
];

const destDoc = (id: string, name: string, extra: Record<string, unknown> = {}): Doc => ({
  $id: id, $updatedAt: "2026-10-19T17:17:42.000Z", name, status: "published", emoji: `https://img.test/${id}.jpg`, ...extra,
});

const DESTINATIONS: Doc[] = [
  destDoc("dest-thai", "Thaïlande"),
  destDoc("dest-bali", "Bali"),
  destDoc("dest-indo", "Indonésie"),
  destDoc("dest-arabie", "Arabie Saoudite", { listing: "Omra" }),
  destDoc("dest-japon", "Japon", { status: "draft" }),
  destDoc("dest-maldives", "Maldives"),
];

const dep = (packageId: string, start: string, end: string, price: number, extra: Partial<Departure> = {}): Departure => ({
  packageId, title: packageId, start, end, price, closed: false, remaining: null, ...extra,
});

const DEPARTURES: Departure[] = [
  dep("pkg-bali", "2026-12-20", "2026-12-28", 13900),
  dep("pkg-thai", "2027-01-10", "2027-01-19", 14900, { remaining: 4 }),
  dep("pkg-thai", "2027-03-05", "2027-03-14", 15900),
];

const AGENCY = { tradeName: "Follow Me Travel", city: "Casablanca", phones: ["+212 664 586 425"], email: "contact@followmetravel.ma", depositPercent: 30, balanceDaysBeforeDeparture: 30 };

const input = (over: Partial<CatalogInput> = {}): CatalogInput => ({
  products: PRODUCTS, destinations: DESTINATIONS, departures: DEPARTURES, agency: AGENCY, overrides: new Map(), today: TODAY, ...over,
});

const overrides = (entries: Record<string, OverrideRow["fields"]>) =>
  new Map(Object.entries(entries).map(([k, fields]) => [k, { fields, updatedAt: "2026-11-12T08:00:00.000Z", updatedBy: "Sara" }]));

/* ── Valeurs par défaut ─────────────────────────────────────────────── */

describe("valeurs par défaut", () => {
  const model = buildModel(input());
  const page = (key: string) => model.byKey.get(key)!;

  it("pages gérées : statiques, packages publiés, destinations avec package (hors Omra, brouillon, vide)", () => {
    expect(model.pages.map((p) => p.key)).toEqual([
      "home", "search", "omra", "contact",
      "package:pkg-thai", "package:pkg-bali", "package:pkg-java", "package:pkg-xss",
      "destination:dest-thai", "destination:dest-bali", "destination:dest-indo",
    ]);
    // Java n'a pas de destination liée : rattachée par son pays.
    expect(model.destinations.find((d) => d.id === "dest-indo")!.packages.map((p) => p.id)).toEqual(["pkg-java"]);
    expect(page("destination:dest-thai").path).toBe("/voyages-organises/thailande");
    expect(page("package:pkg-thai").path).toBe("/voyages/pkg-thai/grand-tour-de-thailande");
  });

  it("titres : marque ajoutée seulement si le total tient en 65 caractères", () => {
    for (const p of model.pages) {
      if (p.fullTitle.endsWith(BRAND_SUFFIX)) expect(p.fullTitle.length).toBeLessThanOrEqual(MAX_FULL_TITLE);
      else expect(`${p.effective.title}${BRAND_SUFFIX}`.length).toBeGreaterThan(MAX_FULL_TITLE);
    }
    expect(fullTitleOf("Contact")).toBe("Contact | Follow Me Travel");
    expect(page("home").effective.title).toBe("Agence de voyage à Casablanca : voyages organisés, circuits et Omra");
    expect(page("home").fullTitle).toBe(page("home").effective.title); // 67 caractères : pas de marque
  });

  it("années : prochain départ (recherche, destination), année Omra", () => {
    expect(page("search").effective.title).toBe("Voyages organisés au départ du Maroc : circuits et séjours 2026");
    expect(page("omra").effective.title).toBe("Omra 2027 : prix et programmes au départ de Casablanca");
    expect(page("destination:dest-thai").effective.title).toBe("Voyage organisé Thaïlande au départ du Maroc (2027)");
    expect(page("destination:dest-bali").effective.description).toBe(
      "Circuits et séjours à Bali au départ de Casablanca : départs 2026, prix dès 13 900 DH, vols et hôtels inclus, paiement en plusieurs fois.",
    );
  });

  it("package : titre avec pays (sans répétition), description avec départ Casablanca et prix « dès »", () => {
    expect(page("package:pkg-thai").effective.title).toBe("Grand Tour de Thaïlande — voyage organisé");
    // « Java Volcans : voyage organisé Indonésie au départ de Casablanca » dépasse 60 caractères → forme courte.
    expect(page("package:pkg-java").effective.title).toBe("Java Volcans — voyage organisé Indonésie");
    expect(packageTitle({ ...model.packages[0], title: "Kerala", country: "Inde" })).toBe("Kerala : voyage organisé Inde au départ de Casablanca");
    const desc = page("package:pkg-thai").effective.description;
    expect(desc).toContain("Départ Casablanca, dès 14 900 DH.");
    expect(desc.startsWith("Bangkok, Chiang Mai et les îles du Sud.")).toBe(true);
    for (const p of model.pages) expect(p.effective.description.length, `${p.key} : ${p.effective.description}`).toBeLessThanOrEqual(160);
  });

  it("destination : intro et FAQ factuelles, visa jamais affirmé", () => {
    const f = page("destination:dest-thai").effective;
    expect(f.h1).toBe("Voyage organisé Thaïlande au départ du Maroc");
    expect(f.intro.split("\n\n")).toHaveLength(2);
    expect(f.intro).toContain("10 janvier 2027");
    expect(f.faq.map((q) => q.q)).toContain("Faut-il un visa pour un voyage en Thaïlande avec un passeport marocain ?");
    expect(f.faq.find((q) => /visa/.test(q.q))!.a).toBe(VISA_SENTENCE);
    expect(f.faq.find((q) => /plusieurs fois/.test(q.q))!.a).toContain("acompte de 30 %");
    expect(f.faq.find((q) => /comprend/.test(q.q))!.a).toBe("Vols aller-retour, Hôtels 4 étoiles.");
  });
});

/* ── Surcharges ─────────────────────────────────────────────────────── */

describe("fusion des surcharges", () => {
  it("champ surchargé prioritaire ; vide = valeur par défaut", () => {
    const model = buildModel(input({ overrides: overrides({ "package:pkg-bali": { title: "Bali pas cher", description: "", faq: [] } }) }));
    const p = model.byKey.get("package:pkg-bali")!;
    expect(p.effective.title).toBe("Bali pas cher");
    expect(p.fullTitle).toBe("Bali pas cher | Follow Me Travel");
    expect(p.effective.description).toBe(p.defaults.description);
    expect(p.override).toEqual({ title: "Bali pas cher" });
    expect(p.updatedBy).toBe("Sara");
    expect(p.lastmod).toBe("2026-11-12T08:00:00.000Z"); // max(document, surcharge)
  });

  it("mergeFields : noindex et listes", () => {
    const base = buildModel(input()).byKey.get("home")!.defaults;
    expect(mergeFields(base, { noindex: true }).noindex).toBe(true);
    expect(mergeFields(base, { keywords: [] }).keywords).toEqual(base.keywords);
  });

  it("sanitizeFields : marque retirée, plafonds et types contrôlés", () => {
    expect(sanitizeFields({ title: "  Bali   | Follow Me Travel ", other: 1 })).toEqual({ title: "Bali" });
    expect(sanitizeFields({ intro: "Un.\r\n\r\nDeux.", keywords: "Omra, omra 2027" })).toEqual({ intro: "Un.\n\nDeux.", keywords: ["omra", "omra 2027"] });
    expect(() => sanitizeFields({ intro: "a\n\nb\n\nc\n\nd" })).toThrow(HttpException);
    expect(() => sanitizeFields({ description: "x".repeat(301) })).toThrow(HttpException);
    expect(() => sanitizeFields({ faq: [{ q: "Question ?", a: "" }] })).toThrow(HttpException);
    expect(() => sanitizeFields({ noindex: "oui" })).toThrow(HttpException);
    expect(() => sanitizeFields([1])).toThrow(HttpException);
  });
});

/* ── Checks ─────────────────────────────────────────────────────────── */

describe("checks", () => {
  const levels = (checks: { level: string; message: string }[], re: RegExp) => checks.filter((c) => re.test(c.message)).map((c) => c.level);

  it("titre dupliqué, description trop longue, année dépassée, noindex, mot-clé absent", () => {
    const model = buildModel(input({
      overrides: overrides({
        "package:pkg-bali": { title: "Voyage organisé Thaïlande au départ du Maroc (2027)", noindex: true },
        "package:pkg-java": { description: "x ".repeat(90).trim(), title: "Java 2025 : volcans et rizières" },
      }),
    }));
    const bali = model.byKey.get("package:pkg-bali")!;
    const java = model.byKey.get("package:pkg-java")!;
    const thai = model.byKey.get("destination:dest-thai")!;
    expect(levels(pageChecks(bali, model.pages, 2026), /identique/)).toEqual(["error"]);
    expect(levels(pageChecks(thai, model.pages, 2026), /Titre identique/)).toEqual(["error"]);
    expect(levels(pageChecks(bali, model.pages, 2026), /noindex/)).toEqual(["warn"]);
    expect(levels(pageChecks(java, model.pages, 2026), /Description trop longue/)).toEqual(["error"]);
    expect(levels(pageChecks(java, model.pages, 2026), /Année dépassée/)).toEqual(["warn"]);
    expect(levels(pageChecks(java, model.pages, 2026), /Mot-clé principal/)).toEqual(["warn"]);
    const ok = pageChecks(model.byKey.get("destination:dest-indo")!, model.pages, 2026);
    expect(ok.filter((c) => c.level !== "ok")).toEqual([]);
  });

  it("destination sans FAQ ; « Bientôt en ligne » expliqué", () => {
    const model = buildModel(input({ agency: { ...AGENCY, comingSoon: true } }));
    const d = model.byKey.get("destination:dest-thai")!;
    const page = { ...d, effective: { ...d.effective, faq: [] } };
    expect(levels(pageChecks(page, model.pages, 2026, true), /FAQ/)).toEqual(["warn"]);
    expect(pageChecks(d, model.pages, 2026, true).find((c) => /Bientôt en ligne/.test(c.message))?.level).toBe("warn");
    expect(model.byKey.get("home")!.effective.noindex).toBe(false);
  });

  it("mot-clé : accents, pluriels et mots vides ignorés", () => {
    expect(containsKeyword("Agence de voyage à Casablanca : voyages organisés", "agence de voyage casablanca")).toBe(true);
    expect(containsKeyword("Agence de voyages marocaine", "agence de voyage casablanca")).toBe(false);
    expect(containsKeyword("Voyage organisé Thaïlande", "voyage organise thailande")).toBe(true);
  });
});

/* ── Snapshot ───────────────────────────────────────────────────────── */

describe("snapshot", () => {
  const model = buildModel(input());

  it("fiche voyage : HTML échappé, JSON-LD sans </script>, canonique, départs", () => {
    const snap = renderSnapshot(model, "/voyages/pkg-xss/peu-importe?date=2027-01-01", SITE);
    expect(snap.status).toBe(200);
    expect(snap.head).not.toContain("<script>alert");
    expect(snap.body).not.toContain("<script>");
    expect(snap.body).toContain("Séjour &lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; &amp; &quot;Spa&quot;");
    expect(snap.body).toContain("Istanbul &lt;b&gt;la magnifique&lt;/b&gt;");
    const ld = [...snap.head.matchAll(/<script type="application\/ld\+json" data-ld="page">([\s\S]*?)<\/script>/g)].map((m) => m[1]);
    expect(ld.length).toBe(2);
    for (const json of ld) {
      expect(json).not.toMatch(/<\//);
      JSON.parse(json);
    }
    expect(snap.head).toContain(`<link rel="canonical" href="${SITE}/voyages/pkg-xss/sejour-script-alert-x-script-et-spa" />`);
    expect(snap.head).toContain('<meta name="robots" content="index, follow, max-image-preview:large" />');
    expect(snap.head).toContain('<meta property="og:type" content="product" />');

    const thai = renderSnapshot(model, "/voyages/pkg-thai/grand-tour-de-thailande", SITE);
    expect(thai.body).toContain("4 places restantes");
    expect(thai.body).toContain('<a href="/voyages-organises/thailande">Voir tous nos voyages en Thaïlande</a>');
    expect(thai.body).toContain("<h1>Grand Tour de Thaïlande</h1>");
  });

  it("destination : H1, intro, FAQ visible + FAQPage, maillage vers les packages", () => {
    const snap = renderSnapshot(model, "/voyages-organises/thailande/", SITE);
    expect(snap.status).toBe(200);
    expect(snap.body).toContain("<h1>Voyage organisé Thaïlande au départ du Maroc</h1>");
    expect(snap.body).toContain("<h2>Questions fréquentes</h2>");
    expect(snap.body).toContain('<a href="/voyages/pkg-thai/grand-tour-de-thailande">Grand Tour de Thaïlande</a>');
    expect(snap.body).toContain('<a href="/voyages-organises/bali">');
    const types = [...snap.head.matchAll(/data-ld="page">([\s\S]*?)<\/script>/g)].map((m) => JSON.parse(m[1])["@type"]);
    expect(types).toEqual(["BreadcrumbList", "FAQPage"]);
    expect(snap.head).toContain("<title>Voyage organisé Thaïlande au départ du Maroc (2027)</title>");
  });

  it("chemin inconnu : 404 noindex, sans canonique", () => {
    for (const path of ["/inconnu", "/voyages/pkg-draft/brouillon", "/voyages-organises/japon", "/voyages-organises/arabie-saoudite", "/legal/autre"]) {
      const snap = renderSnapshot(model, path, SITE);
      expect(snap.status).toBe(404);
      expect(snap.head).toContain("noindex, follow");
      expect(snap.head).not.toContain("canonical");
    }
    expect(renderSnapshot(model, "/legal/cgv", SITE).status).toBe(200);
  });

  it("« Bientôt en ligne » : accueil = page d'attente, le reste en noindex", () => {
    const cs = buildModel(input({ agency: { ...AGENCY, comingSoon: true, comingSoonTitle: "On arrive" } }));
    const home = renderSnapshot(cs, "/", SITE);
    expect(home.body).toContain("<h1>On arrive</h1>");
    expect(home.head).toContain("index, follow");
    expect(renderSnapshot(cs, "/voyages/pkg-thai/grand-tour-de-thailande", SITE).head).toContain("noindex, follow");
  });
});

/* ── Sitemap ────────────────────────────────────────────────────────── */

describe("sitemap", () => {
  it("pages indexables, images, lastmod ; noindex exclu", () => {
    const xml = renderSitemap(buildModel(input({ overrides: overrides({ "package:pkg-java": { noindex: true } }) })), SITE);
    expect(xml).toContain(`<loc>${SITE}/voyages/pkg-thai/grand-tour-de-thailande</loc>\n    <lastmod>2026-11-01</lastmod>`);
    expect(xml).toContain("<image:loc>https://img.test/thai-2.jpg</image:loc>");
    expect(xml).toContain(`<loc>${SITE}/voyages-organises/thailande</loc>`);
    expect(xml).toContain(`<loc>${SITE}/legal/cgv</loc>`);
    expect(xml).not.toContain("pkg-java");
    expect(xml).not.toContain("pkg-draft");
    expect(xml).toContain("<image:loc>https://img.test/dest-thai.jpg</image:loc>");
  });

  it("« Bientôt en ligne » : seulement l'accueil", () => {
    const xml = renderSitemap(buildModel(input({ agency: { ...AGENCY, comingSoon: true } })), SITE);
    expect([...xml.matchAll(/<loc>(.*?)<\/loc>/g)].map((m) => m[1])).toEqual([`${SITE}/`]);
  });
});

/* ── Alignement avec le front (src/marketing/seo.js) ────────────────── */

describe("alignement avec src/marketing/seo.js", () => {
  const frontPath = pathToFileURL(resolve(__dirname, "../../src/marketing/seo.js")).href;
  const front = () => import(/* @vite-ignore */ frontPath) as Promise<Record<string, any>>;

  it("slug et chemin identiques (noms accentués)", async () => {
    const f = await front();
    for (const name of ["Thaïlande", "Égypte", "Émirats", "Émirats Arabes Unis", "Grand Tour de Thaïlande", "Singapour & Kuala Lumpur", "Côte d'Ivoire", "  Dubaï  2027 ", "Ça_va"]) {
      expect(slugify(name)).toBe(f.slugify(name));
    }
    expect(slugify("Thaïlande")).toBe("thailande");
    expect(slugify("Égypte")).toBe("egypte");
    expect(slugify("Émirats")).toBe("emirats");
    expect(packagePath("6ad49ec1263f58d4293d", "Istanbul & Cappadoce")).toBe(f.packagePath("6ad49ec1263f58d4293d", "Istanbul & Cappadoce"));
  });

  it("packageSeo et JSON-LD identiques", async () => {
    const f = await front();
    const kit = ldKit(f.SITE_URL);
    for (const doc of PRODUCTS.slice(0, 4)) {
      const fs = f.packageSeo(doc);
      const ours = packageSeo(doc);
      expect(ours.baseDescription).toBe(fs.description);
      expect(ours.path).toBe(fs.path);
      expect(ours.images).toEqual(fs.images);
      const deps = DEPARTURES.filter((d) => d.packageId === doc.$id);
      expect(kit.packageJsonLd({ ...ours, description: fs.description }, deps)).toEqual(f.packageJsonLd(fs, deps));
    }
    expect(kit.agencyJsonLd(AGENCY)).toEqual(f.agencyJsonLd(AGENCY));
    expect(kit.websiteJsonLd()).toEqual(f.websiteJsonLd());
    expect(kit.breadcrumbJsonLd([["Accueil", "/"], ["Voyages", "/search"]])).toEqual(f.breadcrumbJsonLd([["Accueil", "/"], ["Voyages", "/search"]]));
  });
});

/* ── Agent : recherche et validation de la sortie LLM ───────────────── */

describe("agent — recherche", () => {
  const model = buildModel(input());

  it("graines : têtes génériques, destinations du catalogue, arabe, plafond 150", () => {
    const seeds = researchSeeds(model);
    expect(seeds.length).toBeLessThanOrEqual(150);
    const qs = seeds.map((s) => s.q);
    expect(qs).toContain("agence de voyage casablanca");
    expect(qs).toContain("voyage organisé thaïlande");
    expect(qs).toContain("voyage thaïlande depuis le maroc");
    expect(qs).toContain("omra 2027");
    expect(seeds.find((s) => s.q === "رحلة إلى تايلاند")?.hl).toBe("ar");
    expect(new Set(qs.map((q, i) => `${seeds[i].hl}|${q}`)).size).toBe(seeds.length);
    expect(researchSeeds(model, 10)).toHaveLength(10);
  });

  it("score = somme de (10 − position), clusters", () => {
    const kw = scoreSuggestions([
      { q: "voyage organisé", hl: "fr", suggestions: ["voyage organisé turquie", "voyage organisé thaïlande prix"] },
      { q: "voyage organisé t", hl: "fr", suggestions: ["voyage organisé thaïlande prix", "Voyage organisé Turquie"] },
      { q: "omra", hl: "ar", suggestions: ["عمرة 2027"] },
    ], model);
    expect(kw.find((k) => k.query === "voyage organisé thaïlande prix")).toEqual({ query: "voyage organisé thaïlande prix", lang: "fr", score: 19, cluster: "Thaïlande" });
    expect(kw.find((k) => k.query === "voyage organisé turquie")!.score).toBe(19);
    expect(kw.find((k) => k.query === "عمرة 2027")).toMatchObject({ lang: "ar", cluster: "omra", score: 10 });
    const places = placesOf(model);
    expect(clusterOf("visa thaïlande maroc", places)).toBe("visa");
    expect(clusterOf("agence de voyage casablanca", places)).toBe("agence locale");
    expect(clusterOf("voyage pas cher", places)).toBe("prix");
    expect(clusterOf("voyage organisé egypte", places)).toBe("Égypte");
  });
});

describe("agent — validation de la sortie LLM", () => {
  const model = buildModel(input());

  it("nombres normalisés", () => {
    expect(numbersIn("dès 14 900 DH, 10 jours, le 05/03/2027, 4,5 étoiles")).toEqual(["14900", "10", "5", "3", "2027", "4.5"]);
  });

  it("garde les propositions fondées sur le catalogue, écarte chiffres inventés, visas et clés inconnues", () => {
    const out = validateAgentOutput({
      proposals: [
        { key: "destination:dest-thai", fields: { title: "Voyage organisé Thaïlande 2027 depuis Casablanca", description: "Circuit Thaïlande dès 14 900 DH, 10 jours, départ le 10 janvier 2027.", noindex: true }, rationale: "Requête « voyage organisé thaïlande » (score 87).", targetKeywords: ["Voyage organisé Thaïlande"] },
        { key: "package:pkg-bali", fields: { description: "Bali dès 9 900 DH tout compris, 7 nuits." }, rationale: "prix" },
        { key: "package:pkg-java", fields: { faq: [{ q: "Faut-il un visa ?", a: "Non, l'Indonésie est sans visa pour les Marocains." }] } },
        { key: "package:pkg-thai", fields: { faq: [{ q: "Faut-il un visa ?", a: VISA_SENTENCE }] } },
        { key: "destination:dest-thai", fields: { h1: "Doublon" } },
        { key: "destination:inconnue", fields: { title: "x" } },
        { key: "omra", fields: { title: model.byKey.get("omra")!.effective.title } },
        { key: "search", fields: { title: 42 } },
      ],
      opportunities: [{ title: "Turquie très demandée", detail: "« voyage organisé turquie » (score 19)" }, { detail: "sans titre" }],
    }, model);
    expect(out.proposals.map((p) => p.key)).toEqual(["destination:dest-thai", "package:pkg-thai"]);
    expect(out.proposals[0].proposed).toEqual({
      title: "Voyage organisé Thaïlande 2027 depuis Casablanca",
      description: "Circuit Thaïlande dès 14 900 DH, 10 jours, départ le 10 janvier 2027.",
    });
    expect(out.proposals[0].targetKeywords).toEqual(["voyage organisé thaïlande"]);
    const reasons = Object.fromEntries(out.rejected.map((r) => [r.key, r.reason]));
    expect(reasons["package:pkg-bali"]).toBe("nombre absent du catalogue : 9900");
    expect(reasons["package:pkg-java"]).toMatch(/visa/);
    expect(reasons["destination:inconnue"]).toBe("page inconnue");
    expect(reasons.omra).toBe("aucun changement");
    expect(reasons.search).toMatch(/champs invalides/);
    expect(out.rejected.filter((r) => r.key === "destination:dest-thai")[0].reason).toMatch(/double/);
    expect(out.opportunities).toEqual([{ title: "Turquie très demandée", detail: "« voyage organisé turquie » (score 19)" }]);
  });

  it("sortie illisible : rien n'est proposé", () => {
    expect(validateAgentOutput("pas un objet", model)).toEqual({ proposals: [], opportunities: [], rejected: [] });
  });
});

/* ── Services (base simulée, aucun réseau) ──────────────────────────── */

type Row = Record<string, any>;

/** Base en mémoire réduite aux requêtes des services SEO. */
class FakeDb {
  overrides = new Map<string, Row>();
  settings = new Map<string, any>();
  runs = new Map<string, Row>();
  proposals = new Map<string, Row>();
  calls: string[] = [];

  async transaction<T>(fn: (client: { query: FakeDb["query"] }) => Promise<T>) {
    return fn({ query: (sql: string, params?: unknown[]) => this.query(sql, params) });
  }

  async query(sql: string, params: any[] = []): Promise<{ rows: Row[]; rowCount: number }> {
    this.calls.push(sql);
    const res = (rows: Row[], rowCount = rows.length) => ({ rows, rowCount });
    if (/^SELECT key, fields/.test(sql)) return res([...this.overrides.values()]);
    if (/^INSERT INTO seo_overrides/.test(sql)) {
      this.overrides.set(params[0], { key: params[0], fields: JSON.parse(params[1]), updated_at: new Date("2026-11-13T10:00:00Z"), updated_by: params[2] });
      return res([], 1);
    }
    if (/^DELETE FROM seo_overrides/.test(sql)) return res([], this.overrides.delete(params[0]) ? 1 : 0);
    if (/WHERE name = 'indexnow_key'/.test(sql)) return res(this.settings.has("indexnow_key") ? [{ value: this.settings.get("indexnow_key") }] : []);
    if (/VALUES \('indexnow_key'/.test(sql)) {
      if (!this.settings.has("indexnow_key")) this.settings.set("indexnow_key", JSON.parse(params[0]));
      return res([], 1);
    }
    if (/VALUES \('indexnow_pings'/.test(sql)) {
      this.settings.set("indexnow_pings", [...JSON.parse(params[0]), ...(this.settings.get("indexnow_pings") || [])].slice(0, 20));
      return res([], 1);
    }
    if (/WHERE name = 'indexnow_pings'/.test(sql)) return res(this.settings.has("indexnow_pings") ? [{ value: this.settings.get("indexnow_pings") }] : []);
    if (/^SELECT id FROM seo_agent_runs WHERE status = 'running'/.test(sql)) return res([...this.runs.values()].filter((r) => r.status === "running"));
    if (/^INSERT INTO seo_agent_runs/.test(sql)) {
      this.runs.set(params[0], { id: params[0], status: "running", step: "research", research: JSON.parse(params[1]), opportunities: [], error: null, started_at: new Date(), finished_at: null, created_by: params[2] });
      return res([], 1);
    }
    if (/^UPDATE seo_agent_runs SET/.test(sql)) {
      const targets = /WHERE id = \$1/.test(sql) ? [this.runs.get(params[0])].filter(Boolean) : [...this.runs.values()].filter((r) => r.status === "running");
      for (const run of targets as Row[]) {
        for (const m of sql.matchAll(/(\w+) = \$(\d+)(::jsonb)?/g)) {
          if (m[1] === "id") continue;
          const v = params[Number(m[2]) - 1];
          run[m[1]] = m[3] ? JSON.parse(v) : v;
        }
        if (/status = 'failed'/.test(sql)) run.status = "failed";
        if (/finished_at = now\(\)/.test(sql)) run.finished_at = new Date();
      }
      return res([], targets.length);
    }
    if (/^SELECT \* FROM seo_agent_runs WHERE id/.test(sql)) return res([this.runs.get(params[0])].filter(Boolean) as Row[]);
    if (/^SELECT \* FROM seo_agent_runs ORDER/.test(sql)) return res([...this.runs.values()]);
    if (/^UPDATE seo_proposals SET status = 'rejected', decided_at = now\(\), decided_by = \$2 WHERE status = 'pending' AND key/.test(sql)) {
      for (const p of this.proposals.values()) if (p.status === "pending" && params[0].includes(p.key)) Object.assign(p, { status: "rejected", decided_by: params[1], decided_at: new Date() });
      return res([], 0);
    }
    if (/^\s*INSERT INTO seo_proposals/.test(sql)) {
      this.proposals.set(params[0], {
        id: params[0], run_id: params[1], key: params[2], current: JSON.parse(params[3]), proposed: JSON.parse(params[4]), rationale: params[5],
        target_keywords: JSON.parse(params[6]), status: "pending", created_at: new Date(), decided_at: null, decided_by: null,
      });
      return res([], 1);
    }
    if (/^SELECT \* FROM seo_proposals WHERE id/.test(sql)) return res([this.proposals.get(params[0])].filter(Boolean) as Row[]);
    if (/^SELECT \* FROM seo_proposals/.test(sql)) return res([...this.proposals.values()].filter((p) => !params.length || p.status === params[0]));
    const decide = /^UPDATE seo_proposals SET status = '(accepted|rejected)'.*WHERE id = \$1/.exec(sql);
    if (decide) {
      const p = this.proposals.get(params[0]);
      if (!p || (/AND status = 'pending'/.test(sql) && p.status !== "pending")) return res([]);
      Object.assign(p, { status: decide[1], decided_at: new Date(), decided_by: params[1] });
      return res([p]);
    }
    throw new Error(`requête non simulée : ${sql}`);
  }
}

const row = (collection: string, doc: Doc) => {
  const { $id, $createdAt, $updatedAt, ...data } = doc;
  return { collection, id: $id, data, created_at: new Date($createdAt || "2026-10-01T00:00:00Z"), updated_at: new Date($updatedAt || "2026-10-01T00:00:00Z") };
};

function makeSeo(opts: { indexNow?: boolean; agency?: Record<string, unknown> } = {}) {
  const db = new FakeDb();
  const docs = { allRows: vi.fn(async (c: string) => (c === "products" ? PRODUCTS : DESTINATIONS).map((d) => row(c, d))) };
  const finance = { upcomingDepartures: vi.fn(async () => DEPARTURES) };
  const agency = { get: vi.fn(async () => opts.agency || AGENCY) };
  const audit = { record: vi.fn(async () => {}) };
  const config = { seo: { siteUrl: SITE, indexNow: opts.indexNow ?? true } } as Config;
  const seo = new SeoService(db as never, docs as never, finance as never, agency as never, audit as never, config);
  seo.today = () => TODAY;
  const fetch = vi.fn(async (_url: string, _init?: RequestInit) => new Response("", { status: 202 }));
  seo.fetchImpl = fetch as never;
  return { seo, db, docs, audit, fetch };
}

// Aucun appel réseau réel : tout fetch non simulé échoue.
beforeEach(() => vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("réseau interdit dans les tests"); })));
afterEach(() => vi.unstubAllGlobals());

describe("SeoService", () => {
  it("PUT : surcharge enregistrée, valeurs par défaut non stockées, audit sans contenu, cache invalidé, IndexNow", async () => {
    const { seo, db, docs, audit, fetch } = makeSeo();
    await seo.adminPages();
    await seo.adminPages();
    expect(docs.allRows).toHaveBeenCalledTimes(2); // products + destinations, une seule fois (cache)
    const defaults = (await seo.adminPage("destination:dest-thai")).defaults;

    const view = await seo.saveOverride("destination:dest-thai", { title: "Circuit Thaïlande depuis Casablanca", description: defaults.description, intro: "Long texte.\n\nSecond paragraphe." }, { id: "u1", name: "Sara", roles: ["agent"], isAdmin: false, isStaff: true });
    expect(db.overrides.get("destination:dest-thai")!.fields).toEqual({ title: "Circuit Thaïlande depuis Casablanca", intro: "Long texte.\n\nSecond paragraphe." });
    expect(view.effective.title).toBe("Circuit Thaïlande depuis Casablanca");
    expect(view.fullTitle).toBe("Circuit Thaïlande depuis Casablanca | Follow Me Travel");
    expect(view.updatedBy).toBe("Sara");
    expect(docs.allRows).toHaveBeenCalledTimes(4); // rechargé après l'écriture
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({
      collection: "seo", documentId: "destination:dest-thai", action: "update",
      changes: { fields: ["title", "intro"] }, message: "Circuit Thaïlande depuis Casablanca | Follow Me Travel",
    }));

    const ping = await seo.lastPing;
    expect(ping).toMatchObject({ status: "202", ok: true, urls: [`${SITE}/voyages-organises/thailande`] });
    const [url, init] = fetch.mock.calls[0];
    expect(url).toBe(INDEXNOW_URL);
    const body = JSON.parse(String(init!.body));
    expect(body).toMatchObject({ host: "www.followmetravel.ma", urlList: [`${SITE}/voyages-organises/thailande`] });
    expect(body.key).toMatch(/^[a-f0-9]{32}$/);
    expect(body.keyLocation).toBe(`${SITE}/${body.key}.txt`);
    expect(await seo.indexNowKeyFile(`${body.key}.txt`)).toBe(body.key);
    expect(await seo.indexNowKeyFile("0".repeat(32) + ".txt")).toBeNull();
    expect(await seo.indexNowKeyFile("../etc/passwd")).toBeNull();

    const indexing = await seo.indexing();
    expect(indexing).toMatchObject({ sitemapUrl: `${SITE}/sitemap.xml`, indexNow: { enabled: true, keyUrl: `${SITE}/${body.key}.txt` }, searchConsole: { connected: false } });
    expect(indexing.indexNow.lastPings).toHaveLength(1);

    // Retour aux valeurs par défaut
    const reset = await seo.deleteOverride("destination:dest-thai", null);
    expect(reset.override).toBeNull();
    expect(db.overrides.size).toBe(0);
  });

  it("champs vidés : la surcharge disparaît ; clé inconnue 404 ; corps vide 400", async () => {
    const { seo, db } = makeSeo();
    await seo.saveOverride("home", { h1: "Agence de voyages à Casablanca" }, null);
    expect(db.overrides.has("home")).toBe(true);
    await seo.saveOverride("home", { h1: "" }, null);
    expect(db.overrides.has("home")).toBe(false);
    await expect(seo.saveOverride("package:inconnu", { title: "x" }, null)).rejects.toMatchObject({ status: 404 });
    await expect(seo.saveOverride("home", {}, null)).rejects.toMatchObject({ status: 400 });
  });

  it("SEO_INDEXNOW=false : aucun envoi ; IndexNow injoignable : enregistrement quand même", async () => {
    const off = makeSeo({ indexNow: false });
    await off.seo.saveOverride("home", { h1: "Autre H1" }, null);
    expect(await off.seo.lastPing).toBeNull();
    expect(off.fetch).not.toHaveBeenCalled();
    expect((await off.seo.indexing()).indexNow.enabled).toBe(false);

    const down = makeSeo();
    down.seo.fetchImpl = vi.fn(async () => { throw Object.assign(new Error("timeout"), { name: "TimeoutError" }); }) as never;
    const view = await down.seo.saveOverride("home", { h1: "Autre H1" }, null);
    expect(view.effective.h1).toBe("Autre H1");
    expect(await down.seo.lastPing).toMatchObject({ status: "timeout", ok: false });
  });

  it("pages publiques : champs effectifs ; « Bientôt en ligne » → noindex hors accueil", async () => {
    const { seo } = makeSeo({ agency: { ...AGENCY, comingSoon: true } });
    const pages = await seo.publicPages();
    expect(pages.find((p) => p.key === "home")!.fields.noindex).toBe(false);
    expect(pages.filter((p) => p.key !== "home").every((p) => p.fields.noindex)).toBe(true);
    expect(Object.keys(pages[0]).sort()).toEqual(["entityId", "fields", "fullTitle", "image", "key", "label", "lastmod", "path", "type"]);
    await expect(seo.snapshot("relatif")).rejects.toMatchObject({ status: 400 });
  });
});

describe("SeoAgentService", () => {
  const suggestions = (url: string) => {
    const q = new URL(url).searchParams.get("q")!;
    return new Response(JSON.stringify([q, [`${q} prix`, `${q} 2027`, "voyage organisé egypte"]]), { status: 200 });
  };

  function makeAgent(deepseek: boolean, llm?: unknown) {
    const s = makeSeo();
    const ai = { deepseekConfigured: vi.fn(async () => deepseek), seoAgent: vi.fn(async () => ({ json: llm, model: "deepseek-chat" })) };
    const agent = new SeoAgentService(s.db as never, s.seo, ai as never, s.audit as never);
    agent.sleep = async () => {};
    const fetch = vi.fn(async (url: string) => suggestions(url));
    agent.fetchImpl = fetch as never;
    return { ...s, agent, ai, suggestFetch: fetch };
  }

  it("sans clé DeepSeek : recherche enregistrée, statut done avec message", async () => {
    const { agent, ai, suggestFetch } = makeAgent(false);
    const { id } = await agent.startRun({ id: "u1", name: "Sara", roles: ["admin"], isAdmin: true, isStaff: true });
    await expect(agent.startRun(null)).rejects.toMatchObject({ status: 409 });
    await agent.running;
    const run = await agent.getRun(id);
    expect(run).toMatchObject({ status: "done", step: "done", error: NO_AI_MESSAGE, createdBy: "Sara" });
    expect(suggestFetch.mock.calls.length).toBeLessThanOrEqual(150);
    expect(String(suggestFetch.mock.calls[0][0])).toMatch(/^http:\/\/suggestqueries\.google\.com\/complete\/search\?client=firefox&hl=fr&gl=ma/);
    expect(run.research.keywords[0]).toMatchObject({ query: "voyage organisé egypte", cluster: "Égypte" });
    expect(run.opportunities[0].title).toBe("Destination demandée absente du catalogue : Égypte");
    expect(ai.seoAgent).not.toHaveBeenCalled();
  });

  it("avec DeepSeek : propositions validées, acceptation = surcharge (avec retouches), refus", async () => {
    const { agent, db, seo, audit } = makeAgent(true, {
      proposals: [
        { key: "destination:dest-bali", fields: { title: "Voyage organisé Bali depuis Casablanca", description: "Bali dès 13 900 DH au départ de Casablanca : circuits et séjours, vols et hôtels inclus, paiement en plusieurs fois." }, rationale: "r", targetKeywords: ["voyage organisé bali"] },
        { key: "package:pkg-java", fields: { h1: "Java Volcans en 8 jours" } },
        { key: "package:pkg-bali", fields: { description: "Bali dès 999 DH" } },
      ],
      opportunities: [],
    });
    const { id } = await agent.startRun(null);
    await agent.running;
    const run = await agent.getRun(id);
    expect(run.status).toBe("done");
    expect(run.error).toBeNull();
    expect(run.rejected).toEqual([{ key: "package:pkg-bali", reason: "nombre absent du catalogue : 999" }]);
    const pending = await agent.listProposals("pending");
    expect(pending.map((p) => p.key).sort()).toEqual(["destination:dest-bali", "package:pkg-java"]);
    const bali = pending.find((p) => p.key === "destination:dest-bali")!;
    expect(bali).toMatchObject({ runId: id, path: "/voyages-organises/bali", label: "Bali", status: "pending" });
    expect(bali.current.title).toBe("Voyage organisé Bali au départ du Maroc (2026)");

    const accepted = await agent.accept(bali.id, { title: "Voyage organisé Bali : départ Casablanca" }, { id: "u2", name: "Karim", roles: ["agent"], isAdmin: false, isStaff: true });
    expect(accepted.proposal).toMatchObject({ status: "accepted", decidedBy: "Karim" });
    expect(accepted.page.effective.title).toBe("Voyage organisé Bali : départ Casablanca");
    expect(db.overrides.get("destination:dest-bali")!.fields.description).toMatch(/^Bali dès 13 900 DH/);
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({ action: "accept", documentId: "destination:dest-bali", changes: { fields: ["title", "description"] } }));
    expect(await seo.lastPing).toMatchObject({ ok: true });
    await expect(agent.accept(bali.id, undefined, null)).rejects.toMatchObject({ status: 409 });

    const java = pending.find((p) => p.key === "package:pkg-java")!;
    expect((await agent.reject(java.id, null)).status).toBe("rejected");
    expect(await agent.listProposals("pending")).toEqual([]);
    await expect(agent.listProposals("bidon")).rejects.toMatchObject({ status: 400 });
  });

  it("échec du LLM : statut failed, recherche conservée ; démarrage → exécution interrompue", async () => {
    const { agent, ai, db } = makeAgent(true);
    ai.seoAgent.mockRejectedValueOnce(new HttpException({ message: "Agent SEO en erreur : délai dépassé." }, 502));
    const { id } = await agent.startRun(null);
    await agent.running;
    const run = await agent.getRun(id);
    expect(run).toMatchObject({ status: "failed", error: "Agent SEO en erreur : délai dépassé." });
    expect(run.research.keywords.length).toBeGreaterThan(0);

    db.runs.set("old", { ...db.runs.get(id)!, id: "old", status: "running" });
    await agent.onApplicationBootstrap();
    expect(db.runs.get("old")).toMatchObject({ status: "failed", error: expect.stringMatching(/interrompue/) });
  });
});

/* ── Droits des routes ──────────────────────────────────────────────── */

describe("droits des routes /v1/seo", () => {
  const seo = {
    publicPages: vi.fn(async () => []), snapshot: vi.fn(async () => ({})), sitemap: vi.fn(async () => "<urlset/>"), indexNowKeyFile: vi.fn(async () => null),
    adminPages: vi.fn(async () => []), saveOverride: vi.fn(async () => ({})), deleteOverride: vi.fn(async () => ({})), indexing: vi.fn(async () => ({})),
  };
  const agent = {
    startRun: vi.fn(async () => ({ id: "r" })), listRuns: vi.fn(async () => []), getRun: vi.fn(async () => ({})), listProposals: vi.fn(async () => []),
    accept: vi.fn(async () => ({})), reject: vi.fn(async () => ({})),
  };
  const ctrl = new SeoController(seo as never, agent as never);
  const req = (labels: string[] | null) => ({ user: labels ? { id: "u", name: "U", email: "u@x", labels } : null }) as never;
  const status = (fn: () => unknown) => {
    try {
      fn();
    } catch (e) {
      return (e as HttpException).getStatus();
    }
    return 200;
  };

  const teamRoutes: [string, (r: never) => unknown][] = [
    ["GET admin/pages", (r) => ctrl.adminPages(r)],
    ["PUT admin/pages/:key", (r) => ctrl.savePage(r, "home", { title: "x" })],
    ["DELETE admin/pages/:key", (r) => ctrl.resetPage(r, "home")],
    ["GET admin/indexing", (r) => ctrl.indexing(r)],
    ["POST agent/runs", (r) => ctrl.startRun(r)],
    ["GET agent/runs", (r) => ctrl.runs(r)],
    ["GET agent/runs/:id", (r) => ctrl.run(r, "x")],
    ["GET agent/proposals", (r) => ctrl.proposals(r, "pending")],
    ["POST accept", (r) => ctrl.accept(r, "p", { edits: {} })],
    ["POST reject", (r) => ctrl.reject(r, "p")],
  ];

  it.each(teamRoutes)("%s : 401 anonyme, 403 client et comptable, OK admin et agent", (_name, call) => {
    expect(status(() => call(req(null)))).toBe(401);
    expect(status(() => call(req([])))).toBe(403);
    expect(status(() => call(req(["accounting"])))).toBe(403);
    expect(status(() => call(req(["agent"])))).toBe(200);
    expect(status(() => call(req(["admin"])))).toBe(200);
  });

  it("routes publiques sans compte ; clé IndexNow inconnue → 404", async () => {
    await expect(ctrl.pages()).resolves.toEqual([]);
    await expect(ctrl.sitemap()).resolves.toBe("<urlset/>");
    await ctrl.snapshot("/");
    expect(seo.snapshot).toHaveBeenCalledWith("/");
    await expect(ctrl.indexNowKey("abc.txt")).rejects.toMatchObject({ status: 404 });
    expect(agent.accept).toHaveBeenCalledWith("p", {}, expect.objectContaining({ roles: ["agent"] }));
  });
});

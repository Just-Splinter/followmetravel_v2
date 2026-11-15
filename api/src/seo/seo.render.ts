/**
 * Rendu SEO pour les robots : balises <head> (titre, description, robots,
 * canonique, Open Graph, Twitter, JSON-LD) et contenu texte d'une page
 * publique, sitemap.xml. Même rendu que scripts/prerender.mjs (render()),
 * enrichi : H1, introduction, FAQ (+ FAQPage), maillage interne, prochains départs.
 *
 * Les fonctions JSON-LD sont le portage de src/marketing/seo.js (packageJsonLd,
 * agencyJsonLd, breadcrumbJsonLd, websiteJsonLd) — garder les deux alignés.
 */
import {
  DEFAULT_DESCRIPTION, DEFAULT_IMAGE, Departure, DestinationInfo, FaqItem, PackageInfo, SITE_NAME, SeoModel, SeoPage,
  fullTitleOf, inPlace, money, showsFaq,
} from "./seo.core";

/** « 2026-11-25 » → « 25/11/2026 » (autres formats inchangés). */
const frDay = (d: string) => (/^\d{4}-\d{2}-\d{2}$/.test(d) ? d.split("-").reverse().join("/") : d);


type Json = Record<string, any>;

/* ── JSON-LD (port de src/marketing/seo.js) ─────────────────────────── */

export function ldKit(siteUrl: string) {
  const SITE_URL = siteUrl.replace(/\/$/, "");
  const ORG_ID = `${SITE_URL}/#agence`;
  const absoluteUrl = (pathOrUrl?: string) => (/^https?:\/\//.test(pathOrUrl || "") ? (pathOrUrl as string) : `${SITE_URL}${pathOrUrl || "/"}`);

  function agencyJsonLd(agency: Json = {}): Json {
    return {
      "@context": "https://schema.org",
      "@type": "TravelAgency",
      "@id": ORG_ID,
      name: agency.tradeName || SITE_NAME,
      ...(agency.legalName ? { legalName: agency.legalName } : {}),
      url: `${SITE_URL}/`,
      logo: `${SITE_URL}/logo.png`,
      image: absoluteUrl(DEFAULT_IMAGE),
      ...(agency.phones?.[0] ? { telephone: agency.phones[0] } : {}),
      ...(agency.email ? { email: agency.email } : {}),
      address: {
        "@type": "PostalAddress",
        ...(agency.address ? { streetAddress: agency.address } : {}),
        addressLocality: agency.city || "Casablanca",
        addressCountry: "MA",
      },
      areaServed: "MA",
      currenciesAccepted: "MAD",
      ...(agency.googleReviewsUrl ? { sameAs: [agency.googleReviewsUrl] } : {}),
    };
  }

  function websiteJsonLd(): Json {
    return {
      "@context": "https://schema.org",
      "@type": "WebSite",
      "@id": `${SITE_URL}/#site`,
      name: SITE_NAME,
      url: `${SITE_URL}/`,
      inLanguage: ["fr", "en", "ar"],
      publisher: { "@id": ORG_ID },
    };
  }

  function breadcrumbJsonLd(items: [string, string][]): Json {
    return {
      "@context": "https://schema.org",
      "@type": "BreadcrumbList",
      itemListElement: items.map(([name, path], i) => ({ "@type": "ListItem", position: i + 1, name, item: absoluteUrl(path) })),
    };
  }

  function packageJsonLd(
    seo: { path: string; title: string; description: string; images: string[]; price: number; days: { title: string }[] },
    departures: { price: number; closed: boolean; start: string }[] = [],
  ): Json {
    const url = absoluteUrl(seo.path);
    const offers: Json[] = departures
      .filter((d) => d.price > 0)
      .map((d) => ({
        "@type": "Offer",
        price: d.price,
        priceCurrency: "MAD",
        availability: d.closed ? "https://schema.org/SoldOut" : "https://schema.org/InStock",
        availabilityStarts: d.start,
        validThrough: d.start,
        url: `${url}?date=${d.start}`,
        seller: { "@id": ORG_ID },
      }));
    if (!offers.length && seo.price > 0) {
      offers.push({ "@type": "Offer", price: seo.price, priceCurrency: "MAD", availability: "https://schema.org/InStock", url, seller: { "@id": ORG_ID } });
    }
    return {
      "@context": "https://schema.org",
      "@type": ["Product", "TouristTrip"],
      "@id": `${url}#voyage`,
      name: seo.title,
      description: seo.description,
      url,
      ...(seo.images.length ? { image: seo.images.map(absoluteUrl) } : {}),
      brand: { "@type": "Brand", name: SITE_NAME },
      provider: { "@id": ORG_ID },
      touristType: "Voyage organisé",
      ...(seo.days.length
        ? {
            itinerary: {
              "@type": "ItemList",
              numberOfItems: seo.days.length,
              itemListElement: seo.days.map((day, i) => ({ "@type": "ListItem", position: i + 1, name: `Jour ${i + 1} : ${day.title}` })),
            },
          }
        : {}),
      ...(offers.length
        ? {
            offers:
              offers.length === 1
                ? offers[0]
                : {
                    "@type": "AggregateOffer",
                    priceCurrency: "MAD",
                    lowPrice: Math.min(...offers.map((o) => o.price)),
                    highPrice: Math.max(...offers.map((o) => o.price)),
                    offerCount: offers.length,
                    offers,
                  },
          }
        : {}),
    };
  }

  /** FAQ visible de la page → résultats enrichis « Questions fréquentes ». */
  function faqJsonLd(faq: FaqItem[]): Json {
    return {
      "@context": "https://schema.org",
      "@type": "FAQPage",
      mainEntity: faq.map(({ q, a }) => ({ "@type": "Question", name: q, acceptedAnswer: { "@type": "Answer", text: a } })),
    };
  }

  return { SITE_URL, ORG_ID, absoluteUrl, agencyJsonLd, websiteJsonLd, breadcrumbJsonLd, packageJsonLd, faqJsonLd };
}

/* ── HTML ───────────────────────────────────────────────────────────── */

export const esc = (s: unknown) =>
  String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const dateFr = (iso: string) =>
  new Date(`${iso.slice(0, 10)}T00:00:00Z`).toLocaleDateString("fr-FR", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
const link = (path: string, text: string) => `<a href="${esc(path)}">${esc(text)}</a>`;
/** packageHref(id, title, { date }) du site : même chemin + contexte de réservation. */
const withDate = (path: string, date: string) => `${path}?date=${encodeURIComponent(date)}`;

/** Contenu lisible avant le chargement de React (même style que le pré-rendu, + h3 de la FAQ). */
export const SNAP_STYLE = `<style>.seo-snap{max-width:880px;margin:0 auto;padding:88px 20px 64px;font:16px/1.65 "Instrument Sans",system-ui,sans-serif;color:#1b1713}.seo-snap h1,.seo-snap h2{font-family:Fraunces,Georgia,serif;font-weight:400;line-height:1.15}.seo-snap h1{font-size:40px;margin:0 0 16px}.seo-snap h2{font-size:24px;margin:40px 0 12px}.seo-snap h3{font-size:17px;margin:20px 0 4px}.seo-snap a{color:inherit}.seo-snap li{margin:6px 0}.seo-snap nav{font-size:13px;margin-bottom:24px}</style>`;

export interface Snapshot {
  status: 200 | 404;
  head: string;
  body: string;
  lastmod: string | null;
}

export const LEGAL_PAGES: [string, string][] = [
  ["cgv", "Conditions générales de vente"],
  ["confidentialite", "Politique de confidentialité"],
  ["cookies", "Politique des cookies"],
];

function headTags(
  kit: ReturnType<typeof ldKit>,
  o: { path: string | null; fullTitle: string; description: string; image?: string; jsonLd?: Json[]; noindex?: boolean; ogType?: string },
) {
  const desc = o.description || DEFAULT_DESCRIPTION;
  const url = o.path ? kit.absoluteUrl(o.path) : null;
  const img = kit.absoluteUrl(o.image || DEFAULT_IMAGE);
  return [
    `<title>${esc(o.fullTitle)}</title>`,
    `<meta name="description" content="${esc(desc)}" />`,
    `<meta name="robots" content="${o.noindex ? "noindex, follow" : "index, follow, max-image-preview:large"}" />`,
    ...(url ? [`<link rel="canonical" href="${esc(url)}" />`] : []),
    `<meta property="og:type" content="${esc(o.ogType || "website")}" />`,
    `<meta property="og:site_name" content="${SITE_NAME}" />`,
    `<meta property="og:locale" content="fr_FR" />`,
    `<meta property="og:title" content="${esc(o.fullTitle)}" />`,
    `<meta property="og:description" content="${esc(desc)}" />`,
    ...(url ? [`<meta property="og:url" content="${esc(url)}" />`] : []),
    `<meta property="og:image" content="${esc(img)}" />`,
    `<meta name="twitter:card" content="summary_large_image" />`,
    `<meta name="twitter:title" content="${esc(o.fullTitle)}" />`,
    `<meta name="twitter:description" content="${esc(desc)}" />`,
    `<meta name="twitter:image" content="${esc(img)}" />`,
    // data-ld : remplacés par usePageMeta une fois l'application chargée.
    ...(o.jsonLd || []).map((d) => `<script type="application/ld+json" data-ld="page">${JSON.stringify(d).replace(/</g, "\\u003c")}</script>`),
    SNAP_STYLE,
  ].join("\n    ");
}

const paragraphs = (text: string) =>
  String(text || "")
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => `<p>${esc(p)}</p>`)
    .join("");

const faqHtml = (faq: FaqItem[]) =>
  faq.length ? `<h2>Questions fréquentes</h2>${faq.map((f) => `<h3>${esc(f.q)}</h3><p>${esc(f.a)}</p>`).join("")}` : "";

function footerInfo(agency: Json) {
  return `<h2>Contact</h2><p>${esc(agency.tradeName || SITE_NAME)}${agency.city ? ` — ${esc(agency.city)}` : ""}<br />${(agency.phones || []).map(esc).join(" · ")}${agency.email ? `<br />${esc(agency.email)}` : ""}</p><p>${link("/contact", "Nous contacter")} · ${link("/legal/cgv", "Conditions générales de vente")}</p>`;
}

const packageList = (list: PackageInfo[]) =>
  `<ul>${list
    .map((p) => `<li>${link(p.path, p.title)}${p.duration ? ` — ${esc(p.duration)}` : ""}${p.country ? `, ${esc(p.country)}` : ""}${p.price > 0 ? ` — à partir de ${money(p.price)}` : ""}</li>`)
    .join("")}</ul>`;

const departureList = (deps: Departure[], titles: Map<string, PackageInfo>) =>
  `<ul>${deps
    .map((d) => {
      const p = titles.get(d.packageId);
      const label = p ? link(withDate(p.path, d.start), p.title) : esc(d.title);
      return `<li>${label} — ${dateFr(d.start)}${d.price > 0 ? ` — à partir de ${money(d.price)}` : ""}${d.closed ? " — complet" : ""}</li>`;
    })
    .join("")}</ul>`;

const destinationLinks = (list: DestinationInfo[]) =>
  list.length ? `<ul>${list.map((d) => `<li>${link(d.path, `Voyage organisé ${d.name}`)}</li>`).join("")}</ul>` : "";

const nav = (items: [string, string | null][]) =>
  `<nav>${items.map(([label, path]) => (path ? link(path, label) : esc(label))).join(" › ")}</nav>`;

/** Chemin demandé → chemin canonique comparable (sans requête, ni fragment, ni / final). */
export function normalizePath(raw: unknown): string | null {
  if (typeof raw !== "string" || raw.length > 400) return null;
  let p = raw.split(/[?#]/)[0];
  try {
    p = decodeURIComponent(p);
  } catch {
    return null;
  }
  if (!p.startsWith("/")) p = `/${p}`;
  p = p.replace(/\/{2,}/g, "/");
  if (p.length > 1) p = p.replace(/\/+$/, "");
  return p;
}

/** Page SEO gérée correspondant à un chemin (fiche voyage : par id, quel que soit le slug). */
export function pageForPath(model: SeoModel, path: string): SeoPage | null {
  const statics: Record<string, string> = { "/": "home", "/search": "search", "/omra": "omra", "/contact": "contact" };
  if (statics[path]) return model.byKey.get(statics[path]) || null;
  const pkg = /^\/voyages\/([^/]+)(?:\/[^/]*)?$/.exec(path);
  if (pkg) return model.byKey.get(`package:${pkg[1]}`) || null;
  const dest = /^\/voyages-organises\/([^/]+)$/.exec(path);
  if (dest) return model.pages.find((p) => p.type === "destination" && p.path === `/voyages-organises/${dest[1].toLowerCase()}`) || null;
  return null;
}

export function renderSnapshot(model: SeoModel, rawPath: unknown, siteUrl: string): Snapshot {
  const kit = ldKit(siteUrl);
  const { agency } = model;
  const path = normalizePath(rawPath);
  const pkgById = new Map(model.packages.map((p) => [p.id, p]));
  const notFound = (): Snapshot => ({
    status: 404,
    head: headTags(kit, { path: null, fullTitle: fullTitleOf("Page introuvable"), description: DEFAULT_DESCRIPTION, noindex: true }),
    body: `<main class="seo-snap"><h1>Page introuvable</h1><p>Cette page n'existe pas ou n'est plus en ligne.</p><p>${link("/", "Accueil")} · ${link("/search", "Tous nos voyages")} · ${link("/omra", "Omra")}</p>${footerInfo(agency)}</main>`,
    lastmod: null,
  });
  if (!path) return notFound();
  const main = (html: string) => `<main class="seo-snap">${html}</main>`;

  // Pages légales : indexables, valeurs fixes (pas de gestion SEO).
  const legal = /^\/legal\/([a-z-]+)$/.exec(path);
  if (legal) {
    const found = LEGAL_PAGES.find(([slug]) => slug === legal[1]);
    if (!found) return notFound();
    return {
      status: 200,
      head: headTags(kit, { path, fullTitle: fullTitleOf(found[1]), description: DEFAULT_DESCRIPTION, noindex: model.comingSoon }),
      body: main(`<h1>${esc(found[1])}</h1>${footerInfo(agency)}`),
      lastmod: null,
    };
  }

  const page = pageForPath(model, path);
  if (!page) return notFound();
  const f = page.rendered; // variables résolues
  // FAQPage seulement là où la FAQ est affichée (le site comme ce rendu) : jamais sur Contact.
  const faqLd = showsFaq(page) ? [kit.faqJsonLd(f.faq)] : [];
  const head = (jsonLd: Json[], extra: { ogType?: string } = {}) =>
    headTags(kit, { path: page.path, fullTitle: page.fullTitle, description: f.description, image: page.image, jsonLd: [...jsonLd, ...faqLd], noindex: f.noindex, ...extra });
  const h1 = `<h1>${esc(f.h1 || page.label)}</h1>${paragraphs(f.intro)}`;
  const snap = (headHtml: string, bodyHtml: string): Snapshot => ({ status: 200, head: headHtml, body: main(bodyHtml), lastmod: page.lastmod });

  if (page.key === "home" && model.comingSoon) {
    // Page « Bientôt en ligne » (Paramètres → Agence) : même contenu que le pré-rendu.
    const title = String(agency.comingSoonTitle || "").trim() || "Le voyage commence bientôt.";
    const message = String(agency.comingSoonMessage || "").trim() ||
      "Notre nouvelle agence en ligne arrive : circuits organisés, séjours, Omra et voyages sur mesure au départ du Maroc. Laissez votre e-mail, nous vous prévenons dès l'ouverture.";
    return snap(
      headTags(kit, { path: "/", fullTitle: fullTitleOf("Bientôt en ligne"), description: message, jsonLd: [kit.agencyJsonLd(agency)], noindex: f.noindex }),
      `<h1>${esc(title)}</h1><p>${esc(message)}</p>${agency.launchDate ? `<p>Ouverture le ${dateFr(String(agency.launchDate))}.</p>` : ""}${footerInfo(agency)}`,
    );
  }

  switch (page.key) {
    case "home": {
      const deps = model.departures.filter((d) => !d.closed).slice(0, 8);
      return snap(
        head([kit.agencyJsonLd(agency), kit.websiteJsonLd()]),
        [
          h1,
          deps.length ? `<h2>Prochains départs</h2>${departureList(deps, pkgById)}` : "",
          model.packages.length ? `<h2>Nos voyages organisés</h2>${packageList(model.packages)}` : "",
          model.destinations.length ? `<h2>Nos destinations</h2>${destinationLinks(model.destinations)}` : "",
          `<h2>Omra</h2><p>${link("/omra", "Découvrir notre programme Omra")}</p>`,
          faqHtml(f.faq),
          footerInfo(agency),
        ].join(""),
      );
    }
    case "search":
      return snap(
        head([kit.breadcrumbJsonLd([["Accueil", "/"], ["Voyages", "/search"]])]),
        [
          nav([["Accueil", "/"], ["Voyages", null]]),
          h1,
          model.packages.length ? packageList(model.packages) : "<p>Catalogue en cours de mise à jour.</p>",
          model.destinations.length ? `<h2>Voyages par destination</h2>${destinationLinks(model.destinations)}` : "",
          `<p>${link("/omra", "Omra")}</p>`,
          faqHtml(f.faq),
          footerInfo(agency),
        ].join(""),
      );
    case "omra": {
      const o = model.omra;
      return snap(
        head([kit.breadcrumbJsonLd([["Accueil", "/"], ["Omra", "/omra"]])]),
        [
          nav([["Accueil", "/"], ["Omra", null]]),
          h1,
          o?.titles.length ? `<h2>Nos programmes</h2><ul>${o.titles.map((t) => `<li>${esc(t)}</li>`).join("")}</ul>` : "",
          o?.dates.length
            ? `<h2>Dates</h2><ul>${o.dates.slice(0, 12).map((d) => `<li>${esc(d.label || [d.from, d.to].filter(Boolean).map(frDay).join(" → "))}</li>`).join("")}</ul>`
            : "",
          o && o.minPrice > 0 ? `<p>À partir de <strong>${money(o.minPrice)}</strong> par personne.</p>` : "",
          `<p>${link("/search", "Tous nos voyages organisés")}</p>`,
          faqHtml(f.faq),
          footerInfo(agency),
        ].join(""),
      );
    }
    case "contact":
      return snap(head([kit.agencyJsonLd(agency)]), [h1, footerInfo(agency)].join(""));
  }

  if (page.type === "package") {
    const p = pkgById.get(page.entityId!)!;
    const deps = model.depsByPkg.get(p.id) || [];
    const dest = model.destinations.find((d) => d.packages.some((x) => x.id === p.id));
    const crumbs: [string, string][] = [["Accueil", "/"], ["Voyages", "/search"], ...(dest ? ([[dest.name, dest.path]] as [string, string][]) : []), [p.title, p.path]];
    const others = dest ? dest.packages.filter((x) => x.id !== p.id) : [];
    return snap(
      head(
        [
          kit.packageJsonLd({ path: p.path, title: p.title, description: f.description, images: p.images, price: p.price, days: p.days }, deps),
          kit.breadcrumbJsonLd(crumbs),
        ],
        { ogType: "product" },
      ),
      [
        nav(crumbs.map(([label, href], i) => [label, i === crumbs.length - 1 ? null : href])),
        h1,
        `<p>${[p.duration, p.country].filter(Boolean).map(esc).join(" — ")}${p.price > 0 ? `<br />À partir de <strong>${money(p.price)}</strong> par personne` : ""}</p>`,
        p.days.length
          ? `<h2>Programme</h2><ol>${p.days.map((d) => `<li><strong>${esc(d.title)}</strong>${(d.activities || []).length ? ` : ${(d.activities || []).map((a) => esc(a?.label)).filter(Boolean).join(", ")}` : ""}</li>`).join("")}</ol>`
          : "",
        p.included.length ? `<h2>Le prix comprend</h2><ul>${p.included.map((i) => `<li>${esc(i)}</li>`).join("")}</ul>` : "",
        deps.length
          ? `<h2>Dates de départ</h2><ul>${deps.map((d) => `<li>${dateFr(d.start)} → ${dateFr(d.end)}${d.price > 0 ? ` — ${money(d.price)}` : ""}${d.closed ? " — complet" : d.remaining !== null && d.remaining <= 6 ? ` — ${d.remaining} places restantes` : ""}</li>`).join("")}</ul>`
          : "",
        faqHtml(f.faq),
        dest ? `<p>${link(dest.path, `Voir tous nos voyages ${inPlace(dest.name)}`)}</p>` : "",
        others.length ? `<h2>Autres voyages ${esc(inPlace(dest!.name))}</h2>${packageList(others)}` : "",
        `<p>${link("/search", "Tous nos voyages")} · ${link("/omra", "Omra")}</p>`,
        footerInfo(agency),
      ].join(""),
    );
  }

  // Destination
  const d = model.destinations.find((x) => x.id === page.entityId)!;
  const deps = d.departures.filter((x) => !x.closed).slice(0, 8);
  const crumbs: [string, string][] = [["Accueil", "/"], ["Voyages", "/search"], [d.name, d.path]];
  return snap(
    head([kit.breadcrumbJsonLd(crumbs)]),
    [
      nav([["Accueil", "/"], ["Voyages", "/search"], [d.name, null]]),
      h1,
      `<h2>Nos voyages ${esc(inPlace(d.name))}</h2>${packageList(d.packages)}`,
      deps.length ? `<h2>Prochains départs</h2>${departureList(deps, pkgById)}` : "",
      faqHtml(f.faq),
      model.destinations.length > 1 ? `<h2>Autres destinations</h2>${destinationLinks(model.destinations.filter((x) => x.id !== d.id))}` : "",
      `<p>${link("/search", "Tous nos voyages")} · ${link("/omra", "Omra")}</p>`,
      footerInfo(agency),
    ].join(""),
  );
}

/* ── Sitemap ────────────────────────────────────────────────────────── */

export function renderSitemap(model: SeoModel, siteUrl: string): string {
  const kit = ldKit(siteUrl);
  const entries: { path: string; priority: string; changefreq: string; lastmod: string | null; images: string[] }[] = [];
  for (const page of model.pages) {
    if (page.effective.noindex) continue; // noindex et « Bientôt en ligne » : hors sitemap
    const images =
      page.type === "package"
        ? model.packages.find((p) => p.id === page.entityId)?.images || []
        : page.type === "destination" && page.image && page.image !== DEFAULT_IMAGE
          ? [page.image]
          : [];
    entries.push({ path: page.path, priority: page.priority, changefreq: page.changefreq, lastmod: page.lastmod, images });
  }
  if (!model.comingSoon) {
    for (const [slug] of LEGAL_PAGES) entries.push({ path: `/legal/${slug}`, priority: "0.3", changefreq: "yearly", lastmod: null, images: [] });
  }
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">
${entries
  .map(
    (e) => `  <url>
    <loc>${esc(kit.absoluteUrl(e.path))}</loc>${e.lastmod ? `\n    <lastmod>${String(e.lastmod).slice(0, 10)}</lastmod>` : ""}
    <changefreq>${e.changefreq}</changefreq>
    <priority>${e.priority}</priority>${e.images.map((src) => `\n    <image:image><image:loc>${esc(kit.absoluteUrl(src))}</image:loc></image:image>`).join("")}
  </url>`,
  )
  .join("\n")}
</urlset>
`;
}

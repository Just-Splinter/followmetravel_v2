import { useEffect, useMemo, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { useTravelData } from "../context/TravelDataContext";
import { getUpcomingDepartures } from "../services/operations";
import { useAgency } from "../services/useAgency";
import { useSeoPages } from "../services/seoPages";
import Header from "./Header";
import { Footer } from "./Sections";
import { UpcomingDepartures, TripsShowcase, CustomTrip } from "./HomeSections";
import NotFoundPage from "./NotFoundPage";
import { Reveal, Lines, SectionHead, ArrowLink, Arrow, Button } from "./ui";
import { packageCards, dayLabel } from "./homeData";
import { useLocale } from "./i18n";
import { usePageMeta } from "./usePageMeta";
import { DEFAULT_IMAGE, breadcrumbJsonLd } from "./seo";
import {
  DESTINATION_BASE,
  destinationDefaults,
  destinationEntries,
  destinationFacts,
  faqJsonLd,
  fullSeoTitle,
  introParagraphs,
  mergeSeoFields,
  packagesForDestination,
} from "./destinations";
import "./marketing.css";

/**
 * Page destination : /voyages-organises/<slug>. Textes SEO (H1, intro, FAQ,
 * titre, description) servis par l'API (GET /v1/seo/pages, gérés depuis le
 * dashboard) ; à défaut (API sans ces routes, mode « Bientôt en ligne »),
 * calculés ici avec les mêmes formules. Les contenus SEO restent en français,
 * l'interface suit la langue du visiteur.
 */
export default function DestinationPage() {
  const { slug = "" } = useParams();
  const navigate = useNavigate();
  const { t, locale } = useLocale();
  const { packages, destinations, ready } = useTravelData();
  const agency = useAgency();
  const seo = useSeoPages();
  const [departures, setDepartures] = useState([]);

  const path = `${DESTINATION_BASE}/${slug}`;
  const entries = useMemo(() => destinationEntries(destinations, packages), [destinations, packages]);
  const seoPage = seo?.byPath.get(path)?.type === "destination" ? seo.byPath.get(path) : null;
  const entry = (seoPage && entries.find((e) => e.id === seoPage.entityId)) || entries.find((e) => e.slug === slug) || null;
  const name = seoPage?.label || entry?.name || "";

  const docs = useMemo(() => {
    if (entry) return entry.packages;
    if (!seoPage) return [];
    const known = new Set((destinations || []).map((d) => d.$id));
    return packagesForDestination({ $id: seoPage.entityId, name: seoPage.label }, packages, new Date(), known);
  }, [entry, seoPage, packages, destinations]);
  const ids = useMemo(() => new Set(docs.map((p) => p.$id)), [docs]);

  const fields = useMemo(() => {
    if (!name) return null;
    return mergeSeoFields(destinationDefaults(name, docs, { departures, agency }), seoPage?.fields);
  }, [name, docs, seoPage, departures, agency]);

  // Dates réelles (places restantes) des voyages de la destination.
  useEffect(() => {
    let alive = true;
    getUpcomingDepartures(365, 50)
      .then((d) => alive && setDepartures(Array.isArray(d) ? d : []))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);
  const deps = useMemo(() => departures.filter((d) => ids.has(d.packageId)), [departures, ids]);
  const cards = useMemo(() => packageCards(docs, deps, locale), [docs, deps, locale]);
  const facts = useMemo(() => destinationFacts(docs, { departures }), [docs, departures]);
  const nextDate = deps.find((d) => !d.closed)?.start || cards.map((c) => c.next).filter(Boolean).sort()[0] || "";

  const canonical = seoPage?.path || entry?.path || path;
  const jsonLd = useMemo(() => {
    if (!fields) return null;
    return [breadcrumbJsonLd([["Accueil", "/"], ["Voyages", "/search"], [name, canonical]]), faqJsonLd(fields.faq)].filter(Boolean);
  }, [fields, name, canonical]);

  const unknown = !!seo && ready && !name;
  // Slug inconnu : mêmes balises que NotFoundPage (cet effet passe après celui de la page 404).
  usePageMeta(
    unknown ? t("nf_title") : fields ? seoPage?.fullTitle || fullSeoTitle(fields.title) : undefined,
    unknown ? t("nf_text") : fields?.description,
    {
      path: unknown ? undefined : canonical,
      image: entry?.image || seoPage?.image,
      jsonLd: unknown ? null : jsonLd,
      exactTitle: !!fields && !unknown,
      // noindex : demandé par l'API (page exclue, « Bientôt en ligne »), ou page calculée ici que l'API ne publie pas.
      noindex: unknown || !fields || !!fields.noindex || (!seoPage && !!seo?.available),
    }
  );

  if (unknown) return <NotFoundPage />;
  if (!fields) {
    return (
      <div className="mk">
        <Header />
        <main style={{ minHeight: "80vh" }} />
      </div>
    );
  }

  const go = (to) => (e) => {
    e.preventDefault();
    navigate(to);
  };
  const scrollTo = (id) => () => document.getElementById(id)?.scrollIntoView({ behavior: "smooth" });
  const nf = new Intl.NumberFormat(locale === "ar" ? "ar-MA" : "fr-MA");
  const image = entry?.image || seoPage?.image || cards.find((c) => c.img)?.img || "";
  const others = entries.filter((e) => e.slug !== slug);
  const searchLink = entry ? `/search?dest=${encodeURIComponent(entry.id)}` : "/search";
  const fill = (key) => t(key).replace("{name}", name);

  return (
    <div className="mk">
      <Header />
      <main>
        {/* ── En-tête : fil d'Ariane, H1, intro, chiffres ── */}
        <section className="mk-wrap mk-dst-hero">
          <nav className="mk-pk-crumb" aria-label="breadcrumb">
            <a href="/" onClick={go("/")}>{t("pk_home")}</a>
            <i>/</i>
            <a href="/search" onClick={go("/search")}>{t("nav_trips")}</a>
            <i>/</i>
            <span aria-current="page">{name}</span>
          </nav>
          <div className={`mk-dst-hero-grid ${image ? "" : "is-noimg"}`}>
            <div className="mk-dst-hero-text">
              <span className="mk-eyebrow">{t("dst_eyebrow")}</span>
              <h1 className="mk-h2 mk-dst-h1" lang="fr">{fields.h1}</h1>
              <div className="mk-dst-intro" lang="fr">
                {introParagraphs(fields.intro).map((p, i) => <p key={i}>{p}</p>)}
              </div>
              <div className="mk-dst-ctas">
                <Button onClick={scrollTo("custom-trip")}>{t("dst_quote")}</Button>
                {cards.length > 0 && <Button variant="paper" onClick={scrollTo("dst-trips")}>{t("dst_see_trips")}</Button>}
              </div>
            </div>
            {image && (
              <figure className="mk-dst-hero-fig">
                <img src={image} alt={name} fetchPriority="high" />
              </figure>
            )}
          </div>
          {facts.count > 0 && (
            <dl className="mk-dst-facts">
              <div>
                <dt>{t("dst_fact_trips")}</dt>
                <dd>{String(facts.count).padStart(2, "0")}</dd>
              </div>
              {facts.minPrice > 0 && (
                <div>
                  <dt>{t("dst_fact_from")}</dt>
                  <dd>{nf.format(facts.minPrice)} <small>DH {t("dst_per_person")}</small></dd>
                </div>
              )}
              {nextDate && (
                <div>
                  <dt>{t("dst_fact_next")}</dt>
                  <dd>{dayLabel(nextDate, locale, { day: "numeric", month: "long", year: "numeric" })}</dd>
                </div>
              )}
            </dl>
          )}
        </section>

        <UpcomingDepartures
          departures={deps}
          head={{
            eyebrow: t("dst_deps_eyebrow"),
            title: <Lines text={fill("dst_deps_title")} />,
            intro: t("dst_deps_intro"),
            aside: <ArrowLink href={searchLink} onClick={go(searchLink)}>{t("dep_all")}</ArrowLink>,
          }}
        />

        <TripsShowcase
          id="dst-trips"
          cards={cards}
          max={12}
          head={{
            eyebrow: t("dst_trips_eyebrow"),
            title: <Lines text={fill("dst_trips_title")} />,
            intro: t("dst_trips_intro"),
            aside: <ArrowLink href="/search" onClick={go("/search")}>{t("trips_all")}</ArrowLink>,
          }}
        />

        {/* ── FAQ (accordéon ; le texte reste dans la page pour les moteurs) ── */}
        {fields.faq?.length > 0 && (
          <section className="mk-section mk-dst-faq" id="faq">
            <div className="mk-wrap mk-dst-faq-grid">
              <SectionHead eyebrow={t("dst_faq_eyebrow")} title={t("dst_faq_title")} />
              <Reveal className="mk-dst-faq-list" lang="fr">
                {fields.faq.map((item, i) => (
                  <details key={i} className="mk-dst-qa" open={i === 0}>
                    <summary>
                      <span>{item.q}</span>
                      <i aria-hidden="true" />
                    </summary>
                    <p>{item.a}</p>
                  </details>
                ))}
              </Reveal>
            </div>
          </section>
        )}

        {/* ── Maillage : autres destinations, Omra, tous les voyages ── */}
        <section className="mk-section mk-dst-links">
          <div className="mk-wrap">
            <Reveal as="span" className="mk-eyebrow">{t("dst_links")}</Reveal>
            <Reveal as="ul" delay={80} className="mk-dst-linklist">
              {others.map((e) => (
                <li key={e.id}>
                  <a href={e.path} onClick={go(e.path)}>
                    {e.image ? <img src={e.image} alt="" loading="lazy" /> : <span aria-hidden="true">{e.name.charAt(0)}</span>}
                    <b>{e.name}</b>
                    <Arrow size={14} />
                  </a>
                </li>
              ))}
              <li>
                <a href="/omra" onClick={go("/omra")}>
                  <img src="/omra/hero-makkah.jpg" alt="" loading="lazy" />
                  <b>{t("dst_omra")}</b>
                  <Arrow size={14} />
                </a>
              </li>
              <li>
                <a href="/search" onClick={go("/search")}>
                  <img src={DEFAULT_IMAGE} alt="" loading="lazy" />
                  <b>{t("dst_all")}</b>
                  <Arrow size={14} />
                </a>
              </li>
            </Reveal>
          </div>
        </section>

        <CustomTrip agency={agency} destination={name} />
      </main>
      <Footer />
    </div>
  );
}

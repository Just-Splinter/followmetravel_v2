import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useTravelData } from "../context/TravelDataContext";
import { getUpcomingDepartures } from "../services/operations";
import { useAgency } from "../services/useAgency";
import { useSeoPage, withSeo } from "../services/seoPages";
import Header from "./Header";
import { Footer } from "./Sections";
import { TripsShowcase, CustomTrip } from "./HomeSections";
import { Lines, ArrowLink, Button } from "./ui";
import { packageCards } from "./homeData";
import { useLocale } from "./i18n";
import { usePageMeta } from "./usePageMeta";
import { breadcrumbJsonLd } from "./seo";
import { MOROCCO_PATH, moroccoLabel, moroccoPackages } from "./morocco";
import "./marketing.css";

/**
 * Visiter le Maroc (/maroc) : pour les visiteurs venus de l'étranger. Les
 * voyages au Maroc publiés au Catalogue, puis la demande de voyage sur mesure
 * (destination pré-remplie). Pas de parcours de réservation propre : la
 * demande passe par un conseiller. Sans voyage au Maroc, l'entrée du menu est
 * cachée et la page n'est pas indexée (la demande sur mesure reste possible).
 */
export default function MoroccoPage() {
  const { t, locale } = useLocale();
  const navigate = useNavigate();
  const { packages, destinations, ready } = useTravelData();
  const agency = useAgency();
  const [departures, setDepartures] = useState([]);

  const docs = useMemo(() => moroccoPackages(packages, destinations), [packages, destinations]);
  const ids = useMemo(() => new Set(docs.map((p) => p.$id)), [docs]);

  // Dates réelles (places restantes) des voyages au Maroc.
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
  const image = cards.find((c) => c.img)?.img || "";

  const seoPage = useSeoPage("morocco");
  const jsonLd = useMemo(() => [breadcrumbJsonLd([["Accueil", "/"], [t("nav_morocco"), MOROCCO_PATH]])], [t]);
  usePageMeta(
    ...withSeo(seoPage, t("mo_meta_title"), t("mo_meta_desc"), {
      path: MOROCCO_PATH,
      image: image || undefined,
      jsonLd,
      noindex: ready && docs.length === 0,
    })
  );

  const go = (to) => (e) => {
    e?.preventDefault?.();
    navigate(to);
  };
  const scrollTo = (id) => () => document.getElementById(id)?.scrollIntoView({ behavior: "smooth" });

  return (
    <div className="mk">
      <Header />
      <main>
        <section className="mk-wrap mk-dst-hero">
          <nav className="mk-pk-crumb" aria-label="breadcrumb">
            <a href="/" onClick={go("/")}>{t("pk_home")}</a>
            <i>/</i>
            <span aria-current="page">{t("nav_morocco")}</span>
          </nav>
          <div className={`mk-dst-hero-grid ${image ? "" : "is-noimg"}`}>
            <div className="mk-dst-hero-text">
              <span className="mk-eyebrow">{t("mo_eyebrow")}</span>
              <h1 className="mk-h2 mk-dst-h1">{t("mo_h1")}</h1>
              <div className="mk-dst-intro">
                <p>{t("mo_intro")}</p>
              </div>
              <div className="mk-dst-ctas">
                <Button onClick={scrollTo("custom-trip")}>{t("dst_quote")}</Button>
                {cards.length > 0 && <Button variant="paper" onClick={scrollTo("mo-trips")}>{t("dst_see_trips")}</Button>}
              </div>
            </div>
            {image && (
              <figure className="mk-dst-hero-fig">
                <img src={image} alt={moroccoLabel(locale)} fetchPriority="high" />
              </figure>
            )}
          </div>
        </section>

        <TripsShowcase
          id="mo-trips"
          cards={cards}
          max={12}
          head={{
            eyebrow: t("mo_trips_eyebrow"),
            title: <Lines text={t("mo_trips_title")} />,
            intro: undefined,
            aside: <ArrowLink href="/search" onClick={go("/search")}>{t("trips_all")}</ArrowLink>,
          }}
        />

        <CustomTrip agency={agency} destination={moroccoLabel(locale)} />
      </main>
      <Footer />
    </div>
  );
}

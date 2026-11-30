import { useMemo } from "react";
import { useNavigate } from "react-router-dom";
import { useTravelData } from "../context/TravelDataContext";
import { contactFromPackages, officeImages } from "../services/siteContact";
import { isFilled } from "../services/agency";
import { useAgency } from "../services/useAgency";
import { useSeoPage, withSeo } from "../services/seoPages";
import Header from "./Header";
import { Values, Testimonials, CtaBand, Footer } from "./Sections";
import { HowItWorks, AgencyStats } from "./HomeSections";
import { Reveal, Button } from "./ui";
import { useLocale } from "./i18n";
import { usePageMeta } from "./usePageMeta";
import { agencyJsonLd, breadcrumbJsonLd } from "./seo";
import { agencyFactRows, openingHoursLines } from "./agencyFacts";
import { catalogTrips, tripPhotos } from "./tripPlaces";
import { isSiteDoc } from "../services/siteDocs";
import "./marketing.css";

export const AGENCY_PATH = "/agence";

/**
 * L'agence (/agence) : qui est Asfari Voyage (marque de l'agence de la
 * raison sociale, Paramètres → Agence), ses valeurs, sa méthode, ses chiffres,
 * sa fiche d'identité (licence, ICE, RC, adresse, horaires) et les avis.
 * Mêmes blocs que l'accueil : l'accueil reste inchangé.
 */
export default function AgencyPage() {
  const { t, locale } = useLocale();
  const navigate = useNavigate();
  const { packages, testimonials } = useTravelData();
  const agency = useAgency();
  const office = useMemo(() => officeImages(contactFromPackages(packages)), [packages]);
  // Photos des voyages en ligne (mêmes sections que l'accueil).
  const photos = useMemo(() => tripPhotos(catalogTrips(packages, isSiteDoc)), [packages]);

  const seoPage = useSeoPage("agency");
  const jsonLd = useMemo(
    () => [agencyJsonLd(agency), breadcrumbJsonLd([["Accueil", "/"], [t("nav_agency"), AGENCY_PATH]])],
    [agency, t]
  );
  usePageMeta(...withSeo(seoPage, t("ag_meta_title"), t("ag_meta_desc"), { path: AGENCY_PATH, image: office[0], jsonLd }));

  const legal = isFilled(agency.legalName) ? String(agency.legalName).trim() : "";
  const rows = agencyFactRows(agency);
  const hours = openingHoursLines(agency.openingHours, locale);
  const go = (to) => (e) => {
    e?.preventDefault?.();
    navigate(to);
  };

  return (
    <div className="mk">
      <Header />
      <main>
        {/* ── En-tête : fil d'Ariane, H1, présentation, photo de l'agence ── */}
        <section className="mk-wrap mk-dst-hero">
          <nav className="mk-pk-crumb" aria-label="breadcrumb">
            <a href="/" onClick={go("/")}>{t("pk_home")}</a>
            <i>/</i>
            <span aria-current="page">{t("nav_agency")}</span>
          </nav>
          <div className="mk-dst-hero-grid">
            <div className="mk-dst-hero-text">
              <span className="mk-eyebrow">{t("ag_eyebrow")}</span>
              <h1 className="mk-h2 mk-dst-h1">{t("ag_h1")}</h1>
              <div className="mk-dst-intro">
                {legal && <p>{t("ag_brand").replace("{legal}", legal)}</p>}
                <p>{t("ag_intro")}</p>
              </div>
              <div className="mk-dst-ctas">
                <Button onClick={go("/contact")}>{t("ag_cta_contact")}</Button>
                <Button variant="paper" onClick={go("/search")}>{t("ag_cta_trips")}</Button>
              </div>
            </div>
            <figure className="mk-dst-hero-fig">
              <img src={office[0]} alt={t("ct_office")} fetchPriority="high" />
            </figure>
          </div>
        </section>

        <AgencyStats agency={agency} />
        <Values photo={photos[3] || photos[0]} />
        <HowItWorks agency={agency} photos={photos} />

        {/* ── L'agence en bref : identité officielle, coordonnées, horaires ── */}
        <section className="mk-section" aria-labelledby="ag-card-title">
          <div className="mk-wrap mk-ag-about">
            <Reveal>
              <span className="mk-eyebrow">{t("ag_card_eyebrow")}</span>
              <h2 className="mk-h2 mk-ag-title" id="ag-card-title">{t("ag_card_title")}</h2>
              <dl className="mk-ag-facts">
                {rows.map((r) => (
                  <div key={r.key}>
                    <dt>{t(`ag_${r.key}`)}</dt>
                    <dd className={r.items.length > 1 ? "mk-ag-list" : undefined}>
                      {r.items.map((it) =>
                        it.href ? (
                          <a key={it.value} href={it.href} dir={r.key === "phone" ? "ltr" : undefined}>{it.value}</a>
                        ) : (
                          <span key={it.value}>{it.value}</span>
                        )
                      )}
                    </dd>
                  </div>
                ))}
                {hours.length > 0 && (
                  <div>
                    <dt>{t("ag_hours")}</dt>
                    <dd>
                      {hours.map((h) => (
                        <span key={h.days} className="mk-ag-hours">
                          {h.days} · <span dir="ltr">{h.hours}</span>
                        </span>
                      ))}
                    </dd>
                  </div>
                )}
              </dl>
            </Reveal>
            <Reveal className="mk-ag-photos" delay={80}>
              {office.slice(1, 3).map((src, i) => (
                <img key={src} src={src} alt={`${t("ct_office")} ${i + 2}`} loading="lazy" decoding="async" />
              ))}
            </Reveal>
          </div>
        </section>

        <Testimonials testimonials={testimonials} agency={agency} />
        <CtaBand />
      </main>
      <Footer />
    </div>
  );
}

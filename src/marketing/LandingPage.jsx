import { useEffect, useMemo, useState } from "react";
import { useTravelData } from "../context/TravelDataContext";
import { heroSlidesFromPackages, fallbackHeroSlides } from "../services/heroSlides";
import { isSiteDoc } from "../services/siteDocs";
import { getUpcomingDepartures } from "../services/operations";
import { useAgency } from "../services/useAgency";
import { OmraTeaser } from "./OmraPage";
import Header from "./Header";
import Hero from "./Hero";
import HeroConcierge from "./concierge/HeroConcierge";
import { Values, Testimonials, CtaBand, Footer } from "./Sections";
import { UpcomingDepartures, TripsShowcase, HowItWorks, AgencyStats, CustomTrip, ThemesBand } from "./HomeSections";
import { packageCards, packageHeroSlides } from "./homeData";
import { useLocale } from "./i18n";
import { usePageMeta } from "./usePageMeta";
import { agencyJsonLd, websiteJsonLd } from "./seo";
import { seoFaq, useSeoPage, withSeo } from "../services/seoPages";
import { destinationsWithTrips, faqJsonLd } from "./destinations";
import FaqSection from "./FaqSection";
import "./marketing.css";

const MAX_SLIDES = 6;
/** Bandeau « Selon vos envies » (thèmes) : masqué pour le moment à la demande du gérant (05/12/2026). */
const SHOW_THEMES = false;

export default function LandingPage() {
  const { packages, destinations, testimonials, adventures } = useTravelData();
  // Suggestions de la recherche : seulement les destinations qui ont un voyage en ligne.
  const searchDestinations = useMemo(() => destinationsWithTrips(destinations, packages), [destinations, packages]);
  const { locale } = useLocale();
  const agency = useAgency();
  const [departures, setDepartures] = useState([]);

  // Titre et description gérés depuis le dashboard (SEO) quand l'API les fournit.
  const seoPage = useSeoPage("home");
  // FAQ seulement si l'équipe en a défini une : affichée avant le dernier appel + FAQPage.
  const faq = useMemo(() => seoFaq(seoPage), [seoPage]);
  // Titre et description par défaut du site + l'agence en données structurées.
  const jsonLd = useMemo(() => [agencyJsonLd(agency), websiteJsonLd(), faqJsonLd(faq)].filter(Boolean), [agency, faq]);
  usePageMeta(...withSeo(seoPage, undefined, undefined, { path: "/", jsonLd }));

  // Dates réelles (places restantes) — sans elles, la home reste complète
  // avec les dates calculées depuis les packages.
  useEffect(() => {
    let alive = true;
    getUpcomingDepartures(365, 50)
      .then((d) => alive && setDepartures(Array.isArray(d) ? d : []))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  const realPackages = useMemo(() => (packages || []).filter((p) => !isSiteDoc(p)), [packages]);
  const cards = useMemo(() => packageCards(realPackages, departures, locale), [realPackages, departures, locale]);
  // Photos des voyages en ligne pour « Réserver, simplement » et « Nos engagements ».
  const photos = useMemo(() => [...new Set(cards.map((c) => c.img).filter(Boolean))], [cards]);

  // Hero : packages « À la une » d'abord, puis les diapositives du CMS.
  const cmsSlides = useMemo(() => heroSlidesFromPackages(packages), [packages]);
  const heroSlides = useMemo(() => {
    const slides = [...packageHeroSlides(cards), ...cmsSlides].slice(0, MAX_SLIDES);
    return slides.length ? slides : fallbackHeroSlides();
  }, [cards, cmsSlides]);

  // `?at=<section-id|y>` — deterministic landing position (deep links, headless shots)
  useEffect(() => {
    const at = new URLSearchParams(window.location.search).get("at");
    if (!at) return;
    const jump = () => {
      const el = document.getElementById(at);
      window.scrollTo({ top: el ? el.offsetTop - 72 : Number(at) || 0, behavior: "instant" });
    };
    jump();
    const tid = setTimeout(jump, 700);
    return () => clearTimeout(tid);
  }, []);

  const flat = new URLSearchParams(window.location.search).has("flat");

  return (
    <div className={`mk ${flat ? "mk--flat" : ""}`}>
      <Header light />
      <main>
        <div className="mk-hero-zone">
          <Hero slides={heroSlides} />
          {/* Concierge (barre, puces, sélection) ou recherche classique, au choix du visiteur. */}
          <HeroConcierge destinations={searchDestinations} heroSlides={cmsSlides.length ? cmsSlides : fallbackHeroSlides()} homeCards={cards} />
        </div>
        {/* Entrée « par envie » (thèmes) : voir SHOW_THEMES. */}
        {SHOW_THEMES && <ThemesBand adventures={adventures} packages={realPackages} />}
        <UpcomingDepartures departures={departures} />
        {/* Mobile : 3 voyages en grand, puis les rayons horizontaux. */}
        <TripsShowcase cards={cards} rails={{ destinations }} />
        <OmraTeaser packages={packages} />
        <HowItWorks agency={agency} photos={photos} />
        <Values photo={photos[3] || photos[0]} />
        <AgencyStats agency={agency} />
        <Testimonials testimonials={testimonials} agency={agency} />
        {/* « Explorer par destination » masqué pour le moment : les destinations sont dans le menu du haut (Header). */}
        <CustomTrip agency={agency} />
        <FaqSection faq={faq} />
        <CtaBand />
      </main>
      <Footer />
    </div>
  );
}

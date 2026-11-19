import { useMemo } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import { GoogleReCaptchaProvider } from "react-google-recaptcha-v3";
import { RECAPTCHA_SITE_KEY } from "../services/recaptcha";
import { useTravelData } from "../context/TravelDataContext";
import { omraFromPackages, omraTitle } from "../services/omra";
import { departureOptions } from "../services/bookingLogic";
import { useAgency } from "../services/useAgency";
import { useLocale } from "./i18n";
import usePageDefaultLocale from "./usePageDefaultLocale";
import Header from "./Header";
import { Footer } from "./Sections";
import StayBooking from "./booking/StayBooking";
import { bookingPrefill } from "./booking/prefill";
import { omraFormulaCards } from "./booking/omraCards";
import { usePageMeta } from "./usePageMeta";
import { SiteBookingSkeleton } from "../components/skeleton/SiteSkeletons";
import "./marketing.css";
import "./omra.css";

/** Pré-réservation d'un programme Omra, par place : /omra/reserver/<id>. Non indexée. */
export default function OmraBookingPage() {
  const { id } = useParams();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const { t, locale } = useLocale();
  const { packages, loading, ready } = useTravelData();
  const agency = useAgency();
  usePageDefaultLocale("ar"); // Omra : arabe par défaut, sauf langue choisie par le visiteur
  const pkg = useMemo(() => omraFromPackages(packages).find((o) => o.$id === id) || null, [packages, id]);
  const departures = useMemo(() => (pkg ? departureOptions({ omra: pkg.departures || [] }) : []), [pkg]);
  const formulas = useMemo(() => (pkg ? omraFormulaCards(pkg, locale) : []), [pkg, locale]);

  usePageMeta(pkg ? `${t("om_pk_book")} — ${omraTitle(pkg, locale)}` : t("om_pk_book"), undefined, { noindex: true });

  if (!pkg) {
    // Catalogue pas encore chargé : squelette du parcours de réservation.
    if (!ready || loading) {
      return (
        <div className="mk">
          <Header />
          <main><SiteBookingSkeleton label={t("loading")} /></main>
        </div>
      );
    }
    return (
      <div className="mk">
        <Header />
        <main className="mk-wrap mk-page-head" style={{ minHeight: "60vh" }}>
          {packages?.length > 0 && <h1 className="mk-h2">{t("pk_notfound")}</h1>}
        </main>
        <Footer />
      </div>
    );
  }

  return (
    <GoogleReCaptchaProvider reCaptchaKey={RECAPTCHA_SITE_KEY}>
      <StayBooking
        key={id}
        kind="omra"
        pkg={{ id: pkg.$id, title: omraTitle(pkg, locale), subtitle: pkg.duration || "", image: pkg.image || "" }}
        departures={departures}
        formulas={formulas}
        prefill={bookingPrefill(searchParams, { departures })}
        infantMaxAge={Number(agency.infantMaxAge) || 2}
        onBack={() => navigate("/omra#om-forfaits")}
        backLabel={t("nav_omra")}
      />
    </GoogleReCaptchaProvider>
  );
}

import { useMemo } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import { GoogleReCaptchaProvider } from "react-google-recaptcha-v3";
import { RECAPTCHA_SITE_KEY } from "../services/recaptcha";
import { useTravelData } from "../context/TravelDataContext";
import { omraFromPackages, omraTitle } from "../services/omra";
import { useLocale } from "./i18n";
import usePageDefaultLocale from "./usePageDefaultLocale";
import Header from "./Header";
import { Footer } from "./Sections";
import OmraBooking from "./OmraBooking";
import { usePageMeta } from "./usePageMeta";
import "./marketing.css";
import "./omra.css";

/** Réservation d'un forfait Omra : /omra/reserver/<id> (ouverte depuis /omra). Non indexée. */
export default function OmraBookingPage() {
  const { id } = useParams();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const { t, locale } = useLocale();
  const { packages, loading } = useTravelData();
  usePageDefaultLocale("ar"); // Omra : arabe par défaut, sauf langue choisie par le visiteur
  const pkg = useMemo(() => omraFromPackages(packages).find((o) => o.$id === id) || null, [packages, id]);

  usePageMeta(pkg ? `${t("om_pk_book")} — ${omraTitle(pkg, locale)}` : t("om_pk_book"), undefined, { noindex: true });

  if (!pkg) {
    return (
      <div className="mk">
        <Header />
        <main className="mk-wrap mk-page-head" style={{ minHeight: "60vh" }}>
          {!loading && packages?.length > 0 && <h1 className="mk-h2">{t("pk_notfound")}</h1>}
        </main>
        <Footer />
      </div>
    );
  }

  return (
    <GoogleReCaptchaProvider reCaptchaKey={RECAPTCHA_SITE_KEY}>
      <OmraBooking pkg={pkg} conversationId={searchParams.get("conv")} onClose={() => navigate("/omra#om-forfaits")} />
    </GoogleReCaptchaProvider>
  );
}

import { useMemo } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import Header from "./Header";
import { Footer } from "./Sections";
import { CustomTrip } from "./HomeSections";
import { useLocale } from "./i18n";
import { usePageMeta } from "./usePageMeta";
import { breadcrumbJsonLd } from "./seo";
import { useAgency } from "../services/useAgency";
import { REQUEST_PATHS } from "./requests";
import "./marketing.css";

/**
 * Voyage sur mesure (/sur-mesure) : le formulaire de l'accueil sur sa propre
 * page, entrée du menu « Sur demande ». ?type=groupe (noces, famille…) choisit
 * le type de voyage d'avance (lien « Groupes et entreprises »).
 */
export default function CustomTripPage() {
  const { t } = useLocale();
  const navigate = useNavigate();
  const agency = useAgency();
  const [params] = useSearchParams();
  const type = params.get("type") || "";
  const jsonLd = useMemo(() => breadcrumbJsonLd([["Accueil", "/"], [t("nav_rq_custom"), REQUEST_PATHS.custom]]), [t]);
  usePageMeta(t("sm_meta_title"), t("sm_meta_desc"), { path: REQUEST_PATHS.custom, jsonLd });

  return (
    <div className="mk">
      <Header />
      <main className="mk-rq">
        <div className="mk-wrap mk-page-head mk-rq-head">
          <nav className="mk-pk-crumb" aria-label="breadcrumb">
            <a href="/" onClick={(e) => { e.preventDefault(); navigate("/"); }}>{t("pk_home")}</a>
            <i>/</i>
            <span>{t("nav_on_request")}</span>
            <i>/</i>
            <span aria-current="page">{t("nav_rq_custom")}</span>
          </nav>
        </div>
        {/* Autre type dans l'adresse (menu « Groupes ») : formulaire remis à zéro avec ce type. */}
        <CustomTrip key={type} agency={agency} tripType={type} titleAs="h1" />
      </main>
      <Footer />
    </div>
  );
}

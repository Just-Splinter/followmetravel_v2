import { useMemo } from "react";
import { Navigate, useParams } from "react-router-dom";
import { useTravelData } from "../context/TravelDataContext";
import { useLocale } from "./i18n";
import usePageDefaultLocale from "./usePageDefaultLocale";
import { omraFromPackages, omraText, omraTitle } from "../services/omra";
import Header from "./Header";
import { usePageMeta } from "./usePageMeta";
import { breadcrumbJsonLd } from "./seo";
import { SiteBookingSkeleton } from "../components/skeleton/SiteSkeletons";
import "./marketing.css";
import "./omra.css";

/**
 * Atterrissage SEO / pub d'un programme Omra : /omra/<id>. Le prérendu écrit un
 * HTML statique (titre, dates, inclus) pour les moteurs ; côté navigateur, on
 * renvoie sur /omra avec le modal ouvert sur ce programme (?voir=<id>). Le choix
 * (dates, détail, réservation) se fait désormais dans le modal, plus sur une page.
 */
export default function OmraProgramPage() {
  const { id } = useParams();
  const { t, locale } = useLocale();
  const { packages, loading, ready } = useTravelData();
  usePageDefaultLocale("ar");

  const o = useMemo(() => omraFromPackages(packages).find((p) => p.$id === id) || null, [packages, id]);
  const title = o ? omraTitle(o, locale) : "";
  const jsonLd = useMemo(
    () => (o ? breadcrumbJsonLd([["Accueil", "/"], ["Omra", "/omra"], [title, `/omra/${id}`]]) : null),
    [o, title, id],
  );
  usePageMeta(
    o ? `${title} — ${t("nav_omra")}` : t("nav_omra"),
    o ? omraText(o, locale, "subtitle") || undefined : undefined,
    o ? { path: `/omra/${id}`, image: "/omra/hero-makkah.jpg", jsonLd } : { noindex: true },
  );

  // Catalogue chargé : on ouvre le modal du programme sur /omra (ou /omra seul si lien inconnu).
  if (ready && !loading) {
    return <Navigate to={o ? `/omra?voir=${encodeURIComponent(id)}` : "/omra"} replace />;
  }
  return (
    <div className="mk om">
      <Header />
      <main><SiteBookingSkeleton label={t("loading")} /></main>
    </div>
  );
}

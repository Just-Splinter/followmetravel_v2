// Squelette de la route en cours : démarrage de l'application, page encore
// en téléchargement (Suspense), vérification de la session.
import { useLocation } from "react-router-dom";
import { useLocale } from "../../marketing/i18n";
import { AdminShellSkeleton } from "./AdminSkeletons";
import { SiteAuthSkeleton, SitePageSkeleton } from "./SiteSkeletons";
import { routeSkeletonKind, siteSkeletonVariant } from "./skeletonRoutes";

export default function RouteSkeleton() {
  const { pathname } = useLocation();
  const { t } = useLocale();
  const kind = routeSkeletonKind(pathname);
  // Dashboard et connexion de l'équipe : en français.
  if (kind === "dashboard") return <AdminShellSkeleton />;
  if (kind === "auth") return <SiteAuthSkeleton />;
  return <SitePageSkeleton variant={siteSkeletonVariant(pathname)} label={t("loading")} />;
}

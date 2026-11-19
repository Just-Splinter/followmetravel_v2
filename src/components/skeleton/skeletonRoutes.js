// Squelette à afficher pendant le chargement d'une route (démarrage de
// l'application, page publique ou du dashboard encore en téléchargement).

/** Dashboard (coquille admin) ou connexion / authentification. */
export function routeSkeletonKind(pathname = "") {
  if (pathname === "/dashboard" || pathname.startsWith("/dashboard/")) return "dashboard";
  if (pathname === "/login" || pathname.startsWith("/auth/")) return "auth";
  return "site";
}

/** Gabarit de page publique le plus proche de la route (SitePageSkeleton variant). */
export function siteSkeletonVariant(pathname = "") {
  if (/^\/(omra\/)?reserver\//.test(pathname)) return "booking";
  if (pathname.startsWith("/voyages/") || pathname.startsWith("/packages/view")) return "trip";
  if (pathname.startsWith("/dossier/")) return "dossier";
  if (pathname === "/profil" || pathname.startsWith("/profil/")) return "profile";
  if (pathname === "/search" || pathname.startsWith("/voyages-organises/")) return "grid";
  return "page";
}

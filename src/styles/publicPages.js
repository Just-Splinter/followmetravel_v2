// Pages publiques chargées à la demande : seule l'accueil (et la page Omra,
// importée par l'accueil pour son encart) reste dans le bundle d'entrée.
// Avant, toutes les pages publiques y étaient — dont react-markdown (~150 Ko,
// pages légales seulement) et le tunnel de réservation (reCAPTCHA) — soit un
// bundle d'entrée de ~700 Ko sur le chemin critique de chaque visite.
//
// main.jsx précharge la page demandée avant le premier rendu
// (preloadPublicRoute) : pas d'écran « Chargement… » à l'arrivée. Entre deux
// pages, React Router (transitions) garde la page affichée pendant le chargement.
import { lazyPage } from "../services/lazyPage";

export const MarketingContactPage = lazyPage(() => import("../marketing/ContactPage.jsx"));
export const SearchPage = lazyPage(() => import("../marketing/SearchPage.jsx"));
export const PackagePage = lazyPage(() => import("../marketing/PackagePage.jsx"));
export const DestinationPage = lazyPage(() => import("../marketing/DestinationPage.jsx"));
export const BookingPage = lazyPage(() => import("../marketing/BookingPage.jsx"));
export const OmraBookingPage = lazyPage(() => import("../marketing/OmraBookingPage.jsx"));
export const OmraProgramPage = lazyPage(() => import("../marketing/OmraProgramPage.jsx"));
export const ProfilePage = lazyPage(() => import("../marketing/ProfilePage.jsx"));
export const LegalPage = lazyPage(() => import("../marketing/LegalPage.jsx"));
export const NotFoundPage = lazyPage(() => import("../marketing/NotFoundPage.jsx"));
export const PushManagePage = lazyPage(() => import("../marketing/PushManagePage.jsx"));
export const DossierPage = lazyPage(() => import("../marketing/booking/DossierPage.jsx"));
export const AgencyPage = lazyPage(() => import("../marketing/AgencyPage.jsx"));
export const MoroccoPage = lazyPage(() => import("../marketing/MoroccoPage.jsx"));
export const RequestPage = lazyPage(() => import("../marketing/RequestPage.jsx"));
export const CustomTripPage = lazyPage(() => import("../marketing/CustomTripPage.jsx"));
export const AuthPage = lazyPage(() => import("../marketing/AuthPage.jsx"));

/** Page publique de `pathname` (mêmes chemins que les routes de Starter.jsx), ou null. */
export function publicPageFor(pathname) {
  const p = pathname.replace(/\/+$/, "") || "/";
  if (p === "/" || p === "/omra") return null; // dans le bundle d'entrée
  if (/^\/(dashboard|login|auth)(\/|$)/.test(p)) return null; // écrans de l'équipe (chargés à part)
  if (/^\/voyages\/[^/]+(\/[^/]+)?$/.test(p) || p === "/packages/view") return PackagePage;
  if (/^\/reserver\/[^/]+$/.test(p)) return BookingPage;
  if (/^\/omra\/reserver\/[^/]+$/.test(p)) return OmraBookingPage;
  if (/^\/omra\/[^/]+$/.test(p)) return OmraProgramPage;
  if (p === "/search") return SearchPage;
  if (p === "/contact") return MarketingContactPage;
  if (p === "/agence") return AgencyPage;
  if (p === "/maroc") return MoroccoPage;
  if (p === "/demande/billet" || p === "/demande/hotel") return RequestPage;
  if (p === "/sur-mesure") return CustomTripPage;
  if (/^\/voyages-organises\/[^/]+$/.test(p)) return DestinationPage;
  if (p === "/profil") return ProfilePage;
  if (p === "/connexion") return AuthPage;
  if (/^\/legal\/[^/]+$/.test(p)) return LegalPage;
  if (p === "/notifications") return PushManagePage;
  if (/^\/dossier\/[^/]+$/.test(p)) return DossierPage;
  return NotFoundPage;
}

/** Charge la page de `pathname` avant le premier rendu (erreurs ignorées : <Suspense> prend le relais). */
export function preloadPublicRoute(pathname) {
  const page = publicPageFor(pathname);
  return page ? page.preload().then(() => {}, () => {}) : Promise.resolve();
}

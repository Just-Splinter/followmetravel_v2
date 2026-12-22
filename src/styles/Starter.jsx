import { BrowserRouter, Routes, Route, Navigate, Outlet, useLocation } from "react-router-dom";
import { lazy, Suspense, useEffect } from "react";
import '../styles/variables.css'

import { AuthProvider, useAuth } from "../context/AuthContext";
import { FavoritesProvider } from "../context/FavoritesContext.jsx";
import { HotelsProvider } from "../context/HotelsContext.jsx";
import { PackageProvider } from "../context/PackagesContext.jsx";
import { PackageViewerProvider } from "../context/PackageViewerContext.jsx";
import { ReservationProvider } from "../context/ReservationContext.jsx";
import { ClientsProvider } from "../context/ClientsContext.jsx";
import { TravelDataProvider } from "../context/TravelDataContext.jsx";
import { MailProvider } from "../context/MailContext.jsx";
import { LocaleProvider } from "../marketing/i18n.jsx";
import { useEvents } from "../context/EventsContext.jsx";
import { hasRole, isStaff } from "../services/roles";
import { CONSOLE_ELSEWHERE, LEGACY, TABS_OF } from "../components/adminNav";
import { Moved, SettingsMoved, TabGate } from "../components/modeRoutes";
import WhatsAppButton from "../marketing/WhatsAppButton.jsx";
import RouteSkeleton from "../components/skeleton/RouteSkeleton.jsx";
import { AdminShellSkeleton } from "../components/skeleton/AdminSkeletons.jsx";

import { ToastContainer, toast } from 'react-toastify';

// Accueil (et page Omra, dont l'accueil affiche l'encart) : dans le bundle
// d'entrée. Les autres pages publiques se chargent à la demande, la page
// d'arrivée étant préchargée avant le premier rendu (main.jsx, publicPages.js).
import LandingPage from "../marketing/LandingPage.jsx";
import OmraPage from "../marketing/OmraPage.jsx";
import {
  MarketingContactPage,
  SearchPage,
  PackagePage,
  DestinationPage,
  BookingPage,
  OmraBookingPage,
  OmraProgramPage,
  ProfilePage,
  LegalPage,
  NotFoundPage,
  PushManagePage,
  DossierPage,
  AgencyPage,
  MoroccoPage,
  RequestPage,
  CustomTripPage,
  AuthPage,
} from "./publicPages";
import ComingSoonGate from "../marketing/ComingSoonGate.jsx";
import { reloadIfOutdated } from "../services/appVersion";

// Écrans de l'équipe et de connexion : hors du bundle des visiteurs.
const Layout       = lazy(() => import("../components/Layout.jsx"));
const LoginPage    = lazy(() => import("../pages/LoginPage"));
const AuthError    = lazy(() => import("../communs/AuthError.jsx"));
const AuthCallback = lazy(() => import("../communs/AuthCallback.jsx"));
const AuthRecovery = lazy(() => import("../communs/AuthRecovery.jsx"));
const AuthVerification = lazy(() => import("../communs/AuthVerification.jsx"));

// The back-office is never seen by a visitor, so it must not ship to one.
// recharts alone (AnalyticsDashboard) is a few hundred kB.
const AnalyticsDashboard = lazy(() => import("../pages/Analyticsdashboard.jsx"));
const PackagesManager    = lazy(() => import("../pages/PackagesPage.jsx"));
const OmraAdminPage      = lazy(() => import("../pages/omra/OmraAdminPage.jsx"));
const TravelCMS          = lazy(() => import("../pages/TravelCMS.jsx"));
const ReservationsManager = lazy(() => import("../components/ReservationsManager.jsx"));
const ClientsManager     = lazy(() => import("../components/ClientsManager.jsx"));
const MetaAds            = lazy(() => import("../components/MetaAds.jsx"));
const EmailManager       = lazy(() => import("../pages/Emailmanager.jsx"));
const HotelManager       = lazy(() => import("../pages/Hotelsmanager.jsx"));
const PlanningPage       = lazy(() => import("../pages/ops/PlanningPage.jsx"));
const ReceivablesPage    = lazy(() => import("../pages/ops/ReceivablesPage.jsx"));
const PipelinePage       = lazy(() => import("../pages/ops/PipelinePage.jsx"));
const FollowupsPage      = lazy(() => import("../pages/ops/FollowupsPage.jsx"));
const TeamPage           = lazy(() => import("../pages/ops/TeamPage.jsx"));
const TravellerCountriesPage = lazy(() => import("../pages/traveller/TravellerCountriesPage.jsx"));
const TravellerReportsPage   = lazy(() => import("../pages/traveller/TravellerReportsPage.jsx"));
const SuppliersConsolePage   = lazy(() => import("../pages/suppliers/SuppliersConsolePage.jsx"));
const SupplierMappingPage    = lazy(() => import("../pages/suppliers/MappingPage.jsx"));
const AuditPage          = lazy(() => import("../pages/ops/AuditPage.jsx"));
const SeoPage            = lazy(() => import("../pages/seo/SeoPage.jsx"));
const SocialPage         = lazy(() => import("../pages/social/SocialPage.jsx"));
const WhatsAppPage       = lazy(() => import("../pages/whatsapp/WhatsAppPage.jsx"));
const NotificationsPage  = lazy(() => import("../pages/notifications/NotificationsPage.jsx"));
const PushCampaignsPage  = lazy(() => import("../pages/push/PushCampaignsPage.jsx"));
const ConsoleSetupPage   = lazy(() => import("../pages/ConsoleSetupPage.jsx"));

const EXCLUDED_ROUTES = [
  "/dashboard",
  "/login",
  "/packages/view",
  "/voyages/", // la fiche voyage envoie son propre événement (trackPackageView) ; /voyages-organises/* est suivi
  "/auth",
];

function ScrollReset() {
  const { pathname } = useLocation();
  // instant: the global scroll-behavior:smooth turns plain scrollTo into an
  // animation that async page loads abort mid-flight
  useEffect(() => {
    // Nouvelle version en ligne : la page demandée est chargée depuis le serveur.
    if (reloadIfOutdated()) return;
    window.scrollTo({ top: 0, left: 0, behavior: "instant" });
  }, [pathname]);
  return null;
}

function AnalyticsTracker() {
  const location = useLocation();
  const { trackPageView } = useEvents();

  useEffect(() => {
    const excluded = EXCLUDED_ROUTES.some(route =>
      location.pathname.startsWith(route)
    );

    if (excluded) return;

    trackPageView(location.pathname);
  }, [location.pathname, trackPageView]);

  return null;
}

/**
 * Session gate. Reads AuthContext rather than calling account.get() again —
 * this component used to fire its own duplicate request on every mount.
 *
 * This is a UX guard, not a security boundary: it only stops the dashboard
 * UI from rendering for a logged-in-but-non-admin visitor. Anyone can still
 * call the API directly from a browser console — the actual enforcement
 * lives in the API (api/src/collections/policies.ts, admin label checks),
 * which this component cannot see or affect.
 */
function ProtectedRoute({ children }) {
  const { user, loading } = useAuth();
  const { setUserId } = useEvents();
  const staff = isStaff(user);

  useEffect(() => {
    if (user?.$id) setUserId(user.$id);
  }, [user, setUserId]);

  useEffect(() => {
    if (user && !staff) toast.error("Accès réservé à l'équipe de l'agence.");
  }, [user, staff]);

  if (loading) return <AdminShellSkeleton />;
  if (!user) return <Navigate to="/login" replace />;
  if (!staff) return <Navigate to="/" replace />;

  return children;
}

/** Ancienne page Paramètres : rubrique rangée en Console (gérant) ou en Admin › Marketing. */
function SettingsRedirect() {
  const { user } = useAuth();
  return <SettingsMoved elsewhere={LEGACY.settings} isAdmin={hasRole(user, "admin")} />;
}


/** Page du dashboard réservée à certains rôles (le menu les masque déjà). */
function RoleRoute({ roles, children }) {
  const { user } = useAuth();
  return hasRole(user, ...roles) ? children : <Navigate to="/dashboard/home" replace />;
}

/**
 * Identifie le visiteur connecté dans l'analytics du site public (événements
 * « abandon » → page Relances du dashboard).
 */
function EventsIdentity() {
  const { user } = useAuth();
  const { setUserId } = useEvents();
  useEffect(() => {
    setUserId(user?.$id ?? null);
  }, [user, setUserId]);
  return null;
}

/**
 * Pathless layout route for the public site.
 *
 * This has to be a layout route, not a wrapper repeated in every `element`:
 * a per-route wrapper gives each page its *own* TravelDataProvider, so
 * navigating / → /omra → /search remounted the provider and re-ran the six
 * bootstrap collection fetches every single time. As a layout route the
 * providers mount once and survive navigation between their children.
 */
function PublicShell() {
  return (
    <TravelDataProvider>
      <ReservationProvider>
        <EventsIdentity />
        <ComingSoonGate>
          <Outlet />
          <WhatsAppButton />
        </ComingSoonGate>
      </ReservationProvider>
    </TravelDataProvider>
  );
}

/**
 * Nested layout route for the back-office pages that need the CMS data
 * layer: TravelCMS, OmraAdminPage, and PackagesManager through CreatePackageModal.
 *
 * Deliberately *not* hoisted onto /dashboard itself — TravelDataProvider
 * bootstraps six collection fetches on mount, and the analytics, hotels, ads
 * and mail pages never read any of it.
 */
function CmsShell() {
  return (
    <TravelDataProvider>
      <PackageProvider>
        <Outlet />
      </PackageProvider>
    </TravelDataProvider>
  );
}

export default function Starter() {
  return (
    <AuthProvider>
      <FavoritesProvider>
      <ToastContainer />
      <BrowserRouter>
        <LocaleProvider>
          <ScrollReset />
          <AnalyticsTracker />
          {/* Page encore en téléchargement : squelette de la route (site public ou dashboard). */}
          <Suspense fallback={<RouteSkeleton />}>
          <Routes>
            {/* ── Public ─────────────────────────────────────────────── */}
            <Route path="/login" element={<LoginPage />} />
            <Route path="/auth/callback" element={<AuthCallback />} />
            <Route path="/auth/error" element={<AuthError />} />
            <Route path="/auth/recovery" element={<AuthRecovery />} />
            <Route path="/auth/verification" element={<AuthVerification />} />

            {/* Espace client : connexion, création de compte, mot de passe oublié. */}
            <Route
              path="/connexion"
              element={
                <ComingSoonGate>
                  <AuthPage />
                </ComingSoonGate>
              }
            />

            {/* Fiche voyage : URL canonique /voyages/<id>/<slug> ; l'ancienne
                /packages/view?pkgId= reste valide (liens partagés, emails). */}
            {["/voyages/:id/:slug?", "/packages/view"].map((path) => (
              <Route
                key={path}
                path={path}
                element={
                  <ComingSoonGate>
                    <PackageViewerProvider>
                      <PackagePage />
                    </PackageViewerProvider>
                  </ComingSoonGate>
                }
              />
            ))}

            {/* Réservation d'un voyage : page à part (plus de fenêtre modale). */}
            <Route
              path="/reserver/:id"
              element={
                <ComingSoonGate>
                  <PackageViewerProvider>
                    <BookingPage />
                  </PackageViewerProvider>
                </ComingSoonGate>
              }
            />

            <Route element={<PublicShell />}>
              <Route path="/" element={<LandingPage />} />
              <Route path="/contact" element={<MarketingContactPage />} />
              <Route path="/agence" element={<AgencyPage />} />
              {/* Visiter le Maroc : voyages au Maroc pour les visiteurs venus de l'étranger. */}
              <Route path="/maroc" element={<MoroccoPage />} />
              {/* Sur demande (menu) : demandes de devis traitées par un conseiller, pas de réservation en ligne. */}
              <Route path="/demande/billet" element={<RequestPage key="flight" kind="flight" />} />
              <Route path="/demande/hotel" element={<RequestPage key="hotel" kind="hotel" />} />
              <Route path="/sur-mesure" element={<CustomTripPage />} />
              <Route path="/omra" element={<OmraPage />} />
              <Route path="/omra/reserver/:id" element={<OmraBookingPage />} />
              <Route path="/omra/:id" element={<OmraProgramPage />} />
              <Route path="/search" element={<SearchPage />} />
              {/* Page destination (SEO) : voyages organisés d'une destination du CMS. */}
              <Route path="/voyages-organises/:slug" element={<DestinationPage />} />
              <Route path="/profil" element={<ProfilePage />} />
              {/* Dossier client (lien sécurisé des e-mails, ou session du client) : offre, paiement, pièces. */}
              <Route path="/dossier/:id" element={<DossierPage />} />
              <Route path="/legal/:slug" element={<LegalPage />} />
              {/* Notifications push de ce navigateur (lien « Se désabonner » des notifications d'offres). */}
              <Route path="/notifications" element={<PushManagePage />} />
              <Route path="*" element={<NotFoundPage />} />
            </Route>

            {/* ── Back-office (authenticated) ─────────────────────────
                The guard belongs here, on the parent. It used to sit on two
                children only, which left /dashboard/home, /hotel, /ads, /mail
                and /settings — the CMS — reachable without a session. */}
            {/* Coque commune aux deux modes : la sidebar et la barre du haut ne se remontent pas quand
                on passe d'Admin (/dashboard) à la Console (/console). */}
            <Route
              element={
                <ProtectedRoute>
                  <HotelsProvider>
                    <Layout />
                  </HotelsProvider>
                </ProtectedRoute>
              }
            >
            {/* ── Mode Admin : la gestion d'Asfari Voyage ─────────────────── */}
            <Route path="/dashboard">
              <Route index element={<Navigate to="/dashboard/home" replace />} />
              <Route path="home" element={<AnalyticsDashboard sections={TABS_OF.adminHome} title="Aujourd'hui" />} />
              <Route path="analyse" element={<AnalyticsDashboard sections={TABS_OF.adminAnalyse} title="Trafic et conversion" setup={false} />} />
              <Route path="hotel" element={<RoleRoute roles={["admin", "agent"]}><HotelManager /></RoleRoute>} />
              <Route path="ads" element={<RoleRoute roles={["admin"]}><MetaAds /></RoleRoute>} />
              <Route path="planning" element={<PlanningPage />} />
              <Route path="echeancier" element={<ReceivablesPage />} />
              <Route path="pipeline" element={<PipelinePage />} />
              <Route path="relances" element={<FollowupsPage />} />
              <Route path="traveller/pays" element={<RoleRoute roles={["admin", "agent"]}><TravellerCountriesPage /></RoleRoute>} />
              <Route path="traveller/signalements" element={<RoleRoute roles={["admin", "agent"]}><TravellerReportsPage /></RoleRoute>} />
              <Route path="traveller/mapping" element={<RoleRoute roles={["admin", "agent"]}><SupplierMappingPage /></RoleRoute>} />
              <Route path="notifications" element={<NotificationsPage />} />
              {/* Campagnes push : images et pages du catalogue (TravelDataProvider). */}
              <Route
                path="push"
                element={
                  <RoleRoute roles={["admin", "agent"]}>
                    <TravelDataProvider>
                      <PushCampaignsPage />
                    </TravelDataProvider>
                  </RoleRoute>
                }
              />
              <Route
                path="seo"
                element={
                  <RoleRoute roles={["admin", "agent"]}>
                    <TabGate elsewhere={LEGACY.seo}>
                      <SeoPage only={TABS_OF.adminSeo} title="Propositions SEO" subtitle="Optimisations proposées par l'agent IA pour les pages du site, à valider par l'équipe." />
                    </TabGate>
                  </RoleRoute>
                }
              />
              {/* Réseaux : images et pages du catalogue (TravelDataProvider) pour l'éditeur de post. */}
              <Route
                path="reseaux"
                element={
                  <RoleRoute roles={["admin", "agent"]}>
                    <TabGate elsewhere={LEGACY.reseaux}>
                      <TravelDataProvider>
                        <SocialPage only={TABS_OF.adminReseaux} title="Publications" subtitle="Posts Facebook, Instagram, TikTok : préparation, validation, publication et mesure des visites et demandes qu'ils apportent." />
                      </TravelDataProvider>
                    </TabGate>
                  </RoleRoute>
                }
              />
              {/* WhatsApp et chat du site : boîte de réception, contacts, statistiques (admin + conseiller). */}
              <Route
                path="whatsapp"
                element={
                  <RoleRoute roles={["admin", "agent"]}>
                    <TabGate elsewhere={LEGACY.whatsapp}>
                      <WhatsAppPage only={TABS_OF.adminWhatsapp} setup={false} />
                    </TabGate>
                  </RoleRoute>
                }
              />
              <Route
                path="reservations"
                element={
                  <ReservationProvider>
                    <ClientsProvider>
                      <ReservationsManager />
                    </ClientsProvider>
                  </ReservationProvider>
                }
              />
              <Route
                path="clients"
                element={
                  <ReservationProvider>
                    <ClientsProvider>
                      <ClientsManager />
                    </ClientsProvider>
                  </ReservationProvider>
                }
              />

              <Route element={<RoleRoute roles={["admin", "agent"]}><CmsShell /></RoleRoute>}>
                <Route path="contenu" element={<TravelCMS only={TABS_OF.adminContenu} title="Contenu du site" />} />
                <Route path="packages" element={<PackagesManager />} />
                <Route path="omra" element={<OmraAdminPage />} />
              </Route>

              {/* Anciennes adresses, rangées dans la Console ou dans Marketing. */}
              <Route path="settings" element={<SettingsRedirect />} />
              <Route path="mail" element={<Moved to="/console/emails" />} />
              <Route path="equipe" element={<Moved to="/console/equipe" />} />
              <Route path="journal" element={<Moved to="/console/journal" />} />

              <Route path="*" element={<Navigate to="/dashboard/home" replace />} />
            </Route>

            {/* ── Mode Console : la configuration de la plateforme (gérant) ── */}
            <Route path="/console" element={<RoleRoute roles={["admin"]}><Outlet /></RoleRoute>}>
              <Route index element={<Navigate to="/console/mise-en-route" replace />} />
              <Route path="mise-en-route" element={<ConsoleSetupPage />} />
              <Route path="fournisseurs" element={<SuppliersConsolePage />} />
              <Route element={<CmsShell />}>
                <Route path="agence" element={<TravelCMS only={["agency"]} agencyTabs={TABS_OF.agencyMain} title="Fiche agence" subtitle="Coordonnées, lancement du site, mentions légales, CGV et chiffres affichés." />} />
                <Route path="reservation" element={<TravelCMS only={["agency"]} agencyTabs={TABS_OF.agencyBooking} title="Réservation et paiement" subtitle="Réservation en ligne, délais, paiement et relances, annulation, pièces des voyageurs." />} />
                <Route path="application" element={<TravelCMS only={["agency"]} agencyTabs={TABS_OF.agencyMobile} title="Application mobile" subtitle="Réglages de l'app des conseillers." />} />
                <Route path="envois-email" element={<TravelCMS only={["notifications"]} title="Envois d'e-mails" subtitle="Quels e-mails partent, à qui et quand." />} />
                <Route path="push" element={<TravelCMS only={["push"]} title="Notifications push" subtitle="Clés techniques des notifications du navigateur." />} />
                <Route path="ia" element={<TravelCMS only={["integrations"]} title="Clés et modèles d'IA" subtitle="Une seule place pour les clés : WhatsApp, Réseaux et SEO s'en servent." />} />
              </Route>
              <Route
                path="whatsapp"
                element={
                  <TabGate elsewhere={CONSOLE_ELSEWHERE.whatsapp}>
                    <WhatsAppPage only={TABS_OF.consoleWhatsapp} title="WhatsApp" subtitle="Connexion du numéro (Kapso ou WhatsApp Web), notifications du dossier, heures calmes, routage et modèles." />
                  </TabGate>
                }
              />
              <Route path="agent" element={<WhatsAppPage only={TABS_OF.consoleAgent} title="Agent WhatsApp et chat" subtitle="Modes par canal, garde-fous, heures d'ouverture, chat du site, FAQ validée, simulateur et journal." setup={false} />} />
              <Route
                path="emails"
                element={
                  <MailProvider>
                    <EmailManager />
                  </MailProvider>
                }
              />
              <Route
                path="reseaux"
                element={
                  <TabGate elsewhere={CONSOLE_ELSEWHERE.reseaux}>
                    <TravelDataProvider>
                      <SocialPage only={TABS_OF.consoleReseaux} title="Réseaux sociaux" subtitle="Connexions des comptes (Meta, Postiz, TikTok) et plan de publication de l'agent." />
                    </TravelDataProvider>
                  </TabGate>
                }
              />
              <Route
                path="referencement"
                element={
                  <TabGate elsewhere={CONSOLE_ELSEWHERE.referencement}>
                    <SeoPage only={TABS_OF.consoleSeo} title="Référencement" subtitle="Titres et descriptions des pages publiques, sitemap, Search Console et IndexNow." />
                  </TabGate>
                }
              />
              <Route path="equipe" element={<TeamPage />} />
              <Route path="journal" element={<AuditPage />} />
              <Route path="*" element={<Navigate to="/console/mise-en-route" replace />} />
            </Route>
            </Route>
          </Routes>
          </Suspense>
        </LocaleProvider>
      </BrowserRouter>
      </FavoritesProvider>
    </AuthProvider>
  );
}

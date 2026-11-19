// Squelettes du site public : gabarits calqués sur les pages réelles
// (marketing.css, booking.css) — en-tête fixe, haut de page, grille de
// voyages, fiche voyage, profil, dossier, réservation.
//
// • <SitePageSkeleton variant> : page entière (en-tête compris), pour le
//   démarrage de l'application et les pages encore en téléchargement.
// • <SiteTripSkeleton>, <SiteGridSkeleton>… : contenu seul, à placer dans le
//   <main> d'une page qui affiche déjà son vrai <Header />.
// Le libellé annoncé (« Chargement… » dans la langue du visiteur) est passé
// par la page : t("loading").
import { Skeleton, SkeletonLines, SkeletonRegion } from "./Skeleton";

const DEFAULT_LABEL = "Chargement…";
const range = (n) => Array.from({ length: n }, (_, i) => i);

function HeaderShape() {
  return (
    <div className="sk-site-head">
      <div className="mk-wrap sk-site-head-in">
        <Skeleton variant="block" width={60} height={44} radius={8} />
        <span className="sk-site-head-nav">
          {[84, 64, 72, 58, 66].map((w, i) => <Skeleton key={i} width={w} height={12} />)}
        </span>
        <span className="sk-site-head-end">
          <Skeleton variant="pill" width={40} height={32} />
          <Skeleton variant="pill" width={110} height={36} />
        </span>
      </div>
    </div>
  );
}

function IntroShape() {
  return (
    <div className="mk-wrap sk-site-intro">
      <Skeleton width={120} height={12} />
      <Skeleton width="min(560px, 88%)" height="clamp(30px, 5vw, 52px)" radius={8} />
      <Skeleton width="min(380px, 64%)" height="clamp(30px, 5vw, 52px)" radius={8} />
      <Skeleton width="min(520px, 92%)" height={14} style={{ marginTop: 6 }} />
    </div>
  );
}

function GridCardShape() {
  return (
    <div className="sk-site-gcard">
      <Skeleton variant="block" className="sk-site-fig" />
      <Skeleton width="78%" height={18} />
      <Skeleton width="52%" height={12} />
      <div className="sk-site-gcard-foot">
        <Skeleton width="38%" height={20} />
        <Skeleton variant="circle" width={32} />
      </div>
    </div>
  );
}

function ListCardShape() {
  return (
    <div className="sk-site-lcard">
      <Skeleton variant="block" className="sk-site-fig" />
      <div className="sk-site-lcard-body">
        <Skeleton width={110} height={12} />
        <Skeleton width="70%" height={24} radius={8} />
        <SkeletonLines lines={2} />
        <Skeleton width="34%" height={20} style={{ marginTop: 6 }} />
      </div>
    </div>
  );
}

export function GridShape({ count = 6, view = "grid" }) {
  if (view === "list") return <div className="sk-site-list">{range(count).map((i) => <ListCardShape key={i} />)}</div>;
  return <div className="sk-site-grid">{range(count).map((i) => <GridCardShape key={i} />)}</div>;
}

function TripShape() {
  return (
    <>
      <section className="sk-site-trip-top">
        <div className="mk-wrap">
          <div className="sk-site-crumb">
            <Skeleton width={56} height={12} />
            <Skeleton width={64} height={12} />
            <Skeleton width={140} height={12} />
          </div>
          <div className="sk-site-mosaic">
            {range(5).map((i) => <Skeleton key={i} variant="block" />)}
          </div>
        </div>
      </section>
      <div className="mk-wrap sk-site-trip-head">
        <Skeleton width={160} height={12} />
        <Skeleton width="min(620px, 90%)" height="clamp(34px, 5.4vw, 60px)" radius={8} />
        <Skeleton width="min(420px, 70%)" height={16} />
        <div className="sk-site-specs">
          {range(4).map((i) => (
            <span key={i} className="sk-site-spec">
              <Skeleton width={64} height={10} />
              <Skeleton width={84} height={18} />
            </span>
          ))}
        </div>
      </div>
      <div className="mk-wrap sk-site-trip-body">
        <div>
          <SkeletonLines lines={5} height={13} gap={12} />
          <div className="sk-site-formulas">
            {range(3).map((i) => (
              <div key={i} className="sk-site-card">
                <Skeleton variant="block" height={120} radius={10} />
                <Skeleton width="70%" height={16} />
                <Skeleton width="45%" height={12} />
                <Skeleton width="40%" height={20} />
              </div>
            ))}
          </div>
        </div>
        <aside className="sk-site-card">
          <Skeleton width={90} height={12} />
          <Skeleton width="60%" height={30} radius={8} />
          <Skeleton variant="block" height={44} radius={10} />
          <Skeleton variant="block" height={44} radius={10} />
          <Skeleton variant="pill" width="100%" height={48} />
        </aside>
      </div>
    </>
  );
}

function ReservationCardShape() {
  return (
    <div className="sk-site-card">
      <div className="sk-site-idrow">
        <Skeleton variant="block" width={96} height={72} radius={10} />
        <span style={{ flex: 1, display: "flex", flexDirection: "column", gap: 10 }}>
          <Skeleton width="60%" height={18} />
          <Skeleton width="40%" height={12} />
        </span>
      </div>
      <SkeletonLines lines={2} />
    </div>
  );
}

/** Espace client : onglets à gauche, réservations à droite. */
export function ProfileShape() {
  return (
    <div className="sk-site-pf">
      <div className="sk-site-pf-side">
        <div className="sk-site-idrow" style={{ marginBottom: 8 }}>
          <Skeleton variant="circle" width={44} />
          <span style={{ flex: 1, display: "flex", flexDirection: "column", gap: 8 }}>
            <Skeleton width="70%" height={14} />
            <Skeleton width="90%" height={11} />
          </span>
        </div>
        {range(5).map((i) => <Skeleton key={i} variant="block" height={40} radius={8} />)}
      </div>
      <div className="sk-site-stack">
        <ReservationCardShape />
        <ReservationCardShape />
      </div>
    </div>
  );
}

/** Dossier client : frise des étapes puis panneaux (offre, montants, séjour). */
function DossierShape() {
  return (
    <div className="sk-site-stack">
      <div className="sk-site-timeline">{range(6).map((i) => <Skeleton key={i} height={4} radius={4} />)}</div>
      {[3, 4, 2].map((lines, i) => (
        <div key={i} className="sk-site-card" style={{ borderRadius: 16, padding: 20 }}>
          <Skeleton width="44%" height={22} radius={8} />
          <SkeletonLines lines={lines} />
        </div>
      ))}
    </div>
  );
}

/** Parcours de réservation : retour, titre + étapes, formulaire et récapitulatif. */
function BookingShape() {
  return (
    <div className="mk-wrap sk-site-bk">
      <Skeleton width={120} height={12} style={{ marginBottom: 18 }} />
      <div className="sk-site-bk-head">
        <span style={{ display: "flex", flexDirection: "column", gap: 12, flex: "1 1 320px" }}>
          <Skeleton width={110} height={12} />
          <Skeleton width="min(480px, 90%)" height="clamp(30px, 4.6vw, 48px)" radius={8} />
        </span>
        <span style={{ display: "flex", gap: 18 }}>
          {range(3).map((i) => <Skeleton key={i} width={72} height={12} />)}
        </span>
      </div>
      <div className="sk-site-bk-grid">
        <div className="sk-site-stack" style={{ gap: 32 }}>
          {[160, 220].map((h, i) => (
            <div key={i} className="sk-site-stack" style={{ gap: 12 }}>
              <Skeleton width={180} height={20} radius={8} />
              <Skeleton width="70%" height={12} />
              <Skeleton variant="block" height={h} radius={14} />
            </div>
          ))}
        </div>
        <aside className="sk-site-card">
          <Skeleton variant="block" height={140} radius={10} />
          <Skeleton width="70%" height={16} />
          <SkeletonLines lines={3} />
          <Skeleton variant="pill" width="100%" height={48} />
        </aside>
      </div>
    </div>
  );
}

const PAGE_SHAPES = {
  page: () => (
    <>
      <IntroShape />
      <div className="mk-wrap sk-site-body"><GridShape count={6} /></div>
    </>
  ),
  grid: () => (
    <>
      <IntroShape />
      <div className="mk-wrap sk-site-body"><GridShape count={9} /></div>
    </>
  ),
  trip: TripShape,
  profile: () => (
    <>
      <Skeleton variant="block" height="clamp(300px, 44svh, 430px)" radius={0} />
      <div className="mk-wrap"><ProfileShape /></div>
    </>
  ),
  dossier: () => (
    <div className="mk-wrap sk-site-bk" style={{ maxWidth: 860 }}>
      <div className="sk-site-bk-head">
        <span style={{ display: "flex", flexDirection: "column", gap: 12, flex: "1 1 320px" }}>
          <Skeleton width={110} height={12} />
          <Skeleton width="min(480px, 90%)" height="clamp(30px, 4.6vw, 48px)" radius={8} />
        </span>
      </div>
      <DossierShape />
    </div>
  ),
  booking: BookingShape,
};

/**
 * Page publique entière (en-tête fixe compris) : démarrage, page en cours de
 * téléchargement, vérification de la session.
 * variant : "page" | "grid" | "trip" | "profile" | "dossier" | "booking"
 */
export function SitePageSkeleton({ variant = "page", label = DEFAULT_LABEL }) {
  const Shape = PAGE_SHAPES[variant] || PAGE_SHAPES.page;
  return (
    <SkeletonRegion tone="site" label={label} className="mk sk-site-page">
      <HeaderShape />
      <Shape />
    </SkeletonRegion>
  );
}

/** Fiche voyage (sous le vrai en-tête) : mosaïque, titre, infos, formules. */
export function SiteTripSkeleton({ label = DEFAULT_LABEL }) {
  return <SkeletonRegion tone="site" label={label}><TripShape /></SkeletonRegion>;
}

/** Résultats / cartes de voyages. view : "grid" | "list" */
export function SiteGridSkeleton({ label = DEFAULT_LABEL, count = 6, view = "grid" }) {
  return <SkeletonRegion tone="site" label={label}><GridShape count={count} view={view} /></SkeletonRegion>;
}

/** Haut de page + grille (page destination, résultats). */
export function SiteListingSkeleton({ label = DEFAULT_LABEL }) {
  const Shape = PAGE_SHAPES.page;
  return <SkeletonRegion tone="site" label={label}><Shape /></SkeletonRegion>;
}

/** Espace client (onglets + réservations), dans la page profil. */
export function SiteProfileSkeleton({ label = DEFAULT_LABEL }) {
  return <SkeletonRegion tone="site" label={label}><ProfileShape /></SkeletonRegion>;
}

/** Liste de réservations du profil. */
export function SiteReservationsSkeleton({ label = DEFAULT_LABEL, count = 2 }) {
  return (
    <SkeletonRegion tone="site" label={label}>
      <div className="sk-site-stack">{range(count).map((i) => <ReservationCardShape key={i} />)}</div>
    </SkeletonRegion>
  );
}

/** Contenu du dossier client (sous son en-tête). */
export function SiteDossierSkeleton({ label = DEFAULT_LABEL }) {
  return <SkeletonRegion tone="site" label={label}><DossierShape /></SkeletonRegion>;
}

/** Parcours de réservation (sous le vrai en-tête). */
export function SiteBookingSkeleton({ label = DEFAULT_LABEL }) {
  return <SkeletonRegion tone="site" label={label}><BookingShape /></SkeletonRegion>;
}

/** Connexion de l'équipe (/login, /auth/*) : visuel à gauche, formulaire à droite (.mk-login). */
export function SiteAuthSkeleton({ label = DEFAULT_LABEL }) {
  return (
    <SkeletonRegion tone="site" label={label} className="mk">
      <div className="mk-login">
        <div className="mk-login-scene"><Skeleton variant="block" height="100%" radius={0} style={{ position: "absolute", inset: 0 }} /></div>
        <div className="mk-login-sheet">
          <div className="mk-login-in" style={{ gap: 16 }}>
            <Skeleton width={220} height={12} />
            <Skeleton width="min(360px, 90%)" height={44} radius={8} />
            <Skeleton width="min(300px, 80%)" height={13} />
            <Skeleton variant="block" height={48} radius={10} style={{ marginTop: 18 }} />
            <Skeleton variant="block" height={48} radius={10} />
            <Skeleton variant="pill" width="100%" height={50} />
          </div>
        </div>
      </div>
    </SkeletonRegion>
  );
}

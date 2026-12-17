import { useEffect, useMemo, useRef, useState } from "react";
import { useLocation, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { usePackages } from "../context/PackageViewerContext";
import { useEvents } from "../context/EventsContext";
import { useLocale } from "./i18n";
import { isChapterSection, sectionGroups, travelDocuments } from "./packageChapters";
import { travelersLabel } from "./travelersLabel";
import Header from "./Header";
import { Footer } from "./Sections";
import { Reveal, Arrow, FavoriteButton } from "./ui";
import WhatsAppButton from "./WhatsAppButton";
import { useAgency } from "../services/useAgency";
import { getAvailability } from "../services/operations";
import { cancellationLines, trustBadgesOf, whatsappLink } from "../services/agency";
import { departureEndIso, departureMonthsLabel, upcomingDepartures } from "./dates";
import { dayLabel } from "./homeData";
import DepartureCard, { DepartureMonths } from "./DepartureCard";
import DatesDialog from "./DatesDialog";
import Icon from "../icons/Icon";
import { hasIcon } from "../icons/iconUtils";
import GeoMap from "./GeoMap";
import { resolvePlace } from "./geo";
import { packageFromDoc } from "./packageDoc";
import { mandatoryFees, optionalActivities, sectionFeePrice } from "./packageOptions";
import { tripBookingPath } from "./booking/prefill";
import { toIsoDay } from "../services/bookingLogic";
import { usePageMeta } from "./usePageMeta";
import { breadcrumbJsonLd, packageJsonLd, packagePath, packageSeo } from "./seo";
import { customIntro, destinationPageForPackage, seoFaq, useSeoPages, withSeo } from "../services/seoPages";
import { faqJsonLd, introParagraphs, packageDestinationId } from "./destinations";
import FaqSection from "./FaqSection";
import PushOptIn from "./PushOptIn";
import { destinationInterest } from "../services/pushOffer";
import db, { Collections } from "../services/database";
import { catalogHotelIds, hotelCards } from "./packageHotels";
import { hasTariffs, isWithoutTariff, soldPackage } from "../services/tariffPeriods";
import { tripNightsOf } from "../services/formules";
import { SiteTripSkeleton } from "../components/skeleton/SiteSkeletons";
import HotelCover from "./HotelGallery";

import MediaImg from "./MediaImg";
import RelatedTrips from "./RelatedTrips";
import "./marketing.css";

const parsePrice = (str) => parseFloat(String(str ?? "0").replace(/\s/g, "").replace(",", ".")) || 0;

/* The package's long description is clamped to a hard maximum of 32 words in
   the reading column; the full text lives in the modal below. */
const DESC_WORD_CAP = 32;
const clampWords = (text, cap = DESC_WORD_CAP) => {
  const words = String(text).trim().split(/\s+/).filter(Boolean);
  return words.length > cap
    ? { text: `${words.slice(0, cap).join(" ")}…`, truncated: true }
    : { text: words.join(" "), truncated: false };
};

/* ─── Route timeline leg — a dotted travel route meandering between days.
   Desktop path swings toward the plate side (the line dives behind the
   photo); mobile path hugs the leading edge. RTL mirrors both. ─────────── */
function LegPath({ flip, rtl }) {
  const dir = (flip ? -1 : 1) * (rtl ? -1 : 1);
  const bx = 50 + dir * 30;
  const mb = rtl ? 94 : 6;
  const ms = mb + (rtl ? -7 : 7);
  const dDesk = `M 50 0 C 50 22, ${bx} 30, ${bx} 50 C ${bx} 72, 50 80, 50 100`;
  const dMob = `M ${mb} 0 C ${mb} 26, ${ms} 34, ${ms} 50 C ${ms} 72, ${mb} 80, ${mb} 100`;
  return (
    <svg className="mk-pk-leg-svg" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
      <path className="mk-pk-leg-track is-desk" d={dDesk} pathLength="100" vectorEffect="non-scaling-stroke" />
      <path className="mk-pk-leg-dash is-desk" d={dDesk} pathLength="100" vectorEffect="non-scaling-stroke" />
      <path className="mk-pk-leg-track is-mob" d={dMob} pathLength="100" vectorEffect="non-scaling-stroke" />
      <path className="mk-pk-leg-dash is-mob" d={dMob} pathLength="100" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

/* ─── Lightbox ───────────────────────────────────────────────────────────── */
function Lightbox({ images, index, onClose, onMove }) {
  useEffect(() => {
    const onKey = (e) => {
      if (e.key === "Escape") onClose();
      if (e.key === "ArrowRight") onMove(1);
      if (e.key === "ArrowLeft") onMove(-1);
    };
    window.addEventListener("keydown", onKey);
    document.body.style.overflow = "hidden";
    return () => { window.removeEventListener("keydown", onKey); document.body.style.overflow = ""; };
  }, [onClose, onMove]);
  return (
    <div className="mk-pk-lightbox" onClick={onClose}>
      <img src={images[index]} alt="" onClick={(e) => e.stopPropagation()} />
      <button className="mk-pk-lb-close" onClick={onClose} aria-label="✕">✕</button>
      {images.length > 1 && (
        <>
          <button className="mk-pk-lb-nav mk-pk-lb-prev" onClick={(e) => { e.stopPropagation(); onMove(-1); }}>
            <span style={{ transform: "scaleX(-1)", display: "flex" }}><Arrow /></span>
          </button>
          <button className="mk-pk-lb-nav mk-pk-lb-next" onClick={(e) => { e.stopPropagation(); onMove(1); }}>
            <Arrow />
          </button>
        </>
      )}
      <span className="mk-pk-lb-count">{index + 1} / {images.length}</span>
    </div>
  );
}

/* ─── Description modal — same overlay contract as Lightbox / BookingFlow:
   overlay click, ✕, Escape, and a body scroll-lock while open. ──────────── */
function DescModal({ title, text, closeLabel, onClose }) {
  useEffect(() => {
    const onKey = (e) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    document.body.style.overflow = "hidden";
    return () => { window.removeEventListener("keydown", onKey); document.body.style.overflow = ""; };
  }, [onClose]);
  return (
    <div className="mk-pk-desc-overlay" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="mk-pk-desc-panel" role="dialog" aria-modal="true" aria-label={title}>
        <div className="mk-pk-desc-head">
          <h3>{title}</h3>
          <button className="mk-pk-desc-close" onClick={onClose} aria-label={closeLabel}>✕</button>
        </div>
        <p className="mk-pk-desc-full">{text}</p>
      </div>
    </div>
  );
}

/**
 * Chapitre « Formules & hôtels » (fiche des prix par hôtel) : masqué pour le
 * moment, dans la page et dans la barre d'onglets ; les numéros des chapitres
 * suivants se décalent d'eux-mêmes. Remettre à true pour le réafficher.
 */
const SHOW_HOTELS_CHAPTER = false;

/* ─── Onglets des chapitres (barre collante) ───────────────────────────────
   Garde lui-même le chapitre visible : en changer pendant le défilement ne
   ré-affiche que cette barre, plus toute la fiche (défilement fluide). */
function ChapterTabs({ chapters, label, onGo }) {
  const [active, setActive] = useState(null);
  const [edges, setEdges] = useState({ start: false, end: false });
  const navRef = useRef(null);
  const ids = chapters.map((c) => c.id).join(",");
  // Onglets cachés à gauche / à droite (mobile) : fondu sur le bord concerné.
  const measure = () => {
    const nav = navRef.current;
    if (!nav) return;
    const max = nav.scrollWidth - nav.clientWidth;
    const pos = Math.abs(nav.scrollLeft);
    const next = { start: pos > 4, end: max - pos > 4 };
    setEdges((e) => (e.start === next.start && e.end === next.end ? e : next));
  };
  useEffect(() => {
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, [ids]);
  // L'onglet du chapitre lu reste visible dans la barre : elle défile d'elle-même (pas la page).
  useEffect(() => {
    const nav = navRef.current;
    const a = nav?.querySelector("a.is-active");
    if (!nav || !a) return;
    const nr = nav.getBoundingClientRect();
    const ar = a.getBoundingClientRect();
    if (ar.left >= nr.left + 24 && ar.right <= nr.right - 24) return;
    nav.scrollTo({ left: nav.scrollLeft + (ar.left - nr.left) - (nr.width - ar.width) / 2, behavior: "smooth" });
  }, [active]);
  useEffect(() => {
    const els = [...document.querySelectorAll("[data-chapter]")];
    if (!els.length) return undefined;
    const io = new IntersectionObserver(
      (entries) => entries.forEach((e) => { if (e.isIntersecting) setActive(e.target.id); }),
      { rootMargin: "-30% 0px -60% 0px" }
    );
    els.forEach((el) => io.observe(el));
    return () => io.disconnect();
  }, [ids]);
  const go = (id) => {
    onGo?.(id);
    document.getElementById(id)?.scrollIntoView({ behavior: "smooth" });
  };
  return (
    <nav ref={navRef} className={`mk-pk-tabs${edges.start ? " has-start" : ""}${edges.end ? " has-end" : ""}`} aria-label={label} onScroll={measure}>
      {chapters.map((c) => (
        <a
          key={c.id}
          href={`#${c.id}`}
          className={active === c.id ? "is-active" : ""}
          aria-current={active === c.id ? "true" : undefined}
          onClick={(e) => { e.preventDefault(); go(c.id); }}
        >
          {c.label}
        </a>
      ))}
    </nav>
  );
}

/* ─── Chapter header ─────────────────────────────────────────────────────── */
function ChapHead({ title, badge, action = null }) {
  return (
    <header className="mk-ch-head">
      <h2>
        {title}
        {badge && <span className="mk-sr-chip mk-sr-chip--accent">{badge}</span>}
      </h2>
      {action}
    </header>
  );
}

/* Chevron du programme replié (vers le bas = fermé). */
function Chevron({ open }) {
  return (
    <svg className={`mk-pk-chev${open ? " is-open" : ""}`} width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">
      <path d="M4.5 7 9 11.5 13.5 7" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/* ─── Page ───────────────────────────────────────────────────────────────── */
/* previewDoc: when set (dashboard editor preview), the page renders that
   document instead of fetching, drops Header/Footer, and the booking flow
   refuses to submit. */
export default function PackagePage({ previewDoc = null }) {
  const preview = !!previewDoc;
  const { fetchById, selectedPkg, loading } = usePackages();
  const { t, locale, isRTL } = useLocale();
  const { trackPackageView, trackReserve } = useEvents();

  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const params = useParams();
  const location = useLocation();
  // /voyages/<id>/<slug> (canonique) ou l'ancienne /packages/view?pkgId=<id>
  const pkgId = params.id || searchParams.get("pkgId");
  const [lb, setLb] = useState(null);
  const [descModal, setDescModal] = useState(null); // {title, text} | null
  const [catTab, setCatTab] = useState(0);
  // Programme replié en entier par défaut (titre + chevron à droite) ; l'onglet « Programme » le déplie.
  const [daysOpen, setDaysOpen] = useState(false);
  // Carte de réservation : départ et voyageurs choisis avant d'ouvrir la page de réservation.
  const [selDate, setSelDate] = useState(null);
  const [datesOpen, setDatesOpen] = useState(false); // fenêtre « Choisir une autre date »
  const openerRef = useRef(null);
  const [selPax, setSelPax] = useState(2);
  const [selKids, setSelKids] = useState(0);
  const nf = new Intl.NumberFormat(locale === "ar" ? "ar-MA" : "fr-MA");

  useEffect(() => {
    if (preview) return;
    if (pkgId) fetchById(pkgId).catch(() => {});
    window.scrollTo(0, 0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pkgId]);

  const doc = previewDoc || selectedPkg;
  const pkg = useMemo(() => packageFromDoc(doc, locale), [doc, locale]);

  // Une seule URL par voyage : l'ancienne adresse et un slug périmé sont
  // remplacés par /voyages/<id>/<slug> (contexte de réservation conservé).
  // Les liens d'aperçu de l'équipe (?mode=admin) restent tels quels.
  const canonicalPath = doc && !preview ? packagePath(doc.$id, doc.title) : null;
  useEffect(() => {
    if (!canonicalPath || searchParams.get("mode") || location.pathname === canonicalPath) return;
    const qs = new URLSearchParams(searchParams);
    qs.delete("pkgId");
    const q = qs.toString();
    navigate(`${canonicalPath}${q ? `?${q}` : ""}${location.hash}`, { replace: true });
  }, [canonicalPath, location.pathname, location.hash, searchParams, navigate]);

  // Fires once per package (not per locale switch) — keyed on $id only.
  useEffect(() => {
    if (preview || !pkg?.$id) return;
    trackPackageView({ targetId: pkg.$id, label: pkg.title || pkg.destination, page: window.location.pathname });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [preview, pkg?.$id]);

  const images = useMemo(() => {
    if (!pkg) return [];
    const list = [pkg.heroBg, ...(pkg.gallery || []).map((g) => g.url)].filter(Boolean);
    return [...new Set(list)];
  }, [pkg]);

  // Hôtels du catalogue liés aux formules : photos (galerie de la fiche hôtel), étoiles, ville des cartes.
  const [hotelDocs, setHotelDocs] = useState({});
  const hotelIdsKey = catalogHotelIds(pkg?.hotelCategories).join(",");
  useEffect(() => {
    if (!hotelIdsKey) return;
    let alive = true;
    Promise.allSettled(hotelIdsKey.split(",").map((id) => db.get(Collections.HOTELS, id))).then((results) => {
      if (!alive) return;
      const map = {};
      for (const r of results) if (r.status === "fulfilled" && r.value?.$id) map[r.value.$id] = r.value;
      setHotelDocs(map);
    });
    return () => { alive = false; };
  }, [hotelIdsKey]);

  // route timeline — a compass marker travels the dotted route as you scroll
  const routeRef = useRef(null);
  const markerRef = useRef(null);
  useEffect(() => {
    const route = routeRef.current;
    const marker = markerRef.current;
    if (!route || !marker) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    if (route.closest(".mk--flat")) return;
    const legs = Array.from(route.querySelectorAll(".mk-pk-leg"));
    if (!legs.length) return;

    // Défilement fluide : les positions des jours (relatives à la route) sont
    // mesurées une fois, puis seulement quand leur taille change (images
    // chargées, largeur d'écran). Pendant le défilement : une seule lecture
    // (le haut de la route) par image, et l'animation s'arrête dès que le
    // repère est arrivé — plus de boucle permanente ni de mesure à chaque
    // événement de défilement de la page.
    let paths = [];
    let lens = [];
    let boxes = [];
    const measure = () => {
      const desk = window.matchMedia("(min-width: 760px)").matches;
      paths = legs.map((l) => l.querySelector(desk ? ".mk-pk-leg-track.is-desk" : ".mk-pk-leg-track.is-mob"));
      lens = paths.map((p) => p.getTotalLength());
      const rr = route.getBoundingClientRect();
      boxes = legs.map((l) => {
        const r = l.getBoundingClientRect();
        return { top: r.top - rr.top, left: r.left - rr.left, width: r.width, height: r.height };
      });
    };

    const pos = { x: 0, y: 0, cx: 0, cy: 0 };
    const calc = () => {
      const anchor = window.innerHeight * 0.42 - route.getBoundingClientRect().top;
      let li = 0;
      let p = 0;
      for (let i = 0; i < boxes.length; i++) {
        if (anchor >= boxes[i].top) { li = i; p = Math.min(1, (anchor - boxes[i].top) / boxes[i].height); }
      }
      const b = boxes[li];
      const pt = paths[li].getPointAtLength(p * lens[li]);
      pos.x = b.left + (pt.x / 100) * b.width;
      pos.y = b.top + (pt.y / 100) * b.height;
    };
    const place = () => {
      marker.style.transform = `translate3d(${pos.cx}px, ${pos.cy}px, 0) translate(-50%, -50%)`;
    };
    measure();
    calc();
    pos.cx = pos.x;
    pos.cy = pos.y;
    place();

    let raf = 0;
    let near = true;
    const step = () => {
      raf = 0;
      calc(); // lecture d'abord, écriture ensuite : pas de recalcul forcé
      pos.cx += (pos.x - pos.cx) * 0.18;
      pos.cy += (pos.y - pos.cy) * 0.18;
      const done = Math.abs(pos.x - pos.cx) < 0.4 && Math.abs(pos.y - pos.cy) < 0.4;
      if (done) { pos.cx = pos.x; pos.cy = pos.y; }
      place();
      if (!done) raf = requestAnimationFrame(step);
    };
    const kick = () => { if (near && !raf) raf = requestAnimationFrame(step); };

    // Seulement quand la route est à l'écran (ou presque).
    const io = new IntersectionObserver(([e]) => { near = e.isIntersecting; kick(); }, { rootMargin: "300px 0px" });
    io.observe(route);
    // Tailles des jours : re-mesure quand une image se charge ou que la largeur change.
    let measureRaf = 0;
    const remeasure = () => {
      cancelAnimationFrame(measureRaf);
      measureRaf = requestAnimationFrame(() => { measure(); kick(); });
    };
    const ro = new ResizeObserver(remeasure);
    legs.forEach((l) => ro.observe(l));
    window.addEventListener("scroll", kick, { passive: true });
    window.addEventListener("resize", remeasure);
    marker.style.opacity = "1";
    return () => {
      cancelAnimationFrame(raf);
      cancelAnimationFrame(measureRaf);
      io.disconnect();
      ro.disconnect();
      window.removeEventListener("scroll", kick);
      window.removeEventListener("resize", remeasure);
    };
  }, [pkg]);

  const dates = useMemo(() => upcomingDepartures(pkg?.departureDates), [pkg]);
  const agency = useAgency();

  // Places restantes / supplément / garanti par départ (agrégats publics, sans donnée client).
  const [availability, setAvailability] = useState([]);
  const availId = preview ? null : doc?.$id;
  useEffect(() => {
    if (!availId) return;
    let alive = true;
    getAvailability(availId).then((a) => alive && setAvailability(a.departures)).catch(() => {});
    return () => {
      alive = false;
    };
  }, [availId]);
  const availOf = (d) => availability.find((a) => a.from === d.from && (!d.to || a.to === d.to)) || null;

  const seo = useMemo(() => (doc && !preview ? packageSeo(doc) : null), [doc, preview]);
  // SEO géré depuis le dashboard (API) + page destination du voyage (maillage interne).
  const seoPages = useSeoPages();
  const seoPage = (seo && seoPages?.byKey.get(`package:${seo.id}`)) || null;
  const destPage = preview ? null : destinationPageForPackage(seoPages, doc);
  // FAQ gérée depuis le dashboard : affichée en bas de fiche ET décrite en FAQPage (jamais l'un sans l'autre).
  const faq = useMemo(() => seoFaq(seoPage), [seoPage]);
  const jsonLd = useMemo(() => {
    if (!seo) return null;
    const deps = availability.filter((a) => a.start).map((a) => ({ start: a.start, closed: a.closed, price: seo.price + (Number(a.supplement) || 0) }));
    const crumbs = [["Accueil", "/"], ["Voyages", "/search"], ...(destPage ? [[destPage.label, destPage.path]] : []), [seo.title, seo.path]];
    return [packageJsonLd(seo, deps), breadcrumbJsonLd(crumbs), faqJsonLd(faq)].filter(Boolean);
  }, [seo, availability, destPage, faq]);
  // Voyage retiré ou inexistant (l'API ne renvoie que les voyages publiés) : jamais indexé.
  const notFound = !pkg && !loading;
  usePageMeta(...withSeo(notFound ? null : seoPage, notFound ? t("pk_notfound") : pkg?.title || pkg?.destination, seo?.description, {
    path: seo?.path,
    image: seo?.image,
    jsonLd,
    noindex: notFound || preview || !!searchParams.get("mode"),
  }));
  const cancellation = useMemo(() => cancellationLines(pkg?.cancellationPolicy?.length ? pkg.cancellationPolicy : agency.cancellationPolicy), [pkg, agency]);
  const cats = pkg?.hotelCategories || [];
  const place = useMemo(
    () => (pkg ? resolvePlace(pkg.destination, pkg.destinationAccent, pkg.title, pkg.country) : null),
    [pkg]
  );

  const chapters = useMemo(() => {
    if (!pkg) return [];
    const list = [];
    // Ordre fixé par le gérant (30/11) : Programme, Offre comprend, Activités &
    // Sorties, Dates de départ, Documents de voyage, Conditions & garanties,
    // Localisation — même ordre que les sections de la page.
    if ((pkg.days || []).length) list.push({ id: "ch-days", label: t("pk_days") }); // « Programme », comme les autres chapitres (pas le titre saisi au Catalogue)
    const groups = sectionGroups(pkg.sections);
    groups.included.forEach(({ section: s, index: i }) => list.push({ id: `ch-s${i}`, label: s.title }));
    if (groups.activities.length || optionalActivities(pkg).length) list.push({ id: "ch-activities", label: t("pk_activities") });
    if (SHOW_HOTELS_CHAPTER && cats.length) list.push({ id: "ch-hotels", label: t("pk_formules") });
    if (dates.length) list.push({ id: "ch-dates", label: t("pk_dates") });
    const docsInfo = travelDocuments(pkg, agency);
    if (docsInfo.docs.length || docsInfo.notes.length) list.push({ id: "ch-docs", label: t("pk_docs") });
    list.push({ id: "ch-terms", label: t("pk_terms") });
    if (place) list.push({ id: "ch-map", label: t("pk_map") });
    // La galerie est en haut de fiche (mosaïque + visionneuse) : pas de chapitre.
    return list;

  }, [pkg, cats.length, dates.length, place, t, agency]);

  /* Chapitre visible (onglets) : géré par <ChapterTabs>. */

  // Date ISO d'un départ « JJ/MM » : celle résolue par l'API, sinon la prochaine occurrence.
  const isoOf = (d) => (d ? availOf(d)?.start || toIsoDay(d.when) : "");
  // Page de réservation : départ et voyageurs déjà choisis, elle s'ouvre sur les hôtels disponibles.
  const openBooking = (dateIdx = null, opts = {}) => {
    // Aperçu de l'éditeur : pas de réservation possible (le voyage n'est pas encore publié).
    if (preview) return;
    trackReserve({ targetId: pkg.$id, label: pkg.title || pkg.destination, page: window.location.pathname });
    const wanted = searchParams.get("date");
    navigate(tripBookingPath(pkg.$id, {
      date: dateIdx !== null && dates[dateIdx] ? isoOf(dates[dateIdx]) : wanted || "",
      adults: opts.adults ?? searchParams.get("adults"),
      children: opts.children,
      hotelId: opts.hotelId,
    }));
  };

  const flat = new URLSearchParams(window.location.search).has("flat");

  if (!pkg && !loading) {
    return (
      <div className="mk">
        <Header />
        <main className="mk-wrap mk-page-head" style={{ paddingBottom: 120 }}>
          <h1 className="mk-h2">{t("pk_notfound")}</h1>
        </main>
        <Footer />
      </div>
    );
  }
  if (!pkg) {
    return (
      <div className="mk">
        <Header />
        <main><SiteTripSkeleton label={t("loading")} /></main>
      </div>
    );
  }

  const priceFrom = pkg.basePrice || parsePrice(cats[0]?.basePrice);
  // Frais obligatoires (section Visa avec un prix) : annoncés sous le prix « dès », qui reste celui de la brochure.
  const fees = mandatoryFees(pkg);
  const feeNotes = fees.map((f) => t("pk_fee_note").replace("{price}", nf.format(f.price)).replace("{label}", f.label));
  // Badge d'une section : calculé depuis son prix (« 600 DH / pers. · Obligatoire »), sinon le texte saisi.
  const badgeOf = (s) => {
    const fee = sectionFeePrice(s);
    return fee > 0 ? `${nf.format(fee)} DH ${t("pk_option_per_pax")}${s.mandatory === true ? ` · ${t("pk_option_mandatory")}` : ""}` : s.badge;
  };
  const travelDocs = travelDocuments(pkg, agency);

  /* The package's long description. `description` is the editor's dedicated
     long-text field; older documents only carry the hero `tagline` /
     `subtitleItalic`, which is exactly the text the hero used to print. */
  const descFull = String(pkg.description || pkg.tagline || pkg.subtitleItalic || "").trim();
  const desc = descFull ? clampWords(descFull) : null;

  // Période : les mois des prochains départs (« Décembre 2026 · Janvier 2027 »), pas les dates
  // exactes de la brochure ; le texte saisi seulement s'il n'y a aucun départ.
  const period = departureMonthsLabel(dates.map((d) => isoOf(d)), locale, t("pk_period_range")) || pkg.periodLabel || "";
  const kicker = [pkg.country, period ? `${t("pk_edition")} ${period}` : ""].filter(Boolean).join(" · ");
  // Accroche courte sous le titre, seulement si la description longue existe à part (sinon doublon).
  const lede = pkg.description ? String(pkg.tagline || pkg.subtitleItalic || "").trim() : "";
  // « En bref » : intro SEO personnalisée seulement (l'intro par défaut est l'accroche, déjà affichée).
  const brief = customIntro(seoPage, [descFull, lede, pkg.tagline, pkg.subtitleItalic]);
  // Aucun départ choisi d'office : le client le choisit (fenêtre des dates). Seul un départ venu
  // de la recherche (?date=AAAA-MM-JJ) est repris.
  const wantedIdx = searchParams.get("date") ? dates.findIndex((d) => isoOf(d) === searchParams.get("date") && !availOf(d)?.closed) : -1;
  const dateValue = selDate ?? (wantedIdx >= 0 ? wantedIdx : null);
  // Départ choisi, en clair : « samedi 5 décembre → samedi 12 décembre 2026 » (carte de réservation)
  // et « 5 déc. → 12 déc. » (barre mobile). La liste des dates (chapitre) sert à en changer.
  const selDep = dateValue !== null ? dates[dateValue] : null;
  // Same derivation the booking wizard uses, so the price sheet and the
  // steppers can never show a different set of room columns. Voyage à périodes : hôtels et prix
  // de la période du départ choisi, sinon du prochain départ en vente (services/tariffPeriods.js).
  const shownDep = selDep ?? dates.find((d) => !d.closed && !isWithoutTariff(pkg, d)) ?? null;
  const sold = hasTariffs(pkg) ? soldPackage(pkg, shownDep) : null;
  const soldCats = sold?.pkg.hotelCategories ?? null;
  const cardsRaw = hotelCards(soldCats ? soldCats[catTab] : cats[catTab], { catalog: hotelDocs, tripNights: tripNightsOf(pkg) });
  // Supplément par personne de la période (vol de Noël, +300 DH…) compris dans les prix affichés,
  // comme dans le prix de réservation calculé par l'API.
  const periodSupp = Number(sold?.departure?.supplement) || 0;
  const formula = periodSupp
    ? { ...cardsRaw, cards: cardsRaw.cards.map((c) => ({ ...c, prices: c.prices.map((p) => ({ ...p, price: p.price + periodSupp })), from: c.from + periodSupp })) }
    : cardsRaw;
  const selStart = selDep ? isoOf(selDep) : "";
  const selEnd = selDep ? departureEndIso(selStart, selDep.to) : "";
  const depLabel = (opts, last) => (selStart && selEnd ? `${dayLabel(selStart, locale, opts)} → ${dayLabel(selEnd, locale, last)}` : selDep ? `${selDep.from} → ${selDep.to}` : "");
  const selLong = depLabel({ weekday: "long", day: "numeric", month: "long" }, { weekday: "long", day: "numeric", month: "long", year: "numeric" });
  const selShort = depLabel({ day: "numeric", month: "short" }, { day: "numeric", month: "short" });
  const selFrom = (selDep && availOf(selDep)?.fromPrice) || priceFrom || 0;
  // Pas encore de départ choisi : les boutons de réservation ouvrent d'abord la fenêtre des dates.
  const needDate = !selDep && dates.length > 0;
  // Élément de section : son icône (choisie au dashboard, ou emoji d'avant reconnu) à la place de la puce.
  const sectionItem = (it) => {
    const withIcon = hasIcon(it.icon, it.iconData);
    return (
      <li key={it.id ?? it.text} className={withIcon ? "has-icon" : undefined}>
        {withIcon && <Icon value={it.icon} data={it.iconData} color={it.iconColor} size={18} />}
        {it.text}
      </li>
    );
  };
  const dateCard = (d, i, onPick = setSelDate) => {
    const a = availOf(d);
    const full = !!a?.closed;
    const start = isoOf(d);
    return (
      <DepartureCard
        key={d.id ?? i}
        startIso={start}
        endIso={departureEndIso(start, d.to)}
        fallback={`${d.from} → ${d.to}`}
        remaining={a ? a.remaining : null}
        guaranteed={!!a?.guaranteed}
        closed={full}
        supplement={a && a.supplement && !(a.fromPrice > 0) ? `${a.supplement > 0 ? "+" : "−"}${nf.format(Math.abs(a.supplement))} DH / pers.` : ""}
        fromPrice={a && a.fromPrice > 0 ? a.fromPrice : null}
        season={a?.label || ""}
        on={!full && i === dateValue}
        onClick={() => onPick(i)}
      />
    );
  };
  // « Modifier » (carte de réservation, barre mobile) : toutes les dates, par mois, dans une fenêtre.
  const openDates = (e) => {
    openerRef.current = e.currentTarget;
    setDatesOpen(true);
  };
  const closeDates = () => {
    setDatesOpen(false);
    openerRef.current?.focus({ preventScroll: true });
  };
  // Encart « Besoin d'aide ? » : numéros des conseillers (fiche agence), sinon ceux de l'agence.
  const phones = agency.advisorPhones?.length ? agency.advisorPhones : agency.phones?.length ? agency.phones : [];
  const wa = whatsappLink(agency, `Bonjour, une question sur le voyage « ${pkg.title || pkg.destination} ».`);

  const specs = [
    pkg.durationLabel && { k: t("sr_duration"), v: pkg.durationLabel },
    period && { k: t("pk_period"), v: period },
    pkg.country && { k: t("sr_country"), v: pkg.country },
    cats.length > 0 && { k: t("sr_formules"), v: String(cats.length).padStart(2, "0") },
    dates.length > 0 && { k: t("sr_departures"), v: String(dates.length).padStart(2, "0") },
  ].filter(Boolean);

  return (
    <div className={`mk ${flat ? "mk--flat" : ""}`}>
      {!preview && <Header />}
      <main>
        {/* ── Haut de fiche : fil d'Ariane + galerie mosaïque ── */}
        <section className="mk-pk-top">
          <div className="mk-wrap">
            <div className="mk-pk-top-bar">
              <nav className="mk-pk-crumb" aria-label="breadcrumb" style={{ margin: 0 }}>
                <a href="/" onClick={(e) => { e.preventDefault(); navigate("/"); }}>{t("pk_home")}</a>
                <i>/</i>
                <a href="/search" onClick={(e) => { e.preventDefault(); navigate("/search"); }}>{t("nav_trips")}</a>
                <i>/</i>
                {destPage && (
                  <>
                    <a href={destPage.path} onClick={(e) => { e.preventDefault(); navigate(destPage.path); }}>{destPage.label}</a>
                    <i>/</i>
                  </>
                )}
                <span aria-current="page">{pkg.title}</span>
              </nav>
            </div>

            {images.length > 0 && (
              <div className={`mk-pk-mosaic mk-pk-mosaic--${Math.min(images.length, 5)}`}>
                {images.slice(0, 5).map((src, i) => (
                  <button key={src} onClick={() => setLb(i)} aria-label={`${t("pk_gallery")} ${i + 1}`}>
                    <MediaImg src={src} alt="" sizes={i === 0 ? "(min-width: 900px) 60vw, 100vw" : "(min-width: 900px) 25vw, 50vw"} fetchPriority={i === 0 ? "high" : undefined} loading={i > 0 ? "lazy" : undefined} decoding={i > 0 ? "async" : undefined} />
                  </button>
                ))}
                {images.length > 1 && (
                  <button className="mk-pk-mosaic-all" onClick={() => setLb(0)}>
                    {t("pk_gallery")} · {String(images.length).padStart(2, "0")} {t("pk_photos")}
                  </button>
                )}
              </div>
            )}
          </div>
        </section>

        {/* ── Corps : colonne de lecture + carte de réservation (sticky) ── */}
        <div className="mk-wrap">
          <div className="mk-pk-body">
            <div className="mk-pk-read">
              <header className="mk-pk-head">
                {kicker && <span className="mk-eyebrow">{kicker}</span>}
                <h1 className="mk-h2 mk-pk-title">{pkg.title || `${pkg.destination ?? ""}${pkg.destinationAccent ?? ""}`}</h1>
                {lede && <p className="mk-lead mk-pk-lede">{lede}</p>}
                {/* la description longue ferme la colonne de lecture — voir `.mk-pk-desc` */}
                <dl className="mk-pk-specs2">
                  {specs.map((r) => (
                    <div key={r.k}><dt>{r.k}</dt><dd>{r.v}</dd></div>
                  ))}
                </dl>
              </header>

              {brief && (
                <div className="mk-pk-brief" lang="fr">
                  <span className="mk-eyebrow">{t("seo_brief")}</span>
                  {introParagraphs(brief).map((p, i) => <p key={i}>{p}</p>)}
                </div>
              )}

              {chapters.length > 1 && <ChapterTabs chapters={chapters} label={t("pk_toc")} onGo={(id) => { if (id === "ch-days") setDaysOpen(true); }} />}

              {/* Itinerary — "la route": dotted travel route with day stations */}
              {(pkg.days || []).length > 0 && (
                <section className="mk-pk-chap" id="ch-days" data-chapter="">
                  <ChapHead
                    title={t("pk_days")}
                    action={(
                      <button type="button" className="mk-pk-days-all" aria-expanded={daysOpen} aria-controls="mk-pk-route" onClick={() => setDaysOpen((o) => !o)}>
                        {daysOpen ? t("pk_days_hide") : t("pk_days_show").replace("{n}", String(pkg.days.length))}
                        <Chevron open={daysOpen} />
                      </button>
                    )}
                  />
                  {/* Replié : caché mais gardé dans la page (la route animée se mesure au chargement). */}
                  <div className="mk-pk-route" id="mk-pk-route" ref={routeRef} hidden={!daysOpen}>
                    <div className="mk-pk-route-cap" aria-hidden="true">
                      <i /><span>{t("pk_route_start")}</span>
                    </div>
                    <ol className="mk-pk-route-legs">
                      {pkg.days.map((d, i) => {
                        // Pastille : le numéro seul (« Jours 2 », « J5 » → « 02 », « 05 »), sinon le texte saisi.
                        const digits = String(d.num || "").match(/\d+/)?.[0];
                        const num = digits ? digits.padStart(2, "0") : d.num || String(i + 1).padStart(2, "0");
                        const dayTheme = String(d.theme || "").trim();
                        const dayKicker = dayTheme && dayTheme.split(/\s+/).length <= 8 ? dayTheme : null;
                        const dayDesc = dayTheme && !dayKicker ? clampWords(dayTheme) : null;
                        return (
                          <li key={d.id ?? i} className={`mk-pk-leg ${i % 2 ? "is-flip" : ""}`}>
                            <LegPath flip={i % 2 === 1} rtl={isRTL} />
                            <div className="mk-pk-leg-station" aria-hidden="true"><i>{num}</i></div>
                            <Reveal className="mk-pk-leg-grid" delay={60}>
                              <div className="mk-pk-leg-body">
                                {/* Short themes are true kickers ("ARRIVÉE & INSTALLATION");
                                    longer text is a day DESCRIPTION and renders LAST,
                                    clamped, with the full text in the modal. */}
                                {dayKicker && <em className="mk-pk-leg-kicker">{dayKicker}</em>}
                                <h3>
                                  {d.title}
                                  {d.badge && <span className="mk-sr-chip">{d.badge}</span>}
                                </h3>
                                {(d.activities || []).length > 0 && (
                                  <ul className="mk-pk-leg-acts">
                                    {d.activities.map((a, j) => (
                                      <li key={a.id ?? j}>
                                        {a.label}
                                        {a.optional && <em> — {t("pk_optional")}</em>}
                                      </li>
                                    ))}
                                  </ul>
                                )}
                                {dayDesc && (dayDesc.truncated ? (
                                  <button
                                    className="mk-pk-leg-desc"
                                    onClick={() => setDescModal({ title: d.title, text: dayTheme })}
                                    aria-haspopup="dialog"
                                  >
                                    <span>{dayDesc.text}</span>
                                    <span className="mk-pk-desc-more">
                                      {t("pk_desc_more")}
                                      <Arrow size={12} />
                                    </span>
                                  </button>
                                ) : (
                                  <p className="mk-pk-leg-desc is-static">{dayDesc.text}</p>
                                ))}
                              </div>
                              {d.image && (
                                <figure className="mk-pk-leg-fig">
                                  <MediaImg src={d.image} alt="" sizes="(min-width: 760px) 380px, 90vw" loading="lazy" decoding="async" />
                                </figure>
                              )}
                            </Reveal>
                          </li>
                        );
                      })}
                    </ol>
                    <div className="mk-pk-route-cap is-end" aria-hidden="true">
                      <i /><span>{t("pk_route_end")}</span>
                    </div>
                    <div className="mk-pk-route-marker" ref={markerRef} aria-hidden="true"><i /></div>
                  </div>
                </section>
              )}

              {/* Offre comprend (et variantes) : son propre chapitre, juste après le Programme. */}
              {sectionGroups(pkg.sections).included.map(({ section: s, index: i }) => (
                <Reveal as="section" key={s.id ?? i} id={`ch-s${i}`} data-chapter="" className="mk-pk-chap">
                  <ChapHead title={s.title} badge={badgeOf(s)} />
                  <ul className="mk-pk-items">
                    {(s.items || []).map((it) => sectionItem(it))}
                  </ul>
                </Reveal>
              ))}

              {/* Activités & Sorties : toutes les sections créées au Catalogue, chacune comme un élément du chapitre. */}
              {(sectionGroups(pkg.sections).activities.length > 0 || optionalActivities(pkg).length > 0) && (
                <Reveal as="section" id="ch-activities" data-chapter="" className="mk-pk-chap">
                  <ChapHead title={t("pk_activities")} />
                  <div className="mk-pk-acts">
                    {/* Activités & Sorties configurées au voyage (rubrique du même nom) : une carte par activité, avec son détail. */}
                    {optionalActivities(pkg).length > 0 && (
                      <div className="mk-pk-act mk-pk-opts">
                        <p className="mk-pk-opts-hint">{t("pk_options_hint")}</p>
                        <ul className="mk-pk-opts-list">
                          {optionalActivities(pkg).map((o) => (
                            <li key={o.key} className="mk-pk-opt">
                              <div className="mk-pk-opt-head">
                                {hasIcon(o.icon, o.iconData) && <Icon value={o.icon} data={o.iconData} color={o.iconColor} size={20} />}
                                <b>{o.label}</b>
                                {o.mandatory && <span className="mk-sr-chip">{t("pk_option_mandatory")}</span>}
                                {o.price > 0 && (
                                  <span className="mk-pk-opt-price">+{nf.format(o.price)} DH <small>{t("pk_option_per_pax")}</small></span>
                                )}
                              </div>
                              {o.description && <p className="mk-pk-opt-desc">{o.description}</p>}
                              {o.includes.length > 0 && (
                                <ul className="mk-pk-items">
                                  {o.includes.map((x, k) => <li key={k}>{x}</li>)}
                                </ul>
                              )}
                              {o.days.length > 0 && (
                                <p className="mk-pk-opt-days">
                                  {t("pk_option_days")} : {o.days.map((d) => `${t("pk_option_day").replace("{n}", String(d.n).padStart(2, "0"))}${d.title ? ` · ${d.title}` : ""}`).join(" — ")}
                                </p>
                              )}
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                    {sectionGroups(pkg.sections).activities.map(({ section: s, index: i }) => {
                      // La section qui porte déjà le nom du chapitre : ses éléments sans sous-titre répété.
                      const own = isChapterSection(s, "Activités & Sorties") || isChapterSection(s, t("pk_activities"));
                      const list = (s.items || []).filter((it) => String(it?.text || "").trim());
                      return (
                        <div key={s.id ?? i} id={`ch-s${i}`} className="mk-pk-act">
                          {own ? (
                            badgeOf(s) && <p className="mk-pk-act-note"><span className="mk-sr-chip mk-sr-chip--accent">{badgeOf(s)}</span></p>
                          ) : (
                            <h3 className="mk-pk-act-head">
                              {s.title}
                              {badgeOf(s) && <span className="mk-sr-chip mk-sr-chip--accent">{badgeOf(s)}</span>}
                            </h3>
                          )}
                          {list.length > 0 && (
                            <ul className="mk-pk-items">
                              {list.map((it) => sectionItem(it))}
                            </ul>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </Reveal>
              )}

              {/* Formules & hotels — price sheet (masqué : SHOW_HOTELS_CHAPTER) */}
              {SHOW_HOTELS_CHAPTER && cats.length > 0 && (
                <section className="mk-pk-chap" id="ch-hotels" data-chapter="">
                  <ChapHead title={t("pk_formules")} />
                  {cats.length > 1 && (
                    <div className="mk-bk-pills" style={{ marginBottom: 20 }}>
                      {cats.map((c, i) => (
                        <button key={c.id ?? i} className={i === catTab ? "is-active" : ""} onClick={() => setCatTab(i)}>
                          {c.label}
                          {c.basePrice && <em>{nf.format(parsePrice(c.basePrice))} DH</em>}
                        </button>
                      ))}
                    </div>
                  )}
                  {cats[catTab] && (
                    <div className="mk-pk-sheet">
                      <em className="mk-pk-sheet-cap">
                        {t("pk_table_note")}
                        {formula.cards.length > 1 && ` · ${t(formula.mode === "circuit" ? "pk_circuit_note" : "pk_sejour_note")}`}
                      </em>
                      {/* Une carte par hôtel : photo, étoiles, nuits, prix par personne
                          selon la chambre (colonnes de la formule, y compris
                          personnalisées) et réservation directe. */}
                      <div className="mk-pk-hotels">
                        {formula.cards.map((h, hi) => (
                          <article key={h.key} className="mk-pk-hcard">
                            <div className="mk-pk-hcard-img">
                              {/* Sans photo de l'hôtel : les photos du voyage en rotation (comme avant). */}
                              <HotelCover name={h.name} photos={h.photos?.length ? h.photos : images.length ? [{ url: images[hi % images.length], alt: "" }] : []} sizes="(min-width: 1100px) 340px, (min-width: 640px) 45vw, 100vw">
                                {formula.mode === "circuit" && formula.cards.length > 1 && (
                                  <em className="mk-pk-hcard-step">{t("pk_step")} {h.index + 1}</em>
                                )}
                              </HotelCover>
                            </div>
                            <div className="mk-pk-hcard-body">
                              {h.stars > 0 && (
                                <span className="mk-pk-hcard-stars" aria-label={`${h.stars} ${t("pk_stars")}`}>
                                  {"★".repeat(h.stars)}<i>{"★".repeat(5 - h.stars)}</i>
                                </span>
                              )}
                              <h3 className="mk-pk-hcard-name">{h.name}</h3>
                              <p className="mk-pk-hcard-meta">
                                {[h.city, h.nights ? `${h.nights} ${t(h.nights > 1 ? "pk_nights" : "pk_night")}` : ""].filter(Boolean).join(" · ")}
                              </p>
                              {h.prices.length > 0 && (
                                <ul className="mk-pk-hcard-prices">
                                  {h.prices.map((p) => (
                                    <li key={p.key}>
                                      <span>{p.label}</span>
                                      <b>{nf.format(p.price)} DH</b>
                                    </li>
                                  ))}
                                </ul>
                              )}
                              <div className="mk-pk-hcard-foot">
                                <div className="mk-pk-hcard-from">
                                  <em>{t("pk_from")}</em>
                                  <b>{nf.format(h.from)} DH</b>
                                  <small>{t("sr_per_person")}</small>
                                </div>
                              </div>
                            </div>
                          </article>
                        ))}
                      </div>
                      {cats[catTab].note && <p className="mk-pk-tnote">{cats[catTab].note}</p>}
                    </div>
                  )}
                </section>
              )}

              {/* Departure tickets */}
              {dates.length > 0 && (
                <section className="mk-pk-chap" id="ch-dates" data-chapter="">
                  <ChapHead title={t("pk_dates")} />
                  {/* Choix du départ : une carte = une date ; la date choisie est la même
                      que celle de la carte de réservation et de la barre mobile (selDate). */}
                  <p className="mk-pk-dates-hint">{t("pk_dates_hint")}</p>
                  <DepartureMonths
                    list={dates}
                    isoOf={isoOf}
                    label={t("pk_dates")}
                    renderCard={(d, i) => dateCard(d, i)}
                  />
                </section>
              )}

              {/* Documents de voyage : pièces demandées (voyage, sinon agence), validité du passeport, visa. */}
              {(travelDocs.docs.length > 0 || travelDocs.notes.length > 0) && (
                <Reveal as="section" id="ch-docs" data-chapter="" className="mk-pk-chap">
                  <ChapHead title={t("pk_docs")} />
                  <p className="mk-pk-docs-intro">{t("pk_docs_intro")}</p>
                  <ul className="mk-pk-items">
                    {travelDocs.docs.map((d, i) => (
                      <li key={`${d.kind}-${i}`}>{d.kind === "other" ? d.label || t("ds_doc_other") : t(`ds_doc_${d.kind}`)}</li>
                    ))}
                  </ul>
                  {/* Informations propres au voyage (éditeur › Documents de voyage), sinon textes par défaut. */}
                  <ul className="mk-pk-docs-notes">
                    {travelDocs.notes.length > 0 ? (
                      travelDocs.notes.map((n, i) => <li key={i}>{n}</li>)
                    ) : (
                      <>
                        {travelDocs.passportMonths > 0 && <li>{t("pk_docs_passport").replace("{n}", String(travelDocs.passportMonths))}</li>}
                        <li>{t("pk_docs_visa")}</li>
                        <li>{t("pk_docs_upload")}</li>
                      </>
                    )}
                  </ul>
                </Reveal>
              )}

              {/* Conditions & garanties : confiance avant de réserver */}
              <section className="mk-pk-chap" id="ch-terms" data-chapter="">
                <ChapHead title={t("pk_terms")} />
                {/* Garanties de la fiche agence (liste du gérant du 30/11, {licence} remplacé),
                    puis les conditions d'annulation et l'échéancier de CE voyage. */}
                <ul className="mk-pk-trust">
                  {trustBadgesOf(agency).map((b) => <li key={b}>✓ {b}</li>)}
                </ul>
                <h4 className="mk-pk-terms-h">{t("pk_cancel_title")}</h4>
                <ul className="mk-pk-terms">
                  {cancellation.map((l) => <li key={l}>{l}</li>)}
                </ul>
                <h4 className="mk-pk-terms-h">{t("pk_pay_title")}</h4>
                <p className="mk-pk-terms-note">
                  {t("pk_pay_note")
                    .replace("{deposit}", String(pkg.depositPercent ?? agency.depositPercent))
                    .replace("{balance}", String(pkg.balanceDaysBeforeDeparture ?? agency.balanceDaysBeforeDeparture))}{" "}
                  <a href="/legal/cgv" target="_blank" rel="noreferrer">{t("pk_cgv")}</a>
                </p>
              </section>

              {/* Location map */}
              {place && (
                <section className="mk-pk-chap" id="ch-map" data-chapter="">
                  <ChapHead title={t("pk_map")} />
                  <GeoMap
                    markers={[{ lat: place.latlng[0], lng: place.latlng[1], label: pkg.country }]}
                    height={340}
                    zoom={place.city ? 8 : 5}
                    className="mk-pk-geomap"
                  />
                </section>
              )}

              {/* Description — always the last block of the reading column */}
              {desc && (
                <section className="mk-pk-desc">
                  <span className="mk-eyebrow">{t("pk_desc_title")}</span>
                  <button
                    className="mk-pk-desc-teaser"
                    onClick={() => setDescModal({ title: t("pk_desc_title"), text: descFull })}
                    aria-haspopup="dialog"
                  >
                    <span className="mk-pk-desc-clamp">{desc.text}</span>
                    <span className="mk-pk-desc-more">
                      {t("pk_desc_more")}
                      <Arrow size={12} />
                    </span>
                  </button>
                </section>
              )}

              {/* Notifications push : prochains départs de la destination (encart discret, au clic). */}
              {!preview && (destPage?.label || pkg.country) && (
                <PushOptIn
                  kind="trip"
                  name={destPage?.label || pkg.country}
                  interest={{ destinations: [destinationInterest(destPage?.entityId || packageDestinationId(doc), destPage?.label || pkg.country)].filter(Boolean) }}
                />
              )}

            </div>

            <aside className="mk-pk-toc">
              <div className="mk-pk-book">
                <div className="mk-pk-book-top">
                  <div className="mk-pk-hero-price">
                    <span>{t("trips_from")}</span>
                    <b>{nf.format(priceFrom || 0)}<i>DH</i></b>
                    <span>{t("sr_per_person")} · {t("sr_night_note")}</span>
                    {feeNotes.map((n) => <span key={n} className="mk-pk-fee-note">{n}</span>)}
                  </div>
                  {!preview && <FavoriteButton id={pkg.$id} label={pkg.title || pkg.destination} className="mk-pk-fav" />}
                </div>
                {selDep ? (
                  <div className="mk-pk-book-dep">
                    <div className="mk-pk-book-dep-top">
                      <span>{t("pk_date_selected")}</span>
                      <button type="button" className="mk-pk-book-dep-change" aria-label={t("pk_date_change_aria")} aria-haspopup="dialog" onClick={openDates}>
                        {t("pk_date_change")}
                      </button>
                    </div>
                    <b aria-live="polite">{selLong}</b>
                  </div>
                ) : dates.length > 0 && (
                  <div className="mk-pk-book-dep is-empty">
                    <span>{t("pk_date_selected")}</span>
                    <button type="button" className="mk-pk-book-dep-pick" aria-haspopup="dialog" onClick={openDates}>
                      {t("pk_date_choose")}
                      <Arrow size={14} />
                    </button>
                  </div>
                )}
                <label className="mk-pk-field">
                  <span>{t("pr_adults")}</span>
                  <select value={selPax} onChange={(e) => setSelPax(Number(e.target.value))}>
                    {Array.from({ length: 12 }, (_, i) => i + 1).map((n) => (
                      <option key={n} value={n}>{travelersLabel(t, n)}</option>
                    ))}
                  </select>
                </label>
                <label className="mk-pk-field">
                  <span>{t("pr_children")}</span>
                  <select value={selKids} onChange={(e) => setSelKids(Number(e.target.value))}>
                    {Array.from({ length: 7 }, (_, i) => i).map((n) => (
                      <option key={n} value={n}>{n}</option>
                    ))}
                  </select>
                </label>
                <button className="mk-btn mk-btn--action" aria-haspopup={needDate ? "dialog" : undefined} onClick={(e) => (needDate ? openDates(e) : openBooking(dateValue, { adults: selPax, children: selKids }))}>
                  {t("pk_see_rooms")}
                  <span className="mk-btn-arrow"><Arrow size={14} /></span>
                </button>
                <p className="mk-pk-book-note">{t("pk_no_pay")}</p>
              </div>
              {(phones.length > 0 || wa) && (
                <div className="mk-pk-ask">
                  <b>{t("pk_question")}</b>
                  <p>{t("pk_question_text")}</p>
                  {phones.length > 0 && <em>{t("pk_question_call")}</em>}
                  {phones.map((p) => <a key={p} className="mk-pk-ask-tel" href={`tel:${p.replace(/[^\d+]/g, "")}`}>{p}</a>)}
                  {wa && <a href={wa} target="_blank" rel="noreferrer">WhatsApp</a>}
                </div>
              )}
            </aside>
          </div>
        </div>

        {/* Questions fréquentes (dashboard SEO) : pleine largeur, comme les pages destination */}
        {/* Autres voyages de la destination (carrousel), à la place du lien « Voir tous nos voyages… ». */}
        {!preview && <RelatedTrips doc={doc} destPage={destPage} />}

        <FaqSection faq={faq} />

        {/* mobile CTA bar */}
        <div className="mk-pk-mobilebar">
          {selDep ? (
            <div className="mk-pk-mobilebar-dep">
              <span>
                {t("pk_date_selected")}
                <button type="button" className="mk-pk-book-dep-change" aria-label={t("pk_date_change_aria")} aria-haspopup="dialog" onClick={openDates}>
                  {t("pk_date_change")}
                </button>
              </span>
              <b aria-live="polite">{selShort}</b>
              <small>{t("pk_date_from")} {nf.format(selFrom)} DH</small>
            </div>
          ) : (
            <div>
              <span>{t("trips_from")}</span>
              <b>{nf.format(priceFrom || 0)} DH</b>
            </div>
          )}
          <button className="mk-btn mk-btn--sm mk-btn--action" aria-haspopup={needDate ? "dialog" : undefined} onClick={(e) => (needDate ? openDates(e) : openBooking(dateValue, { adults: selPax, children: selKids }))}>{needDate ? t("pk_date_choose") : t("pk_book")}</button>
        </div>
      </main>
      {datesOpen && dates.length > 0 && (
        <DatesDialog title={t("pr_dates_title")} closeLabel={t("pr_close")} onClose={closeDates}>
          <DepartureMonths list={dates} isoOf={isoOf} label={t("pk_dates")} renderCard={(d, i) => dateCard(d, i, (n) => { setSelDate(n); closeDates(); })} />
        </DatesDialog>
      )}
      {!preview && <Footer />}

      {lb !== null && (
        <Lightbox
          images={images}
          index={lb}
          onClose={() => setLb(null)}
          onMove={(d) => setLb((i) => (i + d + images.length) % images.length)}
        />
      )}

      {descModal && (
        <DescModal
          title={descModal.title}
          text={descModal.text}
          closeLabel={t("pk_desc_close")}
          onClose={() => setDescModal(null)}
        />
      )}

      {!preview && <WhatsAppButton packageTitle={pkg.title || pkg.destination} packageId={pkg.$id} />}
    </div>
  );
}

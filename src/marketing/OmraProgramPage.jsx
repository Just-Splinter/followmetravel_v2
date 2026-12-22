import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { useTravelData } from "../context/TravelDataContext";
import { useEvents } from "../context/EventsContext";
import { useLocale } from "./i18n";
import usePageDefaultLocale from "./usePageDefaultLocale";
import { omraFromPackages, omraMinPrice, omraText, omraTitle } from "../services/omra";
import { DepartureDates, OmraProgramDetails, StaysChain } from "./OmraProgram";
import { useOmraMoney } from "./useOmraMoney";
import Header from "./Header";
import { Footer } from "./Sections";
import { Arrow } from "./ui";
import { usePageMeta } from "./usePageMeta";
import { breadcrumbJsonLd } from "./seo";
import { SiteBookingSkeleton } from "../components/skeleton/SiteSkeletons";
import "./marketing.css";
import "./omra.css";

/**
 * Page d'un programme Omra : /omra/<id>. Choix en deux temps — d'abord la date
 * de départ (cartes), puis le programme en détail (hôtels, tarifs, vols, inclus)
 * et le bouton Réserver. La réservation et le prix restent côté API, inchangés.
 */
export default function OmraProgramPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { t, locale } = useLocale();
  const { packages, loading, ready } = useTravelData();
  const { trackReserve } = useEvents();
  usePageDefaultLocale("ar"); // Omra : arabe par défaut, sauf langue choisie par le visiteur

  const o = useMemo(() => omraFromPackages(packages).find((p) => p.$id === id) || null, [packages, id]);
  const departures = useMemo(() => (o?.departures || []).filter((d) => d.from), [o]);

  // Un seul départ : pré-sélectionné (dérivé, sans effet), on arrive direct sur le détail.
  const [userPick, setUserPick] = useState(null);
  const picked = userPick ?? (departures.length === 1 ? departures[0]?.id ?? null : null);
  const chosen = departures.find((d) => d.id === picked) || null;
  const detailsRef = useRef(null);
  const wantScroll = useRef(false);

  const title = o ? omraTitle(o, locale) : "";
  const subtitle = o ? omraText(o, locale, "subtitle") : "";
  const arTitle = o && locale !== "ar" ? o.text?.ar?.title : "";
  const min = o ? omraMinPrice(o) : 0;

  const jsonLd = useMemo(
    () => (o ? breadcrumbJsonLd([["Accueil", "/"], ["Omra", "/omra"], [title, `/omra/${id}`]]) : null),
    [o, title, id],
  );
  usePageMeta(
    o ? `${title} — ${t("nav_omra")}` : t("nav_omra"),
    subtitle || (o ? t("om_choose_prog_d") : undefined),
    o ? { path: `/omra/${id}`, image: "/omra/hero-makkah.jpg", jsonLd } : { noindex: true },
  );

  const money = useOmraMoney();

  // Défilement doux vers le détail, seulement sur choix explicite d'une date
  // (pas à l'arrivée ni sur la pré-sélection d'un départ unique).
  useEffect(() => {
    if (wantScroll.current && picked && detailsRef.current) {
      wantScroll.current = false;
      detailsRef.current.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }, [picked]);

  const pick = (d) => {
    if (d.closed) return;
    const next = picked === d.id ? null : d.id;
    wantScroll.current = next !== null;
    setUserPick(next);
  };

  const reserve = () => {
    trackReserve({ targetId: o.$id, label: title, page: `/omra/${id}` });
    const q = chosen ? `?date=${encodeURIComponent(chosen.from)}` : "";
    navigate(`/omra/reserver/${encodeURIComponent(o.$id)}${q}`);
  };

  const meta = o
    ? [o.airline && [t("om_airline"), o.airline], o.departureCity && [t("om_pk_departure"), o.departureCity], o.duration && [t("om_pk_duration"), o.duration]].filter(Boolean)
    : [];

  if (!o) {
    if (!ready || loading) {
      return (
        <div className="mk om">
          <Header />
          <main><SiteBookingSkeleton label={t("loading")} /></main>
        </div>
      );
    }
    return (
      <div className="mk om">
        <Header />
        <main className="om-wrap mk-page-head" style={{ minHeight: "60vh" }}>
          {packages?.length > 0 && <h1 className="mk-h2">{t("pk_notfound")}</h1>}
        </main>
        <Footer />
      </div>
    );
  }

  return (
    <div className="mk om om-pp">
      <Header />
      <main>
        <section className="om-pp-head">
          <div className="om-wrap">
            <nav className="om-crumbs" aria-label="breadcrumb">
              <button type="button" onClick={() => navigate("/omra#om-forfaits")}>{t("om_crumb_all")}</button>
              <span aria-hidden="true" className="om-seq">→</span>
              <b>{title}</b>
            </nav>

            <div className="om-pp-band">
              <div className="om-pp-titles">
                <span className="om-pp-year">
                  {o.hijriYear ? `${o.hijriYear} ${t("om_hijri")} · ${o.year}` : `${t("om_title")} ${o.year}`}
                </span>
                <h1>{title}</h1>
                {arTitle && <span className="om-pack-ar" lang="ar">{arTitle}</span>}
                {subtitle && <p className="om-pp-sub">{subtitle}</p>}
              </div>
              {min > 0 && (
                <div className="om-prog-from">
                  <span>{t("om_from")}</span>
                  <b>{money(min)}</b>
                  <i>/ {t("om_pk_pp")}</i>
                </div>
              )}
            </div>

            {meta.length > 0 && (
              <dl className="om-pack-meta om-prog-meta">
                {meta.map(([k, v]) => (
                  <div key={k}>
                    <dt>{k}</dt>
                    <dd><b><bdi>{v}</bdi></b></dd>
                  </div>
                ))}
              </dl>
            )}
          </div>
        </section>

        <section className="om-pp-body">
          <div className="om-wrap">
            {/* Étape 1 — la date de départ */}
            {departures.length > 0 && (
              <section className="om-pp-step">
                <header className="om-pp-step-head">
                  <span className="om-pp-step-n">1</span>
                  <div>
                    <h2>{t("om_pick_date")}</h2>
                    <p>{t("om_pick_date_d")}</p>
                  </div>
                </header>
                <div className="om-dategrid" role="radiogroup" aria-label={t("om_pick_date")}>
                  {departures.map((d) => {
                    const on = picked === d.id;
                    return (
                      <button
                        type="button"
                        key={d.id}
                        className={`om-date ${on ? "is-on" : ""} ${d.closed ? "is-off" : ""}`}
                        role="radio"
                        aria-checked={on}
                        aria-disabled={d.closed || undefined}
                        onClick={() => pick(d)}
                      >
                        <span className="om-date-main"><DepartureDates departure={d} /></span>
                        {d.label && <span className="om-dep-label">{d.label}</span>}
                        <StaysChain departure={d} />
                        <span className="om-date-foot">
                          {o.airline && <span className="om-date-air"><bdi>{o.airline}</bdi></span>}
                          {d.guaranteed && !d.closed && <span className="om-badge om-badge--ok">{t("om_guaranteed")}</span>}
                          {d.closed && <span className="om-badge om-badge--off">{t("om_full")}</span>}
                          {on && !d.closed && <span className="om-date-check" aria-hidden="true">✓</span>}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </section>
            )}

            {/* Étape 2 — le programme en détail + réserver (une fois la date choisie) */}
            {(chosen || departures.length === 0) && (
              <section className="om-pp-step om-pp-details" ref={detailsRef}>
                <header className="om-pp-step-head">
                  {departures.length > 0 && <span className="om-pp-step-n">2</span>}
                  <div>
                    <h2>{t("om_the_program")}</h2>
                    {chosen && (
                      <p className="om-pp-chosen">
                        {t("om_date_selected")} : <b><DepartureDates departure={chosen} /></b>
                        {departures.length > 1 && (
                          <button type="button" className="om-pp-change" onClick={() => setUserPick(null)}>
                            {t("om_change_date")}
                          </button>
                        )}
                      </p>
                    )}
                  </div>
                </header>

                <OmraProgramDetails o={o} />

                <footer className="om-prog-foot">
                  <p>{t("om_pk_note")}</p>
                  <div className="om-prog-foot-act">
                    {min > 0 && (
                      <span className="om-prog-foot-from">
                        {t("om_from")} <b>{money(min)}</b>
                      </span>
                    )}
                    <button className="om-book-btn om-pp-book" onClick={reserve}>
                      {t("om_pk_book")}
                      <Arrow size={15} />
                    </button>
                  </div>
                </footer>
              </section>
            )}
          </div>
        </section>
      </main>
      <Footer />
    </div>
  );
}

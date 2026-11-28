import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useNavigate } from "react-router-dom";
import { useLocale } from "./i18n";
import { upcomingDepartures } from "./dates";
import RangeCalendar from "./RangeCalendar";
import { packageHref } from "./seo";
import { fixedBars, popPlacement, scrollToFit } from "./popPlacement";

const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

/** "Check price" — departure calendar dropdown on listing cards. */
export default function QuickPrice({ pkgId, title, price, departureDates, compact = false }) {
  const { t, locale } = useLocale();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  // Racine du site (styles .mk) où la fenêtre est rendue, hors de la carte qui la couperait.
  const [host, setHost] = useState(null);
  const [sel, setSel] = useState(null);
  const ref = useRef(null);
  const popRef = useRef(null);

  // Fermeture : clic ou toucher hors du bouton et de la fenêtre, touche Échap.
  useEffect(() => {
    if (!open) return undefined;
    const down = (e) => {
      if (ref.current?.contains(e.target) || popRef.current?.contains(e.target)) return;
      setOpen(false);
    };
    const key = (e) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", down);
    document.addEventListener("touchstart", down);
    window.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("mousedown", down);
      document.removeEventListener("touchstart", down);
      window.removeEventListener("keydown", key);
    };
  }, [open]);

  // La fenêtre sort de la carte (qui coupe ce qui dépasse) : position fixe, recalculée au
  // défilement et au redimensionnement, et quand son contenu change de hauteur.
  useLayoutEffect(() => {
    if (!open) return undefined;
    const measure = () => {
      const pop = popRef.current;
      const btn = ref.current?.querySelector(".mk-qp-btn");
      if (!pop || !btn) return null;
      pop.style.maxHeight = "";
      return { pop, btn, height: pop.scrollHeight, safe: fixedBars(document, pop) };
    };
    const place = () => {
      const m = measure();
      if (!m) return;
      const p = popPlacement(m.btn.getBoundingClientRect(), { width: 328, height: m.height }, window.innerWidth, window.innerHeight, document.documentElement.dir === "rtl", m.safe);
      Object.assign(m.pop.style, { top: `${p.top}px`, left: `${p.left}px`, width: `${p.width}px`, maxHeight: p.maxHeight ? `${p.maxHeight}px` : "" });
      m.pop.classList.toggle("is-up", p.up);
    };
    // À l'ouverture : si la fenêtre ne tient ni au-dessus ni en dessous (mobile), on fait
    // défiler la page juste ce qu'il faut pour l'afficher entière sous le bouton.
    const m0 = measure();
    if (m0) {
      const dy = scrollToFit(m0.btn.getBoundingClientRect(), m0.height, window.innerHeight, m0.safe);
      if (dy > 0) window.scrollBy(0, dy);
    }
    place();
    const ro = typeof ResizeObserver === "function" ? new ResizeObserver(place) : null;
    if (ro && popRef.current) ro.observe(popRef.current.firstElementChild || popRef.current);
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      ro?.disconnect();
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [open]);
  const nf = new Intl.NumberFormat(locale === "ar" ? "ar-MA" : "fr-MA");
  const deps = upcomingDepartures(departureDates);

  const go = () => {
    navigate(packageHref(pkgId, title, { date: sel?.from ? iso(sel.from) : "" }));
  };

  return (
    <div className="mk-qp" ref={ref} onClick={(e) => e.stopPropagation()}>
      <button
        className={`mk-btn mk-btn--sm ${compact ? "mk-btn--ghost" : ""} mk-qp-btn`}
        onClick={(e) => {
          setHost(e.currentTarget.closest(".mk") || document.body);
          setOpen((o) => !o);
        }}
        aria-expanded={open}
      >
        {t("qp_check")}
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ transform: open ? "rotate(180deg)" : "none", transition: "transform .25s" }}>
          <polyline points="6 9 12 15 18 9" />
        </svg>
      </button>
      {open && host && createPortal(
        <div className="mk-qp-pop" ref={popRef} role="dialog" aria-label={t("qp_departures")}>
          <div className="mk-qp-inner">
          <div className="mk-qp-price">
            <span>{t("qp_departures")}</span>
            <b>{t("trips_from")} {nf.format(price || 0)} DH <i>{t("qp_pp")}</i></b>
          </div>
          {deps.length ? (
            <RangeCalendar
              mode="departures"
              departures={deps}
              value={sel}
              onChange={setSel}
              onSelect={go}
              onClear={() => setSel(null)}
              footerNote={t("bk_no_dates")}
            />
          ) : (
            <p className="mk-bk-muted" style={{ padding: "0 4px 6px" }}>{t("bk_no_dates")}</p>
          )}
          </div>
        </div>,
        host,
      )}
    </div>
  );
}

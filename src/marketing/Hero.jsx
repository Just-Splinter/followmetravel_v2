import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useLocale } from "./i18n";
import { Arrow } from "./ui";
import { slideBg } from "../services/heroSlides";
import { resolveMediaImage } from "../services/mediaVariants";
import { FEW_SEATS, dayLabel } from "./homeData";
import HeroFlow from "./HeroFlow";

const HERO_MS = 6500;

/**
 * Quiet Atlas hero — full-bleed imagery, serif destination name revealed
 * line-by-line under a mask, thin progress lines, swipe on touch.
 */
export default function Hero({ slides }) {
  const { t, isRTL, locale } = useLocale();
  const [active, setActive] = useState(0);
  const [textIn, setTextIn] = useState(true);
  const navigate = useNavigate();
  const timer = useRef(null);
  const N = slides.length;

  // WebGL flow hero on capable desktop pointers only; DOM crossfade elsewhere
  const [glOn, setGlOn] = useState(false);
  const [glDead, setGlDead] = useState(false);
  const glWanted =
    !glDead &&
    N > 0 &&
    typeof window !== "undefined" &&
    window.matchMedia("(hover: hover) and (pointer: fine)").matches &&
    !window.matchMedia("(prefers-reduced-motion: reduce)").matches &&
    !new URLSearchParams(window.location.search).has("flat");

  const goTo = useCallback(
    (i) => {
      if (N < 2) return;
      const next = ((i % N) + N) % N;
      if (next === active) return;
      setTextIn(false);
      setTimeout(() => {
        setActive(next);
        setTextIn(true);
      }, 220);
    },
    [active, N]
  );

  // Autoplay (paused while tab is hidden)
  useEffect(() => {
    if (N < 2) return;
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      if (!document.hidden) goTo(active + 1);
      else {
        const onVis = () => {
          document.removeEventListener("visibilitychange", onVis);
          goTo(active + 1);
        };
        document.addEventListener("visibilitychange", onVis);
      }
    }, HERO_MS);
    return () => clearTimeout(timer.current);
  }, [active, goTo, N]);

  // Images de fond : la diapositive affichée et la suivante seulement (avant,
  // toutes les images — jusqu'à ~2 Mo chacune — partaient au chargement, en
  // concurrence avec la première). Copie WebP à la taille de l'écran quand le
  // stockage en a une (services/mediaVariants), sinon l'original.
  const [bgs, setBgs] = useState({}); // URL d'origine → URL chargée
  useEffect(() => {
    if (N === 0) return;
    // Fond « cover » : plus large que l'écran sur un écran en hauteur (photo ~3:2).
    // Taille de l'écran (window.screen) : la lire ne force pas de calcul de mise en page.
    const cssWidth = Math.max(window.screen?.width || 1280, (window.screen?.height || 800) * 1.5);
    const wanted = N > 1 ? [active, (active + 1) % N] : [active];
    wanted.forEach((i) => {
      const src = slides[i] && slideBg(slides[i]);
      if (!src) return;
      resolveMediaImage(src, cssWidth).then((url) => {
        if (url) setBgs((m) => (m[src] ? m : { ...m, [src]: url }));
      });
    });
  }, [slides, active, N]);

  // Touch / pointer swipe
  const drag = useRef(null);
  const onPointerDown = (e) => { drag.current = { x: e.clientX, y: e.clientY }; };
  const onPointerUp = (e) => {
    if (!drag.current) return;
    const dx = e.clientX - drag.current.x;
    const dy = e.clientY - drag.current.y;
    drag.current = null;
    if (Math.abs(dx) > 42 && Math.abs(dx) > Math.abs(dy) * 1.4) {
      const dir = dx < 0 ? 1 : -1;
      goTo(active + (isRTL ? -dir : dir));
    }
  };

  if (N === 0) return null;
  const s = slides[active];
  const pad = (n) => String(n).padStart(2, "0");
  // Diapositive d'un package « À la une » : prix, prochain départ, places.
  const nf = new Intl.NumberFormat(locale === "ar" ? "ar-MA" : "fr-MA");
  const meta = s.pkg
    ? [
        s.pkg.price > 0 && `${t("trips_from")} ${nf.format(s.pkg.price)} DH`,
        s.pkg.next && `${t("hero_next_dep")} ${dayLabel(s.pkg.next, locale, { day: "numeric", month: "long" })}`,
        s.pkg.remaining !== null && s.pkg.remaining > 0 && s.pkg.remaining <= FEW_SEATS && `${s.pkg.remaining} ${t("dep_seats_left")}`,
      ].filter(Boolean)
    : [];
  const href = s.href || "/search";

  return (
    <section
      className={`mk-hero mk-grain ${glOn ? "is-gl" : ""}`}
      id="top"
      onPointerDown={onPointerDown}
      onPointerUp={onPointerUp}
      style={{ "--hero-ms": `${HERO_MS}ms`, touchAction: "pan-y" }}
    >
      <div className="mk-hero-bg" aria-hidden="true">
        {slides.map((sl, i) => (
          <div
            key={sl.$id}
            className={`mk-hero-img ${i === active ? "is-active" : ""}`}
            style={bgs[slideBg(sl)] ? { backgroundImage: `url(${bgs[slideBg(sl)]})` } : undefined}
          />
        ))}
        {glWanted && (
          <HeroFlow
            slides={slides}
            active={active}
            onReady={() => setGlOn(true)}
            onFail={() => { setGlOn(false); setGlDead(true); }}
          />
        )}
        <div className="mk-hero-shade" />
      </div>

      <div className="mk-wrap mk-hero-in">
        <div className={`mk-hero-copy ${textIn ? "" : "is-leaving"}`}>
          <h1 className="mk-eyebrow mk-hero-h1">{t("hero_eyebrow")}</h1>

          <h2 className={`mk-hero-title ${s.pkg ? "mk-hero-title--pkg" : ""}`}>
            <span className="mk-line">
              <span className="mk-rise" key={`t-${active}`}>{s.name}</span>
            </span>
          </h2>

          <p className="mk-hero-desc mk-hero-desc-in" key={`d-${active}`}>
            {s.description}
          </p>

          {meta.length > 0 && (
            <p className="mk-hero-meta mk-hero-desc-in" key={`m-${active}`}>
              {meta.map((m) => <span key={m}>{m}</span>)}
            </p>
          )}

          <div className="mk-hero-link-in" key={`l-${active}`}>
            <a
              className="mk-alink"
              href={href}
              onClick={(e) => { e.preventDefault(); navigate(href); }}
            >
              {s.pkg ? t("hero_view") : <>{t("hero_explore")} — {s.name}</>}
              <Arrow />
            </a>
          </div>
        </div>
      </div>

      {/* Bottom bar */}
      <div className="mk-hero-bar">
        <div className="mk-wrap">
          <div className="mk-hero-bar-in">
            {N > 1 && (
              <div className="mk-hero-prog" role="tablist" aria-label="slides">
                {slides.map((sl, i) => (
                  <button
                    key={sl.$id}
                    role="tab"
                    aria-selected={i === active}
                    aria-label={sl.name}
                    className={i === active ? "is-active" : i < active ? "is-done" : ""}
                    onClick={() => goTo(i)}
                  >
                    <i key={i === active ? `p-${active}` : undefined} />
                  </button>
                ))}
              </div>
            )}
            <span className="mk-hero-count">
              {pad(active + 1)} / {pad(N)}
            </span>
            {N > 1 && (
              <div className="mk-hero-arrows">
                <button onClick={() => goTo(active - 1)} aria-label={t("hero_prev")}>
                  <span style={{ transform: "scaleX(-1)", display: "flex" }}><Arrow /></span>
                </button>
                <button onClick={() => goTo(active + 1)} aria-label={t("hero_next")}>
                  <Arrow />
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}

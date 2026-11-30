import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { toast } from "react-toastify";
import { useLocale, LOCALES } from "./i18n";
import { useAuth } from "../context/AuthContext";
import { useFavorites } from "../context/FavoritesContext";

/* ─── Reveal: adds .is-in when scrolled into view ──────────────────────────── */
// Un seul IntersectionObserver pour tous les Reveal. Sa première observation
// (toujours livrée, juste après le calcul de la mise en page) révèle aussi un
// élément déjà dans l'écran, même à peine (chargement, saut instantané) — comme
// l'ancienne lecture getBoundingClientRect() au montage, mais sans forcer un
// calcul de mise en page par élément (« forced reflow » de PageSpeed).
let revealIo = null;
const revealSeen = new WeakSet();
function revealObserver() {
  if (revealIo) return revealIo;
  revealIo = new IntersectionObserver(
    (entries) => {
      const vh = window.innerHeight; // lu avant toute écriture
      const shown = entries.filter((e) => {
        const first = !revealSeen.has(e.target);
        revealSeen.add(e.target);
        if (e.isIntersecting) return true;
        const r = e.boundingClientRect;
        return first && r.top < vh && r.bottom > 0;
      });
      shown.forEach((e) => {
        e.target.classList.add("is-in");
        revealIo.unobserve(e.target);
      });
    },
    { threshold: 0.15, rootMargin: "0px 0px -8% 0px" }
  );
  return revealIo;
}

export function Reveal({ as: Tag = "div", delay = 0, className = "", children, ...rest }) {
  const ref = useRef(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const io = revealObserver();
    io.observe(el);
    return () => io.unobserve(el);
  }, []);
  return (
    <Tag ref={ref} className={`mk-rv ${className}`} style={{ "--rv-delay": `${delay}ms` }} {...rest}>
      {children}
    </Tag>
  );
}

/* ─── Lines: masked line-by-line reveal for multi-line titles ─────────────── */
export function Lines({ text, stagger = 90, base = 0 }) {
  return text.split("\n").map((line, i) => (
    <span className="mk-line" key={i}>
      <span style={{ "--ln-delay": `${base + i * stagger}ms` }}>{line}</span>
    </span>
  ));
}

/* ─── Section head: eyebrow + title (+ optional intro & aside link) ───────── */
export function SectionHead({ eyebrow, title, intro, aside }) {
  return (
    <div className="mk-sechead">
      <div>
        {eyebrow && <Reveal as="span" className="mk-eyebrow">{eyebrow}</Reveal>}
        <Reveal as="h2" delay={80} className="mk-h2">{title}</Reveal>
        {intro && <Reveal as="p" delay={160} className="mk-lead">{intro}</Reveal>}
      </div>
      {aside && <Reveal delay={220}>{aside}</Reveal>}
    </div>
  );
}

/* ─── Arrow glyph ─────────────────────────────────────────────────────────── */
/**
 * Rail horizontal de cartes. Défilement au doigt / trackpad avec aimantation,
 * sans barre de défilement ni défilement vertical propre (la molette fait
 * défiler la page). Sur ordinateur, flèches précédent / suivant, affichées
 * seulement s'il reste des cartes à voir de ce côté.
 */
export function Rail({ as: Tag = "ul", className = "", children }) {
  const { t } = useLocale();
  const ref = useRef(null);
  const [edges, setEdges] = useState({ prev: false, next: false });

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => {
      const max = el.scrollWidth - el.clientWidth;
      const pos = Math.abs(el.scrollLeft); // négatif en RTL
      const prev = pos > 4;
      const next = pos < max - 4;
      setEdges((e) => (e.prev === prev && e.next === next ? e : { prev, next }));
    };
    // Pas de lecture au montage : le ResizeObserver appelle update() une
    // première fois après le calcul de la mise en page, sans le forcer.
    el.addEventListener("scroll", update, { passive: true });
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => {
      el.removeEventListener("scroll", update);
      ro.disconnect();
    };
  }, []);

  const go = (dir) => {
    const el = ref.current;
    if (!el) return;
    const rtl = getComputedStyle(el).direction === "rtl";
    const smooth = !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    el.scrollBy({ left: dir * (rtl ? -1 : 1) * el.clientWidth * 0.9, behavior: smooth ? "smooth" : "auto" });
  };

  return (
    <div className="mk-railbox">
      <Tag ref={ref} className={`mk-rail ${className}`.trim()}>{children}</Tag>
      <button type="button" className="mk-railbtn is-prev" hidden={!edges.prev} onClick={() => go(-1)} aria-label={t("rail_prev")}>
        <Arrow size={16} />
      </button>
      <button type="button" className="mk-railbtn is-next" hidden={!edges.next} onClick={() => go(1)} aria-label={t("rail_next")}>
        <Arrow size={16} />
      </button>
    </div>
  );
}

export function Arrow({ size = 15 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M1.5 8h13M9.5 3l5 5-5 5" />
    </svg>
  );
}

export function ArrowLink({ children, onClick, href, className = "" }) {
  const Tag = href ? "a" : "button";
  return (
    <Tag className={`mk-alink ${className}`} onClick={onClick} href={href}>
      {children}
      <Arrow />
    </Tag>
  );
}

/** variant : "" (noir : navigation), "action" (or foncé : fait une action), "paper" / "ghost" (secondaire). */
export function Button({ children, onClick, href, variant = "", className = "" }) {
  const Tag = href ? "a" : "button";
  return (
    <Tag className={`mk-btn ${variant ? `mk-btn--${variant}` : ""} ${className}`} onClick={onClick} href={href}>
      {children}
      <span className="mk-btn-arrow"><Arrow size={14} /></span>
    </Tag>
  );
}

/* ─── Favorite toggle (heart) ───────────────────────────────────────────────
   Logged-out click: remembers the current page ("afterLogin" in
   sessionStorage, read by /connexion and AuthCallback) and sends the visitor
   to the sign-in page instead of silently doing nothing. ──────────────────── */
export function FavoriteButton({ id, label, className = "" }) {
  const { t } = useLocale();
  const { user } = useAuth();
  const navigate = useNavigate();
  const { isFavorite, toggleFavorite } = useFavorites();
  const active = isFavorite(id);

  const onClick = (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (!user) {
      sessionStorage.setItem("afterLogin", window.location.pathname + window.location.search);
      toast.info(t("fav_login"));
      navigate("/connexion");
      return;
    }
    toggleFavorite({ id, label }).catch(() => toast.error(t("fav_err")));
  };

  return (
    <button
      type="button"
      className={`mk-fav-btn ${active ? "is-active" : ""} ${className}`}
      onClick={onClick}
      aria-pressed={active}
      aria-label={active ? t("fav_remove") : t("fav_add")}
      title={active ? t("fav_remove") : t("fav_add")}
    >
      <svg width="17" height="17" viewBox="0 0 24 24" fill={active ? "currentColor" : "none"} stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M12 20.5s-7.5-4.6-10-9.3C.4 8 1.8 4.5 5 3.4c2.2-.8 4.5.1 6 2 .1.1.3.3.5.6.6.7 1 1.2 1 1.2s.4-.5 1-1.2c.2-.3.4-.5.5-.6 1.5-1.9 3.8-2.8 6-2 3.2 1.1 4.6 4.6 3 7.8-2.5 4.7-10 9.3-10 9.3z" />
      </svg>
    </button>
  );
}

/* ─── Language switcher ───────────────────────────────────────────────────── */
export function LangSwitcher() {
  const { locale, setLocale, t } = useLocale();
  return (
    <div className="mk-lang" role="group" aria-label={t("lang_label")}>
      {LOCALES.map((l, i) => (
        <span key={l.code} className="mk-lang-item">
          {i > 0 && <i aria-hidden="true">/</i>}
          <button
            className={locale === l.code ? "is-active" : ""}
            onClick={() => setLocale(l.code)}
            aria-pressed={locale === l.code}
            lang={l.code}
          >
            {l.short}
          </button>
        </span>
      ))}
    </div>
  );
}

/* ─── Count-up number (for stats) ─────────────────────────────────────────── */
const FLAT_CAPTURE = new URLSearchParams(window.location.search).has("flat");

export function CountUp({ to, decimals = 0, duration = 1600 }) {
  const ref = useRef(null);
  const [val, setVal] = useState(FLAT_CAPTURE ? to : 0);
  const started = useRef(false);
  // Animation finie : la valeur suit `to` (ex. note Google arrivée après coup).
  const [done, setDone] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (FLAT_CAPTURE) return;
    const io = new IntersectionObserver(
      (entries) => {
        if (!entries[0].isIntersecting || started.current) return;
        started.current = true;
        const t0 = performance.now();
        const tick = (now) => {
          const p = Math.min(1, Math.max(0, (now - t0) / duration));
          const eased = 1 - Math.pow(1 - p, 3);
          setVal(to * eased);
          if (p < 1) requestAnimationFrame(tick);
          else setDone(true);
        };
        requestAnimationFrame(tick);
        io.disconnect();
      },
      { threshold: 0.5 }
    );
    io.observe(el);
    return () => io.disconnect();
  }, [to, duration]);
  return <span ref={ref}>{(done ? to : val).toFixed(decimals)}</span>;
}

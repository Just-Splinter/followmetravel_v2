import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { useTravelDataOptional } from "../context/TravelDataContext";
import { destinationPagePath, useSeoPages } from "../services/seoPages";
import { useLocale } from "./i18n";
import { packageCards } from "./homeData";
import { MOROCCO_PATH, moroccoPackages } from "./morocco";
import MediaImg from "./MediaImg";
import { LangSwitcher } from "./ui";
import { useUnreadMessages } from "../services/inboxUnread";

const CARET = (
  <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><polyline points="6 9 12 15 18 9" /></svg>
);

/**
 * Destinations publiées du CMS pour le menu : page destination (API SEO) si
 * elle existe, sinon la recherche filtrée. Photo : l'image de la destination,
 * sinon celle d'un voyage du même pays.
 */
function useMenuDestinations(locale) {
  const data = useTravelDataOptional();
  const packages = data?.packages;
  const seo = useSeoPages();
  const destinations = data?.destinations;
  return useMemo(() => {
    const isUrl = (v) => typeof v === "string" && /^(https?:|\/)/.test(v);
    const published = (destinations || []).filter((d) => d.status !== "draft" && d.name);
    if (!published.length) return [];
    const cards = packageCards(packages, [], locale);
    const photo = (name) => cards.find((c) => c.img && c.country && c.country.toLowerCase() === String(name).toLowerCase())?.img || "";
    return published
      .map((d) => ({
        key: d.$id,
        name: d.name,
        img: isUrl(d.emoji) ? d.emoji : photo(d.name),
        count: d.listing || "",
        to: destinationPagePath(seo, d.$id) || `/search?dest=${encodeURIComponent(d.$id)}`,
      }));
  }, [destinations, packages, seo, locale]);
}

export default function Header({ light = false }) {
  const { t, locale } = useLocale();
  const { user, loading, logout } = useAuth();
  // Mis à jour à chaque défilement seulement : la lecture de scrollY juste
  // après le montage forçait un calcul de mise en page (« forced reflow » de
  // PageSpeed). Au montage la page est en haut (ScrollReset, Starter.jsx).
  const [solid, setSolid] = useState(false);
  const [open, setOpen] = useState(false);
  // Menu « Destinations » : liste déroulante (ordinateur) ou sous-liste du menu mobile.
  const [destOpen, setDestOpen] = useState(false);
  const destBtnRef = useRef(null);
  const destPanelRef = useRef(null);
  const dests = useMenuDestinations(locale);
  // « Visiter le Maroc » : seulement quand au moins un voyage au Maroc est publié.
  const travel = useTravelDataOptional();
  const hasMorocco = useMemo(() => moroccoPackages(travel?.packages, travel?.destinations).length > 0, [travel?.packages, travel?.destinations]);
  const navigate = useNavigate();

  useEffect(() => {
    // Mise à jour seulement au passage du seuil (pas à chaque événement de défilement).
    let last = false;
    const onScroll = () => {
      const next = window.scrollY > 24;
      if (next !== last) {
        last = next;
        setSolid(next);
      }
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  useEffect(() => {
    document.body.style.overflow = open ? "hidden" : "";
    return () => { document.body.style.overflow = ""; };
  }, [open]);

  // Liste déroulante (ordinateur) : Échap la ferme (focus rendu au bouton), un clic ailleurs aussi.
  // Pas dans le menu mobile : ses liens sont hors de la liste déroulante.
  useEffect(() => {
    if (!destOpen || open) return undefined;
    const onKey = (e) => {
      if (e.key !== "Escape") return;
      setDestOpen(false);
      destBtnRef.current?.focus();
    };
    const onDown = (e) => {
      if (destPanelRef.current?.contains(e.target) || destBtnRef.current?.contains(e.target)) return;
      setDestOpen(false);
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("mousedown", onDown);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("mousedown", onDown);
    };
  }, [destOpen, open]);

  const links = [
    // Sans destination publiée : lien direct vers la recherche.
    { k: "nav_destinations", href: "/search", menu: dests.length > 0 },
    { k: "nav_trips", href: "/#trips" },
    { k: "nav_omra", href: "/omra", gold: true },
    hasMorocco && { k: "nav_morocco", href: MOROCCO_PATH },
    // Témoignages : retirés du menu, la section reste sur l'accueil et sur /agence.
    { k: "nav_agency", href: "/agence" },
    { k: "nav_contact", href: "/contact" },
  ].filter(Boolean);

  const authLabel = loading ? "…" : user ? (user.name || user.email).split(/[ @]/)[0] : t("nav_signin");
  // Messages non lus de l'agence : pastille sur le nom, et accès direct à la boîte de réception.
  const unread = useUnreadMessages(user);
  const onAuth = () => {
    if (loading) return;
    if (!user) navigate("/login");
    else navigate(unread ? "/profil#inbox" : "/profil#reservations");
  };

  const go = (href) => {
    setOpen(false);
    setDestOpen(false);
    if (href.startsWith("/#")) {
      if (window.location.pathname !== "/") { navigate(href.slice(1) ? "/" + href.slice(1) : "/"); return; }
      // wait for the menu's body scroll-lock to release before scrolling
      setTimeout(() => {
        document.querySelector(`#${href.split("#")[1]}`)?.scrollIntoView({ behavior: "smooth" });
      }, 60);
    } else {
      navigate(href);
    }
  };

  return (
    <>
      <header className={`mk-header ${solid ? "is-solid" : ""} ${light ? "is-light" : ""} ${open ? "is-menu" : ""}`}>
        <div className="mk-wrap">
          <div className="mk-header-in">
            <a className="mk-logo" href="/" onClick={(e) => { e.preventDefault(); go("/#top"); window.scrollTo({ top: 0, behavior: "smooth" }); }}>
              <img className="mk-logo-img" src="/logo-w140.webp" srcSet="/logo-w140.webp 140w, /logo-w280.webp 280w" sizes="52px" width="348" height="256" alt="Follow Me Travel" />
            </a>

            <nav className="mk-nav" aria-label="principal">
              {links.map((l) => l.menu ? (
                <button
                  key={l.k}
                  ref={destBtnRef}
                  type="button"
                  className={`mk-nav-btn ${destOpen ? "is-open" : ""}`}
                  aria-expanded={destOpen}
                  aria-controls="mk-destmenu"
                  onClick={() => setDestOpen((o) => !o)}
                >
                  {t(l.k)} {CARET}
                </button>
              ) : (
                <a
                  key={l.k}
                  href={l.href}
                  className={l.gold ? "mk-nav-gold" : ""}
                  onClick={(e) => { e.preventDefault(); go(l.href); }}
                >
                  {t(l.k)}
                </a>
              ))}
            </nav>

            <div className="mk-hactions">
              <span className="mk-hide-mobile"><LangSwitcher /></span>
              <button className="mk-nav-auth mk-hide-mobile" onClick={onAuth} style={{ fontSize: 13.5, fontWeight: 500 }}>
                {authLabel}
                {unread > 0 && (
                  <span className="mk-pf-badge" aria-label={`${unread} ${t("pf_tab_inbox")}`}>{unread}</span>
                )}
              </button>

              <button
                className={`mk-burger ${open ? "is-open" : ""}`}
                onClick={() => { setOpen((o) => !o); setDestOpen(false); }}
                aria-label="Menu"
                aria-expanded={open}
              >
                <span /><span /><span />
              </button>
            </div>
          </div>
        </div>
        {destOpen && !open && (
          <div className="mk mk-destmenu" id="mk-destmenu" ref={destPanelRef} role="region" aria-label={t("dest_band")}>
            <div className="mk-destmenu-in">
              <div className="mk-destmenu-head">
                <span className="mk-eyebrow">{t("dest_band")}</span>
                <a href="/search" onClick={(e) => { e.preventDefault(); go("/search"); }}>{t("trips_all")} →</a>
              </div>
              <ul className="mk-destmenu-grid">
                {dests.map((d) => (
                  <li key={d.key}>
                    <a href={d.to} className="mk-destmenu-tile" onClick={(e) => { e.preventDefault(); go(d.to); }}>
                      <span className="mk-destmenu-img">
                        {d.img ? <MediaImg src={d.img} sizes="200px" alt="" loading="lazy" decoding="async" /> : <span aria-hidden="true">{d.name.charAt(0)}</span>}
                      </span>
                      <b>{d.name}</b>
                      {d.count && <small>{d.count}</small>}
                    </a>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        )}
      </header>

      {/* Mobile overlay */}
      <div className={`mk mk-menu ${open ? "is-open" : ""}`} aria-hidden={!open}>
        <nav style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          {links.map((l, i) => l.menu ? (
            <div key={l.k} className="mk-menu-group">
              <button
                type="button"
                className={`mk-menu-link ${destOpen ? "is-open" : ""}`}
                style={{ transitionDelay: open ? `${120 + i * 70}ms` : "0ms" }}
                aria-expanded={destOpen}
                aria-controls="mk-menu-dests"
                onClick={() => setDestOpen((o) => !o)}
              >
                <i>0{i + 1}</i> {t(l.k)} <span className="mk-menu-caret">{CARET}</span>
              </button>
              {destOpen && open && (
                <ul className="mk-menu-sub" id="mk-menu-dests">
                  {dests.map((d) => (
                    <li key={d.key}>
                      <a href={d.to} onClick={(e) => { e.preventDefault(); go(d.to); }}>{d.name}</a>
                    </li>
                  ))}
                  <li>
                    <a className="is-all" href="/search" onClick={(e) => { e.preventDefault(); go("/search"); }}>{t("trips_all")} →</a>
                  </li>
                </ul>
              )}
            </div>
          ) : (
            <a
              key={l.k}
              className="mk-menu-link"
              href={l.href}
              style={{ transitionDelay: open ? `${120 + i * 70}ms` : "0ms" }}
              onClick={(e) => { e.preventDefault(); go(l.href); }}
            >
              <i>0{i + 1}</i> {t(l.k)}
            </a>
          ))}
        </nav>
        <div className="mk-menu-foot">
          <button onClick={() => { setOpen(false); onAuth(); }} style={{ fontSize: 15, fontWeight: 500 }}>
            {user ? `${authLabel} — ${t("nav_bookings")}` : t("nav_signin")}
          </button>
          <LangSwitcher />
        </div>
        {user && (
          <button
            onClick={() => { setOpen(false); logout().then(() => window.location.reload()); }}
            style={{ marginTop: 14, fontSize: 13, color: "var(--ink-2)", textAlign: "start" }}
          >
            {t("nav_signout")}
          </button>
        )}
      </div>
    </>
  );
}

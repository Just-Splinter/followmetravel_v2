import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { useTravelDataOptional } from "../context/TravelDataContext";
import { destinationPagePath, useSeoPages } from "../services/seoPages";
import { useLocale } from "./i18n";
import { MOROCCO_PATH, moroccoPackages } from "./morocco";
import { destinationEntries } from "./destinations";
import MediaImg from "./MediaImg";
import { LangSwitcher } from "./ui";
import { useUnreadMessages } from "../services/inboxUnread";
import { REQUEST_PATHS } from "./requests";

const CARET = (
  <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><polyline points="6 9 12 15 18 9" /></svg>
);

/**
 * Destinations du menu : seulement celles qui ont au moins un voyage publié aujourd'hui
 * (destinationEntries, mêmes règles que les pages destination), avec le nombre réel de
 * voyages. Lien : page destination (API SEO) si elle existe, sinon la recherche filtrée.
 * Photo : l'image de la destination, sinon celle d'un de ses voyages.
 */
function useMenuDestinations() {
  const { t } = useLocale();
  const data = useTravelDataOptional();
  const packages = data?.packages;
  const destinations = data?.destinations;
  const seo = useSeoPages();
  return useMemo(() => destinationEntries(destinations, packages).map((e) => ({
    key: e.id,
    name: e.name,
    img: e.image,
    count: t(e.packages.length > 1 ? "cg_count" : "cg_count_one").replace("{n}", String(e.packages.length)),
    to: destinationPagePath(seo, e.id) || `/search?dest=${encodeURIComponent(e.id)}`,
  })), [destinations, packages, seo, t]);
}

/**
 * Menu « Sur demande » : demandes traitées par un conseiller (pas de réservation
 * en ligne). « Groupes et entreprises » ouvre le formulaire sur mesure avec le
 * type « Groupe / entreprise » choisi, en attendant une page dédiée.
 */
const REQUEST_ENTRIES = [
  { k: "nav_rq_custom", d: "nav_rq_custom_d", href: REQUEST_PATHS.custom },
  { k: "nav_rq_flight", d: "nav_rq_flight_d", href: REQUEST_PATHS.flight },
  { k: "nav_rq_hotel", d: "nav_rq_hotel_d", href: REQUEST_PATHS.hotel },
  { k: "nav_rq_group", d: "nav_rq_group_d", href: REQUEST_PATHS.group },
];

export default function Header({ light = false }) {
  const { t } = useLocale();
  const { user, loading, logout } = useAuth();
  // Mis à jour à chaque défilement seulement : la lecture de scrollY juste
  // après le montage forçait un calcul de mise en page (« forced reflow » de
  // PageSpeed). Au montage la page est en haut (ScrollReset, Starter.jsx).
  const [solid, setSolid] = useState(false);
  const [open, setOpen] = useState(false);
  // Menus « Destinations » et « Sur demande » : liste déroulante (ordinateur) ou
  // sous-liste du menu mobile ; un seul ouvert à la fois ("dest" | "req" | null).
  const [sub, setSub] = useState(null);
  const btnRefs = useRef({});
  const panelRefs = useRef({});
  const toggleSub = (key) => setSub((s) => (s === key ? null : key));
  const dests = useMenuDestinations();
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
    if (!sub || open) return undefined;
    const onKey = (e) => {
      if (e.key !== "Escape") return;
      setSub(null);
      btnRefs.current[sub]?.focus();
    };
    const onDown = (e) => {
      if (panelRefs.current[sub]?.contains(e.target) || btnRefs.current[sub]?.contains(e.target)) return;
      setSub(null);
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("mousedown", onDown);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("mousedown", onDown);
    };
  }, [sub, open]);

  // 7 entrées au plus au premier niveau (avec « Visiter le Maroc »).
  const links = [
    // Sans destination publiée : lien direct vers la recherche.
    { k: "nav_destinations", href: "/search", menu: dests.length > 0 ? "dest" : null },
    { k: "nav_trips", href: "/#trips" },
    { k: "nav_omra", href: "/omra", gold: true },
    hasMorocco && { k: "nav_morocco", href: MOROCCO_PATH },
    // Sur mesure, billet d'avion, hôtel, groupes : demandes traitées par un conseiller.
    { k: "nav_on_request", href: REQUEST_PATHS.custom, menu: "req" },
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
    setSub(null);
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
              {links.map((l) => l.menu === "dest" ? (
                <button
                  key={l.k}
                  ref={(el) => { btnRefs.current.dest = el; }}
                  type="button"
                  className={`mk-nav-btn ${sub === "dest" ? "is-open" : ""}`}
                  aria-expanded={sub === "dest"}
                  aria-controls="mk-destmenu"
                  onClick={() => toggleSub("dest")}
                >
                  {t(l.k)} {CARET}
                </button>
              ) : l.menu === "req" ? (
                <div key={l.k} className="mk-nav-drop">
                  <button
                    ref={(el) => { btnRefs.current.req = el; }}
                    type="button"
                    className={`mk-nav-btn ${sub === "req" ? "is-open" : ""}`}
                    aria-expanded={sub === "req"}
                    aria-controls="mk-reqmenu"
                    onClick={() => toggleSub("req")}
                  >
                    {t(l.k)} {CARET}
                  </button>
                  {sub === "req" && !open && (
                    <div className="mk mk-reqmenu" id="mk-reqmenu" ref={(el) => { panelRefs.current.req = el; }}>
                      <ul>
                        {REQUEST_ENTRIES.map((r) => (
                          <li key={r.k}>
                            <a href={r.href} onClick={(e) => { e.preventDefault(); go(r.href); }}>
                              <b>{t(r.k)}</b>
                              <small>{t(r.d)}</small>
                            </a>
                          </li>
                        ))}
                      </ul>
                      <p className="mk-reqmenu-note">{t("nav_rq_note")}</p>
                    </div>
                  )}
                </div>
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
                onClick={() => { setOpen((o) => !o); setSub(null); }}
                aria-label="Menu"
                aria-expanded={open}
              >
                <span /><span /><span />
              </button>
            </div>
          </div>
        </div>
        {sub === "dest" && !open && (
          <div className="mk mk-destmenu" id="mk-destmenu" ref={(el) => { panelRefs.current.dest = el; }} role="region" aria-label={t("dest_band")}>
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
                className={`mk-menu-link ${sub === l.menu ? "is-open" : ""}`}
                style={{ transitionDelay: open ? `${120 + i * 70}ms` : "0ms" }}
                aria-expanded={sub === l.menu}
                aria-controls={`mk-menu-${l.menu}`}
                onClick={() => toggleSub(l.menu)}
              >
                <i>0{i + 1}</i> {t(l.k)} <span className="mk-menu-caret">{CARET}</span>
              </button>
              {sub === "dest" && l.menu === "dest" && open && (
                <ul className="mk-menu-sub" id="mk-menu-dest">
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
              {sub === "req" && l.menu === "req" && open && (
                <ul className="mk-menu-sub mk-menu-sub--req" id="mk-menu-req">
                  {REQUEST_ENTRIES.map((r) => (
                    <li key={r.k}>
                      <a href={r.href} onClick={(e) => { e.preventDefault(); go(r.href); }}>{t(r.k)}</a>
                    </li>
                  ))}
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

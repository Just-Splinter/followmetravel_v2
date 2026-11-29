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
import { useAgency } from "../services/useAgency";
import { whatsappLink } from "../services/agency";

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
  { k: "nav_rq_custom", d: "nav_rq_custom_d", short: "qm_rq_custom", href: REQUEST_PATHS.custom },
  { k: "nav_rq_flight", d: "nav_rq_flight_d", short: "qm_rq_flight", href: REQUEST_PATHS.flight },
  { k: "nav_rq_hotel", d: "nav_rq_hotel_d", short: "qm_rq_hotel", href: REQUEST_PATHS.hotel },
  { k: "nav_rq_group", d: "nav_rq_group_d", short: "qm_rq_group", href: REQUEST_PATHS.group },
];

/* Icônes du menu mobile (tracé type Tabler, 24 px, trait courant). */
const svg = (paths) => (
  <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{paths}</svg>
);
const QM_ICONS = {
  nav_rq_custom: svg(<><path d="M4 20h4L18.5 9.5a2.8 2.8 0 0 0-4-4L4 16v4" /><path d="M13.5 6.5l4 4" /></>),
  nav_rq_flight: svg(<path d="M16 10h4a2 2 0 0 1 0 4h-4l-4 7H9l2-7H7l-2 2H2l2-4-2-4h3l2 2h4L9 3h3z" />),
  nav_rq_hotel: svg(<><path d="M3 21h18" /><path d="M5 21V7l7-4 7 4v14" /><path d="M9 21v-4h6v4" /><path d="M10 9h1M13 9h1M10 13h1M13 13h1" /></>),
  nav_rq_group: svg(<><circle cx="9" cy="7" r="3.5" /><path d="M3 21v-1a6 6 0 0 1 12 0v1" /><path d="M16 3.5a3.5 3.5 0 0 1 0 7" /><path d="M21 21v-1a6 6 0 0 0-4-5.6" /></>),
  chevron: svg(<path d="M9 6l6 6-6 6" />),
};
const OMRA_TILE_IMG = "/omra/makkah-kiswa.jpg";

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
  // Menu mobile : boutons WhatsApp / Appeler (réglages de l'agence).
  const agency = useAgency();
  const wa = whatsappLink(agency, "Bonjour, je souhaite des informations sur vos voyages.");
  const phone = (agency.phones || [])[0] || "";
  const plain = (x) => String(x || "").normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
  const moroccoImg = dests.find((d) => plain(d.name) === "maroc" || plain(d.name) === "morocco" || plain(d.key) === "maroc")?.img || "";
  const tripsImg = (dests.find((d) => d.img && d.img !== moroccoImg) || dests[0])?.img || "";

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
    // Menu ouvert : barre du bas, bouton du chat et bandeau d'aperçu masqués (marketing.css).
    document.body.classList.toggle("mk-menu-open", open);
    return () => {
      document.body.style.overflow = "";
      document.body.classList.remove("mk-menu-open");
    };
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
    if (!user) navigate("/connexion");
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
              <img className="mk-logo-img mk-logo-img--sombre" src="/logo-w140.webp" srcSet="/logo-w140.webp 140w, /logo-w280.webp 280w" sizes="110px" width="685" height="256" alt="Asfari Voyage" />
              {/* Version claire : en-tête transparent sur la photo (CSS .mk-logo-img--clair). */}
              <img className="mk-logo-img mk-logo-img--clair" src="/logo-clair-w140.webp" srcSet="/logo-clair-w140.webp 140w, /logo-clair-w280.webp 280w" sizes="110px" width="685" height="256" alt="" aria-hidden="true" />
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

      {/* Menu mobile « destinations d'abord » : pays en ronds photo (comme des stories), bannières
          photo Omra / Maroc / voyages, demandes en icônes, agence et contact, WhatsApp / appel.
          La recherche est dans la barre du bas. */}
      <div className={`mk mk-menu mk-qmenu ${open ? "is-open" : ""}`} aria-hidden={!open}>
        <div className="mk-qm">
          {dests.length > 0 && (
            <section className="mk-qm-sec" aria-label={t("nav_destinations")}>
              <div className="mk-qm-head">
                <h3>{t("nav_destinations")}</h3>
                <a href="/search" onClick={(e) => { e.preventDefault(); go("/search"); }}>{t("trips_all")}</a>
              </div>
              <ul className="mk-qm-stories">
                {dests.map((d) => (
                  <li key={d.key}>
                    <a href={d.to} onClick={(e) => { e.preventDefault(); go(d.to); }}>
                      <span className="mk-qm-ring">
                        {d.img ? <MediaImg src={d.img} sizes="80px" alt="" loading="lazy" decoding="async" /> : <span aria-hidden="true">{d.name.charAt(0)}</span>}
                      </span>
                      <b>{d.name}</b>
                    </a>
                  </li>
                ))}
              </ul>
            </section>
          )}

          <div className="mk-qm-tiles">
            <a className="mk-qm-tile is-gold" href="/omra" onClick={(e) => { e.preventDefault(); go("/omra"); }}>
              <img src={OMRA_TILE_IMG} alt="" loading="lazy" decoding="async" />
              <span><b>{t("nav_omra")}</b><small>{t("qm_omra_d")}</small></span>
            </a>
            {hasMorocco && (
              <a className="mk-qm-tile" href={MOROCCO_PATH} onClick={(e) => { e.preventDefault(); go(MOROCCO_PATH); }}>
                {moroccoImg ? <MediaImg src={moroccoImg} sizes="200px" alt="" loading="lazy" decoding="async" /> : null}
                <span><b>{t("nav_morocco")}</b><small>{t("qm_morocco_d")}</small></span>
              </a>
            )}
            <a className="mk-qm-tile" href="/#trips" onClick={(e) => { e.preventDefault(); go("/#trips"); }}>
              {tripsImg ? <MediaImg src={tripsImg} sizes="360px" alt="" loading="lazy" decoding="async" /> : null}
              <span><b>{t("qm_trips")}</b><small>{t("qm_trips_d")}</small></span>
            </a>
          </div>

          <section className="mk-qm-sec" aria-label={t("nav_on_request")}>
            <div className="mk-qm-head"><h3>{t("nav_on_request")}</h3></div>
            <ul className="mk-qm-icons">
              {REQUEST_ENTRIES.map((r) => (
                <li key={r.k}>
                  <a href={r.href} onClick={(e) => { e.preventDefault(); go(r.href); }}>
                    <i>{QM_ICONS[r.k]}</i>
                    <span>{t(r.short)}</span>
                  </a>
                </li>
              ))}
            </ul>
          </section>

          <nav className="mk-qm-list" aria-label={t("nav_agency")}>
            <a href="/agence" onClick={(e) => { e.preventDefault(); go("/agence"); }}>{t("nav_agency")}{QM_ICONS.chevron}</a>
            <a href="/contact" onClick={(e) => { e.preventDefault(); go("/contact"); }}>{t("nav_contact")}{QM_ICONS.chevron}</a>
          </nav>

          {(wa || phone) && (
            <div className="mk-qm-cta">
              {wa && <a className="is-wa" href={wa} target="_blank" rel="noreferrer">WhatsApp</a>}
              {phone && <a className="is-tel" href={`tel:${phone.replace(/[^\d+]/g, "")}`}>{t("qm_call")}</a>}
            </div>
          )}

          <div className="mk-menu-foot mk-qm-foot">
            <button onClick={() => { setOpen(false); onAuth(); }}>
              {user ? `${authLabel} — ${t("nav_bookings")}` : t("nav_signin")}
            </button>
            <LangSwitcher />
          </div>
          {user && (
            <button className="mk-qm-signout" onClick={() => { setOpen(false); logout().then(() => window.location.reload()); }}>
              {t("nav_signout")}
            </button>
          )}
        </div>
      </div>
    </>
  );
}

import { useEffect, useMemo, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { useTravelDataOptional } from "../context/TravelDataContext";
import { useUnreadMessages } from "../services/inboxUnread";
import db, { Collections } from "../services/database";
import { useLocale } from "./i18n";
import { Reveal, Lines, Button, Arrow, Rail } from "./ui";
import { agencyStats, isFilled, trustBadgesOf } from "../services/agency";
import { useAgency } from "../services/useAgency";
import { useGoogleReviews } from "../services/googleReviews";
import { destinationPagePath, useSeoPages } from "../services/seoPages";
import { getNewsletter, setNewsletter, submitLead } from "../services/operations";
import { useEvents } from "../context/EventsContext";
import InstallApp from "./InstallApp";
import MediaImg from "./MediaImg";
import { pushT } from "./pushI18n";

/* ─── Nos engagements (id « house » gardé : anciens liens /#house) ─────────── */
// Une photo de voyage (`photo`) et trois engagements courts : agence agréée
// (licence de la fiche agence), prix tenus, assistance pendant le voyage.
const VALUE_ICONS = [
  <><path d="M12 3 5 6v5c0 4.4 3 8.3 7 9.5 4-1.2 7-5.1 7-9.5V6z" /><path d="m9 12 2.2 2.2L15.5 10" /></>,
  <><path d="M3.5 12.5 11 5h7.5v7.5L11 20z" /><circle cx="15" cy="8.5" r="1.3" /></>,
  <><path d="M4 14v-2a8 8 0 0 1 16 0v2" /><rect x="3" y="13" width="4" height="6" rx="1.5" /><rect x="17" y="13" width="4" height="6" rx="1.5" /><path d="M19 19c0 1.5-1.5 2-4 2h-2" /></>,
];

export function Values({ photo = "" }) {
  const { t } = useLocale();
  const agency = useAgency();
  const licence = String(agency.licenceNumber || "").trim();
  const items = [
    { h: t("values_1t"), p: licence ? t("values_1d").replace("{licence}", licence) : t("values_1d_free") },
    { h: t("values_2t"), p: t("values_2d") },
    { h: t("values_3t"), p: t("values_3d") },
  ];
  return (
    <section className={`mk-section mk-values${photo ? " has-photo" : ""}`} id="house">
      <div className="mk-wrap">
        <div className="mk-values-grid">
          {photo && (
            <Reveal className="mk-values-fig">
              <MediaImg src={photo} alt="" sizes="(min-width: 1000px) 560px, 92vw" loading="lazy" />
            </Reveal>
          )}
          <div className="mk-values-main">
            <Reveal as="span" className="mk-eyebrow">{t("values_eyebrow")}</Reveal>
            <Reveal as="h2" delay={80} className="mk-h2">
              <Lines text={t("values_title")} />
            </Reveal>
            <ul className="mk-values-items">
              {items.map((v, i) => (
                <Reveal as="li" key={v.h} delay={120 + i * 80} className="mk-value">
                  <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{VALUE_ICONS[i]}</svg>
                  <div>
                    <h3>{v.h}</h3>
                    <p>{v.p}</p>
                  </div>
                </Reveal>
              ))}
            </ul>
          </div>
        </div>
      </div>
    </section>
  );
}

/* ─── Testimonials ────────────────────────────────────────────────────────── */
const isPhoto = (url) => typeof url === "string" && /^(https?:|\/)/.test(url) && !/logo/i.test(url);
const LOCALE_TAG = { fr: "fr-FR", en: "en-GB", ar: "ar-MA" };

function Stars({ value }) {
  const n = Math.max(0, Math.min(5, Math.round(Number(value) || 0)));
  return (
    <span className="mk-stars" role="img" aria-label={`${n}/5`}>
      {"★".repeat(n)}<span className="mk-stars-off">{"★".repeat(5 - n)}</span>
    </span>
  );
}

// Avis Google (API, mis à jour automatiquement) s'il y en a ; sinon les
// témoignages saisis dans le CMS. Jamais d'avis inventé.
export function Testimonials({ testimonials, agency }) {
  const { t, locale } = useLocale();
  const stats = agencyStats(agency);
  const google = useGoogleReviews();
  const live = google?.enabled ? google : null;

  const items = useMemo(() => {
    if (live?.reviews?.length) {
      const fmt = new Intl.DateTimeFormat(LOCALE_TAG[locale] || "fr-FR", { month: "long", year: "numeric" });
      return live.reviews.map((r) => ({
        key: r.id,
        text: r.text,
        lang: r.lang,
        name: r.author,
        nameUrl: r.authorUrl,
        photo: r.photo,
        rating: r.rating,
        city: r.time ? fmt.format(new Date(r.time)) : r.relative,
        google: true,
      }));
    }
    return (testimonials || []).map((x, i) => ({
      key: x.$id || i,
      text: x.text,
      name: x.name,
      city: x.role || "",
      rating: Number(x.rating) || 0,
      // Photo saisie au CMS (client ou voyage) ; le logo posé par les données de départ n'en est pas une.
      photo: isPhoto(x.emoji) ? x.emoji : "",
    })).filter((x) => x.text);
  }, [live, testimonials, locale]);

  // Attente de la réponse (courte, en cache) pour ne pas afficher les
  // témoignages du CMS puis les remplacer.
  if (google === null || !items.length) return null;

  const rating = live?.rating || stats.rating;
  const count = live?.count || stats.reviews;
  const reviewsUrl = live?.url || stats.reviewsUrl;

  return (
    <section className="mk-section" id="testimonials">
      <div className="mk-wrap">
        <div className="mk-sechead">
          <div>
            <Reveal as="span" className="mk-eyebrow">{t("test_eyebrow")}</Reveal>
            <Reveal as="h2" delay={80} className="mk-h2"><Lines text={t("test_title")} /></Reveal>
          </div>
          {rating > 0 && reviewsUrl && (
            <Reveal delay={160} className="mk-test-links">
              <a className="mk-alink" href={reviewsUrl} target="_blank" rel="noreferrer">
                ★ {rating.toLocaleString(LOCALE_TAG[locale] || "fr-FR")}/5{count ? ` · ${count} ${t("stats_reviews")}` : ""} — {t("test_google")}
                <Arrow size={14} />
              </a>
              {live?.writeUrl && (
                <a className="mk-alink mk-alink--muted" href={live.writeUrl} target="_blank" rel="noreferrer">
                  {t("test_write")}
                </a>
              )}
            </Reveal>
          )}
        </div>
        {/* Rail de cartes : tous les avis du CMS, défilement horizontal */}
        <Rail className="mk-quotes">
          {items.map((q, i) => (
            <Reveal as="li" key={q.key} delay={i * 60}>
              {q.google ? (
                <figure className="mk-quote-card mk-gcard">
                  <Stars value={q.rating} />
                  <blockquote className="mk-gcard-text" lang={q.lang || undefined}>{q.text}</blockquote>
                  <figcaption className="mk-gcard-who">
                    {q.photo
                      ? <img src={q.photo} alt="" width="36" height="36" loading="lazy" referrerPolicy="no-referrer" />
                      : <span className="mk-gcard-initial" aria-hidden="true">{(q.name || "?")[0]}</span>}
                    <span className="mk-gcard-name">
                      {q.nameUrl ? <a href={q.nameUrl} target="_blank" rel="noreferrer">{q.name}</a> : q.name}
                      <small>{q.city}</small>
                    </span>
                    <span className="mk-gcard-src">{t("test_on_google")}</span>
                  </figcaption>
                </figure>
              ) : (
                <figure className={`mk-quote-card${q.photo ? " has-photo" : ""}`}>
                  {q.photo && (
                    <span className="mk-quote-fig">
                      <MediaImg src={q.photo} alt="" sizes="(min-width: 700px) 380px, 84vw" loading="lazy" />
                    </span>
                  )}
                  <div className="mk-quote-body">
                    {q.rating > 0 && <Stars value={q.rating} />}
                    <blockquote className="mk-quote">« {q.text} »</blockquote>
                    <figcaption className="mk-quote-who">
                      <b>{q.name}</b>
                      {q.city && <span>{q.city}</span>}
                    </figcaption>
                  </div>
                </figure>
              )}
            </Reveal>
          ))}
        </Rail>
      </div>
    </section>
  );
}

/* ─── CTA band ────────────────────────────────────────────────────────────── */
export function CtaBand() {
  const { t } = useLocale();
  const navigate = useNavigate();
  return (
    <section className="mk-section mk-cta-sec">
      <div className="mk-wrap">
        <div className="mk-cta mk-grain">
          <Reveal as="h2" className="mk-h2">
            {t("cta_line1")}
            {"\n"}
            <em>{t("cta_line2")}</em>
          </Reveal>
          <Reveal as="p" delay={120}>{t("cta_sub")}</Reveal>
          <Reveal delay={200}>
            <Button variant="paper" onClick={() => navigate("/contact")}>{t("cta_button")}</Button>
          </Reveal>
        </div>
      </div>
    </section>
  );
}

/* ─── Footer ──────────────────────────────────────────────────────────────── */
export function Footer() {
  const { t, locale } = useLocale();
  const navigate = useNavigate();
  const [email, setEmail] = useState("");
  const [sent, setSent] = useState(false);
  const agency = useAgency();
  const { trackLead } = useEvents();
  const { user } = useAuth();
  const destinations = useFooterDestinations();

  // Inscription enregistrée comme prospect (Clients du dashboard).
  const submitNews = async (e) => {
    e.preventDefault();
    if (!/\S+@\S+\.\S+/.test(email)) return;
    try {
      await submitLead({ email, source: "newsletter" });
      trackLead({ action: "newsletter", label: "footer" });
      setSent(true);
      setEmail("");
    } catch {
      setSent(false);
    }
  };

  const year = new Date().getFullYear();

  return (
    <>
    <footer className="mk-footer">
      <div className="mk-wrap">
        {/* Haut : marque + contact | newsletter */}
        <div className="mk-footer-top">
          <div className="mk-footer-brand">
            <a className="mk-logo" href="/" onClick={(e) => { e.preventDefault(); window.scrollTo({ top: 0, behavior: "smooth" }); }}>
              <img className="mk-logo-img mk-logo-img--foot" src="/logo-clair-w140.webp" srcSet="/logo-clair-w140.webp 140w, /logo-clair-w280.webp 280w" sizes="140px" width="685" height="256" alt="Asfari Voyage" />
            </a>
            <p>{t("footer_tag")}</p>
            <div className="mk-footer-contact">
              {(agency.phones || []).map((p) => <a key={p} href={`tel:${p.replace(/[^\d+]/g, "")}`}>{p}</a>)}
              {agency.email && <a href={`mailto:${agency.email}`}>{agency.email}</a>}
            </div>
          </div>

          <div className="mk-footer-newsbox">
            <h4>{t("footer_news")}</h4>
            <p style={{ fontSize: 13.5, color: "var(--ink-2)", margin: 0 }}>{t("footer_news_hint")}</p>
            {user ? (
              <NewsletterToggle />
            ) : sent ? (
              <p className="mk-news-ok">{t("footer_news_ok")}</p>
            ) : (
              <form className="mk-news" onSubmit={submitNews}>
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder={t("footer_news_ph")}
                  aria-label={t("footer_news_ph")}
                />
                <button type="submit" aria-label="OK">→</button>
              </form>
            )}
          </div>
        </div>

        {/* Lignes de liens */}
        <div className="mk-footer-links">
          {/* Garanties de la fiche agence (les mêmes que sur la fiche voyage). */}
          {trustBadgesOf(agency).length > 0 && (
          <div className="mk-footer-row mk-footer-trust">
            <h4>{t("footer_trust")}</h4>
            <ul>
              {trustBadgesOf(agency).map((b) => <li key={b}>{b}</li>)}
            </ul>
          </div>
          )}
          {destinations.length > 0 && (
          <div className="mk-footer-row">
            <h4>{t("footer_dest")}</h4>
            <ul>
              {destinations.map((d) => (
                <li key={d.id}>
                  <a href={d.to} onClick={(e) => { e.preventDefault(); navigate(d.to); }}>{d.name}</a>
                </li>
              ))}
            </ul>
          </div>
          )}

          <div className="mk-footer-row">
            <h4>{t("footer_house")}</h4>
            <ul>
              <li><a href="/agence" onClick={(e) => { e.preventDefault(); navigate("/agence"); }}>{t("footer_about")}</a></li>
              <li><a href="/contact" onClick={(e) => { e.preventDefault(); navigate("/contact"); }}>{t("footer_contact")}</a></li>
              <li><a href="/legal/cgv" onClick={(e) => { e.preventDefault(); navigate("/legal/cgv"); }}>{t("footer_terms")}</a></li>
              <li><a href="/legal/confidentialite" onClick={(e) => { e.preventDefault(); navigate("/legal/confidentialite"); }}>{t("footer_privacy")}</a></li>
              <li><a href="/legal/cookies" onClick={(e) => { e.preventDefault(); navigate("/legal/cookies"); }}>{t("footer_cookies")}</a></li>
              <li><a href="/notifications" onClick={(e) => { e.preventDefault(); navigate("/notifications"); }}>{pushT(locale)("footer_notif")}</a></li>
              <li><InstallApp /></li>
              {/* Voyages d'affaires : formulaire sur mesure, type « Groupe / entreprise » choisi. */}
              <li><a href="/sur-mesure?type=groupe" onClick={(e) => { e.preventDefault(); navigate("/sur-mesure?type=groupe"); }}>{t("footer_mice")}</a></li>
            </ul>
          </div>
        </div>

        <div className="mk-footer-bottom">
          <span>© {year} {agency.tradeName} — {t("footer_rights")}{agency.licenceNumber ? ` · Licence d'agence de voyages n° ${agency.licenceNumber}` : ""}</span>
          <span>{isFilled(agency.city) ? `${agency.city}, Maroc` : "Maroc"}</span>
        </div>
      </div>
    </footer>
    <MobileTabBar />
    </>
  );
}

/* ─── Destinations du footer : celles du CMS (publiées), filtrant la recherche ──
   Déjà chargées sur les pages du site (TravelDataProvider) ; ailleurs (fiche
   voyage, réservation), lues directement — la collection est publique. */
// Liens du pied de page : la page destination quand l'API SEO la publie, sinon la recherche filtrée.
function useFooterDestinations() {
  const ctx = useTravelDataOptional();
  const seo = useSeoPages();
  const [own, setOwn] = useState(null);
  const fromCtx = ctx?.destinations;
  useEffect(() => {
    if (ctx) return undefined;
    let alive = true;
    db.list(Collections.DESTINATIONS)
      .then((r) => alive && setOwn(r?.documents || []))
      .catch(() => alive && setOwn([]));
    return () => { alive = false; };
  }, [ctx]);
  return useMemo(
    () =>
      (fromCtx || own || [])
        .filter((d) => d.status !== "draft" && d.name)
        .slice(0, 8)
        .map((d) => ({ id: d.$id, name: d.name, to: destinationPagePath(seo, d.$id) || `/search?dest=${encodeURIComponent(d.$id)}` })),
    [fromCtx, own, seo]
  );
}

/* ─── Newsletter, client connecté : un bouton, sur l'email du compte ────────
   (inscription ou désinscription — plus de saisie d'email). */
export function NewsletterToggle({ className = "" }) {
  const { t } = useLocale();
  const { user } = useAuth();
  const { trackLead } = useEvents();
  const [subscribed, setSubscribed] = useState(null); // null = chargement
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");

  useEffect(() => {
    if (!user) return undefined;
    let alive = true;
    getNewsletter()
      .then((r) => alive && setSubscribed(!!r?.subscribed))
      .catch(() => alive && setSubscribed(false));
    return () => { alive = false; };
  }, [user]);

  if (!user) return null;

  const toggle = async () => {
    if (busy || subscribed === null) return;
    setBusy(true);
    setMsg("");
    try {
      const r = await setNewsletter(!subscribed);
      setSubscribed(!!r?.subscribed);
      if (r?.subscribed) trackLead({ action: "newsletter", label: "account" });
      setMsg(r?.subscribed ? t("footer_news_ok") : t("news_unsub_ok"));
    } catch {
      setMsg(t("news_err"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className={`mk-news-toggle ${className}`}>
      <p>{(subscribed ? t("news_on") : t("news_off")).replace("{email}", user.email)}</p>
      <button
        type="button"
        className={`mk-btn mk-btn--sm ${subscribed ? "mk-btn--ghost" : ""}`}
        onClick={toggle}
        disabled={busy || subscribed === null}
        aria-pressed={!!subscribed}
      >
        {subscribed ? t("news_unsub") : t("news_sub")}
      </button>
      {msg && <p className="mk-news-ok" role="status">{msg}</p>}
    </div>
  );
}

/* ─── Barre d'onglets mobile (fixe en bas, < 900 px) ─────────────────────── */
const TAB_ICONS = {
  home: <path d="M3 11 12 4l9 7v9h-6v-6H9v6H3z" />,
  search: <><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></>,
  omra: <path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z" />,
  user: <><circle cx="12" cy="8" r="4" /><path d="M4 21c1-4 4.2-6 8-6s7 2 8 6" /></>,
};

export function MobileTabBar() {
  const { t } = useLocale();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const { user } = useAuth();
  const unread = useUnreadMessages(user);
  const tabs = [
    { k: "home", to: "/", label: t("pk_home"), on: pathname === "/" },
    { k: "search", to: "/search", label: t("nav_search"), on: pathname.startsWith("/search") },
    { k: "omra", to: "/omra", label: t("nav_omra"), on: pathname.startsWith("/omra") },
    { k: "user", to: user ? (unread ? "/profil#inbox" : "/profil") : "/connexion", label: user ? t("nav_profile") : t("nav_signin"), on: pathname.startsWith("/profil"), badge: unread },
  ];
  return (
    <nav className="mk-tabbar" aria-label="Navigation">
      {tabs.map((x) => (
        <a
          key={x.k}
          href={x.to}
          className={x.on ? "is-on" : ""}
          aria-current={x.on ? "page" : undefined}
          onClick={(e) => { e.preventDefault(); navigate(x.to); }}
        >
          <span className="mk-tabbar-ico">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              {TAB_ICONS[x.k]}
            </svg>
            {x.badge > 0 && <i className="mk-tabbar-badge" aria-label={`${x.badge} ${t("pf_tab_inbox")}`}>{x.badge}</i>}
          </span>
          <span>{x.label}</span>
        </a>
      ))}
    </nav>
  );
}

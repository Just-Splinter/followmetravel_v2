import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { toast } from "react-toastify";
import { useAuth } from "../context/AuthContext";
import { useReservation } from "../context/ReservationContext";
import { useFavorites } from "../context/FavoritesContext";
import { useTravelData } from "../context/TravelDataContext";
import { localizeData } from "../services/translate";
import { useLocale } from "./i18n";
import { travelersLabel } from "./travelersLabel";
import Header from "./Header";
import { Footer, NewsletterToggle } from "./Sections";
import { FavoriteButton, Arrow } from "./ui";
import ReservationExtras from "./ProfileExtras";
import WhatsAppPrefs from "./WhatsAppPrefs";
import VerifyEmailBanner from "./VerifyEmailBanner";
import Inbox from "./Inbox";
import ClientPushPanel from "./ClientPushPanel";
import { pushT } from "./pushI18n";
import { getInbox } from "../services/operations";
import { packagePath } from "./seo";
import { usePageMeta } from "./usePageMeta";
import { isPrereservationFlow } from "../services/bookingLogic";
import { dossierPath } from "../services/booking";
import { SiteProfileSkeleton, SiteReservationsSkeleton } from "../components/skeleton/SiteSkeletons";
import "./marketing.css";

const jparse = (v, fb) => { try { return JSON.parse(v) ?? fb; } catch { return fb; } };

const STATUS = {
  pending: { key: "st_pending", cls: "is-pending" },
  confirmed: { key: "st_confirmed", cls: "is-ok" },
  paid: { key: "st_paid", cls: "is-ok" },
  completed: { key: "st_completed", cls: "is-done" },
  cancelled: { key: "st_cancelled", cls: "is-bad" },
};

// Annulation en ligne tant que le dossier est en attente ou confirmé (règle
// de l'API). Un dossier payé implique frais et remboursement : il passe par
// l'agence.
const CANCELLABLE_STATUSES = ["pending", "confirmed"];

// Sous-étape d'une pré-réservation en attente (libellés de la frise du dossier).
const FLOW_STEP = { review: "ds_step_request", offer: "ds_step_offer", payment: "ds_step_payment", payment_review: "ds_payrev_t" };

function ReservationCard({ r, t, nf, dateFmt, onCancel, onUpdated }) {
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  // Parcours de pré-réservation : tout se suit dans le dossier en ligne (offre, paiement, pièces).
  const flow = isPrereservationFlow(r);
  const [cancelling, setCancelling] = useState(false);
  const hotels = jparse(r.hotels, []);
  const participants = jparse(r.participants, []).filter((p) => p?.fullName);
  const payments = jparse(r.payments, []);
  const paid = payments.reduce((a, p) => a + (Number(p.amount) || 0), 0);
  const st = STATUS[r.status] || STATUS.pending;
  const canCancel = CANCELLABLE_STATUSES.includes(r.status);

  const handleCancel = async (e) => {
    e.stopPropagation();
    if (!window.confirm(t("pf_cancel_confirm"))) return;
    setCancelling(true);
    try {
      await onCancel(r.$id);
      toast.success(t("pf_cancel_ok"));
    } catch {
      toast.error(t("pf_cancel_err"));
    } finally {
      setCancelling(false);
    }
  };

  return (
    <article className={`mk-pf-card ${open ? "is-open" : ""}`}>
      <button className="mk-pf-card-head" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
        <div className="mk-pf-card-main">
          <h3>{r.packageTitle || "—"}</h3>
          <div className="mk-pf-card-meta">
            {r.ref && <span className="mk-pf-ref">{r.ref}</span>}
            <span>{r.dateFrom} → {r.dateTo}</span>
            <span>{travelersLabel(t, r.totalPax)}</span>
            {r.$createdAt && <span>{t("pf_booked_on")} {dateFmt.format(new Date(r.$createdAt))}</span>}
          </div>
        </div>
        <div className="mk-pf-card-side">
          <b className="mk-pf-total">{nf.format(r.totalEstimate || 0)} DH</b>
          <span className={`mk-pf-badge ${st.cls}`}>{flow && r.status === "pending" && FLOW_STEP[r.bookingStep] ? t(FLOW_STEP[r.bookingStep]) : t(st.key)}</span>
        </div>
        <svg className="mk-pf-chev" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><polyline points="6 9 12 15 18 9" /></svg>
      </button>

      {open && (
        <div className="mk-pf-card-body">
          {hotels.length > 0 && (
            <div className="mk-pf-block">
              <em>{t("pf_hotels")}</em>
              {hotels.map((h, i) => (
                <div key={i} className="mk-pf-line">
                  <span>{h.name} — {(h.rooms || []).map((rm) => `${rm.qty}× ${rm.type}`).join(" · ")}</span>
                  <b>{nf.format(h.subtotal || 0)} DH</b>
                </div>
              ))}
            </div>
          )}
          {participants.length > 0 && (
            <div className="mk-pf-block">
              <em>{t("pf_participants")}</em>
              <div className="mk-pf-tags">
                {participants.map((p, i) => <span key={i}>{p.fullName}</span>)}
              </div>
            </div>
          )}
          {Array.isArray(r.supplements) && r.supplements.length > 0 && (
            <div className="mk-pf-block">
              <em>{t("pf_supplements")}</em>
              <div className="mk-pf-tags">
                {r.supplements.map((s2, i) => <span key={i}>{typeof s2 === "string" ? s2 : s2.label}</span>)}
              </div>
            </div>
          )}
          {payments.length > 0 && (
            <div className="mk-pf-block">
              <em>{t("pf_payments")}</em>
              <div className="mk-pf-line">
                <span>{nf.format(paid)} DH {t("pf_paid")}</span>
                <b>{nf.format(Math.max(0, (r.totalEstimate || 0) - paid))} DH {t("pf_remaining")}</b>
              </div>
            </div>
          )}
          {flow ? (
            <div className="mk-pf-block">
              <button type="button" className="mk-btn mk-btn--sm" onClick={() => navigate(dossierPath(r.$id))}>{t("ds_open")}</button>
            </div>
          ) : (
            <ReservationExtras r={r} onUpdated={onUpdated} />
          )}
          {r.status === "paid" && (
            <p className="mk-bk-muted">Pour annuler ou modifier un voyage déjà réglé, contactez votre conseiller (frais selon les conditions d'annulation).</p>
          )}
          {canCancel && !flow && (
            <button
              type="button"
              className="mk-pf-cancel-btn"
              onClick={handleCancel}
              disabled={cancelling}
            >
              {cancelling ? "…" : t("pf_cancel_btn")}
            </button>
          )}
        </div>
      )}
    </article>
  );
}

function FavoriteCard({ p, locale, nf, t, navigate }) {
  const d = localizeData(jparse(p.data, {}), locale);
  const img = d.heroBg || null;
  const title = p.title || d.destination || "—";

  return (
    <article className="mk-sr-gcard" onClick={() => navigate(packagePath(p.$id, title))}>
      <figure>
        {img ? <img src={img} alt={title} loading="lazy" /> : <span className="mk-sr-imgfall">{title.charAt(0)}</span>}
        <span className="mk-trip-shade" aria-hidden="true" />
        <FavoriteButton id={p.$id} label={title} />
        <h3>{title}</h3>
      </figure>
      <div className="mk-sr-gcard-meta">
        <span>{[p.country || d.country, d.durationLabel].filter(Boolean).join(" · ") || "—"}</span>
      </div>
      <div className="mk-sr-gcard-foot">
        <div className="mk-sr-price"><b>{nf.format(p.basePrice || 0)}<i>DH</i></b><span>{t("sr_per_person")}</span></div>
        <span className="mk-sr-gcard-go"><Arrow size={14} /></span>
      </div>
    </article>
  );
}

export default function ProfilePage() {
  const { user, loading: authLoading, loginWithGoogle, logout } = useAuth();
  const { reservations, setReservations, fetchMyReservations, cancelReservation, loading } = useReservation();
  const { ids: favoriteIds } = useFavorites();
  const { packages } = useTravelData();
  // Espace client : jamais indexé.
  usePageMeta("Mon profil", undefined, { noindex: true });
  const { t, locale } = useLocale();
  const navigate = useNavigate();
  const [tab, setTab] = useState(() =>
    window.location.hash === "#profil" ? "profile"
      : window.location.hash === "#inbox" ? "inbox"
        : window.location.hash === "#notifications" ? "notifications"
          : "res"
  );
  const [messages, setMessages] = useState([]);
  const unread = messages.filter((m) => !m.readAt).length;

  const favoritePackages = useMemo(
    () => (packages || []).filter((p) => favoriteIds.includes(p.$id)),
    [packages, favoriteIds]
  );

  const nf = new Intl.NumberFormat(locale === "ar" ? "ar-MA" : "fr-MA");
  const dateFmt = useMemo(
    () => new Intl.DateTimeFormat(locale === "ar" ? "ar-MA" : locale === "en" ? "en-GB" : "fr-FR", { day: "numeric", month: "long", year: "numeric" }),
    [locale]
  );

  useEffect(() => {
    if (user) fetchMyReservations().catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user]);

  // Boîte de réception : les emails envoyés par l'agence à ce compte.
  useEffect(() => {
    if (!user) return undefined;
    let alive = true;
    getInbox()
      .then((r) => alive && setMessages(r?.messages || []))
      .catch(() => {});
    return () => { alive = false; };
  }, [user]);

  const firstName = (user?.name || user?.email || "").split(/[ @]/)[0];

  return (
    <div className="mk">
      <Header light />
      <main style={{ minHeight: "72vh" }}>
        <section className="mk-pf-hero mk-grain">
          <img src="/hero/kerala.avif" alt="" fetchPriority="high" />
          <div className="mk-pf-hero-shade" aria-hidden="true" />
          <div className="mk-wrap mk-pf-hero-in">
            <span className="mk-eyebrow">{t("pf_eyebrow")}</span>
            <h1 className="mk-pf-hero-ttl">
              <span className="mk-line">
                <span className="mk-rise">{user ? `${t("pf_title")}, ${firstName}` : t("bk_auth_t")}</span>
              </span>
            </h1>
            {user && (
              <dl className="mk-pf-hero-dek">
                {reservations.length > 0 && (
                  <div>
                    <dt>{t("pf_tab_res")}</dt>
                    <dd>{String(reservations.length).padStart(2, "0")}</dd>
                  </div>
                )}
                {favoritePackages.length > 0 && (
                  <div>
                    <dt>{t("pf_tab_fav")}</dt>
                    <dd>{String(favoritePackages.length).padStart(2, "0")}</dd>
                  </div>
                )}
                {user?.$createdAt && (
                  <div>
                    <dt>{t("pf_member_since")}</dt>
                    <dd>{dateFmt.format(new Date(user.$createdAt))}</dd>
                  </div>
                )}
              </dl>
            )}
          </div>
        </section>

        <div className="mk-wrap" style={{ paddingBottom: 110, paddingTop: 48 }}>
          {authLoading ? (
            <SiteProfileSkeleton label={t("loading")} />
          ) : !user ? (
            <div className="mk-pf-gate">
              <p className="mk-lead">{t("bk_auth_d")}</p>
              <div className="mk-pf-gate-actions">
                <Link className="mk-btn mk-btn--action" to="/connexion">{t("au_tab_login")}</Link>
                <Link className="mk-btn mk-btn--ghost" to="/connexion?mode=inscription">{t("au_tab_signup")}</Link>
              </div>
              <button type="button" className="mk-login-forgot" onClick={loginWithGoogle}>{t("au_google")}</button>
            </div>
          ) : (
            <>
            <VerifyEmailBanner user={user} />
            <div className="mk-pf-layout">
              <aside className="mk-pf-side">
              <div className="mk-pf-idrow mk-pf-side-id">
                <span className="mk-pf-avatar">{firstName.charAt(0).toUpperCase()}</span>
                <div>
                  <b>{user?.name || "—"}</b>
                  <span>{user?.email}</span>
                </div>
              </div>
              <div className="mk-pf-tabs" role="tablist">
                <button role="tab" aria-selected={tab === "res"} className={tab === "res" ? "is-active" : ""} onClick={() => setTab("res")}>
                  {t("pf_tab_res")}{reservations.length ? ` (${reservations.length})` : ""}
                </button>
                <button role="tab" aria-selected={tab === "inbox"} className={tab === "inbox" ? "is-active" : ""} onClick={() => setTab("inbox")}>
                  {t("pf_tab_inbox")}{unread ? <span className="mk-pf-badge">{unread}</span> : null}
                </button>
                <button role="tab" aria-selected={tab === "fav"} className={tab === "fav" ? "is-active" : ""} onClick={() => setTab("fav")}>
                  {t("pf_tab_fav")}{favoritePackages.length ? ` (${favoritePackages.length})` : ""}
                </button>
                <button role="tab" aria-selected={tab === "notifications"} className={tab === "notifications" ? "is-active" : ""} onClick={() => setTab("notifications")}>
                  {pushT(locale)("footer_notif")}
                </button>
                <button role="tab" aria-selected={tab === "profile"} className={tab === "profile" ? "is-active" : ""} onClick={() => setTab("profile")}>
                  {t("pf_tab_profile")}
                </button>
              </div>
              <a className="mk-alink mk-pf-side-help" href="/contact" onClick={(e) => { e.preventDefault(); navigate("/contact"); }}>
                {t("pf_help")}
              </a>
              </aside>

              <div className="mk-pf-main">
              {tab === "res" ? (
                loading && !reservations.length ? (
                  <SiteReservationsSkeleton label={t("loading")} />
                ) : reservations.length === 0 ? (
                  <div className="mk-sr-empty">
                    <p className="mk-quote" style={{ fontSize: 26 }}>{t("pf_empty_t")}</p>
                    <p style={{ color: "var(--ink-2)", margin: "10px 0 22px" }}>{t("pf_empty_d")}</p>
                    <button className="mk-btn mk-btn--sm" onClick={() => navigate("/search")}>{t("pf_browse")}</button>
                  </div>
                ) : (
                  <div className="mk-pf-list">
                    {reservations.map((r) => (
                      <ReservationCard
                        key={r.$id} r={r} t={t} nf={nf} dateFmt={dateFmt} onCancel={cancelReservation}
                        onUpdated={(doc) => setReservations((rs) => rs.map((x) => (x.$id === doc.$id ? { ...x, ...doc } : x)))}
                      />
                    ))}
                  </div>
                )
              ) : tab === "notifications" ? (
                <ClientPushPanel />
              ) : tab === "inbox" ? (
                <Inbox messages={messages} setMessages={setMessages} t={t} dateFmt={dateFmt} onBrowse={() => navigate("/search")} />
              ) : tab === "fav" ? (
                favoritePackages.length === 0 ? (
                  <div className="mk-sr-empty">
                    <p className="mk-quote" style={{ fontSize: 26 }}>{t("fav_empty_t")}</p>
                    <p style={{ color: "var(--ink-2)", margin: "10px 0 22px" }}>{t("fav_empty_d")}</p>
                    <button className="mk-btn mk-btn--sm" onClick={() => navigate("/search")}>{t("pf_browse")}</button>
                  </div>
                ) : (
                  <div className="mk-sr-grid">
                    {favoritePackages.map((p) => (
                      <FavoriteCard key={p.$id} p={p} locale={locale} nf={nf} t={t} navigate={navigate} />
                    ))}
                  </div>
                )
              ) : (
                <div className="mk-pf-profile">
                  <div className="mk-pf-idrow">
                    <span className="mk-pf-avatar">{firstName.charAt(0).toUpperCase()}</span>
                    <div>
                      <b>{user?.name || "—"}</b>
                      <span>{user?.email}</span>
                    </div>
                  </div>
                  <dl className="mk-pf-facts">
                    <div><dt>{t("pf_name")}</dt><dd>{user?.name || "—"}</dd></div>
                    <div><dt>{t("pf_email")}</dt><dd>{user?.email}</dd></div>
                    {user?.$createdAt && (
                      <div><dt>{t("pf_member_since")}</dt><dd>{dateFmt.format(new Date(user.$createdAt))}</dd></div>
                    )}
                  </dl>
                  <div className="mk-pf-news">
                    <h4>{t("footer_news")}</h4>
                    <NewsletterToggle />
                  </div>
                  <WhatsAppPrefs />
                  <div className="mk-pf-actions">
                    <button className="mk-btn mk-btn--sm mk-btn--ghost" onClick={() => logout().then(() => { window.location.href = "/"; })}>
                      {t("pf_signout")}
                    </button>
                    <a className="mk-alink" href="/contact" onClick={(e) => { e.preventDefault(); navigate("/contact"); }}>
                      {t("pf_help")}
                    </a>
                  </div>
                </div>
              )}
              </div>
            </div>
            </>
          )}
        </div>
      </main>
      <Footer />
    </div>
  );
}

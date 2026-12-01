import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { ArrowLeft, ArrowRight, ExternalLink, ShieldCheck } from "lucide-react";
import { useI18n } from "../i18n.jsx";
import { WhatsAppButton } from "../components/Layout.jsx";
import { usePageTitle } from "../lib/usePageTitle.js";
import ReportForm from "../components/ReportForm.jsx";
import StatusChip from "../components/StatusChip.jsx";
import { Status } from "./StaticPages.jsx";
import { getCountry, imageUrl } from "../lib/api.js";
import { waLink } from "../lib/trip.js";

function Community({ c }) {
  const { t, date } = useI18n();
  const d = c.reports?.appointmentDelay;
  return (
    <div className="fm-panel">
      <h2 className="fm-h3">{t("de_community")}</h2>
      {d?.count > 0 && d.medianDays !== null ? (
        <>
          <p>{t("de_delay_median", { days: d.medianDays, n: d.count })}</p>
          {d.byCity?.length > 0 && (
            <div className="fm-card-meta">
              {d.byCity.map((x) => <span key={x.city} className="fm-chip">{t("de_by_city", { city: x.city, days: x.medianDays, n: x.count })}</span>)}
            </div>
          )}
        </>
      ) : (
        !c.recentReports?.length && <p className="fm-muted">{t("de_no_reports")}</p>
      )}
      {c.recentReports?.map((r, i) => (
        <div key={i} className="fm-alert-item">
          <span className="fm-muted" style={{ fontSize: 12 }}>{t(`rk_${r.kind}`)}{r.city ? ` · ${r.city}` : ""} · {date(r.at, { day: "numeric", month: "short" })}</span>
          <p dir={r.lang === "ar" ? "rtl" : "ltr"}>{r.text}</p>
        </div>
      ))}
    </div>
  );
}

export default function DestinationPage() {
  const { slug } = useParams();
  const { t, pick, date, money, dir } = useI18n();
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState({ key: "", data: null, error: null });
  const key = `${slug}:${attempt}`;

  useEffect(() => {
    let live = true;
    getCountry(slug)
      .then((data) => live && setResult({ key, data, error: null }))
      .catch((error) => live && setResult({ key, data: null, error }));
    return () => {
      live = false;
    };
  }, [slug, key]);

  const c = result.key === key ? result.data?.country : null;
  usePageTitle(c ? pick(c.name) : "");

  useEffect(() => {
    if (c && window.location.hash === "#partager") document.getElementById("partager")?.scrollIntoView();
  }, [c]);

  if (result.key !== key) return <Status state="loading" />;
  if (result.error?.code === 404) return <Status state="notfound" notFoundText={t("de_not_found")} />;
  if (result.error) return <Status state="error" onRetry={() => setAttempt((a) => a + 1)} />;

  const contact = result.data.contact || {};
  const name = pick(c.name);
  const src = imageUrl(c.heroImage);
  const requirements = (c.requirements || []).map((r) => pick(r)).filter(Boolean);
  const notes = pick(c.notes);
  const Back = dir === "rtl" ? ArrowRight : ArrowLeft;

  return (
    <>
      <div className="fm-wrap fm-wrap--bleed">
        <div className="fm-dest-hero">{src && <img src={src} alt={name} />}</div>
      </div>
      <div className="fm-wrap">
        <div className="fm-dest">
          <div className="fm-stack" style={{ gap: 24 }}>
            <Link to="/" className="fm-link" style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
              <Back size={16} aria-hidden="true" /> {t("back_all")}
            </Link>
            <div className="fm-stack" style={{ gap: 10 }}>
              <span className="fm-eyebrow">{c.region}</span>
              <h1 className="fm-h1" style={{ fontSize: "clamp(36px, 7vw, 60px)" }}>{name}</h1>
              {pick(c.summary) && <p className="fm-lead">{pick(c.summary)}</p>}
              {c.fromPriceMad ? (
                <p className="fm-card-price">
                  <span className="fm-muted">{t("from")}</span>
                  <b className="fm-num">{money(c.fromPriceMad)}</b>
                  <span className="fm-muted">{t("per_person")}</span>
                </p>
              ) : null}
            </div>

            <div className="fm-panel">
              <h2 className="fm-h3">{t("de_entry")}</h2>
              <div className="fm-card-meta">
                <StatusChip status={c.entryStatus} large />
                {c.maxStayDays ? <span className="fm-chip">{t("de_stay", { n: c.maxStayDays })}</span> : null}
              </div>
              <p className="fm-muted" style={{ display: "flex", gap: 8, alignItems: "center" }}>
                <ShieldCheck size={16} aria-hidden="true" />
                {c.verifiedAt ? t("verified_on", { date: date(c.verifiedAt) }) : t("never_verified")}
              </p>
              {c.stale && <p className="fm-alert fm-alert--warn">{t("stale")}</p>}
              {requirements.length > 0 && (
                <>
                  <h3 style={{ fontSize: 15 }}>{t("de_requirements")}</h3>
                  <ul className="fm-list">{requirements.map((r, i) => <li key={i}><span>{r}</span></li>)}</ul>
                </>
              )}
              {notes && (
                <>
                  <h3 style={{ fontSize: 15 }}>{t("de_notes")}</h3>
                  <p style={{ whiteSpace: "pre-line" }}>{notes}</p>
                </>
              )}
              {c.sourceUrl && (
                <a className="fm-link" href={c.sourceUrl} target="_blank" rel="noreferrer" style={{ display: "inline-flex", gap: 6, alignItems: "center" }}>
                  {t("source")} <ExternalLink size={14} aria-hidden="true" />
                </a>
              )}
            </div>

            {c.cities?.length > 0 && (
              <div className="fm-stack" style={{ gap: 10 }}>
                <h2 className="fm-h3">{t("de_cities")}</h2>
                <div className="fm-card-meta">{c.cities.map((x) => <span key={x} className="fm-chip">{x}</span>)}</div>
              </div>
            )}

            <Community c={c} />

            <div id="partager" className="fm-panel fm-panel--line">
              <h2 className="fm-h3">{t("rp_title")}</h2>
              <p className="fm-muted">{t("rp_lead")}</p>
              <ReportForm countrySlug={c.slug} />
            </div>

            {c.heroCredit && <p className="fm-muted" style={{ fontSize: 12 }}>{t("de_photo")} : {c.heroCredit}</p>}
          </div>

          <aside className="fm-dest-aside">
            <div className="fm-panel fm-panel--line">
              <h2 className="fm-h3">{t("de_cta_title")}</h2>
              <p className="fm-muted">{t("de_cta_text")}</p>
              <WhatsAppButton href={waLink(contact.whatsapp, t("de_wa_message", { country: name }))}>{t("de_cta_wa")}</WhatsAppButton>
              <p className="fm-muted" style={{ fontSize: 13 }}>{t("de_planner_soon")}</p>
            </div>
          </aside>
        </div>
      </div>
    </>
  );
}

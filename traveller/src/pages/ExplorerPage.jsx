import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { Banknote, LifeBuoy, ShieldCheck, Users } from "lucide-react";
import { useI18n } from "../i18n.jsx";
import { usePageTitle } from "../lib/usePageTitle.js";
import StatusChip from "../components/StatusChip.jsx";
import { Status } from "./StaticPages.jsx";
import { getCountries, imageUrl } from "../lib/api.js";
import { STATUS_GROUPS, withinBudget } from "../lib/trip.js";

function CountryCard({ c, travelers, budget }) {
  const { t, pick, money, date } = useI18n();
  const over = !withinBudget(c, travelers, budget);
  const src = imageUrl(c.heroImage);
  return (
    <Link className="fm-card" to={`/destinations/${c.slug}`}>
      <div className="fm-card-photo">{src && <img src={src} alt={pick(c.name)} loading="lazy" />}</div>
      <div className="fm-card-body">
        <h3 className="fm-h3">{pick(c.name)}</h3>
        {c.cities?.length > 0 && <p className="fm-muted">{c.cities.join(" · ")}</p>}
        <div className="fm-card-meta">
          <StatusChip status={c.entryStatus} />
          {c.maxStayDays ? <span className="fm-chip">{t("days_n", { n: c.maxStayDays })}</span> : null}
          {over && <span className="fm-chip fm-chip--off">{t("ex_over_budget")}</span>}
        </div>
        {c.verifiedAt && <p className="fm-muted" style={{ fontSize: 12 }}>{t("verified_on", { date: date(c.verifiedAt) })}</p>}
        {c.fromPriceMad ? (
          <p className="fm-card-price">
            <span className="fm-muted">{t("from")}</span>
            <b className="fm-num">{money(c.fromPriceMad)}</b>
            <span className="fm-muted">{t("per_person")}</span>
          </p>
        ) : null}
      </div>
    </Link>
  );
}

function Community({ countries }) {
  const { t, pick } = useI18n();
  const top = countries
    .filter((c) => c.reports?.appointmentDelay?.count > 0 && c.reports.appointmentDelay.medianDays !== null)
    .sort((a, b) => b.reports.appointmentDelay.count - a.reports.appointmentDelay.count)
    .slice(0, 2);
  const first = countries[0];
  return (
    <div className="fm-note">
      <span className="fm-note-dot"><Users size={18} aria-hidden="true" /></span>
      <div className="fm-stack" style={{ gap: 8 }}>
        <b>{t("community_title")}</b>
        {top.length ? (
          top.map((c) => {
            const d = c.reports.appointmentDelay;
            const city = d.byCity?.[0]?.city;
            return (
              <p key={c.code} className="fm-muted" style={{ color: "var(--ink)" }}>
                {t("community_line", { country: pick(c.name), days: d.medianDays, n: d.count, city: city ? t("community_city", { city }) : "" })}
              </p>
            );
          })
        ) : (
          <p className="fm-muted" style={{ color: "var(--ink)" }}>{t("community_empty")}</p>
        )}
        {first && <Link className="fm-link" to={`/destinations/${first.slug}#partager`}>{t("community_cta")}</Link>}
      </div>
    </div>
  );
}

export default function ExplorerPage() {
  const { t } = useI18n();
  usePageTitle("");
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState({ attempt: -1, data: null, error: null });
  const [tab, setTab] = useState("all");
  const [travelers, setTravelers] = useState(2);
  const [budget, setBudget] = useState("");

  useEffect(() => {
    let live = true;
    getCountries()
      .then((data) => live && setResult({ attempt, data, error: null }))
      .catch((error) => live && setResult({ attempt, data: null, error }));
    return () => {
      live = false;
    };
  }, [attempt]);

  const loading = result.attempt !== attempt;
  const countries = useMemo(() => result.data?.countries ?? [], [result.data]);
  const budgetValue = Number(String(budget).replace(/\D/g, "")) || 0;
  const tabs = [
    ["all", t("tab_all")],
    ["free", t("tab_free")],
    ["simple", t("tab_simple")],
    ["visa", t("tab_visa")],
  ];
  const shown = countries
    .filter(STATUS_GROUPS[tab])
    .sort((a, b) => Number(!withinBudget(a, travelers, budgetValue)) - Number(!withinBudget(b, travelers, budgetValue)));

  return (
    <>
      <section className="fm-hero">
        <img src="/img/hero.jpg" alt="" fetchPriority="high" />
        <span className="fm-hero-credit">{t("ex_hero_credit")}</span>
        <div className="fm-wrap fm-hero-in">
          <span className="fm-eyebrow" style={{ color: "rgba(255,255,255,.85)" }}>{t("brand")}</span>
          <h1 className="fm-h1">
            {t("ex_title_a")} <em>{t("ex_title_em")}</em> {t("ex_title_b")}
          </h1>
          <p className="fm-lead">{t("ex_lead")}</p>
        </div>
      </section>

      <div className="fm-wrap">
        <form className="fm-search" onSubmit={(e) => e.preventDefault()} aria-label={t("nav_explore")}>
          <div className="fm-field">
            <span className="fm-field-label">{t("ex_passport")}</span>
            <b>{t("ex_passport_value")}</b>
          </div>
          <div className="fm-field">
            <label htmlFor="fm-travelers">{t("ex_travelers")}</label>
            <select id="fm-travelers" value={travelers} onChange={(e) => setTravelers(Number(e.target.value))}>
              {[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => <option key={n} value={n}>{n}</option>)}
            </select>
          </div>
          <div className="fm-field fm-field--wide">
            <label htmlFor="fm-budget">{t("ex_budget")}</label>
            <input id="fm-budget" inputMode="numeric" placeholder={t("ex_budget_ph")} value={budget} onChange={(e) => setBudget(e.target.value)} />
          </div>
        </form>

        <div className="fm-section" style={{ paddingTop: 24 }}>
          <div className="fm-stack" style={{ gap: 20 }}>
            <div className="fm-tabs" role="tablist" aria-label={t("de_entry")}>
              {tabs.map(([key, label]) => (
                <button key={key} type="button" role="tab" aria-selected={tab === key} onClick={() => setTab(key)}>
                  {label}
                </button>
              ))}
            </div>

            {loading ? (
              <Status state="loading" />
            ) : result.error ? (
              <Status state="error" onRetry={() => setAttempt((a) => a + 1)} />
            ) : countries.length === 0 ? (
              <p className="fm-lead">{t("ex_none_yet")}</p>
            ) : shown.length === 0 ? (
              <p className="fm-lead">{t("ex_empty")}</p>
            ) : (
              <>
                <p className="fm-muted">{t("ex_count", { n: shown.length })}</p>
                <div className="fm-grid">
                  {shown.map((c) => <CountryCard key={c.code} c={c} travelers={travelers} budget={budgetValue} />)}
                </div>
              </>
            )}

            {!loading && !result.error && <Community countries={countries} />}
          </div>
        </div>
      </div>

      <section className="fm-section" style={{ background: "var(--paper-2)" }}>
        <div className="fm-wrap fm-stack" style={{ gap: 28 }}>
          <h2 className="fm-h2">{t("pr_title")}</h2>
          <div className="fm-promises">
            {[
              [ShieldCheck, "pr1"],
              [Banknote, "pr2"],
              [LifeBuoy, "pr3"],
            ].map(([Icon, key]) => (
              <div key={key} className="fm-promise" style={{ background: "var(--paper)" }}>
                <span className="fm-promise-ico"><Icon size={20} aria-hidden="true" /></span>
                <h3 className="fm-h3">{t(`${key}_t`)}</h3>
                <p className="fm-muted">{t(`${key}_d`)}</p>
              </div>
            ))}
          </div>
        </div>
      </section>
    </>
  );
}

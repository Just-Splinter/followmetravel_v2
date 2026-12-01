import { useEffect, useRef, useState } from "react";
import { useParams, useSearchParams } from "react-router-dom";
import { FileText, Hotel, Phone, Users, WifiOff } from "lucide-react";
import { useI18n } from "../i18n.jsx";
import { WhatsAppButton } from "../components/Layout.jsx";
import { usePageTitle } from "../lib/usePageTitle.js";
import { Status } from "./StaticPages.jsx";
import { getPass, loadPassOffline, readAlert, savePassOffline } from "../lib/api.js";
import { localToday, programDay, tripPhase, waLink } from "../lib/trip.js";

const LEVEL_CHIP = { info: "info", action: "hot", resolved: "ok" };

function Day({ day, title }) {
  const { t } = useI18n();
  return (
    <div className="fm-day">
      {title && <span className="fm-eyebrow">{title}</span>}
      <b>{day.title}</b>
      {day.theme && <span className="fm-muted">{day.theme}</span>}
      {day.activities?.length > 0 && (
        <ul className="fm-list">
          {day.activities.map((a, i) => (
            <li key={i}><span>{a.label}{a.optional ? <span className="fm-muted"> ({t("pa_optional")})</span> : null}</span></li>
          ))}
        </ul>
      )}
    </div>
  );
}

function phaseText(t, phase) {
  if (phase.phase === "before") return phase.daysToGo === 1 ? t("pa_before_one") : t("pa_before", { n: phase.daysToGo });
  if (phase.phase === "during") return t("pa_during", { day: phase.day, total: phase.totalDays });
  if (phase.phase === "after") return t("pa_after");
  return "";
}

export default function PassPage() {
  const { id } = useParams();
  const [params] = useSearchParams();
  const token = params.get("t") || "";
  const { t, date } = useI18n();
  usePageTitle("Follow Me Pass");
  const [attempt, setAttempt] = useState(0);
  const key = `${id}:${token}:${attempt}`;
  const [result, setResult] = useState({ key: "", pass: null, offlineAt: null, error: null });
  const marked = useRef(new Set());

  useEffect(() => {
    let live = true;
    getPass(id, token)
      .then((pass) => {
        if (!live) return;
        savePassOffline(id, pass);
        setResult({ key, pass, offlineAt: null, error: null });
      })
      .catch((error) => {
        if (!live) return;
        // Sans réseau sur place : la dernière version enregistrée sur l'appareil.
        const saved = error?.type === "network_error" ? loadPassOffline(id) : null;
        setResult(saved ? { key, pass: saved.pass, offlineAt: saved.savedAt, error: null } : { key, pass: null, offlineAt: null, error });
      });
    return () => {
      live = false;
    };
  }, [id, token, key]);

  // Les alertes affichées sont marquées lues (une fois, et seulement en ligne).
  const pass = result.key === key ? result.pass : null;
  useEffect(() => {
    if (!pass || result.offlineAt) return;
    for (const a of pass.alerts || []) {
      if (a.read || marked.current.has(a.id)) continue;
      marked.current.add(a.id);
      readAlert(id, a.id, token).catch(() => {});
    }
  }, [pass, result.offlineAt, id, token]);

  if (result.key !== key) return <Status state="loading" />;
  if (result.error?.code === 404 || !token) return <Status state="notfound" notFoundText={t("pa_not_found")} />;
  if (result.error) return <Status state="error" onRetry={() => setAttempt((a) => a + 1)} />;

  const phase = tripPhase(pass.start, pass.end, localToday());
  const today = phase.phase === "during" ? programDay(pass.program, phase.day) : phase.phase === "before" ? programDay(pass.program, 1) : null;
  const unread = (pass.alerts || []).filter((a) => !a.read);
  const alerts = [...unread, ...(pass.alerts || []).filter((a) => a.read)];
  const agency = pass.agency || {};
  const waText = t("pa_whatsapp_msg", { ref: pass.ref || pass.title });

  return (
    <>
      <section className="fm-pass-head">
        <div className="fm-wrap fm-stack" style={{ gap: 12 }}>
          <span className="fm-pass-badge">{t("pa_badge")}</span>
          <h1 className="fm-h2">{pass.title}</h1>
          <p style={{ color: "var(--paper-on-ink)" }}>
            {[pass.country, pass.start && `${date(pass.start, { day: "numeric", month: "short" })} → ${date(pass.end || pass.start, { day: "numeric", month: "short", year: "numeric" })}`].filter(Boolean).join(" · ")}
          </p>
          {phaseText(t, phase) && <p style={{ color: "#fff", fontWeight: 600 }}>{phaseText(t, phase)}</p>}
        </div>
      </section>

      <div className="fm-wrap fm-pass-body">
        <div className="fm-stack" style={{ gap: 14 }}>
          {result.offlineAt && (
            <p className="fm-alert fm-alert--warn" style={{ display: "flex", gap: 8, alignItems: "center" }}>
              <WifiOff size={16} aria-hidden="true" /> {t("pa_offline", { date: date(result.offlineAt, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) })}
            </p>
          )}

          <div className="fm-pass-card fm-pass-card--raised">
            <h2 className="fm-h3">{t("pa_alerts")}</h2>
            {alerts.length === 0 ? (
              <p className="fm-muted">{t("pa_no_alerts")}</p>
            ) : (
              alerts.map((a) => (
                <div key={a.id} className={`fm-alert-item ${a.read ? "" : "is-unread"}`}>
                  <div className="fm-card-meta">
                    <span className={`fm-chip fm-chip--${LEVEL_CHIP[a.level] || "off"}`}>{t(`al_${a.level}`)}</span>
                    <span className="fm-muted" style={{ fontSize: 12 }}>{date(a.at, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}</span>
                  </div>
                  <b>{a.title}</b>
                  {a.body && <p style={{ whiteSpace: "pre-line" }}>{a.body}</p>}
                </div>
              ))
            )}
          </div>

          <div className="fm-pass-card">
            <h2 className="fm-h3">{phase.phase === "during" ? t("pa_today") : t("pa_program")}</h2>
            {pass.program?.length ? (
              <>
                {today && <Day day={today} title={phase.phase === "during" ? t("pa_day_n", { n: phase.day }) : t("pa_first_day")} />}
                <details open={!today}>
                  <summary className="fm-link" style={{ cursor: "pointer" }}>{t("pa_program")}{pass.itineraryTitle ? ` · ${pass.itineraryTitle}` : ""}</summary>
                  {pass.program.map((d, i) => <Day key={i} day={d} title={t("pa_day_n", { n: d.num || i + 1 })} />)}
                </details>
              </>
            ) : (
              <p className="fm-muted">{t("pa_no_program")}</p>
            )}
          </div>

          {pass.documents?.length > 0 && (
            <div className="fm-pass-card">
              <h2 className="fm-h3">{t("pa_documents")}</h2>
              {pass.documents.map((d) => (
                <a key={d.type} className="fm-row" href={d.url} target="_blank" rel="noreferrer">
                  <FileText size={18} aria-hidden="true" />
                  <span>{t(`doc_${d.type}`)}</span>
                </a>
              ))}
            </div>
          )}
        </div>

        <div className="fm-stack" style={{ gap: 14 }}>
          <div className="fm-pass-card">
            <h2 className="fm-h3">{t("pa_contacts")}</h2>
            {pass.advisor && (
              <p><span className="fm-muted">{t("pa_advisor")} : </span><b>{pass.advisor}</b></p>
            )}
            {(pass.emergency || []).map((c, i) => (
              <a key={i} className="fm-row" href={`tel:${c.phone.replace(/\s/g, "")}`}>
                <Phone size={18} aria-hidden="true" />
                <span><b>{c.label}</b><br /><span className="fm-muted fm-num" dir="ltr">{c.phone}</span></span>
              </a>
            ))}
            <p className="fm-muted">{t("pa_agency")} : {agency.name}</p>
            <div className="fm-actions">
              <WhatsAppButton href={waLink(agency.whatsapp, waText)}>{t("whatsapp")}</WhatsAppButton>
              {agency.phones?.[0] && (
                <a className="fm-btn fm-btn--ghost" href={`tel:${agency.phones[0].replace(/\s/g, "")}`}>
                  <Phone size={18} aria-hidden="true" /> {t("call")}
                </a>
              )}
            </div>
            {agency.phones?.[0] && <p className="fm-muted fm-num" dir="ltr" style={{ userSelect: "all" }}>{agency.phones[0]}</p>}
          </div>

          {(pass.travelers?.length > 0 || pass.hotels?.length > 0) && (
            <div className="fm-pass-card">
              {pass.travelers?.length > 0 && (
                <>
                  <h2 className="fm-h3" style={{ display: "flex", gap: 8, alignItems: "center" }}><Users size={18} aria-hidden="true" />{t("pa_travelers")}</h2>
                  <p>{pass.travelers.join(", ")}</p>
                </>
              )}
              {pass.hotels?.length > 0 && (
                <>
                  <h2 className="fm-h3" style={{ display: "flex", gap: 8, alignItems: "center" }}><Hotel size={18} aria-hidden="true" />{t("pa_hotels")}</h2>
                  <ul className="fm-list">{pass.hotels.map((h, i) => <li key={i}><span>{h.name}{h.city ? ` · ${h.city}` : ""}</span></li>)}</ul>
                </>
              )}
            </div>
          )}
        </div>
      </div>
    </>
  );
}

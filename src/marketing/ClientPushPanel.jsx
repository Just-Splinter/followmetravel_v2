import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useLocale } from "./i18n";
import { pushT } from "./pushI18n";
import InstallApp from "./InstallApp";
import { currentSubscription, endpointHash } from "../services/push";
import { currentEnvironment, getClientPrefs, listClientDevices, removeClientDevice, saveClientPrefs, subscribeHere } from "../services/pushPublic";
import "./push.css";

/**
 * Espace client → Notifications : notifications de service des dossiers
 * (réservation confirmée, documents, rappel d'échéance, message de l'agence)
 * sur les appareils du client, réglables type par type ; lien vers la
 * gestion des offres de ce navigateur ; installation de l'app.
 */
export default function ClientPushPanel() {
  const { locale } = useLocale();
  const t = pushT(locale);
  const navigate = useNavigate();
  const [env, setEnv] = useState(() => currentEnvironment());
  const [data, setData] = useState({ status: "loading", prefs: [], devices: [] });
  const [thisHash, setThisHash] = useState("");
  const [busy, setBusy] = useState(null);
  const [note, setNote] = useState(null);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const [prefs, devices, sub] = await Promise.all([getClientPrefs(locale), listClientDevices(), currentSubscription()]);
        const hash = sub ? await endpointHash(sub.endpoint) : "";
        if (alive) {
          setThisHash(hash);
          setData({ status: "ready", prefs, devices });
        }
      } catch (e) {
        if (alive) setData({ status: e?.code === 404 ? "unavailable" : "error", prefs: [], devices: [] });
      }
    })();
    return () => { alive = false; };
  }, [locale, reload]);

  const here = data.devices.some((d) => thisHash && d.endpointHash === thisHash);

  const enable = async () => {
    setBusy("enable");
    setNote(null);
    try {
      await subscribeHere({ interests: {}, marketing: false, lang: locale, consentText: t("cl_consent") });
      setReload((n) => n + 1);
    } catch (e) {
      const denied = currentEnvironment() === "denied" || e?.name === "NotAllowedError";
      setEnv(currentEnvironment());
      setNote({ tone: "bad", text: denied ? t("offer_denied") : t("offer_error") });
    } finally {
      setBusy(null);
    }
  };

  const toggle = async (p) => {
    setBusy(p.event);
    setData((d) => ({ ...d, prefs: d.prefs.map((x) => (x.event === p.event ? { ...x, enabled: !p.enabled } : x)) }));
    try {
      const prefs = await saveClientPrefs([{ event: p.event, enabled: !p.enabled }], locale);
      setData((d) => ({ ...d, prefs }));
    } catch {
      setData((d) => ({ ...d, prefs: d.prefs.map((x) => (x.event === p.event ? p : x)) }));
      setNote({ tone: "bad", text: t("offer_error") });
    } finally {
      setBusy(null);
    }
  };

  const remove = async (d) => {
    setBusy(d.id);
    try {
      await removeClientDevice(d.id);
      setData((s) => ({ ...s, devices: s.devices.filter((x) => x.id !== d.id) }));
    } catch {
      setNote({ tone: "bad", text: t("offer_error") });
    } finally {
      setBusy(null);
    }
  };

  if (data.status === "loading") return null;
  if (data.status !== "ready") return <section className="mk-push-card"><h2>{t("cl_title")}</h2><p>{t("cl_unavailable")}</p></section>;

  return (
    <div className="mk-push-client">
      <section className="mk-push-card">
        <h2>{t("cl_title")}</h2>
        <p>{t("cl_lead")}</p>
        {note && <p className={`mk-push-note is-${note.tone}`} role="status">{note.text}</p>}
        {env === "ios-install" ? (
          <>
            <p className="mk-push-note"><b>{t("ios_t")}</b></p>
            <ol className="mk-push-steps">{t("ios_steps").map((s) => <li key={s}>{s}</li>)}</ol>
          </>
        ) : ["unsupported", "ios-old"].includes(env) ? (
          <p className="mk-push-note">{t("mg_unsupported")}</p>
        ) : env === "denied" ? (
          <p className="mk-push-note is-bad">{t("offer_denied")}</p>
        ) : here ? (
          <p className="mk-push-note is-ok">{t("cl_on")}</p>
        ) : (
          <>
            <div className="mk-push-row">
              <button type="button" className="mk-btn mk-btn--sm mk-btn--action" onClick={enable} disabled={!!busy}>{t("cl_enable")}</button>
            </div>
            <p className="mk-push-note" style={{ fontSize: 12 }}>
              {t("cl_consent")} <a href="/legal/confidentialite" onClick={(e) => { e.preventDefault(); navigate("/legal/confidentialite"); }}>{t("offer_privacy")}</a>
            </p>
          </>
        )}
      </section>

      <section className="mk-push-card">
        <h2>{t("cl_types")}</h2>
        <ul className="mk-push-toggles">
          {data.prefs.map((p) => (
            <li key={p.event}>
              <div>
                <b id={`pf-push-${p.event}`}>{p.label}</b>
                <span>{p.description}</span>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={!!p.enabled}
                aria-labelledby={`pf-push-${p.event}`}
                className="mk-push-switch"
                disabled={busy === p.event}
                onClick={() => toggle(p)}
              />
            </li>
          ))}
        </ul>
      </section>

      <section className="mk-push-card">
        <h2>{t("cl_devices")}</h2>
        {data.devices.length === 0 ? <p>{t("cl_no_devices")}</p> : (
          <ul className="mk-push-topics">
            {data.devices.map((d) => (
              <li key={d.id}>
                <span>{d.label}{d.endpointHash === thisHash ? " ·  ✓" : ""}</span>
                <button type="button" className="mk-push-link" disabled={!!busy} onClick={() => remove(d)}>{t("cl_remove")}</button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="mk-push-card">
        <h2>{t("cl_offers")}</h2>
        <p>
          <a className="mk-push-link" href="/notifications" onClick={(e) => { e.preventDefault(); navigate("/notifications"); }}>{t("offer_manage")}</a>
        </p>
        <div className="mk-push-row"><InstallApp /></div>
      </section>
    </div>
  );
}

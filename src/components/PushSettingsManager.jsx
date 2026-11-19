import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { BellRing, ShieldAlert } from "lucide-react";
import { getPushSettings, regenerateKeys, savePushSubject } from "../services/push";
import { pushErrorText } from "../services/pushFormat";
import { AdminFormSkeleton } from "./skeleton/AdminSkeletons";
import "../pages/notifications/notifications.css";

const formatDate = (iso) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleString("fr-FR", { dateStyle: "medium", timeStyle: "short" });
};

/**
 * Paramètres → Notifications push (admin) : contact envoyé aux services push
 * (VAPID « subject »), clés VAPID (régénération), chiffres des 30 derniers
 * jours. Les préférences personnelles sont dans « Mes notifications ».
 */
export default function PushSettingsManager() {
  const [state, setState] = useState({ status: "loading", settings: null, error: null });
  const [subject, setSubject] = useState("");
  const [busy, setBusy] = useState(null); // "subject" | "keys"
  const [result, setResult] = useState(null);
  const [confirm, setConfirm] = useState(false);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let alive = true;
    getPushSettings()
      .then((settings) => {
        if (!alive) return;
        setState({ status: "ready", settings, error: null });
        setSubject(settings?.subjectIsDefault ? "" : String(settings?.subject || "").replace(/^mailto:/, ""));
      })
      .catch((e) => alive && setState({ status: e?.code === 404 ? "unavailable" : "error", settings: null, error: pushErrorText(e, "Chargement impossible.") }));
    return () => { alive = false; };
  }, [reload]);

  const s = state.settings;

  const saveSubject = async () => {
    setBusy("subject");
    setResult(null);
    try {
      const settings = await savePushSubject(subject.trim());
      setState((st) => ({ ...st, settings }));
      setResult({ tone: "ok", text: settings.subjectIsDefault ? "Contact par défaut rétabli (email de l'agence)." : "Contact enregistré." });
    } catch (e) {
      setResult({ tone: "error", text: pushErrorText(e, "Enregistrement impossible.") });
    } finally {
      setBusy(null);
    }
  };

  const regenerate = async () => {
    setConfirm(false);
    setBusy("keys");
    setResult(null);
    try {
      const r = await regenerateKeys();
      setResult({ tone: "info", text: `Nouvelles clés créées. ${r.removed} abonnement${r.removed > 1 ? "s" : ""} supprimé${r.removed > 1 ? "s" : ""} : chaque membre doit réactiver les notifications sur ses appareils.` });
      setReload((n) => n + 1);
    } catch (e) {
      setResult({ tone: "error", text: pushErrorText(e, "Régénération impossible.") });
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="cms-section">
      <div className="cms-section-head">
        <div className="cms-section-text">
          <h2 className="cms-section-title">Notifications push</h2>
          <p className="cms-section-desc">Notifications envoyées aux téléphones et ordinateurs de l'équipe, sans service tiers. Réservé à l'administrateur.</p>
        </div>
        <div className="cms-section-actions">
          <Link to="/dashboard/notifications" className="em-btn-secondary cms-btn-sm">
            <BellRing size={15} strokeWidth={1.8} aria-hidden="true" /> Mes notifications
          </Link>
        </div>
      </div>

      {state.status === "loading" && <AdminFormSkeleton sections={2} fields={2} />}
      {state.status === "error" && (
        <div className="cms-card cms-card-empty">
          <p className="cms-status-bar error" role="alert">{state.error}</p>
          <button className="em-btn-secondary cms-btn-sm" onClick={() => setReload((n) => n + 1)}>Réessayer</button>
        </div>
      )}
      {state.status === "unavailable" && (
        <section className="cms-card">
          <div className="cms-card-head">
            <div>
              <h3 className="cms-card-title">Disponible après la mise à jour de l'API</h3>
              <p className="cms-card-desc">L'API en service ne gère pas encore les notifications push.</p>
            </div>
            <span className="cms-pill warn">Mise à jour requise</span>
          </div>
        </section>
      )}

      {state.status === "ready" && s && (
        <>
          {result && <p className={`cms-status-bar ${result.tone}`} role={result.tone === "error" ? "alert" : "status"}>{result.text}</p>}

          <section className="cms-card">
            <div className="cms-card-head">
              <div>
                <h3 className="cms-card-title">Activité</h3>
                <p className="cms-card-desc">Appareils abonnés et notifications des 30 derniers jours.</p>
              </div>
            </div>
            <div className="cms-card-body">
              <div className="pn-settings-grid">
                <div className="pn-stat"><span>Appareils de l'équipe</span><b>{s.subscriptions?.staff ?? 0}</b></div>
                <div className="pn-stat"><span>Injoignables</span><b>{s.subscriptions?.failing ?? 0}</b></div>
                <div className="pn-stat"><span>Notifications (30 j)</span><b>{s.last30Days?.messages ?? 0}</b></div>
                <div className="pn-stat"><span>Reçues · ouvertes</span><b>{s.last30Days?.delivered ?? 0} · {s.last30Days?.clicked ?? 0}</b></div>
              </div>
            </div>
          </section>

          <section className="cms-card">
            <div className="cms-card-head">
              <div>
                <h3 className="cms-card-title">Contact de l'agence</h3>
                <p className="cms-card-desc">Adresse transmise à Google, Apple et Mozilla avec chaque notification, pour vous joindre en cas de problème.</p>
              </div>
              <span className="cms-pill ok">{s.subjectIsDefault ? "Par défaut" : "Personnalisé"}</span>
            </div>
            <div className="cms-card-body cms-integration-body">
              <div className="cms-integration-row">
                <label className="cms-field" htmlFor="push-subject">
                  <span className="cms-field-label">Email ou URL https://</span>
                  <input
                    id="push-subject"
                    className="cms-input"
                    value={subject}
                    onChange={(e) => setSubject(e.target.value)}
                    placeholder={String(s.defaultSubject || "").replace(/^mailto:/, "")}
                    disabled={!!busy}
                    autoComplete="off"
                  />
                </label>
                <div className="cms-integration-actions">
                  <button className="em-primary-btn cms-btn-sm" onClick={saveSubject} disabled={!!busy}>
                    {busy === "subject" ? "Enregistrement…" : "Enregistrer"}
                  </button>
                </div>
              </div>
              <p className="cms-help">Vide : email de la fiche agence ({String(s.defaultSubject || "").replace(/^mailto:/, "")}).</p>
            </div>
          </section>

          <section className="cms-card">
            <div className="cms-card-head">
              <div>
                <h3 className="cms-card-title">Clés de notification (VAPID)</h3>
                <p className="cms-card-desc">
                  Créées automatiquement{s.keysCreatedAt ? ` le ${formatDate(s.keysCreatedAt)}` : ""}{s.keysCreatedBy ? ` par ${s.keysCreatedBy}` : ""}. La clé privée reste chiffrée sur le serveur.
                </p>
              </div>
            </div>
            <div className="cms-card-body cms-integration-body">
              <p className="cms-help">Clé publique :</p>
              <p className="pn-key">{s.publicKey}</p>
              <div>
                <button className="em-btn-secondary cms-btn-sm cms-btn-danger-text" onClick={() => setConfirm(true)} disabled={!!busy}>
                  {busy === "keys" ? "Régénération…" : "Régénérer les clés"}
                </button>
              </div>
            </div>
          </section>
        </>
      )}

      {confirm && (
        <div className="em-modal-backdrop" style={{ alignItems: "center" }} onClick={(e) => e.target === e.currentTarget && setConfirm(false)}>
          <div className="em-confirm" role="alertdialog" aria-modal="true" aria-labelledby="push-regen-title">
            <div className="em-confirm-icon"><ShieldAlert size={22} strokeWidth={1.8} /></div>
            <div className="em-confirm-title" id="push-regen-title">Régénérer les clés de notification ?</div>
            <div className="em-confirm-text">
              <p style={{ margin: 0 }}>
                Tous les abonnements actuels ({s?.subscriptions?.staff ?? 0} appareil{(s?.subscriptions?.staff ?? 0) > 1 ? "s" : ""} de l'équipe) seront supprimés :
                chaque membre devra réactiver les notifications sur ses appareils.
              </p>
              <p style={{ margin: "8px 0 0" }}>À faire seulement si la clé privée a pu être exposée.</p>
            </div>
            <div className="em-confirm-actions">
              <button className="em-btn-secondary" onClick={() => setConfirm(false)} autoFocus>Annuler</button>
              <button className="em-btn-danger" onClick={regenerate}>Régénérer</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

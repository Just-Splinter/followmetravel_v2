import { useEffect, useState } from "react";
import { KeyRound, ShieldAlert } from "lucide-react";
import { request } from "../services/api";
import AiModelsManager from "./AiModelsManager";
import { AdminFormSkeleton } from "./skeleton/AdminSkeletons";

/**
 * Paramètres → Intégrations (admin) : clés DeepSeek, OpenRouter et Google
 * Places de l'API. Le serveur ne renvoie jamais une clé (4 derniers
 * caractères au plus) ; le champ de saisie n'est jamais pré-rempli et est
 * vidé après chaque enregistrement. Rien de ce qui est saisi n'est
 * journalisé ni gardé ailleurs que dans l'état local du champ.
 */

const BASE = "/v1/settings/integrations";

// Affiché tant que l'API déployée n'a pas les routes (404).
const UPCOMING = [
  { name: "DEEPSEEK_API_KEY", label: "DeepSeek", usedFor: "Traduction automatique, agents de l'éditeur et SEO (par défaut)" },
  { name: "OPENROUTER_API_KEY", label: "OpenRouter", usedFor: "Import de brochures PDF et repli des fonctions DeepSeek (par défaut)" },
  { name: "GOOGLE_PLACES_API_KEY", label: "Google Places", usedFor: "Avis Google de la page d'accueil" },
  { name: "KAPSO_API_KEY", label: "Kapso (WhatsApp)", usedFor: "Envoi et réception des messages WhatsApp (notifications, inbox, agent)" },
  { name: "KAPSO_WEBHOOK_SECRET", label: "Kapso — secret du webhook", usedFor: "Vérification de la signature des webhooks WhatsApp reçus de Kapso" },
];

/** Adresse du webhook à déclarer chez Kapso (API de production). */
const KAPSO_WEBHOOK_URL = "https://api-followmetravel.oneiro-lego.com/v1/whatsapp/webhook";

/** Aide propre à certaines clés (où la trouver, ce qui reste à faire ailleurs). */
const KEY_HINTS = {
  KAPSO_API_KEY: (
    <>
      Clé du projet Kapso (app.kapso.ai → API keys). Le test vérifie la clé avec le numéro WhatsApp renseigné dans{" "}
      <a href="/dashboard/whatsapp?tab=automatisations">WhatsApp → Automatisations</a> (Phone Number ID).
    </>
  ),
  KAPSO_WEBHOOK_SECRET: (
    <>
      Secret affiché par Kapso à la création du webhook. URL à déclarer chez Kapso : <code>{KAPSO_WEBHOOK_URL}</code> (événements
      whatsapp.message.*, whatsapp.conversation.ended, whatsapp.contact.*). Suivi des webhooks reçus :{" "}
      <a href="/dashboard/whatsapp?tab=automatisations">WhatsApp → Automatisations</a>.
    </>
  ),
};

/** Mêmes règles que l'API (api/src/secrets/secrets.crypto.ts) : message d'erreur, ou null. */
function checkValue(raw) {
  const value = raw.trim();
  if (!value) return "Saisissez une clé.";
  if (!/^[\x21-\x7E]+$/.test(value)) return "Clé invalide : espaces, retours à la ligne et caractères spéciaux non acceptés.";
  if (value.length < 20 || value.length > 256) return "Clé invalide : 20 à 256 caractères attendus.";
  return null;
}

const formatDate = (iso) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleString("fr-FR", { dateStyle: "medium", timeStyle: "short" });
};

function StatusPill({ item }) {
  if (item.source === "dashboard") {
    return <span className="cms-pill ok">Active — saisie dans le dashboard ··· {item.last4}</span>;
  }
  if (item.source === "environment") return <span className="cms-pill ok">Active — variable d'environnement</span>;
  return <span className="cms-pill muted">Non configurée</span>;
}

function ConfirmModal({ title, children, confirmLabel, danger, onConfirm, onClose }) {
  return (
    <div className="em-modal-backdrop" style={{ alignItems: "center" }} onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="em-confirm" role="alertdialog" aria-modal="true" aria-labelledby="integration-confirm-title">
        <div className="em-confirm-icon"><ShieldAlert size={22} strokeWidth={1.8} /></div>
        <div className="em-confirm-title" id="integration-confirm-title">{title}</div>
        <div className="em-confirm-text">{children}</div>
        <div className="em-confirm-actions">
          <button className="em-btn-secondary" onClick={onClose} autoFocus>Annuler</button>
          <button className={danger ? "em-btn-danger" : "em-primary-btn"} onClick={onConfirm}>{confirmLabel}</button>
        </div>
      </div>
    </div>
  );
}

const errorText = (e, fallback) => {
  if (e?.code === 429) return "Trop de tentatives : patientez quelques minutes avant de réessayer.";
  if (e?.code === 403) return "Action réservée à l'administrateur.";
  return e?.message || fallback;
};

function IntegrationCard({ item, onUpdated }) {
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(null); // "test" | "save" | "delete"
  const [result, setResult] = useState(null); // { tone: "ok" | "error" | "info", text }
  const [confirm, setConfirm] = useState(null); // { kind: "save", message } | { kind: "delete" }
  const inputId = `integration-${item.name}`;

  const runTest = async (candidate) => {
    const res = await request("POST", `${BASE}/${item.name}/test`, { body: candidate ? { value: candidate } : {} });
    return { ok: !!res?.ok, message: res?.message || (res?.ok ? "Clé acceptée." : "Test échoué.") };
  };

  const test = async () => {
    const candidate = value.trim();
    if (candidate) {
      const invalid = checkValue(value);
      if (invalid) return setResult({ tone: "error", text: invalid });
    }
    setBusy("test");
    setResult(null);
    try {
      const out = await runTest(candidate);
      setResult({ tone: out.ok ? "ok" : "error", text: `${candidate ? "Clé saisie" : "Clé actuelle"} : ${out.message}` });
    } catch (e) {
      setResult({ tone: "error", text: errorText(e, "Test impossible.") });
    } finally {
      setBusy(null);
    }
  };

  const persist = async () => {
    setConfirm(null);
    setBusy("save");
    try {
      const updated = await request("PUT", `${BASE}/${item.name}`, { body: { value: value.trim() } });
      setValue("");
      onUpdated(updated);
      setResult({ tone: "ok", text: `Clé enregistrée (··· ${updated?.last4 ?? ""}). Elle est utilisée immédiatement.` });
    } catch (e) {
      setResult({ tone: "error", text: errorText(e, "Enregistrement impossible.") });
    } finally {
      setBusy(null);
    }
  };

  // Test automatique avant l'enregistrement ; confirmation si le test échoue.
  const save = async () => {
    const invalid = checkValue(value);
    if (invalid) return setResult({ tone: "error", text: invalid });
    setBusy("save");
    setResult({ tone: "info", text: "Test de la clé avant l'enregistrement…" });
    let out;
    try {
      out = await runTest(value.trim());
    } catch (e) {
      out = { ok: false, message: errorText(e, "Test impossible.") };
    }
    if (out.ok) return persist();
    setBusy(null);
    setResult({ tone: "error", text: out.message });
    setConfirm({ kind: "save", message: out.message });
  };

  const remove = async () => {
    setConfirm(null);
    setBusy("delete");
    setResult(null);
    try {
      const updated = await request("DELETE", `${BASE}/${item.name}`);
      onUpdated(updated);
      setResult({
        tone: "info",
        text: updated?.source === "environment" ? "Clé supprimée : la variable d'environnement a repris le relais." : "Clé supprimée : la fonction est désactivée.",
      });
    } catch (e) {
      setResult({ tone: "error", text: errorText(e, "Suppression impossible.") });
    } finally {
      setBusy(null);
    }
  };

  const updated = item.updatedAt && item.source === "dashboard"
    ? `Modifiée le ${formatDate(item.updatedAt)}${item.updatedBy ? ` par ${item.updatedBy}` : ""}`
    : item.source === "environment"
      ? "Définie dans la configuration du serveur (Secret Kubernetes api-env)."
      : "Aucune clé : la fonction est désactivée.";

  return (
    <section className="cms-card" id={`integration-card-${item.name}`}>
      <div className="cms-card-head">
        <div>
          <h3 className="cms-card-title">{item.label}</h3>
          <p className="cms-card-desc">{item.usedFor}</p>
        </div>
        <StatusPill item={item} />
      </div>
      <div className="cms-card-body cms-integration-body">
        <p className="cms-help">{updated}</p>
        {KEY_HINTS[item.name] && <p className="cms-help">{KEY_HINTS[item.name]}</p>}
        {item.unreadable && (
          <p className="cms-status-bar error" style={{ margin: 0 }}>
            La clé enregistrée dans le dashboard est illisible (clé de chiffrement du serveur changée) : ressaisissez-la.
          </p>
        )}
        <div className="cms-integration-row">
          <label className="cms-field" htmlFor={inputId}>
            <span className="cms-field-label">{item.source === "dashboard" ? "Remplacer la clé" : "Nouvelle clé"}</span>
            <input
              id={inputId}
              name={`integration-${item.name.toLowerCase()}`}
              type="password"
              className="cms-input cms-integration-input"
              value={value}
              onChange={(e) => setValue(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && !busy && value.trim() && save()}
              autoComplete="off"
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
              data-1p-ignore="true"
              data-lpignore="true"
              placeholder={item.configured ? "Laisser vide pour garder la clé actuelle" : "Coller la clé ici"}
              disabled={!!busy}
            />
          </label>
          <div className="cms-integration-actions">
            <button
              className="em-btn-secondary cms-btn-sm"
              onClick={test}
              disabled={!!busy || (!value.trim() && !item.configured)}
              title={value.trim() ? "Tester la clé saisie" : "Tester la clé actuelle"}
            >
              {busy === "test" ? "Test…" : "Tester"}
            </button>
            <button className="em-primary-btn cms-btn-sm" onClick={save} disabled={!!busy || !value.trim()}>
              {busy === "save" ? "Enregistrement…" : "Enregistrer"}
            </button>
            {item.source === "dashboard" && (
              <button className="em-btn-secondary cms-btn-sm cms-btn-danger-text" onClick={() => setConfirm({ kind: "delete" })} disabled={!!busy}>
                {busy === "delete" ? "Suppression…" : "Supprimer"}
              </button>
            )}
          </div>
        </div>
        {result && (
          <p className={`cms-status-bar ${result.tone}`} role={result.tone === "error" ? "alert" : "status"} style={{ margin: 0 }}>
            {result.text}
          </p>
        )}
      </div>

      {confirm?.kind === "save" && (
        <ConfirmModal
          title="Le test de la clé a échoué"
          confirmLabel="Enregistrer quand même"
          onConfirm={persist}
          onClose={() => setConfirm(null)}
        >
          <p style={{ margin: 0 }}>{confirm.message}</p>
          <p style={{ margin: "8px 0 0" }}>
            Enregistrer cette clé remplacera la clé actuelle de <strong>{item.label}</strong> : {item.usedFor.toLowerCase()} risque de ne plus fonctionner.
          </p>
        </ConfirmModal>
      )}
      {confirm?.kind === "delete" && (
        <ConfirmModal
          title={`Supprimer la clé ${item.label} ?`}
          confirmLabel="Supprimer"
          danger
          onConfirm={remove}
          onClose={() => setConfirm(null)}
        >
          {item.environmentFallback
            ? "La clé définie dans la variable d'environnement de l'API reprendra le relais."
            : <>Aucune variable d'environnement n'est définie : <strong>{item.usedFor.toLowerCase()}</strong> sera désactivé.</>}
        </ConfirmModal>
      )}
    </section>
  );
}

export default function IntegrationsManager() {
  const [state, setState] = useState({ status: "loading", items: [], error: null });

  // Incrémenté par « Réessayer » ou après une réponse inattendue : relance la lecture.
  const [reload, setReload] = useState(0);

  // L'état n'est posé qu'après la réponse (404 : API pas encore déployée).
  useEffect(() => {
    let cancelled = false;
    (async () => {
      let next;
      try {
        const res = await request("GET", BASE);
        next = { status: "ready", items: res?.integrations || [], error: null };
      } catch (e) {
        next = e?.code === 404
          ? { status: "unavailable", items: [], error: null }
          : { status: "error", items: [], error: errorText(e, "Chargement des intégrations impossible.") };
      }
      if (!cancelled) setState(next);
    })();
    return () => { cancelled = true; };
  }, [reload]);

  const load = () => {
    setState((s) => ({ ...s, status: "loading", error: null }));
    setReload((n) => n + 1);
  };

  // Une clé enregistrée ou supprimée change les fournisseurs disponibles pour les modèles IA.
  const [keysVersion, setKeysVersion] = useState(0);
  const onUpdated = (updated) => {
    setKeysVersion((n) => n + 1);
    if (!updated?.name) return load();
    setState((s) => ({ ...s, items: s.items.map((i) => (i.name === updated.name ? updated : i)) }));
  };

  // « Ajouter la clé … » depuis un modèle IA : carte de la clé, champ prêt à la saisie.
  const goToKey = (name) => {
    const card = document.getElementById(`integration-card-${name}`);
    if (!card) return;
    card.scrollIntoView({ behavior: "smooth", block: "center" });
    document.getElementById(`integration-${name}`)?.focus({ preventScroll: true });
  };

  return (
    <div className="cms-section">
      <div className="cms-section-head">
        <div className="cms-section-text">
          <h2 className="cms-section-title">Intégrations</h2>
          <p className="cms-section-desc">Clés des services externes utilisés par l'API. Réservé à l'administrateur.</p>
        </div>
      </div>

      <div className="cms-integration-note">
        <KeyRound size={16} strokeWidth={1.8} aria-hidden="true" />
        <p>
          Les clés sont chiffrées sur le serveur et ne sont jamais réaffichées : seuls leurs 4 derniers caractères permettent de les
          reconnaître. Une clé publiée par erreur (capture d'écran, email, dépôt de code) doit être révoquée chez le fournisseur, puis
          remplacée ici.
        </p>
      </div>

      {state.status === "loading" && <AdminFormSkeleton label="Chargement des intégrations…" sections={3} fields={2} />}

      {state.status === "error" && (
        <div className="cms-card cms-card-empty">
          <p className="cms-status-bar error" role="alert">{state.error}</p>
          <button className="em-btn-secondary cms-btn-sm" onClick={load}>Réessayer</button>
        </div>
      )}

      {state.status === "unavailable" && (
        <section className="cms-card">
          <div className="cms-card-head">
            <div>
              <h3 className="cms-card-title">Disponible après la mise à jour de l'API</h3>
              <p className="cms-card-desc">
                L'API en service ne gère pas encore ces clés depuis le dashboard : elles restent définies dans sa configuration
                (variables d'environnement).
              </p>
            </div>
            <span className="cms-pill warn">Mise à jour requise</span>
          </div>
          <ul className="cms-integration-upcoming">
            {UPCOMING.map((s) => (
              <li key={s.name}>
                <span className="cms-integration-upcoming-name">{s.label}</span>
                <span className="cms-help">{s.usedFor}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {state.status === "ready" && state.items.map((item) => (
        <IntegrationCard key={item.name} item={item} onUpdated={onUpdated} />
      ))}

      {state.status !== "loading" && <AiModelsManager keysVersion={keysVersion} onGoToKey={goToKey} />}
    </div>
  );
}

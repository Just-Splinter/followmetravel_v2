import { useEffect, useMemo, useState } from "react";
import { Cpu } from "lucide-react";
import { request } from "../services/api";
import { AdminFormSkeleton } from "./skeleton/AdminSkeletons";

/**
 * Paramètres → Intégrations → Modèles IA par fonction (admin). Pour chaque
 * fonction IA de l'API : fournisseur, modèle (liste du fournisseur, saisie
 * libre possible), repli si le fournisseur est injoignable, plafonds. Les
 * clés restent dans les cartes au-dessus : rien ici n'en contient.
 * API : GET/PUT/DELETE /v1/settings/ai[/:feature], POST …/:feature/test.
 */

const BASE = "/v1/settings/ai";
const PROVIDER_LABEL = { deepseek: "DeepSeek", openrouter: "OpenRouter" };
const SOURCE_PILL = {
  dashboard: { tone: "brand", text: "Personnalisé" },
  environment: { tone: "info", text: "Variable d'environnement" },
  default: { tone: "muted", text: "Par défaut" },
};

const errorText = (e, fallback) => {
  if (e?.code === 429) return "Trop de tentatives : patientez quelques minutes avant de réessayer.";
  if (e?.code === 403) return "Action réservée à l'administrateur.";
  return e?.message || fallback;
};

const usd = (n) => (n === 0 ? "0 $" : `${n < 0.1 ? n.toFixed(3) : n.toFixed(2)} $`);

/** « Gratuit » ou « 0.38 $ / 0.89 $ par million de tokens (entrée / sortie) ». */
function priceText(pricing) {
  if (!pricing) return null;
  if (pricing.prompt === 0 && pricing.completion === 0) return "Gratuit (débit limité)";
  return `${usd(pricing.prompt)} / ${usd(pricing.completion)} par million de tokens (entrée / sortie)`;
}

function optionLabel(m) {
  const parts = [m.name !== m.id ? m.name : null, priceText(m.pricing), m.vision ? "images" : null].filter(Boolean);
  return parts.join(" · ");
}

/** Réglage → corps du PUT (valeurs égales aux défauts : null, pour suivre les défauts). */
function toPayload(d, defaults) {
  const maxTokens = d.maxTokens === "" ? null : Number(d.maxTokens);
  const temperature = d.temperature === "" ? null : Number(d.temperature);
  return {
    provider: d.provider,
    model: d.model.trim(),
    fallback: d.fallbackOn ? { provider: d.fbProvider, model: d.fbModel.trim() } : null,
    maxTokens: maxTokens === defaults.maxTokens ? null : maxTokens,
    temperature: temperature === defaults.temperature ? null : temperature,
  };
}

function draftOf(f) {
  return {
    provider: f.provider,
    model: f.model,
    fallbackOn: !!f.fallback,
    fbProvider: f.fallback?.provider || (f.provider === "deepseek" ? "openrouter" : "deepseek"),
    fbModel: f.fallback?.model || "",
    maxTokens: f.maxTokens == null ? "" : String(f.maxTokens),
    temperature: f.temperature == null ? "" : String(f.temperature),
  };
}

function ModelInfo({ info, vision }) {
  if (!info) return <p className="cms-help">Modèle absent de la liste du fournisseur : saisie libre, vérifiez-le avec « Tester ».</p>;
  const bits = [
    info.name !== info.id ? info.name : null,
    info.contextLength ? `contexte ${Math.round(info.contextLength / 1000)} k tokens` : null,
    priceText(info.pricing),
  ].filter(Boolean);
  return (
    <p className={`cms-help${vision && info.vision === false ? " cms-ai-warn" : ""}`}>
      {bits.join(" · ") || info.id}
      {vision && info.vision === true && " · accepte les images"}
      {vision && info.vision === false && " · n'accepte pas les images : inutilisable pour un scan"}
    </p>
  );
}

function FeatureCard({ feature, providers, onSaved, onGoToKey }) {
  const [draft, setDraft] = useState(() => draftOf(feature));
  const [busy, setBusy] = useState(null); // "test" | "save" | "reset"
  const [result, setResult] = useState(null); // { tone, text }
  // Réglage enregistré (ou rechargé) : le brouillon repart de la nouvelle valeur.
  const [base, setBase] = useState(feature);
  if (base !== feature) {
    setBase(feature);
    setDraft(draftOf(feature));
  }

  const set = (patch) => {
    setDraft((d) => ({ ...d, ...patch }));
    setResult(null);
  };
  const byName = (name) => providers.find((p) => p.name === name);
  const primary = byName(draft.provider);
  const info = primary?.models.find((m) => m.id === draft.model.trim());
  const fbInfo = byName(draft.fbProvider)?.models.find((m) => m.id === draft.fbModel.trim());
  const listId = (name) => `ai-models-${name}${feature.vision ? "-vision" : ""}`;

  const payload = toPayload(draft, feature.defaults);
  const dirty = JSON.stringify(payload) !== JSON.stringify(toPayload(draftOf(feature), feature.defaults));
  const invalid = !payload.model
    ? "Choisissez un modèle."
    : payload.fallback && !payload.fallback.model
      ? "Choisissez le modèle de repli, ou désactivez le repli."
      : payload.maxTokens !== null && (!Number.isInteger(payload.maxTokens) || payload.maxTokens < 16 || payload.maxTokens > 64000)
        ? "Tokens de sortie : entier de 16 à 64 000."
        : payload.temperature !== null && (Number.isNaN(payload.temperature) || payload.temperature < 0 || payload.temperature > 2)
          ? "Température : de 0 à 2."
          : null;

  const test = async () => {
    setBusy("test");
    setResult({ tone: "info", text: "Test en cours (petite complétion)…" });
    try {
      const out = await request("POST", `${BASE}/${feature.key}/test`, { body: { provider: payload.provider, model: payload.model } });
      setResult({ tone: out?.ok ? "ok" : "error", text: out?.message || (out?.ok ? "Le modèle a répondu." : "Test échoué.") });
    } catch (e) {
      setResult({ tone: "error", text: errorText(e, "Test impossible.") });
    } finally {
      setBusy(null);
    }
  };

  const save = async () => {
    if (invalid) return setResult({ tone: "error", text: invalid });
    setBusy("save");
    setResult(null);
    try {
      const updated = await request("PUT", `${BASE}/${feature.key}`, { body: payload });
      onSaved(updated);
      const warnings = updated?.warnings?.length ? ` ${updated.warnings.join(" ")}` : "";
      setResult({ tone: warnings ? "info" : "ok", text: `Enregistré : utilisé dès le prochain appel.${warnings}` });
    } catch (e) {
      setResult({ tone: "error", text: errorText(e, "Enregistrement impossible.") });
    } finally {
      setBusy(null);
    }
  };

  const reset = async () => {
    setBusy("reset");
    setResult(null);
    try {
      const updated = await request("DELETE", `${BASE}/${feature.key}`);
      onSaved(updated);
      setResult({ tone: "info", text: "Valeurs par défaut rétablies." });
    } catch (e) {
      setResult({ tone: "error", text: errorText(e, "Retour aux valeurs par défaut impossible.") });
    } finally {
      setBusy(null);
    }
  };

  const pill = SOURCE_PILL[feature.source] || SOURCE_PILL.default;
  const id = (name) => `ai-${feature.key}-${name}`;
  const providerSelect = (value, onChange, htmlId) => (
    <select id={htmlId} className="cms-input" value={value} onChange={(e) => onChange(e.target.value)} disabled={!!busy}>
      {providers.map((p) => (
        <option key={p.name} value={p.name}>{p.label || PROVIDER_LABEL[p.name]}{p.configured ? "" : " (pas de clé)"}</option>
      ))}
    </select>
  );

  return (
    <section className="cms-card">
      <div className="cms-card-head">
        <div>
          <h3 className="cms-card-title">{feature.label}</h3>
          <p className="cms-card-desc">{feature.usedFor}</p>
        </div>
        <span className={`cms-pill ${pill.tone}`}>{pill.text}</span>
      </div>
      <div className="cms-card-body cms-integration-body">
        <p className="cms-help">{feature.advice}</p>

        {primary && !primary.configured && (
          <p className="cms-status-bar error" style={{ margin: 0 }}>
            Aucune clé {primary.label || PROVIDER_LABEL[primary.name]} : cette fonction est désactivée.{" "}
            <button type="button" className="cms-ai-link" onClick={() => onGoToKey(primary.secret)}>
              Ajouter la clé {primary.label || PROVIDER_LABEL[primary.name]}
            </button>
          </p>
        )}

        <div className="cms-ai-grid">
          <label className="cms-field" htmlFor={id("provider")}>
            <span className="cms-field-label">Fournisseur</span>
            {providerSelect(draft.provider, (provider) => set({ provider, model: provider === feature.provider ? feature.model : "" }), id("provider"))}
          </label>
          <label className="cms-field cms-ai-model" htmlFor={id("model")}>
            <span className="cms-field-label">Modèle</span>
            <input
              id={id("model")}
              className="cms-input cms-integration-input"
              list={listId(draft.provider)}
              value={draft.model}
              onChange={(e) => set({ model: e.target.value })}
              placeholder="Rechercher ou saisir un identifiant"
              autoComplete="off"
              spellCheck={false}
              disabled={!!busy}
            />
          </label>
        </div>
        {draft.model.trim() && <ModelInfo info={info} vision={feature.vision} />}

        <label className="cms-ai-check">
          <input type="checkbox" checked={draft.fallbackOn} onChange={(e) => set({ fallbackOn: e.target.checked })} disabled={!!busy} />
          <span>Repli si {PROVIDER_LABEL[draft.provider]} est injoignable ou en panne (erreur réseau, 5xx)</span>
        </label>
        {draft.fallbackOn && (
          <>
            <div className="cms-ai-grid">
              <label className="cms-field" htmlFor={id("fb-provider")}>
                <span className="cms-field-label">Fournisseur de repli</span>
                {providerSelect(draft.fbProvider, (fbProvider) => set({ fbProvider, fbModel: "" }), id("fb-provider"))}
              </label>
              <label className="cms-field cms-ai-model" htmlFor={id("fb-model")}>
                <span className="cms-field-label">Modèle de repli</span>
                <input
                  id={id("fb-model")}
                  className="cms-input cms-integration-input"
                  list={listId(draft.fbProvider)}
                  value={draft.fbModel}
                  onChange={(e) => set({ fbModel: e.target.value })}
                  placeholder="Rechercher ou saisir un identifiant"
                  autoComplete="off"
                  spellCheck={false}
                  disabled={!!busy}
                />
              </label>
            </div>
            {draft.fbModel.trim() && <ModelInfo info={fbInfo} vision={feature.vision} />}
            {byName(draft.fbProvider) && !byName(draft.fbProvider).configured && (
              <p className="cms-help cms-ai-warn">Pas de clé {PROVIDER_LABEL[draft.fbProvider]} : le repli sera ignoré.</p>
            )}
          </>
        )}

        <details className="cms-ai-advanced">
          <summary>Réglages avancés</summary>
          <div className="cms-ai-grid">
            <label className="cms-field" htmlFor={id("max")}>
              <span className="cms-field-label">Tokens de sortie max.</span>
              <input id={id("max")} className="cms-input" inputMode="numeric" value={draft.maxTokens} onChange={(e) => set({ maxTokens: e.target.value.replace(/\D/g, "") })} placeholder={String(feature.defaults.maxTokens)} disabled={!!busy} />
            </label>
            <label className="cms-field" htmlFor={id("temp")}>
              <span className="cms-field-label">Température</span>
              <input id={id("temp")} className="cms-input" inputMode="decimal" value={draft.temperature} onChange={(e) => set({ temperature: e.target.value.replace(",", ".") })} placeholder={feature.defaults.temperature == null ? "valeur du fournisseur" : String(feature.defaults.temperature)} disabled={!!busy} />
            </label>
          </div>
          <p className="cms-help">
            Par défaut : {PROVIDER_LABEL[feature.defaults.provider]} · {feature.defaults.model}
            {feature.defaults.fallback ? `, repli ${feature.defaults.fallback.model} (${PROVIDER_LABEL[feature.defaults.fallback.provider]})` : ""}
            {`, ${feature.defaults.maxTokens} tokens`}.
          </p>
        </details>

        <div className="cms-integration-actions">
          <button className="em-btn-secondary cms-btn-sm" onClick={test} disabled={!!busy || !payload.model || !primary?.configured} title="Petite complétion avec ce fournisseur et ce modèle">
            {busy === "test" ? "Test…" : "Tester"}
          </button>
          <button className="em-primary-btn cms-btn-sm" onClick={save} disabled={!!busy || !dirty || !primary?.configured}>
            {busy === "save" ? "Enregistrement…" : "Enregistrer"}
          </button>
          <button className="em-btn-secondary cms-btn-sm" onClick={reset} disabled={!!busy || feature.source !== "dashboard"}>
            {busy === "reset" ? "…" : "Valeurs par défaut"}
          </button>
        </div>
        {result && (
          <p className={`cms-status-bar ${result.tone}`} role={result.tone === "error" ? "alert" : "status"} style={{ margin: 0 }}>
            {result.text}
          </p>
        )}
      </div>
    </section>
  );
}

export default function AiModelsManager({ keysVersion = 0, onGoToKey = () => {} }) {
  const [state, setState] = useState({ status: "loading", features: [], providers: [], error: null });
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      let next;
      try {
        const res = await request("GET", BASE);
        next = { status: "ready", features: res?.features || [], providers: res?.providers || [], error: null };
      } catch (e) {
        next = e?.code === 404
          ? { status: "unavailable", features: [], providers: [], error: null }
          : { status: "error", features: [], providers: [], error: errorText(e, "Chargement des modèles IA impossible.") };
      }
      if (!cancelled) setState(next);
    })();
    return () => { cancelled = true; };
  }, [reload, keysVersion]);

  const onSaved = (updated) => {
    if (!updated?.key) return setReload((n) => n + 1);
    setState((s) => ({ ...s, features: s.features.map((f) => (f.key === updated.key ? updated : f)) }));
  };

  // Une liste par fournisseur (et sa variante « vision » pour l'import scanné).
  const datalists = useMemo(
    () => state.providers.flatMap((p) => [
      { id: `ai-models-${p.name}`, models: p.models },
      { id: `ai-models-${p.name}-vision`, models: p.models.filter((m) => m.vision !== false) },
    ]),
    [state.providers],
  );

  return (
    <div className="cms-ai-section">
      <div className="cms-section-head">
        <div className="cms-section-text">
          <h2 className="cms-section-title cms-ai-title">Modèles IA par fonction</h2>
          <p className="cms-section-desc">Fournisseur et modèle utilisés par chaque fonction IA, avec un repli si le fournisseur est injoignable.</p>
        </div>
      </div>

      <div className="cms-integration-note">
        <Cpu size={16} strokeWidth={1.8} aria-hidden="true" />
        <p>
          Un modèle économique suffit pour la traduction ; l'import d'un PDF scanné exige un modèle qui accepte les images. Les prix
          affichés sont ceux d'OpenRouter, en dollars par million de tokens. « Tester » envoie une petite complétion (quelques tokens)
          avec le modèle choisi, sans l'enregistrer. Un réglage enregistré sert dès l'appel suivant.
        </p>
      </div>

      {state.status === "loading" && <AdminFormSkeleton label="Chargement des modèles IA…" sections={2} fields={2} />}

      {state.status === "error" && (
        <div className="cms-card cms-card-empty">
          <p className="cms-status-bar error" role="alert">{state.error}</p>
          <button className="em-btn-secondary cms-btn-sm" onClick={() => { setState((s) => ({ ...s, status: "loading" })); setReload((n) => n + 1); }}>Réessayer</button>
        </div>
      )}

      {state.status === "unavailable" && (
        <section className="cms-card">
          <div className="cms-card-head">
            <div>
              <h3 className="cms-card-title">Disponible après la mise à jour de l'API</h3>
              <p className="cms-card-desc">
                L'API en service utilise encore ses modèles par défaut (ou les variables AI_*_MODEL) : ils seront réglables ici après
                son déploiement.
              </p>
            </div>
            <span className="cms-pill warn">Mise à jour requise</span>
          </div>
        </section>
      )}

      {state.status === "ready" && (
        <>
          {state.providers.filter((p) => p.modelsError).map((p) => (
            <p key={p.name} className="cms-status-bar info" style={{ margin: 0 }}>{p.modelsError}</p>
          ))}
          {datalists.map((l) => (
            <datalist key={l.id} id={l.id}>
              {l.models.map((m) => <option key={m.id} value={m.id}>{optionLabel(m)}</option>)}
            </datalist>
          ))}
          {state.features.map((f) => (
            <FeatureCard key={f.key} feature={f} providers={state.providers} onSaved={onSaved} onGoToKey={onGoToKey} />
          ))}
        </>
      )}
    </div>
  );
}

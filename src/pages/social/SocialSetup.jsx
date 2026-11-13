import { useState } from "react";
import { Check, ChevronDown, Info, Lock } from "lucide-react";
import { Badge } from "../../components/ops/OpsUI";
import { STEP_STATE, manualModeOnly, setupProgress } from "../../services/socialSetup";

const KEY = "fmt-social-setup-open";
const lowerFirst = (s) => s.charAt(0).toLowerCase() + s.slice(1);
const readOpen = () => {
  try {
    const v = localStorage.getItem(KEY);
    return v === null ? null : v === "1";
  } catch {
    return null;
  }
};

/**
 * Liste de mise en route du module : état de chaque étape calculé depuis les
 * API (fait / à faire / bloqué) et bouton vers l'onglet concerné. Repliée
 * d'office une fois terminée ; le choix replier / déplier est retenu.
 */
export default function SocialSetup({ steps, accounts, available, onGo }) {
  const progress = setupProgress(steps);
  const [open, setOpenState] = useState(() => readOpen() ?? !progress.finished);
  const setOpen = (v) => {
    setOpenState(v);
    try {
      localStorage.setItem(KEY, v ? "1" : "0");
    } catch {
      /* simple confort */
    }
  };
  const nextKey = (steps.find((s) => s.state === "todo" && !s.optional) || steps.find((s) => s.state === "todo"))?.key;
  const manual = available && manualModeOnly(accounts);
  const pct = progress.total ? Math.round((progress.done / progress.total) * 100) : 0;

  return (
    <section className={`ops-card soc-setup ${open ? "is-open" : ""}`} aria-labelledby="soc-setup-title">
      <button type="button" className="soc-setup-head" aria-expanded={open} aria-controls="soc-setup-list" onClick={() => setOpen(!open)}>
        <span className="soc-setup-titles">
          <span id="soc-setup-title" className="soc-setup-title">{progress.finished ? "Mise en route terminée" : "Mise en route"}</span>
          <span className="soc-setup-sub">
            {progress.done} étape{progress.done > 1 ? "s" : ""} sur {progress.total}
            {!progress.finished && nextKey ? ` · prochaine : ${lowerFirst(steps.find((s) => s.key === nextKey).title)}` : ""}
          </span>
        </span>
        <span className="soc-setup-bar" aria-hidden="true"><b style={{ width: `${pct}%` }} /></span>
        <ChevronDown size={16} className="soc-setup-chevron" aria-hidden="true" />
      </button>

      {open && (
        <div id="soc-setup-list" className="soc-setup-body">
          {!available && (
            <p className="soc-setup-manual">
              <Info size={15} aria-hidden="true" />
              <span>
                <b>Disponible après la mise à jour de l'API.</b> Les étapes ci-dessous seront cochées automatiquement à partir des réglages, des
                comptes connectés et des posts. Le guide de création de l'application Meta (onglet Connexions) est déjà consultable.
              </span>
            </p>
          )}
          {manual && (
            <p className="soc-setup-manual">
              <Info size={15} aria-hidden="true" />
              <span>
                <b>Les comptes Facebook et Instagram ne sont pas encore connectés ? Le mode manuel fonctionne déjà.</b> Créez un post, faites-le
                valider, puis téléchargez le visuel, copiez la légende et publiez-le vous-même sur le réseau ; marquez-le ensuite « publié » avec
                l'adresse du post. Les étapes marquées « facultatif en manuel » ne servent qu'à la publication automatique.
              </span>
            </p>
          )}
          <ol className="soc-steps">
            {steps.map((s, i) => {
              const st = STEP_STATE[s.state];
              return (
                <li key={s.key} className={`soc-step is-${s.state} ${s.key === nextKey ? "is-next" : ""}`}>
                  <span className="soc-step-num" aria-hidden="true">
                    {s.state === "done" ? <Check size={13} strokeWidth={2.5} /> : s.state === "blocked" ? <Lock size={12} /> : i + 1}
                  </span>
                  <div className="soc-step-text">
                    <div className="soc-step-top">
                      <b>{s.title}</b>
                      <Badge cls={st.cls}>{st.label}</Badge>
                      {s.manualOptional && manual && s.state !== "done" && <span className="soc-step-opt">facultatif en manuel</span>}
                      {s.optional && <span className="soc-step-opt">facultatif</span>}
                    </div>
                    <p>{available && s.state === "blocked" && s.reason ? `${s.reason} ${s.text}` : s.text}</p>
                  </div>
                  <button
                    type="button"
                    className={`res-btn small ${s.key === nextKey ? "primary" : ""}`}
                    onClick={() => onGo(s)}
                    aria-label={`${s.action.label} — ${s.title}`}
                  >
                    {s.action.label}
                  </button>
                </li>
              );
            })}
          </ol>
        </div>
      )}
    </section>
  );
}

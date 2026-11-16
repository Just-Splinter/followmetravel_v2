import { useState } from "react";
import { Check, ChevronDown, Lock } from "lucide-react";
import { Badge } from "../../components/ops/OpsUI";
import { STEP_STATE, setupProgress } from "../../services/whatsapp";

const KEY = "fmt-wa-setup-open";
const readOpen = () => {
  try {
    const v = localStorage.getItem(KEY);
    return v === null ? null : v === "1";
  } catch {
    return null;
  }
};

/** Mise en route du module WhatsApp (même présentation que celle de Réseaux). */
export default function WaSetup({ steps, onGo }) {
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
  const next = (steps.find((s) => s.state === "todo" && !s.optional) || steps.find((s) => s.state === "todo"))?.key;
  const pct = progress.total ? Math.round((progress.done / progress.total) * 100) : 0;
  return (
    <section className={`ops-card soc-setup ${open ? "is-open" : ""}`} aria-labelledby="wa-setup-title">
      <button type="button" className="soc-setup-head" aria-expanded={open} aria-controls="wa-setup-list" onClick={() => setOpen(!open)}>
        <span className="soc-setup-titles">
          <span id="wa-setup-title" className="soc-setup-title">{progress.finished ? "Mise en route terminée" : "Mise en route de WhatsApp et du chat"}</span>
          <span className="soc-setup-sub">
            {progress.done} étape{progress.done > 1 ? "s" : ""} sur {progress.total}
            {next && !progress.finished ? ` · prochaine : ${steps.find((s) => s.key === next).title.toLowerCase()}` : ""}
          </span>
        </span>
        <span className="soc-setup-bar" aria-hidden="true"><b style={{ width: `${pct}%` }} /></span>
        <ChevronDown size={16} className="soc-setup-chevron" aria-hidden="true" />
      </button>
      {open && (
        <div id="wa-setup-list" className="soc-setup-body">
          <ol className="soc-steps">
            {steps.map((s, i) => {
              const st = STEP_STATE[s.state];
              return (
                <li key={s.key} className={`soc-step is-${s.state} ${s.key === next ? "is-next" : ""}`}>
                  <span className="soc-step-num" aria-hidden="true">
                    {s.state === "done" ? <Check size={13} strokeWidth={2.5} /> : s.state === "blocked" ? <Lock size={12} /> : i + 1}
                  </span>
                  <div className="soc-step-text">
                    <div className="soc-step-top">
                      <b>{s.title}</b>
                      <Badge cls={st.cls}>{st.label}</Badge>
                      {s.optional && <span className="soc-step-opt">facultatif</span>}
                    </div>
                    <p>{s.state === "blocked" && s.reason ? `${s.reason} ${s.text}` : s.text}</p>
                  </div>
                  <button type="button" className={`res-btn small ${s.key === next ? "primary" : ""}`} onClick={() => onGo(s)}>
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

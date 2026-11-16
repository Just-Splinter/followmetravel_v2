// Briques de la page WhatsApp : interrupteur, message de retour, barre
// d'enregistrement d'un réglage (brouillon : useSettingDraft.js).

export function Switch({ checked, onChange, children, disabled }) {
  return (
    <label className="wa-switch">
      <input type="checkbox" checked={!!checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      <span>{children}</span>
    </label>
  );
}

/** Retour d'action : { tone: "ok" | "warn" | "danger" | "info", text }. */
export function Msg({ msg }) {
  if (!msg) return null;
  return (
    <p className={`soc-inline-msg ${msg.tone}`} role={msg.tone === "danger" ? "alert" : "status"}>
      {msg.text}
    </p>
  );
}

/** Barre « Enregistrer / Annuler » d'un bloc de réglages. */
export function SaveBar({ state, disabled, label = "Enregistrer" }) {
  return (
    <div className="wa-row">
      <button type="button" className="res-btn primary small" disabled={disabled || state.busy || !state.dirty} onClick={state.save}>
        {state.busy ? "Enregistrement…" : label}
      </button>
      {state.dirty && !state.busy && (
        <button type="button" className="res-btn ghost small" onClick={state.reset}>
          Annuler
        </button>
      )}
      <Msg msg={state.msg} />
    </div>
  );
}

/** Message « réservé à l'administrateur » pour un bloc en lecture seule. */
export function AdminOnly() {
  return <p className="soc-inline-msg info">Lecture seule : seuls les administrateurs modifient ces réglages.</p>;
}

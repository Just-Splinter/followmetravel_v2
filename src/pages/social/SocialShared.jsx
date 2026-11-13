// Briques du module Réseaux : état « API pas encore à jour », aide
// contextuelle, champ avec aide, pastilles réseau, statut, fenêtre de saisie.
import { useEffect, useId, useState } from "react";
import { CloudOff, Copy, X } from "lucide-react";
import { Badge } from "../../components/ops/OpsUI";
import { POST_STATUS, networkOf } from "../../services/socialFormat";
import { copyText } from "../../services/social";

/** L'API en service n'a pas encore les routes /v1/social (404). */
export function Unavailable({ children }) {
  return (
    <section className="ops-card soc-unavailable" role="status">
      <span className="ops-empty-icon" aria-hidden="true"><CloudOff size={18} strokeWidth={1.8} /></span>
      <div>
        <h2>Disponible après la mise à jour de l'API</h2>
        {children && <p>{children}</p>}
      </div>
      <Badge cls="warn">Mise à jour requise</Badge>
    </section>
  );
}

/**
 * Aide contextuelle : bouton « ? » qui déplie une explication dans le flux
 * (jamais en surimpression : rien ne déborde sur mobile).
 */
export function Help({ children, label = "Aide" }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <>
      <button type="button" className="soc-help-btn" aria-expanded={open} aria-controls={id} aria-label={label} title={label} onClick={() => setOpen((v) => !v)}>
        ?
      </button>
      {open && (
        <span id={id} className="soc-help-pop" role="note">
          {children}
        </span>
      )}
    </>
  );
}

/** Champ : libellé, aide « ? », contrôle, texte d'aide sous le champ. */
export function Field({ label, htmlFor, help, hint, aside, children, className = "" }) {
  return (
    <div className={`soc-field ${className}`}>
      <div className="soc-field-top">
        {htmlFor ? <label className="soc-field-label" htmlFor={htmlFor}>{label}</label> : <span className="soc-field-label">{label}</span>}
        {help && <Help label={`Aide : ${label}`}>{help}</Help>}
        {aside && <span className="soc-field-aside">{aside}</span>}
      </div>
      {children}
      {hint && <p className="soc-hint">{hint}</p>}
    </div>
  );
}

export function NetworkDot({ network, size = "md", withLabel = false }) {
  const n = networkOf(network);
  return (
    <span className={`soc-net ${size}`} title={n.label}>
      <i style={{ background: n.color }} aria-hidden="true">{n.short}</i>
      {withLabel ? <span>{n.label}</span> : <span className="soc-sr">{n.label}</span>}
    </span>
  );
}

export function NetworkDots({ networks }) {
  return (
    <span className="soc-nets">
      {networks.map((n) => <NetworkDot key={n} network={n} size="sm" />)}
    </span>
  );
}

export function PostStatus({ status }) {
  const s = POST_STATUS[status] || { label: status, cls: "muted" };
  return <Badge cls={s.cls}>{s.label}</Badge>;
}

/** Petite fenêtre de saisie (motif de refus, URL du post publié). */
export function Dialog({ title, children, onClose, footer, busy }) {
  const id = useId();
  useEffect(() => {
    const onKey = (e) => e.key === "Escape" && !busy && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [busy, onClose]);
  return (
    <div className="soc-dialog-backdrop" onMouseDown={(e) => e.target === e.currentTarget && !busy && onClose()}>
      <div className="soc-dialog" role="dialog" aria-modal="true" aria-labelledby={id}>
        <header>
          <h2 id={id}>{title}</h2>
          <button type="button" className="ops-icon-btn" onClick={onClose} aria-label="Fermer" disabled={busy}><X size={16} /></button>
        </header>
        <div className="soc-dialog-body">{children}</div>
        {footer && <footer>{footer}</footer>}
      </div>
    </div>
  );
}

/** Valeur à recopier dans un portail développeur, avec bouton Copier. */
export function CopyValue({ value, label, onCopied }) {
  const [done, setDone] = useState(false);
  const copy = async () => {
    const ok = await copyText(value);
    setDone(ok);
    if (ok && onCopied) onCopied();
    setTimeout(() => setDone(false), 1800);
  };
  return (
    <span className="soc-copy">
      <code>{value}</code>
      <button type="button" className="res-btn small" onClick={copy} aria-label={`Copier ${label}`}>
        <Copy size={13} /> {done ? "Copié" : "Copier"}
      </button>
    </span>
  );
}

/** Compte publiant : avatar (ou initiale), nom, @identifiant. */
export function AccountChip({ name, username, avatar, sub }) {
  const label = name || username || "Compte";
  return (
    <span className="soc-account-chip">
      {avatar ? <img src={avatar} alt="" className="soc-acc-avatar" /> : <span className="soc-pv-avatar" aria-hidden="true">{label[0]?.toUpperCase()}</span>}
      <span className="soc-account-chip-text">
        <b>{label}</b>
        {(username && username !== name) || sub ? <span>{[username && username !== name ? `@${username}` : "", sub].filter(Boolean).join(" · ")}</span> : null}
      </span>
    </span>
  );
}

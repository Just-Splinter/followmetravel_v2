import { useRef, useState } from "react";
import { Eye, FileText, RefreshCw, Trash2, Upload } from "lucide-react";
import { BROCHURE_ACCEPT, brochureFileError, brochureLink } from "../services/brochure";

const ko = (n) => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1).replace(".", ",")} Mo` : `${Math.max(1, Math.round(n / 1024))} Ko`);

/**
 * Brochure source d'un voyage ou d'une Omra (brouillon résolu à
 * l'enregistrement, voir services/brochure.js) : fichier gardé, case « peut
 * être envoyée aux clients », ouvrir / remplacer / retirer.
 *
 * `draft` : { existing, file, shareable, removed } ; `onChange(nextDraft)`.
 */
export default function BrochureField({ draft, onChange, disabled = false }) {
  const inputRef = useRef(null);
  const [error, setError] = useState(null);
  const [opening, setOpening] = useState(false);
  const d = draft || { existing: null, file: null, shareable: false, removed: false };
  const current = d.file ? { name: d.file.name, size: d.file.size, isNew: true } : d.existing && !d.removed ? { name: d.existing.name || "Brochure", size: d.existing.size, isNew: false } : null;

  const pick = (e) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    const err = brochureFileError(file);
    setError(err);
    if (!err) onChange({ ...d, file, removed: false });
  };

  const open = async () => {
    if (d.file) {
      const url = URL.createObjectURL(d.file);
      window.open(url, "_blank", "noopener");
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
      return;
    }
    if (!d.existing) return;
    setOpening(true);
    setError(null);
    try {
      window.open(await brochureLink(d.existing.fileId), "_blank", "noopener");
    } catch (e) {
      setError(e?.message || "Ouverture impossible.");
    } finally {
      setOpening(false);
    }
  };

  return (
    <div style={S.box}>
      <input ref={inputRef} type="file" accept={BROCHURE_ACCEPT} hidden onChange={pick} />
      <div style={S.head}>
        <FileText size={15} style={{ flexShrink: 0 }} aria-hidden="true" />
        <b style={{ fontSize: 13 }}>Brochure du programme</b>
        <span style={S.hint}>envoyée sur WhatsApp au client qui demande le programme</span>
      </div>

      {current ? (
        <div style={S.row}>
          <span style={S.name} title={current.name}>{current.name}</span>
          {current.size ? <span style={S.hint}>{ko(current.size)}</span> : null}
          {current.isNew && <span style={S.badge}>enregistrée avec le programme</span>}
          <span style={{ flex: 1 }} />
          <button type="button" className="ops-icon-btn" onClick={open} disabled={disabled || opening} title="Ouvrir" aria-label="Ouvrir la brochure"><Eye size={14} /></button>
          <button type="button" className="ops-icon-btn" onClick={() => inputRef.current?.click()} disabled={disabled} title="Remplacer" aria-label="Remplacer la brochure"><RefreshCw size={14} /></button>
          <button type="button" className="ops-icon-btn" onClick={() => onChange({ ...d, file: null, removed: true })} disabled={disabled} title="Retirer" aria-label="Retirer la brochure"><Trash2 size={14} /></button>
        </div>
      ) : (
        <button type="button" className="res-btn ghost" style={{ alignSelf: "flex-start" }} onClick={() => inputRef.current?.click()} disabled={disabled}>
          <Upload size={14} /> Ajouter la brochure (PDF ou image)
        </button>
      )}

      {current && (
        <label style={S.check}>
          <input type="checkbox" checked={!!d.shareable} onChange={(e) => onChange({ ...d, shareable: e.target.checked })} disabled={disabled} />
          <span>
            Peut être envoyée aux clients
            <span style={S.sub}>
              {d.shareable
                ? "Ce fichier part tel quel sur WhatsApp."
                : "Non cochée : le client reçoit le programme PDF de l'agence (conseillé pour une brochure de fournisseur : logo, contacts, prix nets)."}
            </span>
          </span>
        </label>
      )}
      {error && <div className="ops-alert danger" role="alert" style={{ margin: 0 }}>{error}</div>}
    </div>
  );
}

const S = {
  box: { display: "flex", flexDirection: "column", gap: 8, padding: 12, border: "1px solid var(--adm-line, rgba(0,0,0,.12))", borderRadius: "var(--adm-radius, 8px)" },
  head: { display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" },
  row: { display: "flex", alignItems: "center", gap: 8, minWidth: 0 },
  name: { fontSize: 13, fontWeight: 600, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", minWidth: 0 },
  hint: { fontSize: 11, color: "var(--adm-text-2, var(--color-text-tertiary))" },
  badge: { fontSize: 11, padding: "1px 6px", borderRadius: 10, background: "rgba(249,135,29,.12)", color: "var(--color-orange-text, #b85b05)" },
  check: { display: "flex", gap: 8, alignItems: "flex-start", fontSize: 13, cursor: "pointer" },
  sub: { display: "block", fontSize: 11, color: "var(--adm-text-2, var(--color-text-tertiary))", marginTop: 2 },
};

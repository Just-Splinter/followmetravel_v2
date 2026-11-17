import { useState, useEffect } from "react";
import { X, Save } from "lucide-react";

/**
 * A client that exists before any booking — a prospect noted down (phone
 * call, walk-in) rather than someone who came through a reservation. Kept
 * deliberately minimal: name/email/phone/notes, nothing booking-specific.
 * Présentation : classes res-modal / res-input partagées (services/reservationShared.js).
 */
export default function AddClientModal({ open, onClose, onCreate, notify }) {
  const [form, setForm] = useState({ name: "", email: "", phone: "", notes: "" });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  // Formulaire vidé à chaque ouverture (ajusté pendant le rendu, sans effet).
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setForm({ name: "", email: "", phone: "", notes: "" });
      setError("");
    }
  }

  useEffect(() => {
    if (!open) return;
    const onKey = (e) => e.key === "Escape" && !saving && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, saving, onClose]);

  if (!open) return null;

  const set = (field, value) => setForm((f) => ({ ...f, [field]: value }));

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!form.name.trim()) {
      setError("Le nom est requis.");
      return;
    }
    setSaving(true);
    setError("");
    try {
      await onCreate({
        name: form.name.trim(),
        email: form.email.trim(),
        phone: form.phone.trim(),
        notes: form.notes.trim(),
      });
      notify?.("Client ajouté");
      onClose();
    } catch (err) {
      setError(err?.message || "Erreur lors de la création");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="res-modal-backdrop" style={{ zIndex: 1000 }} onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="res-modal" role="dialog" aria-modal="true" aria-labelledby="add-client-title" style={{ maxWidth: 480 }}>
        <div className="res-modal-header">
          <div>
            <p id="add-client-title" className="res-modal-title" style={{ margin: 0 }}>Ajouter un client</p>
            <p style={{ margin: "2px 0 0", fontSize: 12.5, color: "var(--adm-muted)" }}>Prospect ou contact sans réservation pour l'instant</p>
          </div>
          <button type="button" className="res-modal-close" onClick={onClose} aria-label="Fermer"><X size={18} /></button>
        </div>

        <form onSubmit={handleSubmit} className="res-modal-body">
          <div className="res-field">
            <label className="res-label" htmlFor="ac-name">Nom complet <span style={{ color: "var(--adm-danger)" }}>*</span></label>
            <input id="ac-name" className="res-input" value={form.name} onChange={(e) => set("name", e.target.value)} placeholder="Nom du client" autoFocus />
          </div>

          <div className="res-field-row">
            <div className="res-field">
              <label className="res-label" htmlFor="ac-email">Email</label>
              <input id="ac-email" type="email" className="res-input" value={form.email} onChange={(e) => set("email", e.target.value)} placeholder="client@example.com" />
            </div>
            <div className="res-field">
              <label className="res-label" htmlFor="ac-phone">Téléphone</label>
              <input id="ac-phone" className="res-input" value={form.phone} onChange={(e) => set("phone", e.target.value)} placeholder="06 12 34 56 78" />
            </div>
          </div>

          <div className="res-field" style={{ marginBottom: 0 }}>
            <label className="res-label" htmlFor="ac-notes">Notes</label>
            <textarea
              id="ac-notes"
              className="res-textarea"
              value={form.notes}
              onChange={(e) => set("notes", e.target.value)}
              placeholder="Ex: intéressé par un séjour à Dakhla en juillet, rappeler la semaine prochaine…"
            />
          </div>

          {error && <p role="alert" style={{ color: "var(--adm-danger-fg)", fontSize: 12.5, margin: "10px 0 0" }}>{error}</p>}

          <div className="adm-modal-footer">
            <button type="button" className="res-btn ghost" onClick={onClose} disabled={saving}>Annuler</button>
            <button type="submit" className="res-btn primary" disabled={saving}>
              {saving ? "Enregistrement…" : (<><Save size={14} /> Ajouter</>)}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

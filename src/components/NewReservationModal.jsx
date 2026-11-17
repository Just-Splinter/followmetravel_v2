import { useState, useEffect, useMemo, useRef } from "react";
import db, { Collections } from "../services/database";
import { useClients } from "../context/ClientsContext";
import { mergeClients } from "../services/clients";
import { X, Save, Search, UserCheck, UserPlus, Check } from "lucide-react";

const STATUS_OPTIONS = [
  { value: "pending", label: "En attente" },
  { value: "confirmed", label: "Confirmée" },
  { value: "paid", label: "Payée" },
  { value: "completed", label: "Terminée" },
  { value: "cancelled", label: "Annulée" },
];

const EMPTY = {
  packageId: "",
  userName: "",
  userEmail: "",
  userPhone: "",
  dateFrom: "",
  dateTo: "",
  totalPax: 2,
  category: "",
  totalEstimate: "",
  status: "pending",
};

const inputStyle = {
  width: "100%",
  padding: "8px 10px",
  minHeight: 36,
  boxSizing: "border-box",
  border: "1px solid var(--adm-line)",
  borderRadius: 8,
  color: "var(--adm-text)",
  fontSize: 13,
  fontFamily: "inherit",
  outline: "none",
  background: "#fff",
};

const labelStyle = {
  fontSize: 12.5,
  fontWeight: 500,
  color: "var(--adm-text-2)",
  marginBottom: 6,
  display: "block",
};

function Field({ label, required, children }) {
  return (
    <div style={{ marginBottom: 16 }}>
      <label style={labelStyle}>
        {label} {required && <span style={{ color: "#dc2626" }}>*</span>}
      </label>
      {children}
    </div>
  );
}

/**
 * Manual "phone/walk-in booking" entry — bypasses the public site's
 * BookingFlow wizard and its captcha-protected POST /v1/reservations entirely.
 * Deliberately simpler than that wizard: no room-by-room hotel picker, the
 * admin just types the client info, dates and total directly since they're
 * the trusted source here (there's no client input to distrust). Hotel/room
 * detail can still be added afterward via the reservation's own edit view.
 */
export default function NewReservationModal({ open, onClose, onCreate, notify, reservations = [] }) {
  const [form, setForm] = useState(EMPTY);
  const [packages, setPackages] = useState([]);
  const [loadingPkgs, setLoadingPkgs] = useState(open);
  const [saving, setSaving] = useState(false);
  const [errors, setErrors] = useState({});

  const { clients: clientDocs, findAllClients } = useClients();
  const [clientMode, setClientMode] = useState("new"); // "new" | "existing"
  const [clientQuery, setClientQuery] = useState("");
  const [pickedClient, setPickedClient] = useState(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const pickerRef = useRef(null);

  // Formulaire remis à zéro à chaque ouverture (ajusté pendant le rendu).
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setForm(EMPTY);
      setErrors({});
      setClientMode("new");
      setClientQuery("");
      setPickedClient(null);
      setLoadingPkgs(true);
    }
  }

  useEffect(() => {
    if (!open) return;
    db.listAll(Collections.PRODUCTS)
      .then((res) => setPackages((res.documents ?? res).filter((p) => p.title)))
      .catch(() => setPackages([]))
      .finally(() => setLoadingPkgs(false));
    findAllClients().catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => {
    const onClickOutside = (e) => {
      if (pickerRef.current && !pickerRef.current.contains(e.target)) setPickerOpen(false);
    };
    document.addEventListener("mousedown", onClickOutside);
    return () => document.removeEventListener("mousedown", onClickOutside);
  }, []);

  const mergedClients = useMemo(() => mergeClients(clientDocs, reservations), [clientDocs, reservations]);

  const clientMatches = useMemo(() => {
    const q = clientQuery.trim().toLowerCase();
    const pool = q
      ? mergedClients.filter((c) =>
          c.userName.toLowerCase().includes(q) || c.userEmail.toLowerCase().includes(q) || c.phone.toLowerCase().includes(q)
        )
      : mergedClients;
    return pool.slice(0, 8);
  }, [mergedClients, clientQuery]);

  const pickClient = (c) => {
    setPickedClient(c);
    setClientQuery(c.userName);
    setPickerOpen(false);
    setForm((f) => ({ ...f, userName: c.userName, userEmail: c.userEmail, userPhone: c.phone }));
  };

  const switchToNewClient = () => {
    setClientMode("new");
    setPickedClient(null);
    setClientQuery("");
    setForm((f) => ({ ...f, userName: "", userEmail: "", userPhone: "" }));
  };

  const selectedPkg = useMemo(
    () => packages.find((p) => p.$id === form.packageId) || null,
    [packages, form.packageId]
  );

  const set = (field, value) => setForm((f) => ({ ...f, [field]: value }));

  if (!open) return null;

  const validate = () => {
    const e = {};
    if (!form.packageId) e.packageId = "Choisissez un package";
    if (!form.userName.trim()) e.userName = "Nom requis";
    if (!form.dateFrom.trim()) e.dateFrom = "Date requise";
    if (!Number(form.totalPax) || Number(form.totalPax) <= 0) e.totalPax = "Nombre de voyageurs invalide";
    if (form.totalEstimate === "" || Number.isNaN(Number(form.totalEstimate)) || Number(form.totalEstimate) < 0) {
      e.totalEstimate = "Montant invalide";
    }
    setErrors(e);
    return Object.keys(e).length === 0;
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!validate()) return;
    setSaving(true);
    try {
      await onCreate({
        packageId: form.packageId,
        packageTitle: selectedPkg?.title || "",
        hotels: "[]",
        dateFrom: form.dateFrom.trim(),
        dateTo: form.dateTo.trim() || form.dateFrom.trim(),
        totalPax: Number(form.totalPax),
        participants: JSON.stringify([
          { fullName: form.userName.trim(), phone: form.userPhone.trim(), email: form.userEmail.trim() },
        ]),
        supplements: [],
        totalEstimate: Number(form.totalEstimate),
        userId: pickedClient?.userId || "",
        userEmail: form.userEmail.trim(),
        userName: form.userName.trim(),
        category: form.category.trim() || null,
        status: form.status,
      });
      notify?.("Réservation créée");
      onClose();
    } catch (err) {
      notify?.(err?.message || "Erreur lors de la création", "error");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      style={{
        position: "fixed", inset: 0, background: "rgba(24,24,27,0.45)", zIndex: 1000,
        display: "flex", alignItems: "flex-start", justifyContent: "center", padding: "32px 20px", overflowY: "auto",
      }}
      onClick={onClose}
    >
      <div
        style={{ background: "var(--adm-surface)", borderRadius: 12, border: "1px solid var(--adm-line)", width: "100%", maxWidth: 560, boxShadow: "var(--adm-shadow-lg)", fontFamily: "var(--adm-font)" }}
        onClick={(e) => e.stopPropagation()}
      >
        <div style={{ display: "flex", alignItems: "center", padding: "20px 24px", borderBottom: "1px solid var(--adm-line)" }}>
          <div style={{ flex: 1 }}>
            <p style={{ margin: 0, fontWeight: 600, fontSize: 16, color: "var(--adm-ink)" }}>Nouvelle réservation</p>
            <p style={{ margin: "2px 0 0", fontSize: 12.5, color: "var(--adm-muted)" }}>Réservation créée manuellement (téléphone, agence…)</p>
          </div>
          <button
            onClick={onClose}
            aria-label="Fermer"
            style={{ background: "none", border: "none", cursor: "pointer", color: "var(--adm-muted)", padding: 6, borderRadius: 6, display: "flex" }}
          >
            <X size={18} />
          </button>
        </div>

        <form onSubmit={handleSubmit} style={{ padding: 24, maxHeight: "70vh", overflowY: "auto" }}>
          <Field label="Package" required>
            <select
              style={inputStyle}
              value={form.packageId}
              onChange={(e) => set("packageId", e.target.value)}
              disabled={loadingPkgs}
            >
              <option value="">{loadingPkgs ? "Chargement…" : "Sélectionner un package"}</option>
              {packages.map((p) => (
                <option key={p.$id} value={p.$id}>{p.title}</option>
              ))}
            </select>
            {errors.packageId && <p style={{ color: "var(--adm-danger-fg)", fontSize: 12, marginTop: 4 }}>{errors.packageId}</p>}
          </Field>

          <div style={{ display: "flex", gap: 6, marginBottom: 12 }}>
            <button
              type="button"
              onClick={() => setClientMode("existing")}
              style={{
                flex: 1, display: "flex", alignItems: "center", justifyContent: "center", gap: 6,
                padding: "0 12px", minHeight: 34, borderRadius: 8, fontSize: 13, fontWeight: 500, cursor: "pointer", fontFamily: "inherit",
                border: clientMode === "existing" ? "1px solid var(--adm-primary)" : "1px solid var(--adm-line)",
                background: clientMode === "existing" ? "var(--adm-primary)" : "var(--adm-surface)",
                color: clientMode === "existing" ? "var(--adm-on-primary)" : "var(--adm-text-2)",
              }}
            >
              <UserCheck size={14} /> Client existant
            </button>
            <button
              type="button"
              onClick={switchToNewClient}
              style={{
                flex: 1, display: "flex", alignItems: "center", justifyContent: "center", gap: 6,
                padding: "0 12px", minHeight: 34, borderRadius: 8, fontSize: 13, fontWeight: 500, cursor: "pointer", fontFamily: "inherit",
                border: clientMode === "new" ? "1px solid var(--adm-primary)" : "1px solid var(--adm-line)",
                background: clientMode === "new" ? "var(--adm-primary)" : "var(--adm-surface)",
                color: clientMode === "new" ? "var(--adm-on-primary)" : "var(--adm-text-2)",
              }}
            >
              <UserPlus size={14} /> Nouveau client
            </button>
          </div>

          {clientMode === "existing" && (
            <div ref={pickerRef} style={{ position: "relative", marginBottom: 16 }}>
              <label style={labelStyle}>Rechercher un client</label>
              <div style={{ position: "relative" }}>
                <Search size={14} style={{ position: "absolute", left: 12, top: "50%", transform: "translateY(-50%)", color: "var(--adm-muted)" }} />
                <input
                  style={{ ...inputStyle, paddingLeft: 34 }}
                  value={clientQuery}
                  onChange={(e) => { setClientQuery(e.target.value); setPickerOpen(true); setPickedClient(null); }}
                  onFocus={() => setPickerOpen(true)}
                  placeholder="Nom, email ou téléphone…"
                />
                {pickedClient && (
                  <Check size={15} style={{ position: "absolute", right: 12, top: "50%", transform: "translateY(-50%)", color: "#16a34a" }} />
                )}
              </div>
              {pickerOpen && (
                <div style={{
                  position: "absolute", top: "100%", left: 0, right: 0, marginTop: 4, background: "#fff",
                  border: "1px solid var(--adm-line)", borderRadius: 10, boxShadow: "0 12px 32px rgba(24,24,27,.12)",
                  maxHeight: 220, overflowY: "auto", zIndex: 10,
                }}>
                  {clientMatches.length === 0 ? (
                    <p style={{ padding: "12px 14px", fontSize: 12.5, color: "var(--adm-muted)", margin: 0 }}>Aucun client trouvé.</p>
                  ) : (
                    clientMatches.map((c) => (
                      <button
                        key={c.key}
                        type="button"
                        onClick={() => pickClient(c)}
                        style={{
                          display: "block", width: "100%", textAlign: "left", padding: "10px 14px",
                          border: "none", background: "transparent", cursor: "pointer", borderBottom: "1px solid var(--adm-line-soft)", fontFamily: "inherit",
                        }}
                        onMouseDown={(e) => e.preventDefault()}
                      >
                        <div style={{ fontSize: 13, fontWeight: 600, color: "var(--adm-ink)" }}>{c.userName}</div>
                        <div style={{ fontSize: 12, color: "var(--adm-muted)" }}>
                          {[c.userEmail, c.phone].filter(Boolean).join(" · ") || "Aucun contact enregistré"}
                        </div>
                      </button>
                    ))
                  )}
                </div>
              )}
              {errors.userName && <p style={{ color: "var(--adm-danger-fg)", fontSize: 12, marginTop: 4 }}>{errors.userName}</p>}
            </div>
          )}

          {clientMode === "new" && (
            <>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 14 }}>
                <Field label="Nom du client" required>
                  <input style={inputStyle} value={form.userName} onChange={(e) => set("userName", e.target.value)} placeholder="Nom complet" />
                  {errors.userName && <p style={{ color: "var(--adm-danger-fg)", fontSize: 12, marginTop: 4 }}>{errors.userName}</p>}
                </Field>
                <Field label="Téléphone">
                  <input style={inputStyle} value={form.userPhone} onChange={(e) => set("userPhone", e.target.value)} placeholder="06 12 34 56 78" />
                </Field>
              </div>

              <Field label="Email">
                <input type="email" style={inputStyle} value={form.userEmail} onChange={(e) => set("userEmail", e.target.value)} placeholder="client@example.com" />
                <p style={{ fontSize: 12, color: "var(--adm-muted)", marginTop: 4 }}>
                  Sans email, aucune notification ne pourra être envoyée au client pour cette réservation.
                </p>
              </Field>
            </>
          )}

          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 14 }}>
            <Field label="Date de départ (JJ/MM)" required>
              <input style={inputStyle} value={form.dateFrom} onChange={(e) => set("dateFrom", e.target.value)} placeholder="15/06" />
              {errors.dateFrom && <p style={{ color: "var(--adm-danger-fg)", fontSize: 12, marginTop: 4 }}>{errors.dateFrom}</p>}
            </Field>
            <Field label="Date de retour (JJ/MM)">
              <input style={inputStyle} value={form.dateTo} onChange={(e) => set("dateTo", e.target.value)} placeholder="22/06" />
            </Field>
          </div>

          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 14 }}>
            <Field label="Voyageurs" required>
              <input type="number" min="1" style={inputStyle} value={form.totalPax} onChange={(e) => set("totalPax", e.target.value)} />
              {errors.totalPax && <p style={{ color: "var(--adm-danger-fg)", fontSize: 12, marginTop: 4 }}>{errors.totalPax}</p>}
            </Field>
            <Field label="Catégorie">
              <input style={inputStyle} value={form.category} onChange={(e) => set("category", e.target.value)} placeholder="Ex: 4 Étoiles" />
            </Field>
          </div>

          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 14 }}>
            <Field label="Montant total (DH)" required>
              <input type="number" min="0" style={inputStyle} value={form.totalEstimate} onChange={(e) => set("totalEstimate", e.target.value)} placeholder="18500" />
              {errors.totalEstimate && <p style={{ color: "var(--adm-danger-fg)", fontSize: 12, marginTop: 4 }}>{errors.totalEstimate}</p>}
            </Field>
            <Field label="Statut">
              <select style={inputStyle} value={form.status} onChange={(e) => set("status", e.target.value)}>
                {STATUS_OPTIONS.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
              </select>
            </Field>
          </div>

          <div className="adm-modal-footer">
            <button type="button" className="res-btn ghost" onClick={onClose} disabled={saving}>
              Annuler
            </button>
            <button type="submit" className="res-btn primary" disabled={saving}>
              {saving ? "Enregistrement…" : (<><Save size={14} /> Créer la réservation</>)}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

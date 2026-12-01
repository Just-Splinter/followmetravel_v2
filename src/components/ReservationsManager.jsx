import { useState, useEffect, useCallback, useRef } from "react";
import { createPortal } from "react-dom";
import { useSearchParams } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { downloadCsv, paymentsRows, reservationsRows } from "../services/exports";
import {
  AssigneeSelect, CostsTab, DocumentsTab, HistoryTab, ScheduleTab, TravelersTab,
} from "./reservation/ReservationTabs";
import PassTab from "./reservation/PassTab";
import { useReservation } from "../context/ReservationContext";
import { useHotels } from "../context/HotelsContext";
import { ownHeldQty, packageHotelEntry, reservationTravelStart, wouldExceedCapacity } from "../services/roomStock";
import HotelPicker from "./HotelPicker";
import NewReservationModal from "./NewReservationModal";
import BookingStepPanel, { StepBadge, StepCountdown } from "./reservation/BookingStepPanel";
import { reviewQueue, stepDeadline } from "../services/bookingLogic";
import { useAgency } from "../services/useAgency";
import db, { Collections } from "../services/database";
import { CONFLICT_MESSAGE, changedFields, isConflict } from "../services/concurrency";
import { roomTypesFor } from "../services/roomTypes";
import { sendTriggerEmail } from "../services/emailSender";
import { cancelReservation, confirmDossier } from "../services/booking";
import { hasRole } from "../services/roles";
import { useTeam } from "../services/opsFormat";
import { markReservationOpened } from "../services/operations";
import { useInjectStyles, useMediaQuery, WIDE_QUERY, STATUS_TRIGGER } from "../services/reservationShared";
import { Skeleton } from "./skeleton/Skeleton";
import {
  Search, X, Eye, Edit3, Trash2,
  Calendar, DollarSign, Receipt,
  CheckCircle, Clock, CreditCard, XCircle, Flag,
  Hash, ChevronLeft, ChevronRight, ChevronDown,
  ArrowUpDown, ArrowUp, ArrowDown, AlertCircle,
  Package, Hotel,
  Gift, Save, Plus, Download,
  Wallet, Banknote, ArrowRightLeft, Pencil, History,
} from "lucide-react";

// ─── Constants ───────────────────────────────────────────────────────────────
// Couleurs de sens (maquette) : En attente = ambre, Confirmée = bleu,
// Payée = vert, Annulée = rouge, Terminée = neutre.
const STATUS_MAP = {
  pending:   { label: "En attente", color: "#92400e", bg: "#fffbeb", border: "#fde68a", icon: Clock,       className: "pending" },
  confirmed: { label: "Confirmée",  color: "#1d4ed8", bg: "#eff6ff", border: "#bfdbfe", icon: CheckCircle, className: "confirmed" },
  paid:      { label: "Payée",      color: "#15803d", bg: "#f0fdf4", border: "#bbf7d0", icon: CreditCard,  className: "paid" },
  cancelled: { label: "Annulée",    color: "#b91c1c", bg: "#fef2f2", border: "#fecaca", icon: XCircle,     className: "cancelled" },
  completed: { label: "Terminée",   color: "#3f3f46", bg: "#f4f4f5", border: "#e4e4e7", icon: Flag,        className: "completed" },
};

const PAYMENT_METHODS = {
  cash:     { label: "Espèces",        color: "#16a34a", bg: "rgba(22,163,74,.1)",   border: "rgba(22,163,74,.3)",   icon: Banknote },
  transfer: { label: "Virement",       color: "#2563eb", bg: "rgba(37,99,235,.1)",   border: "rgba(37,99,235,.3)",   icon: ArrowRightLeft },
  card:     { label: "Carte bancaire", color: "#7c3aed", bg: "rgba(124,58,237,.1)",  border: "rgba(124,58,237,.3)",  icon: CreditCard },
  check:    { label: "Chèque",         color: "#d97706", bg: "rgba(217,119,6,.1)",   border: "rgba(217,119,6,.3)",   icon: Receipt },
  other:    { label: "Autre",          color: "#64748b", bg: "rgba(100,116,139,.1)", border: "rgba(100,116,139,.3)", icon: Wallet },
  // Règlement par avoir (application de l'agence) : affiché, jamais saisi ici.
  credit:   { label: "Avoir",          color: "#0f766e", bg: "rgba(15,118,110,.1)",  border: "rgba(15,118,110,.3)",  icon: Receipt, readOnly: true },
};

const PAGE_SIZE_OPTIONS = [5, 10, 20, 50];

const fmt = (n) =>
  new Intl.NumberFormat("fr-MA", { style: "currency", currency: "MAD", maximumFractionDigits: 0 }).format(n || 0);

const fmtDate = (iso) => {
  if (!iso) return "—";
  if (/^\d{2}\/\d{2}$/.test(iso)) return iso;
  if (typeof iso === "string" && iso.includes("/") && iso.length <= 10) return iso;
  try {
    return new Date(iso).toLocaleDateString("fr-FR", { day: "2-digit", month: "short", year: "numeric" });
  } catch { return iso; }
};


const parseJSON = (raw, fallback = []) => {
  try { return typeof raw === "string" ? JSON.parse(raw) : (Array.isArray(raw) ? raw : fallback); }
  catch { return fallback; }
};

const genId = () => `${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;

const getLeadParticipant = (participants) => {
  const list = parseJSON(participants);
  return list.find(p => p?.fullName || p?.phone || p?.email) || null;
};

// ─── Atoms ───────────────────────────────────────────────────────────────────
function StatusBadge({ status }) {
  const s = STATUS_MAP[status] || STATUS_MAP.pending;
  return <span className={`res-status ${s.className}`}><i className="res-status-dot" aria-hidden="true" />{s.label}</span>;
}

// Initiales d'un nom (avatar du conseiller).
const initials = (name = "") =>
  name.split(/[\s@._-]+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join("").toUpperCase() || "?";

// Menu « Exporter » (CSV) de l'en-tête de page.
function ExportMenu({ items }) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e) => { if (!ref.current?.contains(e.target)) setOpen(false); };
    const onKey = (e) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("mousedown", onDown); window.removeEventListener("keydown", onKey); };
  }, [open]);
  return (
    <div className="res-menu" ref={ref}>
      <button type="button" className="res-btn" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <Download size={14} strokeWidth={1.8} /> Exporter <ChevronDown size={13} />
      </button>
      {open && (
        <div className="res-menu-list" role="menu">
          {items.map((it) => (
            <button key={it.label} type="button" role="menuitem" className="res-menu-item" onClick={() => { setOpen(false); it.onClick(); }}>
              {it.label}<small>{it.hint}</small>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function Spinner({ size = 14 }) {
  return <span className="res-spinner" style={{ width: size, height: size }} />;
}

function Button({ children, onClick, variant = "primary", small = false, disabled = false, full = false, type = "button" }) {
  const cls = ["res-btn", variant, small && "small", full && "full"].filter(Boolean).join(" ");
  return <button type={type} className={cls} onClick={onClick} disabled={disabled}>{children}</button>;
}

function Pill({ children, active, onClick, color, bg, border, count }) {
  const style = active && color ? { "--pill-color": color, "--pill-bg": bg, "--pill-border": border, "--pill-shadow": bg } : {};
  return (
    <button className={`res-pill ${active ? "active" : ""}`} onClick={onClick} style={style}>
      {children}
      {count !== undefined && <span className="res-pill-count">{count}</span>}
    </button>
  );
}

// ─── Modal ───────────────────────────────────────────────────────────────────
// Rendue dans <body> (portail) : ouverte depuis la fenêtre du dossier, dont le
// transform enfermerait sinon le fond « fixed ». Échap est capté avant la
// fenêtre du dossier pour ne fermer que cette modale.
// Barre d'onglets défilante : un dégradé signale les onglets cachés à gauche
// ou à droite quand la colonne est trop étroite pour tous les afficher.
function ScrollTabs({ children, ...props }) {
  const ref = useRef(null);
  const [edges, setEdges] = useState({ start: false, end: false });
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => {
      const start = el.scrollLeft > 2;
      const end = el.scrollLeft + el.clientWidth < el.scrollWidth - 2;
      setEdges((e) => (e.start === start && e.end === end ? e : { start, end }));
    };
    update();
    el.addEventListener("scroll", update, { passive: true });
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => { el.removeEventListener("scroll", update); ro.disconnect(); };
  }, []);
  const cls = ["res-tabs", edges.start && "fade-start", edges.end && "fade-end"].filter(Boolean).join(" ");
  return <div ref={ref} className={cls} {...props}>{children}</div>;
}

function Modal({ open, onClose, title, icon: Icon, children, width = 440 }) {
  useEffect(() => {
    const h = (e) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      onClose?.();
    };
    if (open) window.addEventListener("keydown", h, true);
    return () => window.removeEventListener("keydown", h, true);
  }, [open, onClose]);
  if (!open) return null;
  return createPortal(
    <div className="res-modal-backdrop" onClick={(e) => e.target === e.currentTarget && onClose?.()}>
      <div className="res-modal" role="dialog" aria-modal="true" aria-label={typeof title === "string" ? title : undefined} style={{ maxWidth: width }}>
        {title && (
          <div className="res-modal-header">
            <span className="res-modal-title">{Icon && <Icon size={18} />}{title}</span>
            <button className="res-modal-close" onClick={onClose} aria-label="Fermer"><X size={18} /></button>
          </div>
        )}
        <div className="res-modal-body">{children}</div>
      </div>
    </div>,
    document.body,
  );
}

function ConfirmModal({ open, title, message, onConfirm, onCancel, variant = "danger", confirmLabel = "Confirmer", loading = false, icon: Icon = AlertCircle }) {
  if (!open) return null;
  return (
    <Modal open={open} onClose={!loading ? onCancel : undefined} title={title} icon={Icon} width={440}>
      <p className="res-modal-message">{message}</p>
      <div className="res-modal-actions">
        <Button variant="ghost" onClick={onCancel} disabled={loading}>Annuler</Button>
        <Button variant={variant} onClick={onConfirm} disabled={loading}>
          {loading ? <><Spinner size={13} /> En cours…</> : confirmLabel}
        </Button>
      </div>
    </Modal>
  );
}

// ─── Fenêtre de détail (modale centrée) ─────────────────────────────────────
// Même fenêtre partout : page Réservations et modale de détail commune
// (components/detail/DetailModalProvider), ouverte depuis n'importe quel tableau.
function Drawer({ open, onClose, title, label, icon: Icon, width = 900, children }) {
  useEffect(() => {
    const h = (e) => e.key === "Escape" && onClose();
    if (open) window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [open, onClose]);
  return (
    <>
      <div className="res-drawer-backdrop" onClick={onClose} style={{ opacity: open ? 1 : 0, pointerEvents: open ? "auto" : "none" }} />
      <div
        className="res-drawer"
        role="dialog"
        aria-modal="true"
        aria-label={label || (typeof title === "string" ? title : undefined)}
        style={{ "--sheet-w": `${width}px`, opacity: open ? 1 : 0, transform: open ? "translate(-50%, -50%) scale(1)" : "translate(-50%, -48%) scale(.98)", pointerEvents: open ? "auto" : "none" }}
      >
        <div className="res-drawer-header">
          <span className="res-drawer-title">{Icon && <Icon size={20} />}{title}</span>
          <button className="res-modal-close" onClick={onClose} aria-label="Fermer"><X size={18} /></button>
        </div>
        <div className="res-drawer-body">{children}</div>
      </div>
    </>
  );
}

// ─── Tab Header (with edit/save/cancel actions) ─────────────────────────────
function TabHeader({ icon: Icon, title, editing, onEdit, onSave, onCancel, saveLabel = "Sauvegarder", saving = false, saveDisabled = false, extraActions }) {
  return (
    <div className="res-tab-header">
      <div className="res-tab-header-title">
        {Icon && <Icon size={15} strokeWidth={1.8} style={{ color: "var(--adm-muted)" }} />}
        {title}
      </div>
      <div className="res-tab-header-actions">
        {extraActions}
        {editing ? (
          <>
            <Button variant="ghost" small onClick={onCancel} disabled={saving}>Annuler</Button>
            <Button small onClick={onSave} disabled={saving || saveDisabled}>
              {saving ? <><Spinner size={12} /> Sauvegarde…</> : <><Save size={12} /> {saveLabel}</>}
            </Button>
          </>
        ) : (
          <Button variant="ghost" small onClick={onEdit}>
            <Pencil size={12} /> Modifier
          </Button>
        )}
      </div>
    </div>
  );
}

// ─── Hotels Block (view) ─────────────────────────────────────────────────────
function HotelsBlock({ hotels }) {
  const list = parseJSON(hotels);
  if (!list.length) return <div style={{ color: "#94a3b8", fontSize: 13 }}>Aucun hôtel</div>;
  return (
    <div>
      {list.map((h, i) => (
        <div key={i} className="res-hotel-block" style={{ animationDelay: `${i * 0.05}s` }}>
          <div className="res-hotel-block-header">
            <div className="res-hotel-block-name"><Hotel size={15} /> {h.name}</div>
            <span className="res-hotel-block-subtotal">{fmt(h.subtotal)} · {h.pax} pax</span>
          </div>
          <div className="res-hotel-rooms">
            {(h.rooms || []).map((r, j) => (
              <span key={j} className="res-room-tag">
                {r.qty}× {r.type}
              </span>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

// ─── Participants Block (view) ───────────────────────────────────────────────
function SupplementsBlock({ supplements }) {
  const list = parseJSON(supplements);
  if (!list.length) return <div style={{ color: "#94a3b8", fontSize: 13, fontStyle: "italic" }}>Aucun supplément</div>;
  return (
    <div>
      {list.map((s, i) => (
        <div key={i} className="res-supplement-item" style={{ animationDelay: `${i * 0.05}s` }}>
          <div className="res-supplement-icon"><Gift size={15} /></div>
          <div style={{ flex: 1 }}>
            {/* Ancien format : clé seule (tous les voyageurs) ; nouveau : { label, qty, pricePerPax, price }. */}
            <div style={{ fontWeight: 700, color: "#1e293b", fontSize: 12 }}>
              {typeof s === "string" ? s : s.label || s.name || s.key}
              {s.qty ? <span style={{ fontWeight: 500, color: "#64748b" }}> — {s.qty} voyageur{s.qty > 1 ? "s" : ""}</span> : null}
            </div>
            {(s.price || s.pricePerPax) ? (
              <div style={{ color: "#64748b", fontSize: 12, marginTop: 2 }}>
                {s.pricePerPax && s.qty ? `${fmt(s.pricePerPax)} × ${s.qty} = ` : ""}{fmt(s.price ?? s.pricePerPax * (s.qty || 1))}
              </div>
            ) : null}
          </div>
        </div>
      ))}
    </div>
  );
}

// ─── Payment Form (contenu de la modale « Nouveau / Modifier le paiement ») ──
function PaymentForm({ initial, onCancel, onSubmit, saving, totalEstimate, totalPaid }) {
  const [form, setForm] = useState({
    id:        initial?.$id || initial?.id || "",
    date:      initial?.date || new Date().toISOString().slice(0, 10),
    amount:    initial?.amount ?? "",
    method:    initial?.method || "cash",
    reference: initial?.reference || "",
    note:      initial?.note || "",
  });

  const remaining = Number(totalEstimate || 0) - Number(totalPaid || 0);
  const isEdit = !!(initial?.$id || initial?.id);

  const set = (key) => (e) => {
    const v = e.target.type === "number" ? (e.target.value === "" ? "" : Number(e.target.value)) : e.target.value;
    setForm(f => ({ ...f, [key]: v }));
  };

  const handleSubmit = () => {
    if (!form.amount || Number(form.amount) <= 0) return;
    // `id` et `$id` identiques : le reçu PDF (onglet Documents, API) se retrouve par `id`.
    const pid = form.id || genId();
    onSubmit({
      ...form,
      id: pid,
      $id: pid,
      amount: Number(form.amount),
    });
  };

  return (
    <form onSubmit={(e) => { e.preventDefault(); handleSubmit(); }}>
      <div className="res-label">Méthode de paiement</div>
      <div className="res-pay-method-pills">
        {Object.entries(PAYMENT_METHODS).filter(([, m]) => !m.readOnly).map(([v, m]) => {
          const Icon = m.icon;
          const sel = form.method === v;
          return (
            <button
              key={v}
              type="button"
              className={`res-pay-method-pill ${sel ? "selected" : ""}`}
              style={{ "--m-color": m.color, "--m-bg": m.bg, "--m-border": m.border }}
              onClick={() => setForm(f => ({ ...f, method: v }))}
            >
              <Icon size={12} />{m.label}
            </button>
          );
        })}
      </div>

      <div className="res-field-row">
        <div className="res-field">
          <label className="res-label">Montant (MAD) *</label>
          <input className="res-input" type="number" step="any" min="0" inputMode="decimal" value={form.amount} onChange={set("amount")}
            placeholder={remaining > 0 ? `Reste: ${fmt(remaining)}` : "Montant"} autoFocus />
        </div>
        <div className="res-field">
          <label className="res-label">Date</label>
          <input className="res-input" type="date" value={form.date} onChange={set("date")} />
        </div>
      </div>

      <div className="res-field">
        <label className="res-label">Référence / N° transaction</label>
        <input className="res-input" value={form.reference} onChange={set("reference")} placeholder="Ex: VIR-2026-00123" />
      </div>

      <div className="res-field" style={{ marginBottom: 0 }}>
        <label className="res-label">Note (optionnel)</label>
        <textarea className="res-textarea" value={form.note} onChange={set("note")} placeholder="Détails, commentaire…" rows="2" />
      </div>

      <div style={{ display: "flex", gap: 8, justifyContent: "flex-end", marginTop: 16 }}>
        <Button variant="ghost" small onClick={onCancel} disabled={saving}>Annuler</Button>
        <Button small type="submit" disabled={saving || !form.amount || Number(form.amount) <= 0}>
          {saving ? <><Spinner size={12} /> Enregistrement…</> : <><Save size={12} /> {isEdit ? "Mettre à jour" : "Ajouter"}</>}
        </Button>
      </div>
    </form>
  );
}

// ─── Payments Tab ────────────────────────────────────────────────────────────
function PaymentsTab({ res, onSave, notify, startWithForm = false }) {
  const [payments, setPayments] = useState(() => parseJSON(res.payments));
  const [editingId, setEditingId] = useState(null);
  const [showForm, setShowForm] = useState(startWithForm);
  const [saving, setSaving] = useState(false);
  const [delTarget, setDelTarget] = useState(null);

  const totalEstimate = Number(res.totalEstimate || 0);
  const totalPaid = payments.reduce((s, p) => s + Number(p.amount || 0), 0);
  const remaining = Math.max(0, totalEstimate - totalPaid);
  const paidPct = totalEstimate > 0 ? Math.min(100, (totalPaid / totalEstimate) * 100) : 0;

  // Recalé sur le dossier quand ses paiements changent (ajusté pendant le rendu).
  const paymentsKey = `${res.$id}|${res.payments}`;
  const [paymentsFor, setPaymentsFor] = useState(paymentsKey);
  if (paymentsFor !== paymentsKey) {
    setPaymentsFor(paymentsKey);
    setPayments(parseJSON(res.payments));
  }

  const persist = async (next) => {
    setSaving(true);
    try {
      await onSave({ ...res, payments: JSON.stringify(next) });
      setPayments(next);
      setShowForm(false);
      setEditingId(null);
    } catch (e) {
      notify(e?.message || "Erreur lors de l'enregistrement", "error");
    } finally {
      setSaving(false);
    }
  };

  const handleSubmit = (data) => {
    const exists = payments.some(p => (p.$id || p.id) === data.$id);
    const next = exists
      ? payments.map(p => (p.$id || p.id) === data.$id ? data : p)
      : [...payments, data];
    persist(next);
  };

  const handleDelete = async () => {
    const id = delTarget.$id || delTarget.id;
    const next = payments.filter(p => (p.$id || p.id) !== id);
    setDelTarget(null);
    await persist(next);
    notify("Paiement supprimé");
  };

  const startEdit = (p) => { setEditingId(p.$id || p.id); setShowForm(true); };
  const startAdd = () => { setEditingId(null); setShowForm(true); };
  const cancelForm = () => { setShowForm(false); setEditingId(null); };

  const editingPayment = showForm && editingId ? payments.find(p => (p.$id || p.id) === editingId) : null;

  return (
    <div style={{ animation: "resFadeIn .3s ease" }}>

      {/* Dashboard */}
      <div className="res-pay-dashboard">
        <div className="res-pay-stat total">
          <div className="res-pay-stat-label"><DollarSign size={12} /> Total réservation</div>
          <div className="res-pay-stat-value">{fmt(totalEstimate)}</div>
          <div className="res-pay-stat-sub">{res.totalPax || 0} voyageur{(res.totalPax || 0) > 1 ? "s" : ""}</div>
        </div>
        <div className="res-pay-stat paid">
          <div className="res-pay-stat-label"><CheckCircle size={12} /> Total payé</div>
          <div className="res-pay-stat-value">{fmt(totalPaid)}</div>
          <div className="res-pay-stat-sub">{payments.length} paiement{payments.length > 1 ? "s" : ""}</div>
          <div className="res-pay-progress">
            <div className="res-pay-progress-bar" style={{ width: `${paidPct}%` }} />
          </div>
        </div>
        <div className={`res-pay-stat remaining ${remaining === 0 && totalPaid > 0 ? "paid-off" : ""}`}>
          <div className="res-pay-stat-label"><AlertCircle size={12} /> Reste à payer</div>
          <div className="res-pay-stat-value">{fmt(remaining)}</div>
          <div className="res-pay-stat-sub">
            {remaining === 0 && totalPaid > 0 ? "✓ Soldé" : `${paidPct.toFixed(0)}% payé`}
          </div>
        </div>
      </div>

      {/* Formulaire en modale */}
      <Modal
        open={showForm}
        onClose={saving ? undefined : cancelForm}
        title={editingId ? "Modifier le paiement" : "Nouveau paiement"}
        icon={editingId ? Pencil : Plus}
        width={600}
      >
        <PaymentForm
          key={editingId || "new"}
          initial={editingPayment}
          onCancel={cancelForm}
          onSubmit={handleSubmit}
          saving={saving}
          totalEstimate={totalEstimate}
          totalPaid={totalPaid}
        />
      </Modal>

      {/* List header */}
      <div className="res-pay-list-header">
        <div className="res-pay-list-title">
          <History size={15} /> Historique des paiements ({payments.length})
        </div>
        <Button small onClick={startAdd}>
          <Plus size={12} /> Nouveau paiement
        </Button>
      </div>

      {/* List */}
      {payments.length === 0 ? (
        <div className="res-pay-empty">
          <div className="res-pay-empty-icon"><Wallet size={24} /></div>
          <p className="res-pay-empty-title">Aucun paiement enregistré</p>
          <p className="res-pay-empty-sub">Commencez par enregistrer le premier paiement du client</p>
          <Button small onClick={startAdd}><Plus size={12} /> Ajouter un paiement</Button>
        </div>
      ) : (
        <div>
          {[...payments]
            .sort((a, b) => new Date(b.date || 0) - new Date(a.date || 0))
            .map((p, i) => {
              const m = PAYMENT_METHODS[p.method] || PAYMENT_METHODS.other;
              const Icon = m.icon;
              return (
                <div key={p.$id || p.id || i} className="res-pay-item" style={{ animationDelay: `${i * 0.04}s` }}>
                  <div className="res-pay-icon-wrap" style={{ "--pay-color": m.color, "--pay-bg": m.bg }}>
                    <Icon size={18} />
                  </div>
                  <div className="res-pay-info">
                    <div className="res-pay-method">{m.label}</div>
                    <div className="res-pay-meta">
                      <span><Calendar size={10} /> {fmtDate(p.date)}</span>
                      {p.reference && <span><Hash size={10} /> {p.reference}</span>}
                    </div>
                    {p.note && <div className="res-pay-note">{p.note}</div>}
                  </div>
                  <div className="res-pay-amount">{fmt(p.amount)}</div>
                  <div className="res-pay-actions">
                    <button className="res-icon-btn" title="Modifier" onClick={() => startEdit(p)}>
                      <Edit3 size={14} />
                    </button>
                    <button className="res-icon-btn danger" title="Supprimer" onClick={() => setDelTarget(p)}>
                      <Trash2 size={14} />
                    </button>
                  </div>
                </div>
              );
            })}
        </div>
      )}

      <ConfirmModal
        open={!!delTarget}
        title="Supprimer le paiement"
        message={`Supprimer définitivement ce paiement de ${fmt(delTarget?.amount)} ? Le montant restant sera recalculé.`}
        confirmLabel="Supprimer"
        variant="danger"
        icon={Trash2}
        onConfirm={handleDelete}
        onCancel={() => setDelTarget(null)}
        loading={saving}
      />
    </div>
  );
}

// ─── Detail Drawer (with inline edit per tab) ───────────────────────────────
// variant « modal » : fenêtre centrée (modale commune, écrans < 1280px, page Clients).
// variant « panel » : panneau du dossier dans la vue maître-détail de la page Réservations.
/**
 * Annuler un dossier comme dans l'app : barème du voyage (ou de l'agence) selon la date, remboursement
 * ou avoir, raison obligatoire. Un conseiller envoie une demande au gérant quand la règle l'exige.
 */
function CancelDossierModal({ open, res, onClose, onDone, notify }) {
  const [reason, setReason] = useState("");
  const [settlement, setSettlement] = useState("refund");
  const [partial, setPartial] = useState("");
  const [preview, setPreview] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const id = res?.$id;

  useEffect(() => {
    if (!open || !id) return undefined;
    let alive = true;
    const t = setTimeout(() => {
      cancelReservation(id, { dryRun: true, settlement, ...(settlement === "partial" ? { refundAmount: Number(partial) || 0 } : {}) })
        .then((q) => { if (alive) { setPreview(q); setError(null); } })
        .catch((e) => { if (alive) setError(e?.message || "Aperçu indisponible."); });
    }, 250);
    return () => { alive = false; clearTimeout(t); };
  }, [open, id, settlement, partial]);

  const submit = async () => {
    if (!reason.trim()) return setError("Indiquez la raison de l'annulation.");
    setBusy(true);
    setError(null);
    try {
      const r = await cancelReservation(id, { dryRun: false, reason: reason.trim(), settlement, ...(settlement === "partial" ? { refundAmount: Number(partial) || 0 } : {}) });
      if (r?.request) notify("Demande d'annulation envoyée au gérant pour validation.");
      else notify(`Dossier annulé${r?.creditNumber ? ` · avoir ${r.creditNumber}` : ""} ✓`);
      onDone(r);
    } catch (e) {
      setError(e?.message || "Annulation impossible.");
    } finally {
      setBusy(false);
    }
  };

  const dh = (n) => `${Math.round(Number(n) || 0).toLocaleString("fr-FR")} DH`;
  return (
    <Modal open={open} onClose={busy ? undefined : onClose} title="Annuler le dossier" icon={XCircle} width={520}>
      <p className="res-muted" style={{ marginTop: 0 }}>
        {res?.userName} · {res?.packageTitle}. Le client est prévenu par e-mail (et WhatsApp selon son accord).
      </p>
      {preview && (
        <div className="res-cancel-quote" role="status">
          <div><span>{preview.daysBefore === null ? "Date de départ inconnue" : preview.daysBefore < 0 ? "Départ passé" : `J-${preview.daysBefore}`}</span><b>Frais {preview.feePercent} % · {dh(preview.fee)}</b></div>
          <div><span>Déjà payé</span><b>{dh(preview.paid)}</b></div>
          <div><span>À rendre au client</span><b>{dh(preview.refundable)}</b></div>
          {preview.refundAmount > 0 && <div><span>Remboursement (à payer par la comptabilité)</span><b>{dh(preview.refundAmount)}</b></div>}
          {preview.creditAmount > 0 && <div><span>Avoir{preview.creditExpiresAt ? ` (valable jusqu'au ${String(preview.creditExpiresAt).slice(8, 10)}/${String(preview.creditExpiresAt).slice(5, 7)}/${String(preview.creditExpiresAt).slice(0, 4)})` : ""}</span><b>{dh(preview.creditAmount)}</b></div>}
        </div>
      )}
      <div className="res-cancel-form">
        <label className="res-label">Ce qui est rendu au client</label>
        <div className="res-segmented" role="group" aria-label="Ce qui est rendu au client">
          {[["refund", "Remboursement"], ["credit", "Avoir"], ["partial", "Les deux"]].map(([k, l]) => (
            <button key={k} type="button" aria-pressed={settlement === k} className={settlement === k ? "on" : ""} onClick={() => setSettlement(k)}>{l}</button>
          ))}
        </div>
        {settlement === "partial" && (
          <label className="res-label">Montant remboursé (le reste en avoir)
            <input className="res-input" type="number" min="0" inputMode="decimal" value={partial} onChange={(e) => setPartial(e.target.value)} />
          </label>
        )}
        <label className="res-label">Raison (obligatoire)
          <textarea className="res-input" rows={3} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Ex. : le client annule pour raison médicale" />
        </label>
      </div>
      {error && <p className="res-error" role="alert">{error}</p>}
      <div className="res-modal-actions">
        <Button variant="ghost" onClick={onClose} disabled={busy}>Retour</Button>
        <Button variant="danger" onClick={submit} disabled={busy || !preview}>{busy ? "Annulation…" : "Annuler le dossier"}</Button>
      </div>
    </Modal>
  );
}

export function DetailDrawer({ onLocalUpdate, open, res, onClose, onSave, onStatusChange, notify, variant = "modal" }) {
  const panel = variant === "panel";

  // Première ouverture par l'équipe : la réservation n'est plus « nouvelle »
  // (pour tous les membres). Une seule requête par dossier et par session.
  const openedSent = useRef(new Set());
  useEffect(() => {
    if (!open || !res?.$id || res.openedAt || openedSent.current.has(res.$id)) return;
    openedSent.current.add(res.$id);
    markReservationOpened(res.$id)
      .then((r) => onLocalUpdate?.({ $id: res.$id, openedAt: r.openedAt, openedBy: r.openedBy }))
      .catch(() => openedSent.current.delete(res.$id));
  }, [open, res?.$id, res?.openedAt, onLocalUpdate]);
  const { getBooked, refreshAvailability } = useHotels();
  useEffect(() => { refreshAvailability(); }, [refreshAvailability]);

  // Room allotment lives on the package (per hotel row, per package — the
  // same physical hotel can be pooled differently across packages), not on
  // the reservation itself, so checking capacity means loading the package
  // this reservation was made against.
  const [loadedPkg, setLoadedPkg] = useState({ id: null, doc: null });
  const pkgDoc = res?.packageId && loadedPkg.id === res.packageId ? loadedPkg.doc : null;
  useEffect(() => {
    const id = res?.packageId;
    if (!id) return;
    let alive = true;
    db.get(Collections.PRODUCTS, id)
      .then((doc) => { if (alive) setLoadedPkg({ id, doc }); })
      .catch(() => { if (alive) setLoadedPkg({ id, doc: null }); });
    return () => { alive = false; };
  }, [res?.packageId]);

  // Formule du dossier (`res.category`) : la ligne d'hôtel et son contingent
  // viennent de cette formule, pas de la première qui contient l'hôtel.
  const pkgHotelEntry = (hotelId) => {
    if (!pkgDoc || !hotelId) return null;
    let data;
    try { data = typeof pkgDoc.data === "string" ? JSON.parse(pkgDoc.data) : pkgDoc.data; } catch { return null; }
    return packageHotelEntry(data, hotelId, res?.category);
  };
  const pkgHotelRow = (hotelId) => pkgHotelEntry(hotelId)?.row ?? null;

  // A reservation's `rooms[].type` is the formule's own column label — which
  // may be a custom one ("Baby 1-2"), not just the four classic types — so
  // resolve the allotment column against that package's actual columns.
  const pkgRoomType = (hotelId, type) => {
    const entry = pkgHotelEntry(hotelId);
    if (!entry) return null;
    return roomTypesFor(entry.cat).find((rt) => rt.label === type) || null;
  };

  // Contingent par départ, comme l'API : chambres tenues sur le départ de
  // ce dossier (même voyage, même date de départ, dossiers actifs). La
  // quantité déjà enregistrée du dossier y est comptée : on la retire
  // (ownHeldQty, 0 si le dossier n'est pas actif) pour ne pas le compter deux fois.
  const resStart = res ? reservationTravelStart(res) : null;
  const bookedOnRes = (hotelId, type) => getBooked(hotelId, res.packageId, type, { start: resStart });
  const originalQty = (hotelId, type) => ownHeldQty(res, hotelId, type);

  const [tab, setTab] = useState("details");
  const [payWithForm, setPayWithForm] = useState(false); // « + Nouveau paiement » depuis la synthèse
  const [changingStatus, setCS] = useState(false);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [actionBusy, setActionBusy] = useState(false);
  const { user } = useAuth() || {};
  const [pendingStatus, setPS] = useState(null);
  const [statusLoading, setSL] = useState(false);

  // Per-tab editing states
  const [editDetails, setEditDetails] = useState(false);
  const [editHotels, setEditHotels] = useState(false);
  const [editSupplements, setEditSupplements] = useState(false);

  // Drafts
  const [draftDetails, setDraftDetails] = useState({});
  const [draftHotels, setDraftHotels] = useState([]);
  const [draftSupplements, setDraftSupplements] = useState([]);

  const [savingTab, setSavingTab] = useState(null);

  // Fermeture : retour à l'onglet Détails, sans édition en cours (ajusté pendant le rendu).
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (!open) {
      setTab("details");
      setPayWithForm(false);
      setCS(false);
      setPS(null);
      setEditDetails(false);
      setEditHotels(false);
      setEditSupplements(false);
    }
  }

  // Brouillons recalés sur le dossier, et à chaque entrée ou sortie d'édition.
  const draftsKey = `${res?.$id}|${editDetails}|${editHotels}|${editSupplements}`;
  const [draftsFor, setDraftsFor] = useState(null);
  if (res && draftsFor !== draftsKey) {
    setDraftsFor(draftsKey);
    setDraftDetails({
      packageTitle:  res.packageTitle || "",
      dateFrom:      res.dateFrom || "",
      dateTo:        res.dateTo || "",
      userName:      res.userName || "",
      userEmail:     res.userEmail || "",
      totalPax:      res.totalPax || 0,
      totalEstimate: res.totalEstimate || 0,
      ref:           res.ref || "",
    });
    setDraftHotels(parseJSON(res.hotels));
    setDraftSupplements(parseJSON(res.supplements).map((s) => (typeof s === "string" ? { key: s, label: s } : s)));
  }

  if (!res) return null;

  const hotels = parseJSON(res.hotels);
  const participants = parseJSON(res.participants);
  const supplements = parseJSON(res.supplements);
  const payments = parseJSON(res.payments);
  const lead = getLeadParticipant(res.participants);

  const TABS = [
    { id: "details",      label: "Réservation" },
    { id: "hotels",       label: "Hôtels",       n: hotels.length },
    { id: "participants", label: "Voyageurs",    n: `${participants.filter(p => p?.fullName).length}/${res.totalPax || participants.length}` },
    { id: "supplements",  label: "Suppléments",  n: supplements.length },
    { id: "payments",     label: "Paiements",    n: payments.length },
    { id: "schedule",     label: "Échéancier" },
    { id: "documents",    label: "Documents" },
    { id: "pass",         label: "Follow Me Pass" },
    { id: "costs",        label: "Coûts" },
    { id: "history",      label: "Historique" },
  ];

  // Synthèse de paiement (colonne de droite de l'onglet Réservation)
  const totalEstimate = Number(res.totalEstimate || 0);
  const totalPaid = payments.reduce((s, p) => s + Number(p.amount || 0), 0);
  const remaining = Math.max(0, totalEstimate - totalPaid);
  const paidPct = totalEstimate > 0 ? Math.min(100, (totalPaid / totalEstimate) * 100) : 0;
  const phone = lead?.phone || "";
  const email = res.userEmail || lead?.email || "";
  const goTab = (id) => { setPayWithForm(false); setTab(id); };

  const handleStatusConfirm = async () => {
    setSL(true);
    await onStatusChange(res.$id, pendingStatus);
    setSL(false);
    setPS(null);
    setCS(false);
  };

  // Generic save helper
  const saveTab = async (tabKey, patch) => {
    setSavingTab(tabKey);
    try {
      const data = { ...res, ...patch };
      await onSave(data);
      notify("Modifications enregistrées ✓");
      return true;
    } catch (e) {
      notify(e?.message || "Erreur lors de la sauvegarde", "error");
      return false;
    } finally {
      setSavingTab(null);
    }
  };

  const saveDetails = async () => {
    const ok = await saveTab("details", draftDetails);
    if (ok) setEditDetails(false);
  };
  const saveHotels = async () => {
    const ok = await saveTab("hotels", { hotels: JSON.stringify(draftHotels) });
    if (ok) setEditHotels(false);
  };
  const saveSupplements = async () => {
    const ok = await saveTab("supplements", { supplements: JSON.stringify(draftSupplements) });
    if (ok) setEditSupplements(false);
  };

  // Hotels edit helpers
  const updateHotel = (i, field, val) => setDraftHotels(hs => hs.map((h, idx) => idx === i ? { ...h, [field]: val } : h));
  // Picker selection sends name+id together; undefined keys (city/stars are
  // never sent while free-typing) must not overwrite what's already there.
  const updateHotelFields = (i, fields) => {
    const defined = Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined));
    setDraftHotels(hs => hs.map((h, idx) => idx === i ? { ...h, ...defined } : h));
  };
  const addRoom = (hi) => setDraftHotels(hs => hs.map((h, idx) => idx === hi ? { ...h, rooms: [...(h.rooms || []), { type: "Double", qty: 1 }] } : h));
  const updateRoom = (hi, ri, field, val) => setDraftHotels(hs => hs.map((h, idx) => idx === hi ? {
    ...h, rooms: h.rooms.map((r, ridx) => ridx === ri ? { ...r, [field]: field === "qty" ? Number(val) : val } : r)
  } : h));
  const removeRoom = (hi, ri) => setDraftHotels(hs => hs.map((h, idx) => idx === hi ? { ...h, rooms: h.rooms.filter((_, ridx) => ridx !== ri) } : h));
  const addHotel = () => setDraftHotels(hs => [...hs, { name: "", hotelId: null, rooms: [{ type: "Double", qty: 1 }], subtotal: 0, pax: 0 }]);
  const removeHotel = (i) => setDraftHotels(hs => hs.filter((_, idx) => idx !== i));

  // Supplements edit helpers
  const updateSupplement = (i, field, val) => setDraftSupplements(ss => ss.map((s, idx) => idx === i ? { ...s, [field]: field === "price" ? Number(val) : val } : s));
  const addSupplement = () => setDraftSupplements(ss => [...ss, { label: "", price: 0 }]);
  const removeSupplement = (i) => setDraftSupplements(ss => ss.filter((_, idx) => idx !== i));

  const ROOM_TYPES = ["Single", "Double", "Triple", "Quadruple", "Suite"];

  // The generic list above plus the columns this package's own formule
  // actually prices — otherwise a custom type ("Baby 1-2") isn't in the
  // options and the select renders blank / silently rewrites it on save.
  const roomTypeOptions = (hotelId, current) => {
    const entry = pkgHotelEntry(hotelId);
    const fromPkg = entry ? roomTypesFor(entry.cat).map((rt) => rt.label) : [];
    return [...new Set([...ROOM_TYPES, ...fromPkg, ...(current ? [current] : [])])];
  };

  // ── En-tête du dossier : repères, conseiller, changement de statut ──
  const metaLine = (
    <div className="res-dossier-meta">
      <span className="res-mono res-dossier-ref">{res.ref || "—"}</span>
      <span>{res.userName || "—"}</span>
      {phone && <a href={`tel:${phone.replace(/\s+/g, "")}`}>{phone}</a>}
      {email && <a href={`mailto:${email}`}>{email}</a>}
    </div>
  );

  // Statut : actions métier (confirmer, annuler avec barème) ; « Payée » et « Terminée » sont
  // automatiques ; le gérant garde une correction manuelle.
  const editor = hasRole(user, "admin", "agent");
  const isManager = hasRole(user, "admin");
  const inFlow = res.status === "pending" && !!res.bookingStep;
  const canConfirm = editor && res.status === "pending" && !inFlow;
  const canCancel = editor && ["pending", "confirmed", "paid"].includes(res.status) && !inFlow;
  const doConfirm = async () => {
    setActionBusy(true);
    try {
      const r = await confirmDossier(res.$id);
      onLocalUpdate?.({ $id: res.$id, status: "confirmed", confirmedAt: r?.confirmedAt });
      notify("Dossier confirmé · e-mail de confirmation envoyé au client ✓");
    } catch (e) {
      notify(e?.message || "Confirmation impossible.", "error");
    } finally {
      setActionBusy(false);
    }
  };
  const actions = (
    <div className="res-dossier-actions">
      <AssigneeSelect res={res} onSave={onSave} notify={notify} />
      {canConfirm && (
        <button type="button" className="res-btn small primary" onClick={doConfirm} disabled={actionBusy}>
          {actionBusy ? "Confirmation…" : "Confirmer"}
        </button>
      )}
      {canCancel && (
        <button type="button" className="res-btn small danger" onClick={() => setCancelOpen(true)}>Annuler le dossier…</button>
      )}
      {isManager && (
        <button type="button" className="res-btn small" aria-expanded={changingStatus} onClick={() => { setCS(v => !v); setPS(null); }} title="Correction manuelle (gérant)">
          {changingStatus ? "Fermer" : "Corriger le statut"}
        </button>
      )}
      {panel && (
        <button type="button" className="res-btn small res-btn-icon" onClick={onClose} aria-label="Fermer le dossier" title="Fermer le dossier">
          <X size={15} />
        </button>
      )}
    </div>
  );

  const statusPills = changingStatus && (
    <div className="res-status-pills" role="group" aria-label="Nouveau statut">
      {Object.entries(STATUS_MAP).map(([v, s]) => {
        const isSel = pendingStatus === v;
        const isCur = res.status === v;
        return (
          <button key={v} type="button" className={`res-status-pill ${isSel ? "selected" : ""}`} onClick={() => setPS(v)} disabled={isCur}
            style={{ color: s.color, borderColor: isSel ? s.color : s.border, background: s.bg }}>
            <i className={`res-status-dot ${s.className}`} aria-hidden="true" />{s.label}{isCur ? " (actuel)" : ""}
          </button>
        );
      })}
    </div>
  );

  const tabsBar = (
    <ScrollTabs role="tablist" aria-label="Sections du dossier">
      {TABS.map(t => (
        <button key={t.id} type="button" role="tab" aria-selected={tab === t.id} className={`res-tab ${tab === t.id ? "active" : ""}`} onClick={(e) => { goTab(t.id); e.currentTarget.scrollIntoView({ block: "nearest", inline: "nearest" }); }}>
          {t.label}{t.n !== undefined && <span className="res-tab-n">{t.n}</span>}
        </button>
      ))}
    </ScrollTabs>
  );

  const content = (
    <>
      <CancelDossierModal
        open={cancelOpen}
        res={res}
        notify={notify}
        onClose={() => setCancelOpen(false)}
        onDone={(r) => {
          setCancelOpen(false);
          if (r?.applied) onLocalUpdate?.({ $id: res.$id, status: "cancelled", cancelledAt: new Date().toISOString(), ...(res.bookingStep ? { bookingStep: null } : {}) });
        }}
      />
      <ConfirmModal
        open={!!pendingStatus}
        title="Corriger le statut (gérant)"
        message={`Changer le statut de "${STATUS_MAP[res.status]?.label}" → "${STATUS_MAP[pendingStatus]?.label}" pour ${res.userName} ?`}
        confirmLabel="Confirmer"
        variant="primary"
        icon={STATUS_MAP[pendingStatus]?.icon || CheckCircle}
        onConfirm={handleStatusConfirm}
        onCancel={() => setPS(null)}
        loading={statusLoading}
      />

      {/* ── TAB: Détails ── */}
      {tab === "details" && (
        <BookingStepPanel
          res={res}
          pkgDoc={pkgDoc}
          onUpdated={(doc) => onLocalUpdate?.(doc)}
          onRecordPayment={() => { setPayWithForm(true); setTab("payments"); }}
          notify={notify}
        />
      )}
      {tab === "details" && (
        <div className="res-details">
         <div className="res-details-main">

          <TabHeader
            title="Informations générales"
            editing={editDetails}
            onEdit={() => setEditDetails(true)}
            onSave={saveDetails}
            onCancel={() => setEditDetails(false)}
            saving={savingTab === "details"}
          />


          {editDetails ? (
            <div style={{ animation: "resSlideDown .3s ease" }}>
              <div className="res-field">
                <label className="res-label">Package / Destination</label>
                <input className="res-input" value={draftDetails.packageTitle || ""}
                  onChange={e => setDraftDetails(d => ({ ...d, packageTitle: e.target.value }))}
                  placeholder="Ex: ISTANBUL" />
              </div>
              <div className="res-field">
                <label className="res-label">Référence</label>
                <input className="res-input" value={draftDetails.ref || ""}
                  onChange={e => setDraftDetails(d => ({ ...d, ref: e.target.value }))} />
              </div>
              <div className="res-field-row">
                <div className="res-field">
                  <label className="res-label">Date de départ</label>
                  <input className="res-input" value={draftDetails.dateFrom || ""}
                    onChange={e => setDraftDetails(d => ({ ...d, dateFrom: e.target.value }))} placeholder="JJ/MM" />
                </div>
                <div className="res-field">
                  <label className="res-label">Date de retour</label>
                  <input className="res-input" value={draftDetails.dateTo || ""}
                    onChange={e => setDraftDetails(d => ({ ...d, dateTo: e.target.value }))} placeholder="JJ/MM" />
                </div>
              </div>
              <div className="res-field-row">
                <div className="res-field">
                  <label className="res-label">Nom du client</label>
                  <input className="res-input" value={draftDetails.userName || ""}
                    onChange={e => setDraftDetails(d => ({ ...d, userName: e.target.value }))} />
                </div>
                <div className="res-field">
                  <label className="res-label">Email</label>
                  <input className="res-input" type="email" value={draftDetails.userEmail || ""}
                    onChange={e => setDraftDetails(d => ({ ...d, userEmail: e.target.value }))} />
                </div>
              </div>
              <div className="res-field-row">
                <div className="res-field">
                  <label className="res-label">Total pax</label>
                  <input className="res-input" type="number" min="0" value={draftDetails.totalPax ?? 0}
                    onChange={e => setDraftDetails(d => ({ ...d, totalPax: Number(e.target.value) }))} />
                </div>
                <div className="res-field">
                  <label className="res-label">Total estimé (MAD)</label>
                  <input className="res-input" type="number" step="500" min="0" value={draftDetails.totalEstimate ?? 0}
                    onChange={e => setDraftDetails(d => ({ ...d, totalEstimate: Number(e.target.value) }))} />
                </div>
              </div>
            </div>
          ) : (
            <dl className="res-dl">
              {[
                { label: "Package",      value: res.packageTitle || "—" },
                { label: "Référence",    value: res.ref || "—", mono: true },
                { label: "Client",       value: res.userName || "—" },
                { label: "Email",        value: email || "—" },
                { label: "Téléphone",    value: phone || "—" },
                { label: "Départ",       value: fmtDate(res.dateFrom), mono: true },
                { label: "Retour",       value: fmtDate(res.dateTo), mono: true },
                { label: "Total pax",    value: `${res.totalPax || 0} voyageur${res.totalPax > 1 ? "s" : ""}` },
                { label: "Total estimé", value: fmt(res.totalEstimate) },
                { label: "Créée le",     value: fmtDate(res.$createdAt) },
                { label: "Réf. interne", value: `#${(res.$id || "").slice(-8).toUpperCase()}`, mono: true },
              ].map((row) => (
                <div key={row.label}>
                  <dt>{row.label}</dt>
                  <dd className={row.mono ? "res-mono" : undefined}>{row.value}</dd>
                </div>
              ))}
            </dl>
          )}

          {!editDetails && hotels.length > 0 && (
            <div className="res-block">
              <div className="res-block-head">
                <h3 className="res-h3">Hébergement</h3>
                <button type="button" className="res-link-btn" onClick={() => goTab("hotels")}>Gérer les hôtels</button>
              </div>
              {hotels.map((h, i) => (
                <div key={i} className="res-lodging">
                  <span className="res-lodging-ico" aria-hidden="true"><Hotel size={17} strokeWidth={1.7} /></span>
                  <span className="res-lodging-txt">
                    <b>{h.name || "Hôtel"}</b>
                    <span>
                      {[(h.rooms || []).map((r) => `${r.qty} × ${r.type}`).join(", "), h.pax ? `${h.pax} pers.` : ""].filter(Boolean).join(" · ") || "—"}
                    </span>
                  </span>
                  {Number(h.subtotal) > 0 && <b className="res-num">{fmt(h.subtotal)}</b>}
                </div>
              ))}
            </div>
          )}
         </div>

         {/* Synthèse : paiement */}
         <aside className="res-details-side" aria-label="Synthèse du dossier">
           <div className="res-side-card">
             <h3 className="res-h3">Paiement</h3>
             <div className="res-side-row"><span>Total réservation</span><b>{fmt(totalEstimate)}</b></div>
             <div className="res-side-row"><span>Total payé</span><b>{fmt(totalPaid)}</b></div>
             <span className="res-progress" role="progressbar" aria-valuenow={Math.round(paidPct)} aria-valuemin={0} aria-valuemax={100} aria-label="Part payée">
               <span style={{ width: `${paidPct}%` }} />
             </span>
             <div className="res-side-row">
               <span>Reste à payer</span>
               <b className={remaining > 0 ? "is-due" : totalPaid > 0 ? "is-ok" : undefined}>{fmt(remaining)}</b>
             </div>
             <button type="button" className="res-btn small full" onClick={() => { setTab("payments"); setPayWithForm(true); }}>
               <Plus size={13} /> Nouveau paiement
             </button>
           </div>
         </aside>
        </div>
      )}

      {/* ── TAB: Hôtels ── */}
      {tab === "hotels" && (
        <div style={{ animation: "resFadeIn .3s ease" }}>
          <TabHeader
            icon={Hotel}
            title={`Hôtels (${(editHotels ? draftHotels : hotels).length})`}
            editing={editHotels}
            onEdit={() => setEditHotels(true)}
            onSave={saveHotels}
            onCancel={() => setEditHotels(false)}
            saving={savingTab === "hotels"}
            saveDisabled={editHotels && draftHotels.some(h => {
              const row = pkgHotelRow(h.hotelId);
              if (!row?.blockWhenFull) return false;
              return (h.rooms || []).some(r => {
                const rt = pkgRoomType(h.hotelId, r.type);
                const total = rt && Number(row.allotment?.[rt.colIdx]) || 0;
                if (!total) return false;
                return wouldExceedCapacity({
                  draftQty: Number(r.qty) || 0,
                  catalogTotal: total,
                  globalBooked: bookedOnRes(h.hotelId, r.type),
                  originalQty: originalQty(h.hotelId, r.type),
                });
              });
            })}
          />

          {editHotels ? (
            <div style={{ animation: "resSlideDown .3s ease" }}>
              {draftHotels.map((h, hi) => (
                <div key={hi} style={{ border: "1.5px solid #e2e8f0", borderRadius: 12, padding: "16px 18px", marginBottom: 12, background: "#f8fafc", position: "relative" }}>
                  <div style={{ position: "absolute", top: 10, left: 14, fontSize: 11, color: "#94a3b8", fontWeight: 700 }}>HÔTEL {hi + 1}</div>
                  <button
                    onClick={() => removeHotel(hi)}
                    style={{ position: "absolute", top: 10, right: 10, background: "#fef2f2", border: "1px solid rgba(220,38,38,.2)", borderRadius: 6, color: "#dc2626", cursor: "pointer", padding: "4px 8px", fontSize: 11, fontWeight: 700, fontFamily: "inherit", display: "inline-flex", alignItems: "center", gap: 4 }}>
                    <X size={11} /> Retirer
                  </button>

                  <div style={{ marginTop: 18 }}>
                    <div className="res-field-row">
                      <div className="res-field">
                        <label className="res-label">Nom de l'hôtel</label>
                        <HotelPicker
                          value={h.name || ""}
                          linked={!!h.hotelId}
                          onSelect={({ id, name }) => updateHotelFields(hi, { hotelId: id, name })}
                          inputClassName="res-input"
                        />
                      </div>
                      <div className="res-field-row" style={{ alignItems: "end", gap: 8 }}>
                        <div className="res-field">
                          <label className="res-label">Pax</label>
                          <input className="res-input" type="number" min="0" value={h.pax ?? 0} onChange={e => updateHotel(hi, "pax", Number(e.target.value))} />
                        </div>
                        <div className="res-field">
                          <label className="res-label">Sous-total (MAD)</label>
                          <input className="res-input" type="number" step="500" min="0" value={h.subtotal ?? 0} onChange={e => updateHotel(hi, "subtotal", Number(e.target.value))} />
                        </div>
                      </div>
                    </div>

                    <div style={{ marginTop: 4 }}>
                      <label className="res-label" style={{ marginBottom: 8, display: "block" }}>Chambres</label>
                      {(h.rooms || []).map((r, ri) => {
                        const row = pkgHotelRow(h.hotelId);
                        const rt = pkgRoomType(h.hotelId, r.type);
                        const total = row && rt ? Number(row.allotment?.[rt.colIdx]) || 0 : 0;
                        const tracked = total > 0;
                        const booked = tracked ? bookedOnRes(h.hotelId, r.type) : null;
                        const over = tracked && wouldExceedCapacity({
                          draftQty: Number(r.qty) || 0,
                          catalogTotal: total,
                          globalBooked: booked,
                          originalQty: originalQty(h.hotelId, r.type),
                        });
                        return (
                          <div key={ri}>
                            <div style={{ display: "flex", gap: 8, alignItems: "center", marginBottom: tracked ? 2 : 6 }}>
                              <select className="res-select" style={{ flex: 1 }} value={r.type || "Double"} onChange={e => updateRoom(hi, ri, "type", e.target.value)}>
                                {roomTypeOptions(h.hotelId, r.type).map(t => <option key={t} value={t}>{t}</option>)}
                              </select>
                              <input className="res-input" style={{ width: 70 }} type="number" min="1" value={r.qty ?? 1} onChange={e => updateRoom(hi, ri, "qty", e.target.value)} />
                              <button onClick={() => removeRoom(hi, ri)} style={{ background: "none", border: "none", color: "#94a3b8", cursor: "pointer", padding: 4, display: "flex" }}>
                                <X size={14} />
                              </button>
                            </div>
                            {tracked && (
                              <div style={{ fontSize: 11, color: over ? "#dc2626" : "#94a3b8", marginBottom: 6, fontWeight: over ? 700 : 400 }}>
                                {booked}/{total} chambres "{r.type}" tenues sur ce départ{resStart ? ` (${resStart.split("-").reverse().join("/")})` : ""}
                                {over && (row.blockWhenFull ? " — capacité dépassée, sauvegarde bloquée" : " — capacité dépassée")}
                              </div>
                            )}
                          </div>
                        );
                      })}
                      <Button variant="ghost" small onClick={() => addRoom(hi)}>
                        <Plus size={12} /> Ajouter chambre
                      </Button>
                    </div>
                  </div>
                </div>
              ))}

              <Button variant="ghost" onClick={addHotel}>
                <Plus size={14} /> Ajouter un hôtel
              </Button>
            </div>
          ) : (
            <>
              <div style={{ marginBottom: 14, color: "#64748b", fontSize: 13 }}>
                {hotels.length} hôtel{hotels.length > 1 ? "s" : ""} · {res.totalPax} pax total
              </div>
              <HotelsBlock hotels={res.hotels} />
            </>
          )}
        </div>
      )}

      {/* ── TAB: Participants ── */}
      {tab === "participants" && (
        <TravelersTab res={res} onSave={onSave} notify={notify} />
      )}

      {/* ── TAB: Suppléments ── */}
      {tab === "supplements" && (
        <div style={{ animation: "resFadeIn .3s ease" }}>
          <TabHeader
            icon={Gift}
            title={`Suppléments (${(editSupplements ? draftSupplements : supplements).length})`}
            editing={editSupplements}
            onEdit={() => setEditSupplements(true)}
            onSave={saveSupplements}
            onCancel={() => setEditSupplements(false)}
            saving={savingTab === "supplements"}
          />

          {editSupplements ? (
            <div style={{ animation: "resSlideDown .3s ease" }}>
              {draftSupplements.map((s, i) => (
                <div key={i} style={{ display: "flex", gap: 8, alignItems: "center", padding: "10px 14px", background: "#f8fafc", border: "1px solid #e2e8f0", borderRadius: 9, marginBottom: 6 }}>
                  <div style={{ width: 32, height: 32, borderRadius: 8, background: "rgba(201,162,39,.08)", color: "#c9a227", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
                    <Gift size={15} />
                  </div>
                  <input className="res-input" style={{ flex: 1 }} placeholder="Nom du supplément" value={s.label || ""} onChange={e => updateSupplement(i, "label", e.target.value)} />
                  <input className="res-input" style={{ width: 130 }} type="number" step="any" min="0" inputMode="decimal" placeholder="Prix" value={s.price ?? 0} onChange={e => updateSupplement(i, "price", e.target.value)} />
                  <button onClick={() => removeSupplement(i)} style={{ background: "none", border: "none", color: "#94a3b8", cursor: "pointer", padding: 4, display: "flex" }}>
                    <X size={14} />
                  </button>
                </div>
              ))}
              <Button variant="ghost" onClick={addSupplement}>
                <Plus size={14} /> Ajouter un supplément
              </Button>
            </div>
          ) : (
            <SupplementsBlock supplements={res.supplements} />
          )}
        </div>
      )}

      {/* ── TAB: Paiements ── */}
      {tab === "payments" && (
        <PaymentsTab res={res} onSave={onSave} notify={notify} startWithForm={payWithForm} />
      )}

      {tab === "schedule" && <ScheduleTab res={res} onSave={onSave} notify={notify} />}
      {tab === "documents" && <DocumentsTab res={res} onUpdated={onLocalUpdate} notify={notify} />}
      {tab === "pass" && <PassTab res={res} notify={notify} />}
      {tab === "costs" && <CostsTab res={res} onSave={onSave} notify={notify} />}
      {tab === "history" && <HistoryTab res={res} />}
    </>
  );

  // ── Panneau du dossier (vue maître-détail, écrans ≥ 1280px) ──
  if (panel) {
    return (
      <section className="res-dossier" aria-label={`Dossier ${res.ref || ""}`}>
        <header className="res-dossier-header">
          <div className="res-dossier-top">
            <div className="res-dossier-id">
              <div className="res-dossier-titlerow">
                <h1 className="res-dossier-title">{res.packageTitle || "Réservation"}</h1>
                <StatusBadge status={res.status} />
                <StepBadge res={res} />
              </div>
              {metaLine}
            </div>
            {actions}
          </div>
          {statusPills}
          {tabsBar}
        </header>
        <div className="res-dossier-body">{content}</div>
      </section>
    );
  }

  // ── Fenêtre centrée (modale commune, écrans < 1280px) ──
  return (
    <Drawer
      open={open}
      onClose={onClose}
      label={res.packageTitle || "Réservation"}
      title={<>{res.packageTitle || "Réservation"} <StatusBadge status={res.status} /> <StepBadge res={res} /></>}
      width={960}
    >
      <div className="res-dossier-bar">
        {metaLine}
        {actions}
      </div>
      {statusPills}
      {tabsBar}
      {content}

      {/* Pied fixe : repères du dossier toujours visibles + fermeture */}
      <div className="adm-modal-footer" style={{ justifyContent: "space-between" }}>
        <div className="res-dossier-foot">
          <StatusBadge status={res.status} />
          <span className="res-mono">{res.ref}</span>
          <span>· {res.totalPax} voyageur{Number(res.totalPax) > 1 ? "s" : ""}</span>
          <strong className="res-num">{fmt(res.totalEstimate)}</strong>
        </div>
        <Button variant="ghost" onClick={onClose}>Fermer</Button>
      </div>
    </Drawer>
  );
}

// ─── Table Skeleton ───────────────────────────────────────────────────────────
// Lignes grisées (formes aria-hidden) ; le chargement est annoncé une fois, dans la première cellule.
function TableSkeleton({ cols = 7, rows = 5 }) {
  return (
    <>
      {Array.from({ length: rows }).map((_, ri) => (
        <tr key={ri}>
          {Array.from({ length: cols }).map((_, ci) => (
            <td key={ci}>
              {ri === 0 && ci === 0 && <span className="sk-sr" role="status">Chargement des réservations…</span>}
              <Skeleton height={12} width={ci === 0 ? "70%" : ci === cols - 1 ? 40 : "50%"} />
            </td>
          ))}
        </tr>
      ))}
    </>
  );
}

// ─── Pagination ───────────────────────────────────────────────────────────────
function Pagination({ page, totalPages, pageSize, total, onPage, onPageSize }) {
  const pages = [];
  const delta = 1;
  for (let i = 1; i <= totalPages; i++) {
    if (i === 1 || i === totalPages || (i >= page - delta && i <= page + delta)) pages.push(i);
    else if (pages[pages.length - 1] !== "…") pages.push("…");
  }
  const from = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const to = Math.min(total, page * pageSize);
  return (
    <div className="res-pagination">
      <span className="res-page-range">{from}–{to} sur {total} réservation{total > 1 ? "s" : ""}</span>
      <div className="res-pager">
        <label className="res-page-size">
          <span>Lignes par page</span>
          <select value={pageSize} onChange={e => onPageSize(Number(e.target.value))}>
            {PAGE_SIZE_OPTIONS.map(n => <option key={n} value={n}>{n}</option>)}
          </select>
        </label>
        <nav className="res-page-nav" aria-label="Pagination">
          <button type="button" className="res-page-btn" onClick={() => onPage(page - 1)} disabled={page <= 1} aria-label="Page précédente"><ChevronLeft size={14} /></button>
          {pages.map((p, i) =>
            p === "…"
              ? <span key={`el${i}`} className="res-page-ellipsis">…</span>
              : <button type="button" key={p} className={`res-page-btn ${page === p ? "active" : ""}`} aria-current={page === p ? "page" : undefined} onClick={() => onPage(p)}>{p}</button>
          )}
          <button type="button" className="res-page-btn" onClick={() => onPage(page + 1)} disabled={page >= totalPages} aria-label="Page suivante"><ChevronRight size={14} /></button>
        </nav>
      </div>
    </div>
  );
}

// Libellé court des hôtels d'une réservation (« Bangkok Inn → Phuket Bay »).
const hotelsLabel = (hotels) => {
  const names = hotels.map((h) => h?.name).filter(Boolean);
  if (!names.length) return "";
  return names.slice(0, 2).join(" → ") + (names.length > 2 ? ` +${names.length - 2}` : "");
};

// ─── Main ─────────────────────────────────────────────────────────────────────
export default function ReservationsManager() {
  useInjectStyles();
  const { reservations, setReservations, findAllReservations, updateReservation, deleteReservation, createReservationAdmin } = useReservation();
  const [newOpen, setNewOpen] = useState(false);

  const [search, setSearch]         = useState("");
  const [filterStatus, setStatus]   = useState("all");
  const [sortField, setSortField]   = useState("$createdAt");
  const [sortDir, setSortDir]       = useState("desc");
  const [page, setPage]             = useState(1);
  const [pageSize, setPageSize]     = useState(10);
  const [loading, setLoading]       = useState(true);

  const [viewTarget, setViewTarget] = useState(null);
  const [mineOnly, setMineOnly]     = useState(false);
  const agency = useAgency();
  const alertHours = Number(agency.reviewAlertHours) > 0 ? Number(agency.reviewAlertHours) : 2;
  const { user } = useAuth();
  const team = useTeam();
  const isWide = useMediaQuery(WIDE_QUERY);
  const [searchParams, setSearchParams] = useSearchParams();
  const [delTarget, setDelTarget]   = useState(null);
  const [delLoading, setDelLoading] = useState(false);
  const [toast, setToast]           = useState(null);

  const notify = useCallback((msg, type = "success") => {
    setToast({ msg, type });
    setTimeout(() => setToast(null), 3200);
  }, []);

  // `loading` démarre à true : pas de mise à jour synchrone dans l'effet.
  useEffect(() => {
    findAllReservations().finally(() => setLoading(false));
  }, [findAllReservations]);

  // Liens entrants (palette ⌘K, cloche, bouton de la barre du haut) :
  // ?q=<texte>, ?status=<statut>, ?new=1. Appliqués puis retirés de l'URL.
  useEffect(() => {
    const q = searchParams.get("q");
    const st = searchParams.get("status");
    const wantsNew = searchParams.get("new") === "1";
    if (q === null && st === null && !wantsNew) return;
    /* eslint-disable react-hooks/set-state-in-effect -- état dérivé d'un lien entrant, appliqué une fois */
    if (q !== null) setSearch(q);
    if (st !== null) setStatus(STATUS_MAP[st] || st === "review" ? st : "all");
    if (q !== null || st !== null) setPage(1);
    if (wantsNew) setNewOpen(true);
    /* eslint-enable react-hooks/set-state-in-effect */
    setSearchParams((p) => { p.delete("q"); p.delete("status"); p.delete("new"); return p; }, { replace: true });
  }, [searchParams, setSearchParams]);

  // Lien direct vers un dossier (planning, échéancier, pipeline) : ?open=<id>.
  // Dérivé de l'URL tant qu'aucune ligne n'a été ouverte à la main.
  const openId = searchParams.get("open");
  const shownTarget = viewTarget ?? (openId ? reservations.find((r) => r.$id === openId) ?? null : null);
  const closeDrawer = () => {
    setViewTarget(null);
    if (openId) setSearchParams((p) => { p.delete("open"); return p; }, { replace: true });
  };

  // Vue maître-détail (≥ 1280px) : la ligne ouverte reste visible dans la liste compacte.
  const masterDetail = isWide && !!shownTarget;
  const shownId = shownTarget?.$id;
  useEffect(() => {
    if (!masterDetail) return;
    document.querySelector(".res-md-item.is-current")?.scrollIntoView({ block: "nearest" });
  }, [masterDetail, shownId]);

  const localUpdate = (doc) => {
    setReservations(rs => rs.map(r => r.$id === doc.$id ? { ...r, ...doc } : r));
    setViewTarget(v => v?.$id === doc.$id ? { ...v, ...doc } : v);
  };

  const toggleSort = (field) => {
    if (sortField === field) setSortDir(d => d === "asc" ? "desc" : "asc");
    else { setSortField(field); setSortDir("asc"); }
    setPage(1);
  };

  const filtered = reservations.filter(r => {
    const q = search.toLowerCase();
    return (
      (!q ||
        (r.packageTitle || "").toLowerCase().includes(q) ||
        (r.userName || "").toLowerCase().includes(q) ||
        (r.ref || "").toLowerCase().includes(q) ||
        (r.userEmail || "").toLowerCase().includes(q))
      && (filterStatus === "all" || (filterStatus === "review" ? r.status === "pending" && r.bookingStep === "review" : r.status === filterStatus))
      && (!mineOnly || r.assignedTo === user?.$id)
    );
  });

  // File « À étudier » : les plus anciennes d'abord (une demande qui attend est un client perdu).
  const queue = reviewQueue(reservations, alertHours);
  const queueAge = new Map(queue.map((q) => [q.r.$id, q]));
  const sorted = filterStatus === "review" ? queue.map((q) => q.r).filter((r) => filtered.includes(r)) : [...filtered].sort((a, b) => {
    let av, bv;
    if (sortField === "packageTitle")  { av = a.packageTitle;  bv = b.packageTitle; }
    else if (sortField === "userName") { av = a.userName;      bv = b.userName; }
    else if (sortField === "dateFrom") { av = a.dateFrom;      bv = b.dateFrom; }
    else if (sortField === "totalEstimate") { av = Number(a.totalEstimate || 0); bv = Number(b.totalEstimate || 0); }
    else if (sortField === "totalPax") { av = Number(a.totalPax || 0); bv = Number(b.totalPax || 0); }
    else { av = a[sortField]; bv = b[sortField]; }
    if (av < bv) return sortDir === "asc" ? -1 : 1;
    if (av > bv) return sortDir === "asc" ? 1 : -1;
    return 0;
  });

  const totalPages = Math.max(1, Math.ceil(sorted.length / pageSize));
  const paginated  = sorted.slice((page - 1) * pageSize, page * pageSize);

  // Dossier relu après un refus « modifié entre-temps » : l'écran repart de la version à jour.
  const reloadAfterConflict = async (id) => {
    try {
      localUpdate(await db.get(Collections.RESERVATIONS, id));
    } catch {
      /* rechargé au prochain affichage de la liste */
    }
  };

  // Enregistrement d'un onglet (`data` = dossier affiché + modifications) : seuls les champs
  // modifiés partent, avec la valeur lue — un paiement, un reçu ou un statut changé entre-temps
  // n'est plus écrasé (audit C2) ; l'API refuse si l'un des champs modifiés a bougé.
  const handleSave = async (data) => {
    const base = shownTarget?.$id === data.$id ? shownTarget : reservations.find((r) => r.$id === data.$id);
    const { patch, expect } = changedFields(base, data);
    if (!Object.keys(patch).length) return base;
    try {
      const result = await updateReservation(data.$id, patch, { expect });
      setReservations(rs => rs.map(r => r.$id === result.$id ? { ...r, ...result } : r));
      setViewTarget(v => v?.$id === result.$id ? { ...v, ...result } : v);
      return result;
    } catch (e) {
      if (isConflict(e)) {
        await reloadAfterConflict(data.$id);
        throw new Error(CONFLICT_MESSAGE, { cause: e });
      }
      throw new Error(e?.message || "Erreur de sauvegarde", { cause: e });
    }
  };

  const handleStatusChange = async (id, newStatus) => {
    try {
      const res = reservations.find(r => r.$id === id);
      if (!res) return;
      const result = await updateReservation(id, { status: newStatus }, { expect: { status: res.status ?? null } });
      setReservations(rs => rs.map(r => r.$id === id ? { ...r, status: newStatus, ...result } : r));
      setViewTarget(v => v?.$id === id ? { ...v, status: newStatus } : v);
      notify(`Statut → ${STATUS_MAP[newStatus]?.label} ✓`);

      const triggerKey = STATUS_TRIGGER[newStatus];
      if (triggerKey) {
        sendTriggerEmail(triggerKey, { reservationId: id });
      }
    } catch (e) {
      if (isConflict(e)) {
        await reloadAfterConflict(id);
        notify(CONFLICT_MESSAGE, "error");
      } else {
        notify(e?.message || "Erreur lors du changement de statut", "error");
      }
    }
  };

  const handleCreate = async (payload) => {
    await createReservationAdmin(payload);
  };

  const handleDelete = async () => {
    setDelLoading(true);
    try {
      await deleteReservation(delTarget.$id);
      setReservations(rs => rs.filter(r => r.$id !== delTarget.$id));
      if (shownTarget?.$id === delTarget.$id) closeDrawer();
      notify("Réservation supprimée");
    } catch {
      notify("Erreur lors de la suppression", "error");
    } finally {
      setDelLoading(false);
      setDelTarget(null);
    }
  };

  // ── KPIs ──
  const active = reservations.filter(r => r.status !== "cancelled");

  const kpi = {
    total:     reservations.length,
    pending:   reservations.filter(r => r.status === "pending").length,
    paid:      reservations.filter(r => r.status === "paid").length,
    pax:       active.reduce((s, r) => s + Number(r.totalPax || 0), 0),
    ca:        active.reduce((s, r) => s + Number(r.totalEstimate || 0), 0),
  };

  // Colonne « Conseiller » : seulement si au moins un dossier est attribué.
  const showAdvisor = reservations.some(r => r.assignedTo);
  const advisorName = (id) => {
    const u = team.find((m) => m.$id === id);
    return u ? (u.name || u.email || "") : "";
  };

  const COLS = [
    { key: "packageTitle",   label: "Package",    sortable: true },
    { key: "userName",       label: "Client",     sortable: true },
    { key: "dateFrom",       label: "Période",    sortable: true },
    { key: "totalPax",       label: "Pax",        sortable: true, num: true },
    { key: "totalEstimate",  label: "Estimé",     sortable: true, num: true },
    { key: "status",         label: "Statut",     sortable: true },
    ...(showAdvisor ? [{ key: "assignedTo", label: "Conseiller", sortable: false }] : []),
    { key: "$createdAt",     label: "Créée le",   sortable: true },
    { key: "actions",        label: "",           sortable: false },
  ];

  const statusCounts = {
    all: reservations.length,
    ...Object.fromEntries(Object.keys(STATUS_MAP).map(k => [k, reservations.filter(r => r.status === k).length])),
  };
  const mineCount = reservations.filter(r => r.assignedTo === user?.$id).length;
  const hasFilters = !!search || filterStatus !== "all" || mineOnly;

  const exportItems = [
    {
      label: "Réservations (CSV)",
      hint: "Liste filtrée, à ouvrir dans Excel",
      onClick: () => { const { headers, rows } = reservationsRows(sorted); downloadCsv(`reservations-${new Date().toISOString().slice(0, 10)}`, headers, rows); },
    },
    {
      label: "Paiements (CSV)",
      hint: "Pour le rapprochement bancaire",
      onClick: () => { const { headers, rows } = paymentsRows(sorted); downloadCsv(`paiements-${new Date().toISOString().slice(0, 10)}`, headers, rows); },
    },
  ];

  const searchBox = (placeholder) => (
    <div className="res-search-wrap">
      <label className="res-search">
        <Search size={15} strokeWidth={1.8} className="res-search-icon" aria-hidden="true" />
        <input type="search" value={search} onChange={e => { setSearch(e.target.value); setPage(1); }} placeholder={placeholder} aria-label="Chercher une réservation" />
        {search && <button type="button" className="res-search-clear" onClick={() => setSearch("")} aria-label="Effacer la recherche"><X size={14} /></button>}
      </label>
    </div>
  );

  // ── Liste complète ──
  const listView = (
    <div className="res-container res-page">
      <div className="res-page-head">
        <div>
          <h1 className="res-h1">Réservations</h1>
          <p className="res-sub">Toutes les demandes du site et les réservations créées par l'équipe.</p>
        </div>
        <ExportMenu items={exportItems} />
      </div>

      {/* ── KPIs ── */}
      <section className="res-kpis" aria-label="Indicateurs">
        {[
          { label: "Total",      value: kpi.total,   hint: "réservations" },
          { label: "En attente", value: kpi.pending, hint: "à rappeler / confirmer" },
          { label: "Payées",     value: kpi.paid,    hint: "soldées" },
          { label: "Voyageurs",  value: kpi.pax,     hint: "hors annulées" },
          { label: "CA estimé",  value: fmt(kpi.ca), hint: "hors annulées" },
        ].map((k) => (
          <article key={k.label} className="res-kpi-card">
            <div className="res-kpi-label">{k.label}</div>
            <div className="res-kpi-value">{loading ? <Skeleton width={64} height={22} /> : k.value}</div>
            <div className="res-kpi-hint">{k.hint}</div>
          </article>
        ))}
      </section>

      {/* ── Table ── */}
      <section className="res-table-wrap" aria-label="Liste des réservations">
        <div className="res-card-bar">
          {searchBox("Chercher package, client, référence…")}
          <div className="res-filters" role="group" aria-label="Filtrer par statut">
            <Pill active={filterStatus === "all"} onClick={() => { setStatus("all"); setPage(1); }} count={statusCounts.all}>Tous</Pill>
            <Pill active={filterStatus === "review"} onClick={() => { setStatus("review"); setPage(1); }} count={queue.length}>
              Pré-réservations à étudier{queue.some((q) => q.overdue) ? " · en retard" : ""}
            </Pill>
            {Object.entries(STATUS_MAP).map(([v, s]) => (
              <Pill key={v} active={filterStatus === v} onClick={() => { setStatus(v); setPage(1); }} count={statusCounts[v]}>
                {s.label}
              </Pill>
            ))}
          </div>
          <span className="res-bar-spacer" />
          {sortField !== "$createdAt" && (
            <button type="button" className="res-clear-sort" onClick={() => { setSortField("$createdAt"); setSortDir("desc"); setPage(1); }}>
              <X size={11} /> Tri : {COLS.find(c => c.key === sortField)?.label}
            </button>
          )}
          <label className="res-check">
            <input type="checkbox" checked={mineOnly} onChange={() => { setMineOnly(v => !v); setPage(1); }} />
            Mes dossiers <span className="res-check-n">{mineCount}</span>
          </label>
        </div>

        <div className="res-table-scroll">
          <table className="res-table res-table--list">
            <thead>
              <tr>
                {COLS.map(col => {
                  const isSorted = sortField === col.key;
                  const SortIcon = isSorted ? (sortDir === "asc" ? ArrowUp : ArrowDown) : ArrowUpDown;
                  return (
                    <th key={col.key}
                      className={[col.sortable && "sortable", isSorted && "sorted", col.num && "num"].filter(Boolean).join(" ")}
                      onClick={col.sortable ? () => toggleSort(col.key) : undefined}
                      aria-sort={isSorted ? (sortDir === "asc" ? "ascending" : "descending") : undefined}
                      style={{ width: col.key === "actions" ? 84 : undefined }}>
                      {col.key === "actions" ? <span className="res-sr">Actions</span> : (
                        <div className="res-th-content">
                          {col.label}
                          {col.sortable && <span className="res-sort-icon"><SortIcon size={12} /></span>}
                        </div>
                      )}
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody aria-busy={loading || undefined}>
              {loading ? (
                <TableSkeleton cols={COLS.length} rows={Math.min(pageSize, 10)} />
              ) : paginated.length === 0 ? (
                <tr>
                  <td colSpan={COLS.length}>
                    <div className="res-empty">
                      <div className="res-empty-icon"><Package size={28} strokeWidth={1.6} /></div>
                      <p className="res-empty-title">Aucune réservation trouvée</p>
                      {hasFilters && (
                        <button type="button" className="res-empty-btn" onClick={() => { setSearch(""); setStatus("all"); setMineOnly(false); }}>Effacer les filtres</button>
                      )}
                    </div>
                  </td>
                </tr>
              ) : paginated.map((res) => {
                const hotels = parseJSON(res.hotels);
                const lead   = getLeadParticipant(res.participants);
                const hotelTxt = hotelsLabel(hotels);
                const contact = lead?.phone || res.userEmail || lead?.email || "";
                const pax = Number(res.totalPax) || 0;
                const advisor = res.assignedTo ? advisorName(res.assignedTo) : "";
                return (
                  <tr key={res.$id} className={`res-row is-clickable${res.openedAt ? "" : " is-new"}`} onClick={() => setViewTarget(res)}>
                    <td>
                      <div className="res-pkg-title">
                        {!res.openedAt && <i className="res-new-dot" title="Nouvelle : pas encore ouverte par l'équipe" />}
                        {res.packageTitle || "—"}
                        {!res.openedAt && <span className="res-visually-hidden"> (nouvelle)</span>}
                      </div>
                      <div className="res-pkg-line">
                        <span className="res-pkg-ref">{res.ref}</span>
                        {hotelTxt && <span className="res-hotel-chip" title={hotels.map(h => h?.name).filter(Boolean).join(", ")}>{hotelTxt}</span>}
                      </div>
                    </td>

                    <td>
                      <div className="res-client-name">{res.userName || "—"}</div>
                      {contact && <div className="res-cell-sub">{contact}</div>}
                    </td>

                    <td className="res-period">{fmtDate(res.dateFrom)} → {fmtDate(res.dateTo)}</td>

                    <td className="num">{pax}</td>

                    <td className="num">
                      <div className="res-total">{fmt(res.totalEstimate)}</div>
                      {pax > 0 && <div className="res-total-sub">{fmt(Math.round(res.totalEstimate / pax))} / pers.</div>}
                    </td>

                    <td>
                      <StatusBadge status={res.status} />
                      <StepBadge res={res} />
                      {stepDeadline(res) && <div><StepCountdown iso={stepDeadline(res)} compact /></div>}
                      {queueAge.has(res.$id) && (
                        <span className={`res-queue-age${queueAge.get(res.$id).overdue ? " is-late" : ""}`}>
                          reçue il y a {queueAge.get(res.$id).ageMin < 60 ? `${queueAge.get(res.$id).ageMin} min` : `${Math.floor(queueAge.get(res.$id).ageMin / 60)} h`}
                        </span>
                      )}
                    </td>

                    {showAdvisor && (
                      <td>
                        <span className={`res-avatar ${res.assignedTo ? "" : "is-empty"}`} title={res.assignedTo ? (advisor || "Conseiller") : "Non attribué"}>
                          {res.assignedTo ? (advisor ? initials(advisor) : "•") : "—"}
                        </span>
                      </td>
                    )}

                    <td className="res-created">{fmtDate(res.$createdAt)}</td>

                    <td onClick={(e) => e.stopPropagation()}>
                      <div className="res-actions">
                        <button type="button" className="res-icon-btn primary" title="Ouvrir le dossier" aria-label={`Ouvrir le dossier ${res.ref || ""}`} onClick={() => setViewTarget(res)}><Eye size={15} strokeWidth={1.8} /></button>
                        <button type="button" className="res-icon-btn danger" title="Supprimer" aria-label={`Supprimer la réservation ${res.ref || ""}`} onClick={() => setDelTarget(res)}><Trash2 size={15} strokeWidth={1.8} /></button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {!loading && filtered.length > 0 && (
          <Pagination
            page={page}
            totalPages={totalPages}
            pageSize={pageSize}
            total={filtered.length}
            onPage={p => setPage(Math.max(1, Math.min(p, totalPages)))}
            onPageSize={n => { setPageSize(n); setPage(1); }}
          />
        )}
      </section>
    </div>
  );

  // ── Maître-détail : liste compacte + dossier ouvert ──
  const masterDetailView = masterDetail && (
    <div className="res-md">
      <aside className="res-md-list" aria-label="Réservations">
        <div className="res-md-head">
          <button type="button" className="res-md-back" onClick={closeDrawer}>
            <ChevronLeft size={14} /> Toutes les réservations
            <span className="res-md-count">{sorted.length}</span>
          </button>
          {searchBox("Filtrer…")}
        </div>
        <ul className="res-md-items">
          {sorted.map((r) => {
            const cur = r.$id === shownTarget.$id;
            const s = STATUS_MAP[r.status] || STATUS_MAP.pending;
            return (
              <li key={r.$id}>
                <button type="button" className={`res-md-item${cur ? " is-current" : ""}${r.openedAt ? "" : " is-new"}`} aria-current={cur ? "true" : undefined} onClick={() => setViewTarget(r)}>
                  <span className="res-md-row">
                    <b>
                      {!r.openedAt && <i className="res-new-dot" aria-hidden="true" />}
                      {r.userName || "—"}
                      {!r.openedAt && <span className="res-visually-hidden"> (nouvelle)</span>}
                    </b>
                    <span className="res-md-amount">{fmt(r.totalEstimate)}</span>
                  </span>
                  <span className="res-md-pkg">{r.packageTitle || "—"}</span>
                  <span className="res-md-row res-md-meta">
                    <span className="res-mono">{r.ref}</span>
                    <span className={`res-md-st ${s.className}`}><i className={`res-status-dot ${s.className}`} aria-hidden="true" />{s.label}</span>
                  </span>
                </button>
              </li>
            );
          })}
          {sorted.length === 0 && <li className="res-md-empty">Aucune réservation ne correspond.</li>}
        </ul>
      </aside>

      <DetailDrawer
        key={shownTarget.$id}
        variant="panel"
        onLocalUpdate={localUpdate}
        open
        res={shownTarget}
        onClose={closeDrawer}
        onSave={handleSave}
        onStatusChange={handleStatusChange}
        notify={notify}
      />
    </div>
  );

  return (
    <div className={`res-root ${masterDetail ? "is-master-detail" : ""}`}>
      {masterDetail ? masterDetailView : listView}

      {/* ── Fenêtre de détail (écrans < 1280px) ── */}
      {!isWide && (
        <DetailDrawer
          onLocalUpdate={localUpdate}
          open={!!shownTarget}
          res={shownTarget}
          onClose={closeDrawer}
          onSave={handleSave}
          onStatusChange={handleStatusChange}
          notify={notify}
        />
      )}

      <NewReservationModal
        open={newOpen}
        onClose={() => setNewOpen(false)}
        onCreate={handleCreate}
        notify={notify}
        reservations={reservations}
      />

      <ConfirmModal
        open={!!delTarget}
        title="Supprimer la réservation"
        message={`Supprimer définitivement la réservation ${delTarget?.ref} de ${delTarget?.userName} ? Cette action est irréversible.`}
        confirmLabel="Supprimer"
        variant="danger"
        icon={Trash2}
        onConfirm={handleDelete}
        onCancel={() => setDelTarget(null)}
        loading={delLoading}
      />

      {toast && (
        <div className={`res-toast ${toast.type}`} role="status">
          {toast.type === "error" ? <XCircle size={16} /> : <CheckCircle size={16} />}
          {toast.msg}
        </div>
      )}
    </div>
  );
}

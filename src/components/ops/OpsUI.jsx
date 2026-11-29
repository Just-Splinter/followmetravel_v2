// Briques d'interface des pages de gestion (planning, échéancier, pipeline,
// équipe, journal…) — style de la maquette v2 : cartes blanches à bordure
// fine, KPI sans icône, tableaux à en-tête en casse normale (classes ops-*
// injectées par useOpsStyles).
import { Search } from "lucide-react";
import { STATUS_META, useOpsStyles } from "../../services/opsFormat";
import { AdminBoardSkeleton, AdminDetailSkeleton, AdminFormSkeleton, AdminKpisSkeleton, AdminListSkeleton, AdminTableSkeleton } from "../skeleton/AdminSkeletons";

export function Badge({ cls = "muted", children, title }) {
  return <span className={`ops-badge ${cls}`} title={title}>{children}</span>;
}

export function StatusBadge({ status }) {
  const s = STATUS_META[status] || STATUS_META.pending;
  return <Badge cls={s.cls}>{s.label}</Badge>;
}

/** Page de gestion : h1 + sous-titre, actions à droite, contenu en pleine largeur. */
export function Page({ title, subtitle, actions, children }) {
  useOpsStyles();
  return (
    <div className="ops-page">
      <div className="ops-head">
        <div>
          <h1 className="ops-title">{title}</h1>
          {subtitle && <p className="ops-sub">{subtitle}</p>}
        </div>
        {actions && <div className="ops-actions">{actions}</div>}
      </div>
      {children}
    </div>
  );
}

/**
 * Indicateurs : libellé, valeur, aide.
 * items : [{ label, value, hint, hintTone?: "danger" | "ok", tone?: "danger" }]
 */
export function Kpis({ items }) {
  return (
    <section className="ops-kpis" aria-label="Indicateurs">
      {items.map((k) => (
        <article key={k.label} className={`ops-kpi ${k.tone || ""}`}>
          <span className="ops-kpi-label">{k.label}</span>
          <b className="ops-kpi-value" title={typeof k.value === "string" ? k.value : undefined}>{k.value}</b>
          {k.hint ? <span className={`ops-kpi-hint ${k.hintTone || ""}`}>{k.hint}</span> : null}
        </article>
      ))}
    </section>
  );
}

/** Carte blanche ; `flush` pour un tableau bord à bord. */
export function Card({ flush, children, label }) {
  return <section className={`ops-card ${flush ? "flush" : ""}`} aria-label={label}>{children}</section>;
}

/** Champ de recherche avec loupe. */
export function SearchField({ value, onChange, placeholder, label, small, style }) {
  return (
    <label className={`ops-search ${small ? "sm" : ""}`} style={style}>
      <Search size={15} strokeWidth={1.8} aria-hidden="true" />
      <input type="search" aria-label={label || placeholder} placeholder={placeholder} value={value} onChange={(e) => onChange(e.target.value)} />
    </label>
  );
}

/** Case à cocher encadrée (« Mes dossiers », « Avec réservations »). */
export function Check({ checked, onChange, children, bare }) {
  return (
    <label className={`ops-check ${bare ? "bare" : ""}`}>
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      {children}
    </label>
  );
}

/** Puces de filtre : la sélection est en encre. options : [{ key, label, count? }] */
export function Chips({ options, value, onChange }) {
  return options.map((o) => (
    <button key={o.key} type="button" className="ops-chip" aria-pressed={value === o.key} onClick={() => onChange(o.key)}>
      {o.label}
      {o.count !== undefined && <span className="n">{o.count}</span>}
    </button>
  ));
}

/**
 * Chargement d'une carte ou d'une section : squelette de la forme attendue
 * (libellé annoncé aux lecteurs d'écran).
 * variant : "table" (lignes de tableau) | "list" | "form" | "detail" | "kpis" | "board"
 *         | "spinner" (opération longue dont le libellé doit rester lisible, ex. rédaction IA)
 */
export function Loading({ label = "Chargement…", variant = "table", rows = 5, cols = 5, count }) {
  if (variant === "spinner") {
    return (
      <div className="ops-empty" role="status">
        <span className="res-spinner" style={{ width: 20, height: 20 }} aria-hidden="true" />
        <p className="ops-muted" style={{ marginTop: 10 }}>{label}</p>
      </div>
    );
  }
  if (variant === "list") return <AdminListSkeleton label={label} rows={rows} />;
  if (variant === "form") return <AdminFormSkeleton label={label} sections={count ?? 1} />;
  if (variant === "detail") return <AdminDetailSkeleton label={label} />;
  if (variant === "kpis") return <AdminKpisSkeleton label={label} count={count ?? 4} />;
  if (variant === "board") return <AdminBoardSkeleton label={label} columns={count ?? 5} />;
  return <AdminTableSkeleton label={label} rows={rows} cols={cols} />;
}

export function Empty({ icon: Icon, title, children }) {
  return (
    <div className="ops-empty">
      {Icon && <div className="ops-empty-icon"><Icon size={18} strokeWidth={1.8} /></div>}
      <p className="ops-empty-title">{title}</p>
      {children && <div className="ops-muted">{children}</div>}
    </div>
  );
}

export function ErrorNote({ error }) {
  if (!error) return null;
  return <div className="ops-alert danger">{error.message || String(error)}</div>;
}

/** Barre de remplissage : gris < 70 %, or (marque) ≥ 70 %, encre à 100 %. */
export function FillBar({ value, max }) {
  const pct = max ? Math.min(100, Math.round((value / max) * 100)) : 0;
  const color = pct >= 100 ? "var(--adm-ink)" : pct >= 70 ? "var(--adm-brand)" : "#a1a1aa";
  return (
    <div className="ops-bar" title={max ? `${value} / ${max} (${pct} %)` : `${value} vendus`} role="presentation">
      <span style={{ width: `${max ? pct : 0}%`, background: color }} />
    </div>
  );
}

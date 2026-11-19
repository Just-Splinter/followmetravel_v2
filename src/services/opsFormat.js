// Formats et styles partagés par les pages de gestion (src/components/ops,
// src/components/reservation, src/pages/ops) — hors des fichiers de
// composants pour garder le fast refresh de Vite.
import { useEffect } from "react";
import { useInjectStyles } from "./reservationShared";
import { listUsers } from "./operations";
import { useState } from "react";

export const money = (n) =>
  new Intl.NumberFormat("fr-MA", { style: "currency", currency: "MAD", maximumFractionDigits: 0 }).format(Number(n) || 0);

/** AAAA-MM-JJ (ou ISO complet) → 12 nov. 2026 */
export const dateFr = (iso, opts = { day: "2-digit", month: "short", year: "numeric" }) => {
  if (!iso) return "—";
  const d = new Date(iso.length === 10 ? `${iso}T00:00:00` : iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString("fr-FR", opts);
};

/** Date courte « 12 nov. », avec l'année seulement si elle diffère de l'année en cours. */
export const dateShort = (iso) => {
  if (!iso) return "—";
  const sameYear = String(iso).slice(0, 4) === String(new Date().getFullYear());
  return dateFr(iso, sameYear ? { day: "numeric", month: "short" } : { day: "numeric", month: "short", year: "numeric" });
};

/** Initiales d'un nom (ou de l'email à défaut) pour les avatars. */
export const initials = (name, email) => {
  const src = (name || "").trim() || (email || "").split("@")[0];
  const parts = src.split(/[\s._-]+/).filter(Boolean);
  return ((parts[0]?.[0] || "?") + (parts[1]?.[0] || "")).toUpperCase();
};

// Couleurs des statuts de réservation (maquette) : En attente = ambre,
// Confirmée = bleu, Payée = vert, Annulée = rouge, Terminée = neutre.
export const STATUS_META = {
  pending: { label: "En attente", cls: "warn" },
  confirmed: { label: "Confirmée", cls: "info" },
  paid: { label: "Payée", cls: "ok" },
  cancelled: { label: "Annulée", cls: "danger" },
  completed: { label: "Terminée", cls: "muted" },
};

const OPS_CSS = `
/* ── Conteneur et en-tête de page ── */
.ops-page { padding: 24px 28px 40px; display: flex; flex-direction: column; gap: 20px; min-width: 0; background: var(--adm-bg); font-family: var(--adm-font); color: var(--adm-text); font-size: 13px; }
.ops-head { display: flex; align-items: flex-end; justify-content: space-between; gap: 12px 16px; flex-wrap: wrap; margin-bottom: 0; }
.ops-title { font-size: 24px; font-weight: 600; color: var(--adm-ink); margin: 0; letter-spacing: -.01em; line-height: 1.25; }
.ops-sub { font-size: 13.5px; color: var(--adm-text-2); margin: 4px 0 0; max-width: 820px; }
.ops-actions { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; }
body.adm .ops-page > .ops-head { margin-bottom: 0; }
.ops-head > div:first-child { flex: 1 1 360px; min-width: 0; }

/* ── Cartes ── */
.ops-card { background: var(--adm-surface, #fff); border: 1px solid var(--adm-line); border-radius: var(--adm-radius-lg, 12px); padding: 18px 20px; box-shadow: none; }
.ops-card.flush { padding: 0; overflow: hidden; }
.ops-card-bar { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; padding: 12px 14px; border-bottom: 1px solid var(--adm-line); }
.ops-card-bar .ops-spacer { flex: 1 1 auto; }
.ops-card-note { font-size: 12.5px; color: var(--adm-muted); }
.ops-grid-2 { display: grid; grid-template-columns: repeat(auto-fit, minmax(320px, 1fr)); gap: 16px; }
.ops-muted { color: var(--adm-subtle); font-size: 12px; }

/* ── KPI : libellé, valeur, aide — sans icône ── */
.ops-kpis { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(170px, 100%), 1fr)); gap: 12px; }
.ops-kpi { padding: 14px 16px; border: 1px solid var(--adm-line); border-radius: var(--adm-radius-lg, 12px); background: var(--adm-surface, #fff); display: flex; flex-direction: column; gap: 4px; min-width: 0; }
.ops-kpi.danger { border-color: var(--adm-danger-line); }
.ops-kpi-label { font-size: 12.5px; color: var(--adm-text-2); }
.ops-kpi-value { font-size: 22px; font-weight: 600; color: var(--adm-ink); letter-spacing: -.02em; line-height: 1.25; font-variant-numeric: tabular-nums; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.ops-kpi.danger .ops-kpi-value { color: var(--adm-danger-fg); }
.ops-kpi-hint { font-size: 12px; color: var(--adm-muted); }
.ops-kpi-hint.danger { color: var(--adm-danger-fg); }
.ops-kpi-hint.ok { color: var(--adm-success-fg); }

/* ── Contrôles ── */
.ops-seg { display: inline-flex; padding: 3px; gap: 2px; border: 1px solid var(--adm-line); border-radius: 9px; background: var(--adm-surface, #fff); }
.ops-seg button { height: 28px; padding: 0 10px; border: 0; border-radius: 6px; font: inherit; font-size: 12.5px; font-weight: 500; background: transparent; color: var(--adm-text-2); cursor: pointer; }
.ops-seg button:hover { color: var(--adm-ink); }
.ops-seg button[aria-pressed="true"] { background: var(--adm-primary); color: var(--adm-on-primary); }
.ops-check { display: inline-flex; align-items: center; gap: 8px; height: 36px; padding: 0 10px; border: 1px solid var(--adm-line); border-radius: var(--adm-radius); background: var(--adm-surface, #fff); font-size: 13px; color: var(--adm-text-2); cursor: pointer; white-space: nowrap; user-select: none; }
.ops-check.bare { border: 0; padding: 0; height: auto; background: transparent; }
.ops-check input { width: 15px; height: 15px; margin: 0; accent-color: var(--adm-primary); cursor: pointer; }
.ops-search { display: flex; align-items: center; gap: 8px; height: 36px; padding: 0 10px; border: 1px solid var(--adm-line); border-radius: var(--adm-radius); background: var(--adm-surface, #fff); color: var(--adm-muted); min-width: 0; }
.ops-search.sm { height: 34px; }
.ops-search:focus-within { border-color: var(--adm-line-strong); box-shadow: 0 0 0 3px rgba(24,24,27,.08); }
.ops-search input { border: 0; font: inherit; font-size: 13px; outline: none; flex: 1 1 auto; min-width: 0; background: transparent; color: var(--adm-ink); padding: 0; }
.ops-select { display: inline-flex; align-items: center; gap: 6px; height: 34px; padding: 0 4px 0 10px; border: 1px solid var(--adm-line); border-radius: var(--adm-radius); background: var(--adm-surface, #fff); font-size: 12.5px; color: var(--adm-text-2); white-space: nowrap; max-width: 100%; }
.ops-select select { border: 0; background: transparent; font: inherit; font-size: 12.5px; color: var(--adm-ink); font-weight: 500; outline: none; cursor: pointer; min-width: 0; max-width: 200px; }
.ops-chip { height: 32px; padding: 0 10px; border: 1px solid var(--adm-line); border-radius: var(--adm-radius); background: var(--adm-surface, #fff); color: var(--adm-text-2); font: inherit; font-size: 12.5px; font-weight: 500; cursor: pointer; display: inline-flex; align-items: center; gap: 6px; white-space: nowrap; }
.ops-chip:hover { border-color: var(--adm-line-strong); color: var(--adm-ink); }
.ops-chip[aria-pressed="true"] { background: var(--adm-primary); border-color: var(--adm-primary); color: var(--adm-on-primary); }
.ops-chip .n { font-family: var(--adm-mono); font-size: 11.5px; color: var(--adm-muted); }
.ops-chip[aria-pressed="true"] .n { color: rgba(250,250,250,.7); }
.ops-icon-btn { width: 30px; height: 30px; border: 0; border-radius: 7px; background: transparent; color: var(--adm-text-2); cursor: pointer; display: inline-flex; align-items: center; justify-content: center; }
.ops-icon-btn:hover, .ops-icon-btn[aria-expanded="true"] { background: var(--adm-surface-3); color: var(--adm-ink); }

/* ── Tableaux ── */
.ops-scroll { overflow-x: auto; }
.ops-table { width: 100%; border-collapse: collapse; font-size: 13px; }
.ops-table th { background: var(--adm-surface-2); color: var(--adm-text-2); font-size: 12px; font-weight: 500; text-align: left; padding: 10px 8px; white-space: nowrap; border-bottom: 1px solid var(--adm-line); }
.ops-table td { padding: 12px 8px; border-top: 1px solid var(--adm-line-soft); vertical-align: middle; color: var(--adm-text); }
.ops-table tbody tr:first-child td { border-top: 0; }
.ops-table th:first-child, .ops-table td:first-child { padding-left: 14px; }
.ops-table th:last-child, .ops-table td:last-child { padding-right: 14px; }
.ops-table .num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
.ops-table .amount { font-weight: 600; color: var(--adm-ink); }
.ops-table .nowrap { white-space: nowrap; }
.ops-table tbody tr.is-clickable { cursor: pointer; }
.ops-table tbody tr:hover > td { background: var(--adm-surface-2); }
.ops-table tr.is-past > td { background: var(--adm-surface-2); }
.ops-table tr.is-past > td > * { opacity: .7; }
.ops-table tr.is-open > td { background: #fffaf5; }
.ops-mono { font-family: var(--adm-mono); font-size: 12px; color: var(--adm-ink); }
body.adm .adm-link.ops-mono { font-family: var(--adm-mono); font-size: 12px; font-weight: 500; white-space: nowrap; }
body.adm .adm-link.plain { font-weight: 400; }
body.adm .adm-link.mid { font-weight: 500; }
.ops-strong { font-weight: 600; color: var(--adm-ink); }
.ops-2l { display: flex; flex-direction: column; gap: 2px; line-height: 1.35; min-width: 0; }
.ops-2l .s { font-size: 12px; color: var(--adm-muted); }
.ops-tags { display: flex; gap: 4px; flex-wrap: wrap; }
.ops-danger-text { color: var(--adm-danger-fg); }
.ops-ok-text { color: var(--adm-success-fg); }
.ops-pager { display: flex; justify-content: space-between; align-items: center; gap: 10px; flex-wrap: wrap; padding: 10px 14px; border-top: 1px solid var(--adm-line); font-size: 12.5px; color: var(--adm-muted); }
.ops-pager b { color: var(--adm-ink); font-weight: 500; }
.ops-pager .nav { display: flex; gap: 6px; }

/* ── Badges et barre de remplissage ── */
.ops-badge { display: inline-flex; align-items: center; gap: 4px; height: 22px; padding: 0 8px; border-radius: 999px; font-size: 12px; font-weight: 500; border: 1px solid transparent; white-space: nowrap; }
.ops-badge.ok { color: var(--adm-success-fg); background: var(--adm-success-bg); }
.ops-badge.warn { color: var(--adm-warning-fg); background: var(--adm-warning-bg); }
.ops-badge.danger { color: var(--adm-danger-fg); background: var(--adm-danger-bg); }
.ops-badge.info { color: var(--adm-info-fg); background: var(--adm-info-bg); }
.ops-badge.muted { color: var(--adm-text-2); background: var(--adm-surface-3); }
.ops-bar { height: 6px; background: var(--adm-surface-3); border-radius: 999px; overflow: hidden; min-width: 90px; }
.ops-bar > span { display: block; height: 100%; border-radius: 999px; background: var(--adm-brand); }
.ops-fill { display: flex; flex-direction: column; gap: 5px; min-width: 140px; max-width: 200px; }
.ops-fill-n { font-size: 12.5px; font-variant-numeric: tabular-nums; color: var(--adm-ink); }

/* ── Divers ── */
.ops-link { background: none; border: none; color: var(--adm-brand-text); font-weight: 700; cursor: pointer; font-family: inherit; font-size: inherit; padding: 0; text-decoration: none; }
.ops-link:hover { text-decoration: underline; }
.ops-form { display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 12px 16px; }
.ops-form label { display: flex; flex-direction: column; gap: 5px; font-size: 11px; font-weight: 700; color: var(--adm-muted); text-transform: uppercase; letter-spacing: .04em; }
.ops-form input, .ops-form select, .ops-form textarea { font: inherit; font-size: 13px; text-transform: none; letter-spacing: 0; font-weight: 500; color: var(--adm-text); border: 1.5px solid var(--adm-line); border-radius: 9px; padding: 9px 11px; background: #fff; outline: none; }
.ops-form input:focus, .ops-form select:focus, .ops-form textarea:focus { border-color: var(--adm-brand); box-shadow: 0 0 0 3px rgba(255,117,14,.1); }
.ops-form .full { grid-column: 1 / -1; }
.ops-section { font-size: 12px; font-weight: 800; color: var(--adm-ink); text-transform: uppercase; letter-spacing: .06em; margin: 22px 0 10px; }
.ops-timeline { list-style: none; padding: 0; margin: 0; }
.ops-timeline li { position: relative; padding: 0 0 14px 22px; border-left: 2px solid var(--adm-line); margin-left: 6px; }
.ops-timeline li::before { content: ''; position: absolute; left: -7px; top: 2px; width: 12px; height: 12px; border-radius: 50%; background: #fff; border: 2px solid var(--dot, var(--adm-subtle)); }
.ops-alert { border-radius: 10px; padding: 10px 14px; font-size: 13px; display: flex; gap: 8px; align-items: flex-start; margin-bottom: 12px; }
.ops-page > .ops-alert { margin-bottom: 0; border-radius: var(--adm-radius-lg, 12px); padding: 12px 14px; }
.ops-alert.warn { background: var(--adm-warning-bg); border: 1px solid var(--adm-warning-line); color: var(--adm-warning-fg); }
.ops-alert.danger { background: var(--adm-danger-bg); border: 1px solid var(--adm-danger-line); color: var(--adm-danger-fg); }
.ops-alert.info { background: var(--adm-info-bg); border: 1px solid var(--adm-info-line); color: var(--adm-info-fg); }
.ops-alert.ok { background: var(--adm-success-bg); border: 1px solid var(--adm-success-line); color: var(--adm-success-fg); }
.ops-alert > svg { flex-shrink: 0; margin-top: 2px; }
.ops-empty { padding: 48px 20px; text-align: center; color: var(--adm-muted); display: flex; flex-direction: column; align-items: center; gap: 6px; }
.ops-empty-icon { width: 40px; height: 40px; border-radius: 10px; background: var(--adm-surface-3); color: var(--adm-text-2); display: flex; align-items: center; justify-content: center; margin-bottom: 6px; }
.ops-empty-title { font-size: 14px; font-weight: 600; color: var(--adm-ink); margin: 0; }

/* ── Planning : détail d'un départ ── */
.ops-table td.ops-sub-wrap, .ops-table tbody tr:hover > td.ops-sub-wrap { padding: 0 14px 14px 52px; background: #fffaf5; border-top: 0; }
.ops-subcard { border: 1px solid #fed7aa; border-radius: 10px; background: var(--adm-surface, #fff); overflow: hidden; }
.ops-subcard-head { display: flex; justify-content: space-between; align-items: center; gap: 10px; padding: 10px 12px; border-bottom: 1px solid var(--adm-line-soft); flex-wrap: wrap; font-size: 12.5px; }
.ops-subcard .ops-table { font-size: 12.5px; }
.ops-subcard .ops-table th { background: transparent; font-size: 11.5px; color: var(--adm-muted); padding: 8px; border-bottom: 1px solid var(--adm-line-soft); }
.ops-subcard .ops-table td { padding: 8px; }
.ops-subcard .ops-table th:first-child, .ops-subcard .ops-table td:first-child { padding-left: 12px; }
.ops-chevron { width: 24px; height: 24px; border: 0; border-radius: 6px; background: transparent; color: var(--adm-text-2); display: inline-flex; align-items: center; justify-content: center; cursor: pointer; transition: transform .15s; }
.ops-chevron[aria-expanded="true"] { transform: rotate(90deg); }

/* ── Pipeline (kanban) ── */
.ops-kanban { display: flex; gap: 12px; overflow-x: auto; padding-bottom: 8px; align-items: flex-start; }
.ops-col { flex: 0 0 260px; display: flex; flex-direction: column; gap: 8px; padding: 10px; border-radius: var(--adm-radius-lg, 12px); background: #f1f1f3; min-height: 0; }
.ops-col-head { display: flex; flex-direction: column; gap: 2px; padding: 2px 4px 6px; }
.ops-col-title { display: flex; justify-content: space-between; align-items: center; gap: 8px; }
.ops-col-title h2 { margin: 0; font-size: 13px; font-weight: 600; color: var(--adm-ink); display: flex; align-items: center; gap: 8px; }
.ops-col-title h2 i { width: 8px; height: 8px; border-radius: 999px; flex-shrink: 0; }
.ops-col-title .n { font-family: var(--adm-mono); font-size: 11.5px; color: var(--adm-muted); font-weight: 500; }
.ops-col-title .sum { font-size: 12px; font-weight: 600; color: var(--adm-ink); font-variant-numeric: tabular-nums; white-space: nowrap; }
.ops-col-hint { font-size: 12px; color: var(--adm-muted); }
.ops-col-empty { padding: 14px 8px; text-align: center; font-size: 12px; color: var(--adm-subtle); border: 1px dashed var(--adm-line-strong); border-radius: 10px; }
.ops-tile { display: flex; flex-direction: column; gap: 4px; padding: 10px 12px; border: 1px solid var(--adm-line); border-radius: 10px; background: var(--adm-surface, #fff); color: var(--adm-ink); box-shadow: 0 1px 2px rgba(24,24,27,.04); cursor: pointer; transition: border-color .15s; text-align: left; }
.ops-tile:hover { border-color: var(--adm-line-strong); }
.ops-tile:focus-visible { outline: 2px solid var(--adm-brand); outline-offset: 2px; }
.ops-tile-top { display: flex; justify-content: space-between; gap: 8px; }
.ops-tile-top b { font-size: 13px; font-weight: 600; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ops-tile-top span { font-size: 12.5px; font-weight: 600; font-variant-numeric: tabular-nums; white-space: nowrap; }
.ops-tile-l1 { font-size: 12.5px; color: var(--adm-text-2); }
.ops-tile-l2 { font-size: 11.5px; color: var(--adm-muted); }
.ops-tile-l1, .ops-tile-l2 { overflow-wrap: anywhere; }
.ops-tile-l2.clamp { display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
.ops-tile-paid { align-self: flex-start; height: 20px; padding: 0 7px; border-radius: 6px; background: var(--adm-success-bg); color: var(--adm-success-fg); font-size: 11.5px; font-weight: 600; display: inline-flex; align-items: center; }

/* ── Équipe ── */
.ops-roles { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(220px, 100%), 1fr)); gap: 12px; }
.ops-role { padding: 14px 16px; border: 1px solid var(--adm-line); border-radius: var(--adm-radius-lg, 12px); background: var(--adm-surface, #fff); display: flex; flex-direction: column; gap: 4px; }
.ops-role-top { display: flex; justify-content: space-between; align-items: center; gap: 8px; }
.ops-role-top b { font-size: 14px; font-weight: 600; color: var(--adm-ink); }
.ops-role-top span { font-family: var(--adm-mono); font-size: 12px; color: var(--adm-muted); white-space: nowrap; }
.ops-role p { margin: 0; font-size: 12.5px; color: var(--adm-text-2); line-height: 1.45; }
.ops-member { display: flex; align-items: center; gap: 10px; min-width: 0; }
.ops-avatar { width: 30px; height: 30px; border-radius: 999px; background: var(--adm-surface-3); color: var(--adm-text-2); display: flex; align-items: center; justify-content: center; font-size: 11.5px; font-weight: 600; flex-shrink: 0; }
.ops-avatar.me { background: var(--adm-brand-soft); color: var(--adm-brand-fg); }
.ops-menu-wrap { position: relative; display: inline-flex; }
.ops-menu { position: absolute; right: 0; top: calc(100% + 4px); z-index: 30; min-width: 170px; padding: 4px; background: var(--adm-surface, #fff); border: 1px solid var(--adm-line); border-radius: 10px; box-shadow: 0 8px 24px rgba(24,24,27,.10); display: flex; flex-direction: column; }
.ops-menu button { text-align: left; height: 32px; padding: 0 10px; border: 0; border-radius: 6px; background: transparent; font: inherit; font-size: 13px; color: var(--adm-text); cursor: pointer; white-space: nowrap; }
.ops-menu button:hover { background: var(--adm-surface-3); }
.ops-menu button.danger { color: var(--adm-danger-fg); }

/* Adaptation à la largeur réelle de la zone de contenu (la sidebar peut rester affichée). */
.ops-page { container-type: inline-size; }
@media (max-width: 720px) {
  .ops-page { padding: 16px 16px 32px; gap: 16px; }
  .ops-title { font-size: 21px; }
  .ops-table td.ops-sub-wrap, .ops-table tbody tr:hover > td.ops-sub-wrap { padding: 0 8px 10px 8px; }
  .ops-col { flex-basis: 240px; }
}
@container (max-width: 640px) {
  .ops-kpis { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .ops-kpi-value { font-size: 19px; }
  .ops-head .ops-search { flex: 1 1 100%; width: auto !important; }
  .ops-card-bar .ops-search { max-width: none !important; flex-basis: 100% !important; }
}
@container (max-width: 300px) {
  .ops-kpis { grid-template-columns: minmax(0, 1fr); }
  .ops-actions > * { max-width: 100%; }
  .ops-actions .res-btn { white-space: normal; text-align: left; }
  .ops-seg { flex-wrap: wrap; }
  .ops-check { white-space: normal; height: auto; min-height: 36px; }
}
`;

export function useOpsStyles() {
  useInjectStyles();
  useEffect(() => {
    // Réécrit le contenu à chaque montage : un rechargement à chaud (HMR) prend ainsi les nouveaux styles.
    let el = document.getElementById("ops-styles");
    if (!el) {
      el = document.createElement("style");
      el.id = "ops-styles";
      document.head.appendChild(el);
    }
    if (el.textContent !== OPS_CSS) el.textContent = OPS_CSS;
  }, []);
}

// Équipe (liste mise en cache pour la session) — attribution des dossiers, historique.
let teamPromise = null;
export function useTeam() {
  const [team, setTeam] = useState([]);
  useEffect(() => {
    teamPromise ??= listUsers().then((r) => r.users).catch(() => []);
    let alive = true;
    teamPromise.then((users) => alive && setTeam(users));
    return () => {
      alive = false;
    };
  }, []);
  return team;
}

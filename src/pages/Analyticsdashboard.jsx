import {
  useState, useEffect, useCallback, useMemo,
} from "react";
import {
  AreaChart, Area, BarChart, Bar, XAxis, YAxis,
  CartesianGrid, Tooltip, ResponsiveContainer,
} from "recharts";
import db, { Collections, Query } from "../services/database";
import {
  MousePointer, Package, Activity, Eye, Search, Heart, CreditCard,
  Calendar, X, ArrowUp, ArrowDown, ArrowLeft,
  Clock, Hourglass, FileText, RefreshCw, Database,
  AlertCircle, ChevronLeft, ChevronRight, Pause,
  Smartphone, Tablet, Monitor, Loader2,
} from "lucide-react";
import "../styles/Analyticsdashboard.css";
import BusinessOverview from "./analytics/BusinessOverview";
import TodayTodo from "./analytics/TodayTodo";
import SetupCard from "./analytics/SetupCard";
import { ADM, GRID } from "../styles/adminTokens";

// ─── Design Tokens ──────────────────────────────────────────────────────────
// Couleurs du design system admin (styles/adminTokens.js). Les noms
// historiques sont gardés : « purple » est l'accent principal (orange marque).
const T = {
  purple: ADM.brand,
  purpleDim: ADM.brandSoft,
  purpleDark: ADM.brandHover,
  teal: ADM.success,
  tealDim: ADM.successBg,
  tealDark: "#15803d",
  coral: ADM.violet,
  coralDim: ADM.violetBg,
  amber: ADM.warning,
  amberDim: ADM.warningBg,
  blue: ADM.info,
  blueDim: ADM.infoBg,
  blueDark: "#1d4ed8",
  gray: ADM.muted,
  grid: GRID,
};

const PAGE_SIZE = 25;

const RANGES = [
  { key: "today", label: "Aujourd'hui", days: 0 },
  { key: "7d", label: "7 jours", days: 7 },
  { key: "30d", label: "30 jours", days: 30 },
  { key: "90d", label: "90 jours", days: 90 },
];

// Tous les événements de la période, par pages de 5000 (plafond de l'API) :
// une seule page tronquait les périodes de 30 et 90 jours à 5000 événements.
const loadPeriodEvents = (since) =>
  db.listAll(Collections.EVENTS, [Query.greaterThanEqual("createdAt", since), Query.orderDesc("createdAt")], 5000);

const NAV = [
  { key: "business", label: "Vue business" },
  { key: "overview", label: "Activité du site" },
  { key: "traffic", label: "Trafic" },
  { key: "conversion", label: "Conversion" },
  { key: "content", label: "Contenu" },
  { key: "events", label: "Événements" },
  { key: "sessions", label: "Sessions" },
];

const BADGE = {
  page_view: { bg: T.purpleDim, text: T.purpleDark },
  click: { bg: T.coralDim, text: "#b91c1c" },
  search: { bg: T.amberDim, text: "#92400e" },
  favorite: { bg: "#fef2f2", text: "#b91c1c" },
  view: { bg: T.blueDim, text: T.blueDark },
  payment: { bg: T.tealDim, text: T.tealDark },
  abandon: { bg: "#fef2f2", text: "#b91c1c" },
  reserve: { bg: "#f0fdf4", text: "#15803d" },
};

const NEUTRAL_BADGE = { bg: ADM.surface2, text: ADM.text2 };

const EVENT_ICON = {
  page_view: Eye,
  click: MousePointer,
  search: Search,
  favorite: Heart,
  view: Package,
  payment: CreditCard,
  abandon: X,
  reserve: Calendar,
};

// ─── Global CSS ─────────────────────────────────────────────────────────────
const ANALYTICS_CSS = `
* { box-sizing: border-box; }

@keyframes anFadeIn {
  from { opacity: 0; }
  to { opacity: 1; }
}

@keyframes anSpin {
  to { transform: rotate(360deg); }
}

@keyframes anShimmer {
  0% { background-position: -200% 0; }
  100% { background-position: 200% 0; }
}

/* ─── Page ─── */
.an-root {
  min-height: 100%;
  font-family: var(--adm-font);
  background: var(--adm-bg);
  color: var(--adm-text);
}

.an-page {
  padding: 24px 28px 40px;
  display: flex;
  flex-direction: column;
  gap: 20px;
  min-width: 0;
}

/* En-tête : titre + sous-titre à gauche, période et actualisation à droite */
.an-head {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-end;
  justify-content: space-between;
  gap: 12px;
}

.an-title {
  margin: 0;
  font-size: 24px;
  font-weight: 600;
  letter-spacing: -0.01em;
  color: var(--adm-ink);
  line-height: 1.25;
}

.an-sub {
  margin: 4px 0 0;
  font-size: 13.5px;
  color: var(--adm-text-2);
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}

.an-sub svg { animation: anSpin 1s linear infinite; color: var(--adm-muted); }

.an-head-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

/* Sélecteur de période : groupe segmenté, actif en encre */
.an-seg {
  display: flex;
  gap: 2px;
  padding: 3px;
  border: 1px solid var(--adm-line);
  border-radius: 9px;
  background: var(--adm-surface);
}

.an-seg button {
  height: 28px;
  padding: 0 10px;
  border: 0;
  border-radius: 6px;
  font: inherit;
  font-size: 12.5px;
  font-weight: 500;
  cursor: pointer;
  background: transparent;
  color: var(--adm-text-2);
  white-space: nowrap;
  transition: background 0.15s, color 0.15s;
}

.an-seg button:hover { background: var(--adm-surface-3); color: var(--adm-ink); }

.an-seg button[aria-pressed="true"] {
  background: var(--adm-primary);
  color: var(--adm-on-primary);
}

.an-seg button:focus-visible,
.an-btn:focus-visible,
.an-tab:focus-visible {
  outline: 2px solid var(--adm-brand);
  outline-offset: 2px;
}

/* Bouton secondaire */
.an-btn {
  height: 36px;
  padding: 0 12px;
  border: 1px solid var(--adm-line);
  border-radius: var(--adm-radius);
  background: var(--adm-surface);
  color: var(--adm-ink);
  font: inherit;
  font-size: 13px;
  font-weight: 500;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  cursor: pointer;
  white-space: nowrap;
  transition: background 0.15s, border-color 0.15s;
}

.an-btn:hover:not(:disabled) { background: var(--adm-surface-2); border-color: var(--adm-line-strong); }
.an-btn:disabled { opacity: 0.6; cursor: default; }
.an-btn.loading svg { animation: anSpin 1s linear infinite; }

/* Onglets soulignés (sections de la page, détail de session) */
.an-tabs {
  display: flex;
  gap: 22px;
  border-bottom: 1px solid var(--adm-line);
  overflow-x: auto;
  scrollbar-width: none;
}

.an-tabs::-webkit-scrollbar { display: none; }

.an-tab {
  padding: 10px 0;
  margin-bottom: -1px;
  border: 0;
  border-bottom: 2px solid transparent;
  background: transparent;
  font: inherit;
  font-size: 13.5px;
  font-weight: 500;
  color: var(--adm-muted);
  cursor: pointer;
  white-space: nowrap;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  transition: color 0.15s;
}

.an-tab:hover { color: var(--adm-ink); }

.an-tab.active {
  color: var(--adm-ink);
  font-weight: 600;
  border-bottom-color: var(--adm-brand);
}

.an-stack {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

/* ─── Erreur / chargement ─── */
.an-error {
  padding: 12px 14px;
  border-radius: var(--adm-radius);
  font-size: 13px;
  background: var(--adm-danger-bg);
  color: var(--adm-danger-fg);
  border: 1px solid var(--adm-danger-line);
  display: flex;
  align-items: center;
  gap: 10px;
}

.an-loading {
  padding: 48px;
  text-align: center;
  color: var(--adm-muted);
  font-size: 13px;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 10px;
}

.an-loading svg,
.an-header-loading svg { animation: anSpin 1s linear infinite; }

.an-header-loading {
  font-size: 12.5px;
  color: var(--adm-muted);
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.an-spinner {
  display: inline-block;
  width: 14px;
  height: 14px;
  border: 2px solid var(--adm-line);
  border-top-color: var(--adm-ink);
  border-radius: 50%;
  vertical-align: -2px;
  animation: anSpin 0.8s linear infinite;
}

.an-skeleton {
  height: 12px;
  border-radius: 6px;
  background: linear-gradient(90deg, var(--adm-surface-3) 25%, var(--adm-surface-2) 50%, var(--adm-surface-3) 75%);
  background-size: 200% 100%;
  animation: anShimmer 1.4s infinite;
}

/* ─── KPI ─── */
.an-kpi-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 170px), 1fr));
  gap: 12px;
}

.an-kpi-card {
  background: var(--adm-surface);
  border: 1px solid var(--adm-line);
  border-radius: var(--adm-radius-lg);
  padding: 16px;
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
}

.an-kpi-label {
  font-size: 12.5px;
  color: var(--adm-text-2);
}

.an-kpi-value {
  font-size: 22px;
  font-weight: 600;
  letter-spacing: -0.02em;
  color: var(--adm-ink);
  line-height: 1.3;
  font-variant-numeric: tabular-nums;
}

.an-kpi-hint {
  font-size: 12px;
  color: var(--adm-muted);
}

/* ─── Cartes ─── */
.an-card {
  background: var(--adm-surface);
  border: 1px solid var(--adm-line);
  border-radius: var(--adm-radius-lg);
  padding: 18px;
  min-width: 0;
}

body.adm .an-root .an-card { box-shadow: none; }

.an-card-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 300px), 1fr));
  gap: 12px;
}

.an-section-head { margin-bottom: 14px; }

.an-section-title {
  margin: 0;
  font-size: 14px;
  font-weight: 600;
  color: var(--adm-ink);
}

.an-section-sub {
  font-size: 12.5px;
  color: var(--adm-muted);
  margin-top: 2px;
}

/* ─── Classements ─── */
.an-rank-list {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.an-rank-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 10px;
  margin-bottom: 5px;
}

.an-rank-label {
  font-size: 13px;
  color: var(--adm-text);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 8px;
}

.an-rank-num {
  font-family: var(--adm-mono);
  font-size: 11.5px;
  color: var(--adm-muted);
  flex-shrink: 0;
  min-width: 14px;
}

.an-rank-value {
  font-size: 13px;
  font-weight: 600;
  color: var(--adm-ink);
  font-variant-numeric: tabular-nums;
  flex-shrink: 0;
}

.an-rank-bar {
  height: 6px;
  background: var(--adm-surface-3);
  border-radius: 999px;
  overflow: hidden;
}

.an-rank-bar-fill {
  height: 100%;
  border-radius: 999px;
  background: var(--adm-brand);
  transition: width 0.4s ease;
}

.an-rank-empty,
.an-heatmap-empty {
  font-size: 13px;
  color: var(--adm-muted);
  padding: 8px 0;
}

/* ─── Tunnel ─── */
.an-funnel {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.an-funnel-step {
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.an-funnel-row {
  display: flex;
  justify-content: space-between;
  gap: 10px;
  font-size: 13px;
  color: var(--adm-text);
}

.an-funnel-row b {
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}

.an-funnel-bar {
  display: block;
  height: 8px;
  border-radius: 999px;
  background: var(--adm-surface-3);
  overflow: hidden;
}

.an-funnel-bar span {
  display: block;
  height: 100%;
  border-radius: 999px;
  background: var(--adm-brand);
}

.an-funnel-percent {
  font-size: 12px;
  color: var(--adm-muted);
}

/* ─── Heatmap ─── */
.an-heatmap-wrap { overflow-x: auto; }

.an-heatmap {
  border-collapse: separate;
  border-spacing: 3px;
  font-size: 12px;
  width: 100%;
}

.an-heatmap th {
  padding: 4px 8px;
  font-weight: 500;
  color: var(--adm-text-2);
  text-align: center;
  font-size: 12px;
}

.an-heatmap th:first-child { text-align: left; }

.an-heatmap td {
  padding: 6px 10px;
  border-radius: 6px;
  text-align: center;
  font-variant-numeric: tabular-nums;
  cursor: default;
}

.an-heatmap td:first-child {
  font-weight: 500;
  color: var(--adm-ink);
  white-space: nowrap;
  text-align: left;
  background: transparent !important;
}

/* ─── Filtres ─── */
.an-filters-bar {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
  align-items: center;
}

.an-search-wrap {
  position: relative;
  flex: 1 1 240px;
  max-width: 420px;
}

.an-search-icon {
  position: absolute;
  left: 10px;
  top: 50%;
  transform: translateY(-50%);
  color: var(--adm-muted);
  pointer-events: none;
}

.an-search-input {
  width: 100%;
  height: 36px;
  padding: 0 12px 0 34px;
  font-size: 13px;
  border: 1px solid var(--adm-line);
  border-radius: var(--adm-radius);
  background: var(--adm-surface);
  color: var(--adm-text);
  outline: none;
  font-family: inherit;
}

.an-search-input:focus,
.an-select:focus {
  border-color: var(--adm-line-strong);
  box-shadow: 0 0 0 3px rgba(24, 24, 27, 0.08);
}

.an-select {
  height: 36px;
  font-size: 13px;
  padding: 0 32px 0 12px;
  border: 1px solid var(--adm-line);
  border-radius: var(--adm-radius);
  background: var(--adm-surface);
  color: var(--adm-text);
  outline: none;
  cursor: pointer;
  font-family: inherit;
  appearance: none;
  background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='12' height='8' viewBox='0 0 12 8'%3E%3Cpath d='M1 1l5 5 5-5' stroke='%2371717a' stroke-width='1.5' fill='none' stroke-linecap='round'/%3E%3C/svg%3E");
  background-repeat: no-repeat;
  background-position: right 12px center;
  min-width: 140px;
}

.an-reset-btn {
  height: 36px;
  font-size: 13px;
  padding: 0 12px;
  border-radius: var(--adm-radius);
  cursor: pointer;
  border: 1px solid var(--adm-line);
  background: var(--adm-surface);
  color: var(--adm-text-2);
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-family: inherit;
  font-weight: 500;
}

.an-reset-btn:hover { background: var(--adm-surface-2); color: var(--adm-ink); }

/* ─── Tableaux ─── */
.an-table-wrap {
  background: var(--adm-surface);
  border: 1px solid var(--adm-line);
  border-radius: var(--adm-radius-lg);
  overflow: hidden;
}

.an-table-scroll { overflow-x: auto; }

.an-table {
  width: 100%;
  min-width: 760px;
  border-collapse: collapse;
  font-size: 13px;
  table-layout: fixed;
}

.an-table th {
  padding: 10px 14px;
  text-align: left;
  font-weight: 500;
  font-size: 12px;
  color: var(--adm-text-2);
  background: var(--adm-surface-2);
  border-bottom: 1px solid var(--adm-line);
  user-select: none;
  white-space: nowrap;
}

.an-table th.sortable { cursor: pointer; }
.an-table th.sortable:hover,
.an-table th.sorted { color: var(--adm-ink); background: var(--adm-surface-3); }

.an-th-content {
  display: flex;
  align-items: center;
  gap: 5px;
}

.an-sort-icon { opacity: 0.5; }
.an-table th.sorted .an-sort-icon { opacity: 1; }

.an-table td {
  padding: 10px 14px;
  border-bottom: 1px solid var(--adm-line-soft);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--adm-text);
}

.an-table tbody tr:last-child td { border-bottom: 0; }
.an-row:hover td { background: var(--adm-surface-2); }

.an-cell-muted { color: var(--adm-muted) !important; }
.an-cell-primary { color: var(--adm-ink); font-weight: 500; }
.an-cell-mono { font-family: var(--adm-mono); font-size: 12px; }

.an-badge {
  font-size: 11.5px;
  height: 20px;
  padding: 0 7px;
  border-radius: 6px;
  font-weight: 500;
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

.an-device-badge {
  font-size: 12px;
  height: 22px;
  padding: 0 7px;
  border-radius: 6px;
  background: var(--adm-surface-3);
  color: var(--adm-text-2);
  display: inline-flex;
  align-items: center;
  gap: 5px;
}

.an-session-btn {
  height: 26px;
  font-size: 12px;
  padding: 0 8px;
  border-radius: 6px;
  cursor: pointer;
  background: var(--adm-surface);
  color: var(--adm-ink);
  border: 1px solid var(--adm-line);
  font-weight: 500;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-family: inherit;
}

.an-session-btn.mono { font-family: var(--adm-mono); font-size: 11.5px; }
.an-session-btn:hover { background: var(--adm-surface-2); border-color: var(--adm-line-strong); }

.an-flag {
  width: 22px;
  height: 22px;
  border-radius: 6px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  background: var(--adm-success-bg);
  color: var(--adm-success-fg);
}

.an-table-empty {
  padding: 48px 16px !important;
  text-align: center;
  color: var(--adm-muted) !important;
  font-size: 13px;
  white-space: normal !important;
}

.an-table-empty-icon {
  display: block;
  margin: 0 auto 10px;
  color: var(--adm-subtle);
}

/* ─── Pagination ─── */
.an-pagination {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 10px 14px;
  border-top: 1px solid var(--adm-line);
  flex-wrap: wrap;
  gap: 10px;
}

.an-pagination-info {
  font-size: 12.5px;
  color: var(--adm-muted);
}

.an-pagination-nav {
  display: flex;
  gap: 4px;
}

.an-page-btn {
  min-width: 30px;
  height: 30px;
  border-radius: 7px;
  font-size: 12.5px;
  cursor: pointer;
  border: 1px solid var(--adm-line);
  background: var(--adm-surface);
  color: var(--adm-text-2);
  font-weight: 500;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 0 8px;
  font-family: inherit;
}

.an-page-btn:hover:not(:disabled) { background: var(--adm-surface-2); color: var(--adm-ink); border-color: var(--adm-line-strong); }

.an-page-btn.active {
  background: var(--adm-primary);
  border-color: var(--adm-primary);
  color: var(--adm-on-primary);
}

.an-page-btn:disabled { opacity: 0.4; cursor: not-allowed; }

/* ─── Sessions ─── */
.an-session-stats {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 150px), 1fr));
  gap: 12px;
}

.an-session-stat {
  background: var(--adm-surface);
  border: 1px solid var(--adm-line);
  border-radius: var(--adm-radius-lg);
  padding: 14px 16px;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.an-session-stat-label {
  font-size: 12.5px;
  color: var(--adm-text-2);
}

.an-session-stat-value {
  font-size: 20px;
  font-weight: 600;
  color: var(--adm-ink);
  line-height: 1.3;
  font-variant-numeric: tabular-nums;
}

.an-session-header {
  display: flex;
  align-items: center;
  gap: 14px;
  flex-wrap: wrap;
}

.an-back-btn {
  height: 32px;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 0 12px;
  border-radius: var(--adm-radius);
  font-size: 13px;
  border: 1px solid var(--adm-line);
  background: var(--adm-surface);
  color: var(--adm-ink);
  cursor: pointer;
  font-family: inherit;
  font-weight: 500;
}

.an-back-btn:hover { background: var(--adm-surface-2); border-color: var(--adm-line-strong); }

.an-session-name {
  font-size: 14px;
  font-weight: 600;
  color: var(--adm-ink);
}

.an-session-id {
  font-family: var(--adm-mono);
  font-weight: 500;
  color: var(--adm-ink);
}

.an-session-time {
  font-size: 12.5px;
  color: var(--adm-muted);
  margin-top: 2px;
}

.an-session-badges {
  margin-left: auto;
  display: flex;
  gap: 6px;
}

.an-session-badge {
  font-size: 12px;
  height: 24px;
  padding: 0 8px;
  border-radius: 6px;
  font-weight: 500;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  background: var(--adm-success-bg);
  color: var(--adm-success-fg);
}

/* ─── Timeline ─── */
.an-timeline {
  display: flex;
  flex-direction: column;
}

.an-timeline-item { display: flex; }

.an-timeline-rail {
  display: flex;
  flex-direction: column;
  align-items: center;
  width: 32px;
  flex-shrink: 0;
}

.an-timeline-dot {
  width: 26px;
  height: 26px;
  border-radius: 50%;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  z-index: 1;
  border: 1px solid;
}

.an-timeline-line {
  width: 1px;
  flex: 1;
  background: var(--adm-line);
  min-height: 20px;
}

.an-timeline-content {
  padding-left: 12px;
  padding-bottom: 6px;
  flex: 1;
  min-width: 0;
}

.an-timeline-event-header {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  padding-top: 3px;
}

.an-timeline-category,
.an-timeline-action {
  font-size: 12px;
  color: var(--adm-muted);
}

.an-timeline-time {
  font-size: 11.5px;
  color: var(--adm-muted);
  margin-left: auto;
  font-family: var(--adm-mono);
}

.an-timeline-detail {
  font-size: 13px;
  color: var(--adm-ink);
  margin: 4px 0;
  font-weight: 500;
  overflow-wrap: anywhere;
}

.an-timeline-page {
  color: var(--adm-muted);
  margin-left: 6px;
  font-weight: 400;
}

.an-timeline-gap {
  font-size: 12px;
  color: var(--adm-subtle);
  padding: 2px 0 6px;
  display: flex;
  align-items: center;
  gap: 5px;
}

/* ─── Parcours ─── */
.an-path-step {
  display: flex;
  align-items: stretch;
  gap: 12px;
}

.an-path-spine {
  display: flex;
  flex-direction: column;
  align-items: center;
  width: 28px;
  flex-shrink: 0;
}

.an-path-num {
  width: 26px;
  height: 26px;
  border-radius: 50%;
  background: var(--adm-brand-soft);
  color: var(--adm-brand-fg);
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 12px;
  font-weight: 600;
  font-family: var(--adm-mono);
  flex-shrink: 0;
  z-index: 1;
}

.an-path-line {
  width: 1px;
  flex: 1;
  background: var(--adm-line);
  min-height: 20px;
}

.an-path-content {
  flex: 1;
  padding-bottom: 12px;
  min-width: 0;
}

.an-path-card {
  background: var(--adm-surface-2);
  border: 1px solid var(--adm-line);
  border-radius: 10px;
  padding: 10px 14px;
  margin-bottom: 8px;
}

.an-path-card-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
}

.an-path-page {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 13px;
  font-weight: 600;
  color: var(--adm-ink);
  overflow-wrap: anywhere;
}

.an-path-meta {
  display: flex;
  gap: 10px;
  font-size: 12px;
  color: var(--adm-muted);
}

.an-path-meta span { display: inline-flex; align-items: center; gap: 3px; }
.an-path-meta-long { color: var(--adm-success-fg); font-weight: 600; }

.an-path-actions {
  padding-left: 12px;
  display: flex;
  flex-direction: column;
  gap: 5px;
  margin-bottom: 4px;
}

.an-path-action {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 12px;
  color: var(--adm-muted);
}

.an-path-action-icon {
  width: 18px;
  height: 18px;
  border-radius: 50%;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.an-path-action-label { color: var(--adm-ink); font-weight: 500; }

.an-path-action-time {
  margin-left: auto;
  flex-shrink: 0;
  font-family: var(--adm-mono);
}

.an-path-arrow {
  display: flex;
  align-items: center;
  padding: 2px 0 2px 12px;
  color: var(--adm-subtle);
}

/* ─── Replay ─── */
.an-replay {
  font-family: var(--adm-mono);
  font-size: 12px;
}

.an-replay-row {
  display: flex;
  align-items: baseline;
  padding: 7px 18px;
  border-bottom: 1px solid var(--adm-line-soft);
}

.an-replay-row:hover { background: var(--adm-surface-2); }

.an-replay-elapsed {
  width: 64px;
  flex-shrink: 0;
  color: var(--adm-subtle);
  font-size: 11.5px;
}

.an-replay-time {
  width: 72px;
  flex-shrink: 0;
  color: var(--adm-muted);
  font-size: 11.5px;
}

.an-replay-badge {
  width: 96px;
  flex-shrink: 0;
}

.an-replay-detail {
  flex: 1;
  color: var(--adm-ink);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.an-replay-page { color: var(--adm-subtle); }

/* ─── Responsive ─── */
@media (max-width: 768px) {
  .an-page {
    padding: 16px 16px 32px;
    gap: 16px;
  }

  .an-title { font-size: 21px; }

  .an-head-actions { width: 100%; }

  .an-seg { flex: 1 1 auto; overflow-x: auto; }
  .an-seg button { flex: 1 0 auto; }

  .an-tabs { gap: 18px; }

  .an-kpi-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }

  .an-search-wrap { max-width: none; flex-basis: 100%; }
  .an-select { flex: 1 1 140px; }

  .an-session-badges { margin-left: 0; }

  .an-pagination { flex-direction: column; align-items: stretch; }
  .an-pagination-nav { justify-content: center; }
}

@media (max-width: 420px) {
  .an-card { padding: 16px; }
  .an-kpi-value { font-size: 20px; }
}

@media (prefers-reduced-motion: reduce) {
  .an-skeleton,
  .an-spinner,
  .an-loading svg,
  .an-btn.loading svg { animation: none !important; }
}
`;

function useInjectStyles() {
  useEffect(() => {
    // Mis à jour s'il existe déjà (rechargement à chaud, nouvelle version).
    let el = document.getElementById("an-global-styles");
    if (!el) {
      el = document.createElement("style");
      el.id = "an-global-styles";
      document.head.appendChild(el);
    }
    el.textContent = ANALYTICS_CSS;
  }, []);
}

// ─── Helpers ────────────────────────────────────────────────────────────────
const nf = (v) => new Intl.NumberFormat("fr-FR").format(Math.round(v));
const pct = (a, b) => (b ? Math.round((a / b) * 100) + "%" : "—");

function rangeStart(days) {
  const d = new Date();
  if (days === 0) d.setHours(0, 0, 0, 0);
  else { d.setDate(d.getDate() - days); d.setHours(0, 0, 0, 0); }
  return d.toISOString();
}

function groupByTime(events, days) {
  const counts = {};
  events.forEach((e) => {
    const d = new Date(e.createdAt);
    const key = days === 0
      ? `${String(d.getHours()).padStart(2, "0")}h`
      : d.toLocaleDateString("fr-FR", { day: "2-digit", month: "2-digit" });
    counts[key] = (counts[key] || 0) + 1;
  });
  return Object.entries(counts).sort(([a], [b]) => a.localeCompare(b))
    .map(([label, value]) => ({ label, value }));
}

function topN(arr, field, count = 6) {
  const c = {};
  arr.forEach((e) => { const k = e[field]; if (k) c[k] = (c[k] || 0) + 1; });
  return Object.entries(c).sort(([, a], [, b]) => b - a).slice(0, count)
    .map(([label, value]) => ({ label, value }));
}

function uniq(arr, field) {
  return new Set(arr.map((e) => e[field]).filter(Boolean)).size;
}

function fmtTime(iso) {
  return new Date(iso).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

function fmtDateTime(iso) {
  return new Date(iso).toLocaleString("fr-FR", {
    day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit",
  });
}

function durationMs(events) {
  if (events.length < 2) return 0;
  const sorted = [...events].sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));
  return new Date(sorted[sorted.length - 1].createdAt) - new Date(sorted[0].createdAt);
}

function fmtDuration(ms) {
  if (ms < 1000) return "< 1s";
  const s = Math.floor(ms / 1000);
  if (s < 60) return `${s}s`;
  return `${Math.floor(s / 60)}m ${s % 60}s`;
}

// ─── Sub-components ─────────────────────────────────────────────────────────
const ChartTip = ({ active, payload, label }) => {
  if (!active || !payload?.length) return null;
  return (
    <div style={{
      background: ADM.surface,
      border: `1px solid ${ADM.line}`,
      borderRadius: 8, padding: "8px 12px", fontSize: 12,
      boxShadow: "0 4px 12px rgba(24, 24, 27, 0.08)",
      fontFamily: "Geist, system-ui, sans-serif",
    }}>
      <div style={{ color: ADM.muted, marginBottom: 4, fontWeight: 500 }}>{label}</div>
      {payload.map((p, i) => (
        <div key={i} style={{ color: ADM.ink, fontWeight: 600 }}>
          {nf(p.value)} {p.name}
        </div>
      ))}
    </div>
  );
};

function SectionHead({ title, sub }) {
  return (
    <div className="an-section-head">
      <h2 className="an-section-title">{title}</h2>
      {sub && <div className="an-section-sub">{sub}</div>}
    </div>
  );
}

// Carte indicateur : libellé, valeur, aide — sans icône ni couleur propre.
function KpiCard({ label, value, hint }) {
  return (
    <div className="an-kpi-card">
      <span className="an-kpi-label">{label}</span>
      <span className="an-kpi-value">{value}</span>
      {hint && <span className="an-kpi-hint">{hint}</span>}
    </div>
  );
}

function RankList({ items }) {
  if (!items.length) return <div className="an-rank-empty">Aucune donnée</div>;
  const max = items[0].value;
  return (
    <div className="an-rank-list">
      {items.map((item, i) => (
        <div key={item.label} className="an-rank-item">
          <div className="an-rank-header">
            <span className="an-rank-label" title={item.label}>
              <span className="an-rank-num">{i + 1}</span>
              {item.label}
            </span>
            <span className="an-rank-value">{nf(item.value)}</span>
          </div>
          <div className="an-rank-bar">
            <div
              className="an-rank-bar-fill"
              style={{ width: `${Math.round((item.value / max) * 100)}%` }}
            />
          </div>
        </div>
      ))}
    </div>
  );
}

function Funnel({ steps }) {
  const total = steps[0]?.value || 1;
  return (
    <div className="an-funnel">
      {steps.map((s, i) => {
        const prev = steps[i - 1]?.value;
        const kept = prev ? Math.round((s.value / prev) * 100) : null;
        return (
          <div key={s.label} className="an-funnel-step">
            <div className="an-funnel-row">
              <span>{s.label}</span>
              <b>{nf(s.value)}</b>
            </div>
            <span className="an-funnel-bar">
              <span style={{ width: `${Math.max(2, Math.round((s.value / total) * 100))}%` }} />
            </span>
            <span className="an-funnel-percent">
              {i === 0
                ? "point de départ"
                : `${pct(s.value, total)} du total${kept !== null ? ` · ${kept} % de l'étape précédente` : ""}`}
            </span>
          </div>
        );
      })}
    </div>
  );
}

function Heatmap({ events }) {
  const cats = useMemo(() => [...new Set(events.map((e) => e.category).filter(Boolean))].slice(0, 7), [events]);
  const types = useMemo(() => [...new Set(events.map((e) => e.event).filter(Boolean))].slice(0, 7), [events]);
  const matrix = useMemo(() => {
    const m = {};
    cats.forEach((c) => { m[c] = {}; types.forEach((t) => { m[c][t] = 0; }); });
    events.forEach((e) => { if (e.category && e.event && m[e.category]) m[e.category][e.event]++; });
    return m;
  }, [events, cats, types]);
  const maxV = useMemo(() => Math.max(1, ...cats.flatMap((c) => types.map((t) => matrix[c][t] || 0))), [matrix, cats, types]);

  if (!cats.length) return <div className="an-heatmap-empty">Aucune donnée</div>;
  return (
    <div className="an-heatmap-wrap">
      <table className="an-heatmap">
        <thead>
          <tr>
            <th>Catégorie</th>
            {types.map((t) => (
              <th key={t}>{t}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {cats.map((cat) => (
            <tr key={cat}>
              <td>{cat}</td>
              {types.map((evt) => {
                const v = matrix[cat][evt] || 0;
                // Intensité en orange de marque, texte toujours en encre (lisible).
                const alpha = v === 0 ? 0 : 0.08 + (v / maxV) * 0.62;
                const bg = v === 0 ? ADM.surface2 : `rgba(255, 117, 14, ${alpha.toFixed(2)})`;
                return (
                  <td
                    key={evt}
                    title={`${cat} / ${evt} : ${v}`}
                    style={{ background: bg, color: v === 0 ? ADM.subtle : ADM.ink }}
                  >
                    {v > 0 ? nf(v) : "·"}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function PaginBtn({ label, onClick, disabled, active, icon: Icon }) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      className={`an-page-btn ${active ? "active" : ""}`}
    >
      {Icon ? <Icon size={14} /> : label}
    </button>
  );
}

// ─── EventLog ───────────────────────────────────────────────────────────────
function EventLog({ rangeIdx, filterEvent, filterDevice, search, onSessionClick }) {
  const [rows, setRows] = useState([]);
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [sort, setSort] = useState({ field: "createdAt", asc: false });
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  // Nouveau filtre ou tri : retour à la page 1 (ajusté pendant le rendu).
  const filtersKey = `${rangeIdx}|${filterEvent}|${filterDevice}|${search}|${sort.field}|${sort.asc}`;
  const [filtersFor, setFiltersFor] = useState(filtersKey);
  if (filtersFor !== filtersKey) {
    setFiltersFor(filtersKey);
    setPage(1);
  }

  // « Chargement » tant que la requête affichée n'est pas celle demandée.
  const requestKey = `${filtersKey}|${page}`;
  const [loadedKey, setLoadedKey] = useState(null);
  const loading = loadedKey !== requestKey;
  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const since = rangeStart(RANGES[rangeIdx].days);
        const queries = [
          Query.greaterThanEqual("createdAt", since),
          sort.asc ? Query.orderAsc(sort.field) : Query.orderDesc(sort.field),
          Query.limit(PAGE_SIZE),
          Query.offset((page - 1) * PAGE_SIZE),
        ];
        if (filterEvent !== "all") queries.push(Query.equal("event", filterEvent));
        if (filterDevice !== "all") queries.push(Query.equal("device", filterDevice));
        if (search.trim()) queries.push(Query.search("label", search.trim()));
        const res = await db.list(Collections.EVENTS, queries);
        if (!alive) return;
        setRows(res.documents ?? res);
        setTotal(res.total ?? (res.documents?.length ?? 0));
      } catch (err) {
        console.error(err);
      } finally {
        if (alive) setLoadedKey(requestKey);
      }
    })();
    return () => { alive = false; };
  }, [requestKey, rangeIdx, filterEvent, filterDevice, search, sort, page]);

  const toggleSort = (field) => setSort((s) => s.field === field ? { ...s, asc: !s.asc } : { field, asc: false });

  const SortIcon = ({ field }) => {
    if (sort.field !== field) return <ArrowUp size={11} className="an-sort-icon" style={{ opacity: 0.3 }} />;
    return sort.asc ? <ArrowUp size={11} className="an-sort-icon" /> : <ArrowDown size={11} className="an-sort-icon" />;
  };

  const cols = [
    { key: "createdAt", label: "Date", sortable: true, w: "13%" },
    { key: "event", label: "Type", sortable: true, w: "9%" },
    { key: "category", label: "Catégorie", sortable: false, w: "10%" },
    { key: "action", label: "Action", sortable: false, w: "10%" },
    { key: "label", label: "Label", sortable: false, w: "22%" },
    { key: "page", label: "Page", sortable: false, w: "16%" },
    { key: "device", label: "Appareil", sortable: false, w: "10%" },
    { key: "sessionId", label: "Session", sortable: false, w: "10%" },
  ];

  const DeviceIcon = ({ device }) => {
    if (device === "mobile") return <Smartphone size={11} />;
    if (device === "tablet") return <Tablet size={11} />;
    return <Monitor size={11} />;
  };

  return (
    <div>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 12 }}>
        <SectionHead title="Journal des événements" sub={`${nf(total)} entrées`} />
        {loading && (
          <span className="an-header-loading">
            <Loader2 size={13} /> chargement…
          </span>
        )}
      </div>
      <div className="an-table-wrap">
        <div className="an-table-scroll">
          <table className="an-table">
            <colgroup>{cols.map((c) => <col key={c.key} style={{ width: c.w }} />)}</colgroup>
            <thead>
              <tr>
                {cols.map((c) => (
                  <th
                    key={c.key}
                    className={`${c.sortable ? "sortable" : ""} ${sort.field === c.key ? "sorted" : ""}`}
                    onClick={c.sortable ? () => toggleSort(c.key) : undefined}
                  >
                    <div className="an-th-content">
                      {c.label}
                      {c.sortable && <SortIcon field={c.key} />}
                    </div>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody style={{ opacity: loading ? 0.5 : 1, transition: "opacity .15s" }}>
              {rows.length === 0 && !loading ? (
                <tr>
                  <td colSpan={8} className="an-table-empty">
                    <Database size={22} className="an-table-empty-icon" />
                    Aucun événement trouvé
                  </td>
                </tr>
              ) : rows.map((row, i) => {
                const b = BADGE[row.event] ?? NEUTRAL_BADGE;
                return (
                  <tr
                    key={row.$id ?? i}
                    className="an-row"
                  >
                    <td className="an-cell-muted">{fmtDateTime(row.createdAt)}</td>
                    <td>
                      <span className="an-badge" style={{ background: b.bg, color: b.text }}>
                        {row.event}
                      </span>
                    </td>
                    <td className="an-cell-muted">{row.category || "—"}</td>
                    <td className="an-cell-muted">{row.action || "—"}</td>
                    <td className="an-cell-primary">{row.label || "—"}</td>
                    <td className="an-cell-muted">{row.page || "—"}</td>
                    <td>
                      {row.device ? (
                        <span className="an-device-badge">
                          <DeviceIcon device={row.device} />
                          {row.device}
                        </span>
                      ) : "—"}
                    </td>
                    <td>
                      {row.sessionId ? (
                        <button className="an-session-btn mono" onClick={() => onSessionClick(row.sessionId)}>
                          {row.sessionId.slice(0, 8)}…
                        </button>
                      ) : "—"}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <div className="an-pagination">
          <span className="an-pagination-info">
            Page {page} / {totalPages} · {nf(total)} résultats
          </span>
          <div className="an-pagination-nav">
            <PaginBtn label="" onClick={() => setPage(1)} disabled={page === 1} icon={ChevronLeft} />
            <PaginBtn label="" onClick={() => setPage((p) => Math.max(1, p - 1))} disabled={page === 1} icon={ChevronLeft} />
            {Array.from({ length: Math.min(5, totalPages) }, (_, i) => {
              let p;
              if (totalPages <= 5) p = i + 1;
              else if (page <= 3) p = i + 1;
              else if (page >= totalPages - 2) p = totalPages - 4 + i;
              else p = page - 2 + i;
              return <PaginBtn key={p} label={p} onClick={() => setPage(p)} active={p === page} />;
            })}
            <PaginBtn label="" onClick={() => setPage((p) => Math.min(totalPages, p + 1))} disabled={page === totalPages} icon={ChevronRight} />
            <PaginBtn label="" onClick={() => setPage(totalPages)} disabled={page === totalPages} icon={ChevronRight} />
          </div>
        </div>
      </div>
    </div>
  );
}

// ─── SessionList ────────────────────────────────────────────────────────────
function SessionList({ rangeIdx, onSessionClick }) {
  const [sessions, setSessions] = useState([]);
  const [loadedRange, setLoadedRange] = useState(null);
  const loading = loadedRange !== rangeIdx;
  const [search, setSearch] = useState("");
  const [filterDev, setFilterDev] = useState("all");
  const [page, setPage] = useState(1);
  const PER_PAGE = 20;

  useEffect(() => {
    let alive = true;
    const since = rangeStart(RANGES[rangeIdx].days);
    loadPeriodEvents(since).then((res) => {
      const docs = res.documents ?? res;
      const map = {};
      docs.forEach((e) => {
        if (!e.sessionId) return;
        if (!map[e.sessionId]) {
          map[e.sessionId] = {
            sessionId: e.sessionId,
            device: e.device,
            userId: e.userId,
            events: [],
            firstAt: e.createdAt,
            lastAt: e.createdAt,
          };
        }
        map[e.sessionId].events.push(e);
        if (e.createdAt < map[e.sessionId].firstAt) map[e.sessionId].firstAt = e.createdAt;
        if (e.createdAt > map[e.sessionId].lastAt) map[e.sessionId].lastAt = e.createdAt;
      });
      const list = Object.values(map).sort((a, b) => new Date(b.lastAt) - new Date(a.lastAt));
      if (!alive) return;
      setSessions(list);
      setLoadedRange(rangeIdx);
    }).catch(() => { if (alive) setLoadedRange(rangeIdx); });
    return () => { alive = false; };
  }, [rangeIdx]);

  const filtered = useMemo(() => {
    let s = sessions;
    if (filterDev !== "all") s = s.filter((x) => x.device === filterDev);
    if (search.trim()) {
      const q = search.toLowerCase();
      s = s.filter((x) =>
        x.sessionId.toLowerCase().includes(q) ||
        (x.userId || "").toLowerCase().includes(q) ||
        x.events.some((e) => (e.page || "").toLowerCase().includes(q) || (e.label || "").toLowerCase().includes(q))
      );
    }
    return s;
  }, [sessions, filterDev, search]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PER_PAGE));
  const paginated = filtered.slice((page - 1) * PER_PAGE, page * PER_PAGE);

  // Nouveau filtre : retour à la page 1 (ajusté pendant le rendu).
  const sessionFilters = `${filterDev}|${search}`;
  const [sessionFiltersFor, setSessionFiltersFor] = useState(sessionFilters);
  if (sessionFiltersFor !== sessionFilters) {
    setSessionFiltersFor(sessionFilters);
    setPage(1);
  }

  const DeviceIcon = ({ device }) => {
    if (device === "mobile") return <Smartphone size={11} />;
    if (device === "tablet") return <Tablet size={11} />;
    return <Monitor size={11} />;
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
      <div className="an-filters-bar">
        <div className="an-search-wrap">
          <Search size={15} className="an-search-icon" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Session ID, page, label…"
            className="an-search-input"
          />
        </div>
        <select value={filterDev} onChange={(e) => setFilterDev(e.target.value)} className="an-select">
          <option value="all">Tous appareils</option>
          <option value="desktop">Desktop</option>
          <option value="mobile">Mobile</option>
          <option value="tablet">Tablet</option>
        </select>
      </div>

      <div className="an-session-stats">
        {[
          { label: "Sessions", value: nf(filtered.length) },
          { label: "Connectés", value: nf(new Set(sessions.filter(s => s.userId).map(s => s.userId)).size) },
          { label: "Moy. événements / session", value: filtered.length ? nf(filtered.reduce((a, s) => a + s.events.length, 0) / filtered.length) : "—" },
          { label: "Durée moyenne", value: filtered.length ? fmtDuration(filtered.reduce((a, s) => a + durationMs(s.events), 0) / filtered.length) : "—" },
        ].map((s) => (
          <div key={s.label} className="an-session-stat">
            <div className="an-session-stat-label">{s.label}</div>
            <div className="an-session-stat-value">{s.value}</div>
          </div>
        ))}
      </div>

      <div className="an-table-wrap">
        {loading ? (
          <div className="an-loading">
            <Loader2 size={16} /> Chargement…
          </div>
        ) : (
          <>
            <div className="an-table-scroll">
              <table className="an-table">
                <thead>
                  <tr>
                    {["Session", "Début", "Durée", "Événements", "Pages", "Appareil", "Utilisateur", ""].map((h) => (
                      <th key={h}>{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {paginated.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="an-table-empty">Aucune session trouvée</td>
                    </tr>
                  ) : paginated.map((s) => {
                    const dur = durationMs(s.events);
                    const pages = [...new Set(s.events.map((e) => e.page).filter(Boolean))];
                    const hasPayment = s.events.some((e) => e.event === "payment");
                    const hasReserve = s.events.some((e) => e.action === "reserve");
                    return (
                      <tr
                        key={s.sessionId}
                        className="an-row"
                      >
                        <td className="an-cell-mono" style={{ color: ADM.ink, fontWeight: 500 }}>
                          {s.sessionId.slice(0, 12)}…
                        </td>
                        <td className="an-cell-muted" style={{ whiteSpace: "nowrap" }}>
                          {fmtDateTime(s.firstAt)}
                        </td>
                        <td className="an-cell-primary" style={{ whiteSpace: "nowrap" }}>
                          {fmtDuration(dur)}
                        </td>
                        <td className="an-cell-primary" style={{ fontWeight: 600 }}>
                          {s.events.length}
                        </td>
                        <td className="an-cell-muted">
                          <span title={pages.join(", ")} style={{ display: "flex", gap: 4, alignItems: "center" }}>
                            {pages.length} page{pages.length !== 1 ? "s" : ""}
                            {pages.length > 0 && (
                              <span style={{ fontSize: 12, color: ADM.subtle, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", maxWidth: 120 }}>
                                · {pages[0]}
                              </span>
                            )}
                          </span>
                        </td>
                        <td>
                          <span className="an-device-badge">
                            <DeviceIcon device={s.device} />
                            {s.device ?? "—"}
                          </span>
                        </td>
                        <td style={{ fontSize: 12 }}>
                          {s.userId ? (
                            <span className="an-cell-mono" style={{ color: ADM.ink }}>
                              {s.userId.slice(0, 8)}…
                            </span>
                          ) : <span style={{ color: ADM.muted }}>anonyme</span>}
                        </td>
                        <td>
                          <div style={{ display: "flex", gap: 5, alignItems: "center" }}>
                            {hasPayment && (
                              <span title="Demande envoyée" aria-label="Demande envoyée" className="an-flag">
                                <CreditCard size={12} />
                              </span>
                            )}
                            {hasReserve && (
                              <span title="Réservation ouverte" aria-label="Réservation ouverte" className="an-flag">
                                <Calendar size={12} />
                              </span>
                            )}
                            <button className="an-session-btn" onClick={() => onSessionClick(s.sessionId)}>
                              <Eye size={11} />
                              Voir
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {totalPages > 1 && (
              <div className="an-pagination">
                <span className="an-pagination-info">
                  Page {page} / {totalPages} · {nf(filtered.length)} sessions
                </span>
                <div className="an-pagination-nav">
                  <PaginBtn label="" onClick={() => setPage((p) => Math.max(1, p - 1))} disabled={page === 1} icon={ChevronLeft} />
                  {Array.from({ length: Math.min(5, totalPages) }, (_, i) => {
                    let p = totalPages <= 5 ? i + 1 : page <= 3 ? i + 1 : page >= totalPages - 2 ? totalPages - 4 + i : page - 2 + i;
                    return <PaginBtn key={p} label={p} onClick={() => setPage(p)} active={p === page} />;
                  })}
                  <PaginBtn label="" onClick={() => setPage((p) => Math.min(totalPages, p + 1))} disabled={page === totalPages} icon={ChevronRight} />
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}

// ─── SessionDetail ──────────────────────────────────────────────────────────
function SessionDetail({ sessionId, onBack }) {
  const [events, setEvents] = useState([]);
  const [loadedSession, setLoadedSession] = useState(null);
  const loading = loadedSession !== sessionId;
  const [activeTab, setActiveTab] = useState("timeline");

  useEffect(() => {
    let alive = true;
    db.list(Collections.EVENTS, [
      Query.equal("sessionId", sessionId),
      Query.orderAsc("createdAt"),
      Query.limit(1000),
    ]).then((res) => {
      if (!alive) return;
      setEvents(res.documents ?? res);
      setLoadedSession(sessionId);
    }).catch(() => { if (alive) setLoadedSession(sessionId); });
    return () => { alive = false; };
  }, [sessionId]);

  const sorted = useMemo(() => [...events].sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt)), [events]);

  const pagePath = useMemo(() => {
    const pageEvents = sorted.filter((e) => e.event === "page_view" && e.page);
    return pageEvents.map((e, i) => {
      const next = pageEvents[i + 1];
      const dur = next ? new Date(next.createdAt) - new Date(e.createdAt) : null;
      const actions = sorted.filter((x) =>
        x.page === e.page &&
        new Date(x.createdAt) >= new Date(e.createdAt) &&
        (next ? new Date(x.createdAt) < new Date(next.createdAt) : true) &&
        x.event !== "page_view"
      );
      return { page: e.page, at: e.createdAt, dur, actions };
    });
  }, [sorted]);

  const kpi = useMemo(() => ({
    total: events.length,
    duration: durationMs(events),
    pages: new Set(events.map((e) => e.page).filter(Boolean)).size,
    clicks: events.filter((e) => e.event === "click").length,
    searches: events.filter((e) => e.event === "search").length,
    payment: events.some((e) => e.event === "payment"),
    reserve: events.some((e) => e.action === "reserve"),
    device: events[0]?.device ?? "—",
    userId: events[0]?.userId ?? null,
    firstAt: events[0]?.createdAt,
    lastAt: events[events.length - 1]?.createdAt,
  }), [events]);

  const TABS = [
    { key: "timeline", label: "Chronologie" },
    { key: "path", label: "Parcours" },
    { key: "replay", label: "Replay" },
  ];

  if (loading) {
    return (
      <div className="an-loading">
        <Loader2 size={16} /> Chargement de la session…
      </div>
    );
  }

  const deviceIcon = kpi.device === "mobile" ? <Smartphone size={14} />
    : kpi.device === "tablet" ? <Tablet size={14} />
    : <Monitor size={14} />;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
      <div className="an-session-header">
        <button className="an-back-btn" onClick={onBack}>
          <ArrowLeft size={14} />
          Retour
        </button>
        <div>
          <div className="an-session-name">
            Session <span className="an-session-id">{sessionId.slice(0, 16)}…</span>
          </div>
          <div className="an-session-time">
            {kpi.firstAt ? fmtDateTime(kpi.firstAt) : "—"}
            {kpi.lastAt && kpi.firstAt !== kpi.lastAt ? ` → ${fmtDateTime(kpi.lastAt)}` : ""}
          </div>
        </div>
        <div className="an-session-badges">
          {kpi.payment && (
            <span className="an-session-badge payment">
              <CreditCard size={12} /> Paiement
            </span>
          )}
          {kpi.reserve && (
            <span className="an-session-badge reserve">
              <Calendar size={12} /> Réservation
            </span>
          )}
        </div>
      </div>

      <div className="an-session-stats">
        {[
          { label: "Durée", value: fmtDuration(kpi.duration) },
          { label: "Événements", value: nf(kpi.total) },
          { label: "Pages", value: nf(kpi.pages) },
          { label: "Clics", value: nf(kpi.clicks) },
          { label: "Recherches", value: nf(kpi.searches) },
          { label: "Appareil", value: <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>{deviceIcon}{kpi.device}</span> },
        ].map((k) => (
          <div key={k.label} className="an-session-stat">
            <div className="an-session-stat-label">{k.label}</div>
            <div className="an-session-stat-value">{k.value}</div>
          </div>
        ))}
      </div>

      <div className="an-tabs" role="tablist" aria-label="Vues de la session">
        {TABS.map((tab) => (
          <button
            key={tab.key}
            type="button"
            role="tab"
            aria-selected={activeTab === tab.key}
            className={`an-tab ${activeTab === tab.key ? "active" : ""}`}
            onClick={() => setActiveTab(tab.key)}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* TIMELINE TAB */}
      {activeTab === "timeline" && (
        <div className="an-card">
          <SectionHead title="Chronologie des événements" sub={`${sorted.length} événements dans l'ordre chronologique`} />
          <div className="an-timeline">
            {sorted.map((e, i) => {
              const b = BADGE[e.event] ?? NEUTRAL_BADGE;
              const Icon = EVENT_ICON[e.event] ?? Activity;
              const isLast = i === sorted.length - 1;
              const next = sorted[i + 1];
              const gap = next ? new Date(next.createdAt) - new Date(e.createdAt) : null;

              return (
                <div
                  key={e.$id ?? i}
                  className="an-timeline-item"
                >
                  <div className="an-timeline-rail">
                    <div
                      className="an-timeline-dot"
                      style={{ background: b.bg, color: b.text, borderColor: `${b.text}22` }}
                    >
                      <Icon size={13} />
                    </div>
                    {!isLast && <div className="an-timeline-line" />}
                  </div>

                  <div className="an-timeline-content" style={{ paddingBottom: isLast ? 0 : 6 }}>
                    <div className="an-timeline-event-header">
                      <span className="an-badge" style={{ background: b.bg, color: b.text }}>
                        {e.event}
                      </span>
                      {e.category && (
                        <span className="an-timeline-category">{e.category}</span>
                      )}
                      {e.action && (
                        <span className="an-timeline-action">→ {e.action}</span>
                      )}
                      <span className="an-timeline-time">{fmtTime(e.createdAt)}</span>
                    </div>
                    {(e.label || e.page) && (
                      <div className="an-timeline-detail">
                        {e.label && <span>{e.label}</span>}
                        {e.page && <span className="an-timeline-page">· {e.page}</span>}
                      </div>
                    )}
                    {gap && gap > 5000 && (
                      <div className="an-timeline-gap">
                        <Pause size={11} />
                        {fmtDuration(gap)} sans activité
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* PATH TAB */}
      {activeTab === "path" && (
        <div className="an-card">
          <SectionHead title="Parcours de navigation" sub="Pages visitées dans l'ordre, avec durée et actions" />
          {pagePath.length === 0 ? (
            <div className="an-rank-empty">Aucune page_view enregistrée dans cette session.</div>
          ) : (
            <div>
              {pagePath.map((step, i) => {
                const isLast = i === pagePath.length - 1;
                return (
                  <div
                    key={i}
                    className="an-path-step"
                  >
                    <div className="an-path-spine">
                      <div className="an-path-num">{i + 1}</div>
                      {!isLast && <div className="an-path-line" />}
                    </div>

                    <div className="an-path-content">
                      <div className="an-path-card">
                        <div className="an-path-card-header">
                          <div className="an-path-page">
                            <FileText size={14} style={{ color: ADM.muted }} />
                            {step.page}
                          </div>
                          <div className="an-path-meta">
                            <span><Clock size={12} />{fmtTime(step.at)}</span>
                            {step.dur !== null && (
                              <span className={step.dur > 60000 ? "an-path-meta-long" : ""}>
                                <Hourglass size={12} />
                                {fmtDuration(step.dur)}
                              </span>
                            )}
                          </div>
                        </div>
                      </div>

                      {step.actions.length > 0 && (
                        <div className="an-path-actions">
                          {step.actions.map((a, j) => {
                            const b = BADGE[a.event] ?? NEUTRAL_BADGE;
                            const Icon = EVENT_ICON[a.event] ?? Activity;
                            return (
                              <div key={j} className="an-path-action">
                                <div className="an-path-action-icon" style={{ background: b.bg }}>
                                  <Icon size={10} style={{ color: b.text }} />
                                </div>
                                <span className="an-badge" style={{ background: b.bg, color: b.text }}>
                                  {a.event}
                                </span>
                                {a.label && <span className="an-path-action-label">{a.label}</span>}
                                <span className="an-path-action-time">{fmtTime(a.createdAt)}</span>
                              </div>
                            );
                          })}
                        </div>
                      )}

                      {!isLast && (
                        <div className="an-path-arrow">
                          <ArrowDown size={12} />
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* REPLAY TAB */}
      {activeTab === "replay" && (
        <div className="an-card" style={{ padding: 0, overflow: "hidden" }}>
          <div style={{ padding: "16px 18px 2px", borderBottom: `1px solid ${ADM.line}` }}>
            <SectionHead title="Replay textuel" sub={`Chaque action horodatée · ${sorted.length} événements`} />
          </div>
          <div className="an-replay">
            {sorted.map((e, i) => {
              const b = BADGE[e.event] ?? NEUTRAL_BADGE;
              const isFirst = i === 0;
              const dt = isFirst ? 0 : new Date(e.createdAt) - new Date(sorted[0].createdAt);
              const elapsed = `+${fmtDuration(dt)}`;
              return (
                <div
                  key={e.$id ?? i}
                  className="an-replay-row"
                >
                  <span className="an-replay-elapsed">{isFirst ? "00:00" : elapsed}</span>
                  <span className="an-replay-time">{fmtTime(e.createdAt)}</span>
                  <span className="an-replay-badge">
                    <span className="an-badge" style={{ background: b.bg, color: b.text }}>
                      {e.event}
                    </span>
                  </span>
                  <span className="an-replay-detail">
                    {[e.category, e.action, e.label].filter(Boolean).join(" › ")}
                    {e.page && <span className="an-replay-page"> · {e.page}</span>}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

// ═══════════════════════════════════════════════════════════════════════════════
// MAIN COMPONENT
// ═══════════════════════════════════════════════════════════════════════════════

export default function AnalyticsDashboard() {
  useInjectStyles();

  const [section, setSection] = useState("business");
  const [rangeIdx, setRangeIdx] = useState(1);
  const [events, setEvents] = useState([]);
  const [error, setError] = useState(null);
  const [search, setSearch] = useState("");
  const [filterEvent, setFilterEvent] = useState("all");
  const [filterDev, setFilterDev] = useState("all");
  const [activeSession, setActiveSession] = useState(null);
  const [refreshing, setRefreshing] = useState(false);
  // Incrémenté par « Actualiser » : recharge aussi la vue business et les listes.
  const [reloadKey, setReloadKey] = useState(0);

  // Période ou « Actualiser » : « chargement » tant que les données affichées ne sont pas celles demandées.
  const statsKey = `${rangeIdx}|${reloadKey}`;
  const [statsFor, setStatsFor] = useState(null);
  const loading = statsFor !== statsKey;
  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const since = rangeStart(RANGES[rangeIdx].days);
        const res = await loadPeriodEvents(since);
        if (!alive) return;
        setEvents(res.documents);
        setError(null);
      } catch {
        if (alive) setError("Impossible de charger les données analytics.");
      } finally {
        if (alive) {
          setStatsFor(statsKey);
          setRefreshing(false);
        }
      }
    })();
    return () => { alive = false; };
  }, [statsKey, rangeIdx]);

  const handleRefresh = () => {
    setRefreshing(true);
    setReloadKey((k) => k + 1);
  };

  const openSession = useCallback((sessionId) => {
    setActiveSession(sessionId);
    setSection("sessions");
  }, []);

  const closeSession = useCallback(() => {
    setActiveSession(null);
  }, []);

  const kpi = useMemo(() => {
    const pv = events.filter((e) => e.event === "page_view");
    const res = events.filter((e) => e.action === "reserve");
    const pay = events.filter((e) => e.event === "payment");
    const pkgV = events.filter((e) => e.event === "view" && e.category === "package");
    return {
      visitors: uniq(events, "sessionId"),
      users: uniq(events.filter((e) => e.userId), "userId"),
      pageViews: pv.length,
      searches: events.filter((e) => e.event === "search").length,
      clicks: events.filter((e) => e.event === "click").length,
      reserves: res.length,
      payments: pay.length,
      pkgViews: pkgV.length,
      abandons: events.filter((e) => e.event === "abandon").length,
      favorites: events.filter((e) => e.event === "favorite").length,
      convRate: res.length ? Math.round((pay.length / res.length) * 100) : 0,
    };
  }, [events]);

  const timeData = useMemo(() => groupByTime(events, RANGES[rangeIdx].days), [events, rangeIdx]);
  const topPages = useMemo(() => topN(events.filter((e) => e.event === "page_view"), "page"), [events]);
  const topSearches = useMemo(() => topN(events.filter((e) => e.event === "search"), "label"), [events]);
  const topPkgs = useMemo(() => topN(events.filter((e) => e.event === "view" && e.category === "package"), "label"), [events]);
  const topClicks = useMemo(() => topN(events.filter((e) => e.event === "click"), "label"), [events]);
  const deviceData = useMemo(() => topN(events, "device", 3).map((d) => ({ ...d, label: d.label ?? "inconnu" })), [events]);

  const funnelSteps = useMemo(() => [
    { label: "Sessions", value: kpi.visitors },
    { label: "Packages consultés", value: kpi.pkgViews },
    { label: "Réservations lancées", value: kpi.reserves },
    { label: "Demandes envoyées", value: kpi.payments },
  ], [kpi]);

  const eventTypes = useMemo(() => ["all", ...new Set(events.map((e) => e.event).filter(Boolean))], [events]);

  const [debouncedSearch, setDebouncedSearch] = useState("");
  useEffect(() => {
    const t = setTimeout(() => setDebouncedSearch(search), 400);
    return () => clearTimeout(t);
  }, [search]);

  const isLoaded = !loading && !error;

  // Sur mobile, la barre d'onglets défile : garder l'onglet actif visible.
  useEffect(() => {
    document.querySelector(".an-tabs .an-tab.active")?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [section]);

  // Sous-titre : période (comparaison pour la vue business), volume brut.
  const range = RANGES[rangeIdx];
  const periodText = range.days === 0 ? "Aujourd'hui" : `${range.days} derniers jours`;
  const compareText = section === "business" && !activeSession
    ? (range.days === 0 ? ", comparé à hier" : `, comparés aux ${range.days} jours précédents`)
    : "";

  const chartAxis = { fontSize: 11, fill: ADM.muted };

  return (
    <div className="an-root">
      <div className="an-page">
        <header className="an-head">
          <div>
            <h1 className="an-title">Tableau de bord</h1>
            <p className="an-sub">
              {periodText}{compareText}
              {isLoaded && <> · {nf(events.length)} événements · {nf(kpi.visitors)} sessions</>}
              {loading && <span className="an-header-loading"> · <Loader2 size={13} /> chargement…</span>}
            </p>
          </div>
          <div className="an-head-actions">
            <div className="an-seg" role="group" aria-label="Période">
              {RANGES.map((r, i) => (
                <button
                  key={r.key}
                  type="button"
                  aria-pressed={rangeIdx === i}
                  onClick={() => setRangeIdx(i)}
                >
                  {r.label}
                </button>
              ))}
            </div>
            <button
              type="button"
              className={`an-btn ${refreshing ? "loading" : ""}`}
              onClick={handleRefresh}
              disabled={refreshing}
            >
              <RefreshCw size={14} />
              Actualiser
            </button>
          </div>
        </header>

        <div className="an-tabs" role="tablist" aria-label="Sections d'analyse">
          {NAV.map((item) => (
            <button
              key={item.key}
              type="button"
              role="tab"
              aria-selected={section === item.key}
              className={`an-tab ${section === item.key ? "active" : ""}`}
              onClick={() => { setSection(item.key); if (item.key !== "sessions") setActiveSession(null); }}
            >
              {item.label}
            </button>
          ))}
        </div>

        {error && (
          <div className="an-error">
            <AlertCircle size={16} />
            {error}
          </div>
        )}

        {/* BUSINESS — agrégats serveur, indépendants du chargement des événements bruts */}
        {section === "business" && !activeSession && (
          <>
            <TodayTodo reloadKey={reloadKey} />
            <SetupCard reloadKey={reloadKey} />
            <BusinessOverview days={range.days} reloadKey={reloadKey} />
          </>
        )}

        {/* ACTIVITÉ DU SITE */}
        {section === "overview" && isLoaded && (
          <div className="an-stack">
            <div className="an-kpi-grid">
              <KpiCard label="Sessions" value={nf(kpi.visitors)} hint="Visites distinctes" />
              <KpiCard label="Connectés" value={nf(kpi.users)} hint="Clients identifiés" />
              <KpiCard label="Pages vues" value={nf(kpi.pageViews)} />
              <KpiCard label="Recherches" value={nf(kpi.searches)} />
              <KpiCard label="Clics" value={nf(kpi.clicks)} />
              <KpiCard label="Ouvertures → demandes" value={kpi.convRate + " %"} hint="Réservations ouvertes puis envoyées" />
            </div>

            <div className="an-card">
              <SectionHead title="Activité" sub="Événements dans le temps" />
              <div style={{ height: 220 }}>
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={timeData} margin={{ top: 4, right: 4, left: -24, bottom: 0 }}>
                    <CartesianGrid stroke={T.grid} vertical={false} />
                    <XAxis dataKey="label" tick={chartAxis} tickLine={false} axisLine={false} minTickGap={12} />
                    <YAxis tick={chartAxis} tickLine={false} axisLine={false} allowDecimals={false} />
                    <Tooltip content={<ChartTip />} />
                    <Area type="monotone" dataKey="value" name="événements" stroke={ADM.brand} strokeWidth={2} fill={ADM.brand} fillOpacity={0.08} dot={false} activeDot={{ r: 4, fill: ADM.brand }} />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="an-card-grid">
              <div className="an-card">
                <SectionHead title="Pages populaires" />
                <RankList items={topPages} />
              </div>
              <div className="an-card">
                <SectionHead title="Boutons cliqués" />
                <RankList items={topClicks} />
              </div>
            </div>
          </div>
        )}

        {/* TRAFIC */}
        {section === "traffic" && isLoaded && (
          <div className="an-stack">
            <div className="an-kpi-grid">
              <KpiCard label="Sessions" value={nf(kpi.visitors)} hint="Visites distinctes" />
              <KpiCard label="Pages vues" value={nf(kpi.pageViews)} />
              <KpiCard label="Recherches" value={nf(kpi.searches)} />
              <KpiCard label="Favoris" value={nf(kpi.favorites)} />
            </div>

            <div className="an-card">
              <SectionHead title="Évolution du trafic" sub="Événements dans le temps" />
              <div style={{ height: 240 }}>
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={timeData} margin={{ top: 4, right: 4, left: -24, bottom: 0 }}>
                    <CartesianGrid stroke={T.grid} vertical={false} />
                    <XAxis dataKey="label" tick={chartAxis} tickLine={false} axisLine={false} minTickGap={12} />
                    <YAxis tick={chartAxis} tickLine={false} axisLine={false} allowDecimals={false} />
                    <Tooltip content={<ChartTip />} />
                    <Area type="monotone" dataKey="value" name="événements" stroke={ADM.brand} strokeWidth={2} fill={ADM.brand} fillOpacity={0.08} dot={false} activeDot={{ r: 4, fill: ADM.brand }} />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="an-card-grid">
              <div className="an-card">
                <SectionHead title="Appareils" sub="Événements par appareil" />
                <div style={{ height: 180 }}>
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={deviceData} layout="vertical" margin={{ top: 0, right: 8, left: 0, bottom: 0 }}>
                      <XAxis type="number" tick={chartAxis} tickLine={false} axisLine={false} allowDecimals={false} />
                      <YAxis type="category" dataKey="label" tick={{ fontSize: 12, fill: ADM.text2 }} tickLine={false} axisLine={false} width={62} />
                      <Tooltip content={<ChartTip />} cursor={{ fill: ADM.surface2 }} />
                      <Bar dataKey="value" name="événements" fill={ADM.text2} radius={[0, 4, 4, 0]} barSize={14} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </div>
              <div className="an-card">
                <SectionHead title="Recherches fréquentes" />
                <RankList items={topSearches} />
              </div>
              <div className="an-card">
                <SectionHead title="Pages populaires" />
                <RankList items={topPages} />
              </div>
            </div>
          </div>
        )}

        {/* CONVERSION */}
        {section === "conversion" && isLoaded && (
          <div className="an-stack">
            <div className="an-kpi-grid">
              <KpiCard label="Réservations ouvertes" value={nf(kpi.reserves)} />
              <KpiCard label="Demandes envoyées" value={nf(kpi.payments)} />
              <KpiCard label="Ouvertures → demandes" value={kpi.convRate + " %"} />
              <KpiCard label="Abandons" value={nf(kpi.abandons)} />
            </div>

            <div className="an-card-grid">
              <div className="an-card">
                <SectionHead title="Tunnel de conversion" sub="De la visite à la demande envoyée" />
                <Funnel steps={funnelSteps} />
              </div>
              <div className="an-card">
                <SectionHead title="Carte des actions" sub="Volume par catégorie × type d'événement" />
                <Heatmap events={events} />
              </div>
            </div>
          </div>
        )}

        {/* CONTENU */}
        {section === "content" && isLoaded && (
          <div className="an-stack">
            <div className="an-kpi-grid">
              <KpiCard label="Packages vus" value={nf(kpi.pkgViews)} />
              <KpiCard label="Favoris" value={nf(kpi.favorites)} />
              <KpiCard label="Recherches" value={nf(kpi.searches)} />
              <KpiCard label="Clics CTA" value={nf(kpi.clicks)} />
            </div>

            <div className="an-card-grid">
              <div className="an-card">
                <SectionHead title="Packages les plus vus" />
                <RankList items={topPkgs} />
              </div>
              <div className="an-card">
                <SectionHead title="Recherches les plus fréquentes" />
                <RankList items={topSearches} />
              </div>
              <div className="an-card">
                <SectionHead title="Boutons les plus cliqués" />
                <RankList items={topClicks} />
              </div>
            </div>
          </div>
        )}

        {/* JOURNAL DES ÉVÉNEMENTS */}
        {section === "events" && (
          <div className="an-stack">
            <div className="an-filters-bar">
              <div className="an-search-wrap">
                <Search size={15} className="an-search-icon" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Rechercher dans le label…"
                  aria-label="Rechercher dans le label"
                  className="an-search-input"
                />
              </div>
              <select value={filterEvent} onChange={(e) => setFilterEvent(e.target.value)} className="an-select" aria-label="Type d'événement">
                {eventTypes.map((t) => <option key={t} value={t}>{t === "all" ? "Tous les types" : t}</option>)}
              </select>
              <select value={filterDev} onChange={(e) => setFilterDev(e.target.value)} className="an-select" aria-label="Appareil">
                <option value="all">Tous appareils</option>
                <option value="desktop">Desktop</option>
                <option value="mobile">Mobile</option>
                <option value="tablet">Tablet</option>
              </select>
              {(search || filterEvent !== "all" || filterDev !== "all") && (
                <button
                  type="button"
                  className="an-reset-btn"
                  onClick={() => { setSearch(""); setFilterEvent("all"); setFilterDev("all"); }}
                >
                  <X size={13} /> Réinitialiser
                </button>
              )}
            </div>
            <EventLog
              key={reloadKey}
              rangeIdx={rangeIdx}
              filterEvent={filterEvent}
              filterDevice={filterDev}
              search={debouncedSearch}
              onSessionClick={openSession}
            />
          </div>
        )}

        {/* SESSIONS */}
        {section === "sessions" && (
          activeSession
            ? <SessionDetail sessionId={activeSession} onBack={closeSession} />
            : <SessionList key={reloadKey} rangeIdx={rangeIdx} onSessionClick={openSession} />
        )}
      </div>
    </div>
  );
}

import { useState, useCallback, useEffect, useMemo, useRef } from "react";
import { Link, useSearchParams } from "react-router-dom";
import {
  Search, Plus, Eye, Trash2, X, Send, Code, FileText, Monitor, Tablet, Smartphone,
  Info, CheckCircle, AlertCircle, Copy as CopyIcon, RefreshCw,
  Bold, Italic, Underline, Link2, List, ListOrdered,
  AlignLeft, AlignCenter, AlignRight, Eraser, Type, Inbox,
} from "lucide-react";
import CodeMirror from "@uiw/react-codemirror";
import { html as htmlLang } from "@codemirror/lang-html";
import { useMail } from "../context/MailContext";
import { EMAIL_VARIABLE_GROUPS, EMAIL_VARIABLE_INDEX } from "../services/emailVariables";
import { sendTestEmail } from "../services/emailSender";
import { EMAIL_TRIGGERS, emailSettingsFromPackages } from "../services/emailSettings";
import db, { Collections } from "../services/database";
import { AdminFormSkeleton, AdminListSkeleton } from "../components/skeleton/AdminSkeletons";
// Briques em-* communes (modales, éditeurs HTML, champs) — chargées ici aussi
// pour que la page soit stylée quand on l'ouvre directement.
import "../styles/Analyticsdashboard.css";

// ─── Styles de la page (maquette « emails ») ────────────────────────────────
const EMAIL_CSS = `
.mm-root { padding: 24px 28px 40px; display: flex; flex-direction: column; gap: 18px; background: var(--adm-bg); color: var(--adm-text); font-family: var(--adm-font); min-height: 100%; box-sizing: border-box; }
.mm-root *, .mm-root *::before, .mm-root *::after { box-sizing: border-box; }

.mm-head { display: flex; flex-wrap: wrap; align-items: flex-end; justify-content: space-between; gap: 12px 20px; }
.mm-head > div:first-child { flex: 1 1 420px; min-width: 0; }
.mm-title { margin: 0; font-size: 24px; font-weight: 600; letter-spacing: -0.01em; color: var(--adm-ink); }
.mm-sub { margin: 4px 0 0; font-size: 13.5px; color: var(--adm-text-2); max-width: 720px; }
.mm-head-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }

.mm-search { display: flex; align-items: center; gap: 8px; height: 36px; width: 260px; max-width: 100%; padding: 0 10px; border: 1px solid var(--adm-line); border-radius: var(--adm-radius); background: var(--adm-surface); color: var(--adm-muted); }
.mm-search:focus-within { border-color: var(--adm-line-strong); box-shadow: 0 0 0 3px rgba(24, 24, 27, .08); }
.mm-search input { flex: 1; min-width: 0; border: 0; outline: none; background: transparent; font: inherit; font-size: 13px; color: var(--adm-ink); }
.mm-search button { display: inline-flex; border: 0; background: transparent; color: var(--adm-muted); cursor: pointer; padding: 2px; }

/* Onglets soulignés */
.mm-tabs { display: flex; gap: 4px; border-bottom: 1px solid var(--adm-line); overflow-x: auto; scrollbar-width: none; }
.mm-tabs::-webkit-scrollbar { display: none; }
.mm-tab { height: 38px; padding: 0 12px; border: 0; border-bottom: 2px solid transparent; margin-bottom: -1px; background: transparent; font: inherit; font-size: 13px; font-weight: 500; color: var(--adm-text-2); cursor: pointer; display: flex; align-items: center; gap: 6px; white-space: nowrap; }
.mm-tab:hover { color: var(--adm-ink); }
.mm-tab.active { border-bottom-color: var(--adm-brand); color: var(--adm-ink); font-weight: 600; }
.mm-tab-count { font-family: var(--adm-mono); font-size: 11.5px; color: var(--adm-muted); font-weight: 400; }
.mm-tab:focus-visible { outline: 2px solid var(--adm-brand); outline-offset: -2px; }

/* Liste | éditeur */
.mm-layout { display: flex; flex-wrap: wrap; gap: 16px; align-items: flex-start; }
.mm-list { flex: 1 1 300px; max-width: 360px; display: flex; flex-direction: column; gap: 8px; min-width: 0; }
.mm-editor { flex: 999 1 520px; min-width: 0; border: 1px solid var(--adm-line); border-radius: var(--adm-radius-lg); background: var(--adm-surface); }

.mm-item { display: flex; flex-direction: column; gap: 4px; padding: 12px 14px; border: 1px solid var(--adm-line); border-radius: var(--adm-radius-lg); background: var(--adm-surface); text-align: left; font: inherit; color: var(--adm-ink); cursor: pointer; width: 100%; transition: border-color .15s, background .15s; }
.mm-item:hover { border-color: var(--adm-line-strong); }
.mm-item.active { border-color: var(--adm-brand); background: #fffaf5; }
.mm-item:focus-visible { outline: 2px solid var(--adm-brand); outline-offset: 1px; }
.mm-item-top { display: flex; justify-content: space-between; align-items: center; gap: 8px; }
.mm-item-name { font-size: 13.5px; font-weight: 600; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.mm-item-trigger { font-size: 12.5px; color: var(--adm-text-2); }
.mm-item-meta { font-size: 11.5px; color: var(--adm-muted); }
.mm-list-empty { padding: 28px 16px; border: 1px dashed var(--adm-line-strong); border-radius: var(--adm-radius-lg); text-align: center; font-size: 13px; color: var(--adm-muted); }
.mm-list-empty button { margin-top: 12px; }

.mm-pill { display: inline-flex; align-items: center; height: 20px; padding: 0 7px; border-radius: 999px; font-size: 11.5px; font-weight: 600; white-space: nowrap; flex-shrink: 0; }
.mm-pill.ok { background: var(--adm-success-bg); color: var(--adm-success-fg); }
.mm-pill.muted { background: var(--adm-surface-3); color: var(--adm-text-2); }
.mm-pill.brand { background: var(--adm-brand-soft); color: var(--adm-brand-fg); }

/* Éditeur */
.mm-ed-head { padding: 14px 16px; border-bottom: 1px solid var(--adm-line-soft); display: flex; flex-wrap: wrap; align-items: center; gap: 10px; }
.mm-ed-titles { flex: 1 1 240px; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
.mm-ed-name { width: 100%; height: 30px; margin-left: -6px; padding: 0 6px; border: 1px solid transparent; border-radius: 6px; background: transparent; font: inherit; font-size: 15px; font-weight: 600; color: var(--adm-ink); outline: none; }
.mm-ed-name:hover { border-color: var(--adm-line); }
.mm-ed-name:focus { border-color: var(--adm-line-strong); box-shadow: 0 0 0 3px rgba(24, 24, 27, .08); }
.mm-ed-trigger { margin: 0; font-size: 12px; color: var(--adm-muted); }
.mm-ed-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
body.adm .mm-root .mm-btn-sm { min-height: 32px; padding: 0 12px; font-size: 12.5px; }
.mm-icon-btn { width: 32px; height: 32px; border-radius: var(--adm-radius); border: 1px solid var(--adm-line); background: var(--adm-surface); color: var(--adm-text-2); display: inline-flex; align-items: center; justify-content: center; cursor: pointer; }
.mm-icon-btn:hover { background: var(--adm-surface-2); color: var(--adm-ink); }
.mm-icon-btn.danger:hover { background: var(--adm-danger-bg); color: var(--adm-danger-fg); border-color: var(--adm-danger-line); }
.mm-icon-btn:focus-visible { outline: 2px solid var(--adm-brand); outline-offset: 1px; }

.mm-testbar { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; padding: 10px 16px; border-bottom: 1px solid var(--adm-line-soft); background: var(--adm-surface-2); font-size: 12.5px; color: var(--adm-text-2); }
.mm-testbar .mm-input { width: 240px; max-width: 100%; height: 32px; }

.mm-ed-tabs { padding: 0 16px; }
.mm-ed-body { padding: 16px; display: flex; flex-direction: column; gap: 14px; }

.mm-field { display: flex; flex-direction: column; gap: 5px; min-width: 0; }
.mm-label { font-size: 12.5px; font-weight: 500; color: var(--adm-text-2); }
.mm-help { font-size: 11.5px; color: var(--adm-muted); margin: 0; }
.mm-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 14px; }
.mm-input { width: 100%; height: 36px; padding: 0 10px; border: 1px solid var(--adm-line); border-radius: var(--adm-radius); background: var(--adm-surface); font: inherit; font-size: 13px; color: var(--adm-ink); outline: none; }
.mm-input:focus { border-color: var(--adm-line-strong); box-shadow: 0 0 0 3px rgba(24, 24, 27, .08); }
.mm-input.mono { font-family: var(--adm-mono); font-size: 12px; }

/* Variables : puces mono cliquables */
.mm-vars { display: flex; flex-direction: column; gap: 8px; }
.mm-vars-group { display: grid; grid-template-columns: 112px minmax(0, 1fr); align-items: start; gap: 4px 8px; }
.mm-vars-group-label { font-size: 11.5px; color: var(--adm-muted); line-height: 24px; }
.mm-vars-chips { display: flex; flex-wrap: wrap; gap: 4px; min-width: 0; }
.mm-chip { height: 24px; padding: 0 8px; border: 1px solid var(--adm-line); border-radius: 6px; background: var(--adm-surface-2); font-family: var(--adm-mono); font-size: 11.5px; color: var(--adm-text-2); cursor: pointer; }
.mm-chip:hover { border-color: var(--adm-line-strong); background: var(--adm-surface); color: var(--adm-ink); }
.mm-chip:focus-visible { outline: 2px solid var(--adm-brand); outline-offset: 1px; }
.mm-custom-var { display: flex; gap: 6px; align-items: center; }
.mm-custom-var .mm-input { width: 200px; height: 30px; }

/* Bloc éditeur de contenu (briques em-* existantes, réalignées) */
.mm-root .em-html-tabs { background: transparent; border: 1px solid var(--adm-line); border-radius: 7px; padding: 2px; gap: 2px; }
.mm-root .em-html-tab { height: 26px; padding: 0 9px; border-radius: 5px; font-size: 12px; color: var(--adm-text-2); }
.mm-root .em-html-tab.active { background: var(--adm-primary); color: var(--adm-on-primary); }
.mm-root .em-rich-editor-wrap, .mm-root .em-code-editor, .mm-root .em-split-preview { border: 1px solid var(--adm-line); border-radius: 10px; }
.mm-root .em-rich-editor-wrap:focus-within, .mm-root .em-code-editor:focus-within { border-color: var(--adm-line-strong); box-shadow: 0 0 0 3px rgba(24, 24, 27, .08); }
.mm-root .em-rich-toolbar { background: var(--adm-surface-2); border-bottom-color: var(--adm-line-soft); padding: 6px 8px; }
.mm-root .em-rich-editor { min-height: 320px; max-height: 520px; font-size: 13.5px; color: var(--adm-text); }
.mm-root .em-split-view { grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)); }
.mm-root .em-split-preview-header { text-transform: none; letter-spacing: 0; font-size: 12px; font-weight: 500; }
.mm-root .em-email-meta { border-radius: 10px; line-height: 1.8; overflow-wrap: anywhere; }
.mm-root .em-email-meta-label { color: var(--adm-muted); }
.mm-root .em-var-row { border-radius: 8px; }
.mm-root .em-var-input { border: 1px solid var(--adm-line); border-radius: 8px; height: 34px; }
.mm-root .em-info-box { border-radius: 10px; font-size: 12.5px; padding: 10px 12px; margin-bottom: 0; animation: none; }

/* Envoi automatique */
.mm-auto { display: flex; flex-wrap: wrap; gap: 6px 10px; align-items: center; padding: 10px 12px; border-radius: 10px; background: var(--adm-surface-2); font-size: 12.5px; color: var(--adm-text-2); }
.mm-auto-dot { width: 8px; height: 8px; border-radius: 999px; background: var(--adm-line-strong); flex-shrink: 0; }
.mm-auto-dot.on { background: var(--adm-success); }
.mm-auto a { color: var(--adm-brand-fg); font-weight: 500; margin-left: auto; text-decoration: none; }
.mm-auto a:hover { text-decoration: underline; }

.mm-empty-editor { padding: 60px 20px; text-align: center; color: var(--adm-muted); font-size: 13px; display: flex; flex-direction: column; align-items: center; gap: 10px; }

/* Notification flottante */
.mm-toast { position: fixed; right: 24px; bottom: 24px; z-index: 1000; display: flex; align-items: center; gap: 8px; padding: 10px 14px; border-radius: 10px; background: var(--adm-primary); color: var(--adm-on-primary); font-size: 13px; box-shadow: var(--adm-shadow-lg); max-width: calc(100vw - 48px); }
.mm-toast.error { background: var(--adm-danger-fg); }

@media (max-width: 860px) {
  .mm-root { padding: 18px 16px 32px; }
  .mm-list { max-width: none; }
  .mm-search { width: 100%; }
  .mm-head-actions { width: 100%; }
  .mm-head-actions .mm-search { flex: 1 1 auto; width: auto; }
  .mm-vars-group { grid-template-columns: minmax(0, 1fr); }
  .mm-ed-actions .em-btn-secondary, .mm-testbar .em-btn-secondary, .mm-list-empty .em-btn-secondary { width: auto; }
}
`;

function useInjectStyles() {
  useEffect(() => {
    if (document.getElementById("mm-styles")) return;
    const el = document.createElement("style");
    el.id = "mm-styles";
    el.textContent = EMAIL_CSS;
    document.head.appendChild(el);
  }, []);
}

// ─── Constantes ─────────────────────────────────────────────────────────────
// Catégories proposées à la création, en plus de celles déjà utilisées.
const DEFAULT_CATEGORIES = ["Réservation", "Paiement", "Relance", "Fidélisation", "Interne", "Marketing", "Support"];

const AUDIENCE_LABEL = { client: "Client", admin: "Équipe" };

// Stable reference: @uiw/react-codemirror recreates the editor state whenever
// the `extensions` array identity changes, which would reset the cursor/undo
// history on every render if this were declared inline.
const HTML_CODE_EXTENSIONS = [htmlLang()];

const emptyTemplate = () => ({
  id: "tpl_" + Math.random().toString(36).slice(2, 9),
  name: "",
  category: "Réservation",
  subject: "",
  preheader: "",
  fromName: "Follow Me Travel",
  fromEmail: "hello@followmetravel.ma",
  replyTo: "",
  ccEmails: "",
  bccEmails: "",
  html: `<div style="font-family: 'Segoe UI', sans-serif; max-width: 600px; margin: 0 auto; padding: 32px;">
  <h1 style="color: #1e293b;">Titre du mail</h1>
  <p style="color: #475569;">Bonjour {{client_name}},</p>
  <p style="color: #475569;">Votre contenu ici...</p>
</div>`,
  variables: [],
  tags: [],
  createdAt: new Date().toISOString().slice(0, 10),
  updatedAt: new Date().toISOString().slice(0, 10),
});

// Champs comparés pour détecter des modifications non enregistrées.
const EDITABLE_KEYS = ["name", "category", "subject", "preheader", "fromName", "fromEmail", "replyTo", "ccEmails", "bccEmails", "html", "variables", "tags"];
const snapshot = (tpl) => JSON.stringify(EDITABLE_KEYS.map((k) => tpl?.[k] ?? ""));

// ─── Utilities ──────────────────────────────────────────────────────────────

/**
 * Inserts `text` at the current caret position of an <input>/<textarea>,
 * replacing any selection, then restores focus with the caret right after
 * the inserted text — so clicking a variable chip repeatedly builds up the
 * field instead of always appending at the end or requiring a manual paste.
 */
function insertAtCursor(ref, value, onChange, text) {
  const el = ref.current;
  if (!el) { onChange((value || "") + text); return; }
  const start = el.selectionStart ?? value.length;
  const end = el.selectionEnd ?? value.length;
  const next = value.slice(0, start) + text + value.slice(end);
  onChange(next);
  requestAnimationFrame(() => {
    el.focus();
    const pos = start + text.length;
    el.setSelectionRange(pos, pos);
  });
}

/**
 * Replaces every {{key}} found in `text` — scans the text itself rather than
 * iterating a declared list, so a variable inserted twice (subject *and*
 * body, say) or typed by hand still resolves. Precedence: this template's
 * own override (`variables`) > the catalog's preview value > `[key]` so an
 * unrecognized variable still reads as a placeholder instead of vanishing.
 */
function applyVariables(text, variables) {
  const overrides = new Map((variables || []).map((v) => [v.key, v.default]));
  return String(text || "").replace(/\{\{(\w+)\}\}/g, (match, key) => {
    const override = overrides.get(key);
    if (override) return override;
    const catalogPreview = EMAIL_VARIABLE_INDEX[key]?.preview;
    return catalogPreview || `[${key}]`;
  });
}

/** Distinct {{key}} names found across one or more text fields, in first-seen order. */
function extractVariableKeys(...texts) {
  const seen = new Set();
  const re = /\{\{(\w+)\}\}/g;
  texts.forEach((text) => {
    let m;
    while ((m = re.exec(String(text || "")))) seen.add(m[1]);
  });
  return [...seen];
}

function cloneTemplate(tpl) {
  return {
    ...tpl,
    id: "tpl_" + Math.random().toString(36).slice(2, 9),
    name: tpl.name + " (copie)",
    createdAt: new Date().toISOString().slice(0, 10),
    updatedAt: new Date().toISOString().slice(0, 10),
    variables: tpl.variables.map((v) => ({ ...v })),
    tags: [...tpl.tags],
  };
}

/** Déclencheurs (Paramètres → Notifications) qui utilisent ce template. */
function triggersFor(tpl, settings) {
  if (!tpl?.$id || !settings?.triggers) return [];
  return EMAIL_TRIGGERS
    .filter((t) => settings.triggers[t.key]?.templateId === tpl.$id)
    .map((t) => ({ ...t, enabled: !!settings.triggers[t.key]?.enabled }));
}

function usageStatus(usage) {
  if (usage.some((t) => t.enabled)) return { label: "Actif", tone: "ok" };
  if (usage.length) return { label: "Désactivé", tone: "muted" };
  return { label: "Non relié", tone: "muted" };
}

/**
 * WYSIWYG mode for the HTML field — a contentEditable surface with a
 * formatting toolbar, for admins who'd rather not hand-write markup. Kept
 * deliberately uncontrolled: `initialHtml` only seeds the DOM once on mount
 * (this component is remounted, via the `key="rich"` on its call site,
 * whenever the admin switches back into this tab, which is what picks up
 * edits made meanwhile in the Code tab). If React re-set innerHTML from
 * state on every keystroke instead, the caret would jump on every render.
 */
function RichHtmlEditor({ editorRef, initialHtml, onChange, onFocus }) {
  useEffect(() => {
    if (editorRef.current) editorRef.current.innerHTML = initialHtml || "";
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const exec = (cmd, arg) => {
    editorRef.current?.focus();
    document.execCommand(cmd, false, arg);
    onChange(editorRef.current?.innerHTML || "");
  };

  const insertLink = () => {
    const url = window.prompt("URL du lien :", "https://");
    if (!url) return;
    exec("createLink", url);
  };

  const toolBtn = (cmd, arg, Icon, label) => (
    <button
      type="button"
      className="em-rich-tool"
      title={label}
      aria-label={label}
      onMouseDown={(e) => e.preventDefault()}
      onClick={() => exec(cmd, arg)}
    >
      <Icon size={14} />
    </button>
  );

  const headingBtn = (tag, label) => (
    <button
      key={tag}
      type="button"
      className="em-rich-tool text"
      title={label}
      onMouseDown={(e) => e.preventDefault()}
      onClick={() => exec("formatBlock", tag)}
    >
      {label}
    </button>
  );

  return (
    <div className="em-rich-editor-wrap">
      <div className="em-rich-toolbar">
        {headingBtn("<p>", "P")}
        {headingBtn("<h1>", "H1")}
        {headingBtn("<h2>", "H2")}
        {headingBtn("<h3>", "H3")}
        <span className="em-rich-sep" />
        {toolBtn("bold", null, Bold, "Gras")}
        {toolBtn("italic", null, Italic, "Italique")}
        {toolBtn("underline", null, Underline, "Souligné")}
        <span className="em-rich-sep" />
        <button
          type="button"
          className="em-rich-tool"
          title="Lien"
          aria-label="Lien"
          onMouseDown={(e) => e.preventDefault()}
          onClick={insertLink}
        >
          <Link2 size={14} />
        </button>
        {toolBtn("insertUnorderedList", null, List, "Liste à puces")}
        {toolBtn("insertOrderedList", null, ListOrdered, "Liste numérotée")}
        <span className="em-rich-sep" />
        {toolBtn("justifyLeft", null, AlignLeft, "Aligner à gauche")}
        {toolBtn("justifyCenter", null, AlignCenter, "Centrer")}
        {toolBtn("justifyRight", null, AlignRight, "Aligner à droite")}
        <span className="em-rich-sep" />
        {toolBtn("removeFormat", null, Eraser, "Effacer la mise en forme")}
      </div>
      <div
        ref={editorRef}
        className="em-rich-editor"
        contentEditable
        suppressContentEditableWarning
        onInput={(e) => onChange(e.currentTarget.innerHTML)}
        onFocus={onFocus}
      />
    </div>
  );
}

// ─── Subcomponents ──────────────────────────────────────────────────────────
function Toast({ toast, onClose }) {
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(onClose, 3000);
    return () => clearTimeout(timer);
  }, [toast, onClose]);

  if (!toast) return null;

  const Icon = toast.type === "error" ? AlertCircle : toast.type === "info" ? Info : CheckCircle;

  return (
    <div className={`mm-toast ${toast.type}`} role="status">
      <Icon size={16} />
      <span>{toast.msg}</span>
    </div>
  );
}

// ─── Carte de la liste ──────────────────────────────────────────────────────
function TemplateItem({ tpl, usage, settingsLoaded, active, onSelect }) {
  const status = usageStatus(usage);
  const main = usage.find((t) => t.enabled) || usage[0];
  const audience = [...new Set(usage.map((t) => AUDIENCE_LABEL[t.audience]))].join(" + ");
  return (
    <button type="button" className={`mm-item${active ? " active" : ""}`} onClick={onSelect} aria-pressed={active}>
      <span className="mm-item-top">
        <span className="mm-item-name">{tpl.name || "Sans nom"}</span>
        {settingsLoaded && <span className={`mm-pill ${status.tone}`}>{status.label}</span>}
      </span>
      <span className="mm-item-trigger">
        {main ? main.label + (usage.length > 1 ? ` (+${usage.length - 1})` : "") : settingsLoaded ? "Aucun déclencheur" : "—"}
      </span>
      <span className="mm-item-meta">{[audience, tpl.category].filter(Boolean).join(" · ")}</span>
    </button>
  );
}

// ─── Preview Modal ──────────────────────────────────────────────────────────
function PreviewModal({ tpl, onClose }) {
  const [device, setDevice] = useState("desktop");
  const rendered = applyVariables(tpl.html, tpl.variables);

  const frameWidths = { desktop: "100%", tablet: 600, mobile: 375 };

  return (
    <div className="em-modal-backdrop" onClick={onClose}>
      <div className="em-modal" style={{ maxWidth: 960 }} onClick={(e) => e.stopPropagation()}>
        <div className="em-modal-header">
          <div style={{ flex: 1, minWidth: 0 }}>
            <p style={{ margin: 0, fontWeight: 600, fontSize: 15, color: "var(--adm-ink)" }}>{tpl.name}</p>
            <p style={{ margin: "2px 0 0", fontSize: 12, color: "var(--adm-muted)" }}>Aperçu avec les valeurs d'exemple</p>
          </div>

          <div className="em-device-switcher">
            {[
              { id: "desktop", icon: Monitor, label: "Ordinateur" },
              { id: "tablet", icon: Tablet, label: "Tablette" },
              { id: "mobile", icon: Smartphone, label: "Mobile" },
            ].map(({ id, icon: Icon, label }) => (
              <button
                key={id}
                className={`em-device-btn ${device === id ? "active" : ""}`}
                onClick={() => setDevice(id)}
              >
                <Icon size={14} />
                <span>{label}</span>
              </button>
            ))}
          </div>

          <button className="em-modal-close" onClick={onClose} aria-label="Fermer">
            <X size={18} />
          </button>
        </div>

        <div className="em-email-client">
          <div className="em-email-meta">
            <div className="em-email-meta-row">
              <span className="em-email-meta-label">De :</span>
              <span>{tpl.fromName} &lt;{tpl.fromEmail}&gt;</span>
            </div>
            <div className="em-email-meta-row">
              <span className="em-email-meta-label">Répondre à :</span>
              <span>{tpl.replyTo || tpl.fromEmail}</span>
            </div>
            {tpl.ccEmails && (
              <div className="em-email-meta-row">
                <span className="em-email-meta-label">CC :</span>
                <span>{tpl.ccEmails}</span>
              </div>
            )}
            <div className="em-email-meta-row em-email-meta-divider">
              <span className="em-email-meta-label">Objet :</span>
              <span className="em-email-subject">{applyVariables(tpl.subject, tpl.variables)}</span>
            </div>
            {tpl.preheader && (
              <div className="em-email-meta-row">
                <span className="em-email-meta-label">Préheader :</span>
                <span className="em-email-preheader">{applyVariables(tpl.preheader, tpl.variables)}</span>
              </div>
            )}
          </div>
        </div>

        <div className="em-preview-frame-wrap">
          <div className="em-preview-frame" style={{ width: frameWidths[device], maxWidth: "100%" }}>
            <iframe
              srcDoc={`<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"/></head><body style="margin:0;padding:0;">${rendered}</body></html>`}
              style={{ width: "100%", minHeight: 520, border: "none", display: "block" }}
              title="Aperçu de l'email"
              onLoad={(e) => {
                try {
                  const h = e.target.contentDocument?.documentElement?.scrollHeight;
                  if (h) e.target.style.height = h + "px";
                } catch {
                  // cross-origin iframe, can't measure content height
                }
              }}
            />
          </div>
        </div>
      </div>
    </div>
  );
}

// ─── Éditeur (panneau de droite) ────────────────────────────────────────────
function TemplateEditor({
  tpl: initialTpl, usage, settingsLoaded, adminEmails, categories, loading, isDraft,
  onSave, onCancelDraft, onPreview, onDuplicate, onDelete, onDirtyChange, showToast,
}) {
  const [tpl, setTpl] = useState(() => ({
    ...initialTpl,
    variables: initialTpl.variables.map((v) => ({ ...v })),
    tags: [...initialTpl.tags],
  }));
  const [tab, setTab] = useState("content");
  // "rich" = WYSIWYG contentEditable (the easy path for non-technical admins),
  // "code" = raw HTML in CodeMirror, "split" = code + live preview side by side.
  const [htmlTab, setHtmlTab] = useState("rich");
  const [customVarKey, setCustomVarKey] = useState("");
  const [testOpen, setTestOpen] = useState(false);
  const [testEmail, setTestEmail] = useState("");
  const [testSending, setTestSending] = useState(false);

  // Which field a variable chip inserts into — whichever of subject/
  // preheader/html the admin last focused, defaulting to the HTML body.
  const [activeField, setActiveField] = useState("html");
  const subjectRef = useRef(null);
  const preheaderRef = useRef(null);
  // Holds the CodeMirror EditorView instance (not a DOM node — the HTML
  // field is a real code editor now, which has its own selection API).
  const htmlViewRef = useRef(null);
  // Holds the contentEditable DOM node for the WYSIWYG "rich" mode.
  const richEditorRef = useRef(null);
  const fieldRefs = { subject: subjectRef, preheader: preheaderRef };

  // Signale au parent s'il reste des modifications non enregistrées
  // (confirmation avant de changer de template).
  const dirty = snapshot(tpl) !== snapshot(initialTpl);
  useEffect(() => { onDirtyChange?.(dirty); }, [dirty, onDirtyChange]);

  const set = (field, value) => setTpl((t) => ({ ...t, [field]: value }));

  // Inserting is the only way variables get into a template now — a chip is
  // never "used up", so the same {{key}} can go into the subject and the
  // body (or twice in the body) just by clicking it again in each field.
  const insertVariable = (key) => {
    const text = `{{${key}}}`;
    if (activeField === "html" && htmlTab === "rich") {
      const el = richEditorRef.current;
      if (!el) { set("html", (tpl.html || "") + text); return; }
      el.focus();
      document.execCommand("insertText", false, text);
      set("html", el.innerHTML);
      return;
    }
    if (activeField === "html") {
      const view = htmlViewRef.current;
      if (!view) { set("html", (tpl.html || "") + text); return; }
      const { from, to } = view.state.selection.main;
      view.dispatch({ changes: { from, to, insert: text }, selection: { anchor: from + text.length } });
      view.focus();
      return;
    }
    insertAtCursor(fieldRefs[activeField], tpl[activeField] || "", (v) => set(activeField, v), text);
  };

  const insertCustomVariable = () => {
    const key = customVarKey.trim().replace(/\s+/g, "_");
    if (!key) return;
    insertVariable(key);
    setCustomVarKey("");
  };

  // Which {{key}}s actually appear in this template right now — the
  // Variables tab lists these, not a manually-curated array. Removing a
  // variable means deleting its {{...}} from the content, not "un-adding"
  // it from a list.
  const usedKeys = useMemo(
    () => extractVariableKeys(tpl.subject, tpl.preheader, tpl.html),
    [tpl.subject, tpl.preheader, tpl.html]
  );

  /** Preview override for one variable — falls back to the catalog's preview value. */
  const varDefault = (key) => tpl.variables.find((v) => v.key === key)?.default ?? EMAIL_VARIABLE_INDEX[key]?.preview ?? "";

  const setVarDefault = (key, val) =>
    setTpl((t) => {
      const exists = t.variables.some((v) => v.key === key);
      return {
        ...t,
        variables: exists
          ? t.variables.map((v) => (v.key === key ? { ...v, default: val } : v))
          : [...t.variables, { key, default: val }],
      };
    });

  const rendered = applyVariables(tpl.html, tpl.variables);

  const handleSendTest = async () => {
    if (!testEmail.trim()) return;
    setTestSending(true);
    try {
      await sendTestEmail(tpl.$id, testEmail.trim());
      showToast?.(`Test envoyé à ${testEmail.trim()}`);
    } catch (err) {
      showToast?.(err?.message || "Échec de l'envoi du test", "error");
    } finally {
      setTestSending(false);
    }
  };

  const tabs = [
    { id: "content", label: "Contenu" },
    { id: "reply", label: "Envoi" },
    { id: "variables", label: "Variables", count: usedKeys.length },
    { id: "preview", label: "Aperçu" },
  ];

  const target = activeField === "subject" ? "l'objet" : activeField === "preheader" ? "le préheader" : "le contenu";
  const main = usage.find((t) => t.enabled) || usage[0];
  const enabled = usage.filter((t) => t.enabled);
  const categoryOptions = [...new Set([tpl.category, ...categories].filter(Boolean))];

  return (
    <section className="mm-editor" aria-label="Éditeur de template">
      <div className="mm-ed-head">
        <div className="mm-ed-titles">
          <input
            className="mm-ed-name"
            value={tpl.name}
            onChange={(e) => set("name", e.target.value)}
            placeholder="Nom du template"
            aria-label="Nom du template"
          />
          <p className="mm-ed-trigger">
            {isDraft
              ? "Nouveau template — à relier ensuite à un événement dans Paramètres › Notifications"
              : main
                ? main.hint
                : settingsLoaded ? "Aucun événement n'utilise ce template pour l'instant." : " "}
          </p>
        </div>
        <div className="mm-ed-actions">
          <button className="em-btn-secondary mm-btn-sm" onClick={() => onPreview(tpl)}>
            <Eye size={14} /> Aperçu
          </button>
          <button
            className="em-btn-secondary mm-btn-sm"
            onClick={() => setTestOpen((o) => !o)}
            aria-expanded={testOpen}
            disabled={!tpl.$id}
            title={tpl.$id ? "Envoyer la version enregistrée à une adresse" : "Enregistrez ce template pour pouvoir envoyer un test"}
          >
            <Send size={14} /> Envoyer un test
          </button>
          <button className="em-primary-btn mm-btn-sm" onClick={() => onSave(tpl)} disabled={loading}>
            {loading ? (
              <>
                <RefreshCw size={14} style={{ animation: "emSpin 1s linear infinite" }} />
                Enregistrement…
              </>
            ) : "Enregistrer"}
          </button>
          {isDraft ? (
            <button className="mm-icon-btn" onClick={onCancelDraft} title="Abandonner ce brouillon" aria-label="Abandonner ce brouillon">
              <X size={15} />
            </button>
          ) : (
            <>
              <button className="mm-icon-btn" onClick={() => onDuplicate(initialTpl)} title="Dupliquer" aria-label="Dupliquer">
                <CopyIcon size={15} />
              </button>
              <button className="mm-icon-btn danger" onClick={() => onDelete(initialTpl)} title="Supprimer" aria-label="Supprimer">
                <Trash2 size={15} />
              </button>
            </>
          )}
        </div>
      </div>

      {testOpen && tpl.$id && (
        <div className="mm-testbar">
          <span>Envoyer la version enregistrée à :</span>
          <input
            className="mm-input"
            type="email"
            placeholder="vous@followmetravel.ma"
            value={testEmail}
            onChange={(e) => setTestEmail(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter") handleSendTest(); }}
            aria-label="Adresse du test"
          />
          <button className="em-btn-secondary mm-btn-sm" onClick={handleSendTest} disabled={testSending || !testEmail.trim()}>
            {testSending ? "Envoi…" : "Envoyer"}
          </button>
          {dirty && <span className="mm-help">Les modifications non enregistrées ne sont pas incluses.</span>}
        </div>
      )}

      <div className="mm-tabs mm-ed-tabs" role="tablist">
        {tabs.map(({ id, label, count }) => (
          <button
            key={id}
            role="tab"
            aria-selected={tab === id}
            className={`mm-tab ${tab === id ? "active" : ""}`}
            onClick={() => setTab(id)}
          >
            {label}
            {count !== undefined && <span className="mm-tab-count">{count}</span>}
          </button>
        ))}
      </div>

      <div className="mm-ed-body">
        {/* Onglet : contenu */}
        {tab === "content" && (
          <>
            <label className="mm-field">
              <span className="mm-label">Objet</span>
              <input
                ref={subjectRef}
                className="mm-input"
                value={tpl.subject}
                onChange={(e) => set("subject", e.target.value)}
                onFocus={() => setActiveField("subject")}
                placeholder="Objet de votre email…"
              />
            </label>
            <label className="mm-field">
              <span className="mm-label">Préheader</span>
              <input
                ref={preheaderRef}
                className="mm-input"
                value={tpl.preheader}
                onChange={(e) => set("preheader", e.target.value)}
                onFocus={() => setActiveField("preheader")}
                placeholder="Texte affiché après l'objet dans la boîte de réception"
              />
            </label>

            <div className="mm-field">
              <span className="mm-label">Variables — cliquez pour insérer dans {target}</span>
              <div className="mm-vars">
                {EMAIL_VARIABLE_GROUPS.map((group) => (
                  <div key={group.label} className="mm-vars-group">
                    <span className="mm-vars-group-label">{group.label}</span>
                    <span className="mm-vars-chips">
                      {group.variables.map((v) => (
                        <button
                          key={v.key}
                          type="button"
                          className="mm-chip"
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => insertVariable(v.key)}
                          title={v.description}
                        >
                          {`{{${v.key}}}`}
                        </button>
                      ))}
                    </span>
                  </div>
                ))}
                <div className="mm-vars-group">
                  <span className="mm-vars-group-label">Personnalisée</span>
                  <span className="mm-custom-var">
                    <input
                      className="mm-input mono"
                      value={customVarKey}
                      onChange={(e) => setCustomVarKey(e.target.value)}
                      onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); insertCustomVariable(); } }}
                      placeholder="nom_variable"
                      aria-label="Variable personnalisée"
                    />
                    <button
                      type="button"
                      className="mm-icon-btn"
                      style={{ width: 30, height: 30 }}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={insertCustomVariable}
                      title="Insérer"
                      aria-label="Insérer la variable"
                    >
                      <Plus size={14} />
                    </button>
                  </span>
                </div>
              </div>
            </div>

            <div className="mm-field">
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, flexWrap: "wrap" }}>
                <span className="mm-label">Contenu</span>
                <div className="em-html-tabs">
                  <button className={`em-html-tab ${htmlTab === "rich" ? "active" : ""}`} onClick={() => setHtmlTab("rich")}>
                    <Type size={12} /> Texte
                  </button>
                  <button className={`em-html-tab ${htmlTab === "code" ? "active" : ""}`} onClick={() => setHtmlTab("code")}>
                    <Code size={12} /> HTML
                  </button>
                  <button className={`em-html-tab ${htmlTab === "split" ? "active" : ""}`} onClick={() => setHtmlTab("split")}>
                    <FileText size={12} /> HTML + aperçu
                  </button>
                </div>
              </div>

              {htmlTab === "rich" ? (
                <RichHtmlEditor
                  key="rich"
                  editorRef={richEditorRef}
                  initialHtml={tpl.html}
                  onChange={(value) => set("html", value)}
                  onFocus={() => setActiveField("html")}
                />
              ) : htmlTab === "code" ? (
                <div className="em-code-editor" onFocus={() => setActiveField("html")}>
                  <CodeMirror
                    value={tpl.html}
                    height="400px"
                    extensions={HTML_CODE_EXTENSIONS}
                    onChange={(value) => set("html", value)}
                    onCreateEditor={(view) => { htmlViewRef.current = view; }}
                  />
                </div>
              ) : (
                <div className="em-split-view">
                  <div className="em-code-editor" onFocus={() => setActiveField("html")}>
                    <CodeMirror
                      value={tpl.html}
                      height="440px"
                      extensions={HTML_CODE_EXTENSIONS}
                      onChange={(value) => set("html", value)}
                      onCreateEditor={(view) => { htmlViewRef.current = view; }}
                    />
                  </div>
                  <div className="em-split-preview">
                    <div className="em-split-preview-header">Aperçu en direct</div>
                    <iframe
                      srcDoc={`<!DOCTYPE html><html><head><meta charset="utf-8"/></head><body style="margin:0;padding:0;">${rendered}</body></html>`}
                      style={{ width: "100%", height: 410, border: "none", display: "block" }}
                      title="Aperçu en direct"
                    />
                  </div>
                </div>
              )}
            </div>
          </>
        )}

        {/* Onglet : informations d'envoi */}
        {tab === "reply" && (
          <>
            <p className="mm-help" style={{ fontSize: 12.5 }}>
              Ces informations définissent comment l'email apparaît dans la messagerie du destinataire.
            </p>
            <div className="mm-grid">
              <label className="mm-field">
                <span className="mm-label">Catégorie</span>
                <select className="mm-input" value={tpl.category} onChange={(e) => set("category", e.target.value)}>
                  {categoryOptions.map((c) => <option key={c}>{c}</option>)}
                </select>
              </label>
              <label className="mm-field">
                <span className="mm-label">Tags</span>
                <input
                  className="mm-input"
                  value={tpl.tags.join(", ")}
                  onChange={(e) => set("tags", e.target.value.split(",").map((t) => t.trim()).filter(Boolean))}
                  placeholder="newsletter, promo, onboarding"
                />
                <span className="mm-help">Séparés par des virgules.</span>
              </label>
              <label className="mm-field">
                <span className="mm-label">Nom de l'expéditeur</span>
                <input className="mm-input" value={tpl.fromName} onChange={(e) => set("fromName", e.target.value)} placeholder="Follow Me Travel" />
              </label>
              <label className="mm-field">
                <span className="mm-label">Adresse d'envoi</span>
                <input className="mm-input" type="email" value={tpl.fromEmail} onChange={(e) => set("fromEmail", e.target.value)} placeholder="hello@votredomaine.com" />
              </label>
              <label className="mm-field">
                <span className="mm-label">Répondre à (Reply-To)</span>
                <input className="mm-input" type="email" value={tpl.replyTo} onChange={(e) => set("replyTo", e.target.value)} placeholder="support@votredomaine.com" />
                <span className="mm-help">Vide : l'adresse d'envoi.</span>
              </label>
              <label className="mm-field">
                <span className="mm-label">CC</span>
                <input className="mm-input" value={tpl.ccEmails} onChange={(e) => set("ccEmails", e.target.value)} placeholder="cc1@example.com, cc2@example.com" />
                <span className="mm-help">Séparés par des virgules.</span>
              </label>
              <label className="mm-field">
                <span className="mm-label">BCC (copie cachée)</span>
                <input className="mm-input" value={tpl.bccEmails} onChange={(e) => set("bccEmails", e.target.value)} placeholder="archive@votredomaine.com" />
                <span className="mm-help">Séparés par des virgules.</span>
              </label>
            </div>
          </>
        )}

        {/* Onglet : variables utilisées */}
        {tab === "variables" && (
          <>
            <div className="em-info-box green">
              <Code size={15} style={{ flexShrink: 0, marginTop: 1 }} />
              <span>
                Liste construite à partir des <code>{"{{variables}}"}</code> présentes dans l'objet, le préheader et
                le contenu (onglet Contenu, où se trouve le catalogue). Définissez ici la valeur d'exemple utilisée pour l'aperçu.
              </span>
            </div>

            {usedKeys.length === 0 ? (
              <p className="mm-help" style={{ fontSize: 12.5 }}>
                Aucune variable dans ce template. Dans l'onglet Contenu, cliquez sur une variable pour l'insérer.
              </p>
            ) : (
              <div className="mm-field">
                <div className="mm-grid" style={{ gap: 10 }}>
                  <span className="mm-label">Variable</span>
                  <span className="mm-label">Valeur d'exemple</span>
                </div>
                {usedKeys.map((key) => (
                  <div key={key} className="em-var-row" title={EMAIL_VARIABLE_INDEX[key]?.description}>
                    <span className="em-var-input mono" style={{ display: "flex", alignItems: "center" }}>
                      {`{{${key}}}`}
                    </span>
                    <input
                      className="em-var-input"
                      value={varDefault(key)}
                      onChange={(e) => setVarDefault(key, e.target.value)}
                      placeholder="Valeur exemple"
                      aria-label={`Valeur d'exemple de ${key}`}
                    />
                  </div>
                ))}
              </div>
            )}
          </>
        )}

        {/* Onglet : aperçu */}
        {tab === "preview" && (
          <>
            <div className="em-email-meta">
              <div className="em-email-meta-row">
                <span className="em-email-meta-label">De :</span>
                <span>{tpl.fromName} &lt;{tpl.fromEmail}&gt;</span>
              </div>
              <div className="em-email-meta-row">
                <span className="em-email-meta-label">Répondre à :</span>
                <span>{tpl.replyTo || tpl.fromEmail}</span>
              </div>
              {tpl.ccEmails && (
                <div className="em-email-meta-row">
                  <span className="em-email-meta-label">CC :</span>
                  <span>{tpl.ccEmails}</span>
                </div>
              )}
              <div className="em-email-meta-row em-email-meta-divider">
                <span className="em-email-meta-label">Objet :</span>
                <span className="em-email-subject">{applyVariables(tpl.subject, tpl.variables)}</span>
              </div>
            </div>

            <iframe
              srcDoc={`<!DOCTYPE html><html><head><meta charset="utf-8"/></head><body style="margin:0;padding:0;">${rendered}</body></html>`}
              style={{ width: "100%", minHeight: 480, border: "1px solid var(--adm-line)", borderRadius: 10, display: "block" }}
              title="Aperçu complet"
              onLoad={(e) => {
                try {
                  const h = e.target.contentDocument?.documentElement?.scrollHeight;
                  if (h) e.target.style.height = h + "px";
                } catch {
                  // cross-origin iframe, can't measure content height
                }
              }}
            />
          </>
        )}

        {/* Envoi automatique : réglé dans Paramètres → Notifications (lecture seule ici) */}
        {!isDraft && settingsLoaded && (
          <div className="mm-auto">
            <span className={`mm-auto-dot${enabled.length ? " on" : ""}`} aria-hidden="true" />
            <span>
              {enabled.length
                ? <>Envoi automatique activé · {enabled.map((t) => `${t.label} (${AUDIENCE_LABEL[t.audience]})`).join(", ")}</>
                : usage.length
                  ? <>Envoi automatique désactivé · {usage.map((t) => t.label).join(", ")}</>
                  : "Aucun envoi automatique"}
              {enabled.some((t) => t.audience === "admin") && adminEmails ? ` · destinataires agence : ${adminEmails}` : ""}
            </span>
            <Link to="/console/envois-email">Gérer dans Console › Envois d'e-mails</Link>
          </div>
        )}
      </div>
    </section>
  );
}

// ─── Delete Confirm ─────────────────────────────────────────────────────────
function DeleteConfirm({ tpl, onClose, onConfirm }) {
  return (
    <div className="em-modal-backdrop" onClick={onClose}>
      <div className="em-confirm" onClick={(e) => e.stopPropagation()}>
        <div className="em-confirm-icon">
          <Trash2 size={22} />
        </div>
        <p className="em-confirm-title">Supprimer ce template ?</p>
        <p className="em-confirm-text">
          <strong>« {tpl.name} »</strong> sera supprimé définitivement. Cette action est irréversible.
        </p>
        <div className="em-confirm-actions">
          <button className="em-btn-secondary" onClick={onClose}>Annuler</button>
          <button className="em-btn-danger" onClick={onConfirm}>Supprimer</button>
        </div>
      </div>
    </div>
  );
}

// ─── Main Component ─────────────────────────────────────────────────────────
export default function EmailManager() {
  useInjectStyles();
  const {
    loading,
    findTemplates,
    createTemplate,
    updateTemplate,
    deleteTemplate,
    Query,
  } = useMail();

  const [templates, setTemplates] = useState([]);
  const [loaded, setLoaded] = useState(false);
  const [search, setSearch] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("Tous");
  // Choix explicite dans la liste ; sinon le template de ?trigger= (lien
  // « Template … » de la page Relances), sinon le premier de la liste.
  const [pickedId, setSelectedId] = useState(null);
  const [searchParams] = useSearchParams();
  const requestedTrigger = searchParams.get("trigger");
  const [draft, setDraft] = useState(null);
  const [previewing, setPreviewing] = useState(null);
  const [deleting, setDeleting] = useState(null);
  const [toast, setToast] = useState(null);
  const [saving, setSaving] = useState(false);
  // Réglages des notifications (Paramètres → Notifications) : quel template
  // part sur quel événement. Lus seulement, pour l'état « Actif » des cartes.
  const [settings, setSettings] = useState(null);
  const [settingsLoaded, setSettingsLoaded] = useState(false);
  const dirtyRef = useRef(false);
  const onDirtyChange = useCallback((d) => { dirtyRef.current = d; }, []);

  // Load templates from database
  const fetchTemplates = useCallback(async () => {
    const result = await findTemplates([Query.orderDesc("$updatedAt")]);
    return (result.documents || []).map((doc) => ({
      ...doc,
      variables: typeof doc.variables === "string" ? JSON.parse(doc.variables || "[]") : (doc.variables || []),
      tags: typeof doc.tags === "string" ? JSON.parse(doc.tags || "[]") : (doc.tags || []),
    }));
  }, [findTemplates, Query]);

  const applyTemplates = useCallback((parsed) => {
    setTemplates(parsed);
    setSelectedId((prev) => (prev && parsed.some((t) => t.$id === prev) ? prev : null));
  }, []);

  const loadFailed = useCallback((err) => {
    console.error(err);
    setToast({ msg: "Erreur de chargement des templates", type: "error" });
  }, []);

  const loadTemplates = useCallback(async () => {
    try {
      applyTemplates(await fetchTemplates());
    } catch (err) {
      loadFailed(err);
    } finally {
      setLoaded(true);
    }
  }, [fetchTemplates, applyTemplates, loadFailed]);

  // Chargement initial : mises à jour dans les callbacks de la promesse, pas dans le corps de l'effet.
  useEffect(() => {
    let alive = true;
    fetchTemplates()
      .then((parsed) => { if (alive) applyTemplates(parsed); })
      .catch((err) => { if (alive) loadFailed(err); })
      .finally(() => { if (alive) setLoaded(true); });
    return () => { alive = false; };
  }, [fetchTemplates, applyTemplates, loadFailed]);

  useEffect(() => {
    let cancelled = false;
    db.listAll(Collections.PRODUCTS)
      .then((res) => { if (!cancelled) setSettings(emailSettingsFromPackages(res.documents ?? res)); })
      .catch((err) => console.error(err))
      .finally(() => { if (!cancelled) setSettingsLoaded(true); });
    return () => { cancelled = true; };
  }, []);

  const showToast = useCallback((msg, type = "success") => {
    setToast({ msg, type });
  }, []);

  // Catégories réellement utilisées, de la plus fréquente à la moins fréquente.
  const categoryCounts = useMemo(() => {
    const counts = new Map();
    templates.forEach((t) => { if (t.category) counts.set(t.category, (counts.get(t.category) || 0) + 1); });
    return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "fr"));
  }, [templates]);
  const categoryOptions = useMemo(
    () => [...new Set([...categoryCounts.map(([c]) => c), ...DEFAULT_CATEGORIES])],
    [categoryCounts]
  );

  const filtered = useMemo(() => {
    const q = search.toLowerCase();
    return templates.filter((t) => {
      const matchSearch =
        !q ||
        (t.name || "").toLowerCase().includes(q) ||
        (t.subject || "").toLowerCase().includes(q) ||
        t.tags.some((tag) => tag.toLowerCase().includes(q));
      const matchCat = categoryFilter === "Tous" || t.category === categoryFilter;
      return matchSearch && matchCat;
    });
  }, [templates, search, categoryFilter]);

  // Template réglé pour ce déclencheur, sinon son modèle par défaut (champ `trigger`, ex. site_launch).
  const requestedId = requestedTrigger
    ? settings?.triggers?.[requestedTrigger]?.templateId || templates.find((t) => t.trigger === requestedTrigger)?.$id || null
    : null;
  const selectedId =
    pickedId ??
    (requestedId && templates.some((t) => t.$id === requestedId) ? requestedId : null) ??
    templates[0]?.$id ??
    null;
  const selected = draft || templates.find((t) => t.$id === selectedId) || null;

  /** Change de template (ou de brouillon) après confirmation s'il reste des modifications. */
  const confirmLeave = () =>
    !dirtyRef.current || window.confirm("Des modifications ne sont pas enregistrées. Les abandonner ?");

  const select = (tpl) => {
    if (!draft && tpl.$id === selectedId) return;
    if (!confirmLeave()) return;
    dirtyRef.current = false;
    setDraft(null);
    setSelectedId(tpl.$id);
  };

  const startDraft = () => {
    if (!confirmLeave()) return;
    dirtyRef.current = false;
    setDraft(emptyTemplate());
  };

  const cancelDraft = () => {
    if (!confirmLeave()) return;
    dirtyRef.current = false;
    setDraft(null);
  };

  const handleSave = async (tpl) => {
    setSaving(true);
    try {
      // Mise à jour du template édité (par son $id) ; sans $id, c'est un nouveau.
      const exists = tpl.$id ? templates.find((t) => t.$id === tpl.$id) : null;
      const payload = {
        ...tpl,
        updatedAt: new Date().toISOString().slice(0, 10),
      };

      if (exists) {
        await updateTemplate(exists.$id, payload);
        showToast(`Template « ${tpl.name} » mis à jour`);
      } else {
        const created = await createTemplate({
          ...payload,
          createdAt: new Date().toISOString().slice(0, 10),
        });
        showToast(`Template « ${tpl.name} » créé`);
        if (created?.$id) setSelectedId(created.$id);
        setDraft(null);
      }
      dirtyRef.current = false;
      await loadTemplates();
    } catch {
      showToast("Erreur lors de la sauvegarde", "error");
    } finally {
      setSaving(false);
    }
  };

  const handleDuplicate = async (tpl) => {
    if (!confirmLeave()) return;
    try {
      const cloned = cloneTemplate(tpl);
      const created = await createTemplate({
        ...cloned,
        createdAt: new Date().toISOString().slice(0, 10),
        updatedAt: new Date().toISOString().slice(0, 10),
      });
      showToast(`Template dupliqué : « ${cloned.name} »`, "info");
      dirtyRef.current = false;
      if (created?.$id) setSelectedId(created.$id);
      await loadTemplates();
    } catch {
      showToast("Erreur lors de la duplication", "error");
    }
  };

  const handleDelete = async () => {
    try {
      await deleteTemplate(deleting.$id);
      showToast(`Template « ${deleting.name} » supprimé`, "error");
      if (deleting.$id === selectedId) {
        dirtyRef.current = false;
        setSelectedId(null);
      }
      setDeleting(null);
      await loadTemplates();
    } catch {
      showToast("Erreur lors de la suppression", "error");
    }
  };

  const tabs = [["Tous", templates.length], ...categoryCounts];

  return (
    <div className="mm-root">
      <Toast toast={toast} onClose={() => setToast(null)} />

      <header className="mm-head">
        <div>
          <h1 className="mm-title">Modèles d'e-mails</h1>
          <p className="mm-sub">
            Emails envoyés automatiquement aux clients et à l'équipe. Chaque envoi client arrive aussi dans sa boîte de réception.
          </p>
        </div>
        <div className="mm-head-actions">
          <div className="mm-search">
            <Search size={15} />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Template, objet, tag…"
              aria-label="Rechercher un template"
            />
            {search && (
              <button onClick={() => setSearch("")} aria-label="Effacer la recherche">
                <X size={14} />
              </button>
            )}
          </div>
          <button className="em-primary-btn" onClick={startDraft}>
            <Plus size={15} /> Nouveau template
          </button>
        </div>
      </header>

      <div className="mm-tabs" role="tablist" aria-label="Catégories">
        {tabs.map(([c, n]) => (
          <button
            key={c}
            role="tab"
            aria-selected={categoryFilter === c}
            className={`mm-tab ${categoryFilter === c ? "active" : ""}`}
            onClick={() => setCategoryFilter(c)}
          >
            {c}
            <span className="mm-tab-count">{n}</span>
          </button>
        ))}
      </div>

      <div className="mm-layout">
        <div className="mm-list">
          {draft && (
            <button type="button" className="mm-item active" aria-pressed="true">
              <span className="mm-item-top">
                <span className="mm-item-name">{draft.name || "Nouveau template"}</span>
                <span className="mm-pill brand">Brouillon</span>
              </span>
              <span className="mm-item-meta">Non enregistré</span>
            </button>
          )}
          {!loaded && loading ? (
            <AdminListSkeleton label="Chargement des templates…" rows={6} avatar={false} />
          ) : filtered.length === 0 ? (
            <div className="mm-list-empty">
              {search || categoryFilter !== "Tous" ? "Aucun template pour ces critères." : "Aucun template pour l'instant."}
              {!search && categoryFilter === "Tous" && !draft && (
                <div>
                  <button className="em-btn-secondary" onClick={startDraft}><Plus size={14} /> Créer un template</button>
                </div>
              )}
            </div>
          ) : (
            filtered.map((tpl) => (
              <TemplateItem
                key={tpl.$id}
                tpl={tpl}
                usage={triggersFor(tpl, settings)}
                settingsLoaded={settingsLoaded}
                active={!draft && tpl.$id === selectedId}
                onSelect={() => select(tpl)}
              />
            ))
          )}
        </div>

        {selected ? (
          <TemplateEditor
            key={draft ? draft.id : selected.$id}
            tpl={selected}
            usage={triggersFor(selected, settings)}
            settingsLoaded={settingsLoaded}
            adminEmails={settings?.adminEmails || ""}
            categories={categoryOptions}
            loading={saving}
            isDraft={!!draft}
            onSave={handleSave}
            onCancelDraft={cancelDraft}
            onPreview={setPreviewing}
            onDuplicate={handleDuplicate}
            onDelete={setDeleting}
            onDirtyChange={onDirtyChange}
            showToast={showToast}
          />
        ) : (
          <section className="mm-editor">
            {loaded ? (
              <div className="mm-empty-editor">
                <Inbox size={28} strokeWidth={1.6} />
                Sélectionnez un template à gauche, ou créez-en un.
              </div>
            ) : (
              <div style={{ padding: 20 }}><AdminFormSkeleton label="Chargement du template…" sections={1} fields={4} /></div>
            )}
          </section>
        )}
      </div>

      {/* Modals */}
      {previewing && (
        <PreviewModal
          tpl={previewing}
          onClose={() => setPreviewing(null)}
        />
      )}
      {deleting && (
        <DeleteConfirm
          tpl={deleting}
          onClose={() => setDeleting(null)}
          onConfirm={handleDelete}
        />
      )}
    </div>
  );
}

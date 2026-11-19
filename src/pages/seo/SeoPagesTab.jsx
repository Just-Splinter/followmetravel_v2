import { useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { ExternalLink, FileSearch, Plus, RotateCcw, Trash2, X } from "lucide-react";
import { Badge, Card, Check, Chips, Empty, ErrorNote, Kpis, Loading, SearchField } from "../../components/ops/OpsUI";
import { SITE_URL } from "../../marketing/seo";
import { dateFr } from "../../services/opsFormat";
import {
  FIELD_LABELS,
  TYPE_LABELS,
  changedFields,
  fieldPathLabel,
  fullTitleOf,
  getFieldPath,
  getSeoAdminPages,
  insertToken,
  isUnavailable,
  normalizeField,
  overridePayload,
  previewText,
  resetSeoPage,
  saveSeoPage,
  setFieldPath,
  toForm,
  variableValues,
  worstLevel,
} from "../../services/seoAdmin";
import { Counter, GooglePreview, Unavailable, VariablesHelp } from "./SeoShared";

const TYPE_PLURALS = { static: "Pages fixes", destination: "Destinations", package: "Voyages" };

const LEVEL = {
  error: { cls: "danger", label: "À corriger" },
  warn: { cls: "warn", label: "À vérifier" },
  ok: { cls: "ok", label: "OK" },
};

function ChecksBadge({ checks }) {
  const level = worstLevel(checks);
  const n = (checks || []).filter((c) => c.level === level).length;
  const meta = LEVEL[level];
  const title = (checks || []).filter((c) => c.level !== "ok").map((c) => `• ${c.message}`).join("\n");
  return <Badge cls={meta.cls} title={title || undefined}>{level === "ok" ? meta.label : `${meta.label} · ${n}`}</Badge>;
}

/* ─── Panneau latéral d'édition ─────────────────────────────────────────── */
function Field({ label, field, form, defaults, onReset, counter, children, hint }) {
  // Valeur vide = valeur par défaut (contrat SEO) : « Personnalisé » seulement si renseignée et différente.
  const value = field ? normalizeField(field, form[field]) : null;
  const empty = value === "" || (Array.isArray(value) && !value.length);
  const custom = !!field && field !== "noindex" && !empty && JSON.stringify(value) !== JSON.stringify(normalizeField(field, defaults?.[field]));
  return (
    <div className="seo-field">
      <div className="seo-field-top">
        <span className="seo-field-label">{label}</span>
        {custom && (
          <span className="seo-field-custom">
            Personnalisé
            <button type="button" className="ops-link" onClick={() => onReset(field)}>Rétablir</button>
          </span>
        )}
        {counter}
      </div>
      {children}
      {hint && <p className="seo-field-hint">{hint}</p>}
    </div>
  );
}

function SeoEditor({ page, onClose, onSaved }) {
  const [form, setForm] = useState(() => toForm(page.effective));
  const [busy, setBusy] = useState(null); // "save" | "reset"
  const [error, setError] = useState(null);
  const defaults = page.defaults || {};
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.type === "checkbox" ? e.target.checked : e.target.value }));
  const resetField = (k) => setForm((f) => ({ ...f, [k]: toForm(defaults)[k] }));
  const dirty = changedFields(form, page.effective).length > 0;

  useEffect(() => {
    const onKey = (e) => e.key === "Escape" && !busy && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [busy, onClose]);

  const setFaq = (i, k, v) => setForm((f) => ({ ...f, faq: f.faq.map((x, j) => (j === i ? { ...x, [k]: v } : x)) }));
  const addFaq = () => setForm((f) => ({ ...f, faq: [...f.faq, { q: "", a: "" }] }));
  const removeFaq = (i) => {
    setForm((f) => ({ ...f, faq: f.faq.filter((_, j) => j !== i) }));
    if (String(target).startsWith("faq.")) setTarget(null); // les index des questions changent
  };

  const save = async () => {
    setBusy("save");
    setError(null);
    try {
      const res = await saveSeoPage(page.key, overridePayload(form, defaults));
      onSaved(res?.key ? res : null, "Modifications enregistrées : le site et Google (IndexNow) sont prévenus.");
    } catch (e) {
      setError(e);
      setBusy(null);
    }
  };
  const reset = async () => {
    if (!window.confirm(`Revenir aux valeurs par défaut pour « ${page.label} » ?\n\nLes textes personnalisés de cette page seront supprimés.`)) return;
    setBusy("reset");
    setError(null);
    try {
      const res = await resetSeoPage(page.key);
      onSaved(res?.key ? res : null, "Valeurs par défaut rétablies.");
    } catch (e) {
      setError(e);
      setBusy(null);
    }
  };

  const fieldProps = { form, defaults, onReset: resetField };
  const issues = (page.checks || []).filter((c) => c.level !== "ok");

  // Variables : dernier champ texte utilisé (data-field), insertion au curseur, aperçu résolu.
  const targetRef = useRef(null);
  const [target, setTarget] = useState(null);
  const onFocusField = (e) => {
    const path = e.target?.dataset?.field;
    if (!path) return;
    targetRef.current = e.target;
    setTarget(path);
  };
  const insert = (token) => {
    const el = targetRef.current;
    if (!target || !el) return;
    const { value, caret } = insertToken(getFieldPath(form, target), token, el.selectionStart, el.selectionEnd);
    setForm((f) => setFieldPath(f, target, value));
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange?.(caret, caret);
    });
  };
  const values = variableValues(page.variables);
  const shownTitle = previewText("title", form.title, defaults.title, values);
  const shownDesc = previewText("description", form.description, defaults.description, values);
  const usesVariables = /\{[a-z_]+\}/i.test(JSON.stringify([form.title, form.description, defaults.title, defaults.description]));

  return (
    <div className="seo-sheet-backdrop" onMouseDown={(e) => e.target === e.currentTarget && !busy && onClose()}>
      <aside className="seo-sheet" role="dialog" aria-modal="true" aria-labelledby="seo-sheet-title">
        <header className="seo-sheet-head">
          <div style={{ minWidth: 0 }}>
            <h2 id="seo-sheet-title">{page.label}</h2>
            <a className="seo-path" href={`${SITE_URL}${page.path}`} target="_blank" rel="noreferrer">
              {page.path} <ExternalLink size={12} aria-hidden="true" />
            </a>
          </div>
          <button type="button" className="ops-icon-btn" onClick={onClose} aria-label="Fermer" disabled={!!busy}><X size={16} /></button>
        </header>

        <div className="seo-sheet-body" onFocusCapture={onFocusField}>
          <ErrorNote error={error} />
          {issues.length > 0 && (
            <ul className="seo-checks">
              {issues.map((c, i) => (
                <li key={i} className={c.level}><Badge cls={LEVEL[c.level]?.cls || "muted"}>{LEVEL[c.level]?.label || c.level}</Badge>{c.message}</li>
              ))}
            </ul>
          )}

          <GooglePreview title={fullTitleOf(shownTitle)} path={page.path} description={shownDesc} siteUrl={SITE_URL} />
          {usesVariables && <p className="seo-preview-note">Aperçu avec les valeurs du jour des variables.</p>}

          <VariablesHelp variables={page.variables} targetLabel={target ? fieldPathLabel(target) : null} onInsert={insert} />

          <Field label={FIELD_LABELS.title} field="title" {...fieldProps} counter={<Counter field="title" value={shownTitle} />}
            hint={`Sans la marque : « | Follow Me Travel » est ajouté si le total tient en 65 caractères. Longueur comptée avec les valeurs des variables.`}>
            <input className="seo-input" data-field="title" value={form.title} onChange={set("title")} placeholder={defaults.title} />
          </Field>
          <Field label={FIELD_LABELS.description} field="description" {...fieldProps} counter={<Counter field="description" value={shownDesc} />}>
            <textarea className="seo-input" data-field="description" rows={3} value={form.description} onChange={set("description")} placeholder={defaults.description} />
          </Field>
          <Field label={FIELD_LABELS.h1} field="h1" {...fieldProps}>
            <input className="seo-input" data-field="h1" value={form.h1} onChange={set("h1")} placeholder={defaults.h1} />
          </Field>
          <Field label={FIELD_LABELS.intro} field="intro" {...fieldProps} hint="1 à 3 paragraphes, séparés par une ligne vide. Texte simple, affiché sous le titre de la page.">
            <textarea className="seo-input" data-field="intro" rows={7} value={form.intro} onChange={set("intro")} placeholder={defaults.intro} />
          </Field>

          <Field label={`${FIELD_LABELS.faq} (${form.faq.length}/8)`} field="faq" {...fieldProps} hint="Affichée sur la page et transmise à Google (données structurées FAQ).">
            <div className="seo-faq-edit">
              {form.faq.map((x, i) => (
                <div key={i} className="seo-faq-row">
                  <div className="seo-faq-row-top">
                    <span className="ops-muted">Question {i + 1}</span>
                    <button type="button" className="ops-icon-btn" onClick={() => removeFaq(i)} aria-label={`Supprimer la question ${i + 1}`}><Trash2 size={14} /></button>
                  </div>
                  <input className="seo-input" data-field={`faq.${i}.q`} value={x.q} onChange={(e) => setFaq(i, "q", e.target.value)} placeholder="Question" aria-label={`Question ${i + 1}`} />
                  <textarea className="seo-input" data-field={`faq.${i}.a`} rows={3} value={x.a} onChange={(e) => setFaq(i, "a", e.target.value)} placeholder="Réponse" aria-label={`Réponse ${i + 1}`} />
                </div>
              ))}
              {form.faq.length < 8 && (
                <button type="button" className="res-btn small" onClick={addFaq}><Plus size={14} /> Ajouter une question</button>
              )}
            </div>
          </Field>

          <Field label={FIELD_LABELS.keywords} field="keywords" {...fieldProps} hint="Séparés par des virgules. Le premier est le mot-clé principal (contrôlé dans le titre et la description).">
            <input className="seo-input" value={form.keywords} onChange={set("keywords")} placeholder={(defaults.keywords || []).join(", ")} />
          </Field>
          <Check checked={form.noindex} onChange={(v) => setForm((f) => ({ ...f, noindex: v }))}>
            Masquer cette page de Google (noindex, hors sitemap)
          </Check>

          {page.updatedAt && (
            <p className="ops-muted" style={{ margin: 0 }}>
              Modifiée le {dateFr(page.updatedAt, { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" })}
              {page.updatedBy ? ` par ${page.updatedBy}` : ""}
            </p>
          )}
        </div>

        <footer className="seo-sheet-foot">
          {page.override && (
            <button type="button" className="res-btn danger" onClick={reset} disabled={!!busy}>
              <RotateCcw size={14} /> {busy === "reset" ? "Rétablissement…" : "Revenir aux valeurs par défaut"}
            </button>
          )}
          <span className="seo-spacer" />
          <button type="button" className="res-btn" onClick={onClose} disabled={!!busy}>Annuler</button>
          <button type="button" className="res-btn primary" onClick={save} disabled={!!busy || !dirty}>
            {busy === "save" ? "Enregistrement…" : "Enregistrer"}
          </button>
        </footer>
      </aside>
    </div>
  );
}

/* ─── Onglet Pages ───────────────────────────────────────────────────────── */
export default function SeoPagesTab() {
  const [state, setState] = useState({ status: "loading", pages: [], error: null });
  const [reload, setReload] = useState(0);
  const [type, setType] = useState("");
  const [q, setQ] = useState("");
  const [issuesOnly, setIssuesOnly] = useState(false);
  const [editing, setEditing] = useState(null);
  const [notice, setNotice] = useState(null);
  const [params, setParams] = useSearchParams();

  // Lien direct ?page=<clé> (mots-clés et opportunités de l'agent IA) : ouvre l'éditeur de la page.
  const wanted = params.get("page");
  const linked = wanted ? state.pages.find((p) => p.key === wanted) || null : null;
  const current = editing || linked;
  const closeEditor = () => {
    setEditing(null);
    if (wanted) {
      setParams((p) => {
        p.delete("page");
        return p;
      }, { replace: true });
    }
  };

  useEffect(() => {
    let alive = true;
    getSeoAdminPages()
      .then((pages) => alive && setState({ status: "ready", pages: Array.isArray(pages) ? pages : [], error: null }))
      .catch((e) => alive && setState({ status: isUnavailable(e) ? "unavailable" : "error", pages: [], error: e }));
    return () => {
      alive = false;
    };
  }, [reload]);

  const pages = state.pages;
  const counts = useMemo(() => {
    const c = { "": pages.length };
    for (const p of pages) c[p.type] = (c[p.type] || 0) + 1;
    return c;
  }, [pages]);
  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return pages.filter(
      (p) =>
        (!type || p.type === type) &&
        (!issuesOnly || worstLevel(p.checks) !== "ok") &&
        (!needle || `${p.label} ${p.path} ${p.fullTitle}`.toLowerCase().includes(needle))
    );
  }, [pages, type, q, issuesOnly]);

  if (state.status === "loading") return <Card><Loading label="Chargement des pages…" rows={8} cols={4} /></Card>;
  if (state.status === "unavailable") {
    return (
      <Unavailable>
        L'API en service ne publie pas encore les pages SEO. Après sa mise à jour, cet onglet listera chaque page indexable (accueil, recherche,
        Omra, contact, voyages, destinations) avec son titre, sa description, ses contrôles et un éditeur.
      </Unavailable>
    );
  }
  if (state.status === "error") {
    return (
      <Card>
        <ErrorNote error={state.error} />
        <button className="res-btn" onClick={() => setReload((n) => n + 1)}>Réessayer</button>
      </Card>
    );
  }

  const errors = pages.filter((p) => worstLevel(p.checks) === "error").length;
  const warns = pages.filter((p) => worstLevel(p.checks) === "warn").length;

  const onSaved = (updated, message) => {
    closeEditor();
    setNotice(message);
    if (updated) setState((s) => ({ ...s, pages: s.pages.map((p) => (p.key === updated.key ? updated : p)) }));
    else setReload((n) => n + 1);
  };

  return (
    <>
      <Kpis
        items={[
          { label: "Pages indexables", value: pages.filter((p) => !p.effective?.noindex).length, hint: `${pages.length} page(s) gérée(s)` },
          { label: "Personnalisées", value: pages.filter((p) => p.override).length, hint: "Textes modifiés par l'équipe" },
          { label: "À corriger", value: errors, tone: errors ? "danger" : "", hint: "Contrôle bloquant" },
          { label: "À vérifier", value: warns, hint: "Améliorations conseillées" },
        ]}
      />
      {notice && (
        <div className="ops-alert ok">
          <div style={{ flex: 1 }}>{notice}</div>
          <button className="ops-icon-btn" style={{ width: 24, height: 24 }} onClick={() => setNotice(null)} aria-label="Fermer"><X size={14} /></button>
        </div>
      )}
      <Card flush label="Pages">
        <div className="ops-card-bar">
          <SearchField small value={q} onChange={setQ} placeholder="Chercher une page, un titre…" style={{ flex: "1 1 220px", maxWidth: 320 }} />
          <Chips
            value={type}
            onChange={setType}
            options={[
              { key: "", label: "Toutes", count: counts[""] },
              ...["static", "destination", "package"].filter((k) => counts[k]).map((k) => ({ key: k, label: TYPE_PLURALS[k], count: counts[k] })),
            ]}
          />
          <Check checked={issuesOnly} onChange={setIssuesOnly}>À corriger ou vérifier</Check>
        </div>
        {shown.length === 0 ? (
          <Empty icon={FileSearch} title="Aucune page">Modifiez la recherche ou les filtres.</Empty>
        ) : (
          <table className="ops-table seo-table">
            <thead>
              <tr><th>Page</th><th>Type</th><th>Titre affiché par Google</th><th>Contrôles</th></tr>
            </thead>
            <tbody>
              {shown.map((p) => (
                <tr key={p.key} className="is-clickable" onClick={() => setEditing(p)}>
                  <td className="seo-td-page">
                    <span className="ops-2l">
                      <button type="button" className="adm-link" onClick={(e) => { e.stopPropagation(); setEditing(p); }}>{p.label}</button>
                      <span className="s seo-mono">{p.path}</span>
                    </span>
                  </td>
                  <td className="seo-td-type">
                    <span className="ops-tags">
                      <Badge cls="muted">{TYPE_LABELS[p.type] || p.type}</Badge>
                      {p.override && <Badge cls="info">Personnalisée</Badge>}
                      {p.effective?.noindex && <Badge cls="warn">noindex</Badge>}
                    </span>
                  </td>
                  <td className="seo-td-title">{p.fullTitle}</td>
                  <td className="seo-td-checks"><ChecksBadge checks={p.checks} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <div className="ops-pager"><span><b>{shown.length}</b> page(s) sur {pages.length}</span></div>
      </Card>
      {current && <SeoEditor key={current.key} page={current} onClose={closeEditor} onSaved={onSaved} />}
    </>
  );
}

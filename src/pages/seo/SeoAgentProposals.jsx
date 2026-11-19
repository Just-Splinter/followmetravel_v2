// Dashboard → SEO → Agent IA → Propositions : vue maître-détail (liste
// filtrable à gauche, comparaison avant/après à droite ; en dessous de
// 1100 px, la liste puis le détail en plein écran) et fenêtre « Accepter… »
// avec retouche, variables et aperçu Google.
import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, Bot, Check as CheckIcon, ExternalLink, Inbox, X } from "lucide-react";
import { Badge, Chips, Empty, ErrorNote } from "../../components/ops/OpsUI";
import { SITE_URL } from "../../marketing/seo";
import { useAuth } from "../../context/AuthContext";
import { isAdmin } from "../../services/roles";
import { dateFr } from "../../services/opsFormat";
import {
  FIELD_LABELS,
  acceptSeoProposal,
  diffFields,
  fieldPathLabel,
  fullTitleOf,
  getFieldPath,
  insertToken,
  pickFields,
  previewText,
  setFieldPath,
  toForm,
  variableValues,
} from "../../services/seoAdmin";
import { PROPOSAL_STATUS } from "../../services/seoAgentDash";
import { Counter, FieldValue, GooglePreview, VariablesHelp } from "./SeoShared";

const when = (iso) => (iso ? dateFr(iso, { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "—");
const statusOf = (s) => PROPOSAL_STATUS[s] || { cls: "muted", label: s };

/* ─── Accepter avec édition ─────────────────────────────────────────────── */
export function AcceptModal({ proposal, onClose, onDone }) {
  // Retoucher le texte, c'est écrire la méta de la page (Console › Référencement) : gérant seulement.
  const { user } = useAuth() || {};
  const canEdit = isAdmin(user);
  const keys = diffFields(proposal.current, proposal.proposed).map((d) => d.field);
  const [form, setForm] = useState(() => toForm({ ...proposal.current, ...proposal.proposed }));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.type === "checkbox" ? e.target.checked : e.target.value }));
  const setFaq = (i, k, v) => setForm((f) => ({ ...f, faq: f.faq.map((x, j) => (j === i ? { ...x, [k]: v } : x)) }));

  // Variables : insertion au curseur du dernier champ utilisé, aperçu Google résolu.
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
  const values = variableValues(proposal.variables);
  const showPreview = keys.includes("title") || keys.includes("description");

  const apply = async () => {
    setBusy(true);
    setError(null);
    try {
      const edited = pickFields(form, keys);
      const original = pickFields(toForm({ ...proposal.current, ...proposal.proposed }), keys);
      const changed = canEdit && JSON.stringify(edited) !== JSON.stringify(original);
      await acceptSeoProposal(proposal.id, changed ? edited : undefined);
      onDone(changed ? "Proposition modifiée puis appliquée." : "Proposition appliquée.");
    } catch (e) {
      setError(e);
      setBusy(false);
    }
  };

  return (
    <div className="res-modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && !busy && onClose()}>
      <div className="res-modal seo-accept" role="dialog" aria-modal="true" aria-labelledby="seo-accept-title">
        <div className="res-modal-header">
          <div className="res-modal-title" id="seo-accept-title"><CheckIcon size={18} />Appliquer la proposition</div>
          <button className="res-modal-close" onClick={onClose} aria-label="Fermer" disabled={busy}><X size={16} /></button>
        </div>
        <div className="res-modal-body" onFocusCapture={onFocusField}>
          <p className="seo-p" style={{ marginTop: 0 }}>
            {proposal.label} · <span className="seo-mono">{proposal.path}</span> —{" "}
            {canEdit ? "relisez et ajustez le texte avant de l'appliquer." : "relisez le texte : appliquez-le tel quel ou refusez la proposition. Seul le gérant peut le retoucher."}
          </p>
          <ErrorNote error={error} />
          {showPreview && (
            <GooglePreview
              title={fullTitleOf(previewText("title", form.title, proposal.current?.title, values))}
              path={proposal.path}
              description={previewText("description", form.description, proposal.current?.description, values)}
              siteUrl={SITE_URL}
            />
          )}
          {canEdit && <VariablesHelp variables={proposal.variables} targetLabel={target ? fieldPathLabel(target) : null} onInsert={insert} />}
          <fieldset disabled={!canEdit} style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>
          {keys.map((k) => (
            <div key={k} className="seo-field">
              <div className="seo-field-top">
                <span className="seo-field-label">{FIELD_LABELS[k]}</span>
                {(k === "title" || k === "description") && <Counter field={k} value={previewText(k, form[k], proposal.current?.[k], values)} />}
              </div>
              {k === "faq" ? (
                <div className="seo-faq-edit">
                  {form.faq.map((x, i) => (
                    <div key={i} className="seo-faq-row">
                      <input className="seo-input" data-field={`faq.${i}.q`} value={x.q} onChange={(e) => setFaq(i, "q", e.target.value)} aria-label={`Question ${i + 1}`} />
                      <textarea className="seo-input" data-field={`faq.${i}.a`} rows={3} value={x.a} onChange={(e) => setFaq(i, "a", e.target.value)} aria-label={`Réponse ${i + 1}`} />
                    </div>
                  ))}
                </div>
              ) : k === "noindex" ? (
                <label className="ops-check"><input type="checkbox" checked={form.noindex} onChange={set("noindex")} /> Masquer de Google</label>
              ) : k === "intro" || k === "description" ? (
                <textarea className="seo-input" data-field={k} rows={k === "intro" ? 7 : 3} value={form[k]} onChange={set(k)} />
              ) : (
                <input className="seo-input" data-field={k === "keywords" ? undefined : k} value={form[k]} onChange={set(k)} />
              )}
            </div>
          ))}
          </fieldset>
          <div className="res-modal-actions">
            <button className="res-btn" onClick={onClose} disabled={busy}>Annuler</button>
            <button className="res-btn primary" onClick={apply} disabled={busy || !keys.length}>{busy ? "Application…" : "Appliquer"}</button>
          </div>
        </div>
      </div>
    </div>
  );
}

/* ─── Détail : avant / après champ par champ ────────────────────────────── */
function ProposalDetail({ p, onAccept, onReject, busy, onBack }) {
  const diffs = diffFields(p.current, p.proposed);
  return (
    <article className="seo-md-detail-in" aria-label={`Proposition pour ${p.label}`}>
      {onBack && (
        <button type="button" className="res-btn small seo-md-back" onClick={onBack}>
          <ArrowLeft size={14} /> Propositions
        </button>
      )}
      <header className="seo-prop-head">
        <div style={{ minWidth: 0 }}>
          <h3>{p.label}</h3>
          <a className="seo-path" href={`${SITE_URL}${p.path}`} target="_blank" rel="noreferrer">{p.path} <ExternalLink size={12} aria-hidden="true" /></a>
        </div>
        {p.status === "pending" ? (
          <div className="seo-prop-actions">
            <button type="button" className="res-btn" onClick={() => onReject(p)} disabled={busy}>Refuser</button>
            <button type="button" className="res-btn primary" onClick={() => onAccept(p)} disabled={busy}>Accepter…</button>
          </div>
        ) : (
          <span className="seo-prop-decided">
            <Badge cls={statusOf(p.status).cls}>{statusOf(p.status).label}</Badge>
            <span className="ops-muted">{when(p.decidedAt)}{p.decidedBy ? ` · ${p.decidedBy}` : ""}</span>
          </span>
        )}
      </header>
      {(p.targetKeywords || []).length > 0 && (
        <div className="seo-prop-kws">
          <span className="ops-muted">Mots-clés visés</span>
          <span className="ops-tags">{p.targetKeywords.map((k) => <Badge key={k} cls="muted">{k}</Badge>)}</span>
        </div>
      )}
      {p.rationale && <p className="seo-prop-why">{p.rationale}</p>}
      {diffs.length ? (
        <div className="seo-diff" role="table" aria-label="Comparaison avant / après">
          <div className="seo-diff-head" role="row">
            <span role="columnheader">Champ</span><span role="columnheader">Avant</span><span role="columnheader">Après</span>
          </div>
          {diffs.map((d) => (
            <div key={d.field} className="seo-diff-row" role="row">
              <span className="seo-diff-field" role="rowheader">{d.label}</span>
              <div className="seo-diff-before" role="cell"><em>Avant</em><FieldValue field={d.field} value={d.before} /></div>
              <div className="seo-diff-after" role="cell"><em>Après</em><FieldValue field={d.field} value={d.after} /></div>
            </div>
          ))}
        </div>
      ) : (
        <p className="ops-muted">Aucun changement par rapport aux textes actuels.</p>
      )}
    </article>
  );
}

/** Largeur sous laquelle la liste et le détail ne tiennent plus côte à côte. */
function useNarrow(query = "(max-width: 1099px)") {
  const [narrow, setNarrow] = useState(() => typeof window !== "undefined" && !!window.matchMedia?.(query).matches);
  useEffect(() => {
    const mq = window.matchMedia?.(query);
    if (!mq) return undefined;
    const on = () => setNarrow(mq.matches);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, [query]);
  return narrow;
}

/* ─── Vue maître-détail ─────────────────────────────────────────────────── */
/**
 * proposals : proposalSummary(…) de toutes les propositions (tous statuts) ;
 * selectedId / onSelect : proposition affichée (dans l'URL, ?p=…).
 */
export default function ProposalsView({ proposals, selectedId, onSelect, onAccept, onReject, busyId }) {
  const narrow = useNarrow();
  const [filter, setFilter] = useState(() => proposals.find((p) => p.id === selectedId)?.status || "pending");
  const counts = useMemo(() => {
    const c = { pending: 0, accepted: 0, rejected: 0 };
    for (const p of proposals) c[p.status] = (c[p.status] || 0) + 1;
    return c;
  }, [proposals]);
  const list = useMemo(() => proposals.filter((p) => !filter || p.status === filter), [proposals, filter]);
  const chosen = proposals.find((p) => p.id === selectedId) || null;
  const selected = chosen || (narrow ? null : list[0]) || null;
  // Petit écran : le détail remplace la liste, on le ramène en haut de l'écran.
  const rootRef = useRef(null);
  const chosenId = chosen?.id;
  useEffect(() => {
    if (narrow && chosenId) rootRef.current?.scrollIntoView({ block: "start" });
  }, [narrow, chosenId]);

  const listEl = (
    <div className="seo-md-list">
      <div className="seo-md-filters" role="group" aria-label="Statut">
        <Chips
          value={filter}
          onChange={(v) => {
            setFilter(v);
            onSelect(null);
          }}
          options={[
            { key: "pending", label: "En attente", count: counts.pending },
            { key: "accepted", label: "Acceptées", count: counts.accepted },
            { key: "rejected", label: "Refusées", count: counts.rejected },
            { key: "", label: "Toutes", count: proposals.length },
          ]}
        />
      </div>
      {list.length === 0 ? (
        <Empty icon={filter === "pending" ? Bot : Inbox} title={filter === "pending" ? "Aucune proposition en attente" : "Aucune proposition"}>
          {filter === "pending" ? "Lancez une analyse : l'agent proposera des titres, descriptions et FAQ à valider ici." : null}
        </Empty>
      ) : (
        <ul className="seo-md-items seo-scroll">
          {list.map((p) => (
            <li key={p.id}>
              <button
                type="button"
                className={`seo-md-item ${selected?.id === p.id ? "is-active" : ""}`}
                aria-current={selected?.id === p.id ? "true" : undefined}
                onClick={() => onSelect(p.id)}
              >
                <span className="seo-md-item-top">
                  <b>{p.label}</b>
                  <Badge cls={statusOf(p.status).cls}>{statusOf(p.status).label}</Badge>
                </span>
                <span className="seo-md-item-meta">
                  {p.pageType} · {p.changedCount} champ{p.changedCount > 1 ? "s" : ""} modifié{p.changedCount > 1 ? "s" : ""}
                  {p.changed.length > 0 && <> ({p.changed.map((f) => FIELD_LABELS[f]?.toLowerCase() || f).join(", ")})</>}
                </span>
                {(p.targetKeywords || []).length > 0 && (
                  <span className="seo-md-item-kws">
                    {p.targetKeywords.slice(0, 2).map((k) => <span key={k}>{k}</span>)}
                    {p.targetKeywords.length > 2 && <span>+{p.targetKeywords.length - 2}</span>}
                  </span>
                )}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );

  if (narrow) {
    return selected ? (
      <div className="seo-md is-detail" ref={rootRef}>
        <div className="seo-md-detail">
          <ProposalDetail p={selected} busy={busyId === selected.id} onAccept={onAccept} onReject={onReject} onBack={() => onSelect(null)} />
        </div>
      </div>
    ) : (
      <div className="seo-md">{listEl}</div>
    );
  }
  return (
    <div className="seo-md">
      {listEl}
      <div className="seo-md-detail seo-scroll">
        {selected ? (
          <ProposalDetail p={selected} busy={busyId === selected.id} onAccept={onAccept} onReject={onReject} />
        ) : (
          <Empty icon={Inbox} title="Aucune proposition à afficher">La comparaison avant / après s'affiche ici.</Empty>
        )}
      </div>
    </div>
  );
}

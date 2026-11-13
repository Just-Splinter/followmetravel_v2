import { useCallback, useEffect, useMemo, useState } from "react";
import { Bot, Check as CheckIcon, ExternalLink, Inbox, Lightbulb, Play, X } from "lucide-react";
import { Badge, Card, Chips, Empty, ErrorNote, Loading } from "../../components/ops/OpsUI";
import { SITE_URL } from "../../marketing/seo";
import { dateFr } from "../../services/opsFormat";
import {
  AGENT_STEPS,
  FIELD_LABELS,
  acceptSeoProposal,
  diffFields,
  getSeoAgentRun,
  isUnavailable,
  listSeoAgentRuns,
  listSeoProposals,
  pickFields,
  rejectSeoProposal,
  startSeoAgentRun,
  stepLabel,
  toForm,
} from "../../services/seoAdmin";
import { Counter, FieldValue, Unavailable } from "./SeoShared";

const POLL_MS = 3000;
const RUN_STATUS = {
  running: { cls: "info", label: "En cours" },
  done: { cls: "ok", label: "Terminée" },
  failed: { cls: "danger", label: "Échec" },
};
const when = (iso) => (iso ? dateFr(iso, { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "—");

const agentError = (e) => {
  if (e?.code === 409) return new Error("Une analyse est déjà en cours : attendez qu'elle se termine.");
  if (e?.code === 429) return new Error("Trop de lancements rapprochés : réessayez dans quelques minutes.");
  return e;
};

/* ─── Exécution : lancement, état, étapes ───────────────────────────────── */
function RunCard({ run, runs, onSelect, onStart, starting }) {
  const status = run ? RUN_STATUS[run.status] || { cls: "muted", label: run.status } : null;
  const running = run?.status === "running";
  const stepIndex = run ? (run.status === "done" ? AGENT_STEPS.length - 1 : Math.max(0, AGENT_STEPS.findIndex((s) => s.key === run.step))) : -1;
  const progress = running && run.step === "research" && run.progress?.total > 0 ? Math.round((run.progress.done / run.progress.total) * 100) : null;
  const rejected = Array.isArray(run?.rejected) ? run.rejected : [];
  return (
    <Card label="Analyse">
      <div className="seo-run">
        <div className="seo-run-text">
          <h2 className="seo-h2">Analyse SEO par l'agent IA</h2>
          <p className="seo-p">
            L'agent étudie les recherches Google liées au catalogue (voyages organisés, destinations, Omra), repère les opportunités et
            propose des textes. Rien n'est publié sans validation de l'équipe.
          </p>
        </div>
        <button type="button" className="res-btn primary" onClick={onStart} disabled={starting || running}>
          <Play size={14} /> {running ? "Analyse en cours…" : starting ? "Lancement…" : "Lancer une analyse"}
        </button>
      </div>
      {run ? (
        <div className="seo-run-status">
          <div className="seo-run-line">
            <Badge cls={status.cls}>{status.label}</Badge>
            {running && <span className="res-spinner" style={{ width: 14, height: 14 }} aria-hidden="true" />}
            {running && <span className="seo-run-step" aria-live="polite">{stepLabel(run) || "Démarrage…"}</span>}
          </div>
          {run.status !== "failed" && (
            <ol className="seo-steps" aria-label="Étapes de l'analyse">
              {AGENT_STEPS.map((s, i) => {
                const state = run.status === "done" || i < stepIndex ? "done" : i === stepIndex ? "current" : "todo";
                return (
                  <li key={s.key} className={state} aria-current={state === "current" ? "step" : undefined}>
                    <i aria-hidden="true">{state === "done" ? <CheckIcon size={12} strokeWidth={2.4} /> : i + 1}</i>
                    <span>{s.label}</span>
                    {state === "current" && s.key === "research" && progress !== null && (
                      <span className="seo-steps-bar" role="progressbar" aria-valuenow={progress} aria-valuemin={0} aria-valuemax={100}><b style={{ width: `${progress}%` }} /></span>
                    )}
                  </li>
                );
              })}
            </ol>
          )}
          <dl className="seo-run-meta">
            <div><dt>Lancée</dt><dd>{when(run.startedAt)}{run.createdBy ? ` · ${run.createdBy}` : ""}</dd></div>
            <div><dt>Terminée</dt><dd>{running ? "—" : when(run.finishedAt)}</dd></div>
            {runs.length > 1 && (
              <div>
                <dt>Historique</dt>
                <dd>
                  <label className="ops-select">
                    <select value={run.id} onChange={(e) => onSelect(e.target.value)} aria-label="Analyses précédentes">
                      {runs.map((r) => (
                        <option key={r.id} value={r.id}>{when(r.startedAt)} — {RUN_STATUS[r.status]?.label || r.status}</option>
                      ))}
                    </select>
                  </label>
                </dd>
              </div>
            )}
          </dl>
          {run.error && <div className={`ops-alert ${run.status === "failed" ? "danger" : "warn"}`} style={{ margin: 0 }}>{run.error}</div>}
          {rejected.length > 0 && (
            <details className="seo-rejected">
              <summary>{rejected.length} proposition(s) écartée(s) par les contrôles automatiques</summary>
              <ul>
                {rejected.map((r, i) => (
                  <li key={i}><span className="seo-mono">{r.key}</span> — {r.reason}</li>
                ))}
              </ul>
            </details>
          )}
        </div>
      ) : (
        <p className="seo-p" style={{ marginTop: 12 }}>Aucune analyse pour l'instant.</p>
      )}
    </Card>
  );
}

/* ─── Mots-clés par cluster, opportunités ───────────────────────────────── */
function Research({ run }) {
  const clusters = useMemo(() => {
    const map = new Map();
    for (const k of run?.research?.keywords || []) {
      const c = k.cluster || "Autres";
      map.set(c, [...(map.get(c) || []), k]);
    }
    return [...map.entries()]
      .map(([name, kws]) => [name, [...kws].sort((a, b) => (Number(b.score) || 0) - (Number(a.score) || 0))])
      .sort((a, b) => b[1].length - a[1].length);
  }, [run]);
  const max = Math.max(1, ...clusters.flatMap(([, kws]) => kws.map((k) => Number(k.score) || 0)));
  const opps = run?.opportunities || [];
  if (!clusters.length && !opps.length) return null;

  return (
    <div className="ops-grid-2 seo-research">
      {clusters.length > 0 && (
        <Card label="Mots-clés">
          <h2 className="seo-h2">Mots-clés trouvés <span className="ops-muted">· {clusters.reduce((n, [, k]) => n + k.length, 0)}</span></h2>
          <div className="seo-clusters">
            {clusters.map(([name, kws]) => (
              <section key={name} className="seo-cluster">
                <h3>{name} <span className="ops-muted">{kws.length}</span></h3>
                <ul>
                  {kws.map((k) => (
                    <li key={`${k.query}-${k.lang}`}>
                      <span className="seo-kw" dir="auto">{k.query}</span>
                      {k.lang && <span className="seo-lang">{String(k.lang).toUpperCase()}</span>}
                      <span className="seo-score" title={`Score ${k.score}`}><i style={{ width: `${Math.round(((Number(k.score) || 0) / max) * 100)}%` }} /></span>
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </div>
        </Card>
      )}
      {opps.length > 0 && (
        <Card label="Opportunités">
          <h2 className="seo-h2">Opportunités</h2>
          <ol className="seo-opps">
            {opps.map((o, i) => (
              <li key={i}>
                <Lightbulb size={15} strokeWidth={1.8} aria-hidden="true" />
                <div>
                  <b>{o.title}</b>
                  {o.detail && <p>{o.detail}</p>}
                </div>
              </li>
            ))}
          </ol>
        </Card>
      )}
    </div>
  );
}

/* ─── Accepter avec édition ─────────────────────────────────────────────── */
function AcceptModal({ proposal, onClose, onDone }) {
  const keys = diffFields(proposal.current, proposal.proposed).map((d) => d.field);
  const [form, setForm] = useState(() => toForm({ ...proposal.current, ...proposal.proposed }));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.type === "checkbox" ? e.target.checked : e.target.value }));
  const setFaq = (i, k, v) => setForm((f) => ({ ...f, faq: f.faq.map((x, j) => (j === i ? { ...x, [k]: v } : x)) }));

  const apply = async () => {
    setBusy(true);
    setError(null);
    try {
      const edited = pickFields(form, keys);
      const original = pickFields(toForm({ ...proposal.current, ...proposal.proposed }), keys);
      const changed = JSON.stringify(edited) !== JSON.stringify(original);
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
        <div className="res-modal-body">
          <p className="seo-p" style={{ marginTop: 0 }}>
            {proposal.label} · <span className="seo-mono">{proposal.path}</span> — relisez et ajustez le texte avant de l'appliquer.
          </p>
          <ErrorNote error={error} />
          {keys.map((k) => (
            <div key={k} className="seo-field">
              <div className="seo-field-top">
                <span className="seo-field-label">{FIELD_LABELS[k]}</span>
                {(k === "title" || k === "description") && <Counter field={k} value={form[k]} />}
              </div>
              {k === "faq" ? (
                <div className="seo-faq-edit">
                  {form.faq.map((x, i) => (
                    <div key={i} className="seo-faq-row">
                      <input className="seo-input" value={x.q} onChange={(e) => setFaq(i, "q", e.target.value)} aria-label={`Question ${i + 1}`} />
                      <textarea className="seo-input" rows={3} value={x.a} onChange={(e) => setFaq(i, "a", e.target.value)} aria-label={`Réponse ${i + 1}`} />
                    </div>
                  ))}
                </div>
              ) : k === "noindex" ? (
                <label className="ops-check"><input type="checkbox" checked={form.noindex} onChange={set("noindex")} /> Masquer de Google</label>
              ) : k === "intro" || k === "description" ? (
                <textarea className="seo-input" rows={k === "intro" ? 7 : 3} value={form[k]} onChange={set(k)} />
              ) : (
                <input className="seo-input" value={form[k]} onChange={set(k)} />
              )}
            </div>
          ))}
          <div className="res-modal-actions">
            <button className="res-btn" onClick={onClose} disabled={busy}>Annuler</button>
            <button className="res-btn primary" onClick={apply} disabled={busy || !keys.length}>{busy ? "Application…" : "Appliquer"}</button>
          </div>
        </div>
      </div>
    </div>
  );
}

/* ─── Propositions ──────────────────────────────────────────────────────── */
function ProposalCard({ p, onAccept, onReject, busy }) {
  const diffs = diffFields(p.current, p.proposed);
  return (
    <article className="ops-card seo-prop">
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
            <Badge cls={p.status === "accepted" ? "ok" : "muted"}>{p.status === "accepted" ? "Acceptée" : "Refusée"}</Badge>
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

/* ─── Onglet Agent IA ───────────────────────────────────────────────────── */
export default function SeoAgentTab() {
  const [status, setStatus] = useState("loading"); // loading | ready | unavailable | error
  const [error, setError] = useState(null);
  const [runs, setRuns] = useState([]);
  const [runId, setRunId] = useState(null);
  const [run, setRun] = useState(null);
  const [filter, setFilter] = useState("pending");
  const [proposals, setProposals] = useState(null);
  const [starting, setStarting] = useState(false);
  const [accepting, setAccepting] = useState(null);
  const [busyId, setBusyId] = useState(null);
  const [notice, setNotice] = useState(null);
  const [tick, setTick] = useState(0); // recharge les listes

  // Exécutions récentes (la plus récente est affichée par défaut).
  useEffect(() => {
    let alive = true;
    listSeoAgentRuns()
      .then((list) => {
        if (!alive) return;
        const arr = Array.isArray(list) ? list : [];
        setRuns(arr);
        setRunId((id) => id || arr[0]?.id || null);
        setStatus("ready");
      })
      .catch((e) => {
        if (!alive) return;
        setStatus(isUnavailable(e) ? "unavailable" : "error");
        setError(e);
      });
    return () => {
      alive = false;
    };
  }, [tick]);

  // Détail de l'exécution choisie.
  useEffect(() => {
    if (!runId) return undefined;
    let alive = true;
    getSeoAgentRun(runId).then((r) => alive && setRun(r)).catch((e) => alive && setError(e));
    return () => {
      alive = false;
    };
  }, [runId]);

  // En cours : nouvelle lecture toutes les 3 s ; à la fin, listes rechargées.
  const running = run?.status === "running";
  useEffect(() => {
    if (!running || !run?.id) return undefined;
    let alive = true;
    const t = setTimeout(() => {
      getSeoAgentRun(run.id)
        .then((r) => {
          if (!alive) return;
          setRun(r);
          if (r?.status !== "running") setTick((n) => n + 1);
        })
        .catch(() => alive && setRun((x) => ({ ...x }))); // réessaie au prochain tour
    }, POLL_MS);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [running, run]);

  // Propositions du filtre choisi.
  useEffect(() => {
    if (status !== "ready") return undefined;
    let alive = true;
    listSeoProposals(filter)
      .then((list) => alive && setProposals(Array.isArray(list) ? list : []))
      .catch((e) => {
        if (!alive) return;
        setProposals([]);
        setError(e);
      });
    return () => {
      alive = false;
    };
  }, [filter, status, tick]);

  const start = async () => {
    setStarting(true);
    setError(null);
    try {
      const { id } = await startSeoAgentRun();
      setRunId(id);
      setRun({ id, status: "running", step: "Démarrage…", startedAt: new Date().toISOString() });
      setRuns((list) => [{ id, status: "running", startedAt: new Date().toISOString() }, ...list.filter((r) => r.id !== id)]);
    } catch (e) {
      setError(agentError(e));
    } finally {
      setStarting(false);
    }
  };

  const reject = useCallback(async (p) => {
    if (!window.confirm(`Refuser la proposition pour « ${p.label} » ?`)) return;
    setBusyId(p.id);
    setError(null);
    try {
      await rejectSeoProposal(p.id);
      setProposals((list) => (list || []).filter((x) => x.id !== p.id));
      setNotice("Proposition refusée.");
    } catch (e) {
      setError(e);
    } finally {
      setBusyId(null);
    }
  }, []);

  if (status === "loading") return <Card><Loading label="Chargement de l'agent…" /></Card>;
  if (status === "unavailable") {
    return (
      <Unavailable>
        L'agent IA SEO n'est pas encore en service sur l'API. Après sa mise à jour, cet onglet permettra de lancer une analyse (mots-clés,
        opportunités) et de valider ses propositions champ par champ.
      </Unavailable>
    );
  }

  const pendingCount = filter === "pending" && proposals ? proposals.length : undefined;

  return (
    <>
      <ErrorNote error={error} />
      {notice && (
        <div className="ops-alert ok">
          <div style={{ flex: 1 }}>{notice}</div>
          <button className="ops-icon-btn" style={{ width: 24, height: 24 }} onClick={() => setNotice(null)} aria-label="Fermer"><X size={14} /></button>
        </div>
      )}
      <RunCard run={run} runs={runs} onSelect={setRunId} onStart={start} starting={starting} />
      <Research run={run} />

      <Card flush label="Propositions">
        <div className="ops-card-bar">
          <h2 className="seo-h2" style={{ margin: 0 }}>Propositions</h2>
          <span className="ops-spacer" />
          <Chips
            value={filter}
            onChange={setFilter}
            options={[
              { key: "pending", label: "En attente", count: pendingCount },
              { key: "accepted", label: "Acceptées" },
              { key: "rejected", label: "Refusées" },
            ]}
          />
        </div>
        <div className="seo-props">
          {!proposals ? (
            <Loading />
          ) : proposals.length === 0 ? (
            <Empty icon={filter === "pending" ? Bot : Inbox} title={filter === "pending" ? "Aucune proposition en attente" : "Aucune proposition"}>
              {filter === "pending" ? "Lancez une analyse : l'agent proposera des titres, descriptions et FAQ à valider ici." : null}
            </Empty>
          ) : (
            proposals.map((p) => <ProposalCard key={p.id} p={p} busy={busyId === p.id} onAccept={setAccepting} onReject={reject} />)
          )}
        </div>
      </Card>

      {accepting && (
        <AcceptModal
          proposal={accepting}
          onClose={() => setAccepting(null)}
          onDone={(msg) => {
            setProposals((list) => (list || []).filter((x) => x.id !== accepting.id));
            setAccepting(null);
            setNotice(msg);
          }}
        />
      )}
    </>
  );
}

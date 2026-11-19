// Dashboard → SEO → Agent IA : tableau de bord de l'analyse (en-tête compact,
// chiffres clés, sous-onglets ?tab=agent&view=…). Sur ordinateur, la zone des
// sous-onglets prend la hauteur restante de l'écran : ce sont les tableaux et
// les listes qui défilent, pas la page.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Play, X } from "lucide-react";
import { Badge, Card, ErrorNote, Kpis, Loading } from "../../components/ops/OpsUI";
import { dateFr } from "../../services/opsFormat";
import {
  getSeoAgentRun,
  isUnavailable,
  listAllSeoProposals,
  listSeoAgentRuns,
  rejectSeoProposal,
  startSeoAgentRun,
  stepLabel,
} from "../../services/seoAdmin";
import { fetchSeoPages } from "../../services/seoPages";
import { agentKpis, clusterTotals, proposalSummary, rankKeywords, rankOpportunities } from "../../services/seoAgentDash";
import { Unavailable } from "./SeoShared";
import { KeywordsView, OpportunitiesView, Overview } from "./SeoAgentInsights";
import ProposalsView, { AcceptModal } from "./SeoAgentProposals";

const POLL_MS = 3000;
const RUN_STATUS = {
  running: { cls: "info", label: "En cours" },
  done: { cls: "ok", label: "Terminée" },
  failed: { cls: "danger", label: "Échec" },
};
const when = (iso) => (iso ? dateFr(iso, { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "—");
const nf = new Intl.NumberFormat("fr-FR");

const agentError = (e) => {
  if (e?.code === 409) return new Error("Une analyse est déjà en cours : attendez qu'elle se termine.");
  if (e?.code === 429) return new Error("Trop de lancements rapprochés : réessayez dans quelques minutes.");
  return e;
};

/**
 * Hauteur disponible sous l'élément jusqu'au bas de l'écran (ordinateur
 * seulement : en dessous de 1100 px de large ou 620 px de haut, la page défile normalement).
 */
function useFitHeight(deps) {
  const ref = useRef(null);
  const [height, setHeight] = useState(null);
  useLayoutEffect(() => {
    const fit = () => {
      const el = ref.current;
      if (!el || !window.matchMedia("(min-width: 1100px) and (min-height: 620px)").matches) return setHeight(null);
      setHeight(Math.max(440, Math.floor(window.innerHeight - el.getBoundingClientRect().top - 28)));
    };
    fit();
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  return [ref, height];
}

/* ─── En-tête compact : statut, historique, lancement, progression ─────── */
function AgentHeader({ run, runs, onSelect, onStart, starting }) {
  const status = run ? RUN_STATUS[run.status] || { cls: "muted", label: run.status } : null;
  const running = run?.status === "running";
  const progress = running && run.step === "research" && run.progress?.total > 0 ? Math.round((run.progress.done / run.progress.total) * 100) : null;
  const rejected = Array.isArray(run?.rejected) ? run.rejected : [];
  return (
    <section className="ops-card seo-agent-head" aria-label="Analyse">
      <div className="seo-agent-head-line">
        <div className="seo-agent-head-info">
          <h2 className="seo-h2" title="L'agent étudie les recherches Google liées au catalogue, repère les opportunités et propose des textes. Rien n'est publié sans validation de l'équipe.">
            Analyse SEO
          </h2>
          {status ? <Badge cls={status.cls}>{status.label}</Badge> : <Badge cls="muted">Aucune analyse</Badge>}
          <span className="ops-muted seo-agent-when">
            {run ? `${running ? "Lancée" : "Dernière analyse"} le ${when(run.startedAt)}${run.createdBy ? ` · ${run.createdBy}` : ""}` : "L'agent propose, l'équipe valide : rien n'est publié sans vous."}
          </span>
          {rejected.length > 0 && (
            <details className="seo-rej">
              <summary title="Propositions écartées par les contrôles automatiques">
                <Badge cls="muted">{rejected.length} écartée{rejected.length > 1 ? "s" : ""}</Badge>
              </summary>
              <div className="seo-rej-pop" role="dialog" aria-label="Propositions écartées">
                <p>Écartées par les contrôles automatiques (chiffre absent du catalogue, variable inconnue, visa…) :</p>
                <ul>
                  {rejected.map((r, i) => (
                    <li key={i}><span className="seo-mono">{r.key}</span> — {r.reason}</li>
                  ))}
                </ul>
              </div>
            </details>
          )}
        </div>
        <div className="seo-agent-head-actions">
          {runs.length > 1 && (
            <label className="ops-select">
              <select value={run?.id || ""} onChange={(e) => onSelect(e.target.value)} aria-label="Analyses précédentes">
                {runs.map((r) => (
                  <option key={r.id} value={r.id}>{when(r.startedAt)} — {RUN_STATUS[r.status]?.label || r.status}</option>
                ))}
              </select>
            </label>
          )}
          <button type="button" className="res-btn primary" onClick={onStart} disabled={starting || running}>
            <Play size={14} /> {running ? "Analyse en cours…" : starting ? "Lancement…" : "Lancer une analyse"}
          </button>
        </div>
      </div>
      {running && (
        <div className="seo-agent-progress" aria-live="polite">
          <span className="res-spinner" style={{ width: 14, height: 14 }} aria-hidden="true" />
          <span>{stepLabel(run) || "Démarrage…"}</span>
          {progress !== null && (
            <span className="seo-steps-bar" role="progressbar" aria-valuenow={progress} aria-valuemin={0} aria-valuemax={100} aria-label="Avancement de la recherche">
              <b style={{ width: `${progress}%` }} />
            </span>
          )}
        </div>
      )}
      {run?.error && <div className={`ops-alert ${run.status === "failed" ? "danger" : "warn"} seo-agent-alert`}>{run.error}</div>}
    </section>
  );
}

const VIEWS = [
  { key: "overview", label: "Vue d'ensemble" },
  { key: "keywords", label: "Mots-clés" },
  { key: "opportunites", label: "Opportunités" },
  { key: "propositions", label: "Propositions" },
];

/* ─── Onglet Agent IA ───────────────────────────────────────────────────── */
export default function SeoAgentTab() {
  const [params, setParams] = useSearchParams();
  const view = VIEWS.find((v) => v.key === params.get("view"))?.key || "overview";
  const selectedId = params.get("p");
  const [status, setStatus] = useState("loading"); // loading | ready | unavailable | error
  const [error, setError] = useState(null);
  const [runs, setRuns] = useState([]);
  const [runId, setRunId] = useState(null);
  const [run, setRun] = useState(null);
  const [proposals, setProposals] = useState(null);
  const [pages, setPages] = useState([]);
  const [starting, setStarting] = useState(false);
  const [accepting, setAccepting] = useState(null);
  const [busyId, setBusyId] = useState(null);
  const [notice, setNotice] = useState(null);
  const [tick, setTick] = useState(0); // recharge les listes

  const go = useCallback(
    (next, extra = {}) =>
      setParams((p) => {
        p.set("tab", "agent");
        if (next === "overview") p.delete("view");
        else p.set("view", next);
        if ("p" in extra) {
          if (extra.p) p.set("p", extra.p);
          else p.delete("p");
        }
        return p;
      }, { replace: true }),
    [setParams],
  );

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

  // Pages publiques (une requête par visite) : couverture des mots-clés.
  useEffect(() => {
    let alive = true;
    fetchSeoPages().then((d) => alive && setPages(d?.pages || []));
    return () => {
      alive = false;
    };
  }, []);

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

  // Toutes les propositions (compteurs, filtres par statut côté écran).
  useEffect(() => {
    if (status !== "ready") return undefined;
    let alive = true;
    listAllSeoProposals()
      .then((list) => alive && setProposals(Array.isArray(list) ? list : []))
      .catch((e) => {
        if (!alive) return;
        setProposals([]);
        setError(e);
      });
    return () => {
      alive = false;
    };
  }, [status, tick]);

  const keywords = useMemo(() => rankKeywords(run?.research?.keywords, pages), [run, pages]);
  const clusters = useMemo(() => clusterTotals(keywords), [keywords]);
  const opportunities = useMemo(() => rankOpportunities(run?.opportunities, keywords), [run, keywords]);
  const summaries = useMemo(() => (proposals || []).map(proposalSummary), [proposals]);
  const pending = useMemo(() => summaries.filter((p) => p.status === "pending"), [summaries]);
  const kpis = useMemo(() => agentKpis({ keywords, opportunities, proposals: summaries }), [keywords, opportunities, summaries]);
  const [fitRef, height] = useFitHeight([view, status, running, !!notice, !!error, !!run?.error, (run?.rejected || []).length, runs.length]);

  const start = async () => {
    setStarting(true);
    setError(null);
    try {
      const { id } = await startSeoAgentRun();
      setRunId(id);
      setRun({ id, status: "running", step: "research", startedAt: new Date().toISOString() });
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
      const updated = await rejectSeoProposal(p.id);
      setProposals((list) => (list || []).map((x) => (x.id === p.id ? { ...x, ...(updated?.id ? updated : { status: "rejected" }) } : x)));
      setNotice("Proposition refusée.");
    } catch (e) {
      setError(e);
    } finally {
      setBusyId(null);
    }
  }, []);

  if (status === "loading") return <Card><Loading variant="form" label="Chargement de l'agent…" /></Card>;
  if (status === "unavailable") {
    return (
      <Unavailable>
        L'agent IA SEO n'est pas encore en service sur l'API. Après sa mise à jour, cet onglet permettra de lancer une analyse (mots-clés,
        opportunités) et de valider ses propositions champ par champ.
      </Unavailable>
    );
  }

  const counts = { propositions: kpis.pending };
  const body =
    view === "keywords" ? (
      <KeywordsView keywords={keywords} clusters={clusters} />
    ) : view === "opportunites" ? (
      <OpportunitiesView opportunities={opportunities} />
    ) : view === "propositions" ? (
      proposals ? (
        <ProposalsView
          proposals={summaries}
          selectedId={selectedId}
          onSelect={(id) => go("propositions", { p: id })}
          onAccept={setAccepting}
          onReject={reject}
          busyId={busyId}
        />
      ) : (
        <Card><Loading variant="list" /></Card>
      )
    ) : (
      <Overview
        keywords={keywords}
        clusters={clusters}
        opportunities={opportunities}
        pending={pending}
        onView={(v) => go(v)}
        onOpenProposal={(id) => go("propositions", { p: id })}
      />
    );

  return (
    <div className="seo-agent">
      <ErrorNote error={error} />
      {notice && (
        <div className="ops-alert ok seo-agent-alert">
          <div style={{ flex: 1 }}>{notice}</div>
          <button className="ops-icon-btn" style={{ width: 24, height: 24 }} onClick={() => setNotice(null)} aria-label="Fermer"><X size={14} /></button>
        </div>
      )}
      <AgentHeader run={run} runs={runs} onSelect={setRunId} onStart={start} starting={starting} />

      <div className="seo-agent-kpis">
        <Kpis
          items={[
            { label: "Mots-clés trouvés", value: nf.format(kpis.keywords), hint: kpis.keywords ? `FR ${kpis.fr} · AR ${kpis.ar}` : "Aucune analyse terminée" },
            { label: "Thématiques", value: kpis.clusters, hint: clusters[0] ? `En tête : ${clusters[0].cluster}` : "—" },
            {
              label: "Couverts par le site",
              value: `${kpis.covered} / ${kpis.keywords}`,
              hint: kpis.keywords ? `${kpis.uncovered} non couvert${kpis.uncovered > 1 ? "s" : ""} · ${kpis.coverageRate} %` : "—",
              hintTone: kpis.uncovered ? "warn" : "ok",
            },
            { label: "Opportunités", value: kpis.opportunities, hint: opportunities[0] ? `Priorité max ${nf.format(opportunities[0].priority)}` : "—" },
            { label: "Propositions en attente", value: kpis.pending, hint: `${kpis.accepted} acceptée${kpis.accepted > 1 ? "s" : ""} · ${kpis.rejected} refusée${kpis.rejected > 1 ? "s" : ""}` },
          ]}
        />
      </div>

      <div className="seo-subtabs" role="tablist" aria-label="Vues de l'analyse">
        {VIEWS.map((v) => (
          <button
            key={v.key}
            type="button"
            role="tab"
            id={`seo-view-${v.key}`}
            aria-selected={view === v.key}
            aria-controls="seo-agent-view"
            className={view === v.key ? "is-active" : ""}
            onClick={() => go(v.key, { p: null })}
          >
            {v.label}
            {counts[v.key] > 0 && <span className="n">{counts[v.key]}</span>}
          </button>
        ))}
      </div>

      <div
        id="seo-agent-view"
        role="tabpanel"
        aria-labelledby={`seo-view-${view}`}
        ref={fitRef}
        className={`seo-agent-view ${height ? "is-fit" : ""}`}
        style={height ? { height } : undefined}
      >
        {body}
      </div>

      {accepting && (
        <AcceptModal
          proposal={accepting}
          onClose={() => setAccepting(null)}
          onDone={(msg) => {
            setAccepting(null);
            setNotice(msg);
            setTick((n) => n + 1);
          }}
        />
      )}
    </div>
  );
}

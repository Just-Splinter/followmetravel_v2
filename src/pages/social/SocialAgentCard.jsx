import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Check as CheckIcon, Sparkles } from "lucide-react";
import { Badge } from "../../components/ops/OpsUI";
import { getSocialAgentRun, startSocialAgentRun } from "../../services/social";
import { formatCasa, networkOf } from "../../services/socialFormat";
import {
  AGENT_STEPS,
  AI_SETTINGS_PATH,
  agentPercent,
  agentStepIndex,
  agentStepLabel,
  agentWeeklyVolume,
  aiErrorText,
  dayName,
  isAiNotConfigured,
  isRunActive,
  nextAgentRun,
  normalizeAgentRun,
  normalizeAgentSettings,
} from "../../services/socialAi";
import { Help } from "./SocialShared";

const POLL_MS = 3000;

/**
 * Onglet Posts → « Agent Réseaux » : lance la proposition des posts de la
 * semaine (brouillons à valider), suit l'exécution en cours (étapes,
 * progression) et rappelle le lancement automatique réglé dans l'onglet Plan.
 */
export default function SocialAgentCard({ data, agentCount, onShowProposed }) {
  const latest = data.agentRuns?.[0] || null;
  const [live, setLive] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  // Exécution suivie : celle lancée ici, sinon la dernière de l'API.
  const run = live && (!latest || live.id === latest.id || new Date(live.startedAt || 0) >= new Date(latest.startedAt || 0)) ? live : latest;
  const active = isRunActive(run);
  const reload = data.reload;

  // En cours : nouvelle lecture toutes les 3 s ; à la fin, posts et exécutions rechargés.
  const runId = run?.id;
  useEffect(() => {
    if (!active || !runId) return undefined;
    let alive = true;
    const t = setTimeout(() => {
      getSocialAgentRun(runId)
        .then((r) => {
          if (!alive) return;
          const next = normalizeAgentRun(r);
          setLive(next);
          if (!isRunActive(next)) reload();
        })
        .catch(() => alive && setLive((x) => ({ ...(x || run) }))); // réessaie au prochain tour
    }, POLL_MS);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [active, runId, run, reload]);

  if (data.status === "loading" || data.status === "unavailable") return null;

  const settings = normalizeAgentSettings({ socialAgent: data.settings?.socialAgent });
  const volume = agentWeeklyVolume(data.settings?.plans || {});
  const next = nextAgentRun(settings);
  const unavailable = data.aiAvailable === false;
  // Réglages illisibles (conseiller) : le plan n'est pas connu ici, l'API décide.
  const noPlan = !!data.settings && !volume.posts;

  const start = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await startSocialAgentRun();
      const id = res?.id || res?.$id;
      setLive(normalizeAgentRun({ status: "running", step: "topics", ...(res && typeof res === "object" ? res : {}), id, startedAt: res?.startedAt || new Date().toISOString() }));
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };

  const stepIdx = run ? agentStepIndex(run.step) : -1;
  const pct = agentPercent(run);

  return (
    <section className="ops-card soc-agent" aria-labelledby="soc-agent-title">
      <div className="soc-agent-head">
        <span className="soc-agent-icon" aria-hidden="true"><Sparkles size={16} /></span>
        <div className="soc-agent-titles">
          <div className="soc-row">
            <h2 id="soc-agent-title" className="soc-h2">Agent Réseaux</h2>
            <Help label="Aide : Agent Réseaux">
              L'agent choisit les sujets (départs dans les 7 à 60 jours, en priorité ceux qui ont peu de places restantes ou un départ garanti,
              nouveautés du catalogue, Omra selon la saison, destinations peu mises en avant), en évitant ceux publiés ou programmés dans les 14
              derniers jours. Il rédige les légendes avec les prix et dates réels du catalogue, puis crée des <b>brouillons</b> répartis sur les
              créneaux du plan. Ouvrez chaque brouillon, vérifiez-le, puis soumettez-le pour validation.
            </Help>
          </div>
          <p className="soc-hint">
            Propose les posts de la semaine selon le plan
            {volume.posts ? ` (environ ${volume.posts} post${volume.posts > 1 ? "s" : ""}, ${volume.publications} publication${volume.publications > 1 ? "s" : ""} sur ${volume.networks.map((n) => networkOf(n).label).join(", ")})` : ""} :
            départs proches, dernières places, nouveautés, Omra. Rien n'est publié sans validation : il crée des brouillons à relire.
          </p>
        </div>
        <span className="soc-spacer" />
        <button type="button" className="res-btn primary" onClick={start} disabled={busy || active || unavailable || noPlan}>
          <Sparkles size={14} aria-hidden="true" /> {busy ? "Lancement…" : active ? "Proposition en cours…" : "Proposer les posts de la semaine"}
        </button>
      </div>

      {unavailable && <p className="soc-inline-msg warn">Disponible après la mise à jour de l'API.</p>}
      {!unavailable && noPlan && <p className="soc-inline-msg warn">Aucun réseau activé avec des posts par semaine : réglez d'abord le plan (onglet Plan).</p>}
      {error && (
        <p className="soc-inline-msg danger" role="alert">
          {aiErrorText(error, "Lancement impossible.")}
          {isAiNotConfigured(error) && <> <Link className="ops-link" to={AI_SETTINGS_PATH}>Ouvrir les Intégrations</Link></>}
        </p>
      )}
      {data.agentRunsError && !error && <p className="soc-inline-msg danger">{aiErrorText(data.agentRunsError, "Lecture des propositions impossible.")}</p>}

      {run && (
        <div className={`soc-agent-run st-${run.status}`} role={active ? "status" : undefined} aria-live={active ? "polite" : undefined}>
          <div className="soc-row">
            <Badge cls={run.status === "failed" ? "danger" : run.status === "done" ? "ok" : "info"}>{run.status === "done" ? "Terminée" : run.status === "failed" ? "Échec" : "En cours"}</Badge>
            <span className="soc-agent-when">
              {active ? agentStepLabel(run) : `${run.trigger === "auto" ? "Lancement automatique" : "Lancée"} le ${formatCasa(run.finishedAt || run.startedAt)}`}
              {run.createdBy && !active ? ` · ${run.createdBy}` : ""}
            </span>
          </div>
          {active && (
            <>
              <ol className="soc-agent-steps" aria-label="Étapes">
                {AGENT_STEPS.slice(0, 3).map((s, i) => (
                  <li key={s.key} className={i < stepIdx ? "is-done" : i === stepIdx ? "is-current" : ""}>
                    <span aria-hidden="true">{i < stepIdx ? <CheckIcon size={11} strokeWidth={2.5} /> : i + 1}</span>
                    {s.label}
                  </li>
                ))}
              </ol>
              <span className="soc-vw-bar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} aria-label="Progression de la proposition">
                <b style={{ width: `${Math.max(pct, 4)}%` }} />
              </span>
            </>
          )}
          {run.status === "done" && (
            <div className="soc-row">
              <span className="soc-grow">
                {run.summary.created
                  ? <><b>{run.summary.created} brouillon{run.summary.created > 1 ? "s" : ""} proposé{run.summary.created > 1 ? "s" : ""}</b> : relisez-les, puis soumettez-les pour validation.</>
                  : "Aucun brouillon créé : pas de sujet nouveau à proposer cette semaine."}
                {run.summary.text ? ` ${run.summary.text}` : ""}
              </span>
              {agentCount > 0 && <button type="button" className="res-btn small" onClick={onShowProposed}>Voir les posts proposés ({agentCount})</button>}
            </div>
          )}
          {run.status === "failed" && !run.errors.length && <p className="soc-inline-msg danger">La proposition a échoué : relancez-la.</p>}
          {run.errors.length > 0 && (
            <ul className={`soc-agent-errors ${run.status === "failed" ? "danger" : "warn"}`}>
              {run.errors.map((e) => <li key={e}>{e}</li>)}
            </ul>
          )}
        </div>
      )}

      {!unavailable && settings.supported && (
        <p className="soc-hint soc-agent-auto">
          {settings.autoWeekly
            ? <>Lancement automatique : chaque {dayName(settings.day).toLowerCase()} à {settings.hour} (heure du Maroc){next ? `, prochain le ${formatCasa(next, { weekday: "long", day: "numeric", month: "long" })}` : ""}. L'équipe reçoit une notification « Posts proposés à valider ».</>
            : <>Lancement automatique désactivé : il se règle dans l'onglet Plan (section « Agent Réseaux »).</>}
        </p>
      )}
    </section>
  );
}

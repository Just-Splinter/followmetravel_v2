import { useState } from "react";
import { Plus, Sparkles, Trash2 } from "lucide-react";
import { Card, Check, Loading } from "../../components/ops/OpsUI";
import { saveSocialSettings, socialError } from "../../services/social";
import { DAYS, LANGUAGES, NETWORK_KEYS, formatCasa, isTime, normalizePlan, normalizeSettings, offsetLabel, planCapacity } from "../../services/socialFormat";
import { networkRoute, routeShort } from "../../services/socialProviders";
import { agentSettingsErrors, agentSettingsPayload, agentWeeklyVolume, dayName, nextAgentRun, normalizeAgentSettings } from "../../services/socialAi";
import { Field, Help, NetworkDot, Unavailable } from "./SocialShared";
import SocialMusic from "./SocialMusic";

function PlanCard({ network, plan, onChange, ro, locked, route }) {
  const set = (k, v) => onChange({ ...plan, [k]: v });
  const toggleDay = (d) => set("days", plan.days.includes(d) ? plan.days.filter((x) => x !== d) : [...plan.days, d].sort());
  const toggleLang = (l) => set("languages", plan.languages.includes(l) ? plan.languages.filter((x) => x !== l) : [...plan.languages, l]);
  const setSlot = (i, v) => set("slots", plan.slots.map((s, j) => (j === i ? v : s)));
  const capacity = planCapacity(plan);
  const short = plan.enabled && plan.postsPerWeek > capacity;
  const id = `soc-plan-${network}`;

  return (
    <article className={`soc-plan ${plan.enabled ? "is-on" : ""}`} aria-labelledby={`${id}-title`}>
      <div className="soc-plan-head">
        <span id={`${id}-title`}><NetworkDot network={network} withLabel /></span>
        <span className={`soc-mode ${route.mode}`} title={route.issue || undefined}>{routeShort(route)}</span>
        <span className="soc-spacer" />
        <Check bare checked={plan.enabled} onChange={(v) => !locked && set("enabled", v)}>
          <span>{plan.enabled ? "Activé" : "Désactivé"}</span>
        </Check>
      </div>
      {plan.enabled && (
        <div className="soc-plan-body">
          <Field label="Posts par semaine" htmlFor={`${id}-ppw`} help="Objectif de publication. Il sert à vérifier que le plan prévoit assez de créneaux.">
            <input id={`${id}-ppw`} type="number" min={0} max={50} className="soc-input soc-short" value={plan.postsPerWeek} onChange={(e) => set("postsPerWeek", Math.max(0, Math.min(50, Number(e.target.value) || 0)))} disabled={ro} />
          </Field>
          <Field label="Jours de publication" help="Jours où un post peut être programmé sur ce réseau.">
            <div className="soc-days" role="group" aria-label="Jours de publication">
              {DAYS.map((d) => (
                <button key={d.n} type="button" className="soc-day" aria-pressed={plan.days.includes(d.n)} onClick={() => toggleDay(d.n)} disabled={ro} title={d.label} aria-label={d.label}>
                  {d.short}
                </button>
              ))}
            </div>
          </Field>
          <Field
            label={`Créneaux (heure du Maroc, ${offsetLabel(new Date())})`}
            help="Un créneau est une heure de publication conseillée, par exemple 12:30 (pause déjeuner) ou 19:00 (soirée), les moments où vos abonnés sont le plus en ligne. L'éditeur de post propose les prochains créneaux libres ; vous pouvez toujours choisir une autre heure."
          >
            <div className="soc-slot-list">
              {plan.slots.map((s, i) => (
                <span key={i} className="soc-slot">
                  <input type="time" className="soc-input soc-time" value={s} onChange={(e) => setSlot(i, e.target.value)} disabled={ro} aria-label={`Créneau ${i + 1}`} step={300} />
                  <button type="button" className="ops-icon-btn" onClick={() => set("slots", plan.slots.filter((_, j) => j !== i))} disabled={ro} aria-label={`Supprimer le créneau ${i + 1}`}><Trash2 size={14} /></button>
                </span>
              ))}
              {plan.slots.length < 6 && (
                <button type="button" className="res-btn small" onClick={() => set("slots", [...plan.slots, "18:00"])} disabled={ro}><Plus size={14} /> Ajouter un créneau</button>
              )}
            </div>
          </Field>
          <Field label="Langues" help="Langues dans lesquelles les légendes de ce réseau sont rédigées (« Créer avec l'IA » reprend ce choix par défaut).">
            <div className="soc-row">
              {LANGUAGES.map((l) => (
                <Check key={l.key} checked={plan.languages.includes(l.key)} onChange={() => toggleLang(l.key)}>{l.label}</Check>
              ))}
            </div>
          </Field>
          <p className={`soc-plan-cap ${short ? "warn" : ""}`}>
            {capacity} créneau{capacity > 1 ? "x" : ""} par semaine pour {plan.postsPerWeek} post{plan.postsPerWeek > 1 ? "s" : ""}
            {short ? " : ajoutez des jours ou des créneaux." : "."}
          </p>
        </div>
      )}
    </article>
  );
}

function PlanBody({ data, isAdmin }) {
  const unavailable = data.status === "unavailable";
  const [plans, setPlans] = useState(() => normalizeSettings(data.settings || {}).plans);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  const ro = !isAdmin || unavailable || !data.settings || busy;
  const original = JSON.stringify(normalizeSettings(data.settings || {}).plans);
  const dirty = JSON.stringify(Object.fromEntries(NETWORK_KEYS.map((n) => [n, normalizePlan(plans[n])]))) !== original;
  const badSlot = NETWORK_KEYS.some((n) => plans[n].enabled && plans[n].slots.some((s) => !isTime(s)));

  const save = async () => {
    setBusy(true);
    setMsg(null);
    try {
      const body = Object.fromEntries(NETWORK_KEYS.map((n) => [n, normalizePlan(plans[n])]));
      await saveSocialSettings({ plans: body });
      setMsg({ tone: "ok", text: "Plan enregistré." });
      data.reload();
    } catch (e) {
      setMsg({ tone: "danger", text: socialError(e, "Enregistrement impossible.") });
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      {unavailable && (
        <Unavailable>
          L'API en service n'enregistre pas encore le plan de publication. Après sa mise à jour, cet onglet fixe pour chaque réseau le rythme (posts par
          semaine), les jours, les heures de publication (heure du Maroc) et les langues.
        </Unavailable>
      )}
      {!isAdmin && !unavailable && <div className="ops-alert info">Le plan est modifiable par l'administrateur ; vous le voyez en lecture seule.</div>}
      {msg && <div className={`ops-alert ${msg.tone}`} role="status">{msg.text}</div>}
      <Card label="Plan de publication">
        <div className="soc-section-head">
          <h2 className="soc-h2">Plan de publication</h2>
          <Help label="Aide : plan">
            Activez les réseaux utilisés par l'agence : seuls ceux-là sont proposés dans l'éditeur de post. Pour chacun, fixez le rythme, les jours et
            les heures de publication. Pastille « Auto » : publication en direct (Facebook, Instagram, TikTok connectés) ; « Postiz » : via Postiz ;
            « Manuel » : à la main. Le mode de chaque réseau se choisit dans l'onglet Connexions.
          </Help>
        </div>
        <div className="soc-plans">
          {NETWORK_KEYS.map((n) => (
            <PlanCard
              key={n}
              network={n}
              plan={plans[n]}
              ro={ro}
              locked={!isAdmin || busy}
              route={networkRoute(n, { accounts: data.accounts, settings: data.settings, integrations: data.integrations })}
              onChange={(p) => setPlans((all) => ({ ...all, [n]: p }))}
            />
          ))}
        </div>
        <div className="soc-row soc-plan-foot">
          <button type="button" className="res-btn primary" onClick={save} disabled={ro || !dirty || badSlot}>{busy ? "Enregistrement…" : "Enregistrer le plan"}</button>
          {dirty && !ro && <span className="ops-muted">Modifications non enregistrées</span>}
          {badSlot && <span className="ops-danger-text">Un créneau est incomplet.</span>}
        </div>
      </Card>
    </>
  );
}

/** Agent Réseaux : lancement automatique chaque semaine (jour + heure du Maroc). */
function AgentSettings({ data, isAdmin }) {
  const initial = normalizeAgentSettings({ socialAgent: data.settings?.socialAgent });
  const [a, setA] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  const ro = !isAdmin || !initial.supported || busy;
  const dirty = a.autoWeekly !== initial.autoWeekly || a.day !== initial.day || a.hour !== initial.hour;
  const errs = agentSettingsErrors(a);
  const volume = agentWeeklyVolume(data.settings?.plans || {});
  const next = nextAgentRun(a);

  const save = async () => {
    setBusy(true);
    setMsg(null);
    try {
      await saveSocialSettings(agentSettingsPayload(a));
      setMsg({ tone: "ok", text: a.autoWeekly ? "Lancement automatique enregistré." : "Lancement automatique désactivé." });
      data.reload();
    } catch (e) {
      setMsg({ tone: "danger", text: socialError(e, "Enregistrement impossible.") });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card label="Agent Réseaux">
      <div id="agent-reseaux" className="soc-section-head soc-anchor">
        <h2 className="soc-h2"><Sparkles size={15} aria-hidden="true" className="soc-h2-icon" /> Agent Réseaux</h2>
        <Help label="Aide : Agent Réseaux">
          Chaque semaine, l'agent choisit les sujets (départs proches, dernières places, nouveautés, Omra), rédige les légendes à partir du catalogue
          réel et crée des <b>brouillons</b> sur les créneaux de ce plan. L'équipe (administrateurs et conseillers) reçoit la notification « Posts
          proposés à valider ». Il se lance aussi à la main depuis l'onglet Posts. Le modèle IA utilisé se choisit dans Paramètres → Intégrations →
          Modèles IA (« Agent Réseaux »).
        </Help>
      </div>
      <p className="soc-p">
        <b>Rien n'est publié sans validation</b> : l'agent ne fait que proposer des brouillons ; chacun doit être relu, soumis puis approuvé par un
        administrateur.{volume.posts ? ` Avec le plan actuel : environ ${volume.posts} post${volume.posts > 1 ? "s" : ""} par semaine (${volume.publications} publication${volume.publications > 1 ? "s" : ""}).` : ""}
      </p>
      {!initial.supported ? (
        <p className="soc-inline-msg warn soc-agent-set-msg">Disponible après la mise à jour de l'API : le lancement automatique se réglera ici.</p>
      ) : (
        <>
          {!isAdmin && <p className="soc-hint soc-agent-set-msg">Réglage modifiable par l'administrateur.</p>}
          {msg && <p className={`soc-inline-msg ${msg.tone} soc-agent-set-msg`} role="status">{msg.text}</p>}
          <div className="soc-agent-set">
            <Check checked={a.autoWeekly} onChange={(v) => !ro && setA((x) => ({ ...x, autoWeekly: v }))}>
              <span>Proposer automatiquement les posts chaque semaine</span>
            </Check>
            <Field label="Jour" htmlFor="soc-agent-day">
              <select id="soc-agent-day" className="soc-input" value={a.day} onChange={(e) => setA((x) => ({ ...x, day: Number(e.target.value) }))} disabled={ro || !a.autoWeekly}>
                {DAYS.map((d) => <option key={d.n} value={d.n}>{d.label}</option>)}
              </select>
            </Field>
            <Field label={`Heure (heure du Maroc, ${offsetLabel(new Date())})`} htmlFor="soc-agent-hour">
              <input id="soc-agent-hour" type="time" className="soc-input soc-time" value={a.hour} step={300} onChange={(e) => setA((x) => ({ ...x, hour: e.target.value }))} disabled={ro || !a.autoWeekly} />
            </Field>
          </div>
          <p className="soc-hint">
            {a.autoWeekly
              ? `Chaque ${dayName(a.day).toLowerCase()} à ${a.hour}${next ? ` — prochain lancement le ${formatCasa(next, { weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" })}` : ""}. Les brouillons sont répartis sur les créneaux libres des jours suivants.`
              : "Désactivé : l'agent ne se lance qu'à la main (onglet Posts → « Proposer les posts de la semaine »)."}
          </p>
          <div className="soc-row soc-plan-foot">
            <button type="button" className="res-btn primary" onClick={save} disabled={ro || !dirty || errs.length > 0}>{busy ? "Enregistrement…" : "Enregistrer"}</button>
            {dirty && !ro && <span className="ops-muted">Modifications non enregistrées</span>}
            {errs.length > 0 && <span className="ops-danger-text">{errs.join(" ")}</span>}
          </div>
        </>
      )}
    </Card>
  );
}

export default function SocialPlanTab(props) {
  if (props.data.status === "loading") return <Card><Loading variant="form" count={2} /></Card>;
  return (
    <>
      <PlanBody key={JSON.stringify(props.data.settings?.plans || null)} {...props} />
      {props.data.status !== "unavailable" && props.data.settings && <AgentSettings key={JSON.stringify(props.data.settings.socialAgent || null)} data={props.data} isAdmin={props.isAdmin} />}
      {props.data.status !== "unavailable" && <SocialMusic data={props.data} isAdmin={props.isAdmin} />}
    </>
  );
}

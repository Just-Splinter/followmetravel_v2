import { useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { Card, Check, Loading } from "../../components/ops/OpsUI";
import { saveSocialSettings, socialError } from "../../services/social";
import { DAYS, LANGUAGES, NETWORK_KEYS, isTime, normalizePlan, normalizeSettings, offsetLabel, planCapacity } from "../../services/socialFormat";
import { networkRoute, routeShort } from "../../services/socialProviders";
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
          <Field label="Langues" help="Langues dans lesquelles les légendes de ce réseau sont rédigées (rappel pour l'équipe ; la génération automatique viendra plus tard).">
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

export default function SocialPlanTab(props) {
  if (props.data.status === "loading") return <Card><Loading /></Card>;
  return (
    <>
      <PlanBody key={JSON.stringify(props.data.settings?.plans || null)} {...props} />
      {props.data.status !== "unavailable" && <SocialMusic data={props.data} isAdmin={props.isAdmin} />}
    </>
  );
}

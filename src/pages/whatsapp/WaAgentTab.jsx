import { Fragment, useEffect, useState } from "react";
import { Bot, Plus, Trash2 } from "lucide-react";
import { Badge, Card, Chips, ErrorNote } from "../../components/ops/OpsUI";
import { Field } from "../social/SocialShared";
import {
  AGENT_MODES, LANG_LABELS, TOOL_LABELS, WEEKDAYS, decisionMeta, deleteKnowledge, listRuns, saveKnowledge, simulate, usd,
} from "../../services/whatsapp";
import { Msg, SaveBar, Switch } from "./WaShared";
import { useSettingDraft } from "./useSettingDraft";
import WaConcierge from "./WaConcierge";
import { normalizeConcierge } from "./conciergeForm";

const SUB = [
  { key: "settings", label: "Réglages" },
  { key: "webchat", label: "Chat du site" },
  { key: "faq", label: "FAQ" },
  { key: "sim", label: "Simulateur" },
  { key: "runs", label: "Journal" },
];

function Slots({ slots, onChange, label }) {
  const list = slots || [];
  const set = (i, p) => onChange(list.map((s, k) => (k === i ? { ...s, ...p } : s)));
  return (
    <>
      <span>{label}</span>
      {list.length ? (
        list.slice(0, 2).map((s, i) => (
          <span key={i} className="wa-row">
            <input type="time" className="soc-input soc-time" value={s.from} onChange={(e) => set(i, { from: e.target.value })} aria-label={`${label} début`} />
            <input type="time" className="soc-input soc-time" value={s.to} onChange={(e) => set(i, { to: e.target.value })} aria-label={`${label} fin`} />
          </span>
        ))
      ) : (
        <span className="wa-muted">Fermé</span>
      )}
      {list.length < 2 ? <span /> : null}
      <span className="wa-row">
        {list.length < 2 && <button type="button" className="res-btn ghost small" onClick={() => onChange([...list, { from: "14:00", to: "18:00" }])}>+ plage</button>}
        {list.length > 0 && <button type="button" className="res-btn ghost small" onClick={() => onChange(list.slice(0, -1))}>−</button>}
      </span>
    </>
  );
}

function Settings({ overview, reload }) {
  const st = useSettingDraft("agent", overview.settings.agent, reload);
  const a = st.draft;
  const intents = overview.catalog?.intents || [];
  const deep = (path, value) =>
    st.setDraft((d) => {
      const next = structuredClone(d);
      let o = next;
      for (const k of path.slice(0, -1)) o = o[k];
      o[path[path.length - 1]] = value;
      return next;
    });
  return (
    <>
      <Card label="Assistant">
        <div className="wa-card-head">
          <div>
            <h2 className="wa-section-title">Assistant Asfari</h2>
            <p>Le même assistant répond sur WhatsApp et dans le chat du site. Il se présente comme assistant virtuel, ne cite que des prix, dates et liens fournis par le système (validateur), ne fait jamais de remise ni de confirmation de paiement ou d'annulation, et passe la main à un conseiller.</p>
          </div>
          <Badge cls={a.enabled ? "ok" : "muted"}>{a.enabled ? "Activé" : "Désactivé"}</Badge>
        </div>
        <div className="wa-form">
          <Switch checked={a.enabled} onChange={(v) => deep(["enabled"], v)}>Assistant activé (interrupteur général : désactivé, il ne prépare plus rien, nulle part)</Switch>
          <div className="wa-grid">
            <Field label="Nom" htmlFor="wa-pname"><input id="wa-pname" className="soc-input" value={a.persona.name} onChange={(e) => deep(["persona", "name"], e.target.value)} /></Field>
            <Field label="Ton" htmlFor="wa-ptone"><input id="wa-ptone" className="soc-input" value={a.persona.tone} onChange={(e) => deep(["persona", "tone"], e.target.value)} /></Field>
          </div>
          <Field label="Langues">
            <div className="wa-row">
              {Object.entries(LANG_LABELS).map(([k, l]) => (
                <Switch key={k} checked={a.persona.languages.includes(k)} onChange={(v) => deep(["persona", "languages"], v ? [...a.persona.languages, k] : a.persona.languages.filter((x) => x !== k))}>{l}</Switch>
              ))}
            </div>
          </Field>
        </div>
      </Card>
      <Card label="Modes">
        <h2 className="wa-section-title">Modes par canal</h2>
        <p className="soc-p">WhatsApp : un conseiller valide chaque réponse (suggestion). L'envoi automatique sur WhatsApp n'est pas encore disponible. Chat du site : automatique possible.</p>
        <div className="wa-form" style={{ marginTop: 10 }}>
          <Field label="Chat du site">
            <div className="wa-row">
              <Chips options={AGENT_MODES} value={a.web.mode} onChange={(v) => deep(["web", "mode"], v)} />
            </div>
          </Field>
          <Field label="WhatsApp, par intention">
            <div className="wa-bars">
              {intents.map((i) => (
                <div key={i.key} className="wa-row">
                  <span style={{ flex: "1 1 220px" }}>{i.label}</span>
                  <select className="soc-input" style={{ width: "auto" }} value={a.whatsapp.intents[i.key] === "auto" ? "suggestion" : a.whatsapp.intents[i.key]} onChange={(e) => deep(["whatsapp", "intents", i.key], e.target.value)} aria-label={`Mode WhatsApp : ${i.label}`}>
                    <option value="off">Désactivé (conseiller)</option>
                    <option value="suggestion">Suggestion</option>
                    <option value="auto" disabled>Automatique (bientôt)</option>
                  </select>
                </div>
              ))}
            </div>
          </Field>
        </div>
      </Card>
      <Card label="Garde-fous">
        <h2 className="wa-section-title">Garde-fous et escalade</h2>
        <div className="wa-form" style={{ marginTop: 10 }}>
          <div className="wa-grid">
            <Field label="Montant max. sans conseiller (DH)" htmlFor="wa-amt"><input id="wa-amt" type="number" min={0} className="soc-input" value={a.thresholds.maxAmount} onChange={(e) => deep(["thresholds", "maxAmount"], Number(e.target.value))} /></Field>
            <Field label="Voyageurs max. sans conseiller" htmlFor="wa-pax"><input id="wa-pax" type="number" min={1} className="soc-input" value={a.thresholds.maxPax} onChange={(e) => deep(["thresholds", "maxPax"], Number(e.target.value))} /></Field>
            <Field label="Tours de l'assistant max. par conversation" htmlFor="wa-turns"><input id="wa-turns" type="number" min={1} className="soc-input" value={a.escalation.maxAgentTurns} onChange={(e) => deep(["escalation", "maxAgentTurns"], Number(e.target.value))} /></Field>
            <Field label="Réponses max. par contact et par heure" htmlFor="wa-cap"><input id="wa-cap" type="number" min={1} className="soc-input" value={a.rateCapPerHour} onChange={(e) => deep(["rateCapPerHour"], Number(e.target.value))} /></Field>
            <Field label="Attente avant réponse WhatsApp (s)" htmlFor="wa-debw" hint="Regroupe les messages envoyés d'affilée en une seule réponse."><input id="wa-debw" type="number" min={0} className="soc-input" value={a.debounceSeconds.whatsapp} onChange={(e) => deep(["debounceSeconds", "whatsapp"], Number(e.target.value))} /></Field>
            <Field label="Attente avant réponse chat (s)" htmlFor="wa-debc"><input id="wa-debc" type="number" min={0} className="soc-input" value={a.debounceSeconds.web} onChange={(e) => deep(["debounceSeconds", "web"], Number(e.target.value))} /></Field>
          </div>
          <Switch checked disabled onChange={() => {}}>Omra : toujours un conseiller pour les prix (non désactivable)</Switch>
          <Field label="Mots-clés qui transfèrent à un conseiller" htmlFor="wa-kw" hint="Séparés par des virgules (FR, darija, arabe).">
            <input id="wa-kw" className="soc-input" value={a.escalation.keywords.join(", ")} onChange={(e) => deep(["escalation", "keywords"], e.target.value.split(",").map((s) => s.trim()).filter(Boolean))} />
          </Field>
          <Field label="Outils autorisés">
            <div className="wa-grid">
              {Object.entries(TOOL_LABELS).map(([k, l]) => (
                <Switch key={k} checked={a.tools[k] !== false} disabled={k === "handoff_to_human"} onChange={(v) => deep(["tools", k], v)}>{l}</Switch>
              ))}
            </div>
          </Field>
        </div>
      </Card>
      <Card label="Horaires">
        <h2 className="wa-section-title">Heures d'ouverture (heure du Maroc)</h2>
        <p className="soc-p">Hors horaires, l'assistant prévient qu'un conseiller répondra à la réouverture ; les alertes « client sans réponse » ne partent qu'aux heures d'ouverture.</p>
        <div className="wa-hours" style={{ marginTop: 10 }}>
          {WEEKDAYS.map((d) => <Slots key={d.key} label={d.label} slots={a.hours.week[d.key]} onChange={(v) => deep(["hours", "week", d.key], v)} />)}
        </div>
        <div className="wa-form" style={{ marginTop: 12 }}>
          <Switch checked={a.hours.ramadan.enabled} onChange={(v) => deep(["hours", "ramadan", "enabled"], v)}>Horaires du Ramadan</Switch>
          {a.hours.ramadan.enabled && (
            <>
              <div className="wa-row">
                <input type="date" className="soc-input soc-date" value={a.hours.ramadan.from} onChange={(e) => deep(["hours", "ramadan", "from"], e.target.value)} aria-label="Début du Ramadan" />
                <span>→</span>
                <input type="date" className="soc-input soc-date" value={a.hours.ramadan.to} onChange={(e) => deep(["hours", "ramadan", "to"], e.target.value)} aria-label="Fin du Ramadan" />
              </div>
              <div className="wa-hours"><Slots label="Jours ouverts" slots={a.hours.ramadan.slots} onChange={(v) => deep(["hours", "ramadan", "slots"], v)} /></div>
            </>
          )}
        </div>
      </Card>
      <div className="wa-row"><SaveBar state={st} label="Enregistrer les réglages de l'assistant" /></div>
    </>
  );
}

/** Réglage webchat envoyé à l'API : réglages du Concierge nettoyés (conciergeForm.js). */
const normalizeWebchat = (d) => (d.concierge ? { ...d, concierge: normalizeConcierge(d.concierge) } : d);

function Webchat({ overview, reload }) {
  const st = useSettingDraft("webchat", overview.settings.webchat, reload, normalizeWebchat);
  const w = st.draft;
  // API sans le Concierge : la clé `concierge` n'est ni lue ni renvoyée.
  const supported = !!overview.settings.webchat && "concierge" in overview.settings.webchat;
  return (
    <>
    <Card label="Chat du site">
      <div className="wa-card-head soc-anchor" id="wa-webchat">
        <div>
          <h2 className="wa-section-title">Chat du site (Concierge Assistant Asfari)</h2>
          <p>Barre de l'accueil et pastille « Discutez avec nous » sur les autres pages, avec WhatsApp dans le panneau. Chat fermé : bouton WhatsApp seul et recherche classique sur l'accueil. Le mode de l'assistant sur le site se règle dans « Réglages ». Assistant désactivé : le visiteur est prévenu qu'un conseiller répond depuis cet inbox.</p>
        </div>
        <Badge cls={w.enabled ? "ok" : "muted"}>{w.enabled ? "Ouvert" : "Fermé"}</Badge>
      </div>
      <div className="wa-form">
        <Switch checked={w.enabled} onChange={(v) => st.patch({ enabled: v })}>Chat ouvert sur le site</Switch>
        <Switch checked={w.askContact} onChange={(v) => st.patch({ askContact: v })}>Proposer de laisser nom et téléphone (prospect)</Switch>
        <Switch checked={w.offerWhatsapp} onChange={(v) => st.patch({ offerWhatsapp: v })}>Proposer de continuer sur WhatsApp</Switch>
        {["fr", "en", "ar"].map((l) => (
          <Field key={l} label={`Message d'accueil (${l.toUpperCase()})`} htmlFor={`wa-g-${l}`}>
            <textarea id={`wa-g-${l}`} className="soc-input" dir={l === "ar" ? "rtl" : "ltr"} rows={3} value={w.greeting[l]} onChange={(e) => st.patch((d) => ({ greeting: { ...d.greeting, [l]: e.target.value } }))} />
          </Field>
        ))}
      </div>
    </Card>
    <WaConcierge st={st} supported={supported} />
    <div className="wa-row"><SaveBar state={st} label="Enregistrer le chat du site" /></div>
    </>
  );
}

const EMPTY_FAQ = { topic: "", question: "", answerFr: "", answerAr: "", answerDarija: "", tags: [], validated: false };

function Knowledge({ overview, reload }) {
  const [edit, setEdit] = useState(null);
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);
  const list = overview.knowledge || [];
  const save = async () => {
    setBusy(true);
    setMsg(null);
    try {
      await saveKnowledge(edit);
      setEdit(null);
      setMsg({ tone: "ok", text: "Réponse enregistrée." });
      reload();
    } catch (e) {
      setMsg({ tone: "danger", text: e?.message || "Enregistrement impossible." });
    } finally {
      setBusy(false);
    }
  };
  const remove = async (id) => {
    if (!window.confirm("Supprimer cette réponse ?")) return;
    try {
      await deleteKnowledge(id);
      reload();
    } catch (e) {
      setMsg({ tone: "danger", text: e?.message || "Suppression impossible." });
    }
  };
  return (
    <Card label="FAQ de l'assistant">
      <div className="wa-card-head soc-anchor" id="wa-faq">
        <div>
          <h2 className="wa-section-title">FAQ validée</h2>
          <p>Seules les réponses validées sont utilisées par l'assistant (outil faq_search), avec les informations de la fiche agence (RIB, conditions d'annulation, acompte, passeports).</p>
        </div>
        <button type="button" className="res-btn small" onClick={() => setEdit({ ...EMPTY_FAQ })}><Plus size={13} /> Nouvelle réponse</button>
      </div>
      <Msg msg={msg} />
      {edit && (
        <div className="wa-form" style={{ marginBottom: 14 }}>
          <div className="wa-grid">
            <Field label="Thème" htmlFor="wa-f-topic"><input id="wa-f-topic" className="soc-input" value={edit.topic} onChange={(e) => setEdit({ ...edit, topic: e.target.value })} placeholder="Paiement, Omra, Documents…" /></Field>
            <Field label="Question" htmlFor="wa-f-q"><input id="wa-f-q" className="soc-input" value={edit.question} onChange={(e) => setEdit({ ...edit, question: e.target.value })} /></Field>
          </div>
          <Field label="Réponse (français)" htmlFor="wa-f-fr"><textarea id="wa-f-fr" className="soc-input" rows={3} value={edit.answerFr} onChange={(e) => setEdit({ ...edit, answerFr: e.target.value })} /></Field>
          <Field label="Réponse (arabe)" htmlFor="wa-f-ar"><textarea id="wa-f-ar" className="soc-input" dir="rtl" rows={3} value={edit.answerAr} onChange={(e) => setEdit({ ...edit, answerAr: e.target.value })} /></Field>
          <Field label="Réponse (darija)" htmlFor="wa-f-da"><textarea id="wa-f-da" className="soc-input" rows={3} value={edit.answerDarija} onChange={(e) => setEdit({ ...edit, answerDarija: e.target.value })} /></Field>
          <Field label="Mots-clés" htmlFor="wa-f-tags"><input id="wa-f-tags" className="soc-input" value={(edit.tags || []).join(", ")} onChange={(e) => setEdit({ ...edit, tags: e.target.value.split(",").map((s) => s.trim()).filter(Boolean) })} /></Field>
          <Switch checked={edit.validated} onChange={(v) => setEdit({ ...edit, validated: v })}>Réponse validée (utilisable par l'assistant)</Switch>
          <div className="wa-row">
            <button type="button" className="res-btn primary small" disabled={busy || !edit.topic.trim() || !edit.question.trim()} onClick={save}>Enregistrer</button>
            <button type="button" className="res-btn ghost small" onClick={() => setEdit(null)}>Annuler</button>
          </div>
        </div>
      )}
      <div className="wa-table-wrap">
        <table className="ops-table">
          <thead><tr><th>Thème</th><th>Question</th><th>Langues</th><th>État</th><th /></tr></thead>
          <tbody>
            {list.map((k) => (
              <tr key={k.id}>
                <td>{k.topic}</td>
                <td>{k.question}</td>
                <td className="wa-muted">{[k.answerFr && "FR", k.answerAr && "AR", k.answerDarija && "Darija"].filter(Boolean).join(" · ") || "—"}</td>
                <td>{k.validated ? <Badge cls="ok">Validée</Badge> : <Badge cls="warn">Brouillon</Badge>}</td>
                <td style={{ textAlign: "right", whiteSpace: "nowrap" }}>
                  <button type="button" className="res-btn ghost small" onClick={() => setEdit({ ...k })}>Modifier</button>
                  <button type="button" className="res-btn ghost small" onClick={() => remove(k.id)} aria-label="Supprimer"><Trash2 size={13} /></button>
                </td>
              </tr>
            ))}
            {!list.length && <tr><td colSpan={5} className="wa-muted">Aucune réponse : commencez par l'acompte, le RIB, l'annulation, les documents et l'Omra.</td></tr>}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

function ToolCalls({ calls }) {
  if (!Array.isArray(calls) || !calls.length) return <p className="wa-muted" style={{ margin: 0 }}>Aucun outil appelé.</p>;
  return (
    <div className="wa-bars">
      {calls.map((c, i) => (
        <details key={i} className="wa-tool">
          <summary>{TOOL_LABELS[c.name] || c.name}{c.error ? " — erreur" : ""} <span className="wa-muted">({c.ms} ms)</span></summary>
          <span className="wa-muted">Entrée</span>
          <pre className="wa-pre">{JSON.stringify(c.args, null, 2)}</pre>
          <span className="wa-muted">Résultat</span>
          <pre className="wa-pre">{JSON.stringify(c.result, null, 2)}</pre>
        </details>
      ))}
    </div>
  );
}

function Simulator() {
  const [channel, setChannel] = useState("whatsapp");
  const [thread, setThread] = useState([]);
  const [text, setText] = useState("");
  const [out, setOut] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const send = async () => {
    const body = text.trim();
    if (!body) return;
    const next = [...thread, { role: "user", text: body }];
    setThread(next);
    setText("");
    setBusy(true);
    setError(null);
    try {
      const r = await simulate(channel, next);
      setOut(r);
      if (r.reply) setThread([...next, { role: "assistant", text: r.reply }]);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card label="Simulateur">
      <div className="wa-card-head">
        <div>
          <h2 className="wa-section-title">Simulateur</h2>
          <p>Testez l'assistant comme un client : rien n'est envoyé, aucun prospect ni rappel n'est créé. Les outils lisent les vraies données (catalogue, prix serveur).</p>
        </div>
        <Chips options={[{ key: "whatsapp", label: "WhatsApp" }, { key: "web", label: "Chat du site" }]} value={channel} onChange={setChannel} />
        <button type="button" className="res-btn ghost small" onClick={() => { setThread([]); setOut(null); }}>Recommencer</button>
      </div>
      <div className="wa-sim">
        <div className="wa-form">
          <div className="wa-sim-thread">
            {thread.map((m, i) => <div key={i} className={`wa-msg ${m.role === "user" ? "in" : "out agent"}`}>{m.text}</div>)}
            {busy && <span className="wa-muted">L'assistant réfléchit…</span>}
          </div>
          <textarea className="soc-input" rows={2} value={text} onChange={(e) => setText(e.target.value)} placeholder="Ex. : Salam, bch7al Istanbul l 2 f mars ?" onKeyDown={(e) => (e.key === "Enter" && !e.shiftKey ? (e.preventDefault(), send()) : null)} aria-label="Message du client simulé" />
          <div className="wa-row"><button type="button" className="res-btn primary small" disabled={busy || !text.trim()} onClick={send}><Bot size={13} /> Envoyer au simulateur</button></div>
          <ErrorNote error={error} />
        </div>
        <div className="wa-form">
          {out ? (
            <>
              <div className="wa-row">
                <b>Décision :</b> <span>{out.decision}</span>
              </div>
              <dl className="wa-kv">
                <dt>Intention</dt><dd>{out.intent || "—"}</dd>
                <dt>Langue</dt><dd>{out.lang || "—"}</dd>
                <dt>Modèle</dt><dd>{out.provider ? `${out.provider} / ${out.model}` : "—"}</dd>
                <dt>Tokens</dt><dd>{out.tokensIn} + {out.tokensOut}</dd>
                <dt>Coût estimé</dt><dd>{usd(out.costUsd)}</dd>
                <dt>Durée</dt><dd>{out.latencyMs} ms</dd>
                {out.handoff && <><dt>Transfert</dt><dd>{out.handoff.reason}{out.handoff.summary ? ` — ${out.handoff.summary}` : ""}</dd></>}
                {out.error && <><dt>Erreur</dt><dd className="ops-danger-text">{out.error}</dd></>}
              </dl>
              {out.validation && !out.validation.ok && (
                <ul className="wa-issues">{out.validation.issues.map((i, k) => <li key={k}>{i.detail}</li>)}</ul>
              )}
              {out.validation?.ok && <p className="soc-inline-msg ok">Validateur : réponse conforme (montants {out.validation.amounts.join(", ") || "aucun"}, dates {out.validation.dates.join(", ") || "aucune"}).</p>}
              <ToolCalls calls={out.tools} />
            </>
          ) : (
            <p className="wa-muted">La trace du tour (outils, validateur, décision) s'affiche ici.</p>
          )}
        </div>
      </div>
    </Card>
  );
}

function Runs() {
  const [decision, setDecision] = useState("");
  const [runs, setRuns] = useState(null);
  const [error, setError] = useState(null);
  const [open, setOpen] = useState(null);
  useEffect(() => {
    let alive = true;
    listRuns({ decision: decision || undefined, limit: 100 })
      .then((r) => alive && setRuns(r.runs || []))
      .catch((e) => alive && setError(e));
    return () => {
      alive = false;
    };
  }, [decision]);
  const total = (runs || []).reduce((s, r) => s + (Number(r.costUsd) || 0), 0);
  return (
    <Card flush label="Journal de l'assistant">
      <div className="ops-card-bar">
        <h2 className="wa-section-title">Journal des tours de l'assistant</h2>
        <span className="ops-spacer" />
        <span className="wa-muted">Coût affiché : {usd(total)}</span>
        <select className="soc-input" style={{ width: "auto" }} value={decision} onChange={(e) => setDecision(e.target.value)} aria-label="Filtrer par décision">
          <option value="">Toutes les décisions</option>
          {["pending", "sent", "edited", "auto_sent", "rejected", "blocked", "handoff", "error", "simulated"].map((d) => <option key={d} value={d}>{decisionMeta(d).label}</option>)}
        </select>
      </div>
      <ErrorNote error={error} />
      <div className="wa-table-wrap">
        <table className="ops-table">
          <thead><tr><th>Date</th><th>Canal</th><th>Décision</th><th>Intention</th><th>Modèle</th><th className="num">Tokens</th><th className="num">Coût</th><th className="num">Durée</th></tr></thead>
          <tbody>
            {(runs || []).map((r) => (
              <Fragment key={r.id}>
                <tr className="is-clickable" onClick={() => setOpen(open === r.id ? null : r.id)}>
                  <td className="nowrap">{new Date(r.createdAt).toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short" })}</td>
                  <td>{r.channel === "web" ? "Site" : "WhatsApp"}{r.mode === "simulation" ? " (simulation)" : ""}</td>
                  <td><Badge cls={decisionMeta(r.decision).cls}>{decisionMeta(r.decision).label}</Badge></td>
                  <td>{r.intent || "—"}</td>
                  <td className="wa-mono">{r.model || "—"}</td>
                  <td className="num">{(r.tokensIn || 0) + (r.tokensOut || 0)}</td>
                  <td className="num">{usd(r.costUsd)}</td>
                  <td className="num">{r.latencyMs ? `${(r.latencyMs / 1000).toFixed(1)} s` : "—"}</td>
                </tr>
                {open === r.id && (
                  <tr className="is-open">
                    <td colSpan={8}>
                      <div className="wa-form">
                        {r.proposedReply && <><b>Réponse proposée</b><pre className="wa-pre">{r.proposedReply}</pre></>}
                        {r.finalReply && r.finalReply !== r.proposedReply && <><b>Réponse envoyée</b><pre className="wa-pre">{r.finalReply}</pre></>}
                        {r.handoffReason && <span>Motif : {r.handoffReason}</span>}
                        {r.validator?.issues?.length > 0 && <ul className="wa-issues">{r.validator.issues.map((i, k) => <li key={k}>{i.detail}</li>)}</ul>}
                        {r.error && <span className="ops-danger-text">{r.error}</span>}
                        {r.input?.messages && <><b>Entrée (derniers messages)</b><pre className="wa-pre">{JSON.stringify(r.input.messages, null, 2)}</pre></>}
                        <b>Outils</b>
                        <ToolCalls calls={r.toolCalls} />
                      </div>
                    </td>
                  </tr>
                )}
              </Fragment>
            ))}
            {runs && !runs.length && <tr><td colSpan={8} className="wa-muted">Aucun tour.</td></tr>}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

/** Onglet Agent (administrateur) : réglages, chat du site, FAQ, simulateur, journal complet (outils, coûts). */
export default function WaAgentTab({ overview, reload }) {
  const [sub, setSub] = useState("settings");
  return (
    <>
      <div className="wa-sub-tabs"><Chips options={SUB} value={sub} onChange={setSub} /></div>
      {sub === "settings" && <Settings overview={overview} reload={reload} />}
      {sub === "webchat" && <Webchat overview={overview} reload={reload} />}
      {sub === "faq" && <Knowledge overview={overview} reload={reload} />}
      {sub === "sim" && <Simulator />}
      {sub === "runs" && <Runs />}
    </>
  );
}

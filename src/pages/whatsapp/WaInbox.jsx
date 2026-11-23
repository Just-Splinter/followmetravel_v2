import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { ArrowLeft, Bot, FileText, MessageCircle, Paperclip, RefreshCw, Send, StickyNote, Trash2, UserCheck } from "lucide-react";
import db, { Collections } from "../../services/database";
import { Badge, Chips, Empty, ErrorNote, SearchField } from "../../components/ops/OpsUI";
import { dateFr, money } from "../../services/opsFormat";
import {
  CHANNEL_LABELS, MESSAGE_STATUS, ORIGIN_LABELS, VIEWS, addNote, approveSuggestion, decisionMeta, deleteConversations, getConversation, listConversations,
  mappingRows, msgTime, programmeChoices, regenerateSuggestion, rejectSuggestion, replyConversation, sendProgramme, sendTemplate, slotLabel, updateConversation, windowState,
} from "../../services/whatsapp";
import { Msg, Switch } from "./WaShared";
import { ConfirmDialog } from "../../components/UI";
import { AdminListSkeleton, AdminThreadSkeleton } from "../../components/skeleton/AdminSkeletons";

const POLL_MS = 5_000;

/** Lien cliquable dans un message (texte brut sinon : jamais de HTML du client). */
function Linkified({ text }) {
  const parts = String(text || "").split(/(https?:\/\/[^\s<>"')\]]+)/g);
  return parts.map((p, i) => (/^https?:\/\//.test(p) ? <a key={i} href={p} target="_blank" rel="noreferrer noopener">{p}</a> : <span key={i}>{p}</span>));
}

function ChannelDot({ channel }) {
  return <span className={`wa-chan ${channel}`} title={CHANNEL_LABELS[channel]} aria-label={CHANNEL_LABELS[channel]}>{channel === "web" ? "Web" : "WA"}</span>;
}

function ConversationList({ list, current, onOpen, wweb }) {
  if (!list.length) return <Empty icon={MessageCircle} title="Aucune conversation">Les messages WhatsApp et du chat du site arrivent ici.</Empty>;
  return list.map((c) => (
    <button key={c.id} type="button" className="wa-conv" aria-current={c.id === current} onClick={() => onOpen(c.id)}>
      <span className="wa-conv-top">
        <ChannelDot channel={c.channel} />
        <span className="wa-conv-name">{c.name}</span>
        {c.unread > 0 && <span className="wa-unread" aria-label={`${c.unread} non lu(s)`}>{c.unread}</span>}
        <span className="wa-conv-time">{c.lastMessageAt ? msgTime(c.lastMessageAt) : ""}</span>
      </span>
      <span className="wa-conv-last">{c.lastBody || "—"}</span>
      <span className="wa-conv-tags">
        {c.pendingSuggestions > 0 && <Badge cls="warn">Réponse à valider</Badge>}
        {c.handoff && <Badge cls="info">Transférée</Badge>}
        {c.channel === "whatsapp" && !c.windowOpen && <Badge cls="muted">{wweb ? "Jamais écrit" : "Hors 24 h"}</Badge>}
        {c.status === "closed" && <Badge cls="muted">Fermée</Badge>}
        {c.intent && <Badge cls="muted">{c.intent}</Badge>}
      </span>
    </button>
  ));
}

function MessageBubble({ m }) {
  const cls = m.direction === "note" ? "note" : m.direction === "out" ? `out ${m.origin === "agent" ? "agent" : m.origin === "system" ? "system" : ""}` : "in";
  return (
    <div className={`wa-msg ${cls} ${m.status === "failed" ? "failed" : ""}`}>
      {m.direction === "note" && <b>Note interne · </b>}
      {m.templateName && <b>[Modèle {m.templateName}] </b>}
      {m.mediaName && (
        <span className="wa-msg-file">
          <FileText size={13} aria-hidden="true" /> {m.mediaName}
        </span>
      )}
      {m.body ? <Linkified text={m.body} /> : m.type !== "text" ? <i>[{m.type}]</i> : null}
      {m.transcript && m.transcript !== m.body && <span className="wa-msg-transcript">Transcription : {m.transcript}</span>}
      {/* Concierge du site : cartes d'offres et puces montrées au visiteur (aperçu compact). */}
      {Array.isArray(m.cards) && m.cards.length > 0 && (
        <span className="wa-msg-transcript">
          {m.cards.length > 1 ? `${m.cards.length} cartes montrées` : "1 carte montrée"} : {m.cards.map((c) => `${c.title}${c.fromPrice ? ` (dès ${Number(c.fromPrice).toLocaleString("fr-FR")} DH)` : ""}`).join(" · ")}
        </span>
      )}
      {m.ask && Array.isArray(m.ask.options) && m.ask.options.length > 0 && (
        <span className="wa-msg-transcript">Puces : {m.ask.options.map((o) => o.label).join(" · ")}</span>
      )}
      {m.mediaUrl && (
        <span className="wa-msg-transcript">
          <a href={m.mediaUrl} target="_blank" rel="noreferrer noopener">Ouvrir le média{m.mediaType ? ` (${m.mediaType})` : ""}</a>
        </span>
      )}
      <span className="wa-msg-meta">
        <span>{ORIGIN_LABELS[m.origin] || m.origin}{m.author ? ` · ${m.author}` : ""}</span>
        <span>{msgTime(m.at)}</span>
        {m.direction === "out" && m.status && <span>{MESSAGE_STATUS[m.status] || m.status}</span>}
        {m.error && <span className="err">{m.error}</span>}
      </span>
    </div>
  );
}

function Suggestion({ run, windowOpen, onSend, onEdit, onReject, onRegenerate, busy }) {
  const blocked = run.decision === "blocked";
  const issues = run.validator?.issues || [];
  return (
    <div className={`wa-suggest ${blocked ? "blocked" : ""}`}>
      <div className="wa-row">
        <Bot size={15} aria-hidden="true" />
        <b style={{ fontSize: 13 }}>{blocked ? "Réponse de l'assistant bloquée par le validateur" : "Réponse proposée par l'assistant"}</b>
        <Badge cls={decisionMeta(run.decision).cls}>{decisionMeta(run.decision).label}</Badge>
        {run.intent && <Badge cls="muted">{run.intent}</Badge>}
      </div>
      {run.proposedReply ? <div className="wa-suggest-text"><Linkified text={run.proposedReply} /></div> : <p className="wa-muted" style={{ margin: 0 }}>Pas de réponse proposée{run.handoffReason ? ` : ${run.handoffReason}` : ""}.</p>}
      {issues.length > 0 && (
        <ul className="wa-issues">
          {issues.map((i, k) => <li key={k}>{i.detail}</li>)}
        </ul>
      )}
      {(run.attachments || []).map((a) => (
        <p key={a.packageId} className="wa-muted wa-suggest-file" style={{ margin: 0 }}>
          <Paperclip size={13} aria-hidden="true" /> Programme « {a.title || a.packageId} » : part en fichier juste après la réponse.
        </p>
      ))}
      {blocked && run.proposedReply && <p className="wa-muted" style={{ margin: 0 }}>Modifiez la réponse (vérifiez prix, dates et liens) avant de l'envoyer.</p>}
      <div className="wa-row">
        <button type="button" className="res-btn primary small" disabled={busy || blocked || !run.proposedReply || !windowOpen} onClick={onSend} title={!windowOpen ? "Fenêtre de 24 h fermée : envoyez un modèle" : undefined}>
          <Send size={13} /> Envoyer
        </button>
        <button type="button" className="res-btn small" disabled={busy || !run.proposedReply} onClick={onEdit}>Modifier</button>
        <button type="button" className="res-btn ghost small" disabled={busy} onClick={onReject}>Rejeter</button>
        <span className="soc-spacer" />
        <button type="button" className="res-btn ghost small" disabled={busy} onClick={onRegenerate} title="Demander une nouvelle proposition"><RefreshCw size={13} /> Nouvelle proposition</button>
      </div>
    </div>
  );
}

/**
 * « Envoyer le programme » (WhatsApp Web) : voyage ou programme Omra, envoyé
 * en fichier. Brochure partageable si elle existe, sinon le programme PDF
 * de l'agence. Catalogue chargé à la première ouverture.
 */
function ProgrammeSender({ onSend, busy, suggestedId }) {
  const [open, setOpen] = useState(false);
  const [choices, setChoices] = useState(null);
  const [error, setError] = useState(null);
  const [id, setId] = useState("");
  const [caption, setCaption] = useState("");

  const toggle = async () => {
    const next = !open;
    setOpen(next);
    if (!next || choices) return;
    try {
      const res = await db.listAll(Collections.PRODUCTS);
      const list = programmeChoices(res.documents ?? res);
      setChoices(list);
      setId((cur) => cur || (list.some((c) => c.id === suggestedId) ? suggestedId : ""));
    } catch (e) {
      setError(e?.message || "Catalogue indisponible.");
    }
  };

  const picked = choices?.find((c) => c.id === id);
  const groups = choices ? [...new Set(choices.map((c) => c.group))] : [];
  return (
    <div className="wa-programme">
      <button type="button" className="res-btn ghost small" onClick={toggle} aria-expanded={open} disabled={busy}>
        <Paperclip size={13} /> Envoyer le programme
      </button>
      {open && (
        <div className="wa-programme-box">
          {error && <p className="soc-inline-msg danger">{error}</p>}
          {!choices && !error && <span className="wa-muted">Chargement du catalogue…</span>}
          {choices && (
            <>
              <select className="soc-input" value={id} onChange={(e) => setId(e.target.value)} aria-label="Voyage ou programme Omra">
                <option value="">Choisir un voyage ou une Omra…</option>
                {groups.map((g) => (
                  <optgroup key={g} label={g}>
                    {choices.filter((c) => c.group === g).map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
                  </optgroup>
                ))}
              </select>
              {picked && (
                <span className="wa-muted">
                  {picked.brochure === "shareable" ? "Fichier envoyé : la brochure du programme." : picked.brochure === "private" ? "Brochure non partageable : le programme PDF de l'agence sera envoyé." : "Pas de brochure : le programme PDF de l'agence sera envoyé."}
                </span>
              )}
              <input className="soc-input" value={caption} onChange={(e) => setCaption(e.target.value)} placeholder={picked ? `Légende (par défaut : « Programme : ${picked.label} »)` : "Légende (facultative)"} aria-label="Légende du fichier" maxLength={1000} />
              <div className="wa-row">
                <button
                  type="button"
                  className="res-btn primary small"
                  disabled={busy || !id}
                  onClick={async () => {
                    if (await onSend(id, caption.trim())) {
                      setOpen(false);
                      setCaption("");
                    }
                  }}
                >
                  <Send size={13} /> Envoyer le fichier
                </button>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}

function TemplateSender({ templates, variables, onSend, busy }) {
  const approved = templates.filter((t) => t.status === "APPROVED");
  const [choice, setChoice] = useState("");
  const [values, setValues] = useState({});
  const tpl = approved.find((t) => `${t.name}|${t.language}` === choice) || null;
  const rows = tpl ? mappingRows(tpl.slots, tpl.mapping) : [];
  if (!approved.length) return <p className="soc-inline-msg warn">Fenêtre de 24 h fermée et aucun modèle approuvé : synchronisez les modèles (onglet Modèles).</p>;
  return (
    <div className="wa-form">
      <div className="wa-row">
        <select className="soc-input" style={{ maxWidth: 320 }} value={choice} onChange={(e) => { setChoice(e.target.value); setValues({}); }} aria-label="Modèle à envoyer">
          <option value="">Choisir un modèle approuvé…</option>
          {approved.map((t) => <option key={`${t.name}|${t.language}`} value={`${t.name}|${t.language}`}>{t.name} ({t.language}, {t.category})</option>)}
        </select>
        <button type="button" className="res-btn primary small" disabled={!tpl || busy} onClick={() => onSend({ name: tpl.name, language: tpl.language, values })}>
          <Send size={13} /> Envoyer le modèle
        </button>
      </div>
      {tpl && (
        <>
          <p className="wa-muted" style={{ margin: 0, whiteSpace: "pre-wrap" }}>{tpl.body}</p>
          {rows.map((r) => {
            const v = variables.find((x) => x.key === r.source);
            return (
              <div key={`${r.component}${r.index ?? ""}${r.key}`} className="wa-map">
                <span>{slotLabel(r)}</span>
                <input
                  className="soc-input"
                  placeholder={r.source ? `${v?.label || r.source} (rempli depuis le dossier si vide)` : "Valeur"}
                  value={values[r.source || r.key] || ""}
                  onChange={(e) => setValues((s) => ({ ...s, [r.source || r.key]: e.target.value }))}
                />
              </div>
            );
          })}
        </>
      )}
    </div>
  );
}

function ClientPanel({ detail }) {
  const c = detail.contact;
  const conv = detail.conversation;
  return (
    <div className="wa-side">
      <section>
        <h3>Contact</h3>
        <dl className="wa-kv">
          <dt>Nom</dt><dd>{c?.name || "—"}</dd>
          <dt>Téléphone</dt><dd>{c?.phone || "—"}</dd>
          {c?.email && <><dt>Email</dt><dd>{c.email}</dd></>}
          <dt>Suivi dossier</dt><dd>{c?.utility?.optIn ? <Badge cls="ok">Accepté</Badge> : <Badge cls="muted">Non</Badge>}</dd>
          <dt>Offres</dt><dd>{c?.marketing?.status === "opted_in" ? <Badge cls="ok">Acceptées</Badge> : c?.marketing?.status === "stopped" ? <Badge cls="danger">Arrêtées</Badge> : <Badge cls="muted">Non</Badge>}</dd>
          {c?.blocked && <><dt>État</dt><dd><Badge cls="danger">Bloqué</Badge></dd></>}
        </dl>
      </section>
      <section>
        <h3>Conversation</h3>
        <dl className="wa-kv">
          <dt>Canal</dt><dd>{CHANNEL_LABELS[conv.channel]}</dd>
          <dt>Origine</dt><dd>{conv.source || "—"}{conv.page ? ` · ${conv.page}` : ""}</dd>
          {conv.intent && <><dt>Intention</dt><dd>{conv.intent}</dd></>}
          {conv.handoffReason && <><dt>Transfert</dt><dd>{conv.handoffReason}</dd></>}
          {conv.summary && <><dt>Résumé</dt><dd>{conv.summary}</dd></>}
          {conv.callbackAt && <><dt>Rappel</dt><dd>demandé le {dateFr(conv.callbackAt)}</dd></>}
          <dt>Liens envoyés</dt><dd>{conv.bookingLinks || 0}</dd>
          {conv.leadClientId && <><dt>Prospect</dt><dd><Link to="/dashboard/clients" className="ops-link">Fiche client</Link></dd></>}
        </dl>
      </section>
      <section>
        <h3>Dossiers</h3>
        {!detail.client?.reservations?.length && <p className="wa-muted" style={{ margin: 0 }}>Aucun dossier relié (numéro ou compte).</p>}
        <div className="wa-bars">
          {(detail.client?.reservations || []).map((r) => (
            <div key={r.id} className="wa-resa">
              <div className="wa-row">
                <Link to={`/dashboard/reservations?open=${encodeURIComponent(r.id)}`} className="ops-link"><b>{r.ref || r.id}</b></Link>
                <Badge cls="muted">{r.status}</Badge>
              </div>
              <span>{r.packageTitle}{r.travelStart ? ` · départ ${dateFr(r.travelStart)}` : ""}{r.pax ? ` · ${r.pax} pers.` : ""}</span>
              <span>Total {money(r.total)} · payé {money(r.paid)} · reste <b>{money(r.remaining)}</b>{r.overdue > 0 ? <span className="ops-danger-text"> · {money(r.overdue)} en retard</span> : null}</span>
              {r.installments?.length > 0 && (
                <ul>
                  {r.installments.map((i, k) => <li key={k}>{i.label} — {dateFr(i.dueDate)} — {money(i.amount)}{i.remaining > 0 ? ` (reste ${money(i.remaining)})` : " (payée)"}</li>)}
                </ul>
              )}
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}

/**
 * Inbox : liste (filtres), fil, réponse proposée par l'assistant (Envoyer /
 * Modifier / Rejeter), modèle hors fenêtre de 24 h, notes internes,
 * attribution, prise en main. Relu toutes les 5 s.
 */
export default function WaInbox({ overview, userId, isAdmin = false }) {
  const [params, setParams] = useSearchParams();
  const current = params.get("c");
  const [view, setView] = useState("all");
  const [channel, setChannel] = useState("");
  const [q, setQ] = useState("");
  const [status, setStatus] = useState("open");
  const [list, setList] = useState(null);
  const [listError, setListError] = useState(null);
  const [detail, setDetail] = useState(null);
  const [detailError, setDetailError] = useState(null);
  const [text, setText] = useState("");
  const [mode, setMode] = useState("reply"); // reply | note | edit
  const [editRun, setEditRun] = useState(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  const [toDelete, setToDelete] = useState(null); // { ids, message }
  const [listNote, setListNote] = useState(null);
  const threadRef = useRef(null);
  const lastCount = useRef(0);

  const open = useCallback((id) => setParams((p) => {
    if (id) p.set("c", id);
    else p.delete("c");
    return p;
  }, { replace: true }), [setParams]);

  const loadList = useCallback(() =>
    listConversations({ view: view === "all" ? undefined : view, channel: channel || undefined, q: q.trim() || undefined, status })
      .then((res) => {
        setList(res.conversations || []);
        setListError(null);
      })
      .catch((e) => setListError(e)), [view, channel, q, status]);

  const loadDetail = useCallback(() => {
    if (!current) return Promise.resolve();
    return getConversation(current)
      .then((d) => {
        setDetail(d);
        setDetailError(null);
      })
      .catch((e) => setDetailError(e));
  }, [current]);

  useEffect(() => {
    loadList();
    const t = setInterval(() => document.visibilityState === "visible" && loadList(), POLL_MS);
    return () => clearInterval(t);
  }, [loadList]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- conversation changée : fil vidé puis relu
    setDetail(null);
    setText("");
    setMode("reply");
    setEditRun(null);
    setMsg(null);
    lastCount.current = 0;
    if (!current) return undefined;
    loadDetail();
    const t = setInterval(() => document.visibilityState === "visible" && loadDetail(), POLL_MS);
    return () => clearInterval(t);
  }, [current, loadDetail]);

  // Lu : à l'ouverture d'une conversation avec des messages non lus.
  const unread = list?.find((c) => c.id === current)?.unread || 0;
  useEffect(() => {
    if (current && unread > 0) updateConversation(current, { read: true }).catch(() => {});
  }, [current, unread]);

  // Défilement en bas quand un message arrive.
  useEffect(() => {
    const n = detail?.messages?.length || 0;
    if (n !== lastCount.current && threadRef.current) threadRef.current.scrollTop = threadRef.current.scrollHeight;
    lastCount.current = n;
  }, [detail]);

  const act = async (fn, ok) => {
    setBusy(true);
    setMsg(null);
    try {
      const res = await fn();
      // `ok` : texte, ou fonction du résultat → texte ou { tone, text }.
      const note = typeof ok === "function" ? ok(res) : ok;
      if (note) setMsg(typeof note === "string" ? { tone: "ok", text: note } : note);
      await Promise.all([loadDetail(), loadList()]);
      return true;
    } catch (e) {
      setMsg({ tone: "danger", text: e?.message || "Action impossible." });
      return false;
    } finally {
      setBusy(false);
    }
  };

  const conv = detail?.conversation;
  const win = useMemo(() => windowState(conv), [conv]);
  const run = detail?.suggestion || null;

  const submit = async () => {
    const body = text.trim();
    if (!body) return;
    let done;
    if (mode === "note") done = await act(() => addNote(current, body), "Note ajoutée.");
    else if (mode === "edit" && editRun) done = await act(() => approveSuggestion(editRun, body), "Réponse modifiée envoyée.");
    else done = await act(() => replyConversation(current, body));
    if (done) {
      setText("");
      setMode("reply");
      setEditRun(null);
    }
  };

  const confirmDelete = async () => {
    const { ids } = toDelete;
    setToDelete(null);
    setBusy(true);
    try {
      const res = await deleteConversations(ids);
      if (ids.includes(current)) open(null);
      setListNote({ tone: "ok", text: `${res.deleted} conversation${res.deleted > 1 ? "s supprimées" : " supprimée"}.` });
      await loadList();
    } catch (e) {
      setListNote({ tone: "danger", text: e?.message || "Suppression impossible." });
    } finally {
      setBusy(false);
    }
  };

  const team = overview?.team || [];
  const viewOptions = VIEWS.map((v) => ({ key: v.key, label: v.label }));

  return (
    <div className={`wa-inbox ${current ? "has-open" : ""}`}>
      <section className="wa-col list" aria-label="Conversations">
        <div className="wa-col-head">
          <SearchField small value={q} onChange={setQ} placeholder="Nom, numéro, résumé…" label="Rechercher une conversation" />
          <div className="wa-row">
            <select className="soc-input" style={{ flex: "1 1 120px" }} value={channel} onChange={(e) => setChannel(e.target.value)} aria-label="Canal">
              <option value="">Tous les canaux</option>
              <option value="whatsapp">WhatsApp</option>
              <option value="web">Chat du site</option>
            </select>
            <select className="soc-input" style={{ flex: "1 1 100px" }} value={status} onChange={(e) => setStatus(e.target.value)} aria-label="État">
              <option value="open">Ouvertes</option>
              <option value="closed">Fermées</option>
              <option value="all">Toutes</option>
            </select>
          </div>
          <div className="wa-filters"><Chips options={viewOptions} value={view} onChange={setView} /></div>
          {isAdmin && list?.length > 0 && (
            <button
              type="button"
              className="res-btn small danger wa-del-all"
              disabled={busy}
              onClick={() => setToDelete({
                ids: list.map((c) => c.id),
                message: `Supprimer définitivement les ${list.length} conversation${list.length > 1 ? "s" : ""} affichée${list.length > 1 ? "s" : ""} (messages et réponses de l'assistant compris) ? Cette action est irréversible.`,
              })}
            >
              <Trash2 size={13} /> Supprimer les {list.length} affichée{list.length > 1 ? "s" : ""}
            </button>
          )}
          <Msg msg={listNote} />
        </div>
        <div className="wa-col-body">
          <ErrorNote error={listError} />
          {list === null ? <AdminListSkeleton label="Chargement des conversations…" rows={7} /> : <ConversationList list={list} current={current} onOpen={open} wweb={overview?.settings?.connection?.provider === "wweb"} />}
        </div>
      </section>

      <section className="wa-col thread" aria-label="Fil de la conversation">
        {!current && <div className="wa-empty-thread">Choisissez une conversation.</div>}
        {current && detailError && <div style={{ padding: 12 }}><ErrorNote error={detailError} /></div>}
        {current && !detail && !detailError && <AdminThreadSkeleton label="Chargement de la conversation…" />}
        {detail && conv && (
          <>
            <div className="wa-thread-head">
              <div className="wa-thread-title">
                <button type="button" className="res-btn ghost small wa-back" onClick={() => open(null)} aria-label="Retour à la liste"><ArrowLeft size={14} /></button>
                <ChannelDot channel={conv.channel} />
                <h2>{detail.contact?.name || detail.contact?.phone || (conv.channel === "web" ? "Visiteur du site" : "Contact WhatsApp")}</h2>
                <span className={`wa-window ${win.open ? "open" : "closed"}`}>{win.label}</span>
                {conv.owner === "agent" && !conv.agentDisabled ? <Badge cls="info">Assistant actif</Badge> : <Badge cls="muted">Conseiller</Badge>}
                {conv.typing && <Badge cls="warn">L'assistant prépare une réponse…</Badge>}
              </div>
              <div className="wa-thread-actions">
                <select
                  className="soc-input"
                  style={{ width: "auto", maxWidth: 200 }}
                  aria-label="Attribuer à"
                  value={conv.assignedTo || ""}
                  disabled={busy}
                  onChange={(e) => act(() => updateConversation(current, { assignedTo: e.target.value || null }), "Attribution mise à jour.")}
                >
                  <option value="">Non attribuée</option>
                  {team.map((m) => <option key={m.id} value={m.id}>{m.id === userId ? `${m.name} (moi)` : m.name}</option>)}
                </select>
                {conv.owner === "agent" ? (
                  <button type="button" className="res-btn small" disabled={busy} onClick={() => act(() => updateConversation(current, { action: "takeover" }), "Vous avez pris la main : l'assistant ne propose plus de réponse.")}>
                    <UserCheck size={13} /> Prendre la main
                  </button>
                ) : (
                  <button type="button" className="res-btn small" disabled={busy} onClick={() => act(() => updateConversation(current, { action: "handback" }), "Conversation rendue à l'assistant.")}>
                    <Bot size={13} /> Rendre à l'assistant
                  </button>
                )}
                <Switch checked={!conv.agentDisabled} disabled={busy} onChange={(v) => act(() => updateConversation(current, { agentDisabled: !v }), v ? "Assistant réactivé pour cette conversation." : "Assistant coupé pour cette conversation.")}>
                  Assistant
                </Switch>
                <button type="button" className="res-btn ghost small" disabled={busy} onClick={() => act(() => updateConversation(current, { status: conv.status === "closed" ? "open" : "closed" }))}>
                  {conv.status === "closed" ? "Rouvrir" : "Fermer"}
                </button>
                {isAdmin && (
                  <button
                    type="button"
                    className="res-btn ghost small danger"
                    disabled={busy}
                    aria-label="Supprimer la conversation"
                    onClick={() => setToDelete({ ids: [current], message: "Supprimer définitivement cette conversation (messages et réponses de l'assistant compris) ? Cette action est irréversible." })}
                  >
                    <Trash2 size={13} /> Supprimer
                  </button>
                )}
              </div>
            </div>
            <div className="wa-thread" ref={threadRef}>
              {detail.messages.map((m) => <MessageBubble key={m.id} m={m} />)}
            </div>
            {run && mode !== "edit" && (
              <Suggestion
                run={run}
                windowOpen={win.open}
                busy={busy}
                onSend={() => act(() => approveSuggestion(run.id), (r) => {
                  const failed = (r?.files || []).filter((f) => !f.ok);
                  if (failed.length) return { tone: "danger", text: `Réponse envoyée, mais le programme n'est pas parti : ${failed[0].error || "erreur"}. Réessayez avec « Envoyer le programme ».` };
                  return r?.files?.length ? "Réponse et programme envoyés." : "Réponse envoyée.";
                })}
                onEdit={() => {
                  setMode("edit");
                  setEditRun(run.id);
                  setText(run.proposedReply || "");
                }}
                onReject={() => act(() => rejectSuggestion(run.id), "Proposition rejetée.")}
                onRegenerate={() => act(() => regenerateSuggestion(current), "Nouvelle proposition demandée.")}
              />
            )}
            {!run && conv.owner === "agent" && (
              <div className="wa-row" style={{ padding: "0 14px" }}>
                <button type="button" className="res-btn ghost small" disabled={busy} onClick={() => act(() => regenerateSuggestion(current), "Proposition demandée à l'assistant.")}>
                  <Bot size={13} /> Demander une proposition à l'assistant
                </button>
              </div>
            )}
            <div className="wa-composer">
              <div className="wa-row">
                <button type="button" className={`ops-chip`} aria-pressed={mode !== "note"} onClick={() => setMode(editRun ? "edit" : "reply")}><Send size={13} /> {mode === "edit" ? "Modifier la proposition" : "Répondre"}</button>
                <button type="button" className="ops-chip" aria-pressed={mode === "note"} onClick={() => setMode("note")}><StickyNote size={13} /> Note interne</button>
                {mode === "edit" && <button type="button" className="res-btn ghost small" onClick={() => { setMode("reply"); setEditRun(null); setText(""); }}>Annuler la modification</button>}
              </div>
              {mode !== "note" && !win.open && win.wweb ? (
                <p className="soc-inline-msg info">{win.label}. Pour protéger le numéro de l'agence, aucun message ne lui est envoyé avant qu'il écrive (ou que la conversation soit reliée à son dossier).</p>
              ) : mode !== "note" && !win.open ? (
                <TemplateSender templates={overview?.templates || []} variables={overview?.catalog?.variables || []} busy={busy} onSend={(t) => act(() => sendTemplate(current, t), "Modèle envoyé.")} />
              ) : (
                <>
                  <textarea
                    className="soc-input"
                    value={text}
                    onChange={(e) => setText(e.target.value)}
                    placeholder={mode === "note" ? "Note visible par l'équipe seulement" : "Votre réponse au client"}
                    onKeyDown={(e) => (e.key === "Enter" && (e.ctrlKey || e.metaKey) ? submit() : null)}
                    aria-label={mode === "note" ? "Note interne" : "Réponse"}
                  />
                  {mode !== "note" && conv.channel === "whatsapp" && win.wweb && (
                    <ProgrammeSender
                      busy={busy}
                      suggestedId={conv.packageId || null}
                      onSend={(packageId, caption) => act(() => sendProgramme(current, packageId, caption || undefined), (r) => (r?.source === "brochure" ? "Brochure envoyée." : "Programme PDF envoyé."))}
                    />
                  )}
                  <div className="wa-row">
                    <button type="button" className="res-btn primary small" disabled={busy || !text.trim()} onClick={submit}>
                      {mode === "note" ? "Ajouter la note" : mode === "edit" ? "Envoyer la réponse modifiée" : "Envoyer"}
                    </button>
                    {mode !== "note" && <span className="wa-muted">Une réponse humaine met l'assistant en pause sur cette conversation.</span>}
                  </div>
                </>
              )}
              <Msg msg={msg} />
            </div>
          </>
        )}
      </section>

      <section className="wa-col side" aria-label="Fiche client">
        <div className="wa-col-body">{detail ? <ClientPanel detail={detail} /> : <p className="wa-muted" style={{ padding: 12 }}>Fiche du client de la conversation.</p>}</div>
      </section>
      {toDelete && <ConfirmDialog message={toDelete.message} onConfirm={confirmDelete} onCancel={() => setToDelete(null)} />}
    </div>
  );
}

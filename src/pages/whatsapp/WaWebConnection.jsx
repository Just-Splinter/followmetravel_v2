// WhatsApp → Automatisations : choix du fournisseur (API officielle Kapso ou
// WhatsApp Web par QR code), connexion WhatsApp Web en direct (QR code,
// numéro, déconnexion, redémarrage), garde-fous anti-blocage et textes locaux
// des notifications. Tout passe par l'API (/v1/chat-admin/wweb/*) : le
// navigateur ne connaît ni l'adresse du service WhatsApp Web ni son secret.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { LogOut, Pause, Play, RefreshCw, RotateCcw, Smartphone } from "lucide-react";
import { Badge, Card } from "../../components/ops/OpsUI";
import { Field } from "../social/SocialShared";
import {
  GUARDRAIL_FIELDS, PROVIDERS, clampGuardrails, getWwebStatus, insertVariable, localTextVars, previewLocalText, setProvider, sinceLabel, wwebLogout,
  wwebRestart, wwebResume, wwebView,
} from "../../services/whatsapp";
import { AdminOnly, Msg, SaveBar, Switch } from "./WaShared";
import { useSettingDraft } from "./useSettingDraft";

const POLL_MS = 3000;

/** Choix du fournisseur : un seul actif à la fois. */
export function ProviderCard({ overview, isAdmin, reload }) {
  const current = overview.settings.connection?.provider || "kapso";
  const configured = !!overview.connection?.wwebConfigured;
  const [choice, setChoice] = useState(current);
  const [accept, setAccept] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  const changed = choice !== current;
  const save = async () => {
    setBusy(true);
    setMsg(null);
    try {
      await setProvider(choice);
      setMsg({ tone: "ok", text: choice === "wweb" ? "WhatsApp Web activé : scannez le QR code ci-dessous." : "API officielle (Kapso) activée." });
      setAccept(false);
      reload();
    } catch (e) {
      setMsg({ tone: "danger", text: e?.message || "Changement impossible." });
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card label="Fournisseur WhatsApp">
      <div className="wa-card-head">
        <div>
          <h2 className="wa-section-title">Fournisseur WhatsApp</h2>
          <p>Un seul fournisseur envoie les messages : notifications du dossier, réponses de l'inbox, suggestions de l'assistant. Les conversations, les consentements et les heures calmes restent les mêmes.</p>
        </div>
        <Badge cls={current === "wweb" ? "warn" : "ok"}>Actif : {PROVIDERS.find((p) => p.key === current)?.label}</Badge>
      </div>
      {!isAdmin && <AdminOnly />}
      <fieldset className="wa-providers" disabled={!isAdmin || busy}>
        <legend className="wa-sr">Fournisseur des messages WhatsApp</legend>
        {PROVIDERS.map((p) => {
          const unavailable = p.key === "wweb" && !configured;
          return (
            <label key={p.key} className={`wa-provider ${choice === p.key ? "is-selected" : ""} ${unavailable ? "is-disabled" : ""}`}>
              <input type="radio" name="wa-provider" value={p.key} checked={choice === p.key} disabled={unavailable} onChange={() => setChoice(p.key)} />
              <span>
                <b>{p.label}</b> {p.key === current && <Badge cls="ok">Actif</Badge>} {unavailable && <Badge cls="muted">Service non installé</Badge>}
                <span className="wa-provider-text">{p.text}</span>
              </span>
            </label>
          );
        })}
      </fieldset>
      {isAdmin && changed && choice === "wweb" && (
        <div className="soc-inline-msg warn" style={{ marginTop: 10 }}>
          <Switch checked={accept} onChange={setAccept}>
            J'ai compris : WhatsApp peut restreindre ou bannir un numéro automatisé. Les garde-fous (délais, plafonds, pas d'offres, pas de numéro inconnu) réduisent ce risque sans le supprimer.
          </Switch>
        </div>
      )}
      {isAdmin && (
        <div className="wa-row" style={{ marginTop: 10 }}>
          <button type="button" className="res-btn primary small" disabled={!changed || busy || (choice === "wweb" && !accept)} onClick={save}>
            {busy ? "Changement…" : "Utiliser ce fournisseur"}
          </button>
          {changed && !busy && <button type="button" className="res-btn ghost small" onClick={() => setChoice(current)}>Annuler</button>}
          <Msg msg={msg} />
        </div>
      )}
    </Card>
  );
}

/** État du service WhatsApp Web, relu toutes les 3 s tant que la page est visible. */
function useWwebStatus() {
  const [res, setRes] = useState(null);
  const [error, setError] = useState(null);
  const alive = useRef(true);
  const refresh = useCallback(async () => {
    try {
      const r = await getWwebStatus();
      if (alive.current) {
        setRes(r);
        setError(null);
      }
    } catch (e) {
      if (alive.current) setError(e);
    }
  }, []);
  useEffect(() => {
    alive.current = true;
    const first = setTimeout(() => void refresh(), 0);
    const t = setInterval(() => {
      if (document.visibilityState === "visible") void refresh();
    }, POLL_MS);
    return () => {
      alive.current = false;
      clearTimeout(first);
      clearInterval(t);
    };
  }, [refresh]);
  return { res, error, refresh };
}

/** Connexion WhatsApp Web en direct : QR code, numéro, dernière activité, actions. */
export function WwebConnectionCard({ overview, isAdmin, reload }) {
  const { res, error, refresh } = useWwebStatus();
  const conn = useSettingDraft("connection", overview.settings.connection, reload);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  const view = useMemo(() => (error ? { tone: "danger", title: "État illisible", text: error.message || "Lecture impossible.", qr: null, canRestart: false, canLogout: false } : wwebView(res)), [res, error]);
  const guard = res?.guard;
  const usage = res?.usage;
  const g = overview.settings.wweb?.guardrails;
  const w = res?.worker;

  const act = async (fn, ok) => {
    setBusy(true);
    setMsg(null);
    try {
      await fn();
      setMsg({ tone: "ok", text: ok });
      await refresh();
    } catch (e) {
      setMsg({ tone: "danger", text: e?.message || "Action impossible." });
    } finally {
      setBusy(false);
    }
  };
  const logout = () => {
    if (!window.confirm("Déconnecter WhatsApp Web ? L'appareil disparaît de « Appareils connectés » sur le téléphone ; il faudra scanner un nouveau QR code pour reprendre les envois.")) return;
    void act(wwebLogout, "Appareil déconnecté.");
  };

  return (
    <Card label="Connexion WhatsApp Web">
      <div className="wa-card-head soc-anchor" id="wa-wweb">
        <div>
          <h2 className="wa-section-title">Connexion WhatsApp Web</h2>
          <p>Le numéro de l'agence est relié comme un ordinateur. Le téléphone doit rester allumé et connecté à Internet ; ne le déconnectez pas de « Appareils connectés ».</p>
        </div>
        <Badge cls={view.tone}>{view.title}</Badge>
      </div>
      {!isAdmin && <AdminOnly />}

      {guard?.paused && (
        <div className="soc-inline-msg danger wa-row" role="alert" style={{ marginBottom: 12 }}>
          <Pause size={14} aria-hidden="true" />
          <span style={{ flex: "1 1 240px" }}>
            <b>Envois suspendus</b> {guard.since ? `(${sinceLabel(guard.since)})` : ""} : {guard.reason || "voir l'état ci-dessous"}.
            {guard.kind === "logout" ? " Ils reprennent seuls après un nouveau scan du QR code." : guard.kind === "banned" ? " Lisez docs/whatsapp-web.md avant toute reprise." : ""}
          </span>
          {isAdmin && guard.kind !== "logout" && (
            <button type="button" className="res-btn small" disabled={busy} onClick={() => act(wwebResume, "Envois repris.")}>
              <Play size={13} /> Reprendre les envois
            </button>
          )}
        </div>
      )}

      <div className="wa-wweb">
        <div className="wa-wweb-qr" aria-live="polite">
          {view.qr ? (
            <img src={view.qr.dataUrl} width={240} height={240} alt="QR code de connexion WhatsApp Web, à scanner avec le téléphone de l'agence" />
          ) : (
            <div className="wa-wweb-qr-empty">
              <Smartphone size={28} aria-hidden="true" />
              <span>{w?.state === "ready" ? "Connecté" : view.title}</span>
            </div>
          )}
        </div>
        <div className="wa-form" style={{ flex: "1 1 280px", minWidth: 0 }}>
          <p className="soc-p" role="status">{view.text}</p>
          {view.qr && (
            <ol className="wa-steps-list">
              <li>Ouvrez WhatsApp sur le téléphone de l'agence.</li>
              <li>Menu <b>⋮</b> (Android) ou <b>Réglages</b> (iPhone) › <b>Appareils connectés</b> › <b>Connecter un appareil</b>.</li>
              <li>Visez ce QR code. Il se renouvelle tout seul toutes les 20 secondes environ.</li>
            </ol>
          )}
          <dl className="wa-kv">
            <dt>Numéro connecté</dt>
            <dd>{w?.me?.number ? `+${w.me.number}${w.me.pushname ? ` (${w.me.pushname})` : ""}` : "—"}</dd>
            <dt>Dernière activité</dt>
            <dd>{sinceLabel(w?.lastActivityAt)}</dd>
            {w?.lastError && w.state !== "ready" && (<><dt>Dernière erreur</dt><dd>{w.lastError}</dd></>)}
            {usage && g && (<><dt>Notifications envoyées</dt><dd>{usage.sentLastHour} / {g.maxPerHour} cette heure · {usage.sentLastDay} / {g.maxPerDay} sur 24 h{usage.cap ? " — plafond atteint, la file attend" : ""}</dd></>)}
          </dl>
          {isAdmin && (
            <div className="wa-row">
              <button type="button" className="res-btn small" disabled={busy || !view.canRestart} onClick={() => act(wwebRestart, "Redémarrage demandé : nouvel état dans quelques secondes.")}>
                <RotateCcw size={13} /> Redémarrer
              </button>
              <button type="button" className="res-btn ghost small" disabled={busy || !view.canLogout} onClick={logout}>
                <LogOut size={13} /> Déconnecter
              </button>
              <button type="button" className="res-btn ghost small" disabled={busy} onClick={() => void refresh()} aria-label="Relire l'état maintenant">
                <RefreshCw size={13} />
              </button>
            </div>
          )}
          <Msg msg={msg} />
          <Switch checked={conn.draft.enabled} disabled={!isAdmin} onChange={(v) => conn.patch({ enabled: v })}>
            Envois WhatsApp activés (interrupteur général : notifications, réponses)
          </Switch>
          {isAdmin && <SaveBar state={conn} />}
        </div>
      </div>
    </Card>
  );
}

function TextEditor({ trigger, value, onChange, variables, disabled }) {
  const fr = useRef(null);
  const ar = useRef(null);
  const [lang, setLang] = useState("fr");
  const ref = lang === "fr" ? fr : ar;
  const text = value[lang] || "";
  const vars = localTextVars(text, variables);
  const insert = (key) => {
    const el = ref.current;
    const { text: next, caret } = insertVariable(text, key, el?.selectionStart, el?.selectionEnd);
    onChange({ ...value, [lang]: next });
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(caret, caret);
    });
  };
  return (
    <div className="wa-form">
      <div className="wa-sub-tabs" role="group" aria-label="Langue du texte">
        <button type="button" className="ops-chip" aria-pressed={lang === "fr"} onClick={() => setLang("fr")}>Français</button>
        <button type="button" className="ops-chip" aria-pressed={lang === "ar"} onClick={() => setLang("ar")}>Arabe {value.ar ? "" : "(vide : le français part)"}</button>
      </div>
      <Field label={`Texte envoyé — ${trigger.label} (${lang === "fr" ? "français" : "arabe"})`} htmlFor={`wa-txt-${lang}`} hint="1 500 caractères au plus. Une variable sans valeur pour un dossier : la notification ne part pas (motif dans la file d'envoi).">
        {lang === "fr" ? (
          <textarea id="wa-txt-fr" ref={fr} className="soc-input" rows={9} maxLength={1500} value={value.fr || ""} disabled={disabled} onChange={(e) => onChange({ ...value, fr: e.target.value })} />
        ) : (
          <textarea id="wa-txt-ar" ref={ar} dir="rtl" lang="ar" className="soc-input" rows={9} maxLength={1500} value={value.ar || ""} disabled={disabled} onChange={(e) => onChange({ ...value, ar: e.target.value })} />
        )}
      </Field>
      {vars.unknown.length > 0 && <p className="soc-inline-msg danger" role="alert">Variable(s) inconnue(s) : {vars.unknown.map((k) => `{{${k}}}`).join(", ")}.</p>}
      <div>
        <span className="soc-field-label">Insérer une variable</span>
        <div className="wa-vars">
          {variables.map((v) => (
            <button key={v.key} type="button" className={`ops-chip ${vars.used.includes(v.key) ? "is-used" : ""}`} disabled={disabled} title={`${v.label} — ex. ${v.example}`} onClick={() => insert(v.key)}>
              {v.label}
            </button>
          ))}
        </div>
      </div>
      <div>
        <span className="soc-field-label">Aperçu (valeurs d'exemple)</span>
        <div className="wa-msg out wa-preview" dir={lang === "ar" ? "rtl" : "ltr"}>{previewLocalText(text || value.fr, variables) || "—"}</div>
      </div>
    </div>
  );
}

/** Garde-fous anti-blocage et textes des notifications (un seul réglage : `wweb`). */
export function WwebSettingsCards({ overview, isAdmin, reload, selected, onSelect }) {
  const cat = overview.catalog?.wweb || {};
  const bounds = cat.bounds || {};
  const st = useSettingDraft("wweb", overview.settings.wweb, reload, (d) => ({ ...d, guardrails: clampGuardrails(d.guardrails, bounds) }));
  const triggers = overview.catalog?.triggers || [];
  const variables = overview.catalog?.variables || [];
  const [own, setOwn] = useState(triggers[0]?.key || "");
  const sel = selected || own;
  const setSel = (k) => (onSelect ? onSelect(k) : setOwn(k));
  const g = st.draft.guardrails;
  const setG = (p) => st.patch((d) => ({ guardrails: { ...d.guardrails, ...p } }));
  const trigger = triggers.find((t) => t.key === sel) || triggers[0];
  const value = (trigger && st.draft.texts?.[trigger.key]) || { fr: "", ar: "" };
  const def = (trigger && cat.defaultTexts?.[trigger.key]) || null;
  const isDefault = def && def.fr === value.fr && def.ar === value.ar;
  return (
    <>
      <Card label="Garde-fous anti-blocage">
        <div className="wa-card-head">
          <div>
            <h2 className="wa-section-title">Garde-fous anti-blocage</h2>
            <p>WhatsApp repère les envois en série. Ces règles s'appliquent aux notifications automatiques ; les réponses aux clients qui écrivent ne sont pas retardées. Toujours actif : jamais de message à un numéro qui ne nous a pas écrit, sauf une notification de suivi de son dossier.</p>
          </div>
        </div>
        {!isAdmin && <AdminOnly />}
        <div className="wa-grid">
          {GUARDRAIL_FIELDS.map((f) => {
            const [min, max] = bounds[f.key] || f.fallback;
            return (
              <Field key={f.key} label={f.label} htmlFor={`wa-g-${f.key}`} hint={`Entre ${min} et ${max}${cat.defaultGuardrails ? ` · conseillé : ${cat.defaultGuardrails[f.key]}` : ""}.`}>
                <input id={`wa-g-${f.key}`} type="number" inputMode="numeric" min={min} max={max} className="soc-input soc-short" value={g?.[f.key] ?? ""} disabled={!isAdmin} onChange={(e) => setG({ [f.key]: e.target.value === "" ? "" : Number(e.target.value) })} />
              </Field>
            );
          })}
        </div>
        <div className="wa-form" style={{ marginTop: 12 }}>
          <Switch checked={!!g?.strictKnownContacts} disabled={!isAdmin} onChange={(v) => setG({ strictKnownContacts: v })}>
            Plus prudent : même une notification de dossier attend que le client nous ait écrit une première fois
          </Switch>
          <Switch checked={!!g?.allowMarketing} disabled={!isAdmin} onChange={(v) => setG({ allowMarketing: v })}>
            Autoriser les relances commerciales (« Réservation abandonnée ») — déconseillé : premier motif de blocage
          </Switch>
          {isAdmin && <SaveBar state={st} />}
        </div>
      </Card>

      <Card label="Textes des notifications WhatsApp Web">
        <div className="wa-card-head soc-anchor" id="wa-wweb-texts">
          <div>
            <h2 className="wa-section-title">Textes des notifications</h2>
            <p>Avec WhatsApp Web, pas de modèle Meta : chaque notification part avec ce texte, rempli avec les valeurs du dossier. Textes repris des modèles de l'agence (docs/whatsapp-modeles.md).</p>
          </div>
        </div>
        {!isAdmin && <AdminOnly />}
        {trigger ? (
          <div className="wa-texts">
            <Field label="Notification" htmlFor="wa-txt-trigger">
              <select id="wa-txt-trigger" className="soc-input" value={trigger.key} onChange={(e) => setSel(e.target.value)}>
                {triggers.map((t) => (
                  <option key={t.key} value={t.key}>{t.label}{t.category === "MARKETING" ? " (offre)" : ""}</option>
                ))}
              </select>
            </Field>
            <p className="wa-muted" style={{ margin: 0 }}>{trigger.description}</p>
            <TextEditor key={trigger.key} trigger={trigger} value={value} variables={variables} disabled={!isAdmin} onChange={(v) => st.patch((d) => ({ texts: { ...d.texts, [trigger.key]: v } }))} />
            {isAdmin && (
              <div className="wa-row">
                <button type="button" className="res-btn ghost small" disabled={!def || isDefault} onClick={() => st.patch((d) => ({ texts: { ...d.texts, [trigger.key]: { ...def } } }))}>
                  Rétablir le texte proposé
                </button>
              </div>
            )}
            {isAdmin && <SaveBar state={st} />}
          </div>
        ) : (
          <p className="wa-muted">Catalogue des notifications indisponible.</p>
        )}
      </Card>
    </>
  );
}

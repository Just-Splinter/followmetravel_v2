import { useEffect, useState } from "react";
import { Copy, RefreshCw } from "lucide-react";
import { Badge, Card, ErrorNote } from "../../components/ops/OpsUI";
import { Field } from "../social/SocialShared";
import { WEBHOOK_URL, listOutbox, reconcileNow, testConnection, triggersUsing } from "../../services/whatsapp";
import { AdminOnly, Msg, SaveBar, Switch } from "./WaShared";
import { useSettingDraft } from "./useSettingDraft";
import { ProviderCard, WwebConnectionCard, WwebSettingsCards } from "./WaWebConnection";

const OUTBOX_STATUS = { pending: ["En attente", "warn"], sending: ["Envoi…", "info"], sent: ["Envoyé", "ok"], failed: ["Échec", "danger"], skipped: ["Non envoyé", "muted"], cancelled: ["Annulé", "muted"] };

function Connection({ overview, isAdmin, reload }) {
  const conn = overview.connection;
  const st = useSettingDraft("connection", overview.settings.connection, reload);
  const [test, setTest] = useState(null);
  const [busy, setBusy] = useState(false);
  const run = async (fn, label) => {
    setBusy(true);
    setTest(null);
    try {
      const r = await fn();
      setTest(label(r));
    } catch (e) {
      setTest({ tone: "danger", text: e?.message || "Échec." });
    } finally {
      setBusy(false);
    }
  };
  const copy = () => navigator.clipboard?.writeText(WEBHOOK_URL).then(() => setTest({ tone: "ok", text: "Adresse du webhook copiée." }), () => {});
  const d = st.draft;
  return (
    <Card label="Connexion WhatsApp">
      <div className="wa-card-head soc-anchor" id="wa-connection">
        <div>
          <h2 className="wa-section-title">Connexion Kapso</h2>
          <p>Kapso relaie WhatsApp (API Cloud de Meta) ; notre API garde les conversations, les consentements et l'agent. La clé API et le secret du webhook se saisissent dans Paramètres → Intégrations.</p>
        </div>
        {conn && <Badge cls={conn.apiKeyConfigured ? "ok" : "warn"}>{conn.apiKeyConfigured ? "Clé Kapso enregistrée" : "Clé Kapso manquante"}</Badge>}
        {conn && <Badge cls={conn.webhookSecretConfigured ? "ok" : "warn"}>{conn.webhookSecretConfigured ? "Secret du webhook enregistré" : "Secret du webhook manquant"}</Badge>}
      </div>
      {!isAdmin && <AdminOnly />}
      <div className="wa-form">
        <div className="wa-grid">
          <Field label="Phone Number ID" htmlFor="wa-pnid" hint="Kapso → numéro connecté → Phone Number ID (chiffres).">
            <input id="wa-pnid" className="soc-input" value={d.phoneNumberId} disabled={!isAdmin} onChange={(e) => st.patch({ phoneNumberId: e.target.value })} inputMode="numeric" />
          </Field>
          <Field label="WABA ID" htmlFor="wa-waba" hint="Identifiant du compte WhatsApp Business (synchronisation des modèles).">
            <input id="wa-waba" className="soc-input" value={d.wabaId} disabled={!isAdmin} onChange={(e) => st.patch({ wabaId: e.target.value })} inputMode="numeric" />
          </Field>
          <Field label="Numéro affiché" htmlFor="wa-disp" hint="Pour mémoire (ex. +212 6 64 58 64 25).">
            <input id="wa-disp" className="soc-input" value={d.displayPhone} disabled={!isAdmin} onChange={(e) => st.patch({ displayPhone: e.target.value })} />
          </Field>
        </div>
        <Switch checked={d.enabled} disabled={!isAdmin} onChange={(v) => st.patch({ enabled: v })}>
          Envois WhatsApp activés (interrupteur général : notifications, réponses, modèles)
        </Switch>
        {isAdmin && <SaveBar state={st} />}
        <Field label="Adresse du webhook à déclarer chez Kapso" hint="Événements : whatsapp.message.received, .sent, .delivered, .read, .failed, whatsapp.conversation.ended, whatsapp.contact.marketing_preference_changed, whatsapp.contact.identity_changed.">
          <div className="wa-row">
            <code className="wa-mono">{WEBHOOK_URL}</code>
            <button type="button" className="res-btn ghost small" onClick={copy}><Copy size={13} /> Copier</button>
          </div>
        </Field>
        {conn && <p className="wa-muted" style={{ margin: 0 }}>{conn.lastWebhookAt ? `Dernier webhook reçu : ${new Date(conn.lastWebhookAt).toLocaleString("fr-FR")}.` : "Aucun webhook reçu pour l'instant : envoyez un message WhatsApp au numéro pour vérifier."}</p>}
        {isAdmin && (
          <div className="wa-row">
            <button type="button" className="res-btn small" disabled={busy} onClick={() => run(testConnection, (r) => ({ tone: r?.ok ? "ok" : "danger", text: r?.message || "Test terminé." }))}>Tester la connexion</button>
            <button type="button" className="res-btn ghost small" disabled={busy} onClick={() => run(reconcileNow, (r) => ({ tone: "info", text: `Réconciliation : ${r?.recovered ?? 0} message(s) rattrapé(s) sur ${r?.checked ?? 0} relu(s) (2 dernières heures).` }))}>
              <RefreshCw size={13} /> Rattraper les messages manqués
            </button>
          </div>
        )}
        <Msg msg={test} />
      </div>
    </Card>
  );
}

function Triggers({ overview, isAdmin, reload, wweb, onEditText }) {
  const st = useSettingDraft("triggers", overview.settings.triggers, reload);
  const templates = overview.templates || [];
  const names = [...new Set(templates.map((t) => t.name))];
  const allowMarketing = !!overview.settings.wweb?.guardrails?.allowMarketing;
  return (
    <Card label="Notifications automatiques">
      <div className="wa-card-head soc-anchor" id="wa-triggers">
        <div>
          <h2 className="wa-section-title">Notifications du dossier</h2>
          {wweb ? (
            <p>WhatsApp Web : chaque notification activée part avec son texte (bloc « Textes des notifications »), seulement aux clients qui ont accepté « le suivi de mon dossier sur WhatsApp », dans les limites des garde-fous. Tout est désactivé par défaut. Une même notification ne part qu'une fois par dossier.</p>
          ) : (
            <p>Chaque notification part seulement si elle est activée, avec un modèle approuvé dont toutes les variables ont une source, et seulement aux clients qui ont accepté « le suivi de mon dossier sur WhatsApp ». Tout est désactivé par défaut. Une même notification ne part qu'une fois par dossier.</p>
          )}
        </div>
      </div>
      {!isAdmin && <AdminOnly />}
      <div>
        {(overview.catalog?.triggers || []).map((t) => {
          const v = st.draft[t.key] || { enabled: false, template: "", language: "fr" };
          const tpl = templates.find((x) => x.name === v.template && x.language === v.language);
          const set = (p) => st.patch((d) => ({ [t.key]: { ...d[t.key], ...p } }));
          if (wweb) {
            const blocked = t.category === "MARKETING" && !allowMarketing;
            return (
              <div key={t.key} className="wa-trigger">
                <div>
                  <b>{t.label}</b> {t.category === "MARKETING" && <Badge cls="warn">Marketing</Badge>} {t.manual && <Badge cls="muted">Manuel</Badge>}
                  <p>{t.description}</p>
                </div>
                <button type="button" className="res-btn ghost small" onClick={() => onEditText?.(t.key)}>Voir le texte</button>
                <select className="soc-input" value={v.language.startsWith("ar") ? "ar" : "fr"} disabled={!isAdmin} onChange={(e) => set({ language: e.target.value })} aria-label={`Langue : ${t.label}`}>
                  <option value="fr">fr</option>
                  <option value="ar">ar</option>
                </select>
                <div className="wa-row">
                  <Switch checked={v.enabled && !blocked} disabled={!isAdmin || blocked} onChange={(x) => set({ enabled: x })}>{t.manual ? "Disponible" : "Activée"}</Switch>
                  {blocked && <Badge cls="muted">Coupée (garde-fou)</Badge>}
                </div>
              </div>
            );
          }
          return (
            <div key={t.key} className="wa-trigger">
              <div>
                <b>{t.label}</b> {t.category === "MARKETING" && <Badge cls="warn">Marketing</Badge>} {t.manual && <Badge cls="muted">Manuel</Badge>}
                <p>{t.description}</p>
              </div>
              <select className="soc-input" value={v.template} disabled={!isAdmin} onChange={(e) => set({ template: e.target.value })} aria-label={`Modèle : ${t.label}`}>
                <option value="">Aucun modèle</option>
                {names.map((n) => <option key={n} value={n}>{n}</option>)}
                {v.template && !names.includes(v.template) && <option value={v.template}>{v.template} (non synchronisé)</option>}
              </select>
              <select className="soc-input" value={v.language} disabled={!isAdmin} onChange={(e) => set({ language: e.target.value })} aria-label={`Langue : ${t.label}`}>
                {["fr", "ar", "en", "en_US"].map((l) => <option key={l} value={l}>{l}</option>)}
              </select>
              <div className="wa-row">
                <Switch checked={v.enabled} disabled={!isAdmin || (!t.manual && !v.template)} onChange={(x) => set({ enabled: x })}>{t.manual ? "Disponible" : "Activée"}</Switch>
                {v.template && (tpl ? <Badge cls={tpl.status === "APPROVED" ? "ok" : "warn"}>{tpl.status}</Badge> : <Badge cls="danger">Modèle introuvable</Badge>)}
              </div>
            </div>
          );
        })}
      </div>
      {isAdmin && <SaveBar state={st} />}
      {!wweb && templates.length > 0 && <p className="wa-muted">Modèles utilisés : {names.filter((n) => triggersUsing(st.draft, n).length).join(", ") || "aucun"}.</p>}
    </Card>
  );
}

function QuietAndRouting({ overview, isAdmin, reload }) {
  const quiet = useSettingDraft("quiet_hours", overview.settings.quiet_hours, reload);
  const routing = useSettingDraft("routing", overview.settings.routing, reload);
  return (
    <div className="wa-grid">
      <Card label="Heures calmes">
        <h2 className="wa-section-title">Heures calmes</h2>
        <p className="soc-p">Aucune notification WhatsApp entre ces heures (heure du Maroc) : l'envoi est repoussé à la fin de la plage.</p>
        <div className="wa-form" style={{ marginTop: 10 }}>
          <Switch checked={quiet.draft.enabled} disabled={!isAdmin} onChange={(v) => quiet.patch({ enabled: v })}>Heures calmes actives</Switch>
          <div className="wa-row">
            <input type="time" className="soc-input soc-time" value={quiet.draft.from} disabled={!isAdmin} onChange={(e) => quiet.patch({ from: e.target.value })} aria-label="Début" />
            <span>→</span>
            <input type="time" className="soc-input soc-time" value={quiet.draft.to} disabled={!isAdmin} onChange={(e) => quiet.patch({ to: e.target.value })} aria-label="Fin" />
          </div>
          {isAdmin && <SaveBar state={quiet} />}
        </div>
      </Card>
      <Card label="Routage">
        <h2 className="wa-section-title">Routage et délais</h2>
        <div className="wa-form" style={{ marginTop: 10 }}>
          <Field label="Pause de l'assistant après une réponse humaine (minutes)" htmlFor="wa-pause">
            <input id="wa-pause" type="number" min={0} max={10080} className="soc-input soc-short" value={routing.draft.pauseMinutesAfterHuman} disabled={!isAdmin} onChange={(e) => routing.patch({ pauseMinutesAfterHuman: Number(e.target.value) })} />
          </Field>
          <Field label="Alerte « client sans réponse » après (minutes, heures d'ouverture)" htmlFor="wa-sla">
            <input id="wa-sla" type="number" min={5} max={1440} className="soc-input soc-short" value={routing.draft.slaMinutes} disabled={!isAdmin} onChange={(e) => routing.patch({ slaMinutes: Number(e.target.value) })} />
          </Field>
          {isAdmin && <SaveBar state={routing} />}
        </div>
      </Card>
    </div>
  );
}

function Outbox() {
  const [status, setStatus] = useState("");
  const [items, setItems] = useState(null);
  const [error, setError] = useState(null);
  useEffect(() => {
    let alive = true;
    listOutbox(status || undefined)
      .then((r) => alive && setItems(r.items || []))
      .catch((e) => alive && setError(e));
    return () => {
      alive = false;
    };
  }, [status]);
  return (
    <Card flush label="File d'envoi">
      <div className="ops-card-bar">
        <h2 className="wa-section-title">File d'envoi des notifications</h2>
        <span className="ops-spacer" />
        <select className="soc-input" style={{ width: "auto" }} value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Filtrer par état">
          <option value="">Tous les états</option>
          {Object.entries(OUTBOX_STATUS).map(([k, [l]]) => <option key={k} value={k}>{l}</option>)}
        </select>
      </div>
      <ErrorNote error={error} />
      <div className="wa-table-wrap">
        <table className="ops-table">
          <thead><tr><th>Créé</th><th>Notification</th><th>Contact</th><th>Modèle</th><th>État</th><th>Détail</th></tr></thead>
          <tbody>
            {(items || []).map((o) => {
              const [label, cls] = OUTBOX_STATUS[o.status] || [o.status, "muted"];
              return (
                <tr key={o.id}>
                  <td className="nowrap">{new Date(o.created_at).toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short" })}</td>
                  <td>{o.trigger}</td>
                  <td>{o.profile_name || o.phone_e164 || "—"}</td>
                  <td className="wa-mono">{o.template_name} ({o.language})</td>
                  <td><Badge cls={cls}>{label}</Badge>{o.attempts > 1 ? <span className="wa-muted"> · {o.attempts} essais</span> : null}</td>
                  <td className="wa-muted">{o.last_error || (o.status === "pending" ? `prévu ${new Date(o.scheduled_for).toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short" })}` : "")}</td>
                </tr>
              );
            })}
            {items && !items.length && <tr><td colSpan={6} className="wa-muted">Aucun envoi.</td></tr>}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

/** Onglet Automatisations : connexion, notifications ↔ modèles, heures calmes, routage, file d'envoi. */
export default function WaAutomationsTab({ overview, isAdmin, reload }) {
  const wweb = overview.settings.connection?.provider === "wweb";
  const [textTrigger, setTextTrigger] = useState(null);
  const editText = (key) => {
    setTextTrigger(key);
    setTimeout(() => document.getElementById("wa-wweb-texts")?.scrollIntoView({ behavior: "smooth", block: "start" }), 60);
  };
  return (
    <>
      <ProviderCard overview={overview} isAdmin={isAdmin} reload={reload} />
      {wweb ? <WwebConnectionCard overview={overview} isAdmin={isAdmin} reload={reload} /> : <Connection overview={overview} isAdmin={isAdmin} reload={reload} />}
      <Triggers overview={overview} isAdmin={isAdmin} reload={reload} wweb={wweb} onEditText={editText} />
      {wweb && overview.settings.wweb && <WwebSettingsCards overview={overview} isAdmin={isAdmin} reload={reload} selected={textTrigger} onSelect={setTextTrigger} />}
      <QuietAndRouting overview={overview} isAdmin={isAdmin} reload={reload} />
      {isAdmin && <Outbox />}
      {!wweb && <p className="soc-inline-msg info soc-anchor" id="wa-meta">
        Avant les premiers envois : vérification de l'entreprise dans Meta Business Suite (Centre de sécurité), numéro dédié connecté à Kapso, modèles approuvés par Meta. Campagnes marketing, Flows, paiements dans WhatsApp, publicités « clic vers WhatsApp » et appels : pas encore pris en charge.
      </p>}
    </>
  );
}

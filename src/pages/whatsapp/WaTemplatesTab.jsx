import { useState } from "react";
import { RefreshCw } from "lucide-react";
import { Badge, Card, Empty } from "../../components/ops/OpsUI";
import { PROPOSED_TEMPLATES, mappingPayload, mappingRows, previewBody, saveMapping, slotLabel, suggestMapping, syncTemplates, triggersUsing } from "../../services/whatsapp";
import { Msg } from "./WaShared";

const STATUS_CLS = { APPROVED: "ok", PENDING: "warn", REJECTED: "danger", DISABLED: "danger", PAUSED: "danger" };
const QUALITY_CLS = { GREEN: "ok", YELLOW: "warn", RED: "danger" };

function TemplateRow({ t, variables, triggers, isAdmin, reload }) {
  const [rows, setRows] = useState(() => mappingRows(t.slots, t.mapping));
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  const used = triggersUsing(triggers, t.name);
  const dirty = JSON.stringify(mappingPayload(rows)) !== JSON.stringify(mappingPayload(mappingRows(t.slots, t.mapping)));
  const suggestion = used.map((k) => suggestMapping(t.slots, k)).find(Boolean);
  const save = async () => {
    setBusy(true);
    setMsg(null);
    try {
      await saveMapping(t.name, t.language, mappingPayload(rows));
      setMsg({ tone: "ok", text: "Correspondance enregistrée." });
      reload();
    } catch (e) {
      setMsg({ tone: "danger", text: e?.message || "Enregistrement impossible." });
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="wa-tpl">
      <div className="wa-row">
        <b className="wa-mono" style={{ fontSize: 13 }}>{t.name}</b>
        <Badge cls="muted">{t.language}</Badge>
        <Badge cls={t.category === "MARKETING" ? "warn" : "info"}>{t.category}</Badge>
        <Badge cls={STATUS_CLS[t.status] || "muted"}>{t.status}</Badge>
        {t.quality && <Badge cls={QUALITY_CLS[t.quality] || "muted"}>Qualité {t.quality}</Badge>}
        {used.length > 0 && <span className="wa-muted">utilisé par : {used.join(", ")}</span>}
      </div>
      {t.rejectedReason && <p className="soc-inline-msg danger">Refus Meta : {t.rejectedReason}</p>}
      <p className="wa-muted" style={{ margin: 0, whiteSpace: "pre-wrap" }}>{previewBody(t.body, rows, variables)}</p>
      {rows.length > 0 ? (
        <div className="wa-form">
          {rows.map((r, i) => (
            <div key={`${r.component}${r.index ?? ""}${r.key}`} className="wa-map">
              <span>{slotLabel(r)}</span>
              <select
                className="soc-input"
                value={r.source}
                disabled={!isAdmin}
                onChange={(e) => setRows((list) => list.map((x, k) => (k === i ? { ...x, source: e.target.value } : x)))}
                aria-label={`Source de ${slotLabel(r)}`}
              >
                <option value="">— choisir la donnée —</option>
                {variables.map((v) => <option key={v.key} value={v.key}>{v.label} (ex. {v.example})</option>)}
              </select>
            </div>
          ))}
          {isAdmin && (
            <div className="wa-row">
              <button type="button" className="res-btn primary small" disabled={busy || !dirty} onClick={save}>Enregistrer la correspondance</button>
              {suggestion && <button type="button" className="res-btn ghost small" onClick={() => setRows(suggestion)}>Appliquer la correspondance proposée</button>}
              <Msg msg={msg} />
            </div>
          )}
        </div>
      ) : (
        <p className="wa-muted" style={{ margin: 0 }}>Aucune variable dans ce modèle.</p>
      )}
    </div>
  );
}

/** Onglet Modèles : synchronisation depuis Meta (via Kapso), statut et qualité, variables ↔ données, textes proposés. */
export default function WaTemplatesTab({ overview, isAdmin, reload }) {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  const [showProposed, setShowProposed] = useState(false);
  const templates = overview.templates || [];
  const variables = overview.catalog?.variables || [];
  const triggers = overview.settings?.triggers || {};
  const labels = Object.fromEntries((overview.catalog?.triggers || []).map((t) => [t.key, t.label]));
  const sync = async () => {
    setBusy(true);
    setMsg(null);
    try {
      const r = await syncTemplates();
      setMsg({ tone: r.rejected?.length ? "warn" : "ok", text: `${r.synced} modèle(s) synchronisé(s)${r.rejected?.length ? ` — refusés ou suspendus : ${r.rejected.join(", ")}` : ""}.` });
      reload();
    } catch (e) {
      setMsg({ tone: "danger", text: e?.message || "Synchronisation impossible." });
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      {overview.settings?.connection?.provider === "wweb" && (
        <p className="soc-inline-msg info">
          Fournisseur actif : WhatsApp Web. Les modèles Meta ne servent qu'avec l'API officielle (Kapso) ; les notifications partent avec les textes de WhatsApp → Automatisations → Textes des notifications.
        </p>
      )}
      <Card label="Modèles WhatsApp">
        <div className="wa-card-head">
          <div>
            <h2 className="wa-section-title">Modèles de messages (Meta)</h2>
            <p>Hors de la fenêtre de 24 h, WhatsApp n'accepte que des modèles approuvés par Meta. Créez-les dans Kapso (Templates) ou WhatsApp Manager, puis synchronisez ici et reliez chaque variable à une donnée du dossier.</p>
          </div>
          {isAdmin && <button type="button" className="res-btn small" disabled={busy} onClick={sync}><RefreshCw size={13} /> {busy ? "Synchronisation…" : "Synchroniser"}</button>}
          <button type="button" className="res-btn ghost small" onClick={() => setShowProposed((v) => !v)}>{showProposed ? "Masquer" : "Voir"} les textes proposés</button>
        </div>
        <Msg msg={msg} />
        {showProposed && (
          <div className="wa-bars" style={{ marginBottom: 12 }}>
            {Object.entries(PROPOSED_TEMPLATES).map(([k, p]) => (
              <div key={k} className="wa-proposed">
                <div className="wa-row"><b>{labels[k] || k}</b><span className="wa-mono">{p.name}</span><Badge cls={k === "booking_abandoned" ? "warn" : "info"}>{k === "booking_abandoned" ? "MARKETING" : "UTILITY"}</Badge></div>
                <span>FR : {p.fr}</span>
                <span dir="rtl" lang="ar">AR : {p.ar}</span>
                <span className="wa-muted">Variables : {p.vars.map((v, i) => `{{${i + 1}}} = ${variables.find((x) => x.key === v)?.label || v}`).join(" · ")}</span>
              </div>
            ))}
          </div>
        )}
        {!templates.length ? (
          <Empty title="Aucun modèle synchronisé">Renseignez le WABA ID (Automatisations) et la clé Kapso, créez les modèles proposés puis synchronisez.</Empty>
        ) : (
          templates.map((t) => <TemplateRow key={`${t.name}|${t.language}|${t.syncedAt}`} t={t} variables={variables} triggers={triggers} isAdmin={isAdmin} reload={reload} />)
        )}
      </Card>
    </>
  );
}

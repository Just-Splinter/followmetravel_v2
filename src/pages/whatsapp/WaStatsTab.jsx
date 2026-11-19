import { useEffect, useState } from "react";
import { Card, ErrorNote, Kpis, Loading } from "../../components/ops/OpsUI";
import { money } from "../../services/opsFormat";
import { ORIGIN_LABELS, formatDuration, getStats, pct, usd } from "../../services/whatsapp";

const PERIODS = [
  { key: 7, label: "7 jours" },
  { key: 30, label: "30 jours" },
  { key: 90, label: "90 jours" },
];
const iso = (d) => d.toISOString().slice(0, 10);

function Bars({ items, labelOf = (x) => x.key, valueOf = (x) => x.count, empty = "Aucune donnée." }) {
  const max = Math.max(1, ...items.map(valueOf));
  if (!items.length) return <p className="wa-muted" style={{ margin: 0 }}>{empty}</p>;
  return (
    <div className="wa-bars">
      {items.map((x, i) => (
        <div key={i} className="wa-bar">
          <span title={labelOf(x)}>{labelOf(x)}</span>
          <span><i style={{ width: `${(valueOf(x) / max) * 100}%` }} /></span>
          <b>{valueOf(x)}</b>
        </div>
      ))}
    </div>
  );
}

/** Onglet Statistiques : volumes par canal et par jour, délais, transferts, intentions, voyages, conversions, livraison WhatsApp, assistant. */
export default function WaStatsTab() {
  const [days, setDays] = useState(30);
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  useEffect(() => {
    let alive = true;
    const to = new Date(Date.now() + 86_400_000);
    const from = new Date(to.getTime() - days * 86_400_000);
    getStats(iso(from), iso(to))
      .then((r) => alive && (setData(r), setError(null)))
      .catch((e) => alive && setError(e));
    return () => {
      alive = false;
    };
  }, [days]);

  if (error) return <ErrorNote error={error} />;
  if (!data) return <Loading variant="kpis" />;
  const t = data.totals;
  const maxDay = Math.max(1, ...data.daily.map((d) => d.web + d.whatsapp));
  const byOrigin = Object.values(
    (data.messages.byOrigin || []).reduce((acc, x) => {
      const k = ORIGIN_LABELS[x.origin] || x.origin;
      acc[k] = { key: k, count: (acc[k]?.count || 0) + x.count };
      return acc;
    }, {}),
  ).sort((a, b) => b.count - a.count);
  const a = data.agent;
  const hasCost = a.costUsd !== undefined;

  return (
    <>
      <div className="wa-row">
        {PERIODS.map((p) => (
          <button key={p.key} type="button" className="ops-chip" aria-pressed={days === p.key} onClick={() => setDays(p.key)}>{p.label}</button>
        ))}
      </div>
      <Kpis
        items={[
          { label: "Conversations", value: t.conversations, hint: `${t.whatsapp} WhatsApp · ${t.web} chat du site` },
          { label: "Ouvertures du chat", value: data.chatWidget.opened, hint: `${data.chatWidget.messagesSent} message(s) envoyés · ${data.chatWidget.toWhatsapp} vers WhatsApp` },
          { label: "Première réponse (assistant)", value: formatDuration(t.agentFirstResponseS), hint: "moyenne" },
          { label: "Première réponse (conseiller)", value: formatDuration(t.humanFirstResponseMedianS), hint: `médiane · moyenne ${formatDuration(t.humanFirstResponseS)}` },
          { label: "Résolues sans conseiller", value: pct(t.resolutionRate), hint: `${t.resolvedByAgent} conversation(s)` },
          { label: "Transferts", value: pct(t.handoffRate), hint: `${t.handoffs} conversation(s)` },
          { label: "Prospects créés", value: t.leads },
          { label: "Liens de réservation → réservations", value: `${t.bookingLinks} → ${t.reservations}`, hint: `${t.reservationsFromWhatsapp} WhatsApp · ${t.reservationsFromChat} chat · CA confirmé ${money(t.attributedRevenue)}` },
        ]}
      />
      <Card label="Conversations par jour">
        <div className="wa-card-head">
          <div><h2 className="wa-section-title">Conversations par jour</h2></div>
          <span className="wa-legend"><span><i style={{ background: "#25d366" }} />WhatsApp</span><span><i style={{ background: "var(--adm-brand)" }} />Chat du site</span></span>
        </div>
        <div className="wa-days" role="img" aria-label="Conversations par jour et par canal">
          {data.daily.map((d) => (
            <div key={d.day} title={`${d.day} : ${d.whatsapp} WhatsApp, ${d.web} chat`}>
              <span className="whatsapp" style={{ height: `${(d.whatsapp / maxDay) * 100}%` }} />
              <span className="web" style={{ height: `${(d.web / maxDay) * 100}%` }} />
            </div>
          ))}
        </div>
      </Card>
      <div className="wa-grid">
        <Card label="Intentions"><h2 className="wa-section-title">Intentions</h2><div style={{ marginTop: 10 }}><Bars items={data.intents} /></div></Card>
        <Card label="Motifs de transfert"><h2 className="wa-section-title">Motifs de transfert</h2><div style={{ marginTop: 10 }}><Bars items={data.handoffReasons} /></div></Card>
        <Card label="Voyages demandés"><h2 className="wa-section-title">Voyages demandés</h2><div style={{ marginTop: 10 }}><Bars items={data.packages} labelOf={(x) => x.title} /></div></Card>
        <Card label="Messages envoyés"><h2 className="wa-section-title">Qui répond</h2><p className="soc-p">Part de l'assistant : {pct(data.messages.agentShare)}</p><div style={{ marginTop: 10 }}><Bars items={byOrigin} /></div></Card>
      </div>
      <div className="wa-grid">
        <Card label="WhatsApp">
          <h2 className="wa-section-title">Livraison WhatsApp</h2>
          <dl className="wa-kv" style={{ marginTop: 10 }}>
            <dt>Messages envoyés</dt><dd>{data.whatsapp.sent} (dont {data.whatsapp.templates} modèles)</dd>
            <dt>Messages reçus</dt><dd>{data.whatsapp.inbound}</dd>
            <dt>Distribués</dt><dd>{pct(data.whatsapp.deliveredRate)}</dd>
            <dt>Lus</dt><dd>{pct(data.whatsapp.readRate)}</dd>
            <dt>Échecs</dt><dd>{pct(data.whatsapp.failedRate)}</dd>
          </dl>
        </Card>
        <Card label="Assistant">
          <h2 className="wa-section-title">Assistant</h2>
          <dl className="wa-kv" style={{ marginTop: 10 }}>
            <dt>Tours</dt><dd>{a.runs}</dd>
            <dt>Envoyées telles quelles</dt><dd>{a.sentAsIs}</dd>
            <dt>Modifiées</dt><dd>{a.edited}</dd>
            <dt>Rejetées</dt><dd>{a.rejected}</dd>
            <dt>Bloquées (validateur)</dt><dd>{a.blocked}</dd>
            <dt>Transferts</dt><dd>{a.handoff}</dd>
            <dt>Erreurs</dt><dd>{a.errors}</dd>
            <dt>Durée moyenne</dt><dd>{a.avgLatencyMs ? `${(a.avgLatencyMs / 1000).toFixed(1)} s` : "—"}</dd>
            {hasCost && <><dt>Coût total</dt><dd>{usd(a.costUsd)} ({a.tokens.toLocaleString("fr-FR")} tokens)</dd></>}
            {hasCost && <><dt>Coût par conversation</dt><dd>{usd(a.costPerConversationUsd)}</dd></>}
          </dl>
        </Card>
      </div>
    </>
  );
}

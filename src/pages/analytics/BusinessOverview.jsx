import { useEffect, useMemo, useState } from "react";
import {
  Bar, CartesianGrid, ComposedChart, Line, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from "recharts";
import { Link } from "react-router-dom";
import { request } from "../../services/api";
import { buildInsights, change, periodFor } from "../../services/analyticsInsights";
import "./BusinessOverview.css";
import { useDetailModal } from "../../services/detailModal";
import { ADM, GRID } from "../../styles/adminTokens";
import { AdminOverviewSkeleton } from "../../components/skeleton/AdminSkeletons";

const nf = (n) => new Intl.NumberFormat("fr-FR").format(Math.round(Number(n) || 0));
const money = (n) => `${nf(n)} DH`;
const pct = (x, digits = 0) => (x === null || x === undefined ? "—" : `${(x * 100).toFixed(digits).replace(".", ",")} %`);

/**
 * Variation par rapport à la période précédente, en petite pastille.
 * - taux (`rate`) : écart en points (« +0,3 pt »), pas un pourcentage de pourcentage ;
 * - à partir du double : multiplicateur (« ×18 ») plutôt que « +1 729 % », illisible sur une petite base ;
 * - période précédente à zéro : « nouveau ». La valeur précédente est dans l'infobulle.
 */
function Delta({ current, previous, invert = false, rate = false, fmt = nf }) {
  const prevText = rate ? pct(previous, 1) : fmt(previous);
  if (rate) {
    const pts = ((current || 0) - (previous || 0)) * 100;
    const flat = Math.abs(pts) < 0.05;
    const good = invert ? pts < 0 : pts > 0;
    return (
      <span className={`bo-delta ${flat ? "muted" : good ? "good" : "bad"}`} title={`Période précédente : ${prevText}`}>
        {flat ? "=" : `${pts > 0 ? "+" : "−"}${Math.abs(pts).toFixed(1).replace(".", ",")} pt`}
      </span>
    );
  }
  const d = change(current, previous);
  if (d === null || !Number.isFinite(d)) {
    return <span className="bo-delta muted" title="Aucune valeur sur la période précédente">nouveau</span>;
  }
  const good = invert ? d < 0 : d > 0;
  const flat = Math.abs(d) < 0.005;
  const ratio = current / previous;
  const text = d >= 1 ? `×${(ratio < 10 ? Math.round(ratio * 10) / 10 : Math.round(ratio)).toString().replace(".", ",")}` : `${d >= 0 ? "+" : "−"}${Math.abs(Math.round(d * 100))} %`;
  return (
    <span className={`bo-delta ${flat ? "muted" : good ? "good" : "bad"}`} title={`Période précédente : ${prevText}`}>
      {text}
    </span>
  );
}

/** Mini-courbe d'une série quotidienne (au moins deux points). */
function Sparkline({ values }) {
  if (!values || values.length < 2) return null;
  const max = Math.max(...values);
  const min = Math.min(...values);
  const span = max - min || 1;
  const points = values
    .map((v, i) => `${((i / (values.length - 1)) * 100).toFixed(2)},${(25 - ((v - min) / span) * 22).toFixed(2)}`)
    .join(" ");
  return (
    <svg className="bo-spark" viewBox="0 0 100 28" preserveAspectRatio="none" aria-hidden="true">
      <polyline points={points} fill="none" stroke={ADM.brand} strokeWidth="1.6" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

function Kpi({ label, value, hint, current, previous, series, rate = false, fmt }) {
  return (
    <article className="bo-kpi">
      <span className="bo-kpi-label">{label}</span>
      <div className="bo-kpi-row">
        <b className="bo-kpi-value">{value}</b>
        {current !== undefined && <Delta current={current} previous={previous} rate={rate} fmt={fmt} />}
      </div>
      <Sparkline values={series} />
      {hint && <span className="bo-kpi-hint">{hint}</span>}
    </article>
  );
}

function Card({ title, sub, aside, children, className = "" }) {
  return (
    <section className={`bo-card ${className}`}>
      <header>
        <div>
          <h3>{title}</h3>
          {sub && <p>{sub}</p>}
        </div>
        {aside}
      </header>
      {children}
    </section>
  );
}

const DEVICE_LABEL = { mobile: "Mobile", desktop: "Ordinateur", tablet: "Tablette" };

const ChartTooltip = ({ active, payload, label }) => {
  if (!active || !payload?.length) return null;
  return (
    <div className="bo-tip">
      <div className="bo-tip-label">{label}</div>
      {payload.map((p) => (
        <div key={p.dataKey} className="bo-tip-row">
          <i style={{ background: p.dataKey === "requests" ? ADM.brand : ADM.lineStrong }} />
          {p.name} <b>{nf(p.value)}</b>
        </div>
      ))}
    </div>
  );
};

/**
 * Vue business du tableau de bord : ce que le site rapporte (demandes,
 * réservations, CA), d'où viennent les clients et où ils décrochent —
 * calculé côté serveur sur toute la période, comparé à la période
 * précédente, sans le trafic de l'équipe.
 */
export default function BusinessOverview({ days, reloadKey = 0 }) {
  const { openPackage } = useDetailModal();
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    let alive = true;
    const { from, to } = periodFor(days);
    request("GET", "/v1/analytics/summary", { query: { from, to } })
      .then((d) => {
        if (!alive) return;
        setError(null);
        setData(d);
      })
      .catch((e) => alive && setError(e));
    return () => {
      alive = false;
    };
  }, [days, reloadKey]);

  const insights = useMemo(() => buildInsights(data), [data]);

  if (error) return <div className="bo-error">Impossible de charger la vue business : {error.message}</div>;
  if (!data) return <AdminOverviewSkeleton label="Calcul des indicateurs…" />;

  const k = data.kpis;
  const p = data.previous;
  const contacts = k.contacts.whatsapp + k.contacts.phone + k.contacts.email + k.contacts.forms;
  const contactsPrev = p.contacts.whatsapp + p.contacts.phone + p.contacts.email + p.contacts.forms;
  const funnelMax = data.funnel[0]?.value || 1;
  const chart = data.daily.map((d) => ({ ...d, label: new Date(`${d.day}T00:00:00`).toLocaleDateString("fr-FR", { day: "numeric", month: "short" }) }));
  const serie = (key) => data.daily.map((d) => Number(d[key]) || 0);

  return (
    <div className="bo-root">
      <section className="bo-kpis" aria-label="Indicateurs clés">
        <Kpi label="Visites" value={nf(k.sessions)} current={k.sessions} previous={p.sessions} series={serie("sessions")}
          hint={`${pct(k.mobileShare)} sur mobile · ${nf(k.identified)} clients connectés`} />
        <Kpi label="Demandes de réservation" value={nf(k.requests)} current={k.requests} previous={p.requests} series={serie("requests")}
          hint={`${nf(k.onlineRequests)} en ligne · ${nf(k.requests - k.onlineRequests)} saisies par l'agence · ${money(k.requestedValue)}`} />
        <Kpi label="Taux de conversion" value={pct(k.conversion, 1)} current={k.conversion ?? 0} previous={p.conversion ?? 0} rate
          hint={`${nf(k.webConversions)} visites sur ${nf(k.sessions)} ont envoyé une demande`} />
        <Kpi label="Réservations confirmées" value={nf(k.confirmed)} current={k.confirmed} previous={p.confirmed}
          hint={k.requests ? `${pct(k.confirmationRate)} des demandes confirmées` : "Aucune demande sur la période"} />
        <Kpi label="CA confirmé" value={money(k.revenue)} current={k.revenue} previous={p.revenue} fmt={money} series={serie("revenue")}
          hint={k.confirmed ? `Panier moyen ${money(k.avgBasket)}` : "Aucune confirmation sur la période"} />
        <Kpi label="Contacts directs" value={nf(contacts)} current={contacts} previous={contactsPrev}
          hint="WhatsApp, téléphone, email, formulaires" />
      </section>

      <div className="bo-row">
        <Card
          title="Évolution"
          className="bo-wide"
          aside={(
            <div className="bo-legend">
              <span><i className="bar" />Visites</span>
              <span><i className="line" />Demandes</span>
            </div>
          )}
        >
          <div className="bo-chart">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={chart} margin={{ top: 6, right: 0, left: -18, bottom: 0 }}>
                <CartesianGrid stroke={GRID} vertical={false} />
                <XAxis dataKey="label" tick={{ fontSize: 11, fill: ADM.muted }} tickLine={false} axisLine={false} minTickGap={16} />
                <YAxis yAxisId="s" tick={{ fontSize: 11, fill: ADM.muted }} tickLine={false} axisLine={false} allowDecimals={false} />
                <YAxis yAxisId="r" orientation="right" tick={{ fontSize: 11, fill: ADM.brandFg }} tickLine={false} axisLine={false} allowDecimals={false} width={28} />
                <Tooltip content={<ChartTooltip />} cursor={{ fill: ADM.surface2 }} />
                <Bar yAxisId="s" dataKey="sessions" name="Visites" fill={ADM.line} radius={[3, 3, 0, 0]} maxBarSize={18} isAnimationActive={false} />
                <Line yAxisId="r" dataKey="requests" name="Demandes" stroke={ADM.brand} strokeWidth={2} dot={false} activeDot={{ r: 4, fill: ADM.brand }} type="monotone" isAnimationActive={false} />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        </Card>

        {insights.length > 0 && (
          <Card title="À retenir" className="bo-narrow">
            <ul className="bo-insights">
              {insights.map((i) => (
                <li key={i.text} className={i.level}>
                  <span className="bo-dot" aria-hidden="true" />
                  <span>{i.text}</span>
                </li>
              ))}
            </ul>
          </Card>
        )}
      </div>

      <div className="bo-row">
        <Card title="Parcours de réservation" className="bo-half">
          <div className="bo-funnel">
            {data.funnel.map((s, i) => {
              const prev = data.funnel[i - 1];
              const kept = prev?.value ? s.value / prev.value : null;
              return (
                <div key={s.key} className="bo-funnel-row">
                  <div className="bo-funnel-label">
                    <span>{s.label}</span>
                    <strong>{nf(s.value)}</strong>
                  </div>
                  <span className="bo-funnel-bar"><span style={{ width: `${s.value ? Math.max(2, (s.value / funnelMax) * 100) : 0}%` }} /></span>
                  {(i === 0 || kept !== null) && (
                    <span className="bo-funnel-step">
                      {i === 0 ? "point de départ" : `${pct(kept, 1)} passent à cette étape · ${nf(Math.max(0, prev.value - s.value))} perdus`}
                    </span>
                  )}
                </div>
              );
            })}
          </div>
        </Card>

        <Card title="Provenance des visites" className="bo-half">
          {data.sources.length === 0 ? <p className="bo-empty">Aucune donnée.</p> : (
            <div className="bo-table-wrap">
              <table className="bo-table compact">
                <thead><tr><th>Source</th><th className="num">Visites</th><th className="num">Demandes</th><th className="num">Conversion</th></tr></thead>
                <tbody>
                  {data.sources.map((s) => (
                    <tr key={`${s.source}-${s.medium}`}>
                      <td>{s.source}{s.medium && <span className="bo-muted"> · {s.medium}</span>}</td>
                      <td className="num">{nf(s.sessions)}</td>
                      <td className="num">{nf(s.requests)}</td>
                      <td className="num">{pct(s.conversion, 1)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <p className="bo-note">Astuce : ajoutez <code>?utm_source=facebook&amp;utm_campaign=bali-ete</code> aux liens de vos publicités pour comparer les campagnes.</p>
        </Card>
      </div>

      <Card
        title="Performance des voyages"
        className="bo-flush"
        aside={<span className="bo-aside">« À travailler » : beaucoup vu, rien demandé · cliquez une ligne pour ouvrir la fiche</span>}
      >
        {data.packages.length === 0 ? <p className="bo-empty bo-pad">Aucune donnée sur la période.</p> : (
          <div className="bo-table-wrap">
            <table className="bo-table full">
              <thead>
                <tr><th>Voyage</th><th className="num">Visiteurs</th><th className="num">Ouvrent la réservation</th><th className="num">Demandes</th><th className="num">Vue → demande</th><th className="num">Confirmées</th><th className="num">CA confirmé</th></tr>
              </thead>
              <tbody>
                {data.packages.map((x) => {
                  const rate = x.views ? x.requests / x.views : null;
                  return (
                    <tr key={x.packageId} className="is-clickable" onClick={() => openPackage(x.packageId)}>
                      <td>
                        <span className="bo-pkg">
                          <button className="adm-link" onClick={(e) => { e.stopPropagation(); openPackage(x.packageId); }}>{x.title}</button>
                          {x.views >= 15 && x.requests === 0 && <span className="bo-tag warn">À travailler</span>}
                        </span>
                      </td>
                      <td className="num">{nf(x.views)}</td>
                      <td className="num">{nf(x.opens)}</td>
                      <td className="num">{nf(x.requests)}</td>
                      <td className="num">{rate === null ? "—" : pct(rate, 1)}</td>
                      <td className="num">{nf(x.confirmed)}</td>
                      <td className="num"><strong>{money(x.revenue)}</strong></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <div className="bo-grid">
        <Card title="Contacts directs">
          <div className="bo-contacts">
            {[
              ["WhatsApp", k.contacts.whatsapp, p.contacts.whatsapp],
              ["Téléphone", k.contacts.phone, p.contacts.phone],
              ["Email", k.contacts.email, p.contacts.email],
              ["Formulaire de contact", k.contacts.forms, p.contacts.forms],
              ["Inscriptions newsletter", k.contacts.newsletter, p.contacts.newsletter],
            ].map(([label, v, prev]) => (
              <div key={label} className="bo-contact">
                <span>{label}</span>
                <span className="bo-contact-val"><strong>{nf(v)}</strong><Delta current={v} previous={prev} /></span>
              </div>
            ))}
          </div>
        </Card>

        {data.conversations && (
          <Card title="Conversations" sub="Chat du site et WhatsApp" aside={<Link to="/dashboard/whatsapp?tab=stats" className="bo-muted">Détail</Link>}>
            <div className="bo-contacts">
              {[
                ["Ouvertures du chat", data.conversations.chatOpens],
                ["Conversations chat / WhatsApp", `${nf(data.conversations.web.conversations)} / ${nf(data.conversations.whatsapp.conversations)}`],
                ["Prospects créés", nf(data.conversations.web.leads + data.conversations.whatsapp.leads)],
                ["Liens de réservation envoyés", nf(data.conversations.web.bookingLinks + data.conversations.whatsapp.bookingLinks)],
                ["Réservations venues d'une conversation", nf(data.conversations.web.reservations + data.conversations.whatsapp.reservations)],
                ["CA confirmé attribué", money(data.conversations.web.revenue + data.conversations.whatsapp.revenue)],
              ].map(([label, v]) => (
                <div key={label} className="bo-contact">
                  <span>{label}</span>
                  <span className="bo-contact-val"><strong>{typeof v === "number" ? nf(v) : v}</strong></span>
                </div>
              ))}
            </div>
            <p className="bo-foot">Transferts à un conseiller : {nf(data.conversations.web.handoffs + data.conversations.whatsapp.handoffs)}.</p>
          </Card>
        )}

        <Card title="Appareils">
          <div className="bo-bars">
            {data.audience.devices.map((d) => (
              <div key={d.key} className="bo-bar-row">
                <div className="bo-bar-label">
                  <span>{DEVICE_LABEL[d.key] || d.key}</span>
                  <span className="bo-muted">{pct(k.sessions ? d.sessions / k.sessions : 0)} · demandes {pct(d.sessions ? d.requests / d.sessions : 0, 1)}</span>
                </div>
                <span className="bo-bar"><span style={{ width: `${k.sessions && d.sessions ? Math.max(1, (d.sessions / k.sessions) * 100) : 0}%` }} /></span>
              </div>
            ))}
          </div>
          {k.leadDays > 0 && <p className="bo-foot">Réservation en moyenne <b>{k.leadDays} jours</b> avant le départ.</p>}
        </Card>

        <Card title="D'où se connectent-ils ?">
          <div className="bo-contacts">
            {data.audience.zones.length === 0 ? <p className="bo-empty">Aucune donnée.</p> : data.audience.zones.map((z) => (
              <div key={z.key} className="bo-contact">
                <span>{z.key}</span>
                <span className="bo-contact-val"><strong>{nf(z.sessions)}</strong><span className="bo-muted">{pct(k.sessions ? z.sessions / k.sessions : 0)}</span></span>
              </div>
            ))}
          </div>
          <p className="bo-foot">D'après le fuseau horaire du navigateur.</p>
        </Card>

        <Card title="Ce qu'ils cherchent">
          {data.searches.length === 0 ? <p className="bo-empty">Aucune recherche.</p> : (
            <div className="bo-chips">
              {data.searches.map((s) => (
                <span key={s.term} className={`bo-chip ${s.noResult ? "bad" : ""}`} title={s.noResult ? `${s.noResult} sans résultat` : undefined}>
                  {s.term}<b>{nf(s.count)}</b>
                </span>
              ))}
            </div>
          )}
          <p className="bo-foot">En rouge : recherches sans résultat — des idées de voyages à ajouter.</p>
        </Card>
      </div>

      <p className="bo-period">
        Trafic de l'équipe exclu ; demandes et chiffre d'affaires lus dans les réservations.
      </p>
    </div>
  );
}

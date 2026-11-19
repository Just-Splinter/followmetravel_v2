import { useEffect, useState } from "react";
import { BarChart3, Info } from "lucide-react";
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Card, Chips, Empty, ErrorNote, Kpis, Loading } from "../../components/ops/OpsUI";
import { ADM, GRID } from "../../styles/adminTokens";
import { getSocialStats, isUnavailable, socialError } from "../../services/social";
import { addDays, casaDayKey, dayLabel, formatCasa, networkOf, normalizeStats, rate } from "../../services/socialFormat";
import { Help, NetworkDot, NetworkDots, Unavailable } from "./SocialShared";

const PERIODS = [
  { key: "7", label: "7 jours" },
  { key: "30", label: "30 jours" },
  { key: "90", label: "90 jours" },
  { key: "365", label: "12 mois" },
];
const nf = (n) => new Intl.NumberFormat("fr-FR").format(Math.round(Number(n) || 0));
const pf = (v) => (v === null || v === undefined ? "—" : nf(v));
const axis = { fontSize: 11.5, fill: ADM.muted };

function ChartTip({ active, payload, label }) {
  if (!active || !payload?.length) return null;
  return (
    <div className="soc-tip">
      <b>{label}</b>
      {payload.map((p) => (
        <span key={p.dataKey}><i style={{ background: p.color }} />{p.name} : {nf(p.value)}</span>
      ))}
    </div>
  );
}

export default function SocialStatsTab({ data }) {
  const [period, setPeriod] = useState("30");
  const [state, setState] = useState({ status: "loading", stats: null, error: null, period: null });

  useEffect(() => {
    if (data.status === "unavailable" || data.status === "loading") return;
    let alive = true;
    // Période [from, to[ en jours (AAAA-MM-JJ), comme /v1/analytics/summary : to = demain.
    const today = casaDayKey(new Date());
    getSocialStats({ from: addDays(today, -Number(period) + 1), to: addDays(today, 1) })
      .then((raw) => alive && setState({ status: "ready", stats: normalizeStats(raw), error: null, period }))
      .catch((e) => alive && setState({ status: isUnavailable(e) ? "unavailable" : "error", stats: null, error: e, period }));
    return () => {
      alive = false;
    };
  }, [period, data.status]);

  if (data.status === "loading") return <Loading variant="kpis" />;
  if (data.status === "unavailable" || state.status === "unavailable") {
    return (
      <>
        <Unavailable>
          L'API en service ne mesure pas encore les réseaux sociaux. Après sa mise à jour : clics sur les liens courts, visites du site, demandes de devis
          et réservations venues de chaque réseau et de chaque post, et statistiques Facebook / Instagram (vues, portée, J'aime…) une fois les comptes
          connectés.
        </Unavailable>
        <Card><Empty icon={BarChart3} title="Pas encore de mesure" /></Card>
      </>
    );
  }

  const loading = state.status === "loading" || state.period !== period;
  const s = state.stats;
  const t = s?.totals;
  const nets = (s?.networks || []).filter((n) => n.active);
  const chart = nets.map((n) => ({ label: networkOf(n.network).label, clics: n.clicks, visites: n.visits, demandes: n.leads }));
  const daily = (s?.daily || []).map((d) => ({ label: dayLabel(d.day, { day: "numeric", month: "short" }), clics: d.clicks }));
  const hasDaily = daily.some((d) => d.clics > 0);
  // TikTok (scope video.list) : commentaires et partages des vidéos publiées, quand l'API les collecte.
  const hasShares = nets.some((n) => n.platform && (n.platform.shares !== null || n.platform.comments !== null));

  return (
    <>
      <div className="soc-stats-bar">
        <div className="soc-row" role="group" aria-label="Période">
          <Chips value={period} onChange={setPeriod} options={PERIODS} />
        </div>
        <Help label="Aide : mesure">
          <b>Clics</b> : ouvertures du lien court du post (chaque réseau a le sien ; robots et aperçus de liens exclus). <b>Visites</b> : sessions du
          site arrivées par ce lien. <b>Demandes</b> : demandes de devis et messages de contact envoyés pendant ces visites. <b>Réservations</b> :
          demandes de réservation faites pendant ces visites. <b>Autres visites</b> : visites venues du réseau sans lien de post (bio, partages). Les
          chiffres <b>plateforme</b> (vues, portée, J'aime) viennent de Facebook / Instagram quand les comptes sont connectés, mis à jour toutes les 6
          heures ; pour TikTok (vues, J'aime, commentaires, partages), quand l'autorisation « video.list » est accordée. Les réseaux publiés via
          Postiz ou à la main n'ont que les clics et la suite (l'API publique de Postiz ne documente pas ces chiffres). Pour vérifier la mesure : ouvrez le lien court d'un post publié, le clic apparaît ici aussitôt.
        </Help>
      </div>
      {state.status === "error" && <ErrorNote error={new Error(socialError(state.error, "Chargement de la mesure impossible."))} />}
      {loading && <Loading variant="kpis" label="Calcul de la mesure…" />}

      {!loading && s && (
        <>
          <Kpis
            items={[
              { label: "Posts publiés", value: nf(t.posts) },
              { label: "Clics sur les liens", value: nf(t.clicks) },
              { label: "Visites du site", value: nf(t.visits), hint: t.clicks ? `${rate(t.visits, t.clicks)} des clics` : t.visitsOther ? `+ ${nf(t.visitsOther)} hors lien de post` : undefined },
              { label: "Demandes de devis", value: nf(t.leads), hint: t.visits ? `${rate(t.leads, t.visits)} des visites` : undefined },
              { label: "Réservations", value: nf(t.reservations), hint: t.visits ? `${rate(t.reservations, t.visits)} des visites` : undefined },
            ]}
          />

          {!nets.length ? (
            <Card><Empty icon={BarChart3} title="Aucune donnée sur la période">Les chiffres apparaissent dès le premier clic sur un lien court.</Empty></Card>
          ) : (
            <div className="soc-stats-grid">
              <Card flush label="Par réseau">
                <div className="ops-card-bar"><b className="soc-h3">Par réseau</b></div>
                <div className="ops-scroll">
                  <table className="ops-table soc-stats-table">
                    <thead>
                      <tr>
                        <th>Réseau</th><th className="num">Posts</th><th className="num">Clics</th><th className="num">Visites</th><th className="num">Demandes</th><th className="num">Réserv.</th>
                        <th className="num" title="Visites venues du réseau sans lien de post (bio, partages)">Autres visites</th>
                        {t.hasPlatform && (
                          <>
                            <th className="num" title="Impressions Facebook / Instagram, vues des vidéos TikTok">Vues</th><th className="num">Portée</th><th className="num">J'aime</th>
                            {hasShares && <><th className="num">Commentaires</th><th className="num">Partages</th></>}
                          </>
                        )}
                      </tr>
                    </thead>
                    <tbody>
                      {nets.map((n) => (
                        <tr key={n.network}>
                          <td><NetworkDot network={n.network} withLabel /></td>
                          <td className="num">{nf(n.posts)}</td>
                          <td className="num">{nf(n.clicks)}</td>
                          <td className="num">{nf(n.visits)}</td>
                          <td className="num">{nf(n.leads)}</td>
                          <td className="num">{nf(n.reservations)}</td>
                          <td className="num">{nf(n.visitsOther)}</td>
                          {t.hasPlatform && (
                            <>
                              <td className="num">{pf(n.platform?.views ?? n.platform?.impressions)}</td>
                              <td className="num">{pf(n.platform?.reach)}</td>
                              <td className="num">{pf(n.platform?.likes)}</td>
                              {hasShares && <><td className="num">{pf(n.platform?.comments)}</td><td className="num">{pf(n.platform?.shares)}</td></>}
                            </>
                          )}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </Card>
              <Card label="Graphique par réseau">
                <b className="soc-h3">Clics, visites et demandes</b>
                <div className="soc-chart">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={chart} margin={{ top: 8, right: 4, left: -24, bottom: 0 }} barGap={2}>
                      <CartesianGrid stroke={GRID} vertical={false} />
                      <XAxis dataKey="label" tick={axis} tickLine={false} axisLine={false} interval={0} />
                      <YAxis tick={axis} tickLine={false} axisLine={false} allowDecimals={false} />
                      <Tooltip content={<ChartTip />} cursor={{ fill: ADM.surface2 }} />
                      <Legend iconType="circle" iconSize={8} wrapperStyle={{ fontSize: 12, color: ADM.text2 }} />
                      <Bar dataKey="clics" name="Clics" fill={ADM.brand} radius={[4, 4, 0, 0]} maxBarSize={22} />
                      <Bar dataKey="visites" name="Visites" fill={ADM.info} radius={[4, 4, 0, 0]} maxBarSize={22} />
                      <Bar dataKey="demandes" name="Demandes" fill={ADM.success} radius={[4, 4, 0, 0]} maxBarSize={22} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </Card>
            </div>
          )}

          {hasDaily && (
            <Card label="Clics par jour">
              <b className="soc-h3">Clics par jour</b>
              <div className="soc-chart">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={daily} margin={{ top: 8, right: 4, left: -24, bottom: 0 }}>
                    <CartesianGrid stroke={GRID} vertical={false} />
                    <XAxis dataKey="label" tick={axis} tickLine={false} axisLine={false} minTickGap={16} />
                    <YAxis tick={axis} tickLine={false} axisLine={false} allowDecimals={false} />
                    <Tooltip content={<ChartTip />} cursor={{ fill: ADM.surface2 }} />
                    <Bar dataKey="clics" name="Clics" fill={ADM.brand} radius={[3, 3, 0, 0]} maxBarSize={18} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </Card>
          )}

          {s.posts.length > 0 && (
            <Card flush label="Top posts">
              <div className="ops-card-bar"><b className="soc-h3">Top posts</b><span className="ops-muted">classés par réservations, demandes puis visites et clics</span></div>
              <div className="ops-scroll">
                <table className="ops-table soc-top-table">
                  <thead>
                    <tr><th>Post</th><th className="num">Clics</th><th className="num">Visites</th><th className="num">Demandes</th><th className="num">Réserv.</th></tr>
                  </thead>
                  <tbody>
                    {s.posts.slice(0, 10).map((p) => (
                      <tr key={p.id || p.title}>
                        <td>
                          <span className="soc-top-post">
                            {p.thumbnail ? <img className="soc-top-thumb" src={p.thumbnail} alt="" loading="lazy" /> : <span className="soc-top-thumb" aria-hidden="true" />}
                            <span className="ops-2l">
                              <b className="soc-top-title">{p.title || "Sans titre"}</b>
                              <span className="s soc-top-meta">
                                <NetworkDots networks={p.networks} />
                                {p.publishedAt ? formatCasa(p.publishedAt, { day: "numeric", month: "short" }) : ""}
                              </span>
                            </span>
                          </span>
                        </td>
                        <td className="num">{nf(p.clicks)}</td>
                        <td className="num">{nf(p.visits)}</td>
                        <td className="num">{nf(p.leads)}</td>
                        <td className="num">{nf(p.reservations)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          )}

          {s.notes.length > 0 && (
            <div className="soc-notes" role="note">
              <Info size={15} aria-hidden="true" />
              <ul>{s.notes.map((n) => <li key={n}>{n}</li>)}</ul>
            </div>
          )}
          {s.from && s.to && (
            <p className="ops-muted">
              Période : du {dayLabel(String(s.from).slice(0, 10), { day: "numeric", month: "long" })} au{" "}
              {dayLabel(addDays(String(s.to).slice(0, 10), -1), { day: "numeric", month: "long", year: "numeric" })} inclus.
            </p>
          )}
        </>
      )}
    </>
  );
}

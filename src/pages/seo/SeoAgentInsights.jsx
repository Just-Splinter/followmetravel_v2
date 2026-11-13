// Dashboard → SEO → Agent IA : vue d'ensemble, classement des mots-clés et
// opportunités. Données préparées par src/services/seoAgentDash.js (pures,
// testées) ; ici, seulement l'affichage. Les tableaux et listes défilent dans
// leur carte : la page ne s'allonge pas.
import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowDown, ArrowRight, ArrowUp, ChevronLeft, ChevronRight, Lightbulb, Search as SearchIcon } from "lucide-react";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Badge, Chips, Empty, SearchField } from "../../components/ops/OpsUI";
import { ADM, GRID } from "../../styles/adminTokens";
import { filterKeywords, paginate, sortKeywords } from "../../services/seoAgentDash";

const nf = new Intl.NumberFormat("fr-FR");
const PAGE_SIZE = 25;
const TYPE_CLS = { missing: "warn", create: "info", enrich: "ok" };

/* ─── Briques ───────────────────────────────────────────────────────────── */

function ScoreBar({ score, max }) {
  const pct = max ? Math.max(4, Math.round((score / max) * 100)) : 0;
  return (
    <span className="seo-scorecell" title={`Score ${score}`}>
      <span className="seo-score" aria-hidden="true"><i style={{ width: `${pct}%` }} /></span>
      <b>{nf.format(score)}</b>
    </span>
  );
}

function Lang({ lang }) {
  return <span className="seo-lang" lang={lang === "ar" ? "ar" : "fr"}>{lang === "ar" ? "AR" : "FR"}</span>;
}

/** Page du site qui couvre la requête (lien vers son éditeur SEO), sinon « Non couvert ». */
function Coverage({ coverage }) {
  if (!coverage) return <Badge cls="warn">Non couvert</Badge>;
  return (
    <Link className="seo-cover" to={`/dashboard/seo?page=${encodeURIComponent(coverage.key)}`} title={`Trouvé dans : ${coverage.where} — modifier la page`}>
      <span>{coverage.label}</span>
      <small>{coverage.where}</small>
    </Link>
  );
}

function PanelHead({ title, count, children }) {
  return (
    <div className="seo-panel-head">
      <h2 className="seo-h2">{title}{count !== undefined && <span className="ops-muted"> · {count}</span>}</h2>
      {children}
    </div>
  );
}

function ChartTip({ active, payload }) {
  if (!active || !payload?.length) return null;
  const d = payload[0].payload;
  return (
    <div className="seo-charttip">
      <b>{d.cluster}</b>
      <span>Score total {nf.format(d.total)} · {d.count} mot{d.count > 1 ? "s" : ""}-clé{d.count > 1 ? "s" : ""}</span>
    </div>
  );
}

/** Score total par thématique, barres horizontales (10 premières). */
function ClusterChart({ clusters }) {
  const data = clusters.slice(0, 10);
  if (!data.length) return <Empty title="Aucune thématique">Lancez une analyse.</Empty>;
  return (
    <div className="seo-chart" role="img" aria-label={`Score total par thématique : ${data.map((c) => `${c.cluster} ${c.total}`).join(", ")}`}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} layout="vertical" margin={{ top: 4, right: 16, left: 0, bottom: 0 }} barCategoryGap={6}>
          <CartesianGrid horizontal={false} stroke={GRID} />
          <XAxis type="number" tick={{ fontSize: 11, fill: ADM.muted }} axisLine={false} tickLine={false} allowDecimals={false} />
          <YAxis type="category" dataKey="cluster" width={118} tick={{ fontSize: 11.5, fill: ADM.text2, width: 300 }} tickFormatter={(v) => (v.length > 17 ? `${v.slice(0, 16)}…` : v)} axisLine={false} tickLine={false} interval={0} />
          <Tooltip content={<ChartTip />} cursor={{ fill: ADM.surface2 }} />
          <Bar dataKey="total" fill={ADM.brand} radius={[0, 4, 4, 0]} maxBarSize={16} isAnimationActive={false} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

/** Carte d'opportunité ; `compact` pour la vue d'ensemble. */
function OpportunityCard({ o, compact }) {
  return (
    <article className={`seo-opp ${compact ? "is-compact" : ""}`}>
      <div className="seo-opp-top">
        <Badge cls={TYPE_CLS[o.type] || "muted"}>{o.typeLabel}</Badge>
        <span className="seo-opp-prio" title="Priorité : somme des scores des mots-clés liés">Priorité <b>{nf.format(o.priority)}</b></span>
      </div>
      <h3>{o.title}</h3>
      {!compact && o.detail && <p className="seo-opp-detail">{o.detail}</p>}
      {o.linked.length > 0 && (
        <ul className="seo-opp-kws" aria-label="Mots-clés liés">
          {o.linked.slice(0, compact ? 2 : 8).map((k) => (
            <li key={k.query} className={k.coverage ? "" : "is-uncovered"} title={k.coverage ? `Couvert par ${k.coverage.label}` : "Non couvert par le site"}>
              <span dir="auto">{k.query}</span>
              <b>{k.score}</b>
            </li>
          ))}
        </ul>
      )}
      {!compact && o.action && (
        <Link className="seo-opp-action" to={o.action.to}>
          {o.action.label} <ArrowRight size={13} aria-hidden="true" />
        </Link>
      )}
    </article>
  );
}

/* ─── Vue d'ensemble ────────────────────────────────────────────────────── */

export function Overview({ keywords, clusters, opportunities, pending, onView, onOpenProposal }) {
  const top = keywords.slice(0, 10);
  const max = top[0]?.score || 1;
  return (
    <div className="seo-ov">
      <section className="ops-card seo-ov-chart" aria-label="Score par thématique">
        <PanelHead title="Score par thématique" count={clusters.length} />
        <ClusterChart clusters={clusters} />
      </section>

      <section className="ops-card flush seo-ov-top" aria-label="Top 10 des mots-clés">
        <PanelHead title="Top 10 des mots-clés">
          <button type="button" className="ops-link" onClick={() => onView("keywords")}>Classement complet</button>
        </PanelHead>
        {top.length ? (
          <div className="seo-scroll">
            <table className="ops-table seo-rank">
              <thead>
                <tr><th className="num">#</th><th>Requête</th><th>Langue</th><th>Score</th><th>Page qui la cible</th></tr>
              </thead>
              <tbody>
                {top.map((k) => (
                  <tr key={`${k.query}-${k.lang}`}>
                    <td className="num seo-rankn">{k.rank}</td>
                    <td className="seo-q" dir="auto">{k.query}</td>
                    <td><Lang lang={k.lang} /></td>
                    <td><ScoreBar score={k.score} max={max} /></td>
                    <td><Coverage coverage={k.coverage} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <Empty icon={SearchIcon} title="Aucun mot-clé">Lancez une analyse pour interroger l'autocomplétion Google.</Empty>
        )}
      </section>

      <section className="ops-card seo-ov-opps" aria-label="Opportunités prioritaires">
        <PanelHead title="Opportunités prioritaires" count={opportunities.length}>
          {opportunities.length > 3 && <button type="button" className="ops-link" onClick={() => onView("opportunites")}>Toutes</button>}
        </PanelHead>
        {opportunities.length ? (
          <div className="seo-ov-opplist seo-scroll">
            {opportunities.slice(0, 3).map((o) => <OpportunityCard key={o.id} o={o} compact />)}
          </div>
        ) : (
          <p className="ops-muted seo-ov-empty">Aucune opportunité repérée par la dernière analyse.</p>
        )}
      </section>

      <section className="ops-card seo-ov-pending" aria-label="Propositions en attente">
        <PanelHead title="Propositions en attente" count={pending.length}>
          <button type="button" className="ops-link" onClick={() => onView("propositions")}>Ouvrir</button>
        </PanelHead>
        {pending.length ? (
          <ul className="seo-mini seo-scroll">
            {pending.map((p) => (
              <li key={p.id}>
                <button type="button" onClick={() => onOpenProposal(p.id)}>
                  <b>{p.label}</b>
                  <span>{p.pageType} · {p.changedCount} champ{p.changedCount > 1 ? "s" : ""}</span>
                  <ArrowRight size={13} aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="ops-muted seo-ov-empty">Rien à valider pour l'instant.</p>
        )}
      </section>
    </div>
  );
}

/* ─── Classement complet des mots-clés ──────────────────────────────────── */

const COLUMNS = [
  { key: "rank", label: "#", cls: "num" },
  { key: "query", label: "Requête" },
  { key: "lang", label: "Langue" },
  { key: "cluster", label: "Thématique" },
  { key: "score", label: "Score", first: "desc" },
  { key: "coverage", label: "Couverture" },
];

export function KeywordsView({ keywords, clusters }) {
  const [cluster, setCluster] = useState("");
  const [lang, setLang] = useState("");
  const [coverage, setCoverage] = useState("");
  const [q, setQ] = useState("");
  const [sort, setSort] = useState({ by: "rank", dir: "asc" });
  const [page, setPage] = useState(1);
  const max = keywords[0]?.score || 1;

  const shown = useMemo(
    () => sortKeywords(filterKeywords(keywords, { cluster, lang, coverage, q }), sort.by, sort.dir),
    [keywords, cluster, lang, coverage, q, sort],
  );
  const pg = paginate(shown, page, PAGE_SIZE);
  const reset = (fn) => (v) => {
    fn(v);
    setPage(1);
  };
  const toggleSort = (col) =>
    setSort((s) => (s.by === col.key ? { by: col.key, dir: s.dir === "asc" ? "desc" : "asc" } : { by: col.key, dir: col.first || "asc" }));
  const covered = keywords.filter((k) => k.coverage).length;

  return (
    <section className="ops-card flush seo-kwview" aria-label="Classement des mots-clés">
      <div className="seo-kw-filters">
        <div className="seo-chiprow" role="group" aria-label="Thématique">
          <Chips
            value={cluster}
            onChange={reset(setCluster)}
            options={[{ key: "", label: "Toutes", count: keywords.length }, ...clusters.map((c) => ({ key: c.cluster, label: c.cluster, count: c.count }))]}
          />
        </div>
        <div className="seo-kw-filters-line">
          <SearchField small value={q} onChange={reset(setQ)} placeholder="Chercher une requête, une page…" style={{ flex: "1 1 220px", maxWidth: 320 }} />
          <div className="ops-seg" role="group" aria-label="Langue">
            {[["", "FR + AR"], ["fr", "FR"], ["ar", "AR"]].map(([k, l]) => (
              <button key={k} type="button" aria-pressed={lang === k} onClick={() => reset(setLang)(k)}>{l}</button>
            ))}
          </div>
          <div className="ops-seg" role="group" aria-label="Couverture">
            {[["", "Tous"], ["covered", `Couverts · ${covered}`], ["uncovered", `Non couverts · ${keywords.length - covered}`]].map(([k, l]) => (
              <button key={k} type="button" aria-pressed={coverage === k} onClick={() => reset(setCoverage)(k)}>{l}</button>
            ))}
          </div>
        </div>
      </div>
      {pg.total === 0 ? (
        <Empty icon={SearchIcon} title="Aucun mot-clé">{keywords.length ? "Modifiez les filtres." : "Lancez une analyse."}</Empty>
      ) : (
        <div className="seo-scroll seo-kw-table">
          <table className="ops-table seo-rank">
            <thead>
              <tr>
                {COLUMNS.map((c) => {
                  const active = sort.by === c.key;
                  return (
                    <th key={c.key} className={c.cls} aria-sort={active ? (sort.dir === "asc" ? "ascending" : "descending") : "none"}>
                      <button type="button" className="seo-sort" onClick={() => toggleSort(c)}>
                        {c.label}
                        {active && (sort.dir === "asc" ? <ArrowUp size={12} aria-hidden="true" /> : <ArrowDown size={12} aria-hidden="true" />)}
                      </button>
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              {pg.rows.map((k) => (
                <tr key={`${k.query}-${k.lang}`}>
                  <td className="num seo-rankn">{k.rank}</td>
                  <td className="seo-q" dir="auto">{k.query}</td>
                  <td><Lang lang={k.lang} /></td>
                  <td className="seo-cluster-cell">{k.cluster}</td>
                  <td><ScoreBar score={k.score} max={max} /></td>
                  <td><Coverage coverage={k.coverage} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div className="ops-pager">
        <span>
          {pg.total ? <><b>{(pg.page - 1) * PAGE_SIZE + 1}–{Math.min(pg.page * PAGE_SIZE, pg.total)}</b> sur {pg.total}</> : "0 mot-clé"}
          {pg.total !== keywords.length && ` (filtrés parmi ${keywords.length})`}
        </span>
        <span className="nav">
          <button type="button" className="ops-icon-btn" onClick={() => setPage(pg.page - 1)} disabled={pg.page <= 1} aria-label="Page précédente"><ChevronLeft size={15} /></button>
          <span className="seo-pageno">{pg.page} / {pg.pages}</span>
          <button type="button" className="ops-icon-btn" onClick={() => setPage(pg.page + 1)} disabled={pg.page >= pg.pages} aria-label="Page suivante"><ChevronRight size={15} /></button>
        </span>
      </div>
    </section>
  );
}

/* ─── Opportunités ──────────────────────────────────────────────────────── */

export function OpportunitiesView({ opportunities }) {
  if (!opportunities.length) {
    return (
      <section className="ops-card">
        <Empty icon={Lightbulb} title="Aucune opportunité">La prochaine analyse signalera les destinations et contenus demandés absents du site.</Empty>
      </section>
    );
  }
  return (
    <div className="seo-oppgrid seo-scroll" role="list" aria-label="Opportunités, de la plus prioritaire à la moins prioritaire">
      {opportunities.map((o) => (
        <div role="listitem" key={o.id}><OpportunityCard o={o} /></div>
      ))}
    </div>
  );
}

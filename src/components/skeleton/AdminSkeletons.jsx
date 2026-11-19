// Squelettes du dashboard : gabarits calqués sur les pages de gestion
// (.ops-page, .ops-kpis, .ops-card, .ops-table — services/opsFormat.js) et
// sur la coquille (Sidebar, Topbar). Libellé annoncé en français.
import { Skeleton, SkeletonLines, SkeletonRegion } from "./Skeleton";

const DEFAULT_LABEL = "Chargement…";
const range = (n) => Array.from({ length: n }, (_, i) => i);
const CELL_WIDTHS = ["72%", "56%", "64%", "48%", "40%", "58%", "36%", "52%"];

function KpisShape({ count = 4 }) {
  return (
    <div className="sk-adm-kpis">
      {range(count).map((i) => (
        <div key={i} className="sk-adm-kpi">
          <Skeleton width="56%" height={11} />
          <Skeleton width="44%" height={22} />
          <Skeleton width="68%" height={10} />
        </div>
      ))}
    </div>
  );
}

function RowsShape({ rows = 6, cols = 5, header = true }) {
  return (
    <div className="sk-adm-table">
      {header && (
        <div className="sk-adm-tr sk-adm-tr--head">
          {range(cols).map((c) => <span key={c} className="sk-adm-td"><Skeleton width={c === 0 ? "40%" : "52%"} height={10} /></span>)}
        </div>
      )}
      {range(rows).map((r) => (
        <div key={r} className="sk-adm-tr">
          {range(cols).map((c) => (
            <span key={c} className="sk-adm-td">
              <Skeleton width={CELL_WIDTHS[(r + c * 3) % CELL_WIDTHS.length]} height={c === 0 ? 13 : 11} />
            </span>
          ))}
        </div>
      ))}
    </div>
  );
}

function ListShape({ rows = 6, avatar = true }) {
  return (
    <div className="sk-adm-list">
      {range(rows).map((i) => (
        <div key={i} className="sk-adm-li">
          {avatar && <Skeleton variant="circle" width={34} />}
          <span className="sk-adm-li-text">
            <Skeleton width={CELL_WIDTHS[i % CELL_WIDTHS.length]} height={12} />
            <Skeleton width={CELL_WIDTHS[(i + 3) % CELL_WIDTHS.length]} height={10} />
          </span>
          <Skeleton width={38} height={10} />
        </div>
      ))}
    </div>
  );
}

function FormShape({ sections = 2, fields = 4 }) {
  return (
    <div className="sk-adm-form">
      {range(sections).map((s) => (
        <div key={s} className="sk-adm-section">
          <span style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            <Skeleton width={s ? 140 : 180} height={15} />
            <Skeleton width="min(420px, 80%)" height={11} />
          </span>
          <div className="sk-adm-fields">
            {range(fields).map((f) => (
              <span key={f} className="sk-adm-field">
                <Skeleton width={f % 2 ? 90 : 120} height={11} />
                <Skeleton variant="block" height={36} radius={8} />
              </span>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

function DetailShape() {
  return (
    <div className="sk-adm-detail">
      <div className="sk-adm-detail-head">
        <Skeleton variant="block" width={48} height={48} radius={10} />
        <span style={{ flex: 1, display: "flex", flexDirection: "column", gap: 8 }}>
          <Skeleton width="54%" height={18} />
          <Skeleton width="32%" height={11} />
        </span>
        <Skeleton variant="pill" width={72} height={22} />
      </div>
      <div className="sk-adm-kv">
        {range(6).map((i) => (
          <span key={i} className="sk-adm-field">
            <Skeleton width={80} height={10} />
            <Skeleton width={CELL_WIDTHS[i % CELL_WIDTHS.length]} height={14} />
          </span>
        ))}
      </div>
      <SkeletonLines lines={3} />
    </div>
  );
}

function PageHeadShape({ actions = true }) {
  return (
    <div className="sk-adm-head" style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "flex-end", justifyContent: "space-between" }}>
      <span style={{ display: "flex", flexDirection: "column", gap: 10, flex: "1 1 360px", minWidth: 0 }}>
        <Skeleton width={220} height={26} radius={8} />
        <Skeleton width="min(480px, 90%)" height={12} />
      </span>
      {actions && (
        <span style={{ display: "flex", gap: 8 }}>
          <Skeleton variant="pill" width={120} height={36} radius={8} />
          <Skeleton variant="pill" width={36} height={36} radius={8} />
        </span>
      )}
    </div>
  );
}

function CardBarShape() {
  return (
    <div className="sk-adm-bar">
      <Skeleton variant="block" width={240} height={32} radius={8} />
      <Skeleton variant="pill" width={72} height={28} />
      <Skeleton variant="pill" width={84} height={28} />
      <span className="sk-adm-spacer" />
      <Skeleton width={70} height={11} />
    </div>
  );
}

function PageShape({ kpis = 4, toolbar = true, rows = 8, cols = 5, variant = "table" }) {
  return (
    <div className="sk-adm-page">
      <PageHeadShape />
      {kpis > 0 && <KpisShape count={kpis} />}
      {variant === "form" ? (
        <FormShape />
      ) : (
        <div className="sk-adm-card">
          {toolbar && <CardBarShape />}
          {variant === "list" ? <ListShape rows={rows} /> : <RowsShape rows={rows} cols={cols} />}
        </div>
      )}
    </div>
  );
}

/**
 * Page de gestion entière : titre, indicateurs, carte avec barre d'outils et
 * lignes. Fallback des pages du dashboard (chunks chargés à la demande).
 * variant : "table" | "list" | "form" ; kpis={0} sans indicateurs.
 */
export function AdminPageSkeleton({ label = DEFAULT_LABEL, ...shape }) {
  return <SkeletonRegion tone="admin" label={label}><PageShape {...shape} /></SkeletonRegion>;
}

/** Coquille complète (barre latérale + barre du haut + page) : vérification de la session au démarrage. */
export function AdminShellSkeleton({ label = DEFAULT_LABEL }) {
  return (
    <SkeletonRegion tone="admin" label={label}>
      <div className="sk-adm-shell">
        <div className="sk-adm-side">
          <div className="sk-adm-side-brand">
            <Skeleton variant="block" width={32} height={32} radius={8} />
            <Skeleton width={110} height={14} />
          </div>
          <Skeleton variant="block" height={26} radius={6} />
          {range(11).map((i) => <Skeleton key={i} width={CELL_WIDTHS[i % CELL_WIDTHS.length]} height={12} style={{ margin: "5px 8px" }} />)}
        </div>
        <div className="sk-adm-main">
          <div className="sk-adm-top">
            <Skeleton width={160} height={12} />
            <Skeleton variant="block" width={220} height={36} radius={8} />
          </div>
          <PageShape />
        </div>
      </div>
    </SkeletonRegion>
  );
}

/** Indicateurs seuls (tuiles KPI). */
export function AdminKpisSkeleton({ label = DEFAULT_LABEL, count = 4 }) {
  return <SkeletonRegion tone="admin" label={label}><KpisShape count={count} /></SkeletonRegion>;
}

/** Lignes de tableau, dans une carte existante. */
export function AdminTableSkeleton({ label = DEFAULT_LABEL, rows = 6, cols = 5, header = true }) {
  return <SkeletonRegion tone="admin" label={label}><RowsShape rows={rows} cols={cols} header={header} /></SkeletonRegion>;
}

/** Liste (conversations, modèles, pages) : pastille + deux lignes. */
export function AdminListSkeleton({ label = DEFAULT_LABEL, rows = 6, avatar = true }) {
  return <SkeletonRegion tone="admin" label={label}><ListShape rows={rows} avatar={avatar} /></SkeletonRegion>;
}

/** Réglages / formulaire : sections de champs. */
export function AdminFormSkeleton({ label = DEFAULT_LABEL, sections = 2, fields = 4 }) {
  return <SkeletonRegion tone="admin" label={label}><FormShape sections={sections} fields={fields} /></SkeletonRegion>;
}

/** Détail (modale, tiroir) : en-tête, paires libellé / valeur, texte. */
export function AdminDetailSkeleton({ label = DEFAULT_LABEL }) {
  return <SkeletonRegion tone="admin" label={label}><DetailShape /></SkeletonRegion>;
}

/** Vignettes d'images (catalogue, médias). */
export function AdminThumbsSkeleton({ label = DEFAULT_LABEL, count = 8 }) {
  return (
    <SkeletonRegion tone="admin" label={label}>
      <div className="sk-adm-thumbs">{range(count).map((i) => <Skeleton key={i} variant="block" />)}</div>
    </SkeletonRegion>
  );
}

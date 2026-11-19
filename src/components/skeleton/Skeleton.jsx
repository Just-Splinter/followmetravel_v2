// Squelettes de chargement : primitives (ligne, bloc, cercle, pastille) et
// zone de chargement accessible. Les gabarits composés (site public,
// dashboard) sont dans SiteSkeletons.jsx et AdminSkeletons.jsx.
import "./skeleton.css";

const px = (v) => (typeof v === "number" ? `${v}px` : v);

/**
 * Forme grisée avec reflet (désactivé si l'utilisateur réduit les animations).
 * Toujours aria-hidden : l'annonce est portée par <SkeletonRegion>.
 * variant : "line" (texte) | "block" (image, carte) | "circle" (avatar) | "pill" (bouton, puce)
 */
export function Skeleton({ variant = "line", width, height, radius, className = "", style }) {
  const size = variant === "circle" && width !== undefined && height === undefined ? { height: px(width) } : null;
  return (
    <span
      aria-hidden="true"
      className={`sk sk--${variant}${className ? ` ${className}` : ""}`}
      style={{ width: px(width), height: px(height), borderRadius: px(radius), ...size, ...style }}
    />
  );
}

/** Paragraphe : `lines` lignes, la dernière plus courte (largeurs fixes : rendu identique serveur / client). */
export function SkeletonLines({ lines = 3, height = 12, gap, widths, className = "" }) {
  const w = (i) => widths?.[i] ?? (i === lines - 1 && lines > 1 ? "62%" : i % 2 ? "94%" : "100%");
  return (
    <span aria-hidden="true" className={`sk-lines${className ? ` ${className}` : ""}`} style={gap !== undefined ? { gap: px(gap) } : undefined}>
      {Array.from({ length: lines }, (_, i) => <Skeleton key={i} width={w(i)} height={height} />)}
    </span>
  );
}

/**
 * Zone en cours de chargement : aria-busy, texte « Chargement… » annoncé
 * (role="status", visuellement masqué), formes masquées aux lecteurs d'écran.
 * tone : "site" (jetons du site public) | "admin" (neutres du dashboard)
 * animated={false} : formes figées (sans reflet).
 */
export function SkeletonRegion({ label = "Chargement…", tone = "admin", animated = true, className = "", style, as: Tag = "div", children }) {
  const cls = ["sk-region", `sk-region--${tone}`, animated ? "" : "sk-region--still", className].filter(Boolean).join(" ");
  return (
    <Tag className={cls} style={style} aria-busy="true">
      <span className="sk-sr" role="status">{label}</span>
      <div aria-hidden="true">{children}</div>
    </Tag>
  );
}

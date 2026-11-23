import { createElement } from "react";
import { iconNodes, safeColor } from "./iconUtils";

const camel = (k) => k.replace(/-([a-z])/g, (_, c) => c.toUpperCase());
const draw = (nodes, prefix = "n") =>
  nodes.map(([tag, attrs, children], i) =>
    createElement(tag, { key: `${prefix}${i}`, ...Object.fromEntries(Object.entries(attrs || {}).map(([k, v]) => [camel(k), v])) }, children ? draw(children, `${prefix}${i}-`) : undefined)
  );

/**
 * Icône d'un contenu (section, élément, supplément) : Tabler ou emoji d'avant.
 * `emoji` : un emoji sans équivalent est affiché tel quel (dashboard) ; sinon rien.
 * Décorative par défaut (aria-hidden) ; `title` la rend lisible.
 */
export default function Icon({ value, data, color, size = 18, className = "", title, emoji = false }) {
  const nodes = iconNodes(value, data);
  const tint = safeColor(color);
  if (!nodes) {
    const raw = String(value || "").trim();
    return emoji && raw && !raw.startsWith("tabler:") ? <span className={`fmt-icon-emoji ${className}`} aria-hidden="true">{raw}</span> : null;
  }
  return (
    <svg
      className={`fmt-icon ${className}`}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      style={tint ? { color: tint } : undefined}
      aria-hidden={title ? undefined : "true"}
      role={title ? "img" : undefined}
      focusable="false"
    >
      {title && <title>{title}</title>}
      {draw(nodes)}
    </svg>
  );
}

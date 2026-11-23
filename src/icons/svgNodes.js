/**
 * Dessin d'une icône sous forme de données (pas de HTML) : [balise, attributs, enfants].
 * Lu depuis le corps SVG de Tabler (générateur, fenêtre de choix) puis affiché par
 * React élément par élément : seules des formes géométriques et des attributs de
 * dessin passent (pas de script, pas de lien, pas d'url()), donc une donnée
 * modifiée à la main ne peut rien injecter dans le site.
 */
const TAGS = new Set(["g", "path", "circle", "rect", "line", "polyline", "polygon", "ellipse"]);
const ATTRS = new Set([
  "d", "cx", "cy", "r", "rx", "ry", "x", "y", "x1", "y1", "x2", "y2", "width", "height", "points",
  "fill", "stroke", "stroke-width", "stroke-linecap", "stroke-linejoin", "fill-rule", "clip-rule",
  "opacity", "fill-opacity", "stroke-opacity", "transform",
]);
const SAFE_VALUE = /^[\w\s.,#%()+\-/]*$/;
const MAX_NODES = 60;

/** Corps SVG (« <path …/> », « <g …><path …/></g> ») → nœuds. Ignore ce qui n'est pas autorisé. */
export function parseSvgBody(body) {
  const root = [];
  const stack = [root];
  const re = /<(\/?)([a-zA-Z][\w-]*)((?:\s+[\w:-]+\s*=\s*"[^"]*")*)\s*(\/?)>/g;
  let m;
  while ((m = re.exec(String(body || "")))) {
    const [, closing, tag, rawAttrs, selfClosing] = m;
    if (closing) {
      if (stack.length > 1) stack.pop();
      continue;
    }
    const attrs = {};
    for (const a of rawAttrs.matchAll(/([\w:-]+)\s*=\s*"([^"]*)"/g)) attrs[a[1]] = a[2];
    const node = [tag, attrs, []];
    stack[stack.length - 1].push(node);
    if (!selfClosing) stack.push(node[2]);
  }
  return cleanNodes(root);
}

/** Garde uniquement les formes et attributs autorisés (aussi à l'affichage : donnée venue de la base). */
export function cleanNodes(nodes, depth = 0, count = { n: 0 }) {
  if (!Array.isArray(nodes) || depth > 3) return [];
  const out = [];
  for (const node of nodes) {
    if (!Array.isArray(node) || !TAGS.has(node[0]) || ++count.n > MAX_NODES) continue;
    const attrs = {};
    for (const [k, v] of Object.entries(node[1] && typeof node[1] === "object" ? node[1] : {})) {
      const value = String(v);
      if (ATTRS.has(k) && value.length <= 4000 && SAFE_VALUE.test(value) && !/url\s*\(/i.test(value)) attrs[k] = value;
    }
    const children = node[0] === "g" ? cleanNodes(node[2], depth + 1, count) : [];
    out.push(children.length ? [node[0], attrs, children] : [node[0], attrs]);
  }
  return out;
}

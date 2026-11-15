// Polices du site public, hébergées avec le site (plus d'appel à Google Fonts
// sur le chemin critique : fonts.googleapis.com bloquait le rendu ~750 ms et
// ses fichiers n'étaient en cache qu'un jour).
//
//   node scripts/self-host-fonts.mjs
//
// Télécharge les woff2 de la feuille Google Fonts ci-dessous (tous les
// sous-ensembles : latin, latin-ext, vietnamese, arabic) dans
// src/assets/fonts/ et écrit src/styles/fonts.css (mêmes familles, mêmes
// unicode-range, font-display: swap). Vite les publie dans /assets/ avec un
// nom haché (cache « immutable » d'un an, public/.htaccess). À relancer
// seulement pour changer de familles ou de graisses.

import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

const CSS_URL =
  "https://fonts.googleapis.com/css2?family=Fraunces:ital,opsz,wght@0,9..144,300;0,9..144,400;0,9..144,500;0,9..144,600;1,9..144,400&family=Instrument+Sans:wght@400;500;600&family=IBM+Plex+Sans+Arabic:wght@400;500;600&family=Amiri:ital,wght@0,400;0,700;1,400&display=swap";
// Navigateur récent : Google répond en woff2 découpé par unicode-range.
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36";

const ROOT = process.cwd();
const FONT_DIR = join(ROOT, "src/assets/fonts");
const CSS_OUT = join(ROOT, "src/styles/fonts.css");

const css = await fetch(CSS_URL, { headers: { "User-Agent": UA } }).then((r) => {
  if (!r.ok) throw new Error(`Google Fonts → HTTP ${r.status}`);
  return r.text();
});

// « /* latin */ @font-face { … } » → { subset, family, style, weight, url, range }
const faces = [...css.matchAll(/\/\*\s*([\w-]+)\s*\*\/\s*@font-face\s*{([^}]*)}/g)].map(([, subset, body]) => {
  const prop = (name) => body.match(new RegExp(`${name}:\\s*([^;]+);`))?.[1].trim();
  return {
    subset,
    family: prop("font-family").replace(/['"]/g, ""),
    style: prop("font-style"),
    weight: Number(prop("font-weight")),
    url: prop("src").match(/url\(([^)]+)\)/)[1],
    range: prop("unicode-range"),
  };
});
if (!faces.length) throw new Error("Aucune @font-face dans la réponse de Google Fonts.");

// Polices variables (Fraunces, Instrument Sans) : un seul fichier pour toutes
// les graisses → une seule @font-face avec une plage de graisses.
const groups = new Map();
for (const f of faces) {
  const key = `${f.family}|${f.style}|${f.subset}|${f.url}`;
  const g = groups.get(key);
  if (g) g.weights.push(f.weight);
  else groups.set(key, { ...f, weights: [f.weight] });
}

await mkdir(FONT_DIR, { recursive: true });
const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-");
const rules = [];
for (const g of groups.values()) {
  const min = Math.min(...g.weights);
  const max = Math.max(...g.weights);
  // Fichier statique (une graisse) ou variable (plusieurs graisses, même fichier).
  const shared = [...groups.values()].filter((o) => o.family === g.family && o.style === g.style && o.subset === g.subset).length > 1;
  const file = `${slug(g.family)}-${g.style}-${g.subset}${shared ? `-${min}` : ""}.woff2`;
  const buf = Buffer.from(await fetch(g.url, { headers: { "User-Agent": UA } }).then((r) => r.arrayBuffer()));
  await writeFile(join(FONT_DIR, file), buf);
  console.log(`${file.padEnd(48)} ${(buf.length / 1024).toFixed(1)} Ko`);
  rules.push(
    `/* ${g.subset} */\n@font-face {\n  font-family: '${g.family}';\n  font-style: ${g.style};\n  font-weight: ${min === max ? min : `${min} ${max}`};\n  font-display: swap;\n  src: url(../assets/fonts/${file}) format('woff2');\n  unicode-range: ${g.range};\n}`,
  );
}

await writeFile(
  CSS_OUT,
  `/* Généré par scripts/self-host-fonts.mjs — ne pas modifier à la main.\n   Polices du site public (Fraunces, Instrument Sans, IBM Plex Sans Arabic,\n   Amiri), hébergées avec le site. Les deux fichiers latins critiques sont\n   préchargés par index.html (plugin fmt-font-preload, vite.config.js). */\n\n${rules.join("\n")}\n`,
  "utf8",
);
console.log(`→ ${rules.length} @font-face dans src/styles/fonts.css`);

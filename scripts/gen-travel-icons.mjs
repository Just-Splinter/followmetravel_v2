// Génère src/icons/travelIcons.gen.js : dessin (nœuds sûrs) des icônes du jeu « Voyage »
// et des équivalents d'emojis, depuis @iconify-json/tabler (MIT). `npm run icons:gen`.
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { EMOJI_TO_ICON, TRAVEL_GROUPS } from "../src/icons/travelCatalog.js";
import { parseSvgBody } from "../src/icons/svgNodes.js";

const require = createRequire(import.meta.url);
const set = JSON.parse(readFileSync(require.resolve("@iconify-json/tabler/icons.json"), "utf8"));
const names = [...new Set([...TRAVEL_GROUPS.flatMap((g) => g.icons.map(([n]) => n)), ...Object.values(EMOJI_TO_ICON)])];
const resolve = (n) => set.icons[n] || (set.aliases?.[n] && set.icons[set.aliases[n].parent]);
const out = {};
const missing = [];
for (const n of names) {
  const icon = resolve(n);
  if (!icon) missing.push(n);
  else out[n] = parseSvgBody(icon.body);
}
if (missing.length) {
  console.error("Icônes introuvables dans Tabler :", missing.join(", "));
  process.exit(1);
}
writeFileSync(
  new URL("../src/icons/travelIcons.gen.js", import.meta.url),
  `// Généré par scripts/gen-travel-icons.mjs depuis @iconify-json/tabler (Tabler Icons, MIT) — ne pas modifier.\nexport const TRAVEL_ICON_NODES = ${JSON.stringify(out)};\n`,
);
console.log(`${Object.keys(out).length} icônes écrites dans src/icons/travelIcons.gen.js`);

// Images statiques de public/ : versions légères pour PageSpeed.
//
//   node scripts/optimize-public-images.mjs
//
// Utilise sharp, déjà installé pour l'API (api/node_modules) : lancer
// `npm ci` dans api/ au préalable sur une machine neuve.
//
//  - public/omra/*.jpg : recompression JPEG progressive (mozjpeg q82), mêmes
//    dimensions, seulement si le gain dépasse 25 % — relancer le script ne
//    dégrade donc pas les images une seconde fois.
//  - public/omra/hero-makkah-<w>.avif|webp : versions responsive de l'image
//    hero Omra (640, 960, 1280 px de large) pour <picture>/srcset.
//  - public/logo-w140.webp, logo-w280.webp : logo de l'en-tête et du pied de
//    page (affiché ~52–76 px de large ; logo-256.png fait 96 Ko).
//  - public/favicon-96.png : favicon léger (favicon.png fait 515×918, 97 Ko).
//  - public/hero/*.avif : images de secours du hero (sans diapositives dans le
//    CMS), ramenées de ~4 000 à 2 560 px de large si le gain dépasse 25 %.
//    hero/indonesia.jpg (image Open Graph) n'est pas modifiée ; copie allégée
//    hero/indonesia-bg.avif pour le hero de secours.

import { readdir, readFile, stat, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { join } from "node:path";

const ROOT = process.cwd();
const PUB = join(ROOT, "public");
const sharp = createRequire(join(ROOT, "api/package.json"))("sharp");

const kb = (n) => `${(n / 1024).toFixed(0)} Ko`;

/** Remplace `file` par `buf` si le gain dépasse `minGain` (25 %). */
async function replaceIfSmaller(file, buf, minGain = 0.25) {
  const before = (await stat(file)).size;
  if (buf.length > before * (1 - minGain)) {
    console.log(`= ${file.slice(PUB.length + 1)} (${kb(before)}, gain insuffisant)`);
    return;
  }
  await writeFile(file, buf);
  console.log(`✓ ${file.slice(PUB.length + 1)} ${kb(before)} → ${kb(buf.length)}`);
}

async function out(name, buf) {
  await writeFile(join(PUB, name), buf);
  console.log(`+ ${name} ${kb(buf.length)}`);
}

// ── Omra ─────────────────────────────────────────────────────────────
const omraDir = join(PUB, "omra");
for (const f of (await readdir(omraDir)).filter((f) => /^[a-z-]+\.jpe?g$/.test(f))) {
  const file = join(omraDir, f);
  const buf = await sharp(await readFile(file)).rotate().jpeg({ quality: 82, mozjpeg: true, progressive: true }).toBuffer();
  await replaceIfSmaller(file, buf);
}
{
  const src = await readFile(join(omraDir, "hero-makkah.jpg"));
  for (const w of [640, 960, 1280]) {
    const img = () => sharp(src).rotate().resize({ width: w, withoutEnlargement: true });
    await out(`omra/hero-makkah-${w}.avif`, await img().avif({ quality: 55, effort: 5 }).toBuffer());
    await out(`omra/hero-makkah-${w}.webp`, await img().webp({ quality: 78 }).toBuffer());
  }
}

// ── Logo et favicon ──────────────────────────────────────────────────
{
  const logo = await readFile(join(PUB, "logo-256.png"));
  for (const w of [140, 280]) {
    await out(`logo-w${w}.webp`, await sharp(logo).resize({ width: w }).webp({ quality: 90, alphaQuality: 100 }).toBuffer());
  }
  const fav = await readFile(join(PUB, "favicon.png"));
  await out("favicon-96.png", await sharp(fav).resize({ height: 96 }).png({ compressionLevel: 9, palette: true }).toBuffer());
}

// ── Hero de secours ──────────────────────────────────────────────────
const heroDir = join(PUB, "hero");
for (const f of (await readdir(heroDir)).filter((f) => f.endsWith(".avif"))) {
  const file = join(heroDir, f);
  const buf = await sharp(await readFile(file)).rotate().resize({ width: 2560, withoutEnlargement: true }).avif({ quality: 60, effort: 5 }).toBuffer();
  await replaceIfSmaller(file, buf);
}
// indonesia.jpg reste l'image Open Graph (inchangée) ; le hero de secours
// utilise une copie allégée (services/heroSlides.js, bgLocal).
await out(
  "hero/indonesia-bg.avif",
  await sharp(await readFile(join(heroDir, "indonesia.jpg"))).rotate().resize({ width: 2560, withoutEnlargement: true }).avif({ quality: 60, effort: 5 }).toBuffer(),
);

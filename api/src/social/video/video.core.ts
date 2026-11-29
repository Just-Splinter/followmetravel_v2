/**
 * Vidéos marketing (diaporama) : règles pures, sans base, réseau ni ffmpeg.
 * Validation des paramètres, plan des scènes (durées en images), SVG des
 * textes (échappement XML, arabe de droite à gauche), arguments ffmpeg,
 * analyse de la progression, pré-remplissage depuis le catalogue.
 *
 * Moteur unique pour l'instant : « slideshow » (photos du catalogue, zoom
 * lent, fondus enchaînés, textes superposés). Les moteurs payants (modèles
 * pro, vidéo IA, voix off) viendront se brancher sur `engine`.
 */

import { mediaIdOf } from "../social.core";
import { money, type Departure, type SeoModel } from "../../seo/seo.core";

/* ── Formats ──────────────────────────────────────────────────────────── */

export const VIDEO_ENGINES = ["slideshow"] as const;
export type VideoEngine = (typeof VIDEO_ENGINES)[number];

export const VIDEO_FORMATS = ["vertical", "square", "landscape"] as const;
export type VideoFormat = (typeof VIDEO_FORMATS)[number];

export const VIDEO_TEMPLATES = ["depart", "destination", "omra", "libre"] as const;
export type VideoTemplate = (typeof VIDEO_TEMPLATES)[number];

export const VIDEO_LANGUAGES = ["fr", "ar"] as const;
export type VideoLanguage = (typeof VIDEO_LANGUAGES)[number];

export const VIDEO_STATUSES = ["queued", "rendering", "done", "failed"] as const;
export type VideoStatus = (typeof VIDEO_STATUSES)[number];

export const DIMENSIONS: Record<VideoFormat, { width: number; height: number }> = {
  vertical: { width: 1080, height: 1920 },
  square: { width: 1080, height: 1080 },
  landscape: { width: 1920, height: 1080 },
};

/**
 * Zones de sécurité (fractions de l'image) : aucun texte dans les ~15 % du
 * haut et ~20 % du bas en vertical (interface TikTok / Reels / Shorts :
 * nom du compte, légende, boutons), marges latérales pour les boutons de droite.
 */
export const SAFE_ZONES: Record<VideoFormat, { top: number; bottom: number; side: number }> = {
  vertical: { top: 0.15, bottom: 0.2, side: 0.1 },
  square: { top: 0.08, bottom: 0.1, side: 0.07 },
  landscape: { top: 0.08, bottom: 0.12, side: 0.08 },
};

/** Zone où le texte est permis, en pixels. */
export function safeBox(format: VideoFormat) {
  const { width, height } = DIMENSIONS[format];
  const z = SAFE_ZONES[format];
  const top = Math.round(height * z.top);
  const bottom = Math.round(height * (1 - z.bottom));
  const left = Math.round(width * z.side);
  return { top, bottom, left, right: width - left, width: width - 2 * left, height: bottom - top };
}

export const FPS = 30;
/** Fondu enchaîné entre deux scènes. */
export const TRANSITION_FRAMES = 15;
export const MIN_TOTAL_S = 10;
export const MAX_TOTAL_S = 45;
export const MIN_IMAGES = 2;
export const MAX_IMAGES = 10;
export const MIN_PER_IMAGE_S = 2;
export const MAX_PER_IMAGE_S = 5;
/** Agrandissement des photos avant le zoom lent (mouvement plus fluide). */
export const BG_SCALE = 1.5;

export const TEXT_LIMITS = { title: 70, subtitle: 90, price: 40, dates: 90, cta: 60, perImage: 60 } as const;

export const BRAND = {
  /** Accent des vidéos (hors Omra) : or Asfari (clé gardée). */
  orange: "#C9A227",
  gold: "#C9A24A",
  cream: "#FFF7EF",
  ink: "#1F1A14",
  site: "asfari.ma",
};

/* ── Validation ───────────────────────────────────────────────────────── */

export interface VideoTexts {
  title: string;
  subtitle: string;
  price: string;
  dates: string;
  cta: string;
  perImage: string[];
}

export interface VideoParams {
  postId: string | null;
  engine: VideoEngine;
  format: VideoFormat;
  language: VideoLanguage;
  template: VideoTemplate;
  images: string[];
  texts: VideoTexts;
  durationPerImage: number;
  musicUrl: string | null;
}

/** Texte saisi → une ligne propre (caractères de contrôle retirés : ils sont invalides en XML). */
export function cleanText(raw: unknown): string {
  return String(raw ?? "")
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f-\u009f​﻿￾￿]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const ID_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,35}$/;

export function validateVideoInput(body: unknown, mediaPublicUrl: string): VideoParams | { error: string } {
  if (!body || typeof body !== "object" || Array.isArray(body)) return { error: "Corps JSON attendu." };
  const b = body as Record<string, unknown>;

  const engine = b.engine ?? "slideshow";
  if (!VIDEO_ENGINES.includes(engine as VideoEngine)) return { error: "Moteur de rendu indisponible : seul « slideshow » (diaporama) est proposé pour l'instant." };
  const format = b.format ?? "vertical";
  if (!VIDEO_FORMATS.includes(format as VideoFormat)) return { error: "Format : vertical, square ou landscape." };
  const language = b.language ?? "fr";
  if (!VIDEO_LANGUAGES.includes(language as VideoLanguage)) return { error: "Langue : fr ou ar." };
  const template = b.template ?? "libre";
  if (!VIDEO_TEMPLATES.includes(template as VideoTemplate)) return { error: "Modèle : depart, destination, omra ou libre." };

  let postId: string | null = null;
  if (b.postId !== undefined && b.postId !== null && b.postId !== "") {
    if (typeof b.postId !== "string" || !ID_PATTERN.test(b.postId)) return { error: "postId invalide." };
    postId = b.postId;
  }

  if (!Array.isArray(b.images)) return { error: `Images : liste de ${MIN_IMAGES} à ${MAX_IMAGES} URLs attendue.` };
  const images = b.images.map((u) => String(u ?? "").trim());
  if (images.length < MIN_IMAGES || images.length > MAX_IMAGES) return { error: `Images : ${MIN_IMAGES} à ${MAX_IMAGES} attendues (${images.length} reçues).` };
  for (const url of images) {
    if (!mediaIdOf(url, mediaPublicUrl)) return { error: "Images : seules les images du stockage du site (téléversées dans le dashboard) sont acceptées." };
  }

  const t = (b.texts && typeof b.texts === "object" && !Array.isArray(b.texts) ? b.texts : {}) as Record<string, unknown>;
  const texts: VideoTexts = { title: "", subtitle: "", price: "", dates: "", cta: "", perImage: [] };
  for (const key of ["title", "subtitle", "price", "dates", "cta"] as const) {
    if (t[key] !== undefined && t[key] !== null && typeof t[key] !== "string") return { error: `Texte « ${key} » : chaîne attendue.` };
    const value = cleanText(t[key]);
    if (value.length > TEXT_LIMITS[key]) return { error: `Texte « ${key} » : ${TEXT_LIMITS[key]} caractères au plus.` };
    texts[key] = value;
  }
  if (!texts.title) return { error: "Titre de la vidéo obligatoire." };
  if (t.perImage !== undefined && t.perImage !== null) {
    if (!Array.isArray(t.perImage)) return { error: "Textes par image : liste attendue." };
    if (t.perImage.length > images.length) return { error: "Textes par image : un au plus par image." };
    for (const raw of t.perImage) {
      const value = cleanText(raw);
      if (value.length > TEXT_LIMITS.perImage) return { error: `Texte par image : ${TEXT_LIMITS.perImage} caractères au plus.` };
      texts.perImage.push(value);
    }
  }

  const dpi = b.durationPerImage === undefined || b.durationPerImage === null ? 3 : Number(b.durationPerImage);
  if (!Number.isFinite(dpi) || dpi < MIN_PER_IMAGE_S || dpi > MAX_PER_IMAGE_S) return { error: `Durée par image : ${MIN_PER_IMAGE_S} à ${MAX_PER_IMAGE_S} secondes.` };

  let musicUrl: string | null = null;
  if (b.musicUrl !== undefined && b.musicUrl !== null && b.musicUrl !== "") {
    if (typeof b.musicUrl !== "string" || !mediaIdOf(b.musicUrl.trim(), mediaPublicUrl)) {
      return { error: "Musique : seules les pistes téléversées dans le dashboard (bibliothèque « Musiques ») sont acceptées." };
    }
    musicUrl = b.musicUrl.trim();
  }

  return {
    postId,
    engine: engine as VideoEngine,
    format: format as VideoFormat,
    language: language as VideoLanguage,
    template: template as VideoTemplate,
    images,
    texts,
    durationPerImage: Math.round(dpi * 10) / 10,
    musicUrl,
  };
}

/* ── Scènes ───────────────────────────────────────────────────────────── */

export type SceneKind = "opening" | "photo" | "price" | "dates" | "final";
/** Mouvement de la photo : zoom avant, zoom arrière, panoramique. */
export type Motion = "zoom-in" | "zoom-out" | "pan-left" | "pan-right" | "still";

export interface Scene {
  kind: SceneKind;
  /** Index de la photo de fond (null : fond uni de la scène finale). */
  image: number | null;
  /** Fond flouté et assombri (scènes prix et dates). */
  blurred: boolean;
  text: string;
  frames: number;
  motion: Motion;
}

export interface ScenePlan {
  scenes: Scene[];
  totalFrames: number;
  /** Durée réelle (s), fondus déduits. */
  duration: number;
}

const MOTIONS: Motion[] = ["zoom-in", "pan-right", "zoom-out", "pan-left"];

/**
 * Scènes : ouverture (photo 1 + titre), une scène par photo suivante (texte
 * court facultatif), prix, dates, fin (logo + appel à l'action). Durée
 * totale ramenée entre 10 et 45 s en ajustant les scènes photo.
 * Modèle « depart » : les dates avant le prix.
 */
export function planScenes(p: Pick<VideoParams, "images" | "texts" | "durationPerImage" | "template">): ScenePlan {
  const sec = (s: number) => Math.round(s * FPS);
  const n = p.images.length;
  const photo = sec(p.durationPerImage);
  const scenes: Scene[] = [];
  scenes.push({ kind: "opening", image: 0, blurred: false, text: p.texts.title, frames: Math.max(photo, sec(3)), motion: "zoom-in" });
  for (let i = 1; i < n; i++) {
    scenes.push({ kind: "photo", image: i, blurred: false, text: p.texts.perImage[i] ?? "", frames: photo, motion: MOTIONS[i % MOTIONS.length] });
  }
  const price: Scene | null = p.texts.price ? { kind: "price", image: 0, blurred: true, text: p.texts.price, frames: sec(3), motion: "zoom-out" } : null;
  const dates: Scene | null = p.texts.dates ? { kind: "dates", image: Math.min(1, n - 1), blurred: true, text: p.texts.dates, frames: sec(3.5), motion: "zoom-in" } : null;
  for (const s of p.template === "depart" ? [dates, price] : [price, dates]) if (s) scenes.push(s);
  scenes.push({ kind: "final", image: null, blurred: false, text: p.texts.cta, frames: sec(3.5), motion: "still" });

  const total = () => scenes.reduce((s, x) => s + x.frames, 0) - TRANSITION_FRAMES * (scenes.length - 1);
  const photos = scenes.filter((s) => s.kind === "photo" || s.kind === "opening");
  // Trop long : scènes photo raccourcies (2 s au moins, ouverture 2,5 s).
  if (total() > sec(MAX_TOTAL_S)) {
    const excess = total() - sec(MAX_TOTAL_S);
    const flexible = photos.reduce((s, x) => s + x.frames - sec(x.kind === "opening" ? 2.5 : MIN_PER_IMAGE_S), 0);
    const ratio = Math.min(1, excess / Math.max(1, flexible));
    for (const s of photos) {
      const min = sec(s.kind === "opening" ? 2.5 : MIN_PER_IMAGE_S);
      s.frames = Math.max(min, Math.floor(s.frames - (s.frames - min) * ratio));
    }
    while (total() > sec(MAX_TOTAL_S)) {
      const longest = photos.reduce((a, b) => (b.frames > a.frames ? b : a));
      longest.frames--;
    }
    // Arrondis : complété jusqu'à 45 s exactement.
    while (total() < sec(MAX_TOTAL_S)) photos.reduce((a, b) => (b.frames < a.frames ? b : a)).frames++;
  }
  // Trop court : scènes photo allongées (5 s au plus), puis la fin.
  while (total() < sec(MIN_TOTAL_S)) {
    const shortest = photos.filter((s) => s.frames < sec(MAX_PER_IMAGE_S)).sort((a, b) => a.frames - b.frames)[0];
    if (shortest) shortest.frames++;
    else scenes[scenes.length - 1].frames++;
  }
  const totalFrames = total();
  return { scenes, totalFrames, duration: totalFrames / FPS };
}

/** Début de chaque scène dans la vidéo finale (s), fondus compris : offsets de xfade. */
export function sceneOffsets(plan: ScenePlan): number[] {
  const out: number[] = [];
  let at = 0;
  for (const s of plan.scenes) {
    out.push(at / FPS);
    at += s.frames - TRANSITION_FRAMES;
  }
  return out;
}

/* ── Textes (SVG → PNG transparent par sharp/librsvg/pango) ───────────── */

export function escapeXml(s: string): string {
  return cleanText(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" })[c]!);
}

const ARABIC = /[؀-ۿݐ-ݿࢠ-ࣿﭐ-﷿ﹰ-﻿]/;
export const isArabic = (s: string) => ARABIC.test(s);

/** Largeur estimée d'un texte (px) : moyenne par caractère, suffisante pour couper les lignes. */
export function textWidth(text: string, size: number, bold: boolean): number {
  let w = 0;
  for (const ch of text) {
    if (ch === " ") w += 0.26;
    else if (ARABIC.test(ch)) w += 0.47;
    else if (/[A-ZÀ-ÖØ-ÞMW0-9]/.test(ch)) w += 0.66;
    else if (/[iljtf.,:;'!|]/.test(ch)) w += 0.3;
    else w += 0.55;
  }
  return w * size * (bold ? 1.06 : 1);
}

/** Coupe un texte en lignes (mots entiers), réduit la police si besoin, « … » en dernier recours. */
export function wrapText(text: string, maxWidth: number, size: number, opts: { bold: boolean; maxLines: number; minSize: number }) {
  const words = cleanText(text).split(" ").filter(Boolean);
  let fs = size;
  for (;;) {
    const lines: string[] = [];
    for (const word of words) {
      const last = lines[lines.length - 1];
      if (last !== undefined && textWidth(`${last} ${word}`, fs, opts.bold) <= maxWidth) lines[lines.length - 1] = `${last} ${word}`;
      else lines.push(word);
    }
    const fits = lines.length <= opts.maxLines && lines.every((l) => textWidth(l, fs, opts.bold) <= maxWidth);
    if (fits || fs <= opts.minSize) {
      if (!fits) {
        const kept = lines.slice(0, opts.maxLines);
        let lastLine = kept[kept.length - 1] ?? "";
        while (lastLine.length > 1 && textWidth(`${lastLine}…`, fs, opts.bold) > maxWidth) lastLine = lastLine.slice(0, -1);
        kept[kept.length - 1] = lines.length > opts.maxLines || lastLine !== lines[kept.length - 1] ? `${lastLine.trimEnd()}…` : lastLine;
        return { lines: kept, size: fs };
      }
      return { lines, size: fs };
    }
    fs = Math.max(opts.minSize, Math.round(fs * 0.9));
  }
}

export interface Overlay {
  /** SVG complet (largeur × hauteur de la zone), à rendre en PNG transparent. */
  svg: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

interface Line {
  text: string;
  size: number;
  bold: boolean;
  color: string;
  /** Espace avant la ligne (px). */
  gap?: number;
}

const FONT_LATIN = "'Noto Sans', 'Noto Sans Arabic', sans-serif";
const FONT_ARABIC = "'Noto Sans Arabic', 'Noto Sans', sans-serif";

/**
 * Bloc de lignes centrées → SVG. Arabe : direction="rtl" + xml:lang (pango
 * applique l'algorithme bidi et la mise en forme des lettres) ; l'ancrage au
 * centre garde le même placement dans les deux sens.
 */
export function blockSvg(lines: Line[], width: number, language: VideoLanguage, opts: { shadow: boolean }) {
  const rtl = language === "ar";
  const lh = (l: Line) => Math.round(l.size * (rtl ? 1.45 : 1.25));
  const pad = 24;
  let y = pad;
  const parts: string[] = [];
  for (const l of lines) {
    y += l.gap ?? 0;
    const baseline = y + Math.round(lh(l) * 0.78);
    const arabicLine = rtl || isArabic(l.text);
    parts.push(
      `<text x="${width / 2}" y="${baseline}" font-size="${l.size}" font-weight="${l.bold ? 700 : 400}" fill="${l.color}"` +
        ` font-family="${arabicLine ? FONT_ARABIC : FONT_LATIN}" text-anchor="middle"` +
        (arabicLine ? ` direction="rtl" unicode-bidi="embed" xml:lang="ar"` : ` xml:lang="fr"`) +
        `>${escapeXml(l.text)}</text>`,
    );
    y += lh(l);
  }
  const height = y + pad;
  const filter = opts.shadow
    ? `<defs><filter id="s" x="-10%" y="-30%" width="120%" height="160%"><feGaussianBlur in="SourceAlpha" stdDeviation="6"/><feOffset dy="3" result="b"/><feComponentTransfer><feFuncA type="linear" slope="0.75"/></feComponentTransfer><feMerge><feMergeNode/><feMergeNode in="SourceGraphic"/></feMerge></filter></defs>`
    : "";
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"${rtl ? ` direction="rtl"` : ""}>` +
    filter +
    `<g${opts.shadow ? ` filter="url(#s)"` : ""}>${parts.join("")}</g></svg>`;
  return { svg, height };
}

const LABELS: Record<VideoLanguage, { from: string; departures: string; cta: string }> = {
  fr: { from: "À partir de", departures: "Départs", cta: "Réservez sur asfari.ma" },
  ar: { from: "ابتداءً من", departures: "مواعيد الانطلاق", cta: "احجزوا الآن على asfari.ma" },
};
export const defaultCta = (language: VideoLanguage) => LABELS[language].cta;

/** « À partir de 14 900 DH » → libellé + montant (montant mis en avant). */
export function splitPrice(text: string): { label: string; amount: string } {
  const m = /^(.*?)(\d[\d\s.,  ]*\s*(?:DH|MAD|dhs?|€|درهم)?.*)$/iu.exec(cleanText(text));
  if (!m || !m[1].trim()) return { label: "", amount: cleanText(text) };
  return { label: m[1].trim().replace(/[:：]$/, "").trim(), amount: m[2].trim() };
}

/** « Départs : 19 déc., 10 oct. » → libellé + dates. */
export function splitDates(text: string): { label: string; dates: string } {
  const m = /^([^:：]{2,30})[:：]\s*(.+)$/.exec(cleanText(text));
  return m ? { label: m[1].trim(), dates: m[2].trim() } : { label: "", dates: cleanText(text) };
}

/**
 * Textes d'une scène → overlay (bloc positionné dans la zone de sécurité),
 * ou null si la scène n'a pas de texte. Taille de police relative à la
 * largeur utile pour que les trois formats gardent les mêmes proportions.
 */
export function sceneOverlay(scene: Scene, p: Pick<VideoParams, "format" | "language" | "texts" | "template">, siteLabel = BRAND.site): Overlay | null {
  const box = safeBox(p.format);
  const u = Math.min(box.width, 960) / 960; // unité : 1 pour 960 px utiles
  const L = LABELS[p.language];
  const accent = p.template === "omra" ? BRAND.gold : BRAND.orange;
  const fit = (text: string, size: number, bold: boolean, maxLines: number) => wrapText(text, box.width, Math.round(size * u), { bold, maxLines, minSize: Math.round(size * u * 0.6) });
  const lines: Line[] = [];
  const add = (text: string, size: number, bold: boolean, color: string, maxLines: number, gap = 0) => {
    if (!text) return;
    const w = fit(text, size, bold, maxLines);
    w.lines.forEach((t, i) => lines.push({ text: t, size: w.size, bold, color, gap: i === 0 ? Math.round(gap * u) : 0 }));
  };
  let anchor: "bottom" | "center" = "center";
  let shadow = true;

  switch (scene.kind) {
    case "opening":
      add(p.texts.title, 92, true, "#FFFFFF", 3);
      // Sans sous-titre : le texte de la première photo (sinon jamais affiché).
      add(p.texts.subtitle || p.texts.perImage[0] || "", 46, false, "#FFFFFF", 2, 18);
      anchor = "bottom";
      break;
    case "photo":
      if (!scene.text) return null;
      add(scene.text, 60, true, "#FFFFFF", 2);
      anchor = "bottom";
      break;
    case "price": {
      const { label, amount } = splitPrice(scene.text);
      add(label || L.from, 50, false, "#FFFFFF", 1);
      add(amount, 120, true, "#FFFFFF", 2, 8);
      break;
    }
    case "dates": {
      const { label, dates } = splitDates(scene.text);
      add(label || L.departures, 50, false, "#FFFFFF", 1);
      add(dates, 72, true, "#FFFFFF", 3, 12);
      break;
    }
    case "final":
      add(scene.text || L.cta, 58, true, BRAND.ink, 3);
      // Site rappelé sous l'appel à l'action, sauf s'il y figure déjà.
      if (!(scene.text || L.cta).toLowerCase().includes(siteLabel.toLowerCase())) add(siteLabel, 46, true, accent, 1, 22);
      shadow = false;
      anchor = "bottom";
      break;
  }
  if (!lines.length) return null;
  const block = blockSvg(lines, box.width, p.language, { shadow });
  // Bloc plus haut que la zone (ne devrait pas arriver : lignes limitées) : ramené dedans.
  const height = Math.min(block.height, box.height);
  const y = anchor === "bottom" ? box.bottom - height : Math.round(box.top + (box.height - height) / 2);
  return { svg: block.svg, x: box.left, y, width: box.width, height };
}

/** Voile sombre derrière le texte (composé sur la photo de fond par sharp). */
export function scrimSvg(scene: Scene, width: number, height: number): string | null {
  if (scene.kind === "final") return null;
  if (scene.blurred) return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="100%" height="100%" fill="#000" fill-opacity="0.42"/></svg>`;
  if (scene.kind === "photo" && !scene.text) return null;
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1">` +
    `<stop offset="0" stop-color="#000" stop-opacity="0"/><stop offset="0.35" stop-color="#000" stop-opacity="0"/>` +
    `<stop offset="0.75" stop-color="#000" stop-opacity="0.55"/><stop offset="1" stop-color="#000" stop-opacity="0.7"/>` +
    `</linearGradient></defs><rect width="100%" height="100%" fill="url(#g)"/></svg>`
  );
}

/* ── ffmpeg ───────────────────────────────────────────────────────────── */

export interface SceneInputs {
  /** Fond de chaque scène (JPEG déjà à BG_SCALE × la taille de sortie). */
  backgrounds: string[];
  /** Texte de chaque scène (PNG transparent) ou null. */
  overlays: ({ path: string; x: number; y: number } | null)[];
  /** Fils d'encodage x264 (mémoire du pod limitée). */
  threads: number;
}

const r3 = (n: number) => Math.round(n * 1000) / 1000;

/** Expressions zoompan (zoom lent ou panoramique) pour `frames` images. */
export function motionExpr(motion: Motion, frames: number): { z: string; x: string; y: string } {
  const d = Math.max(1, frames - 1);
  const cx = "iw/2-(iw/zoom/2)";
  const cy = "ih/2-(ih/zoom/2)";
  switch (motion) {
    case "zoom-in":
      return { z: `1+0.12*on/${d}`, x: cx, y: cy };
    case "zoom-out":
      return { z: `1.12-0.12*on/${d}`, x: cx, y: cy };
    case "pan-right":
      return { z: "1.12", x: `(iw-iw/zoom)*on/${d}`, y: cy };
    case "pan-left":
      return { z: "1.12", x: `(iw-iw/zoom)*(1-on/${d})`, y: cy };
    default:
      return { z: `1+0.04*on/${d}`, x: cx, y: cy };
  }
}

/**
 * Rendu par morceaux (mémoire bornée quel que soit le nombre de photos) :
 * le morceau i contient la scène i (sans le fondu d'entrée, porté par le
 * morceau précédent) et son fondu enchaîné vers la scène i + 1. Chaque
 * processus ffmpeg n'ouvre donc que 2 à 4 images. Les morceaux, encodés à
 * l'identique, sont ensuite mis bout à bout sans réencodage (concat -c copy).
 * Longueurs (images) : F0, puis Fi − T ; somme = totalFrames.
 */
export function segmentFrames(plan: ScenePlan): number[] {
  return plan.scenes.map((s, i) => s.frames - (i > 0 ? TRANSITION_FRAMES : 0));
}

/** Options x264 communes à tous les morceaux (concaténables sans réencodage). */
export const X264_ARGS = (threads: number) => [
  "-c:v", "libx264",
  "-preset", "veryfast",
  "-profile:v", "high",
  "-level:v", "4.1",
  "-pix_fmt", "yuv420p",
  "-crf", "21",
  "-maxrate", "10M",
  "-bufsize", "20M",
  "-r", String(FPS),
  "-g", String(FPS * 2),
  "-x264-params", "rc-lookahead=10",
  "-threads", String(threads),
];

/**
 * Arguments ffmpeg du morceau i : zoompan de la photo (zoom lent ou
 * panoramique), texte en fondu d'entrée, fondu enchaîné (xfade) vers la
 * scène suivante, fondu au noir au tout début et à la toute fin.
 * H.264 high yuv420p 30 i/s, sans audio (ajouté à l'assemblage).
 */
export function buildSegmentArgs(plan: ScenePlan, i: number, format: VideoFormat, inputs: SceneInputs, output: string): string[] {
  const { width, height } = DIMENSIONS[format];
  const last = plan.scenes.length - 1;
  const lengths = segmentFrames(plan);
  const args = ["-hide_banner", "-nostdin", "-loglevel", "error", "-y", "-progress", "pipe:1", "-nostats", "-filter_complex_threads", "1"];
  const filters: string[] = [];
  let input = 0;
  const tr = TRANSITION_FRAMES / FPS;

  const scene = (k: number, label: string) => {
    const sc = plan.scenes[k];
    args.push("-i", inputs.backgrounds[k]);
    const bg = input++;
    const m = motionExpr(sc.motion, sc.frames);
    filters.push(`[${bg}:v]zoompan=z='${m.z}':x='${m.x}':y='${m.y}':d=${sc.frames}:s=${width}x${height}:fps=${FPS},setsar=1,format=yuv420p[b${label}]`);
    const ov = inputs.overlays[k];
    if (ov) {
      args.push("-i", ov.path);
      const o = input++;
      // Texte : apparaît en fondu juste après le début de la scène (après le fondu enchaîné).
      filters.push(
        `[${o}:v]format=rgba,loop=loop=${sc.frames - 1}:size=1:start=0,settb=1/${FPS},setpts=N,fade=t=in:st=${k === 0 ? 0.2 : r3(tr)}:d=0.5:alpha=1[t${label}]`,
        `[b${label}][t${label}]overlay=x=${ov.x}:y=${ov.y}:format=auto:eof_action=pass,format=yuv420p[s${label}]`,
      );
    } else {
      filters.push(`[b${label}]null[s${label}]`);
    }
  };

  scene(i, "a");
  // Début de la scène déjà montré pendant le fondu du morceau précédent.
  filters.push(i > 0 ? `[sa]trim=start_frame=${TRANSITION_FRAMES},setpts=PTS-STARTPTS[ca]` : `[sa]null[ca]`);
  let out = "ca";
  if (i < last) {
    scene(i + 1, "b");
    filters.push(`[sb]trim=end_frame=${TRANSITION_FRAMES},setpts=PTS-STARTPTS[cb]`);
    filters.push(`[ca][cb]xfade=transition=fade:duration=${r3(tr)}:offset=${r3((lengths[i] - TRANSITION_FRAMES) / FPS)}[x]`);
    out = "x";
  }
  const fades: string[] = [];
  if (i === 0) fades.push("fade=t=in:st=0:d=0.3");
  if (i === last) fades.push(`fade=t=out:st=${r3(lengths[i] / FPS - 0.6)}:d=0.6`);
  filters.push(`[${out}]${[...fades, "format=yuv420p"].join(",")}[vout]`);

  args.push("-filter_complex", filters.join(";"), "-map", "[vout]", "-an", ...X264_ARGS(inputs.threads), "-frames:v", String(lengths[i]), output);
  return args;
}

/** Liste du démultiplexeur concat (chemins entre apostrophes, échappées). */
export function concatList(files: string[]): string {
  return files.map((f) => `file '${f.replace(/'/g, "'\\''")}'`).join("\n") + "\n";
}

/**
 * Assemblage : morceaux bout à bout sans réencodage, +faststart ; musique
 * (si choisie) en boucle, coupée à la durée, fondus d'entrée / sortie, AAC
 * 48 kHz stéréo.
 */
export function buildConcatArgs(plan: ScenePlan, list: string, music: string | null, output: string): string[] {
  const args = ["-hide_banner", "-nostdin", "-loglevel", "error", "-y", "-f", "concat", "-safe", "0", "-i", list];
  if (music) {
    const d = r3(plan.duration);
    args.push(
      "-stream_loop", "-1", "-i", music,
      "-filter_complex", `[1:a]atrim=0:${d},asetpts=PTS-STARTPTS,aresample=48000,afade=t=in:st=0:d=1,afade=t=out:st=${r3(Math.max(0, plan.duration - 2))}:d=2,volume=0.9[aout]`,
      "-map", "0:v", "-map", "[aout]", "-c:a", "aac", "-b:a", "160k", "-ar", "48000", "-ac", "2",
    );
  } else {
    args.push("-map", "0:v", "-an");
  }
  args.push("-c:v", "copy", "-t", String(r3(plan.duration)), "-movflags", "+faststart", output);
  return args;
}

/** Vignette JPEG : une image de la scène d'ouverture (titre visible). */
export function thumbnailArgs(video: string, output: string, atSeconds: number): string[] {
  return ["-hide_banner", "-nostdin", "-loglevel", "error", "-y", "-ss", String(r3(atSeconds)), "-i", video, "-frames:v", "1", "-q:v", "3", output];
}

/** Bloc de `-progress pipe:1` → secondes encodées (null si absent). */
export function parseProgress(chunk: string): number | null {
  let out: number | null = null;
  for (const m of chunk.matchAll(/^out_time_(?:us|ms)=(\d+)$/gm)) out = Number(m[1]) / 1e6;
  return out;
}

/* ── Pré-remplissage depuis le catalogue ──────────────────────────────── */

export interface Prefill {
  page: { type: "package" | "destination" | "omra"; path: string; label: string };
  template: VideoTemplate;
  language: VideoLanguage;
  texts: { title: string; subtitle: string; price: string; dates: string; cta: string; perImage: string[] };
  /** Photos du catalogue sur le stockage du site (utilisables telles quelles). */
  images: string[];
}

/** Traductions arabes d'un package (data.i18n.ar), facultatives. */
export interface ArabicOverlay {
  title?: string;
  subtitle?: string;
}

export function formatPrice(amount: number, language: VideoLanguage): string {
  if (!(amount > 0)) return "";
  const n = money(amount).replace(/ DH$/, "");
  return language === "ar" ? `${LABELS.ar.from} ${n} درهم` : `${LABELS.fr.from} ${n} DH`;
}

export function formatDates(isoDates: string[], language: VideoLanguage, max = 3): string {
  const unique = [...new Set(isoDates.map((d) => d.slice(0, 10)))].sort().slice(0, max);
  if (!unique.length) return "";
  const fmt = (iso: string) =>
    new Date(`${iso}T00:00:00Z`).toLocaleDateString(language === "ar" ? "ar-MA-u-nu-latn" : "fr-FR", { day: "numeric", month: language === "ar" ? "long" : "short", timeZone: "UTC" });
  return language === "ar" ? `${LABELS.ar.departures}: ${unique.map(fmt).join("، ")}` : `${LABELS.fr.departures} : ${unique.map(fmt).join(", ")}`;
}

const upcoming = (deps: Departure[], today: string) => deps.filter((d) => d.start >= today && !d.closed).sort((a, b) => a.start.localeCompare(b.start));

/**
 * Page liée (chemin du site) → textes proposés, uniquement depuis le
 * catalogue réel : prix et dates absents → champs vides (jamais inventés).
 */
export function prefillFromModel(
  model: SeoModel,
  path: string,
  language: VideoLanguage,
  mediaPublicUrl: string,
  ar: ArabicOverlay | null = null,
): Prefill | null {
  const cta = defaultCta(language);
  const usable = (urls: string[]) => [...new Set(urls.filter((u) => !!mediaIdOf(u, mediaPublicUrl)))].slice(0, MAX_IMAGES);
  const clip = (s: string, max: number) => (s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s);
  const pkgMatch = /^\/voyages\/([^/]+)(?:\/|$)/.exec(path);
  if (pkgMatch) {
    const id = decodeURIComponent(pkgMatch[1]);
    const p = model.packages.find((x) => x.id === id);
    if (!p) return null;
    const deps = upcoming(model.depsByPkg.get(p.id) ?? [], model.today);
    const subtitleFr = [p.duration, p.country].filter(Boolean).join(" · ");
    return {
      page: { type: "package", path: p.path, label: p.title },
      template: "depart",
      language,
      texts: {
        title: clip(language === "ar" ? ar?.title || p.title : p.title, 70),
        subtitle: clip(language === "ar" ? ar?.subtitle || "" : subtitleFr, 90),
        price: formatPrice(p.price, language),
        dates: formatDates(deps.map((d) => d.start), language),
        cta,
        perImage: [],
      },
      images: usable(p.images),
    };
  }
  if (path === "/omra" || path.startsWith("/omra/")) {
    const o = model.omra;
    if (!o) return null;
    const dates = o.dates.filter((d) => d.from.slice(0, 10) >= model.today).map((d) => d.from);
    return {
      page: { type: "omra", path: "/omra", label: `Omra ${o.year}` },
      template: "omra",
      language,
      texts: {
        title: language === "ar" ? `عمرة ${o.year}` : `Omra ${o.year}`,
        subtitle: language === "ar" ? "مكة المكرمة والمدينة المنورة" : clip(["Makkah & Madinah", o.duration].filter(Boolean).join(" · "), 90),
        price: formatPrice(o.minPrice, language),
        dates: formatDates(dates, language),
        cta,
        perImage: [],
      },
      images: [],
    };
  }
  const d = model.destinations.find((x) => x.path === path.replace(/\/$/, ""));
  if (d) {
    const n = d.packages.length;
    return {
      page: { type: "destination", path: d.path, label: d.name },
      template: "destination",
      language,
      texts: {
        title: clip(d.name, 70),
        subtitle: language === "ar" ? "رحلات منظمة انطلاقاً من الدار البيضاء" : n > 1 ? `${n} circuits au départ de Casablanca` : "Voyage organisé au départ de Casablanca",
        price: formatPrice(d.minPrice, language),
        dates: formatDates(upcoming(d.departures, model.today).map((x) => x.start), language),
        cta,
        perImage: [],
      },
      images: usable([d.image, ...d.packages.flatMap((p) => p.images)]),
    };
  }
  return null;
}

// Dashboard → Réseaux → Vidéos marketing : fonctions pures de l'assistant
// « Créer une vidéo » (diaporama rendu par l'API, routes /v1/social/videos).
// Formats par réseau, durées, validation des étapes, ordre des images, corps
// de la requête, normalisation des rendus et du pré-remplissage.
// Testées dans socialVideo.test.js — aucun appel réseau ici.

/** Moteur de rendu (seul « slideshow » existe ; point d'extension pour les modèles pro / la vidéo IA). */
export const VIDEO_ENGINE = "slideshow";

/** Formats rendus par l'API (30 i/s, H.264). */
export const VIDEO_FORMATS = {
  vertical: { label: "Vertical 9:16", size: "1080 × 1920", ratio: 9 / 16, use: "Reels, TikTok, Shorts" },
  square: { label: "Carré 1:1", size: "1080 × 1080", ratio: 1, use: "Fil Facebook, LinkedIn" },
  landscape: { label: "Paysage 16:9", size: "1920 × 1080", ratio: 16 / 9, use: "Facebook, LinkedIn, YouTube" },
};
export const VIDEO_FORMAT_KEYS = Object.keys(VIDEO_FORMATS);

/**
 * Vidéo par réseau : format conseillé (`best`), formats acceptables (`ok`),
 * durée conseillée en secondes et rappel affiché dans l'aide.
 */
export const NETWORK_VIDEO = {
  instagram: { best: "vertical", ok: ["vertical", "square"], advice: [15, 30], note: "Reels : vertical 9:16, de 3 à 90 s ; 15 à 30 s conseillées." },
  tiktok: { best: "vertical", ok: ["vertical"], advice: [15, 30], note: "Vertical 9:16 uniquement ; 15 à 30 s conseillées." },
  youtube: { best: "vertical", ok: ["vertical", "landscape"], advice: [15, 45], note: "Shorts : vertical 9:16, moins de 60 s." },
  facebook: { best: "square", ok: ["square", "landscape", "vertical"], advice: [15, 45], note: "Fil : carré ou paysage ; une vidéo verticale est publiée comme un Reel." },
  linkedin: { best: "square", ok: ["square", "landscape"], advice: [15, 45], note: "Carré ou paysage, 15 à 45 s." },
  x: { best: "landscape", ok: ["landscape", "square"], advice: [10, 45], note: "Paysage ou carré, moins de 45 s." },
};

const VERTICAL_FIRST = ["instagram", "tiktok", "youtube"];

/**
 * Format proposé par défaut : vertical dès qu'Instagram, TikTok ou YouTube
 * (Shorts) est coché ; sinon carré pour Facebook / LinkedIn ; paysage pour X seul.
 */
export function recommendedVideoFormat(networks) {
  const nets = networks || [];
  if (nets.some((n) => VERTICAL_FIRST.includes(n))) return "vertical";
  if (nets.some((n) => n === "facebook" || n === "linkedin")) return "square";
  if (nets.includes("x")) return "landscape";
  return "vertical";
}

/** Réseaux cochés pour lesquels ce format est conseillé, acceptable ou à éviter. */
export function formatFit(format, networks) {
  const out = { best: [], ok: [], bad: [] };
  for (const n of networks || []) {
    const v = NETWORK_VIDEO[n];
    if (!v) continue;
    if (v.best === format) out.best.push(n);
    else if (v.ok.includes(format)) out.ok.push(n);
    else out.bad.push(n);
  }
  return out;
}

/* ─── Durées ─────────────────────────────────────────────────────────────── */

export const VIDEO_LIMITS = { minImages: 2, maxImages: 10, minPerImage: 2, maxPerImage: 5, minTotal: 10, maxTotal: 45 };

/**
 * Durées des scènes, comme le plan de l'API (api/src/social/video/video.core.ts →
 * planScenes) : ouverture = 1re photo + titre (3 s au moins), une scène par photo
 * suivante, dates (3,5 s), prix (3 s), fin (3,5 s) ; fondus de 0,5 s déduits.
 */
export const SCENE_SECONDS = { openingMin: 3, price: 3, dates: 3.5, final: 3.5, transition: 0.5 };

/**
 * Durée de la vidéo : `raw` (somme des scènes), `total` (ramenée entre 10 et 45 s
 * par le serveur, qui raccourcit ou allonge les scènes photo) et `adjust`
 * (« shortened » | « lengthened » | null).
 */
export function durationInfo({ imageCount = 0, durationPerImage = 3, texts = {} } = {}) {
  const dpi = Number(durationPerImage) || 0;
  const scenes = [Math.max(dpi, SCENE_SECONDS.openingMin)];
  for (let i = 1; i < imageCount; i++) scenes.push(dpi);
  if (String(texts.price || "").trim()) scenes.push(SCENE_SECONDS.price);
  if (String(texts.dates || "").trim()) scenes.push(SCENE_SECONDS.dates);
  scenes.push(SCENE_SECONDS.final);
  const raw = Math.round((scenes.reduce((a, b) => a + b, 0) - SCENE_SECONDS.transition * (scenes.length - 1)) * 10) / 10;
  const total = Math.min(VIDEO_LIMITS.maxTotal, Math.max(VIDEO_LIMITS.minTotal, raw));
  return { raw, total, adjust: raw > VIDEO_LIMITS.maxTotal ? "shortened" : raw < VIDEO_LIMITS.minTotal ? "lengthened" : null };
}
export const estimateDuration = (args) => durationInfo(args).total;

/** Conseils de durée selon les réseaux cochés (Reels / TikTok : 15 à 30 s) et ajustement du serveur. */
export function durationAdvice(info, networks) {
  const { total, adjust } = typeof info === "number" ? { total: info, adjust: null } : info;
  const tips = [];
  const short = (networks || []).filter((n) => n === "instagram" || n === "tiktok");
  if (short.length && (total < 15 || total > 30)) {
    tips.push(`${short.map((n) => (n === "instagram" ? "Reels" : "TikTok")).join(" et ")} : 15 à 30 s conseillées (≈ ${formatSeconds(total)} ici).`);
  }
  if (adjust === "shortened") tips.push(`Au-delà de ${VIDEO_LIMITS.maxTotal} s : le serveur raccourcit l'affichage des photos pour tenir en ${VIDEO_LIMITS.maxTotal} s.`);
  if (adjust === "lengthened") tips.push(`Vidéo courte : le serveur allonge l'affichage des photos pour atteindre ${VIDEO_LIMITS.minTotal} s.`);
  return tips;
}

/** « 24 s », « 1 min 05 ». */
export function formatSeconds(s) {
  const n = Math.round(Number(s) || 0);
  if (n < 60) return `${n} s`;
  return `${Math.floor(n / 60)} min ${String(n % 60).padStart(2, "0")}`;
}

/** « 4,2 Mo », « 850 ko ». */
export function formatBytes(bytes) {
  const n = Number(bytes) || 0;
  if (!n) return "";
  if (n < 1024 * 1024) return `${Math.max(1, Math.round(n / 1024))} ko`;
  return `${(Math.round((n / (1024 * 1024)) * 10) / 10).toLocaleString("fr-FR")} Mo`;
}

/* ─── Modèles, langue, textes ───────────────────────────────────────────── */

export const VIDEO_TEMPLATES = [
  { key: "depart", label: "Départ", text: "Un voyage daté : destination, prix et prochains départs." },
  { key: "destination", label: "Destination", text: "Donner envie d'une destination : paysages, étapes, « à partir de »." },
  { key: "omra", label: "Omra", text: "Omra : hôtels, accompagnement et dates de départ." },
  { key: "libre", label: "Libre", text: "Vos propres textes : promotion, annonce, vœux…" },
];
export const VIDEO_LANGUAGES = [
  { key: "fr", label: "Français" },
  { key: "ar", label: "Arabe" },
];

/** Modèle proposé d'après la page liée (fiche voyage, destination, Omra). */
export function templateForLink(linkUrl) {
  let path;
  try {
    path = new URL(String(linkUrl || "")).pathname;
  } catch {
    return "libre";
  }
  if (/^\/omra(\/|$)/.test(path)) return "omra";
  if (/^\/voyages-organises\//.test(path)) return "destination";
  if (/^\/voyages\//.test(path)) return "depart";
  return "libre";
}

/** Appel à l'action proposé par langue (modifiable). */
export const DEFAULT_CTA = { fr: "Réservez sur followmetravel.ma", ar: "احجزوا على followmetravel.ma" };

/** Champs texte de l'assistant et longueurs maximales (celles de l'API : TEXT_LIMITS). */
export const VIDEO_TEXT_FIELDS = [
  { key: "title", label: "Titre", max: 70, required: true, placeholder: { fr: "Bali, l'île des dieux", ar: "بالي، جزيرة الآلهة" } },
  { key: "subtitle", label: "Sous-titre", max: 90, placeholder: { fr: "9 jours · vols et hôtels inclus", ar: "9 أيام · الطيران والفنادق" } },
  { key: "price", label: "Prix", max: 40, placeholder: { fr: "À partir de 14 900 DH", ar: "ابتداءً من 14900 درهم" } },
  { key: "dates", label: "Dates", max: 90, placeholder: { fr: "Départs : 19 déc., 10 oct.", ar: "المغادرة: 19 دجنبر" } },
  { key: "cta", label: "Appel à l'action", max: 60, placeholder: { fr: DEFAULT_CTA.fr, ar: DEFAULT_CTA.ar } },
];
export const PER_IMAGE_MAX = 60;
/** La 1re photo sert à l'ouverture et porte le titre : pas de texte par image pour elle. */
export const perImageAllowed = (index) => index > 0;

/** Compteur d'un texte : { count, max, tone: ok | warn (> 90 %) | error }. */
export function textCounter(text, max) {
  const count = String(text || "").length;
  return { count, max, tone: count > max ? "error" : count > max * 0.9 ? "warn" : "ok" };
}

/* ─── Images : sélection et ordre ───────────────────────────────────────── */

/** Vidéo du stockage (URL .mp4, ou type connu `video/…`). */
export const isVideoUrl = (url, types = {}) => String(types?.[url] || "").startsWith("video/") || /\.mp4(\?|#|$)/i.test(String(url || ""));

/** Déplace l'élément `from` à la position `to` (bornée) ; renvoie une nouvelle liste. */
export function moveItem(list, from, to) {
  const arr = [...(list || [])];
  if (from < 0 || from >= arr.length) return arr;
  const dest = Math.max(0, Math.min(arr.length - 1, to));
  const [item] = arr.splice(from, 1);
  arr.splice(dest, 0, item);
  return arr;
}

/** Ajoute ou retire une image (sans doublon, `max` au plus). */
export function toggleImage(list, url, max = VIDEO_LIMITS.maxImages) {
  const arr = list || [];
  if (arr.includes(url)) return arr.filter((u) => u !== url);
  return arr.length >= max ? arr : [...arr, url];
}

/* ─── État de l'assistant, validation, requête ──────────────────────────── */

export const WIZARD_STEPS = [
  { key: "source", label: "Source" },
  { key: "images", label: "Images" },
  { key: "texts", label: "Textes" },
  { key: "settings", label: "Réglages" },
  { key: "render", label: "Générer" },
];

/** État de départ de l'assistant, d'après le formulaire du post. */
export function initialVideoState(form = {}, { language = "fr" } = {}) {
  const linkUrl = form.linkUrl || "";
  return {
    source: linkUrl ? "link" : "free",
    linkUrl,
    template: templateForLink(linkUrl),
    language,
    images: (form.media || []).filter((u) => !isVideoUrl(u)).slice(0, VIDEO_LIMITS.maxImages),
    texts: { title: "", subtitle: "", price: "", dates: "", cta: DEFAULT_CTA[language] || DEFAULT_CTA.fr },
    perImage: {},
    format: recommendedVideoFormat(form.networks),
    durationPerImage: 3,
    musicUrl: "",
  };
}

/** Change la langue : l'appel à l'action par défaut suit la langue s'il n'a pas été modifié. */
export function setVideoLanguage(state, language) {
  const cta = state.texts.cta;
  const isDefault = !cta || Object.values(DEFAULT_CTA).includes(cta);
  return { ...state, language, texts: { ...state.texts, cta: isDefault ? DEFAULT_CTA[language] || DEFAULT_CTA.fr : cta } };
}

/**
 * Erreurs bloquantes d'une étape de l'assistant.
 * `isMediaUrl(url)` : l'image vient du stockage public (MEDIA_PUBLIC_URL, seul accepté par l'API) ;
 * `music` : pistes de la bibliothèque.
 */
export function validateVideoStep(state, step, { isMediaUrl = () => true, music = [] } = {}) {
  const e = [];
  const s = state || {};
  if (step === "source") {
    if (!VIDEO_TEMPLATES.some((t) => t.key === s.template)) e.push("Choisissez un modèle.");
    if (!VIDEO_LANGUAGES.some((l) => l.key === s.language)) e.push("Choisissez la langue des textes.");
    if (s.source === "link" && !s.linkUrl) e.push("Le post n'a pas de page liée : choisissez « Textes libres » ou un lien dans le post.");
  }
  if (step === "images") {
    const imgs = s.images || [];
    if (imgs.length < VIDEO_LIMITS.minImages) e.push(`Choisissez au moins ${VIDEO_LIMITS.minImages} images.`);
    if (imgs.length > VIDEO_LIMITS.maxImages) e.push(`${VIDEO_LIMITS.maxImages} images au plus.`);
    if (new Set(imgs).size !== imgs.length) e.push("Une image est en double.");
    if (imgs.some((u) => isVideoUrl(u))) e.push("Une vidéo ne peut pas servir d'image.");
    if (imgs.some((u) => !isMediaUrl(u))) e.push("Une image ne vient pas du stockage du site : l'API la refusera. Envoyez-la ici ou choisissez-la dans le catalogue.");
  }
  if (step === "texts") {
    const t = s.texts || {};
    if (!String(t.title || "").trim()) e.push("Écrivez un titre.");
    for (const f of VIDEO_TEXT_FIELDS) {
      if (String(t[f.key] || "").length > f.max) e.push(`${f.label} : ${f.max} caractères au plus.`);
    }
    if ((s.images || []).some((u, i) => perImageAllowed(i) && String(s.perImage?.[u] || "").length > PER_IMAGE_MAX)) e.push(`Texte par image : ${PER_IMAGE_MAX} caractères au plus.`);
  }
  if (step === "settings") {
    if (!VIDEO_FORMATS[s.format]) e.push("Choisissez un format.");
    const d = Number(s.durationPerImage);
    if (!(d >= VIDEO_LIMITS.minPerImage && d <= VIDEO_LIMITS.maxPerImage)) e.push(`Durée par image : de ${VIDEO_LIMITS.minPerImage} à ${VIDEO_LIMITS.maxPerImage} s.`);
    if (s.musicUrl && !(music || []).some((m) => m.url === s.musicUrl)) e.push("Cette musique n'est plus dans la bibliothèque.");
  }
  return e;
}

/** Toutes les erreurs, étape par étape : { source: [], images: [], texts: [], settings: [] }. */
export function validateVideo(state, opts) {
  return Object.fromEntries(["source", "images", "texts", "settings"].map((k) => [k, validateVideoStep(state, k, opts)]));
}

/** Première étape en erreur (ou null). */
export function firstInvalidStep(state, opts) {
  const all = validateVideo(state, opts);
  return Object.keys(all).find((k) => all[k].length) || null;
}

/**
 * Corps de POST /v1/social/videos : { postId?, format, engine, language,
 * template, images, texts: { title, subtitle?, price?, dates?, cta?, perImage? },
 * durationPerImage, musicUrl? }. Champs vides omis ; `perImage` suit l'ordre des images
 * (vide pour la 1re, qui porte le titre).
 */
export function videoPayload(state, { postId = null } = {}) {
  const s = state || {};
  const texts = { title: String(s.texts?.title || "").trim() };
  for (const k of ["subtitle", "price", "dates", "cta"]) {
    const v = String(s.texts?.[k] || "").trim();
    if (v) texts[k] = v;
  }
  const images = [...(s.images || [])];
  const per = images.map((u, i) => (perImageAllowed(i) ? String(s.perImage?.[u] || "").trim() : ""));
  if (per.some(Boolean)) texts.perImage = per;
  const body = {
    format: s.format,
    engine: VIDEO_ENGINE,
    language: s.language,
    template: s.template,
    images,
    texts,
    durationPerImage: Number(s.durationPerImage),
  };
  if (postId) body.postId = postId;
  if (s.musicUrl) body.musicUrl = s.musicUrl;
  return body;
}

/* ─── Pré-remplissage depuis le catalogue ───────────────────────────────── */

const str = (v) => (typeof v === "string" ? v.trim() : "");

/**
 * Réponse de POST /v1/social/videos/prefill → { texts, template, images, label }.
 * Seuls les textes renvoyés par l'API sont repris (aucun chiffre ajouté ici).
 */
export function normalizePrefill(raw) {
  const r = raw && typeof raw === "object" ? raw : {};
  const t = r.texts && typeof r.texts === "object" ? r.texts : r;
  const texts = {};
  for (const k of ["title", "subtitle", "price", "dates", "cta"]) {
    const v = str(t[k]);
    if (v) texts[k] = v;
  }
  const perImage = Array.isArray(t.perImage) ? t.perImage.map(str) : [];
  const images = (Array.isArray(r.images) ? r.images : []).map((x) => (typeof x === "string" ? x : x?.url)).filter((u) => typeof u === "string" && u);
  return {
    texts,
    perImage,
    template: VIDEO_TEMPLATES.some((x) => x.key === r.template) ? r.template : null,
    images,
    label: str(r.page?.label) || str(r.label) || texts.title || "",
  };
}

/**
 * Applique le pré-remplissage : `overwrite` remplace les textes ; sinon seuls
 * les champs vides sont remplis. Images proposées ajoutées s'il en manque.
 */
export function applyPrefill(state, prefill, { overwrite = false, isMediaUrl = () => true } = {}) {
  const p = prefill || normalizePrefill(null);
  const texts = { ...state.texts };
  // Remplacement complet (bouton, ou changement de langue) : un champ sans donnée au catalogue est vidé.
  if (overwrite) for (const k of ["title", "subtitle", "price", "dates"]) texts[k] = "";
  for (const [k, v] of Object.entries(p.texts || {})) {
    if (overwrite || !String(texts[k] || "").trim() || (k === "cta" && Object.values(DEFAULT_CTA).includes(texts[k]))) texts[k] = v;
  }
  let images = state.images || [];
  if (images.length < VIDEO_LIMITS.minImages && p.images?.length) {
    for (const u of p.images) {
      if (images.length >= VIDEO_LIMITS.maxImages) break;
      if (!images.includes(u) && isMediaUrl(u) && !isVideoUrl(u)) images = [...images, u];
    }
  }
  const perImage = { ...state.perImage };
  (p.perImage || []).forEach((v, i) => {
    const u = images[i];
    if (u && v && perImageAllowed(i) && (overwrite || !perImage[u])) perImage[u] = v;
  });
  return { ...state, texts, images, perImage, template: overwrite && p.template ? p.template : state.template };
}

/* ─── Rendus ────────────────────────────────────────────────────────────── */

export const VIDEO_STATUS = {
  queued: { label: "En attente", cls: "muted" },
  rendering: { label: "Rendu en cours", cls: "info" },
  done: { label: "Prête", cls: "ok" },
  failed: { label: "Échec", cls: "danger" },
};
export const isActiveVideo = (v) => v?.status === "queued" || v?.status === "rendering";

/** Intervalle de sondage pendant un rendu, et délai au-delà duquel l'assistant cesse d'attendre. */
export const POLL_MS = 2500;
export const POLL_GIVE_UP_MS = 6 * 60 * 1000;

const pick = (o, ...keys) => {
  for (const k of keys) if (o && o[k] !== undefined && o[k] !== null) return o[k];
  return undefined;
};
const parseJson = (v) => {
  if (v && typeof v === "object") return v;
  if (typeof v !== "string") return {};
  try {
    const o = JSON.parse(v);
    return o && typeof o === "object" ? o : {};
  } catch {
    return {};
  }
};

/** Progression en pourcentage (0–100) : l'API peut renvoyer une fraction (0–1) ou un pourcentage. */
export function progressPercent(raw, status) {
  if (status === "done") return 100;
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return 0;
  const pct = n <= 1 ? n * 100 : n;
  return Math.max(0, Math.min(100, Math.round(pct)));
}

/** Rendu (GET /v1/social/videos/:id ; progression 0-100), champs en camelCase quel que soit le format de l'API. */
export function normalizeVideo(v) {
  const status = pick(v, "status") || "queued";
  const params = parseJson(pick(v, "params", "parameters"));
  const duration = Number(pick(v, "duration", "durationS", "duration_s", "durationSeconds", "duration_seconds"));
  const size = Number(pick(v, "size", "sizeBytes", "size_bytes", "bytes", "weight"));
  return {
    id: pick(v, "id", "$id"),
    postId: pick(v, "postId", "post_id") ?? null,
    status,
    progress: progressPercent(pick(v, "progress"), status),
    videoUrl: pick(v, "videoUrl", "video_url", "url") || "",
    thumbnailUrl: pick(v, "thumbnailUrl", "thumbnail_url", "thumbnail") || "",
    duration: Number.isFinite(duration) && duration > 0 ? duration : null,
    format: pick(v, "format") || params.format || "",
    size: Number.isFinite(size) && size > 0 ? size : null,
    error: pick(v, "error", "lastError", "last_error") || "",
    createdBy: pick(v, "createdByName", "created_by_name", "createdBy", "created_by") || "",
    createdAt: pick(v, "createdAt", "created_at") || null,
    finishedAt: pick(v, "finishedAt", "finished_at", "completedAt", "completed_at") || null,
    params,
    title: str(params.texts?.title) || "",
    language: params.language || "",
  };
}
export function normalizeVideos(raw) {
  const list = Array.isArray(raw) ? raw : Array.isArray(raw?.videos) ? raw.videos : Array.isArray(raw?.items) ? raw.items : [];
  return list.map(normalizeVideo).sort((a, b) => String(b.createdAt || "").localeCompare(String(a.createdAt || "")));
}

/** Nom de fichier du MP4 téléchargé : « bali-evasion-vertical ». */
export function videoFileName(video) {
  const base = String(video?.title || "video").normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^\w-]+/g, "-").replace(/-+/g, "-").replace(/^-|-$/g, "").toLowerCase() || "video";
  return `${base.slice(0, 50)}${video?.format ? `-${video.format}` : ""}`;
}

/* ─── Musiques (bibliothèque du module) ─────────────────────────────────── */

export const AUDIO_TYPES = ["audio/mpeg", "audio/mp4", "audio/aac", "audio/wav"];
const AUDIO_EXT = /\.(mp3|m4a|aac|wav)$/i;
export const AUDIO_MAX_BYTES = 15 * 1024 * 1024;
/** Pistes au plus dans la bibliothèque (API : MAX_TRACKS). */
export const MAX_TRACKS = 30;

/** Erreur sur un fichier audio à envoyer, ou null. */
export function audioFileError(file) {
  if (!file) return "Choisissez un fichier audio.";
  const okType = AUDIO_TYPES.includes(file.type) || ["audio/x-wav", "audio/wave", "audio/x-m4a"].includes(file.type) || (!file.type && AUDIO_EXT.test(file.name || ""));
  if (!okType) return "Formats acceptés : MP3, M4A, AAC ou WAV.";
  if (file.size > AUDIO_MAX_BYTES) return "Fichier trop lourd : 15 Mo au plus.";
  return null;
}

/** Erreurs de la fiche d'ajout d'une musique. */
export function musicEntryErrors({ file, title, rights } = {}, existing = []) {
  const e = [];
  const fe = audioFileError(file);
  if (fe) e.push(fe);
  if (!String(title || "").trim()) e.push("Donnez un titre à la piste.");
  if (String(title || "").trim().length > 80) e.push("Titre : 80 caractères au plus.");
  if ((existing || []).some((m) => m.title.toLowerCase() === String(title || "").trim().toLowerCase())) e.push("Une piste porte déjà ce titre.");
  if (!rights) e.push("Confirmez que l'agence a les droits d'utilisation de cette musique.");
  if ((existing || []).length >= MAX_TRACKS) e.push(`Bibliothèque pleine : ${MAX_TRACKS} pistes au plus. Retirez-en une.`);
  return e;
}

// Dashboard → Réseaux : fonctions pures (réseaux, limites de caractères,
// insertion du lien court, heure du Maroc ↔ UTC, créneaux du plan,
// calendrier, actions permises, normalisation des réponses de l'API).
// Testées dans socialFormat.test.js — aucun appel réseau ici.
import { isVideoUrl } from "./socialVideo";
import { POSTIZ_CLOUD_URL, networkRoute, normalizeProviders, providersSupportedIn } from "./socialProviders";
import { normalizeTiktokOptions, tiktokPayload } from "./socialTiktok";

export const TZ = "Africa/Casablanca";

/**
 * Réseaux du module. `auto` : publication « en direct » possible (Meta,
 * TikTok) ; tous peuvent aussi passer par Postiz ou être publiés à la main
 * (socialProviders.js).
 * `limit` : longueur maximale de la légende ; YouTube : titre (1re ligne) 100, description 5000.
 */
export const NETWORKS = [
  { key: "facebook", label: "Facebook", short: "FB", auto: true, limit: 63206, color: "#1877f2", formats: ["square", "landscape", "portrait"] },
  { key: "instagram", label: "Instagram", short: "IG", auto: true, limit: 2200, color: "#d6249f", formats: ["square", "portrait", "vertical"] },
  { key: "tiktok", label: "TikTok", short: "TT", auto: true, limit: 2200, color: "#18181b", formats: ["vertical"] },
  { key: "youtube", label: "YouTube", short: "YT", auto: false, limit: 5000, titleLimit: 100, color: "#e00000", formats: ["vertical", "landscape"] },
  { key: "linkedin", label: "LinkedIn", short: "IN", auto: false, limit: 3000, color: "#0a66c2", formats: ["landscape", "square", "portrait"] },
  { key: "x", label: "X", short: "X", auto: false, limit: 280, color: "#18181b", formats: ["landscape", "square"] },
];
export const NETWORK_KEYS = NETWORKS.map((n) => n.key);
export const networkOf = (key) => NETWORKS.find((n) => n.key === key) || { key, label: key, short: String(key || "?").slice(0, 2).toUpperCase(), auto: false, limit: 2200, color: "#71717a", formats: ["square"] };

export const FORMATS = {
  square: { label: "Carré 1:1", ratio: 1 },
  portrait: { label: "Portrait 4:5", ratio: 4 / 5 },
  landscape: { label: "Paysage 1,91:1", ratio: 1.91 },
  vertical: { label: "Vertical 9:16", ratio: 9 / 16 },
};

export const POST_STATUS = {
  draft: { label: "Brouillon", cls: "muted" },
  pending: { label: "À valider", cls: "warn" },
  approved: { label: "Validé", cls: "info" },
  scheduled: { label: "Programmé", cls: "info" },
  publishing: { label: "Publication…", cls: "info" },
  published: { label: "Publié", cls: "ok" },
  /** TikTok, mode brouillon : vidéo envoyée dans la boîte de réception de l'app, à publier depuis l'app. */
  sent_to_inbox: { label: "Dans l'app TikTok", cls: "info" },
  failed: { label: "Échec", cls: "danger" },
  cancelled: { label: "Annulé", cls: "muted" },
};
export const STATUS_ORDER = ["draft", "pending", "scheduled", "approved", "publishing", "sent_to_inbox", "published", "failed", "cancelled"];

export const ACCOUNT_STATUS = {
  connected: { label: "Connecté", cls: "ok" },
  expiring: { label: "Expire bientôt", cls: "warn" },
  expired: { label: "Expiré", cls: "danger" },
  error: { label: "Erreur", cls: "danger" },
  disconnected: { label: "Déconnecté", cls: "muted" },
};

export const DAYS = [
  { n: 1, short: "L", label: "Lundi" },
  { n: 2, short: "M", label: "Mardi" },
  { n: 3, short: "M", label: "Mercredi" },
  { n: 4, short: "J", label: "Jeudi" },
  { n: 5, short: "V", label: "Vendredi" },
  { n: 6, short: "S", label: "Samedi" },
  { n: 7, short: "D", label: "Dimanche" },
];

export const LANGUAGES = [
  { key: "fr", label: "Français" },
  { key: "ar", label: "Arabe" },
];

/* ─── Légendes : compteurs et lien court ────────────────────────────────── */

/**
 * Nombre de caractères compté comme l'API le contrôle (longueur JavaScript de
 * la légende finale, lien compris : api/src/social/social.service.ts → finalCaption).
 */
export function charCount(text) {
  return String(text || "").length;
}

/** YouTube : la 1re ligne de la légende sert de titre, le reste de description. */
export function splitYoutube(caption) {
  const s = String(caption || "");
  const i = s.indexOf("\n");
  return i < 0 ? { title: s.trim(), description: "" } : { title: s.slice(0, i).trim(), description: s.slice(i + 1).trim() };
}

/** "ok" | "warn" (> 90 % de la limite) | "error" (au-delà). */
const toneOf = (n, limit) => (n > limit ? "error" : n > limit * 0.9 ? "warn" : "ok");

/**
 * Compteur(s) d'une légende pour un réseau.
 * → [{ label, count, limit, tone }] (deux compteurs pour YouTube : titre et description).
 */
export function captionCounters(text, network) {
  const net = networkOf(network);
  if (network === "youtube") {
    const { title } = splitYoutube(text);
    const t = charCount(title);
    const all = charCount(text);
    return [
      { label: "Titre", count: t, limit: net.titleLimit, tone: t ? toneOf(t, net.titleLimit) : "error" },
      { label: "Total", count: all, limit: net.limit, tone: toneOf(all, net.limit) },
    ];
  }
  const n = charCount(text);
  return [{ label: "", count: n, limit: net.limit, tone: toneOf(n, net.limit) }];
}

export const LINK_TOKEN = "{lien}";

/**
 * Légende finale avec le lien court, comme l'API la construit
 * (api/src/social/social.core.ts → captionWithLink) : lien déjà présent →
 * inchangée ; `{lien}` remplacé ; sinon lien ajouté en fin de légende.
 * Instagram : liens non cliquables → « Lien dans la bio · <lien court> ».
 */
export function withLink(caption, network, link) {
  const text = String(caption || "").replace(/\r\n/g, "\n");
  if (!link) return text.split(LINK_TOKEN).join("").replace(/[ \t]+\n/g, "\n").trim();
  if (text.includes(link)) return text.trim();
  if (text.includes(LINK_TOKEN)) return text.split(LINK_TOKEN).join(link).trim();
  const tail = network === "instagram" ? `Lien dans la bio · ${link}` : link;
  return text.trim() ? `${text.trim()}\n\n${tail}` : tail;
}

/**
 * Inverse de withLink pour l'édition : l'API enregistre la légende finale
 * (lien compris) ; l'éditeur la montre sans le lien ajouté en fin, et avec
 * `{lien}` là où il avait été placé. Le même lien court est remis à l'enregistrement.
 */
export function stripLink(caption, network, link) {
  const text = String(caption || "");
  if (!link || !text.includes(link)) return text;
  const tail = network === "instagram" ? `Lien dans la bio · ${link}` : link;
  if (text === tail) return "";
  if (text.endsWith(`\n\n${tail}`)) return text.slice(0, -(tail.length + 2));
  return text.split(link).join(LINK_TOKEN);
}

/** Légende d'un réseau : la sienne si personnalisée, sinon la légende commune. */
export const captionFor = (form, network) => {
  const own = form?.captions?.[network];
  return own === undefined || own === null ? String(form?.caption || "") : String(own);
};

/* ─── Heure du Maroc ↔ UTC ──────────────────────────────────────────────── */

const partsFmt = new Intl.DateTimeFormat("en-US", {
  timeZone: TZ,
  hourCycle: "h23",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  weekday: "short",
});
const WD = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 };

/** Date/heure murale au Maroc d'un instant. */
export function casaParts(instant) {
  const d = instant instanceof Date ? instant : new Date(instant);
  const p = Object.fromEntries(partsFmt.formatToParts(d).map((x) => [x.type, x.value]));
  return {
    year: Number(p.year),
    month: Number(p.month),
    day: Number(p.day),
    hour: Number(p.hour) % 24,
    minute: Number(p.minute),
    second: Number(p.second),
    weekday: WD[p.weekday],
  };
}

/** Décalage du Maroc par rapport à UTC à cet instant, en minutes (+60 en général, 0 pendant le Ramadan). */
export function tzOffsetMinutes(instant) {
  const t = (instant instanceof Date ? instant : new Date(instant)).getTime();
  const p = casaParts(t);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return Math.round((asUtc - Math.floor(t / 1000) * 1000) / 60000);
}

const pad = (n) => String(n).padStart(2, "0");
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;
export const isTime = (s) => TIME_RE.test(String(s || ""));

/** « 2026-11-20 » + « 19:30 » (heure du Maroc) → ISO UTC « 2026-11-20T18:30:00.000Z ». null si invalide. */
export function casaToUtc(date, time) {
  const dm = DATE_RE.exec(String(date || ""));
  const tm = TIME_RE.exec(String(time || ""));
  if (!dm || !tm) return null;
  const guess = Date.UTC(Number(dm[1]), Number(dm[2]) - 1, Number(dm[3]), Number(tm[1]), Number(tm[2]));
  const off1 = tzOffsetMinutes(guess);
  let t = guess - off1 * 60000;
  const off2 = tzOffsetMinutes(t);
  if (off2 !== off1) t = guess - off2 * 60000;
  return new Date(t).toISOString();
}

/** ISO UTC → { date: "AAAA-MM-JJ", time: "HH:MM" } à l'heure du Maroc. */
export function utcToCasa(iso) {
  if (!iso) return { date: "", time: "" };
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return { date: "", time: "" };
  const p = casaParts(d);
  return { date: `${p.year}-${pad(p.month)}-${pad(p.day)}`, time: `${pad(p.hour)}:${pad(p.minute)}` };
}

/** Jour (AAAA-MM-JJ) au Maroc d'un instant. */
export const casaDayKey = (instant) => utcToCasa(new Date(instant).toISOString()).date;

/** Date lisible à l'heure du Maroc (fr-FR). */
export function formatCasa(iso, opts = { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return new Intl.DateTimeFormat("fr-FR", { timeZone: TZ, ...opts }).format(d);
}

/** « GMT+1 » / « GMT » : décalage du Maroc à cet instant. */
export function offsetLabel(instant = new Date()) {
  const m = tzOffsetMinutes(instant);
  if (!m) return "GMT";
  const h = Math.trunc(Math.abs(m) / 60);
  const mm = Math.abs(m) % 60;
  return `GMT${m > 0 ? "+" : "−"}${h}${mm ? `:${pad(mm)}` : ""}`;
}

/* ─── Jours (clés AAAA-MM-JJ, sans fuseau) ──────────────────────────────── */

const keyToUtc = (key) => {
  const m = DATE_RE.exec(key);
  return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
};
const utcToKey = (t) => {
  const d = new Date(t);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
};
export const addDays = (key, n) => utcToKey(keyToUtc(key) + n * 864e5);
/** 1 = lundi … 7 = dimanche. */
export const weekdayOf = (key) => ((new Date(keyToUtc(key)).getUTCDay() + 6) % 7) + 1;
export const startOfWeek = (key) => addDays(key, 1 - weekdayOf(key));
export const weekKeys = (key) => Array.from({ length: 7 }, (_, i) => addDays(startOfWeek(key), i));

/** Grille d'un mois : semaines complètes (lundi → dimanche) qui couvrent le mois de `key`. */
export function monthGrid(key) {
  const first = `${key.slice(0, 7)}-01`;
  const month = key.slice(0, 7);
  const weeks = [];
  let cur = startOfWeek(first);
  while (cur.slice(0, 7) <= month || weeks.length === 0) {
    const days = Array.from({ length: 7 }, (_, i) => {
      const k = addDays(cur, i);
      return { key: k, inMonth: k.slice(0, 7) === month };
    });
    weeks.push(days);
    cur = addDays(cur, 7);
    if (cur.slice(0, 7) > month) break;
  }
  return weeks;
}

export const addMonths = (key, n) => {
  const [y, m] = key.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + n, 1));
  return utcToKey(d.getTime());
};

/** Libellé d'un jour (clé) : « lun. 16 nov. ». */
export function dayLabel(key, opts = { weekday: "short", day: "numeric", month: "short" }) {
  return new Intl.DateTimeFormat("fr-FR", { timeZone: "UTC", ...opts }).format(new Date(keyToUtc(key)));
}

/* ─── Plan : créneaux ───────────────────────────────────────────────────── */

export const DEFAULT_PLAN = { enabled: false, postsPerWeek: 3, slots: ["12:30", "19:00"], days: [2, 4, 6], languages: ["fr"] };

/** Plan normalisé (créneaux valides triés, jours 1-7 uniques). */
export function normalizePlan(plan) {
  const p = plan && typeof plan === "object" ? plan : {};
  const slots = [...new Set((Array.isArray(p.slots) ? p.slots : DEFAULT_PLAN.slots).map(String).filter(isTime))].sort();
  const days = [...new Set((Array.isArray(p.days) ? p.days : DEFAULT_PLAN.days).map(Number).filter((d) => d >= 1 && d <= 7))].sort();
  const languages = (Array.isArray(p.languages) ? p.languages : DEFAULT_PLAN.languages).filter((l) => LANGUAGES.some((x) => x.key === l));
  const ppw = Math.max(0, Math.min(50, Math.round(Number(p.postsPerWeek ?? DEFAULT_PLAN.postsPerWeek)) || 0));
  return { enabled: !!p.enabled, postsPerWeek: ppw, slots, days, languages };
}

/** Créneaux disponibles par semaine (jours × créneaux). */
export const planCapacity = (plan) => {
  const p = normalizePlan(plan);
  return p.days.length * p.slots.length;
};

/**
 * Prochains créneaux libres d'un ou plusieurs plans, en ISO UTC.
 * `taken` : instants déjà occupés (posts programmés) ; `minLeadMin` : délai minimal avant le créneau.
 */
export function nextSlots(plans, { from = new Date(), count = 4, taken = [], minLeadMin = 15, horizonDays = 28 } = {}) {
  const list = (Array.isArray(plans) ? plans : [plans]).map(normalizePlan).filter((p) => p.slots.length && p.days.length);
  if (!list.length) return [];
  const start = new Date(from).getTime() + minLeadMin * 60000;
  const busy = new Set(taken.filter(Boolean).map((t) => new Date(t).toISOString()));
  const out = [];
  const seen = new Set();
  const today = casaDayKey(from);
  for (let i = 0; i <= horizonDays && out.length < count; i++) {
    const key = addDays(today, i);
    const wd = weekdayOf(key);
    const slots = [...new Set(list.filter((p) => p.days.includes(wd)).flatMap((p) => p.slots))].sort();
    for (const s of slots) {
      const iso = casaToUtc(key, s);
      if (!iso || seen.has(iso) || busy.has(iso) || new Date(iso).getTime() < start) continue;
      seen.add(iso);
      out.push(iso);
      if (out.length >= count) break;
    }
  }
  return out;
}

/* ─── Posts : normalisation, actions, validation ────────────────────────── */

const pick = (o, ...keys) => {
  for (const k of keys) if (o && o[k] !== undefined && o[k] !== null) return o[k];
  return undefined;
};
const listOf = (raw, key) => (Array.isArray(raw) ? raw : Array.isArray(raw?.[key]) ? raw[key] : Array.isArray(raw?.items) ? raw.items : []);

/** Cible (réseau) d'un post, champs en camelCase quel que soit le format de l'API. */
export function normalizeTarget(t) {
  return {
    id: pick(t, "id", "$id"),
    network: pick(t, "network") || "",
    accountId: pick(t, "accountId", "account_id") ?? null,
    caption: pick(t, "caption") || "",
    format: pick(t, "format") || "square",
    status: pick(t, "status") || "draft",
    attempts: Number(pick(t, "attempts") || 0),
    externalUrl: pick(t, "externalUrl", "external_url") || "",
    publishedAt: pick(t, "publishedAt", "published_at") || null,
    lastError: pick(t, "lastError", "last_error") || "",
    mode: pick(t, "mode") || "manual",
    shortUrl: pick(t, "shortUrl", "short_url") || "",
    shortCode: pick(t, "shortCode", "short_code") || "",
    nextAttemptAt: pick(t, "nextAttemptAt", "next_attempt_at") || null,
    /** « direct » | « postiz » | « manual » (déduit du mode si l'API ne le donne pas). */
    provider: pick(t, "provider") || ((pick(t, "mode") || "manual") === "auto" ? "direct" : "manual"),
    externalPostId: pick(t, "externalPostId", "external_post_id") || "",
    /** Compte Postiz utilisé (provider « postiz ») : { name, picture }. */
    postiz: pick(t, "postiz") && typeof pick(t, "postiz") === "object" ? { name: pick(t, "postiz").name || "", picture: pick(t, "postiz").picture || "" } : null,
    /** Information lisible de l'API (brouillon envoyé dans l'app TikTok, publication privée forcée…). */
    notice: pick(t, "notice") || "",
    /** Choix TikTok (confidentialité, interactions, divulgation) enregistrés sur la cible. */
    tiktok: pick(t, "network") === "tiktok" ? normalizeTiktokOptions(pick(t, "tiktok", "tiktokOptions", "tiktok_options", "options", "postInfo", "post_info")) : null,
    /** YouTube (via Postiz) : visibilité public | unlisted | private. */
    youtube: pick(t, "network") === "youtube" ? { visibility: ["public", "unlisted", "private"].includes(pick(t, "options")?.visibility) ? pick(t, "options").visibility : "public" } : null,
  };
}

export function normalizePost(p) {
  const media = pick(p, "media", "mediaUrls", "media_urls");
  return {
    id: pick(p, "id", "$id"),
    title: pick(p, "title") || "",
    status: pick(p, "status") || "draft",
    scheduledAt: pick(p, "scheduledAt", "scheduled_at") || null,
    createdBy: pick(p, "createdByName", "created_by_name", "createdBy", "created_by") || "",
    createdById: pick(p, "createdBy", "created_by") || "",
    createdAt: pick(p, "createdAt", "created_at", "$createdAt") || null,
    approvedBy: pick(p, "approvedBy", "approved_by") || "",
    approvedAt: pick(p, "approvedAt", "approved_at") || null,
    rejectReason: pick(p, "rejectionReason", "rejection_reason", "rejectReason") || "",
    source: pick(p, "source") || "manual",
    /** Agent Réseaux : pourquoi ce sujet a été proposé. */
    rationale: pick(p, "rationale", "aiRationale", "ai_rationale") || "",
    linkUrl: pick(p, "linkUrl", "link_url") || "",
    media: (Array.isArray(media) ? media : []).map((m) => (typeof m === "string" ? m : m?.url)).filter(Boolean),
    campaign: pick(p, "campaign", "campaignCode", "campaign_code") || "",
    targets: listOf(pick(p, "targets"), "targets").map(normalizeTarget),
  };
}
export const normalizePosts = (raw) => listOf(raw, "posts").map(normalizePost);

/** Date de référence d'un post (calendrier, tri) : programmée, sinon publiée, sinon créée. */
export const postDate = (p) => p.scheduledAt || p.targets.find((t) => t.publishedAt)?.publishedAt || p.createdAt || null;

/**
 * Actions possibles sur un post selon son statut et le rôle (mêmes règles que
 * l'API, api/src/social/social.core.ts → ALLOWED_FROM) : validation, refus et
 * relance (approve depuis « failed ») par l'admin ; annulation par l'admin, ou
 * par l'auteur de son propre post encore en attente.
 */
export function postActions(post, { isAdmin = false, userId = null } = {}) {
  const s = post?.status;
  const a = [];
  if (s === "draft" || s === "pending") a.push("edit");
  if (s === "draft") a.push("submit");
  if (s === "pending" && isAdmin) a.push("approve", "reject");
  if (s === "failed" && isAdmin) a.push("retry");
  const own = !!userId && post?.createdById === userId;
  if ((isAdmin && ["pending", "approved", "scheduled", "failed"].includes(s)) || (!isAdmin && own && s === "pending")) a.push("cancel");
  a.push("duplicate");
  // Mêmes règles que l'API : jamais publiés → équipe ; déjà publiés → admin.
  if (["draft", "cancelled", "failed"].includes(s) || (isAdmin && ["published", "sent_to_inbox"].includes(s))) a.push("delete");
  return a;
}

/**
 * « Marquer comme publié » (mêmes règles que l'API) : post validé, et cible
 * manuelle à publier (approved, scheduled, failed), cible en échec, ou vidéo
 * TikTok envoyée dans l'app (publiée ensuite depuis l'app).
 */
export const canMarkPublished = (post, target) =>
  !!target &&
  !["draft", "pending", "cancelled"].includes(post?.status) &&
  ((target.mode === "manual" && ["approved", "scheduled", "failed"].includes(target.status)) || ["failed", "sent_to_inbox"].includes(target.status));

/** Domaines acceptés pour l'adresse d'un post publié à la main (api/src/social/social.core.ts → NETWORK_HOSTS). */
export const NETWORK_HOSTS = {
  facebook: ["facebook.com", "fb.com", "fb.watch"],
  instagram: ["instagram.com"],
  tiktok: ["tiktok.com"],
  youtube: ["youtube.com", "youtu.be"],
  linkedin: ["linkedin.com", "lnkd.in"],
  x: ["x.com", "twitter.com"],
};

/** Erreur sur l'adresse d'un post publié à la main, ou null. */
export function externalUrlError(raw, network) {
  const v = String(raw || "").trim();
  if (!v) return "Collez l'adresse du post publié.";
  let url;
  try {
    url = new URL(v);
  } catch {
    return "Adresse invalide.";
  }
  const host = url.hostname.toLowerCase();
  const hosts = NETWORK_HOSTS[network] || [];
  if (url.protocol !== "https:" || !hosts.some((h) => host === h || host.endsWith(`.${h}`)) || v.length > 600) {
    return `Lien https ${networkOf(network).label} attendu (${hosts[0] || "domaine du réseau"}).`;
  }
  return null;
}

/**
 * Mode d'un réseau : `auto` (en direct avec un compte connecté, ou via Postiz
 * avec un compte choisi), sinon `manual`. Sans réglages : en direct pour Meta
 * et TikTok, à la main pour les autres (socialProviders.js → networkRoute).
 */
export function networkMode(network, accounts, settings = null, integrations = null) {
  return networkRoute(network, { accounts, settings, integrations }).mode;
}

/**
 * Avertissements sur les médias (règles de l'API : 10 images au plus,
 * Instagram : au moins une image ou une vidéo, images JPEG uniquement ;
 * Facebook : JPEG, PNG ou GIF ; une seule vidéo par post, sans image).
 * `types` : type MIME connu des images envoyées depuis ce navigateur (url → type) ;
 * sinon l'extension de l'URL (les fichiers du stockage n'en ont souvent pas : l'API tranche).
 */
export function mediaWarnings(media, networks, types = {}) {
  const list = media || [];
  const nets = networks || [];
  const w = [];
  const videos = list.filter((u) => isVideoUrl(u, types));
  const images = list.filter((u) => !isVideoUrl(u, types));
  const typeOf = (u) => types[u] || (/\.jpe?g(\?|#|$)/i.test(u) ? "image/jpeg" : /\.png(\?|#|$)/i.test(u) ? "image/png" : /\.gif(\?|#|$)/i.test(u) ? "image/gif" : /\.(webp|avif|heic|svg)(\?|#|$)/i.test(u) ? "image/other" : "");
  if (images.length > 10) w.push("10 images au maximum par post.");
  if (videos.length > 1) w.push("Une seule vidéo par post.");
  if (videos.length && images.length) w.push("Un post contient soit une vidéo, soit des images : retirez les images ou la vidéo.");
  if (nets.includes("instagram")) {
    if (!list.length) w.push("Instagram exige au moins une image ou une vidéo.");
    if (images.some((u) => typeOf(u) && typeOf(u) !== "image/jpeg")) w.push("Instagram n'accepte que le JPEG : une image est en PNG, GIF ou WebP, exportez-la en JPEG.");
  }
  if (nets.includes("facebook") && images.some((u) => typeOf(u) && !["image/jpeg", "image/png", "image/gif"].includes(typeOf(u)))) {
    w.push("Facebook accepte les images JPEG, PNG ou GIF : une image est dans un autre format (WebP…).");
  }
  return w;
}

/** Lien court d'exemple, de la même longueur qu'un vrai (code de 7 caractères). */
export const SAMPLE_SHORT_URL = "https://www.followmetravel.ma/go/aB3dE9x";

/** Erreurs bloquantes avant enregistrement / soumission. */
export function validatePost(form, { now = new Date(), submit = false } = {}) {
  const errors = [];
  if (!String(form?.title || "").trim()) errors.push("Donnez un titre interne au post.");
  if (String(form?.title || "").trim().length > 160) errors.push("Titre interne : 160 caractères au plus.");
  const nets = form?.networks || [];
  if (!nets.length) errors.push("Choisissez au moins un réseau.");
  const media = form?.media || [];
  const videos = media.filter((u) => isVideoUrl(u));
  if (media.length - videos.length > 10) errors.push("10 images au maximum par post.");
  if (videos.length > 1) errors.push("Une seule vidéo par post.");
  if (videos.length && media.length > videos.length) errors.push("Un post contient soit une vidéo, soit des images, pas les deux.");
  if (nets.includes("instagram") && !media.length) errors.push("Instagram exige au moins une image ou une vidéo.");
  for (const n of nets) {
    const counters = captionCounters(withLink(captionFor(form, n), n, form?.linkUrl ? SAMPLE_SHORT_URL : ""), n);
    if (counters.some((c) => c.count > c.limit)) errors.push(`Légende ${networkOf(n).label} trop longue.`);
    if (n === "youtube" && submit && !counters[0].count) errors.push("YouTube : la 1re ligne de la légende sert de titre, elle est vide.");
  }
  if (submit && !nets.some((n) => captionFor(form, n).trim())) errors.push("Écrivez une légende.");
  if (form?.date || form?.time) {
    const iso = casaToUtc(form.date, form.time);
    if (!iso) errors.push("Date ou heure de programmation incomplète.");
    else if (new Date(iso).getTime() < new Date(now).getTime()) errors.push("La date de programmation est passée.");
  }
  return errors;
}

/**
 * Corps du POST / PUT d'un post : { title, scheduledAt (ISO UTC | null), linkUrl,
 * media, caption (commune), targets[{ network, caption, format, options? }] } (options :
 * TikTok — confidentialité, interactions, divulgation ; YouTube via Postiz — titre, visibilité). Les légendes
 * partent sans le lien court : l'API l'insère (ou remet le même à l'édition).
 */
export function postPayload(form) {
  const nets = form?.networks || [];
  return {
    title: String(form?.title || "").trim(),
    scheduledAt: form?.date && form?.time ? casaToUtc(form.date, form.time) : null,
    linkUrl: form?.linkUrl || null,
    media: [...(form?.media || [])],
    caption: String(form?.caption || "").trim(),
    targets: nets.map((n) => ({
      network: n,
      caption: captionFor(form, n).trim(),
      format: form?.formats?.[n] || networkOf(n).formats[0],
      ...(n === "tiktok" && form?.tiktok ? { options: tiktokPayload(form.tiktok) } : {}),
      ...(n === "youtube" && form?.youtube ? { options: { title: splitYoutube(captionFor(form, n)).title.slice(0, 100) || null, visibility: form.youtube.visibility || "public" } } : {}),
    })),
  };
}

/** Formulaire d'édition depuis un post (ou un post vide). `duplicate` : copie sans date ni identifiant. */
export function postToForm(post, { duplicate = false } = {}) {
  const p = post ? normalizePost(post) : null;
  const targets = p?.targets || [];
  // Légendes enregistrées avec leur lien court : retiré pour l'édition (remis à l'enregistrement).
  const plain = Object.fromEntries(targets.map((t) => [t.network, stripLink(t.caption, t.network, t.shortUrl)]));
  const common = targets.length ? plain[targets[0].network] : "";
  const captions = {};
  const formats = {};
  for (const t of targets) {
    if (plain[t.network] !== common) captions[t.network] = plain[t.network];
    formats[t.network] = t.format;
  }
  const when = !duplicate && p?.scheduledAt ? utcToCasa(p.scheduledAt) : { date: "", time: "" };
  return {
    id: duplicate ? null : p?.id || null,
    title: p ? (duplicate ? `${p.title} (copie)` : p.title) : "",
    networks: targets.map((t) => t.network),
    media: [...(p?.media || [])],
    linkUrl: p?.linkUrl || "",
    caption: common,
    captions,
    formats,
    date: when.date,
    time: when.time,
    source: p?.source || "manual",
    /** Choix TikTok ; le consentement est redemandé pour une copie. */
    tiktok: { ...(targets.find((t) => t.network === "tiktok")?.tiktok || normalizeTiktokOptions(null)), consent: false },
    youtube: { visibility: targets.find((t) => t.network === "youtube")?.youtube?.visibility || "public" },
  };
}

/** Filtre de la liste des posts. */
export function filterPosts(posts, { status = "", network = "", q = "", origin = "" } = {}) {
  const needle = q.trim().toLowerCase();
  return posts.filter(
    (p) =>
      (!status || p.status === status) &&
      // « ai » : brouillons proposés par l'Agent Réseaux (source « agent:<runId> »).
      (!origin || (origin === "ai") === /^agent(:|$)/.test(String(p.source || ""))) &&
      (!network || p.targets.some((t) => t.network === network)) &&
      (!needle || `${p.title} ${p.targets.map((t) => t.caption).join(" ")}`.toLowerCase().includes(needle))
  );
}

/** Posts groupés par jour (heure du Maroc), triés par heure. */
export function groupByDay(posts) {
  const map = new Map();
  for (const p of posts) {
    const d = postDate(p);
    if (!d) continue;
    const key = casaDayKey(d);
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(p);
  }
  for (const list of map.values()) list.sort((a, b) => String(postDate(a)).localeCompare(String(postDate(b))));
  return map;
}

/* ─── Comptes et réglages ───────────────────────────────────────────────── */

export function normalizeAccount(a) {
  const status = pick(a, "status") || "disconnected";
  const expiresSoon = !!pick(a, "expiresSoon", "expires_soon");
  return {
    id: pick(a, "id", "$id"),
    network: pick(a, "network") || "",
    externalId: pick(a, "externalId", "external_id") || "",
    name: pick(a, "name") || "",
    username: pick(a, "username") || "",
    avatar: pick(a, "avatar") || "",
    status,
    displayStatus: status === "connected" && expiresSoon ? "expiring" : status,
    expiresAt: pick(a, "expiresAt", "tokenExpiresAt", "token_expires_at") || null,
    expiresSoon,
    lastError: pick(a, "lastError", "last_error") || "",
    connectedBy: pick(a, "connectedBy", "connected_by") || "",
    connectedAt: pick(a, "connectedAt", "connected_at") || null,
    /** TikTok : fin de validité du jeton de rafraîchissement (~1 an) ; le jeton d'accès (24 h) est renouvelé par l'API. */
    refreshExpiresAt: pick(a, "refreshExpiresAt", "refresh_expires_at", "refreshTokenExpiresAt", "refresh_token_expires_at") || null,
    scopes: Array.isArray(pick(a, "scopes")) ? pick(a, "scopes") : [],
  };
}
export const normalizeAccounts = (raw) => listOf(raw, "accounts").map(normalizeAccount);

/** Réglages (GET /v1/social/settings) : le secret Meta n'est jamais renvoyé. */
export function normalizeSettings(raw) {
  const s = raw && typeof raw === "object" ? raw : {};
  const plans = {};
  for (const n of NETWORK_KEYS) plans[n] = normalizePlan(s.plans?.[n]);
  return {
    metaAppId: s.metaAppId || "",
    metaAppSecretSet: !!s.metaAppSecretSet,
    metaAppSecretLast4: s.metaAppSecretLast4 || "",
    metaAppSecretUnreadable: !!s.metaAppSecretUnreadable,
    graphVersion: s.graphVersion || "v23.0",
    timezone: s.timezone || TZ,
    redirectUri: s.redirectUri || "",
    appDomain: s.appDomain || "",
    networks: Array.isArray(s.networks) ? s.networks : [],
    plans,
    music: normalizeMusicList(s.music ?? s.musics ?? s.musicLibrary),
    /** L'API en service gère la bibliothèque « Musiques » (clé présente dans les réglages). */
    musicSupported: ["music", "musics", "musicLibrary"].some((k) => Array.isArray(s[k])),
    // TikTok (application de l'agence) : le Client secret n'est jamais renvoyé.
    tiktokClientKey: s.tiktokClientKey || "",
    tiktokClientSecretSet: !!s.tiktokClientSecretSet,
    tiktokClientSecretLast4: s.tiktokClientSecretLast4 || "",
    tiktokClientSecretUnreadable: !!s.tiktokClientSecretUnreadable,
    tiktokRedirectUri: s.tiktokRedirectUri || "",
    tiktokMode: s.tiktokMode === "direct" ? "direct" : "inbox",
    tiktokAudited: !!s.tiktokAudited,
    /** Scope video.list ajouté à l'application TikTok (demandé à la connexion, pour la mesure). */
    tiktokVideoList: !!s.tiktokVideoList,
    tiktokWebsiteUrl: s.tiktokWebsiteUrl || "",
    /** L'API en service gère TikTok (champs présents dans les réglages). */
    tiktokSupported: ["tiktokClientKey", "tiktokClientSecretSet", "tiktokMode"].some((k) => k in s),
    // Postiz (fournisseur facultatif) : la clé API n'est jamais renvoyée.
    postizApiKeySet: !!s.postizApiKeySet,
    postizApiKeyLast4: s.postizApiKeyLast4 || "",
    postizApiKeyUnreadable: !!s.postizApiKeyUnreadable,
    postizBaseUrl: s.postizBaseUrl || POSTIZ_CLOUD_URL,
    postizAppUrl: s.postizAppUrl || "",
    postizSupported: ["postizApiKeySet", "postizBaseUrl"].some((k) => k in s),
    /** Fournisseur de chaque réseau : { provider: "direct" | "postiz" | "manual", postizIntegrationId }. */
    providers: normalizeProviders(s, NETWORK_KEYS),
    providersSupported: providersSupportedIn(s),
    /** Agent Réseaux : { autoWeekly, day, hour } (null : API pas encore à jour) — voir socialAi.js → normalizeAgentSettings. */
    socialAgent: s.socialAgent && typeof s.socialAgent === "object" ? { ...s.socialAgent } : null,
  };
}

/** Bibliothèque « Musiques » (réglages du module) : [{ url, title, credit }]. */
export function normalizeMusicList(raw) {
  return (Array.isArray(raw) ? raw : [])
    .map((m) => ({ url: String(m?.url || ""), title: String(m?.title || m?.name || "").trim(), credit: String(m?.credit || "").trim() }))
    .filter((m) => /^https?:\/\//.test(m.url) && m.title);
}

/** Réseaux proposés dans l'éditeur : ceux activés dans le plan (l'API refuse les autres) ; tous si les réglages sont illisibles. */
export function enabledNetworks(settings) {
  if (!settings) return NETWORK_KEYS;
  return NETWORK_KEYS.filter((n) => settings.plans?.[n]?.enabled);
}

/** Messages du retour de Facebook en erreur (?meta=error&reason=…). */
export const OAUTH_ERRORS = {
  state: "La connexion a expiré ou a été lancée depuis une autre session. Relancez « Connecter Facebook / Instagram » depuis cette page, en restant connecté au dashboard.",
  denied: "Autorisation refusée dans Facebook. Relancez la connexion et acceptez toutes les autorisations demandées.",
  config: "App ID ou App Secret manquant ou incorrect : vérifiez-les dans Meta (Paramètres de l'app → Général), enregistrez-les ci-dessous puis relancez la connexion.",
  exchange: "Facebook n'a pas validé la connexion (échange du code refusé). Vérifiez que l'URI de redirection est bien collée dans Facebook Login for Business → Paramètres, puis réessayez.",
  no_pages: "Aucune Page Facebook n'est gérée par ce compte Facebook. Connectez-vous avec le compte administrateur de la Page de l'agence.",
};
export const oauthErrorText = (reason) => OAUTH_ERRORS[reason] || "La connexion Facebook a échoué ou a été annulée. Réessayez.";

/* ─── Mesure ────────────────────────────────────────────────────────────── */

const COUNTS = ["posts", "clicks", "visits", "leads", "reservations", "visitsOther", "leadsOther", "reservationsOther"];
// `views` : vues des vidéos TikTok (/v2/video/query/), quand le scope video.list est accordé.
const PLATFORM = ["impressions", "views", "reach", "likes", "comments", "shares", "saves"];
const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);

/** Compteurs d'une ligne de statistiques + métriques plateforme (null si non collectées). */
function countsOf(o) {
  const out = {};
  for (const k of COUNTS) out[k] = num(o?.[k]);
  const m = o?.metrics && typeof o.metrics === "object" ? o.metrics : null;
  out.platform = m && PLATFORM.some((k) => m[k] !== null && m[k] !== undefined) ? Object.fromEntries(PLATFORM.map((k) => [k, m[k] ?? null])) : null;
  return out;
}

/**
 * Statistiques (GET /v1/social/stats) normalisées : réseaux dans l'ordre fixe
 * (`active` : au moins un chiffre non nul), totaux, posts dans l'ordre de l'API
 * (réservations, demandes, puis visites + clics), série quotidienne des clics, notes.
 */
export function normalizeStats(raw) {
  const s = raw && typeof raw === "object" ? raw : {};
  const networks = (Array.isArray(s.networks) ? s.networks : [])
    .map((n) => {
      const c = countsOf(n);
      return { network: n.network, label: n.label || networkOf(n.network).label, ...c, active: COUNTS.some((k) => c[k] > 0) || !!c.platform };
    })
    .sort((a, b) => NETWORK_KEYS.indexOf(a.network) - NETWORK_KEYS.indexOf(b.network));
  const totals = Object.fromEntries(COUNTS.map((k) => [k, s.totals && s.totals[k] !== undefined ? num(s.totals[k]) : networks.reduce((sum, n) => sum + n[k], 0)]));
  totals.hasPlatform = networks.some((n) => n.platform);
  const posts = (Array.isArray(s.posts) ? s.posts : []).map((p) => ({
    id: p.id,
    title: p.title || "",
    status: p.status || "",
    thumbnail: p.thumbnail || null,
    networks: Array.isArray(p.networks) ? p.networks : [],
    publishedAt: p.publishedAt || null,
    ...countsOf(p),
  }));
  const daily = (Array.isArray(s.daily) ? s.daily : []).map((d) => ({ day: d.day || d.date || "", clicks: num(d.clicks), byNetwork: d.byNetwork || {} }));
  const notes = (Array.isArray(s.notes) ? s.notes : []).filter((x) => typeof x === "string" && x.trim());
  return { from: s.from || null, to: s.to || null, networks, totals, posts, daily, notes };
}

/** Taux de conversion lisible (« 4,2 % ») ; « — » si pas de base. */
export const rate = (part, total) => (total ? `${(Math.round((part / total) * 1000) / 10).toLocaleString("fr-FR")} %` : "—");

/**
 * Message après validation (ou relance) d'un post, d'après la réponse de
 * l'API : cibles automatiques « scheduled » (date ou immédiat), cibles
 * manuelles « approved » (à publier à la main).
 */
export function approvalMessage(post, now = new Date()) {
  const p = normalizePost(post || {});
  const auto = p.targets.filter((t) => t.mode === "auto" && ["scheduled", "publishing"].includes(t.status)).map((t) => networkOf(t.network).label);
  const manual = p.targets.filter((t) => t.mode === "manual" && t.status === "approved").map((t) => networkOf(t.network).label);
  const future = p.scheduledAt && new Date(p.scheduledAt).getTime() > new Date(now).getTime();
  const parts = [];
  if (auto.length) parts.push(`publication automatique ${future ? `le ${formatCasa(p.scheduledAt)} (heure du Maroc)` : "en cours"} sur ${auto.join(", ")}`);
  if (manual.length) parts.push(`à publier à la main sur ${manual.join(", ")} (ouvrez le post : visuel, légende, puis « Marquer comme publié »)`);
  return parts.length ? `Post validé : ${parts.join(" ; ")}.` : "Post validé.";
}

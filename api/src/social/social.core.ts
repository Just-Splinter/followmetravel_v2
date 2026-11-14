import { createHmac, hkdfSync, randomBytes, timingSafeEqual } from "node:crypto";

/**
 * Module « Réseaux » : règles pures (sans base ni réseau), testées seules.
 * Réseaux, plans, machine à états des posts, liens courts + UTM, légendes,
 * state OAuth signé, nouveaux essais.
 */

/* ── Réseaux ──────────────────────────────────────────────────────────── */

export const NETWORKS = ["facebook", "instagram", "tiktok", "youtube", "linkedin", "x"] as const;
export type Network = (typeof NETWORKS)[number];
export const isNetwork = (v: unknown): v is Network => NETWORKS.includes(v as Network);

/** Publication directe possible (API de la plateforme : Meta, TikTok). */
export const AUTO_NETWORKS: readonly Network[] = ["facebook", "instagram", "tiktok"];
export const DIRECT_NETWORKS = AUTO_NETWORKS;

/**
 * Fournisseur de publication, choisi réseau par réseau :
 *  - direct : API de la plateforme (compte connecté dans Réseaux → Connexions) ;
 *  - postiz : via Postiz (compte connecté côté Postiz) ;
 *  - manual : export et publication à la main.
 */
export const PROVIDERS = ["direct", "postiz", "manual"] as const;
export type Provider = (typeof PROVIDERS)[number];
export const isProvider = (v: unknown): v is Provider => PROVIDERS.includes(v as Provider);
export const defaultProvider = (n: Network): Provider => (DIRECT_NETWORKS.includes(n) ? "direct" : "manual");

export const NETWORK_LABELS: Record<Network, string> = {
  facebook: "Facebook",
  instagram: "Instagram",
  tiktok: "TikTok",
  youtube: "YouTube",
  linkedin: "LinkedIn",
  x: "X",
};

/** Longueur maximale de la légende (YouTube : description). */
export const CAPTION_LIMITS: Record<Network, number> = {
  facebook: 63206,
  instagram: 2200,
  tiktok: 2200,
  youtube: 5000,
  linkedin: 3000,
  x: 280,
};

/** Domaines acceptés pour l'URL d'un post publié à la main. */
export const NETWORK_HOSTS: Record<Network, string[]> = {
  facebook: ["facebook.com", "fb.com", "fb.watch"],
  instagram: ["instagram.com"],
  tiktok: ["tiktok.com"],
  youtube: ["youtube.com", "youtu.be"],
  linkedin: ["linkedin.com", "lnkd.in"],
  x: ["x.com", "twitter.com"],
};

export const FORMATS = ["square", "portrait", "landscape", "vertical"] as const;
export type Format = (typeof FORMATS)[number];
export const DEFAULT_FORMAT: Record<Network, Format> = {
  facebook: "landscape",
  instagram: "portrait",
  tiktok: "vertical",
  youtube: "landscape",
  linkedin: "landscape",
  x: "landscape",
};

export const MAX_MEDIA = 10;

/* ── Plans ────────────────────────────────────────────────────────────── */

export const LANGUAGES = ["fr", "ar"] as const;

export interface Plan {
  enabled: boolean;
  postsPerWeek: number;
  /** Créneaux « HH:MM », heure du fuseau des réglages (Maroc). */
  slots: string[];
  /** 1 = lundi … 7 = dimanche. */
  days: number[];
  languages: string[];
}

export const DEFAULT_TIMEZONE = "Africa/Casablanca";
export const DEFAULT_GRAPH_VERSION = "v23.0";

export function defaultPlans(): Record<Network, Plan> {
  const meta: Plan = { enabled: true, postsPerWeek: 3, slots: ["12:30", "19:00"], days: [1, 3, 5], languages: ["fr"] };
  const off: Plan = { enabled: false, postsPerWeek: 0, slots: [], days: [], languages: ["fr"] };
  return {
    facebook: { ...meta },
    instagram: { ...meta },
    tiktok: { ...off },
    youtube: { ...off },
    linkedin: { ...off },
    x: { ...off },
  };
}

/** Plan saisi → plan propre (valeurs hors limites ramenées, doublons retirés), ou erreur. */
export function sanitizePlan(raw: unknown, fallback: Plan): Plan | { error: string } {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { error: "Plan : objet attendu." };
  const r = raw as Record<string, unknown>;
  const plan: Plan = { ...fallback };
  if (r.enabled !== undefined) {
    if (typeof r.enabled !== "boolean") return { error: "Plan : « enabled » doit être vrai ou faux." };
    plan.enabled = r.enabled;
  }
  if (r.postsPerWeek !== undefined) {
    const n = Number(r.postsPerWeek);
    if (!Number.isInteger(n) || n < 0 || n > 50) return { error: "Plan : 0 à 50 posts par semaine." };
    plan.postsPerWeek = n;
  }
  if (r.slots !== undefined) {
    if (!Array.isArray(r.slots) || r.slots.length > 12) return { error: "Plan : 12 créneaux au plus." };
    const slots = new Set<string>();
    for (const s of r.slots) {
      const m = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(String(s).trim());
      if (!m) return { error: `Plan : créneau invalide « ${String(s).slice(0, 10)} » (HH:MM attendu).` };
      slots.add(`${m[1].padStart(2, "0")}:${m[2]}`);
    }
    plan.slots = [...slots].sort();
  }
  if (r.days !== undefined) {
    if (!Array.isArray(r.days)) return { error: "Plan : jours attendus en liste (1 = lundi … 7 = dimanche)." };
    const days = new Set<number>();
    for (const d of r.days) {
      const n = Number(d);
      if (!Number.isInteger(n) || n < 1 || n > 7) return { error: "Plan : jours de 1 (lundi) à 7 (dimanche)." };
      days.add(n);
    }
    plan.days = [...days].sort((a, b) => a - b);
  }
  if (r.languages !== undefined) {
    if (!Array.isArray(r.languages)) return { error: "Plan : langues attendues en liste." };
    const langs = new Set<string>();
    for (const l of r.languages) {
      if (!LANGUAGES.includes(l as (typeof LANGUAGES)[number])) return { error: "Plan : langues possibles fr et ar." };
      langs.add(l as string);
    }
    plan.languages = LANGUAGES.filter((l) => langs.has(l));
  }
  return plan;
}

export function isValidTimezone(tz: unknown): tz is string {
  if (typeof tz !== "string" || !/^[A-Za-z_]+(\/[A-Za-z0-9_+-]+){0,2}$/.test(tz)) return false;
  try {
    new Intl.DateTimeFormat("fr", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

export const isGraphVersion = (v: unknown): v is string => typeof v === "string" && /^v\d{1,2}\.\d$/.test(v);
export const isMetaAppId = (v: unknown): v is string => typeof v === "string" && /^\d{5,25}$/.test(v);

/* ── Agent Réseaux : lancement automatique hebdomadaire ───────────────── */

export interface AgentSetting {
  autoWeekly: boolean;
  /** 1 = lundi … 7 = dimanche (heure du Maroc). */
  day: number;
  /** « HH:MM », heure du Maroc. */
  hour: string;
}

export const DEFAULT_AGENT_SETTING: AgentSetting = { autoWeekly: false, day: 7, hour: "18:00" };

/** Réglage saisi → réglage propre, ou { error }. Valeurs absentes : celles d'avant. */
export function sanitizeAgentSetting(raw: unknown, before: AgentSetting = DEFAULT_AGENT_SETTING): AgentSetting | { error: string } {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { error: "Agent Réseaux : objet { autoWeekly, day, hour } attendu." };
  const r = raw as Record<string, unknown>;
  const out: AgentSetting = { ...before };
  if (r.autoWeekly !== undefined) {
    if (typeof r.autoWeekly !== "boolean") return { error: "Agent Réseaux : « autoWeekly » doit être vrai ou faux." };
    out.autoWeekly = r.autoWeekly;
  }
  if (r.day !== undefined) {
    const n = Number(r.day);
    if (!Number.isInteger(n) || n < 1 || n > 7) return { error: "Agent Réseaux : jour de 1 (lundi) à 7 (dimanche)." };
    out.day = n;
  }
  if (r.hour !== undefined) {
    const m = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(String(r.hour).trim());
    if (!m) return { error: "Agent Réseaux : heure HH:MM attendue." };
    out.hour = `${m[1].padStart(2, "0")}:${m[2]}`;
  }
  return out;
}

export const readAgentSetting = (raw: unknown): AgentSetting => {
  const s = sanitizeAgentSetting(raw ?? {}, DEFAULT_AGENT_SETTING);
  return "error" in s ? { ...DEFAULT_AGENT_SETTING } : s;
};

/* ── Machine à états des posts ────────────────────────────────────────── */

/**
 * « sent_to_inbox » : brouillon déposé dans l'app TikTok (mode « Brouillon »),
 * l'utilisateur le finalise et le publie depuis l'app. La cible passe ensuite
 * « published » d'elle-même (suivi du statut TikTok) ou à la main.
 */
export const POST_STATUSES = ["draft", "pending", "approved", "scheduled", "publishing", "sent_to_inbox", "published", "failed", "cancelled"] as const;
export type PostStatus = (typeof POST_STATUSES)[number];
export const isPostStatus = (v: unknown): v is PostStatus => POST_STATUSES.includes(v as PostStatus);

export type PostAction = "edit" | "delete" | "submit" | "approve" | "reject" | "cancel";

/** Statuts du post depuis lesquels chaque action est permise. */
export const ALLOWED_FROM: Record<PostAction, readonly PostStatus[]> = {
  edit: ["draft", "pending"],
  // Jamais publiés : brouillon, annulé, en échec. Un post publié (ou envoyé
  // dans l'app TikTok) ne se supprime que par un admin (DELETE_ADMIN_ONLY) :
  // seule la trace du dashboard disparaît, pas la publication sur le réseau.
  // En cours (en attente, validé, programmé, en publication) : annuler d'abord.
  delete: ["draft", "cancelled", "failed", "published", "sent_to_inbox"],
  submit: ["draft"],
  // « failed » : relance des cibles en échec (après reconnexion du compte, par ex.).
  approve: ["pending", "failed"],
  reject: ["pending"],
  cancel: ["pending", "approved", "scheduled", "failed"],
};

/** Statuts supprimables seulement par un admin (déjà publiés). */
export const DELETE_ADMIN_ONLY: readonly PostStatus[] = ["published", "sent_to_inbox"];

export const canTransition = (action: PostAction, from: string) => (ALLOWED_FROM[action] as readonly string[]).includes(from);

/**
 * Statut du post à partir de ses cibles (après validation) : le plus urgent
 * l'emporte. Cibles annulées ignorées ; toutes annulées → annulé.
 */
export function aggregateStatus(targetStatuses: string[], fallback: PostStatus): PostStatus {
  const live = targetStatuses.filter((s) => s !== "cancelled");
  if (!live.length) return targetStatuses.length ? "cancelled" : fallback;
  for (const s of ["publishing", "scheduled", "failed", "approved", "sent_to_inbox"] as const) if (live.includes(s)) return s;
  if (live.every((s) => s === "published")) return "published";
  return fallback;
}

/* ── Nouveaux essais ──────────────────────────────────────────────────── */

/** Délais avant chaque nouvel essai : 1 min, 5 min, 15 min, 1 h (4 nouveaux essais). */
export const RETRY_DELAYS_MS = [60_000, 5 * 60_000, 15 * 60_000, 60 * 60_000];
/** Tentatives au total : la première + 4 nouveaux essais. */
export const MAX_ATTEMPTS = RETRY_DELAYS_MS.length + 1;

/** Délai avant le prochain essai après `attempts` tentatives, ou null : abandon. */
export function retryDelay(attempts: number): number | null {
  if (attempts < 1 || attempts >= MAX_ATTEMPTS) return null;
  return RETRY_DELAYS_MS[attempts - 1];
}

/* ── Liens courts, UTM, légendes ──────────────────────────────────────── */

const BASE62 = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
const BASE36 = "0123456789abcdefghijklmnopqrstuvwxyz";
export const SHORT_CODE_LENGTH = 7;
export const SHORT_CODE_PATTERN = /^[0-9A-Za-z]{6,8}$/;

/** Tirage uniforme (rejet des octets ≥ 248 / 252) : pas de biais modulo. */
function randomString(alphabet: string, length: number): string {
  const limit = 256 - (256 % alphabet.length);
  let out = "";
  while (out.length < length) {
    for (const b of randomBytes(length * 2)) {
      if (b < limit && out.length < length) out += alphabet[b % alphabet.length];
    }
  }
  return out;
}

export const shortCode = () => randomString(BASE62, SHORT_CODE_LENGTH);
/**
 * Code de campagne (utm_campaign) : minuscules et chiffres, car le site
 * (src/services/acquisition.js) met utm_* en minuscules avant de les stocker.
 */
export const campaignCode = () => randomString(BASE36, 8);

export const shortUrl = (siteUrl: string, code: string) => `${siteUrl.replace(/\/$/, "")}/go/${code}`;

/**
 * Page du site ciblée par un post : chemin (« /voyages/… ») ou URL absolue du
 * site. Jamais un autre domaine (le lien court ne doit pas servir de
 * redirection ouverte). Renvoie l'URL absolue, sans paramètre utm_*.
 */
export function normalizeLinkUrl(raw: unknown, siteUrl: string): string | { error: string } {
  if (typeof raw !== "string" || !raw.trim()) return { error: "Lien : page du site attendue." };
  const value = raw.trim();
  if (value.length > 500) return { error: "Lien trop long." };
  const site = new URL(siteUrl);
  let url: URL;
  try {
    if (value.startsWith("/") && !value.startsWith("//")) url = new URL(value, site);
    else url = new URL(value);
  } catch {
    return { error: "Lien invalide." };
  }
  const bare = (h: string) => h.toLowerCase().replace(/^www\./, "");
  if (!/^https?:$/.test(url.protocol) || bare(url.hostname) !== bare(site.hostname) || url.username || url.password) {
    return { error: `Lien : seules les pages de ${site.hostname} sont acceptées.` };
  }
  if (/^\/go\//.test(url.pathname)) return { error: "Lien : un lien court ne peut pas viser un autre lien court." };
  for (const key of [...url.searchParams.keys()]) if (/^utm_/i.test(key)) url.searchParams.delete(key);
  return `${site.origin}${url.pathname}${url.search}${url.hash}`;
}

/** URL de destination du lien court : la page + utm_source=<réseau>&utm_medium=social&utm_campaign=<code>. */
export function withUtm(linkUrl: string, network: Network, campaign: string): string {
  const url = new URL(linkUrl);
  const hash = url.hash;
  url.hash = "";
  url.searchParams.set("utm_source", network);
  url.searchParams.set("utm_medium", "social");
  url.searchParams.set("utm_campaign", campaign);
  return url.toString() + hash;
}

export const LINK_PLACEHOLDER = "{lien}";

/**
 * Légende avec le lien court, de façon idempotente (une légende déjà
 * enregistrée, renvoyée telle quelle par le dashboard, ne reçoit pas un
 * second lien) :
 *  - le lien y est déjà : inchangée ;
 *  - « {lien} » présent : remplacé par le lien ;
 *  - sinon : lien ajouté à la fin. Instagram ne rend pas les liens
 *    cliquables dans une légende : « Lien dans la bio » + le lien court (à
 *    recopier, et mesuré s'il est copié ou mis dans la bio).
 * Sans lien (post sans page ciblée) : « {lien} » retiré.
 */
export function captionWithLink(caption: string, network: Network, link: string | null): string {
  const text = String(caption ?? "").replace(/\r\n/g, "\n");
  if (!link) return text.split(LINK_PLACEHOLDER).join("").replace(/[ \t]+\n/g, "\n").trim();
  if (text.includes(link)) return text.trim();
  if (text.includes(LINK_PLACEHOLDER)) return text.split(LINK_PLACEHOLDER).join(link).trim();
  const suffix = network === "instagram" ? `Lien dans la bio · ${link}` : link;
  return text.trim() ? `${text.trim()}\n\n${suffix}` : suffix;
}

/* ── Médias ───────────────────────────────────────────────────────────── */

/** URL d'un fichier du stockage public (MEDIA_PUBLIC_URL/<id>) → son id, sinon null. */
export function mediaIdOf(url: unknown, mediaPublicUrl: string): string | null {
  if (typeof url !== "string") return null;
  const base = `${mediaPublicUrl.replace(/\/$/, "")}/`;
  if (!url.startsWith(base)) return null;
  const rest = url.slice(base.length);
  if (!/^[A-Za-z0-9._%-]{1,200}$/.test(rest)) return null;
  let id: string;
  try {
    id = decodeURIComponent(rest);
  } catch {
    return null;
  }
  return /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,199}$/.test(id) && !id.includes("..") ? id : null;
}

/** Média vidéo : MP4 rendu par le module Vidéos (une seule vidéo par post, jamais mêlée à des images). */
export const isVideoUrl = (url: unknown): boolean => typeof url === "string" && /\.mp4$/i.test(url.split(/[?#]/)[0]);

/** Reels : durée acceptée par Instagram (s). */
export const REELS_MIN_S = 3;
export const REELS_MAX_S = 90;

/** URL d'un post publié à la main : https, sur un domaine du réseau. */
export function checkExternalUrl(raw: unknown, network: Network): string | { error: string } {
  if (typeof raw !== "string" || !raw.trim()) return { error: "URL du post publié attendue." };
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return { error: "URL du post invalide." };
  }
  const host = url.hostname.toLowerCase();
  const ok = NETWORK_HOSTS[network].some((h) => host === h || host.endsWith(`.${h}`));
  if (url.protocol !== "https:" || !ok || raw.length > 600) {
    return { error: `URL du post : lien https ${NETWORK_LABELS[network]} attendu (${NETWORK_HOSTS[network][0]}).` };
  }
  return url.toString();
}

/* ── Clés dérivées : state OAuth, hachage des clics ───────────────────── */

/** Clé propre à chaque usage, dérivée de SESSION_SECRET (jamais la clé de session elle-même). */
export function deriveSocialKey(sessionSecret: string, purpose: "oauth-state" | "click-hash"): Buffer {
  if (!sessionSecret) throw new Error("SESSION_SECRET requis (module Réseaux).");
  return Buffer.from(hkdfSync("sha256", sessionSecret, "followmetravel/social", `social ${purpose} v1`, 32));
}

export interface OAuthState {
  /** Admin qui a lancé la connexion. */
  uid: string;
  /** Nonce à usage unique (aussi enregistré côté serveur). */
  nonce: string;
  /** Origine du dashboard où revenir. */
  origin: string;
  /** Expiration (ms epoch). */
  exp: number;
}

export const OAUTH_STATE_TTL_MS = 10 * 60_000;

export function signState(key: Buffer, state: OAuthState): string {
  const payload = Buffer.from(JSON.stringify(state), "utf8").toString("base64url");
  const mac = createHmac("sha256", key).update(payload).digest("base64url");
  return `${payload}.${mac}`;
}

/** State reçu au retour de Facebook → contenu, si la signature est bonne et qu'il n'a pas expiré. */
export function verifyState(key: Buffer, raw: unknown, now: number): OAuthState | null {
  if (typeof raw !== "string" || raw.length > 1000) return null;
  const [payload, mac, extra] = raw.split(".");
  if (!payload || !mac || extra !== undefined) return null;
  const expected = createHmac("sha256", key).update(payload).digest();
  let given: Buffer;
  try {
    given = Buffer.from(mac, "base64url");
  } catch {
    return null;
  }
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  let state: OAuthState;
  try {
    state = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
  } catch {
    return null;
  }
  if (!state || typeof state.uid !== "string" || typeof state.nonce !== "string" || typeof state.origin !== "string") return null;
  if (typeof state.exp !== "number" || state.exp <= now) return null;
  return state;
}

/** Empreinte non réversible (HMAC, clé du serveur) d'une IP ou d'un navigateur. */
export function hashVisitor(key: Buffer, kind: "ip" | "ua", value: string): string | null {
  if (!value) return null;
  return createHmac("sha256", key).update(`${kind}:${value}`).digest("hex").slice(0, 32);
}

/** Robots d'aperçu de liens et crawlers : clic non compté. */
export const BOT_UA = /bot|crawl|spider|slurp|facebookexternalhit|facebookcatalog|meta-externalagent|whatsapp|telegram|discord|preview|headless|curl|wget|python-requests|httpclient|go-http/i;

/** Référent réduit à son origine (jamais le chemin ni la requête, qui peuvent être personnels). */
export function referrerOrigin(raw: unknown): string | null {
  if (typeof raw !== "string" || !raw) return null;
  try {
    const url = new URL(raw);
    return /^https?:$/.test(url.protocol) ? url.origin.slice(0, 200) : null;
  } catch {
    return null;
  }
}

/* ── Divers ───────────────────────────────────────────────────────────── */

/**
 * Seule formulation arabe autorisée sur les visas dans une légende rédigée
 * par l'IA (équivalent de VISA_SENTENCE du SEO) : jamais de promesse.
 */
export const VISA_SENTENCE_AR = "يزودكم مستشارونا بإجراءات التأشيرة المحدّثة لحاملي جواز السفر المغربي.";

/**
 * Message d'erreur sans jeton (Meta : « EAA… » ; TikTok : « act.… »,
 * « rft.… », « clt.… »).
 */
export function scrub(message: unknown, max = 300): string {
  return String(message ?? "")
    .replace(/EAA[A-Za-z0-9]{10,}/g, "[jeton]")
    .replace(/\b(act|rft|clt)\.[A-Za-z0-9._!*-]{10,}/g, "[jeton]")
    .replace(/(access_token|refresh_token|client_secret|appsecret_proof|token|code)=[^&\s]+/gi, "$1=[masqué]")
    .replace(/("(?:access_token|refresh_token|client_secret|token)"\s*:\s*)"[^"]*"/gi, '$1"[masqué]"')
    .replace(/(Authorization:?\s*)(Bearer\s+)?[^\s,;]{8,}/gi, "$1[masqué]")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}

export const DAY_MS = 86_400_000;
/** Un jeton qui expire dans moins de 10 jours est signalé. */
export const EXPIRES_SOON_MS = 10 * DAY_MS;

/* ── TikTok ───────────────────────────────────────────────────────────── */

/** Visibilités TikTok (privacy_level), proposées par creator_info selon le compte. */
export const TIKTOK_PRIVACY = ["PUBLIC_TO_EVERYONE", "MUTUAL_FOLLOW_FRIENDS", "FOLLOWER_OF_CREATOR", "SELF_ONLY"] as const;
export type TikTokPrivacy = (typeof TIKTOK_PRIVACY)[number];
export const isTikTokPrivacy = (v: unknown): v is TikTokPrivacy => TIKTOK_PRIVACY.includes(v as TikTokPrivacy);

/** inbox : brouillon dans l'app TikTok (défaut) ; direct : publication directe. */
export const TIKTOK_MODES = ["inbox", "direct"] as const;
export type TikTokMode = (typeof TIKTOK_MODES)[number];

/** Client key TikTok (« aw… », « sbaw… » en sandbox) : lettres et chiffres. */
export const isTikTokClientKey = (v: unknown): v is string => typeof v === "string" && /^[A-Za-z0-9]{8,64}$/.test(v);

/** Réglages d'une cible TikTok (stockés dans social_post_targets.options). */
export interface TikTokOptions {
  /** Choisie par l'utilisateur (aucune valeur imposée en mode direct) ; null : pas encore choisie. */
  privacyLevel: TikTokPrivacy | null;
  disableComment: boolean;
  disableDuet: boolean;
  disableStitch: boolean;
  /** « Contenu de marque » : partenariat rémunéré, promotion d'un tiers. */
  brandContentToggle: boolean;
  /** « Votre marque » : promotion de sa propre activité. */
  brandOrganicToggle: boolean;
  /** Image de couverture (ms) ; null : première image. */
  videoCoverTimestampMs: number | null;
  /** Contenu généré par IA (étiquette TikTok). */
  isAigc: boolean;
}

/** Interactions non cochées par défaut (exigence TikTok) : désactivées tant que l'utilisateur ne les autorise pas. */
export const DEFAULT_TIKTOK_OPTIONS: TikTokOptions = {
  privacyLevel: null,
  disableComment: true,
  disableDuet: true,
  disableStitch: true,
  brandContentToggle: false,
  brandOrganicToggle: false,
  videoCoverTimestampMs: null,
  isAigc: false,
};

/** Réglages YouTube (via Postiz). */
export interface YouTubeOptions {
  title: string | null;
  visibility: "public" | "unlisted" | "private";
}

const pick = (r: Record<string, unknown>, ...keys: string[]) => {
  for (const k of keys) if (r[k] !== undefined) return r[k];
  return undefined;
};

/**
 * Réglages saisis pour une cible → réglages propres, ou erreur. Noms acceptés :
 * camelCase (privacyLevel, disableComment…) ou ceux de l'API TikTok
 * (privacy_level, disable_comment, brand_content_toggle…). Valeurs absentes :
 * celles d'avant (édition), sinon les valeurs par défaut.
 */
export function sanitizeTargetOptions(network: Network, raw: unknown, before: Record<string, unknown> = {}): Record<string, unknown> | { error: string } {
  if (raw !== undefined && raw !== null && (typeof raw !== "object" || Array.isArray(raw))) return { error: "Réglages de la cible : objet attendu." };
  const r = (raw ?? {}) as Record<string, unknown>;
  if (network === "tiktok") {
    const out: TikTokOptions = { ...DEFAULT_TIKTOK_OPTIONS, ...(before as Partial<TikTokOptions>) };
    const privacy = pick(r, "privacyLevel", "privacy_level");
    if (privacy !== undefined) {
      if (privacy === null || privacy === "") out.privacyLevel = null;
      else if (!isTikTokPrivacy(privacy)) return { error: "TikTok : visibilité inconnue." };
      else out.privacyLevel = privacy;
    }
    const bools: [keyof TikTokOptions, string[]][] = [
      ["disableComment", ["disableComment", "disable_comment"]],
      ["disableDuet", ["disableDuet", "disable_duet"]],
      ["disableStitch", ["disableStitch", "disable_stitch"]],
      ["brandContentToggle", ["brandContentToggle", "brand_content_toggle", "brandContent"]],
      ["brandOrganicToggle", ["brandOrganicToggle", "brand_organic_toggle", "brandOrganic"]],
      ["isAigc", ["isAigc", "is_aigc"]],
    ];
    for (const [key, names] of bools) {
      const v = pick(r, ...names);
      if (v === undefined) continue;
      if (typeof v !== "boolean") return { error: `TikTok : « ${names[0]} » doit être vrai ou faux.` };
      (out as unknown as Record<string, unknown>)[key] = v;
    }
    // Interactions « autorisées » (allowComment…) : forme de l'interface TikTok.
    for (const [allow, key] of [["allowComment", "disableComment"], ["allowDuet", "disableDuet"], ["allowStitch", "disableStitch"]] as const) {
      if (r[allow] === undefined) continue;
      if (typeof r[allow] !== "boolean") return { error: `TikTok : « ${allow} » doit être vrai ou faux.` };
      out[key] = !r[allow];
    }
    const cover = pick(r, "videoCoverTimestampMs", "video_cover_timestamp_ms", "coverTimestampMs");
    if (cover !== undefined) {
      if (cover === null || cover === "") out.videoCoverTimestampMs = null;
      else {
        const n = Number(cover);
        if (!Number.isInteger(n) || n < 0 || n > 600_000) return { error: "TikTok : image de couverture entre 0 et 600 000 ms." };
        out.videoCoverTimestampMs = n;
      }
    }
    if (out.brandContentToggle && out.privacyLevel === "SELF_ONLY") {
      return { error: "TikTok : un contenu de marque ne peut pas être privé (« Moi uniquement ») — exigence TikTok." };
    }
    return out as unknown as Record<string, unknown>;
  }
  if (network === "youtube") {
    const out: YouTubeOptions = { title: null, visibility: "public", ...(before as Partial<YouTubeOptions>) };
    if (r.title !== undefined) {
      const t = r.title === null ? "" : String(r.title).replace(/\s+/g, " ").trim();
      if (t && (t.length < 2 || t.length > 100)) return { error: "YouTube : titre de 2 à 100 caractères." };
      out.title = t || null;
    }
    const vis = pick(r, "visibility", "type");
    if (vis !== undefined) {
      if (!["public", "unlisted", "private"].includes(String(vis))) return { error: "YouTube : visibilité public, unlisted ou private." };
      out.visibility = vis as YouTubeOptions["visibility"];
    }
    return out as unknown as Record<string, unknown>;
  }
  return { ...before };
}

export const tiktokOptionsOf = (raw: unknown): TikTokOptions => ({ ...DEFAULT_TIKTOK_OPTIONS, ...((raw && typeof raw === "object" ? raw : {}) as Partial<TikTokOptions>) });

/**
 * Découpage d'un envoi FILE_UPLOAD (guide « Media Transfer » de TikTok) :
 * morceaux de 5 à 64 Mo envoyés dans l'ordre, nombre de morceaux = taille /
 * morceau arrondi à l'entier inférieur (le dernier absorbe le reste, jusqu'à
 * 128 Mo) ; sous 5 Mo (ou sous la taille d'un morceau) : un seul envoi.
 */
export const TIKTOK_CHUNK_BYTES = 10 * 1024 * 1024;
export const TIKTOK_MIN_CHUNK = 5 * 1024 * 1024;

export interface ChunkPlan {
  videoSize: number;
  chunkSize: number;
  totalChunkCount: number;
  /** [premier octet, dernier octet] inclus, pour Content-Range. */
  ranges: [number, number][];
}

export function chunkPlan(size: number, chunk = TIKTOK_CHUNK_BYTES): ChunkPlan {
  if (!Number.isInteger(size) || size <= 0) throw new Error("taille de vidéo invalide");
  const count = size < TIKTOK_MIN_CHUNK || size < chunk ? 1 : Math.floor(size / chunk);
  if (count > 1000) throw new Error("vidéo trop volumineuse (1000 morceaux au plus)");
  const chunkSize = count === 1 ? size : chunk;
  const ranges: [number, number][] = [];
  for (let i = 0; i < count; i++) {
    const start = i * chunkSize;
    ranges.push([start, i === count - 1 ? size - 1 : start + chunkSize - 1]);
  }
  return { videoSize: size, chunkSize, totalChunkCount: count, ranges };
}

export const contentRange = ([start, end]: [number, number], total: number) => `bytes ${start}-${end}/${total}`;

/* ── Postiz ───────────────────────────────────────────────────────────── */

export const POSTIZ_CLOUD_URL = "https://api.postiz.com/public/v1";
export const POSTIZ_CLOUD_APP = "https://platform.postiz.com";

/**
 * URL de l'API Postiz (cloud, ou instance auto-hébergée
 * « https://<domaine>/api/public/v1 ») : https, sans identifiants ni
 * paramètres, jamais une adresse locale ou privée (la clé API y est envoyée).
 */
export function normalizePostizUrl(raw: unknown): string | { error: string } {
  if (raw === undefined || raw === null || (typeof raw === "string" && !raw.trim())) return POSTIZ_CLOUD_URL;
  if (typeof raw !== "string") return { error: "URL Postiz invalide." };
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return { error: "URL Postiz invalide." };
  }
  const host = url.hostname.toLowerCase();
  const privateHost = host === "localhost" || host.endsWith(".local") || host.endsWith(".internal") || !host.includes(".")
    || /^(127|10|0)\./.test(host) || /^192\.168\./.test(host) || /^172\.(1[6-9]|2\d|3[01])\./.test(host) || /^169\.254\./.test(host) || host.startsWith("[");
  if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash || privateHost || raw.length > 300) {
    return { error: "URL Postiz : adresse https publique attendue (ex. https://api.postiz.com/public/v1)." };
  }
  return `${url.origin}${url.pathname.replace(/\/+$/, "")}`;
}

/** Interface web de Postiz (bouton « Ouvrir Postiz ») à partir de l'URL de l'API. */
export function postizAppUrl(apiUrl: string): string {
  if (apiUrl === POSTIZ_CLOUD_URL) return POSTIZ_CLOUD_APP;
  try {
    return new URL(apiUrl).origin;
  } catch {
    return POSTIZ_CLOUD_APP;
  }
}

/** Fournisseur Postiz (`identifier` d'une intégration) → réseau du module, ou null (non géré). */
export function networkOfPostiz(identifier: unknown): Network | null {
  const map: Record<string, Network> = {
    facebook: "facebook",
    instagram: "instagram",
    "instagram-standalone": "instagram",
    tiktok: "tiktok",
    youtube: "youtube",
    linkedin: "linkedin",
    "linkedin-page": "linkedin",
    x: "x",
  };
  return map[String(identifier ?? "")] ?? null;
}

export const isPostizId = (v: unknown): v is string => typeof v === "string" && /^[A-Za-z0-9_-]{1,100}$/.test(v);

/**
 * Réglages Postiz (`settings`, avec `__type`) d'une cible. TikTok : les choix
 * de l'éditeur, traduits (comment / duet / stitch = « autoriser ») ;
 * `content_posting_method` UPLOAD (boîte de réception de l'app) ou
 * DIRECT_POST selon le mode TikTok des réglages.
 */
export function postizSettings(
  identifier: string,
  ctx: { postTitle: string; options: Record<string, unknown>; link: string | null; hasMedia: boolean; tiktokMode: TikTokMode },
): Record<string, unknown> {
  switch (identifier) {
    case "facebook":
      return { __type: "facebook", ...(ctx.link && !ctx.hasMedia ? { url: ctx.link } : {}) };
    case "instagram":
    case "instagram-standalone":
      return { __type: identifier, post_type: "post" };
    case "tiktok": {
      const o = tiktokOptionsOf(ctx.options);
      return {
        __type: "tiktok",
        // Postiz exige une valeur même en UPLOAD (TikTok l'ignore alors).
        privacy_level: o.privacyLevel ?? "SELF_ONLY",
        duet: !o.disableDuet,
        stitch: !o.disableStitch,
        comment: !o.disableComment,
        autoAddMusic: "no",
        brand_content_toggle: o.brandContentToggle,
        brand_organic_toggle: o.brandOrganicToggle,
        video_made_with_ai: o.isAigc,
        content_posting_method: ctx.tiktokMode === "inbox" ? "UPLOAD" : "DIRECT_POST",
      };
    }
    case "youtube": {
      const o: YouTubeOptions = { title: null, visibility: "public", ...(ctx.options as Partial<YouTubeOptions>) };
      const title = String(o.title || ctx.postTitle || "Vidéo").replace(/\s+/g, " ").trim().slice(0, 100).padEnd(2, ".");
      return { __type: "youtube", title, type: o.visibility, selfDeclaredMadeForKids: "no", tags: [] };
    }
    case "linkedin":
    case "linkedin-page":
      return { __type: identifier, post_as_images_carousel: false };
    case "x":
      return { __type: "x", who_can_reply_post: "everyone" };
    default:
      return { __type: identifier };
  }
}

export type MetricColumn = "impressions" | "reach" | "likes" | "comments" | "shares" | "saves" | "clicks";

/** Libellé de métrique Postiz (analytics) → colonne de social_metrics, ou null. */
export function metricOfPostizLabel(label: unknown): MetricColumn | null {
  const l = String(label ?? "").toLowerCase();
  if (/impression|view|vue/.test(l)) return "impressions";
  if (/reach|portée/.test(l)) return "reach";
  if (/like|reaction|j'aime/.test(l)) return "likes";
  if (/comment/.test(l)) return "comments";
  if (/share|partage|repost|retweet/.test(l)) return "shares";
  if (/save|enregistr|bookmark/.test(l)) return "saves";
  if (/click|clic/.test(l)) return "clicks";
  return null;
}

/**
 * Suivi d'un envoi accepté (statut chez TikTok ou Postiz) : délai avant le
 * prochain contrôle, croissant avec l'ancienneté (30 s → 15 min).
 */
export function followDelay(elapsedMs: number): number {
  return Math.min(15 * 60_000, Math.max(30_000, Math.round(elapsedMs / 3)));
}

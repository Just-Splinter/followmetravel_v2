// Dashboard → Réseaux → IA : fonctions pures de « Créer avec l'IA » (demande,
// résultat, report dans l'éditeur) et de l'« Agent Réseaux » (exécutions,
// brouillons proposés, réglage hebdomadaire). Testées dans socialAi.test.js —
// aucun appel réseau ici. Routes : POST /v1/social/ai/compose,
// /v1/social/agent/runs (api/src/social/*ai*).
import { DAYS, NETWORK_KEYS, addDays, casaDayKey, casaToUtc, isTime, networkOf, normalizePlan, utcToCasa, weekdayOf } from "./socialFormat";

/* ─── Demande ───────────────────────────────────────────────────────────── */

export const AI_SOURCES = [
  { key: "package", label: "Voyage" },
  { key: "destination", label: "Destination" },
  { key: "omra", label: "Omra" },
  { key: "free", label: "Texte libre" },
];

export const AI_GOALS = [
  { key: "nouveau_depart", label: "Nouveau départ" },
  { key: "dernieres_places", label: "Dernières places" },
  { key: "inspiration", label: "Inspiration" },
  { key: "omra", label: "Omra" },
  { key: "offre", label: "Offre" },
  { key: "libre", label: "Libre" },
];

export const AI_TONES = [
  { key: "chaleureux", label: "Chaleureux" },
  { key: "premium", label: "Premium" },
  { key: "dynamique", label: "Dynamique" },
  { key: "informatif", label: "Informatif" },
];

/** Langues des légendes : bilingue = français puis arabe dans la même légende. */
export const AI_LANGUAGES = [
  { key: "fr", label: "Français", value: ["fr"] },
  { key: "ar", label: "Arabe", value: ["ar"] },
  { key: "fr-ar", label: "Français + arabe", value: ["fr", "ar"] },
];
export const languagesKey = (langs) => {
  const l = Array.isArray(langs) ? langs : [];
  return l.includes("fr") && l.includes("ar") ? "fr-ar" : l.includes("ar") ? "ar" : "fr";
};

/** Objectif conseillé selon la source (modifiable). */
export function defaultGoal(type) {
  return type === "omra" ? "omra" : type === "package" ? "nouveau_depart" : type === "destination" ? "inspiration" : "libre";
}

/** Demande initiale : réseaux du post (ou ceux activés), langues du plan du 1er réseau. */
export function initialCompose({ networks = [], enabled = [], plans = {} } = {}) {
  const nets = (networks.length ? networks : enabled).filter((n) => NETWORK_KEYS.includes(n));
  const langs = normalizePlan(plans?.[nets[0]]).languages;
  return {
    source: { type: "package", id: "", linkUrl: "", brief: "" },
    departureDate: "",
    goal: "nouveau_depart",
    tone: "chaleureux",
    languages: langs.length ? [...langs].sort() : ["fr"],
    networks: nets,
  };
}

/** Erreurs bloquantes avant « Générer ». */
export function composeErrors(form) {
  const e = [];
  const s = form?.source || {};
  if (!AI_SOURCES.some((x) => x.key === s.type)) e.push("Choisissez une source.");
  else if ((s.type === "package" || s.type === "destination") && !s.id) e.push(s.type === "package" ? "Choisissez un voyage du catalogue." : "Choisissez une destination.");
  else if (s.type === "free" && !s.linkUrl && String(s.brief || "").trim().length < 10) e.push("Décrivez le sujet du post en quelques mots (10 caractères au moins).");
  if (String(s.brief || "").length > 1000) e.push("Description : 1 000 caractères au plus.");
  if (!(form?.networks || []).length) e.push("Choisissez au moins un réseau.");
  if (!(form?.languages || []).length) e.push("Choisissez la langue des légendes.");
  return e;
}

/** Corps de POST /v1/social/ai/compose (champs vides omis). */
export function composePayload(form) {
  const s = form?.source || {};
  const source = { type: s.type };
  if (s.id && s.type !== "free") source.id = String(s.id);
  if (s.linkUrl) source.linkUrl = s.linkUrl;
  if (String(s.brief || "").trim()) source.brief = String(s.brief).trim();
  return {
    source,
    goal: form?.goal || defaultGoal(s.type),
    tone: form?.tone || "chaleureux",
    languages: [...(form?.languages || ["fr"])],
    networks: [...(form?.networks || [])],
    ...(s.type === "package" && form?.departureDate ? { departureDate: form.departureDate } : {}),
  };
}

/** Minuscules sans accents (recherche dans le catalogue). */
const fold = (s) => String(s || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");

/** Options de source filtrées par la recherche (titre, sous-titre), `limit` au plus. */
export function filterSources(options, q, limit = 30) {
  const words = fold(q).split(/\s+/).filter(Boolean);
  const list = (options || []).filter((o) => {
    const hay = fold(`${o.label} ${o.sub || ""}`);
    return words.every((w) => hay.includes(w));
  });
  return list.slice(0, limit);
}

/* ─── Résultat ──────────────────────────────────────────────────────────── */

const str = (v) => (typeof v === "string" ? v : v === null || v === undefined ? "" : String(v));
const arr = (v) => (Array.isArray(v) ? v : []);

/** Hashtag propre : « #Bali » (espaces et ponctuation retirés), "" si vide. */
export function cleanTag(tag) {
  const t = str(tag).trim().replace(/^#+/, "").replace(/[^\p{L}\p{N}_]+/gu, "");
  return t ? `#${t}` : "";
}

/**
 * Bloc de hashtags en fin de légende détaché du texte (les puces du panneau le
 * remplacent) : « Texte…\n\n#Bali #Voyage » → { text: "Texte…", tags: ["#Bali", "#Voyage"] }.
 */
export function splitTrailingHashtags(text) {
  const s = str(text).replace(/\s+$/, "");
  const m = /(?:^|\n)((?:#[\p{L}\p{N}_]+[ \t]*)+)$/u.exec(s);
  if (!m) return { text: s, tags: [] };
  return { text: s.slice(0, m.index).replace(/\s+$/, ""), tags: m[1].trim().split(/\s+/).map(cleanTag).filter(Boolean) };
}

/**
 * Légende finale d'un réseau : texte (avec sa ligne {lien}) puis hashtags en
 * dernier paragraphe, comme l'API l'assemble (social.ai.ts → assembleFinal) ;
 * ceux déjà dans le texte ne sont pas répétés.
 */
export function joinCaption(text, tags) {
  const t = str(text).replace(/\s+$/, "");
  const has = new Set((t.match(/#[\p{L}\p{N}_]+/gu) || []).map((x) => x.toLowerCase()));
  const extra = [...new Set(arr(tags).map(cleanTag).filter(Boolean))].filter((x) => !has.has(x.toLowerCase()));
  if (!extra.length) return t;
  return t ? `${t}\n\n${extra.join(" ")}` : extra.join(" ");
}

/** Faits du catalogue utilisés par l'IA : [{ label, value, source }]. */
function normalizeFacts(raw) {
  return arr(raw)
    .map((f) => (f && typeof f === "object" ? { label: str(f.label || f.key).trim(), value: str(f.value).trim(), source: str(f.source).trim() } : null))
    .filter((f) => f && (f.label || f.value));
}

/**
 * Réponse de POST /v1/social/ai/compose normalisée. Par réseau : `text`
 * (légende `final` sans le bloc de hashtags de fin), `fr`, `ar`, `tags`
 * (hashtags proposés + ceux détachés de la légende).
 */
export function normalizeCompose(raw, { networks = [] } = {}) {
  const r = raw && typeof raw === "object" ? raw : {};
  const caps = r.captions && typeof r.captions === "object" ? r.captions : {};
  const tagsIn = r.hashtags && typeof r.hashtags === "object" && !Array.isArray(r.hashtags) ? r.hashtags : {};
  const commonTags = Array.isArray(r.hashtags) ? r.hashtags : [];
  const keys = [...new Set([...networks.filter((n) => caps[n] !== undefined), ...Object.keys(caps)])].filter((n) => NETWORK_KEYS.includes(n));
  const byNetwork = {};
  for (const n of keys) {
    const c = caps[n];
    const o = typeof c === "string" ? { final: c } : c && typeof c === "object" ? c : {};
    const fr = str(o.fr);
    const ar = str(o.ar);
    const final = str(o.final) || [fr, ar].filter(Boolean).join("\n\n");
    const split = splitTrailingHashtags(final);
    const tags = [...new Set([...arr(tagsIn[n] ?? commonTags).map(cleanTag), ...split.tags].filter(Boolean))];
    byNetwork[n] = { text: split.text, fr, ar, tags };
  }
  const video = r.video && typeof r.video === "object" ? r.video : {};
  return {
    title: str(r.title).trim().slice(0, 160),
    linkUrl: /^https?:\/\//.test(str(r.linkUrl)) ? str(r.linkUrl) : "",
    networks: keys,
    captions: byNetwork,
    media: [...new Set(arr(r.media).map((m) => (typeof m === "string" ? m : m?.url)).filter((u) => typeof u === "string" && /^https?:\/\//.test(u)))].slice(0, 10),
    suggestedScheduledAt: str(r.suggestedScheduledAt || r.suggested_scheduled_at) || null,
    video: { suggested: !!video.suggested, prefill: video.prefill && typeof video.prefill === "object" ? video.prefill : null },
    facts: normalizeFacts(r.facts),
    /** Modèle utilisé (Paramètres → Intégrations → Modèles IA) et nombre d'essais (légende régénérée si un chiffre n'est pas dans les faits). */
    ai: r.ai && typeof r.ai === "object" ? { provider: str(r.ai.provider), model: str(r.ai.model), attempts: Number(r.ai.attempts) || 0 } : null,
    warnings: arr(r.warnings).map((w) => (typeof w === "string" ? w : w?.message)).filter((w) => typeof w === "string" && w.trim()),
  };
}

/**
 * Report du résultat dans le formulaire de l'éditeur : titre (si vide ou
 * `overwrite`), lien, médias cochés, légende commune = 1er réseau, légendes
 * personnalisées des autres réseaux, date du créneau suggéré si `useSlot`.
 * `edits` : { [réseau]: { text, tags } } modifiés dans le panneau.
 */
export function applyCompose(form, result, { edits = {}, media = null, useSlot = true, overwrite = true } = {}) {
  const nets = result.networks.length ? result.networks : form.networks;
  const finals = Object.fromEntries(nets.map((n) => {
    const e = edits[n] || result.captions[n] || { text: "", tags: [] };
    return [n, joinCaption(e.text, e.tags)];
  }));
  const common = finals[nets[0]] ?? "";
  const captions = {};
  for (const n of nets.slice(1)) if (finals[n] !== common) captions[n] = finals[n];
  const formats = { ...form.formats };
  for (const n of nets) if (!formats[n] || !networkOf(n).formats.includes(formats[n])) formats[n] = networkOf(n).formats[0];
  const when = useSlot && result.suggestedScheduledAt ? utcToCasa(result.suggestedScheduledAt) : null;
  const picked = media ?? result.media;
  return {
    ...form,
    title: overwrite || !String(form.title || "").trim() ? result.title || form.title : form.title,
    linkUrl: result.linkUrl || form.linkUrl,
    networks: nets,
    media: picked.length ? [...picked].slice(0, 10) : form.media,
    caption: common,
    captions,
    formats,
    ...(when?.date ? { date: when.date, time: when.time } : {}),
  };
}

/* ─── Agent Réseaux : exécutions ────────────────────────────────────────── */

/** Étapes d'une exécution (champ `step` de l'API ; synonymes acceptés). */
export const AGENT_STEPS = [
  { key: "topics", label: "Sélection des sujets", aliases: ["topics", "select", "selection", "subjects", "research"] },
  { key: "writing", label: "Rédaction des légendes", aliases: ["writing", "compose", "drafting", "write", "captions"] },
  { key: "drafts", label: "Création des brouillons", aliases: ["drafts", "create", "posts", "saving"] },
  { key: "done", label: "Terminée", aliases: ["done", "finished"] },
];

/** Index de l'étape (0…3), -1 si inconnue. */
export function agentStepIndex(step) {
  const s = str(step).toLowerCase();
  return AGENT_STEPS.findIndex((x) => x.aliases.includes(s));
}

/** Exécution de l'agent normalisée (GET /v1/social/agent/runs[/:id]). */
export function normalizeAgentRun(raw) {
  const r = raw && typeof raw === "object" ? raw : {};
  const status = ["running", "done", "failed", "queued"].includes(r.status) ? r.status : r.status === "completed" ? "done" : str(r.status) || "running";
  const p = r.progress && typeof r.progress === "object" ? r.progress : null;
  const sum = r.summary && typeof r.summary === "object" ? r.summary : {};
  const errors = [...arr(r.errors), ...(r.error ? [r.error] : [])].map((e) => (typeof e === "string" ? e : e?.message || e?.error || "")).filter(Boolean);
  // API : summary.posts = [{ postId, title, networks, scheduledAt, rationale }].
  const postIds = arr(r.postIds ?? sum.posts ?? sum.postIds).map((x) => (typeof x === "string" ? x : x?.postId || x?.id)).filter(Boolean);
  const created = Number(sum.created ?? sum.count ?? r.created) || postIds.length;
  return {
    id: str(r.id || r.$id),
    status,
    step: str(r.step) || (status === "done" ? "done" : "topics"),
    progress: p ? { done: Number(p.done) || 0, total: Number(p.total) || 0 } : null,
    percent: Number.isFinite(Number(r.percent)) ? Math.max(0, Math.min(100, Number(r.percent))) : null,
    summary: { created, topics: arr(sum.topics).map((t) => (typeof t === "string" ? t : t?.title || t?.label || "")).filter(Boolean), text: str(typeof r.summary === "string" ? r.summary : sum.text || sum.message) },
    postIds,
    errors,
    /** « auto » : lancement hebdomadaire (API : kind = "weekly") ; sinon « manual ». */
    trigger: ["weekly", "auto"].includes(str(r.kind || r.trigger)) ? "auto" : "manual",
    startedAt: r.startedAt || r.started_at || r.createdAt || null,
    finishedAt: r.finishedAt || r.finished_at || null,
    /** Nom de la personne (createdBy est un identifiant). */
    createdBy: str(r.createdByName || r.created_by_name),
  };
}
export const normalizeAgentRuns = (raw) => (Array.isArray(raw) ? raw : arr(raw?.runs ?? raw?.items)).map(normalizeAgentRun);

export const isRunActive = (run) => run?.status === "running" || run?.status === "queued";

/** Avancement global en % (étapes + progression de l'étape en cours). */
export function agentPercent(run) {
  if (!run) return 0;
  if (run.status === "done") return 100;
  if (run.percent !== null && run.percent !== undefined) return run.percent;
  const i = Math.max(0, agentStepIndex(run.step));
  const within = run.progress?.total ? run.progress.done / run.progress.total : 0;
  return Math.round(Math.min(99, ((Math.min(i, 2) + within) / 3) * 100));
}

/** Libellé de l'étape en cours (« Rédaction des légendes (2/5) »). */
export function agentStepLabel(run) {
  if (!run) return "";
  if (run.status === "failed") return "Échec de la proposition";
  if (run.status === "queued") return "En attente";
  const s = AGENT_STEPS[agentStepIndex(run.step)];
  const label = s?.label || run.step;
  return isRunActive(run) && run.progress?.total ? `${label} (${run.progress.done}/${run.progress.total})` : label;
}

/** Post proposé par l'agent (source « agent:<runId> »). */
export const isAgentPost = (post) => /^agent(:|$)/.test(str(post?.source));
export const agentRunOf = (post) => (isAgentPost(post) ? str(post.source).split(":")[1] || "" : "");

/* ─── Agent Réseaux : réglage hebdomadaire ──────────────────────────────── */

/** Défauts de l'API (social.ai.ts → DEFAULT_AGENT_SETTING) : désactivé, dimanche 18:00. */
export const DEFAULT_AGENT_SETTINGS = { autoWeekly: false, day: 7, hour: "18:00" };

/** Réglage `socialAgent` des réglages du module ; `supported` : clé présente (API à jour). */
export function normalizeAgentSettings(settingsRaw) {
  const s = settingsRaw && typeof settingsRaw === "object" ? settingsRaw : {};
  const a = s.socialAgent && typeof s.socialAgent === "object" ? s.socialAgent : null;
  const day = Math.round(Number(a?.day));
  return {
    supported: !!a,
    autoWeekly: !!a?.autoWeekly,
    day: day >= 1 && day <= 7 ? day : DEFAULT_AGENT_SETTINGS.day,
    hour: isTime(a?.hour) ? a.hour : DEFAULT_AGENT_SETTINGS.hour,
  };
}

export function agentSettingsErrors(a) {
  const e = [];
  if (!(a.day >= 1 && a.day <= 7)) e.push("Choisissez le jour.");
  if (!isTime(a.hour)) e.push("Heure invalide (HH:MM).");
  return e;
}

export const agentSettingsPayload = (a) => ({ socialAgent: { autoWeekly: !!a.autoWeekly, day: Number(a.day), hour: a.hour } });

/** Prochain lancement automatique (ISO UTC), heure du Maroc ; null si désactivé. */
export function nextAgentRun(a, now = new Date()) {
  if (!a?.autoWeekly || !isTime(a.hour)) return null;
  const today = casaDayKey(now);
  for (let i = 0; i <= 7; i++) {
    const key = addDays(today, i);
    if (weekdayOf(key) !== Number(a.day)) continue;
    const iso = casaToUtc(key, a.hour);
    if (iso && new Date(iso).getTime() > new Date(now).getTime()) return iso;
  }
  return null;
}

export const dayName = (n) => DAYS.find((d) => d.n === Number(n))?.label || "";

/**
 * Volume d'une semaine selon le plan : `publications` = somme des posts par
 * semaine des réseaux activés ; `posts` = posts multi-réseaux (le rythme du
 * réseau le plus actif, les autres réseaux étant regroupés dessus).
 */
export const MAX_AGENT_POSTS = 14;
export function agentWeeklyVolume(plans) {
  const on = NETWORK_KEYS.map((n) => [n, normalizePlan(plans?.[n])]).filter(([, p]) => p.enabled && p.postsPerWeek > 0);
  const posts = Math.min(MAX_AGENT_POSTS, on.reduce((m, [, p]) => Math.max(m, p.postsPerWeek), 0));
  return {
    networks: on.map(([n]) => n),
    publications: on.reduce((s, [, p]) => s + Math.min(p.postsPerWeek, posts), 0),
    posts,
  };
}

/* ─── Erreurs ───────────────────────────────────────────────────────────── */

export const AI_SETTINGS_PATH = "/dashboard/settings?rubrique=integrations";

/** Aucun modèle IA utilisable (clé absente) : l'API répond 503 « ai_unavailable » (ou *_not_configured). */
export const isAiNotConfigured = (e) => /ai_unavailable|ai_not_configured|social_ai_unconfigured|no_ai/.test(str(e?.type)) || (e?.code === 503 && /Intégrations/i.test(str(e?.message)));

/** 404 métier de l'API à jour (sujet introuvable, exécution inconnue) : à distinguer de la route absente. */
const KNOWN_404 = ["social_ai_subject_not_found", "social_agent_run_not_found"];
/** L'API en service n'a pas encore les routes IA. */
export const isAiRouteMissing = (e) => e?.code === 404 && !KNOWN_404.includes(str(e?.type));

/** Message lisible d'une erreur de l'IA. */
export function aiErrorText(e, fallback = "Génération impossible : réessayez.") {
  if (isAiRouteMissing(e)) return "Disponible après la mise à jour de l'API.";
  if (isAiNotConfigured(e)) return "Aucun modèle IA n'est configuré : configurez un modèle dans Paramètres → Intégrations → Modèles IA.";
  if (e?.code === 403) return "Action réservée à l'équipe.";
  if (e?.code === 409) return str(e?.message) || "Une proposition est déjà en cours : attendez qu'elle se termine.";
  if (e?.code === 429) return "Trop de demandes : patientez une minute avant de réessayer.";
  return str(e?.message) || fallback;
}

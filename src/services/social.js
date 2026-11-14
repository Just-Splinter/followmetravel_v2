// Dashboard → Réseaux : appels de l'API (routes /v1/social/*, rôles admin +
// agent ; réglages, connexions et validation : admin). Les réponses sont
// normalisées par socialFormat.js (camelCase ou snake_case acceptés).
import { request } from "./api";

const enc = encodeURIComponent;
const BASE = "/v1/social";

/** L'API en service n'a pas encore ces routes. */
export const isUnavailable = (e) => e?.code === 404;
/** Route réservée à l'administrateur. */
export const isForbidden = (e) => e?.code === 403;

// Réglages (admin) : le secret Meta n'est jamais renvoyé.
export const getSocialSettings = () => request("GET", `${BASE}/settings`);
export const saveSocialSettings = (patch) => request("PUT", `${BASE}/settings`, { body: patch });

// Connexion Meta (OAuth) et comptes.
export const getMetaConnectUrl = () => request("GET", `${BASE}/meta/connect`);
export const getMetaPages = () => request("GET", `${BASE}/meta/pages`);
export const selectMetaPage = (pageId) => request("POST", `${BASE}/meta/select`, { body: { pageId } });
export const listSocialAccounts = () => request("GET", `${BASE}/accounts`);
export const disconnectSocialAccount = (id) => request("POST", `${BASE}/accounts/${enc(id)}/disconnect`);

// TikTok (Login Kit + Content Posting API) : connexion, infos du créateur pour l'éditeur.
export const getTiktokConnectUrl = () => request("GET", `${BASE}/tiktok/connect`);
/** Compte publiant, confidentialités permises, interactions interdites, durée max (cache court côté API). */
export const getTiktokCreatorInfo = () => request("GET", `${BASE}/tiktok/creator-info`);

// Postiz (fournisseur facultatif) : comptes connectés dans Postiz, test de la clé.
export const listPostizIntegrations = (refresh = false) => request("GET", `${BASE}/postiz/integrations`, { query: refresh ? { refresh: 1 } : {} });
/** Vérifie la clé enregistrée, ou `{ apiKey, baseUrl }` saisis avant enregistrement → { ok, integrations, message }. */
export const testPostiz = (body) => request("POST", `${BASE}/postiz/test`, body ? { body } : {});

// Posts.
const clean = (q) => Object.fromEntries(Object.entries(q || {}).filter(([, v]) => v !== undefined && v !== null && v !== ""));
export const listSocialPosts = (query) => request("GET", `${BASE}/posts`, { query: clean(query) });
export const getSocialPost = (id) => request("GET", `${BASE}/posts/${enc(id)}`);
export const createSocialPost = (body) => request("POST", `${BASE}/posts`, { body });
export const updateSocialPost = (id, body) => request("PUT", `${BASE}/posts/${enc(id)}`, { body });
export const deleteSocialPost = (id) => request("DELETE", `${BASE}/posts/${enc(id)}`);
export const submitSocialPost = (id) => request("POST", `${BASE}/posts/${enc(id)}/submit`);
export const approveSocialPost = (id) => request("POST", `${BASE}/posts/${enc(id)}/approve`);
export const rejectSocialPost = (id, reason) => request("POST", `${BASE}/posts/${enc(id)}/reject`, { body: { reason } });
export const cancelSocialPost = (id) => request("POST", `${BASE}/posts/${enc(id)}/cancel`);

// Mode manuel.
export const markTargetPublished = (id, externalUrl) => request("POST", `${BASE}/targets/${enc(id)}/mark-published`, { body: { externalUrl } });
export const exportTarget = (id) => request("GET", `${BASE}/targets/${enc(id)}/export`);

// Mesure.
export const getSocialStats = (query) => request("GET", `${BASE}/stats`, { query: clean(query) });

// Vidéos marketing (diaporama rendu par l'API, un rendu à la fois).
export const listSocialVideos = (query) => request("GET", `${BASE}/videos`, { query: clean(query) });
export const getSocialVideo = (id) => request("GET", `${BASE}/videos/${enc(id)}`);
/** → 202 { id } : le rendu est mis en file ; suivre GET /videos/:id. */
export const createSocialVideo = (body) => request("POST", `${BASE}/videos`, { body });
/** Textes et photos proposés depuis le catalogue réel pour la page liée (titre, prix, prochaines dates), en français ou en arabe. */
export const prefillSocialVideo = (linkUrl, language = "fr") => request("POST", `${BASE}/videos/prefill`, { body: { linkUrl, language } });
/** 404 « page non reconnue » du pré-remplissage (route présente) : à distinguer de l'API pas encore à jour. */
export const isUnknownPage = (e) => e?.code === 404 && e?.type === "social_video_prefill_unknown";
export const deleteSocialVideo = (id) => request("DELETE", `${BASE}/videos/${enc(id)}`);

// IA : légendes proposées à partir du catalogue (socialAi.js), et Agent Réseaux (brouillons de la semaine).
/** Légendes par réseau, hashtags, médias, faits du catalogue et créneau suggérés (rien n'est enregistré). */
export const composeSocialPost = (body) => request("POST", `${BASE}/ai/compose`, { body });
/** → 202 { id } : une exécution à la fois ; suivre GET /agent/runs/:id. */
export const startSocialAgentRun = () => request("POST", `${BASE}/agent/runs`);
export const listSocialAgentRuns = () => request("GET", `${BASE}/agent/runs`);
export const getSocialAgentRun = (id) => request("GET", `${BASE}/agent/runs/${enc(id)}`);

/** Message lisible d'une erreur d'API. */
export function socialError(e, fallback = "Action impossible.") {
  if (isUnavailable(e)) return "Disponible après la mise à jour de l'API.";
  if (isForbidden(e)) return "Action réservée à l'administrateur.";
  if (e?.code === 429) return "Trop de tentatives : patientez quelques minutes avant de réessayer.";
  return e?.message || fallback;
}

/** Copie dans le presse-papiers (avec repli pour les navigateurs sans API Clipboard). */
export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    let ok;
    try {
      ok = document.execCommand("copy");
    } catch {
      ok = false;
    }
    ta.remove();
    return ok;
  }
}

/**
 * Télécharge une image ou une vidéo (visuel d'un post manuel, MP4 rendu). Le
 * serveur de médias peut refuser la lecture depuis une autre origine : le
 * fichier s'ouvre alors dans un nouvel onglet (clic droit → Enregistrer).
 */
export async function downloadImage(url, name = "visuel") {
  try {
    const res = await fetch(url, { mode: "cors" });
    if (!res.ok) throw new Error(String(res.status));
    const blob = await res.blob();
    const fromType = /^(image|video)\//.test(blob.type) ? blob.type.split("/")[1] : "";
    const fromUrl = /\.(mp4|jpe?g|png|gif|webp)(\?|#|$)/i.exec(url)?.[1] || "";
    const ext = (fromType || fromUrl || "jpg").toLowerCase().replace("jpeg", "jpg");
    const href = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = href;
    a.download = `${name}.${ext}`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(href), 2000);
    return "downloaded";
  } catch {
    window.open(url, "_blank", "noopener");
    return "opened";
  }
}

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
 * Télécharge une image (visuel d'un post manuel). Le serveur de médias peut
 * refuser la lecture depuis une autre origine : l'image s'ouvre alors dans un
 * nouvel onglet (clic droit → Enregistrer l'image).
 */
export async function downloadImage(url, name = "visuel") {
  try {
    const res = await fetch(url, { mode: "cors" });
    if (!res.ok) throw new Error(String(res.status));
    const blob = await res.blob();
    const ext = (blob.type.split("/")[1] || "jpg").replace("jpeg", "jpg");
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

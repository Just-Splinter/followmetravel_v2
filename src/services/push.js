// Notifications push du dashboard : appels à l'API (/v1/push) et au
// navigateur (service worker public/sw.js, PushManager). La demande
// d'autorisation n'est faite qu'au clic sur « Activer sur cet appareil ».
import { API_URL, request } from "./api";
import { keyToBytes, pushEnvironment, sameKey } from "./pushFormat";

const BASE = "/v1/push";
/** L'URL de l'API est passée au service worker (renouvellement, ping de clic). */
const SW_URL = `/sw.js?api=${encodeURIComponent(API_URL)}`;

/* ── API ─────────────────────────────────────────────────────────────── */

export const getPublicKey = () => request("GET", `${BASE}/public-key`).then((r) => r?.publicKey || "");
export const listDevices = () => request("GET", `${BASE}/subscriptions`).then((r) => (Array.isArray(r?.devices) ? r.devices : []));
export const removeDevice = (id) => request("DELETE", `${BASE}/subscriptions/${encodeURIComponent(id)}`);
export const getPrefs = () => request("GET", `${BASE}/prefs`).then((r) => (Array.isArray(r?.events) ? r.events : []));
export const savePrefs = (body) => request("PUT", `${BASE}/prefs`, { body }).then((r) => (Array.isArray(r?.events) ? r.events : []));
export const sendTest = () => request("POST", `${BASE}/test`);
export const getPushSettings = () => request("GET", `${BASE}/admin/settings`);
export const savePushSubject = (subject) => request("PUT", `${BASE}/admin/settings`, { body: { subject } });
export const regenerateKeys = () => request("POST", `${BASE}/admin/keys/regenerate`, { body: { confirm: true } });

/* ── Navigateur ──────────────────────────────────────────────────────── */

/** État des notifications sur cet appareil (voir pushEnvironment). */
export function currentEnvironment() {
  if (typeof window === "undefined") return "unsupported";
  const nav = window.navigator || {};
  return pushEnvironment({
    secure: window.isSecureContext !== false,
    hasServiceWorker: "serviceWorker" in nav,
    hasPushManager: "PushManager" in window,
    hasNotification: "Notification" in window,
    permission: "Notification" in window ? window.Notification.permission : "default",
    ua: nav.userAgent || "",
    maxTouchPoints: nav.maxTouchPoints || 0,
    standalone: window.matchMedia?.("(display-mode: standalone)").matches || nav.standalone === true,
  });
}

/** Service worker déjà enregistré (sans en enregistrer un nouveau). */
async function existingRegistration() {
  if (!("serviceWorker" in navigator)) return null;
  return (await navigator.serviceWorker.getRegistration("/")) || null;
}

async function registration() {
  const reg = (await existingRegistration()) || (await navigator.serviceWorker.register(SW_URL, { scope: "/" }));
  await navigator.serviceWorker.ready;
  return reg;
}

/** Abonnement push de ce navigateur, s'il existe. */
export async function currentSubscription() {
  const reg = await existingRegistration().catch(() => null);
  return reg ? reg.pushManager.getSubscription().catch(() => null) : null;
}

/** Empreinte de l'endpoint (même calcul que l'API) : reconnaît « cet appareil » dans la liste. */
export async function endpointHash(endpoint) {
  if (!endpoint || !globalThis.crypto?.subtle) return "";
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(endpoint));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("").slice(0, 16);
}

/**
 * « Activer sur cet appareil » : autorisation du navigateur (au clic
 * seulement), service worker, abonnement avec la clé VAPID de l'API, puis
 * enregistrement côté API. Renvoie l'appareil enregistré. `body` : audience
 * (staff par défaut ; public pour le site : consent, consentText, interests,
 * marketing, lang).
 */
export async function enableOnThisDevice(body = { audience: "staff", lang: "fr" }) {
  const publicKey = await getPublicKey();
  if (!publicKey) throw new Error("Clé de notification indisponible.");
  const permission = await Notification.requestPermission();
  if (permission !== "granted") {
    const err = new Error(permission === "denied" ? "Notifications bloquées par le navigateur." : "Autorisation non accordée.");
    err.name = "NotAllowedError";
    throw err;
  }
  const reg = await registration();
  let sub = await reg.pushManager.getSubscription();
  // Abonnement fait avec d'anciennes clés (régénérées) : on le refait.
  if (sub && !sameKey(sub.options?.applicationServerKey, publicKey)) {
    await sub.unsubscribe().catch(() => {});
    sub = null;
  }
  if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyToBytes(publicKey) });
  return request("POST", `${BASE}/subscriptions`, { body: { ...body, subscription: sub.toJSON() } });
}

/** Désactive sur cet appareil : désabonnement du navigateur et suppression côté API. */
export async function disableOnThisDevice() {
  const sub = await currentSubscription();
  if (!sub) return;
  await request("DELETE", `${BASE}/subscriptions`, { body: { endpoint: sub.endpoint } }).catch(() => {});
  await sub.unsubscribe().catch(() => {});
}

/**
 * À l'ouverture du dashboard, sans jamais demander d'autorisation : si ce
 * navigateur est déjà autorisé et abonné, l'abonnement est remis à jour
 * côté API (nouvelle clé après régénération, endpoint renouvelé).
 */
export async function syncThisDevice() {
  try {
    if (currentEnvironment() !== "granted") return;
    const reg = await existingRegistration();
    if (!reg) return;
    let sub = await reg.pushManager.getSubscription();
    if (!sub) return;
    const publicKey = await getPublicKey();
    if (!publicKey) return;
    if (!sameKey(sub.options?.applicationServerKey, publicKey)) {
      await sub.unsubscribe().catch(() => {});
      sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyToBytes(publicKey) });
    }
    await request("POST", `${BASE}/subscriptions`, { body: { subscription: sub.toJSON(), audience: "staff", lang: "fr" } });
  } catch {
    // API pas encore à jour, hors ligne… : rien à faire, on réessaiera.
  }
}

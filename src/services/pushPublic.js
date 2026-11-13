// Notifications push du site public (visiteurs et clients) : abonnement
// aux offres et départs depuis un encart (jamais à l'arrivée sur une page),
// gestion de ce navigateur, désinscription en un clic, notifications de
// service dans l'espace client. Logique pure dans pushOffer.js.
import { request } from "./api";
import { currentEnvironment, currentSubscription, enableOnThisDevice } from "./push";
import { rememberInterests } from "./pushOffer";

const BASE = "/v1/push";

export { currentEnvironment };

/**
 * Abonnement de ce navigateur (au clic) : offres sur les centres d'intérêt
 * donnés, et/ou service si le visiteur est connecté (l'API rattache le compte).
 * @param {{ interests?: { destinations?: string[], omra?: boolean }, marketing?: boolean, lang: string, consentText: string }} o
 */
export async function subscribeHere({ interests = {}, marketing = true, lang = "fr", consentText = "" }) {
  const device = await enableOnThisDevice({ audience: "public", consent: true, consentText, interests, marketing, lang });
  if (marketing) rememberInterests(interests);
  return device;
}

/** Ce navigateur côté API (null : pas d'abonnement push dans ce navigateur). */
export async function lookupHere() {
  const sub = await currentSubscription();
  if (!sub) return null;
  const r = await request("POST", `${BASE}/subscriptions/lookup`, { body: { endpoint: sub.endpoint } });
  if (r?.marketing) rememberInterests(r.interests, { replace: true });
  return r;
}

/** Offres reçues par ce navigateur (remplace les centres d'intérêt). */
export async function updateOffersHere({ marketing, interests, lang }) {
  const sub = await currentSubscription();
  if (!sub) return { subscribed: false, marketing: false };
  const r = await request("PUT", `${BASE}/subscriptions/marketing`, { body: { endpoint: sub.endpoint, marketing, interests, lang } });
  rememberInterests(marketing ? interests : {}, { replace: true });
  // Plus d'abonnement côté API : le navigateur arrête aussi de recevoir.
  if (r && r.subscribed === false) await sub.unsubscribe().catch(() => {});
  return r;
}

/** Bouton « Se désabonner » d'une notification : /notifications?unsub=<id>.<jeton>. */
export function unsubscribeOneClick(param) {
  const [s, t] = String(param || "").split(".");
  return request("POST", `${BASE}/unsubscribe`, { body: { s, t } }).then((r) => {
    rememberInterests({}, { replace: true });
    return r;
  });
}

/* ── Espace client ───────────────────────────────────────────────────── */

export const getClientPrefs = (lang) => request("GET", `${BASE}/prefs`, { query: { lang } }).then((r) => (Array.isArray(r?.events) ? r.events : []));
export const saveClientPrefs = (prefs, lang) => request("PUT", `${BASE}/prefs`, { body: { prefs }, query: { lang } }).then((r) => (Array.isArray(r?.events) ? r.events : []));
export const listClientDevices = () => request("GET", `${BASE}/subscriptions`).then((r) => (Array.isArray(r?.devices) ? r.devices : []));
export const removeClientDevice = (id) => request("DELETE", `${BASE}/subscriptions/${encodeURIComponent(id)}`);

// Chat du site (« FollowmeAgent ») et bouton WhatsApp — logique pure et
// appels de l'API publique /v1/chat/* (api/src/chat/webchat.controller.ts).
// Les fonctions pures sont testées dans chatPublic.test.js ; ce module est
// importé par le lanceur (bundle d'entrée) : il doit rester minuscule.
import { API_URL, request } from "./api";

/** Même alphabet que l'API (REF_ALPHABET) : sans 0/O, 1/I/L. */
export const REF_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
export const REF_LENGTH = 6;

/** Code court [ref:XXXXXX] du message WhatsApp pré-rempli. `rand` : remplacé dans les tests. */
export function refCode(rand = Math.random) {
  let out = "";
  for (let i = 0; i < REF_LENGTH; i++) out += REF_ALPHABET[Math.floor(rand() * REF_ALPHABET.length) % REF_ALPHABET.length];
  return out;
}

export const isRefCode = (v) => typeof v === "string" && v.length === REF_LENGTH && [...v].every((c) => REF_ALPHABET.includes(c));

/** Message pré-rempli du bouton WhatsApp : voyage consulté (départ, voyageurs) + code de contexte. */
export function prefilledText({ packageTitle, departure, pax, code } = {}) {
  const parts = ["Bonjour Follow Me Travel,"];
  if (packageTitle) {
    parts.push(`je suis intéressé(e) par « ${packageTitle} »${departure ? `, départ du ${departure}` : ""}${pax ? `, ${pax} voyageur(s)` : ""}.`);
  } else {
    parts.push("je souhaite des informations sur vos voyages.");
  }
  if (code) parts.push(`[ref:${code}]`);
  return parts.join(" ");
}

/** Intervalle de sondage : court quand une réponse est attendue, plus long sinon, aucun si le chat est fermé ou l'onglet caché. */
export function pollInterval({ open, hidden, waiting, typing }) {
  if (!open || hidden) return null;
  return waiting || typing ? 2500 : 8000;
}

/** Fusionne des messages par id, dans l'ordre chronologique (les doublons du sondage sont ignorés). */
export function mergeMessages(current, incoming) {
  const byId = new Map((current || []).map((m) => [m.id, m]));
  for (const m of incoming || []) if (m && m.id) byId.set(m.id, { ...byId.get(m.id), ...m });
  return [...byId.values()].sort((a, b) => String(a.at).localeCompare(String(b.at)) || String(a.id).localeCompare(String(b.id)));
}

/** Le visiteur attend une réponse : son dernier message est le plus récent du fil. */
export function awaitingReply(messages) {
  const list = messages || [];
  return list.length > 0 && list[list.length - 1].from === "visitor";
}

/** Texte à écrire de droite à gauche (arabe) — pour l'attribut dir d'une bulle. */
export const isRtlText = (text) => /[֐-ࣿ]/.test(String(text || "").slice(0, 40));

/** Identifiant de message côté navigateur (dédoublonnage d'un double envoi). */
export const clientMsgId = (rand = Math.random) => `m${Date.now().toString(36)}${Math.floor(rand() * 1e9).toString(36)}`.slice(0, 32);

/** Consentements WhatsApp envoyés à l'API (textes exacts des cases affichées, preuve du consentement). */
export function consentPayload({ utility, marketing }, { textUtility, textMarketing }) {
  return { utility: !!utility, marketing: !!marketing, textUtility: utility ? textUtility : "", textMarketing: marketing ? textMarketing : "" };
}

/** Corps `whatsappConsent` d'une réservation / d'un formulaire, avec les libellés affichés (t : traduction du site). */
export const whatsappConsentBody = (t, value) => consentPayload(value || {}, { textUtility: t("wa_consent_utility"), textMarketing: t("wa_consent_marketing") });

/* ── Stockage (navigation privée : tout est facultatif) ──────────────── */

const TOKEN_KEY = "fmt_chat_token";
const CONFIG_KEY = "fmt_chat_config";

export function readToken() {
  try {
    return localStorage.getItem(TOKEN_KEY) || null;
  } catch {
    return null;
  }
}

export function saveToken(token) {
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token);
    else localStorage.removeItem(TOKEN_KEY);
  } catch {
    /* stockage indisponible */
  }
}

/** sessionId analytics (EventsContext) : relie le code [ref:…] à la visite. */
export function analyticsSessionId() {
  try {
    return sessionStorage.getItem("mta_session_id") || null;
  } catch {
    return null;
  }
}

/* ── API ─────────────────────────────────────────────────────────────── */

let configPromise = null;

/** Réglages publics du chat, une fois par onglet (sessionStorage). Erreur → chat fermé. */
export function loadChatConfig() {
  if (configPromise) return configPromise;
  try {
    const cached = sessionStorage.getItem(CONFIG_KEY);
    if (cached) return (configPromise = Promise.resolve(JSON.parse(cached)));
  } catch {
    /* recalcul */
  }
  configPromise = request("GET", "/v1/chat/config")
    .then((c) => {
      try {
        sessionStorage.setItem(CONFIG_KEY, JSON.stringify(c));
      } catch {
        /* idem */
      }
      return c;
    })
    .catch(() => ({ enabled: false }));
  return configPromise;
}

/** Enregistre le code [ref:…] au clic, sans attendre (keepalive : le visiteur quitte souvent la page). */
export function registerRef(ref) {
  try {
    fetch(`${API_URL}/v1/chat/refs`, {
      method: "POST",
      keepalive: true,
      credentials: "include",
      headers: { "Content-Type": "application/json", "X-Fmt-Client": "web" },
      body: JSON.stringify(ref),
    }).catch(() => {});
  } catch {
    /* jamais bloquant */
  }
}

export const openSession = (body) => request("POST", "/v1/chat/session", { body });
export const sendMessage = (token, text, id) => request("POST", "/v1/chat/messages", { body: { token, text, clientMsgId: id } });
export const fetchMessages = (token, after) => request("GET", "/v1/chat/messages", { query: { token, ...(after ? { after } : {}) } });
export const sendProfile = (body) => request("POST", "/v1/chat/profile", { body });
export const getMyConsent = () => request("GET", "/v1/chat/me/consent");
export const setMyConsent = (body) => request("PUT", "/v1/chat/me/consent", { body });

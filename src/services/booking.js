// Parcours de réservation client — appels à l'API (contrat :
// docs/parcours-reservation.md §8). Tous les appels du parcours passent par
// ce module : les écrans ne construisent jamais d'URL eux-mêmes.
import { API_URL, request } from "./api";
import { normalizeDossier, normalizeStayOptions } from "./bookingLogic";

const enc = encodeURIComponent;
const tokenQuery = (token) => (token ? { t: token } : {});

/* ── Public, sans compte ─────────────────────────────────────────────── */

/** Hôtels et combinaisons de chambres disponibles pour un départ et un groupe. */
export async function getStayOptions(packageId, { date, adults, children = 0 }) {
  const raw = await request("GET", `/v1/packages/${enc(packageId)}/stay-options`, {
    query: { date: String(date), adults: String(adults), children: String(children) },
  });
  return normalizeStayOptions(raw);
}

/** Envoie la pré-réservation → `{ id, ref, accessUrl }`. */
export const createPrereservation = (body) => request("POST", "/v1/prereservations", { body });

/** Vue client du dossier (jeton du lien, ou session du client connecté). */
export async function getDossier(id, token) {
  const raw = await request("GET", `/v1/dossiers/${enc(id)}`, { query: tokenQuery(token) });
  return normalizeDossier(raw);
}

/** Le client accepte l'offre (étape `offer`, avant `acceptBy`). */
export const acceptOffer = (id, token) => request("POST", `/v1/dossiers/${enc(id)}/accept`, { query: tokenQuery(token) });

/** Identité d'un voyageur (après confirmation). */
export const saveTraveler = (id, tid, token, fields) =>
  request("PUT", `/v1/dossiers/${enc(id)}/travelers/${enc(tid)}`, { query: tokenQuery(token), body: fields });

/** Pièce d'identité d'un voyageur (multipart `file` + `kind`). */
export function uploadTravelerDocument(id, tid, token, { file, kind }) {
  const form = new FormData();
  form.append("file", file);
  form.append("kind", kind);
  return request("POST", `/v1/dossiers/${enc(id)}/travelers/${enc(tid)}/documents`, { query: tokenQuery(token), body: form });
}

/**
 * Lien d'un document du dossier : celui fourni par l'API, sinon le PDF
 * de la réservation (session du client connecté).
 */
export function dossierDocumentUrl(dossier, doc) {
  if (doc.url) return doc.url;
  return `${API_URL}/v1/reservations/${enc(dossier.id)}/documents/${enc(doc.type)}`;
}

/** Lien du dossier dans le site (route /dossier/:id). */
export const dossierPath = (id, token) => `/dossier/${enc(id)}${token ? `?t=${enc(token)}` : ""}`;

/** `accessUrl` complet de l'API → chemin du site (même onglet, sans recharger). */
export function accessPath(accessUrl, fallbackId) {
  try {
    const u = new URL(accessUrl);
    if (/^\/dossier\//.test(u.pathname)) return `${u.pathname}${u.search}`;
  } catch {
    /* adresse absente ou relative */
  }
  return fallbackId ? dossierPath(fallbackId) : "/profil";
}

/* ── Équipe ──────────────────────────────────────────────────────────── */

/** Valider et envoyer l'offre (étape `review` → `offer`). */
export const sendOffer = (id, { acceptHours, payHours, note } = {}) =>
  request("POST", `/v1/reservations/${enc(id)}/offer`, {
    body: {
      ...(Number(acceptHours) > 0 ? { acceptHours: Number(acceptHours) } : {}),
      ...(Number(payHours) > 0 ? { payHours: Number(payHours) } : {}),
      ...(String(note || "").trim() ? { note: String(note).trim() } : {}),
    },
  });

/** Refuser la pré-réservation (annulée, motif `declined`, chambres libérées). */
export const declinePrereservation = (id, reason) =>
  request("POST", `/v1/reservations/${enc(id)}/decline`, { body: { reason: String(reason || "").trim() } });

/** Renvoyer le dernier e-mail d'une étape. */
export const resendBookingEmail = (id, trigger) => request("POST", `/v1/reservations/${enc(id)}/resend`, { body: { trigger } });

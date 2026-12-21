// Parcours de réservation client — appels à l'API (contrat :
// docs/parcours-reservation.md §10). Tous les appels du parcours passent par
// ce module : les écrans ne construisent jamais d'URL eux-mêmes.
import { API_URL, request } from "./api";
import { normalizeDossier, normalizeStayOptions, stayQuery } from "./bookingLogic";

const enc = encodeURIComponent;
const tokenQuery = (token) => (token ? { t: token } : {});

/* ── Public, sans compte ─────────────────────────────────────────────── */

/**
 * Ce qui est réservable pour un départ et un groupe : hôtels et combinaisons
 * (voyage), types de place de la formule (Omra). `group` : voir stayQuery().
 */
export async function getStayOptions(packageId, group) {
  const raw = await request("GET", `/v1/packages/${enc(packageId)}/stay-options`, { query: stayQuery(group) });
  return normalizeStayOptions(raw);
}

/** Envoie la pré-réservation → `{ id, ref, accessUrl }`. */
export const createPrereservation = (body) => request("POST", "/v1/prereservations", { body });

/**
 * Enregistre un brouillon de pré-réservation (relance d'abandon) → `{ id, saved }`.
 * Appelé quand l'e-mail devient valide à l'étape coordonnées ; renvoyer l'`id` pour mettre
 * à jour le même brouillon. `id` nul = relance désactivée côté agence.
 */
export const saveBookingDraft = (body) => request("POST", "/v1/prereservation-drafts", { body });

/** Vue client du dossier (jeton du lien, ou session du client connecté). */
export async function getDossier(id, token) {
  const raw = await request("GET", `/v1/dossiers/${enc(id)}`, { query: tokenQuery(token) });
  return normalizeDossier(raw);
}

/** Le client accepte CETTE version de l'offre (étape `offer`, avant `acceptBy`). */
export const acceptOffer = (id, token, offerVersion) =>
  request("POST", `/v1/dossiers/${enc(id)}/accept`, { query: tokenQuery(token), body: { offerVersion: Number(offerVersion) || 1 } });

/** Le client annule sa demande tant que rien n'est payé (étude, offre, paiement). */
export const cancelDossier = (id, token, reason) =>
  request("POST", `/v1/dossiers/${enc(id)}/cancel`, { query: tokenQuery(token), body: reason ? { reason } : {} });

/** Reçu de paiement déposé par le client (étape `payment` → `payment_review`). */
export function uploadPaymentProof(id, token, { file, amount, method }) {
  const form = new FormData();
  form.append("file", file);
  if (Number(amount) > 0) form.append("amount", String(Number(amount)));
  if (method) form.append("method", method);
  return request("POST", `/v1/dossiers/${enc(id)}/payment-proofs`, { query: tokenQuery(token), body: form });
}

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

/**
 * Valider et envoyer l'offre (étape `review` → `offer`). Sans `rooms`,
 * `hotelId` ni `total`, l'offre reprend la demande ; avec, c'est une
 * alternative. `supplierOptionUntil` : ISO 8601 de l'option fournisseur.
 */
export function offerBody({ rooms, hotelId, total, acceptHours, payHours, supplierOptionUntil, note } = {}) {
  return {
    ...(Array.isArray(rooms) && rooms.length ? { rooms: rooms.filter((r) => r.type && Number(r.qty) > 0).map((r) => ({ type: r.type, qty: Number(r.qty) })) } : {}),
    ...(hotelId ? { hotelId } : {}),
    ...(Number(total) > 0 ? { total: Number(total) } : {}),
    ...(Number(acceptHours) > 0 ? { acceptHours: Number(acceptHours) } : {}),
    ...(Number(payHours) > 0 ? { payHours: Number(payHours) } : {}),
    ...(supplierOptionUntil ? { supplierOptionUntil } : {}),
    ...(String(note || "").trim() ? { note: String(note).trim() } : {}),
  };
}
export const sendOffer = (id, offer = {}) => request("POST", `/v1/reservations/${enc(id)}/offer`, { body: offerBody(offer) });

/** Refuser la pré-réservation (annulée, motif `declined`, chambres libérées). */
export const declinePrereservation = (id, reason) =>
  request("POST", `/v1/reservations/${enc(id)}/decline`, { body: { reason: String(reason || "").trim() } });

/** Refuser un reçu (retour à `payment`, nouvelle échéance en heures d'ouverture). */
export const rejectPaymentProof = (id, proofId, { reason, payHours } = {}) =>
  request("POST", `/v1/reservations/${enc(id)}/payment-proofs/${enc(proofId)}/reject`, {
    body: { reason: String(reason || "").trim(), ...(Number(payHours) > 0 ? { payHours: Number(payHours) } : {}) },
  });

/** Renvoyer le dernier message d'une étape. */
export const resendBookingEmail = (id, trigger) => request("POST", `/v1/reservations/${enc(id)}/resend`, { body: { trigger } });

/** Confirmer un dossier (gérant ; conseiller seulement acompte reçu — refus 403 expliqué par l'API). */
export const confirmDossier = (id) => request("POST", `/v1/reservations/${enc(id)}/confirm`);

/**
 * Annuler un dossier avec le barème du voyage (ou de l'agence) : `dryRun: true` pour l'aperçu
 * (frais, remboursement, avoir), puis `dryRun: false` avec la raison. Conseiller : demande de
 * validation au gérant quand la règle de l'agence l'exige (réponse `request`).
 */
export const cancelReservation = (id, body) => request("POST", `/v1/reservations/${enc(id)}/cancel`, { body });

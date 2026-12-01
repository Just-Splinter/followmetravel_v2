// Follow Me Traveller — appels publics à l'API (api/src/traveller/traveller.controller.ts).
// Client HTTP partagé avec le site : en-tête X-Fmt-Client, erreurs au même format.
import { request } from "@site/services/api";

const enc = encodeURIComponent;
const MEDIA_URL = (import.meta.env.VITE_MEDIA_URL || "").replace(/\/$/, "");

export const getCountries = () => request("GET", "/v1/traveller/countries");
export const getCountry = (slug) => request("GET", `/v1/traveller/countries/${enc(slug)}`);
export const sendReport = (body) => request("POST", "/v1/traveller/reports", { body });
export const getPass = (id, t) => request("GET", `/v1/traveller/pass/${enc(id)}`, { query: { t } });
export const readAlert = (id, alertId, t) => request("POST", `/v1/traveller/pass/${enc(id)}/alerts/${enc(alertId)}/read`, { query: { t }, body: {} });

/** Photo d'un pays : adresse https:// telle quelle, sinon fichier du stockage (MinIO). */
export function imageUrl(value) {
  if (!value) return "";
  if (/^https:\/\//.test(value)) return value;
  return MEDIA_URL ? `${MEDIA_URL}/${enc(value)}` : "";
}

/* Dernière version du Pass gardée sur l'appareil : le Pass reste lisible sans réseau. */
const passKey = (id) => `fmtr_pass_${id}`;

export function savePassOffline(id, pass) {
  try {
    localStorage.setItem(passKey(id), JSON.stringify({ savedAt: new Date().toISOString(), pass }));
  } catch {
    /* stockage plein ou indisponible : le Pass reste en ligne seulement */
  }
}

export function loadPassOffline(id) {
  try {
    const raw = localStorage.getItem(passKey(id));
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

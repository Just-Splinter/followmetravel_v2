// Signature HMAC des échanges API ⇄ worker (dans les deux sens).
//
//   X-Wweb-Timestamp : heure d'envoi (millisecondes epoch)
//   X-Wweb-Signature : "v1=" + hex(HMAC-SHA256(secret, `${ts}\n${MÉTHODE}\n${chemin}\n${corps}`))
//
// Le même calcul existe côté API (api/src/whatsapp/wweb.core.ts) : un vecteur
// de test commun (test/signing.test.js, api/test/wweb.test.ts) garantit qu'ils
// restent identiques. Horloge : ±5 minutes tolérées.
import { createHmac, timingSafeEqual } from "node:crypto";

export const MAX_SKEW_MS = 5 * 60_000;
export const MIN_SECRET_LENGTH = 32;

export function canonical(ts, method, path, body) {
  return `${ts}\n${String(method).toUpperCase()}\n${path}\n${body ?? ""}`;
}

export function sign(secret, ts, method, path, body) {
  return `v1=${createHmac("sha256", secret).update(canonical(ts, method, path, body)).digest("hex")}`;
}

/** En-têtes d'une requête signée. */
export function signedHeaders(secret, method, path, body, now = Date.now()) {
  const ts = String(now);
  return { "X-Wweb-Timestamp": ts, "X-Wweb-Signature": sign(secret, ts, method, path, body) };
}

const header = (headers, name) => {
  const key = Object.keys(headers ?? {}).find((k) => k.toLowerCase() === name);
  const v = key === undefined ? undefined : headers[key];
  return Array.isArray(v) ? v[0] : v;
};

/**
 * Vérifie une requête signée. `{ ok: false, reason }` : secret absent,
 * en-têtes manquants, horloge hors tolérance, signature fausse.
 */
export function verify(secret, headers, method, path, body, now = Date.now()) {
  if (!secret || secret.length < MIN_SECRET_LENGTH) return { ok: false, reason: "secret" };
  const ts = header(headers, "x-wweb-timestamp");
  const got = header(headers, "x-wweb-signature");
  if (typeof ts !== "string" || typeof got !== "string" || !/^\d{10,16}$/.test(ts)) return { ok: false, reason: "headers" };
  if (Math.abs(now - Number(ts)) > MAX_SKEW_MS) return { ok: false, reason: "clock" };
  const expected = sign(secret, ts, method, path, body);
  const a = Buffer.from(expected);
  const b = Buffer.from(got.trim());
  if (a.length !== b.length || !timingSafeEqual(a, b)) return { ok: false, reason: "signature" };
  return { ok: true, signature: expected };
}

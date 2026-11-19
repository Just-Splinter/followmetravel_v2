import { createHmac, timingSafeEqual } from "node:crypto";

// Lien du dossier client sans compte : https://<site>/dossier/<id>?t=<jeton>.
// Le jeton est un HMAC de l'id (DOSSIER_LINK_SECRET) : rien n'est stocké,
// la comparaison se fait en temps constant.

const ID = /^[a-zA-Z0-9]{8,40}$/;
const TOKEN_LENGTH = 32;

export function dossierToken(id: string, secret: string): string {
  return createHmac("sha256", secret).update(`dossier:${id}`).digest("base64url").slice(0, TOKEN_LENGTH);
}

export function validDossierToken(id: string, token: unknown, secret: string): boolean {
  if (!ID.test(id) || typeof token !== "string" || token.length !== TOKEN_LENGTH) return false;
  return timingSafeEqual(Buffer.from(token), Buffer.from(dossierToken(id, secret)));
}

export function dossierUrl(siteUrl: string, id: string, secret: string): string {
  return `${siteUrl.replace(/\/$/, "")}/dossier/${encodeURIComponent(id)}?t=${dossierToken(id, secret)}`;
}

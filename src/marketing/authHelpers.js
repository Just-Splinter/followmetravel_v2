// Compte client : validations et messages partagés par /connexion, /auth/recovery, /auth/verification.

export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const MIN_PASSWORD = 8;

/** Remplace {email}, {name}… dans un texte traduit. */
export function fill(text, vars) {
  return String(text).replace(/\{(\w+)\}/g, (_, k) => vars[k] ?? "");
}

/**
 * Message d'erreur traduit d'un appel de compte (ApiError de services/api.js).
 * Les messages du serveur sont en français : repris tels quels seulement en français.
 */
export function authErrorMessage(err, t, locale) {
  const type = err?.type || err?.cause?.type;
  const code = err?.code ?? err?.cause?.code;
  if (type === "network_error") return t("au_err_network");
  if (type === "user_invalid_credentials") return t("au_err_credentials");
  if (type === "user_already_exists") return t("au_err_exists");
  if (type === "password_invalid") return t("au_err_password_short");
  if (code === 429) return t("au_err_throttle");
  if (locale === "fr" && err?.message && code >= 400 && code < 500) return err.message;
  return t("au_err_generic");
}

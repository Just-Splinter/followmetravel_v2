import { Logger } from "@nestjs/common";
import { ApiError, badRequest } from "../common/errors";
import type { Config } from "../config";

const logger = new Logger("Recaptcha");

/** reCAPTCHA v3 des formulaires publics de réservation (désactivable en recette : RECAPTCHA_DISABLED). */
export async function verifyRecaptcha(config: Pick<Config, "recaptcha">, token: unknown) {
  if (config.recaptcha.disabled) return;
  if (typeof token !== "string" || !token) throw badRequest("Token manquant");
  if (!config.recaptcha.secret) {
    logger.error("RECAPTCHA_SECRET n'est pas configuré");
    throw new ApiError(500, "general_server_error", "Configuration serveur incomplète");
  }
  const res = await fetch("https://www.google.com/recaptcha/api/siteverify", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ secret: config.recaptcha.secret, response: token }),
    signal: AbortSignal.timeout(10_000),
  });
  const captcha = (await res.json()) as { success?: boolean; score?: number };
  if (!captcha.success || (captcha.score ?? 0) < config.recaptcha.minScore) {
    throw new ApiError(403, "general_access_forbidden", "Captcha invalide");
  }
}

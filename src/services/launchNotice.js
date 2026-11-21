// « Prévenir les inscrits » (Console › Agence › Lancement) — api/src/mail/launch-notice.*.
import { request } from "./api";

/** Combien, qui (adresses masquées), quel e-mail, où en est l'envoi. Gérant seulement. */
export const getLaunchNoticePreview = () => request("GET", "/v1/launch-notice/preview");
/** Lance l'envoi en tâche de fond ; 409 si un envoi est déjà en cours. */
export const sendLaunchNotice = () => request("POST", "/v1/launch-notice/send", { body: { confirm: true } });

/** La saisie de confirmation correspond-elle au nombre d'inscrits ? Espaces de milliers tolérés. */
export function confirmMatches(input, count) {
  // \s couvre aussi les espaces insécables (fines ou non) de « 1 234 ».
  const digits = String(input ?? "").replace(/[\s.]/g, "");
  return count > 0 && /^\d+$/.test(digits) && Number(digits) === count;
}

const plural = (n, one, many) => `${n.toLocaleString("fr-FR")} ${n > 1 ? many : one}`;

/** Ligne de progression pendant l'envoi : envoyés, restants (et durée estimée), échecs. */
export function launchProgress(p) {
  if (!p) return "";
  const parts = [plural(p.alreadyNotified || 0, "prévenu", "prévenus"), plural(p.pending || 0, "restant", "restants")];
  if (p.errors) parts.push(plural(p.errors, "échec", "échecs"));
  const seconds = (p.pending || 0) * (p.intervalSeconds || 0);
  if (p.pending && seconds >= 60) parts.push(`environ ${Math.ceil(seconds / 60)} min`);
  return parts.join(" · ");
}

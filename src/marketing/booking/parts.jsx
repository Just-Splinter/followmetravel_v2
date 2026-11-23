// Pièces communes du parcours de réservation et du dossier client.
import { useEffect } from "react";
import { useLocale } from "../i18n";
import { countdownParts, formatCountdown, formatDeadline } from "../../services/bookingLogic";
import { fill } from "./bookingI18n";
import { useNow } from "./hooks";

/** − n + : compteur accessible (libellé, bornes, annonce de la valeur). */
export function Stepper({ label, hint, value, min = 0, max = 20, onChange, id, icon = null }) {
  const { t } = useLocale();
  return (
    <div className="bk2-stepper-row">
      <div className={`bk2-stepper-text${icon ? " has-icon" : ""}`}>
        {icon}
        <span id={id}>{label}</span>
        {hint && <small>{hint}</small>}
      </div>
      <div className="bk2-stepper" role="group" aria-labelledby={id}>
        <button type="button" aria-label={`${t("pr_less")} — ${label}`} disabled={value <= min} onClick={() => onChange(Math.max(min, value - 1))}>
          <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><path d="M2 6h8" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" /></svg>
        </button>
        <output aria-live="polite">{value}</output>
        <button type="button" aria-label={`${t("pr_more")} — ${label}`} disabled={value >= max} onClick={() => onChange(Math.min(max, value + 1))}>
          <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><path d="M2 6h8M6 2v8" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" /></svg>
        </button>
      </div>
    </div>
  );
}

/**
 * Échéance : date et heure exactes + temps restant (mis à jour chaque minute,
 * annoncé poliment aux lecteurs d'écran). `label` : « À accepter avant le ».
 */
export function Deadline({ iso, label, onExpire }) {
  const { t, locale } = useLocale();
  const now = useNow(30_000);
  const parts = countdownParts(iso, now);
  const expired = !!parts?.expired;
  useEffect(() => {
    if (expired && onExpire) onExpire();
  }, [expired, onExpire]);
  if (!parts) return null;
  const left = formatCountdown(parts, { d: t("ds_cd_d"), h: t("ds_cd_h"), min: t("ds_cd_min"), lt1: t("ds_cd_lt1") });
  return (
    <div className={`bk2-deadline${parts.urgent ? " is-urgent" : ""}${expired ? " is-expired" : ""}`}>
      <span>{label}</span>
      <b>{formatDeadline(iso, locale)}</b>
      <em role="timer" aria-live="polite" aria-atomic="true">{expired ? t("ds_expired") : fill(t("ds_time_left"), { time: left })}</em>
    </div>
  );
}

/** Message d'erreur ou d'information, annoncé aux lecteurs d'écran. */
export function Notice({ tone = "error", children, action }) {
  if (!children) return null;
  return (
    <div className={`bk2-notice is-${tone}`} role={tone === "error" ? "alert" : "status"}>
      <p>{children}</p>
      {action}
    </div>
  );
}

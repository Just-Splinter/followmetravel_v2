import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useLocale } from "./i18n";
import { pushT } from "./pushI18n";
import { inPlace } from "./destinations";
import { currentEnvironment, subscribeHere } from "../services/pushPublic";
import { claimOffer, dismissOffers, dismissedAt, knownInterests, offerDecision, sessionOffer } from "../services/pushOffer";
import "./push.css";

function BellIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
      <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
    </svg>
  );
}

/**
 * Encart discret « Être prévenu » (fiche voyage, page destination, Omra) :
 * une seule proposition par visite, « Non merci » mémorisé, autorisation du
 * navigateur demandée seulement au clic, consentement explicite (loi 09-08).
 * `force` (page /notifications, espace client) : affiché même si une autre
 * proposition a eu lieu pendant la visite ou si « Non merci » a été choisi.
 * @param {{ kind: "trip" | "destination" | "omra" | "all", interest: { destinations?: string[], omra?: boolean }, name?: string, className?: string, force?: boolean }} props
 */
export default function PushOptIn({ kind = "trip", interest, name = "", className = "", force = false }) {
  const { locale } = useLocale();
  const t = pushT(locale);
  const navigate = useNavigate();
  const key = `${kind}:${(interest?.destinations || []).join(",")}${interest?.omra ? "omra" : ""}`;
  const [state, setState] = useState(() =>
    offerDecision({
      env: currentEnvironment(),
      dismissedAt: force ? null : dismissedAt(),
      sessionOffer: force ? null : sessionOffer(),
      key,
      known: force ? null : knownInterests(),
      interest,
    }),
  );
  const [message, setMessage] = useState("");

  // La page prend la proposition de la visite : les suivantes n'en affichent plus.
  useEffect(() => {
    if (!force && (state === "show" || state === "ios")) claimOffer(key);
  }, [state, key, force]);

  if (state === "hide") return null;

  const title =
    kind === "omra" ? t("offer_omra_t")
      : kind === "all" ? t("offer_all_t")
        : t(kind === "destination" ? "offer_dest_t" : "offer_trip_t", { name, place: locale === "fr" ? inPlace(name) : name });
  const text = kind === "omra" ? t("offer_omra_text") : t("offer_text");

  const accept = async () => {
    setState("asking");
    setMessage(t("offer_wait"));
    try {
      await subscribeHere({ interests: interest, marketing: true, lang: locale, consentText: `${title} — ${t("offer_consent")}` });
      setState("done");
      setMessage(t("offer_done"));
    } catch (e) {
      const denied = currentEnvironment() === "denied" || e?.name === "NotAllowedError";
      setState(denied ? "denied" : "show");
      setMessage(denied ? t("offer_denied") : t("offer_error"));
    }
  };

  const decline = () => {
    if (!force) dismissOffers();
    setState("hide");
  };

  const go = (path) => (e) => {
    e.preventDefault();
    navigate(path);
  };

  return (
    <aside className={`mk-push-offer ${className}`} aria-label={title}>
      <span className="mk-push-icon"><BellIcon /></span>
      <div className="mk-push-body">
        <h3>{state === "ios" ? t("ios_t") : title}</h3>
        {state === "ios" ? (
          <>
            <p>{title}</p>
            <ol className="mk-push-steps">
              {t("ios_steps").map((s) => <li key={s}>{s}</li>)}
            </ol>
          </>
        ) : state === "done" ? (
          <p className="mk-push-note is-ok" role="status">
            {message} <a href="/notifications" onClick={go("/notifications")}>{t("offer_manage")}</a>
          </p>
        ) : (
          <>
            <p>{text}</p>
            {message && <p className={`mk-push-note ${state === "denied" || message === t("offer_error") ? "is-bad" : ""}`} role="status">{message}</p>}
            {state !== "denied" && (
              <p className="mk-push-consent">
                {t("offer_consent")} <a href="/legal/confidentialite" onClick={go("/legal/confidentialite")}>{t("offer_privacy")}</a>
              </p>
            )}
          </>
        )}
      </div>
      {state !== "done" && (
        <div className="mk-push-actions">
          {state !== "ios" && state !== "denied" && (
            <button type="button" className="mk-btn mk-btn--sm mk-btn--action" onClick={accept} disabled={state === "asking"}>
              {t("offer_btn")}
            </button>
          )}
          <button type="button" className="mk-push-no" onClick={decline}>{t("offer_no")}</button>
        </div>
      )}
    </aside>
  );
}

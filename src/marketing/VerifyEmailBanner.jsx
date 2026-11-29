import { useState } from "react";
import { account } from "../services/account";
import { useLocale } from "./i18n";
import { fill } from "./authHelpers";

/**
 * Compte créé depuis le site, email pas encore confirmé : les dossiers et
 * messages envoyés à cette adresse avant le compte n'apparaissent qu'après
 * confirmation (api : verifiedEmail). Bouton pour renvoyer le lien.
 */
export default function VerifyEmailBanner({ user }) {
  const { t, locale } = useLocale();
  const [state, setState] = useState("idle"); // idle | busy | sent | error
  if (!user || user.emailVerification !== false) return null;

  const resend = async () => {
    setState("busy");
    try {
      await account.createVerification(`${window.location.origin}/auth/verification`, locale);
      setState("sent");
    } catch {
      setState("error");
    }
  };

  return (
    <div className="mk-auth-banner" role="status">
      <p>{fill(t("av_banner"), { email: user.email })}</p>
      {state === "sent" ? (
        <p className="mk-auth-banner-note">{t("av_resent")}</p>
      ) : (
        <button type="button" className="mk-btn mk-btn--sm mk-btn--ghost" onClick={resend} disabled={state === "busy"}>
          {state === "busy" ? t("au_busy") : t("av_resend")}
        </button>
      )}
      {state === "error" && <p className="mk-auth-banner-note mk-login-err">{t("av_resend_err")}</p>}
    </div>
  );
}

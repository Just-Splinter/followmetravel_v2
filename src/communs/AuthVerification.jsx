import { useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { account } from "../services/account";
import { useAuth } from "../context/AuthContext";
import { useLocale } from "../marketing/i18n";
import { usePageMeta } from "../marketing/usePageMeta";
import { AuthShell } from "../marketing/authUi";

// Lien de l'email « Confirmez votre adresse » (api/src/auth/auth.service.ts,
// requestVerification) : userId/secret dans l'URL, valable 48 h. Fonctionne
// sans être connecté (lien ouvert sur un autre appareil).
export default function AuthVerification() {
  const { t } = useLocale();
  const [search] = useSearchParams();
  const { user, refreshUser } = useAuth();
  const userId = search.get("userId");
  const secret = search.get("secret");
  const [state, setState] = useState(userId && secret ? "loading" : "bad");
  const done = useRef(false);
  usePageMeta(t("av_ok_t"), undefined, { noindex: true });

  useEffect(() => {
    if (!userId || !secret || done.current) return;
    done.current = true; // StrictMode : un seul appel (le lien ne sert qu'une fois)
    account
      .updateVerification(userId, secret)
      .then(() => {
        setState("ok");
        refreshUser();
      })
      .catch(() => setState("bad"));
  }, [userId, secret, refreshUser]);

  return (
    <AuthShell>
      <span className="mk-eyebrow">{t("au_eyebrow")}</span>
      {state === "loading" ? (
        <p className="mk-login-sub" role="status">{t("av_loading")}</p>
      ) : state === "ok" ? (
        <>
          <h1>{t("av_ok_t")}</h1>
          <p className="mk-login-sub" role="status">{t("av_ok_d")}</p>
          <Link className="mk-btn mk-btn--action mk-login-btn" to={user ? "/profil" : "/connexion"}>
            {user ? t("av_cta") : t("au_submit_login")}
          </Link>
        </>
      ) : (
        <>
          <h1>{t("av_bad_t")}</h1>
          <p className="mk-login-sub" role="alert">{t("av_bad_d")}</p>
          <Link className="mk-btn mk-login-btn" to={user ? "/profil" : "/connexion"}>
            {user ? t("av_cta") : t("au_submit_login")}
          </Link>
        </>
      )}
    </AuthShell>
  );
}

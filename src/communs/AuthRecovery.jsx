import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { confirmPasswordRecovery } from "../services/account";
import { useLocale } from "../marketing/i18n";
import { usePageMeta } from "../marketing/usePageMeta";
import { AuthShell, PasswordField } from "../marketing/authUi";
import { MIN_PASSWORD, authErrorMessage } from "../marketing/authHelpers";

// Page du lien envoyé par « Mot de passe oublié » (espace client /connexion ou
// connexion de l'équipe /login) : userId/secret ajoutés par l'API
// (api/src/auth/auth.service.ts), valable une heure. `espace=client` dans
// l'URL : retour vers /connexion au lieu de /login.
export default function AuthRecovery() {
  const { t, locale } = useLocale();
  const [searchParams] = useSearchParams();
  const userId = searchParams.get("userId");
  const secret = searchParams.get("secret");
  const client = searchParams.get("espace") === "client";
  const loginPath = client ? "/connexion" : "/login";
  const forgotPath = client ? "/connexion?mode=oubli" : "/login";
  usePageMeta(t("ar_t"), undefined, { noindex: true });

  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [show, setShow] = useState(false);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [done, setDone] = useState(false);

  const invalidLink = !userId || !secret;

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError("");
    if (password.length < MIN_PASSWORD) return setError(t("au_err_password_short"));
    if (password !== confirm) return setError(t("ar_mismatch"));
    setLoading(true);
    try {
      await confirmPasswordRecovery(userId, secret, password);
      setDone(true);
    } catch (err) {
      const code = err?.code ?? err?.cause?.code;
      setError(code === 401 ? t("ar_expired") : authErrorMessage(err, t, locale));
    } finally {
      setLoading(false);
    }
  };

  return (
    <AuthShell>
      <span className="mk-eyebrow">{client ? t("au_eyebrow") : "Follow Me Travel"}</span>
      {invalidLink ? (
        <>
          <h1>{t("ar_bad_t")}</h1>
          <p className="mk-login-sub" role="alert">{t("ar_bad_d")}</p>
          <Link className="mk-btn mk-btn--action mk-login-btn" to={forgotPath}>{t("ar_new_link")}</Link>
        </>
      ) : done ? (
        <>
          <h1>{t("ar_done_t")}</h1>
          <p className="mk-login-sub" role="status">{t("ar_done_d")}</p>
          <Link className="mk-btn mk-btn--action mk-login-btn" to={loginPath}>{t("au_submit_login")}</Link>
        </>
      ) : (
        <>
          <h1>{t("ar_t")}</h1>
          <p className="mk-login-sub">{t("ar_d")}</p>
          <form onSubmit={handleSubmit} noValidate>
            <PasswordField
              id="ar_new"
              label={t("ar_new")}
              value={password}
              onChange={setPassword}
              show={show}
              onToggle={() => setShow((v) => !v)}
              autoComplete="new-password"
              hint={t("au_password_hint")}
              autoFocus
            />
            <div className="mk-field">
              <label htmlFor="ar_confirm">{t("ar_confirm")}</label>
              <input
                id="ar_confirm"
                type={show ? "text" : "password"}
                value={confirm}
                onChange={(e) => setConfirm(e.target.value)}
                autoComplete="new-password"
                dir="ltr"
              />
            </div>
            {error && (
              <p className="mk-login-err" role="alert">
                {error}
                {error === t("ar_expired") && (
                  <>
                    {" "}
                    <Link className="mk-login-forgot" to={forgotPath}>{t("ar_new_link")}</Link>
                  </>
                )}
              </p>
            )}
            <button className="mk-btn mk-btn--action mk-login-btn" type="submit" disabled={loading}>
              {loading ? t("au_busy") : t("ar_submit")}
            </button>
          </form>
        </>
      )}
    </AuthShell>
  );
}

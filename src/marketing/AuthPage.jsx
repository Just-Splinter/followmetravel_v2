import { useEffect, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { toast } from "react-toastify";
import { useAuth } from "../context/AuthContext";
import { useEvents } from "../context/EventsContext";
import { requestPasswordRecovery } from "../services/account";
import { isStaff } from "../services/roles";
import { useLocale } from "./i18n";
import { usePageMeta } from "./usePageMeta";
import { AuthShell, GoogleIcon, PasswordField } from "./authUi";
import { EMAIL_RE, MIN_PASSWORD, authErrorMessage, fill } from "./authHelpers";
import "./marketing.css";

const MODES = { inscription: "signup", oubli: "forgot" };
const PARAM_OF = { signup: "inscription", forgot: "oubli" };

/** Page d'arrivée après connexion : celle mémorisée (favori, dossier…), sinon l'espace client. */
function takeAfterLogin() {
  try {
    const to = sessionStorage.getItem("afterLogin");
    sessionStorage.removeItem("afterLogin");
    // Chemin du site seulement (pas d'URL externe).
    return to && to.startsWith("/") && !to.startsWith("//") ? to : "/profil";
  } catch {
    return "/profil";
  }
}

/**
 * Espace client — connexion, création de compte, mot de passe oublié.
 * /connexion, /connexion?mode=inscription, /connexion?mode=oubli
 */
export default function AuthPage() {
  const { t, locale } = useLocale();
  const navigate = useNavigate();
  const [search, setSearch] = useSearchParams();
  const { user, loading, loginWithEmail, register, loginWithGoogle } = useAuth();
  const { trackAuth, setUserId } = useEvents();
  usePageMeta(t("au_meta"), undefined, { noindex: true });

  const mode = MODES[search.get("mode")] || "login";

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [remember, setRemember] = useState(true);
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null); // { text, exists? }
  const [invalid, setInvalid] = useState({});
  const [sent, setSent] = useState(false);
  const arrived = useRef(false);

  // Le message d'erreur disparaît dès que le client corrige un champ.
  const edit = (setter) => (value) => {
    setter(value);
    if (error) setError(null);
    setInvalid({});
  };
  const onEmail = edit(setEmail);
  const onPassword = edit(setPassword);
  const onName = edit(setName);

  const setMode = (next) => {
    setError(null);
    setInvalid({});
    setSent(false);
    setSearch(next === "login" ? {} : { mode: PARAM_OF[next] }, { replace: true });
  };

  // Déjà connecté (ou connexion réussie) : page mémorisée, sinon l'espace client.
  useEffect(() => {
    if (loading || !user || arrived.current) return;
    arrived.current = true;
    navigate(takeAfterLogin(), { replace: true });
  }, [loading, user, navigate]);

  const fail = (err) => {
    const type = err?.type || err?.cause?.type;
    setError({ text: authErrorMessage(err, t, locale), exists: type === "user_already_exists" });
  };

  const tracked = (u, action) => {
    if (u && !isStaff(u)) {
      setUserId(u.$id);
      trackAuth({ action, method: "email" });
    }
  };

  const onLogin = async (e) => {
    e.preventDefault();
    const bad = { email: !EMAIL_RE.test(email.trim()), password: !password };
    setInvalid(bad);
    if (bad.email) return setError({ text: t("au_err_email") });
    if (bad.password) return setError({ text: t("au_err_password") });
    setError(null);
    setBusy(true);
    try {
      const u = await loginWithEmail(email.trim(), password, remember);
      tracked(u, "login");
    } catch (err) {
      fail(err);
      setBusy(false);
    }
  };

  const onSignup = async (e) => {
    e.preventDefault();
    const bad = { name: !name.trim(), email: !EMAIL_RE.test(email.trim()), password: password.length < MIN_PASSWORD };
    setInvalid(bad);
    if (bad.name) return setError({ text: t("au_err_name") });
    if (bad.email) return setError({ text: t("au_err_email") });
    if (bad.password) return setError({ text: t("au_err_password_short") });
    setError(null);
    setBusy(true);
    try {
      const u = await register({ email: email.trim(), password, name: name.trim(), remember, locale });
      tracked(u, "signup");
      const first = name.trim().split(/\s+/)[0];
      toast.success(fill(t(u?.verificationSent ? "au_welcome" : "au_welcome_nomail"), { name: first }));
    } catch (err) {
      fail(err);
      setBusy(false);
    }
  };

  const onForgot = async (e) => {
    e.preventDefault();
    if (!EMAIL_RE.test(email.trim())) {
      setInvalid({ email: true });
      return setError({ text: t("au_err_email") });
    }
    setInvalid({});
    setError(null);
    setBusy(true);
    try {
      await requestPasswordRecovery(email.trim(), `${window.location.origin}/auth/recovery?espace=client`, locale);
    } catch (err) {
      // Même réponse que le compte existe ou non ; seule une limite atteinte est signalée.
      if ((err?.code ?? err?.cause?.code) === 429) {
        setBusy(false);
        return fail(err);
      }
    }
    setBusy(false);
    setSent(true);
  };

  const google = () => loginWithGoogle({ remember });

  const errorBox = error && (
    <p className="mk-login-err" role="alert">
      {error.text}
      {error.exists && (
        <>
          {" "}
          <button type="button" className="mk-login-forgot" onClick={() => { setPassword(""); setMode("login"); }}>
            {t("au_err_exists_cta")}
          </button>
        </>
      )}
    </p>
  );

  const emailField = (autoFocus) => (
    <div className={`mk-field ${invalid.email ? "has-error" : ""}`}>
      <label htmlFor="au_email">{t("au_email")}</label>
      <input
        id="au_email"
        type="email"
        inputMode="email"
        value={email}
        onChange={(e) => onEmail(e.target.value)}
        autoComplete="email"
        autoFocus={autoFocus}
        aria-invalid={invalid.email || undefined}
        dir="ltr"
      />
    </div>
  );

  const rememberBox = (
    <label className="mk-auth-check">
      <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
      <span>{t("au_remember")}</span>
    </label>
  );

  const googleBlock = (
    <>
      <div className="mk-login-divider"><span>{t("au_or")}</span></div>
      <button type="button" className="mk-btn mk-btn--ghost mk-login-btn mk-login-google" onClick={google}>
        <GoogleIcon />
        {t("au_google")}
      </button>
    </>
  );

  if (mode === "forgot") {
    return (
      <AuthShell>
        <span className="mk-eyebrow">{t("au_eyebrow")}</span>
        {sent ? (
          <>
            <h1>{t("au_sent_t")}</h1>
            <p className="mk-login-sub" role="status">{fill(t("au_sent_d"), { email: email.trim() })}</p>
            <button className="mk-btn mk-login-btn" type="button" onClick={() => setMode("login")}>
              {t("au_back_login")}
            </button>
          </>
        ) : (
          <>
            <h1>{t("au_forgot_t")}</h1>
            <p className="mk-login-sub">{t("au_forgot_d")}</p>
            <form onSubmit={onForgot} noValidate>
              {emailField(true)}
              {errorBox}
              <button className="mk-btn mk-btn--action mk-login-btn" type="submit" disabled={busy}>
                {busy ? t("au_busy") : t("au_forgot_submit")}
              </button>
              <button type="button" className="mk-btn mk-btn--ghost mk-login-btn mk-auth-back" onClick={() => setMode("login")}>
                {t("au_back_login")}
              </button>
            </form>
          </>
        )}
      </AuthShell>
    );
  }

  const signup = mode === "signup";
  return (
    <AuthShell>
      <div className="mk-tabs mk-auth-tabs" role="tablist" aria-label={t("au_eyebrow")}>
        <button type="button" role="tab" aria-selected={!signup} className={!signup ? "is-on" : ""} onClick={() => setMode("login")}>
          {t("au_tab_login")}
        </button>
        <button type="button" role="tab" aria-selected={signup} className={signup ? "is-on" : ""} onClick={() => setMode("signup")}>
          {t("au_tab_signup")}
        </button>
      </div>

      <h1>{signup ? t("au_signup_t") : t("au_login_t")}</h1>
      <p className="mk-login-sub">{signup ? t("au_signup_d") : t("au_login_d")}</p>

      {signup ? (
        <form onSubmit={onSignup} noValidate>
          <div className={`mk-field ${invalid.name ? "has-error" : ""}`}>
            <label htmlFor="au_name">{t("au_name")}</label>
            <input
              id="au_name"
              type="text"
              value={name}
              onChange={(e) => onName(e.target.value)}
              autoComplete="name"
              maxLength={120}
              autoFocus
              aria-invalid={invalid.name || undefined}
            />
          </div>
          {emailField(false)}
          <PasswordField
            id="au_password"
            label={t("au_password")}
            value={password}
            onChange={onPassword}
            show={showPassword}
            onToggle={() => setShowPassword((v) => !v)}
            autoComplete="new-password"
            hint={t("au_password_hint")}
            invalid={invalid.password}
          />
          <div className="mk-auth-row">{rememberBox}</div>
          {errorBox}
          <button className="mk-btn mk-btn--action mk-login-btn" type="submit" disabled={busy}>
            {busy ? t("au_busy") : t("au_submit_signup")}
          </button>
          <p className="mk-auth-terms">
            {t("au_terms_pre")} <Link to="/legal/cgv">{t("au_terms_cgv")}</Link> {t("au_terms_and")}
            <Link to="/legal/confidentialite">{t("au_terms_privacy")}</Link>.
          </p>
        </form>
      ) : (
        <form onSubmit={onLogin} noValidate>
          {emailField(true)}
          <PasswordField
            id="au_password"
            label={t("au_password")}
            value={password}
            onChange={onPassword}
            show={showPassword}
            onToggle={() => setShowPassword((v) => !v)}
            autoComplete="current-password"
            invalid={invalid.password}
          />
          <div className="mk-auth-row">
            {rememberBox}
            <button type="button" className="mk-login-forgot" onClick={() => setMode("forgot")}>
              {t("au_forgot")}
            </button>
          </div>
          {errorBox}
          <button className="mk-btn mk-btn--action mk-login-btn" type="submit" disabled={busy}>
            {busy ? t("au_busy") : t("au_submit_login")}
          </button>
        </form>
      )}

      {googleBlock}

      {!signup && (
        <p className="mk-login-note">
          {t("au_team")} <Link to="/login">{t("au_team_link")}</Link>
        </p>
      )}
    </AuthShell>
  );
}

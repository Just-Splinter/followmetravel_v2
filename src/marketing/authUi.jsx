import { Link } from "react-router-dom";
import { useLocale } from "./i18n";
import "./marketing.css";

export function GoogleIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 48 48" aria-hidden="true">
      <path fill="#EA4335" d="M24 9.5c3.5 0 6.7 1.2 9.2 3.6l6.9-6.9C35.9 2.4 30.5 0 24 0 14.6 0 6.5 5.4 2.6 13.2l8 6.2C12.4 13.7 17.7 9.5 24 9.5z" />
      <path fill="#4285F4" d="M47 24.6c0-1.6-.2-3.1-.4-4.6H24v9h12.9c-.6 3-2.3 5.5-4.8 7.2l7.7 6C44.4 38 47 31.9 47 24.6z" />
      <path fill="#FBBC05" d="M10.5 28.6c-.5-1.5-.8-3-.8-4.6s.3-3.1.8-4.6l-8-6.2C.9 16.5 0 20.1 0 24s.9 7.5 2.6 10.8l7.9-6.2z" />
      <path fill="#34A853" d="M24 48c6.5 0 11.9-2.1 15.9-5.8l-7.7-6c-2.2 1.5-5 2.3-8.2 2.3-6.3 0-11.6-4.2-13.5-9.9l-8 6.2C6.5 42.6 14.6 48 24 48z" />
    </svg>
  );
}

/** Champ mot de passe avec « Afficher / Masquer » et, au besoin, un lien à droite du libellé. */
export function PasswordField({ id, label, value, onChange, show, onToggle, autoComplete, hint, invalid, autoFocus }) {
  const { t } = useLocale();
  return (
    <div className={`mk-field ${invalid ? "has-error" : ""}`}>
      <div className="mk-login-pass-row">
        <label htmlFor={id}>{label}</label>
        <button type="button" className="mk-login-forgot" onClick={onToggle} aria-controls={id} aria-pressed={show}>
          {show ? t("au_hide") : t("au_show")}
        </button>
      </div>
      <input
        id={id}
        type={show ? "text" : "password"}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        autoComplete={autoComplete}
        autoFocus={autoFocus}
        aria-describedby={hint ? `${id}_hint` : undefined}
        aria-invalid={invalid || undefined}
        dir="ltr"
      />
      {hint && <span id={`${id}_hint`} className="mk-auth-hint">{hint}</span>}
    </div>
  );
}

/**
 * Mise en page des écrans de compte client : vue à gauche (masquée sur
 * mobile), feuille à droite — même style que la connexion de l'équipe.
 */
export function AuthShell({ children }) {
  const { t, isRTL } = useLocale();
  const [l1, l2] = t("au_quote").split("\n");
  return (
    <div className="mk mk-login">
      <aside className="mk-login-scene mk-grain" aria-hidden="true">
        <img src="/hero/kerala.avif" alt="" fetchPriority="high" />
        <div className="mk-login-shade" />
        <Link className="mk-login-logo" to="/" tabIndex={-1}>
          <img src="/logo-256-clair.png" alt="Asfari Voyage" />
        </Link>
        <p className="mk-login-quote">
          <span className="mk-eyebrow">{t("au_eyebrow")}</span>
          {l1}
          {l2 && <><br />{l2}</>}
        </p>
      </aside>
      <main className="mk-login-sheet">
        <div className="mk-login-in">{children}</div>
        <footer className="mk-login-foot">
          <span>© {new Date().getFullYear()} Asfari Voyage</span>
          <Link to="/">
            <span aria-hidden="true">{isRTL ? "→" : "←"}</span> {t("au_back_site")}
          </Link>
        </footer>
      </main>
    </div>
  );
}

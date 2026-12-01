import { Link, NavLink, Outlet } from "react-router-dom";
import { MessageCircle } from "lucide-react";
import { LANGS, useI18n } from "../i18n.jsx";

const LANG_NAMES = { fr: "FR", en: "EN", ar: "ع" };

export function LangSwitch() {
  const { lang, setLang, t } = useI18n();
  return (
    <div className="fm-seg" role="group" aria-label={t("lang_label")}>
      {LANGS.map((l) => (
        <button key={l} type="button" aria-pressed={lang === l} onClick={() => setLang(l)} lang={l}>
          {LANG_NAMES[l]}
        </button>
      ))}
    </div>
  );
}

function Header() {
  const { t } = useI18n();
  return (
    <header className="fm-header">
      <div className="fm-wrap fm-header-in">
        <Link to="/" className="fm-logo" aria-label={t("brand")}>
          <img src="/logo.png" alt="Follow Me Travel" width="54" height="40" />
        </Link>
        <nav className="fm-header-nav" aria-label={t("nav_explore")}>
          <NavLink to="/" end>{t("nav_explore")}</NavLink>
        </nav>
        <span className="fm-spacer" />
        <LangSwitch />
      </div>
    </header>
  );
}

function Footer() {
  const { t } = useI18n();
  return (
    <footer className="fm-footer">
      <div className="fm-wrap fm-footer-in">
        <img src="/logo.png" alt="Follow Me Travel" width="76" height="56" style={{ height: 56, width: "auto" }} />
        <p>{t("ft_tagline")}</p>
        <p>
          <Link to="/mentions-legales">{t("ft_legal")}</Link>
        </p>
        <details>
          <summary>{t("lg_credits")}</summary>
          <ul>
            <li>
              <a href="https://commons.wikimedia.org/wiki/File:Sidi_Bou_Said,_Tunisia,_19_March_2018_DSC_8005.jpg" target="_blank" rel="noreferrer">
                Sidi Bou Said, Tunisia, 19 March 2018
              </a>{" "}
              · Habib M'henni · <a href="https://creativecommons.org/licenses/by/4.0" target="_blank" rel="noreferrer">CC BY 4.0</a>
            </li>
          </ul>
        </details>
      </div>
    </footer>
  );
}

export default function Layout() {
  return (
    <>
      <Header />
      <main>
        <Outlet />
      </main>
      <Footer />
    </>
  );
}

/** Bouton « écrire à un conseiller » (WhatsApp), rendu seulement si l'agence a un numéro. */
export function WhatsAppButton({ href, children, action = true }) {
  if (!href) return null;
  return (
    <a className={`fm-btn ${action ? "fm-btn--action" : "fm-btn--ghost"}`} href={href} target="_blank" rel="noreferrer">
      <MessageCircle size={18} aria-hidden="true" />
      {children}
    </a>
  );
}

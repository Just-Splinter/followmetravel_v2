import { useEffect, useState } from "react";
import { useLocale } from "./i18n";
import { pushT } from "./pushI18n";
import { canInstall, isStandalone, onInstallChange, promptInstall } from "../services/installPrompt";
import { isIOS } from "../services/pushFormat";
import "./push.css";

/**
 * « Installer l'app » discret (pied de page, espace client) : seulement quand
 * le navigateur propose l'installation ; sur iPhone, une courte explication
 * (Partager → écran d'accueil) au clic. Rien si l'app est déjà installée.
 */
export default function InstallApp({ className = "" }) {
  const { locale } = useLocale();
  const t = pushT(locale);
  const [available, setAvailable] = useState(canInstall);
  const [hint, setHint] = useState(false);

  useEffect(() => onInstallChange(setAvailable), []);

  if (typeof navigator === "undefined" || isStandalone()) return null;
  const ios = isIOS(navigator.userAgent, navigator.maxTouchPoints || 0);
  if (!available && !ios) return null;

  const click = () => {
    if (available) promptInstall();
    else setHint((h) => !h);
  };

  return (
    <span className={className}>
      <button type="button" className="mk-install" onClick={click} aria-expanded={ios ? hint : undefined}>
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M12 3v12M7 10l5 5 5-5M5 21h14" />
        </svg>
        {t("install_btn")}
      </button>
      {hint && <span className="mk-install-hint" role="status">{t("install_ios")}</span>}
    </span>
  );
}

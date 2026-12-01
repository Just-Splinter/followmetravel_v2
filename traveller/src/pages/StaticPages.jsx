import { Link } from "react-router-dom";
import { useI18n } from "../i18n.jsx";
import { usePageTitle } from "../lib/usePageTitle.js";

export function LegalPage() {
  const { t } = useI18n();
  usePageTitle(t("lg_title"));
  return (
    <section className="fm-section">
      <div className="fm-wrap fm-stack" style={{ maxWidth: 760 }}>
        <span className="fm-eyebrow">{t("brand")}</span>
        <h1 className="fm-h2">{t("lg_title")}</h1>
        <p className="fm-lead">{t("lg_text")}</p>
      </div>
    </section>
  );
}

export function NotFoundPage() {
  const { t } = useI18n();
  usePageTitle(t("nf_title"));
  return (
    <section className="fm-wrap fm-center">
      <div className="fm-stack" style={{ justifyItems: "center" }}>
        <h1 className="fm-h2">{t("nf_title")}</h1>
        <Link className="fm-btn" to="/">{t("nf_back")}</Link>
      </div>
    </section>
  );
}

/** Chargement, erreur réseau (avec « Réessayer »), ou introuvable. */
export function Status({ state, onRetry, notFoundText }) {
  const { t } = useI18n();
  if (state === "loading") return <div className="fm-wrap fm-center"><p className="fm-muted">{t("loading")}</p></div>;
  if (state === "notfound") {
    return (
      <div className="fm-wrap fm-center">
        <div className="fm-stack" style={{ justifyItems: "center", maxWidth: 520 }}>
          <p className="fm-lead">{notFoundText}</p>
          <Link className="fm-btn" to="/">{t("back_all")}</Link>
        </div>
      </div>
    );
  }
  return (
    <div className="fm-wrap fm-center">
      <div className="fm-stack" style={{ justifyItems: "center" }}>
        <p className="fm-lead">{t("error_generic")}</p>
        {onRetry && <button type="button" className="fm-btn" onClick={onRetry}>{t("retry")}</button>}
      </div>
    </div>
  );
}

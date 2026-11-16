import { useLocale } from "./i18n";

/**
 * Deux cases WhatsApp séparées et facultatives (non cochées par défaut) :
 * suivi du dossier (notifications de service) et offres (marketing). Le
 * texte exact affiché est envoyé avec l'accord (preuve du consentement).
 * `value` : { utility, marketing } ; `onChange(next)`.
 */
export default function WhatsAppConsent({ value, onChange, className = "", compact = false }) {
  const { t } = useLocale();
  const v = value || {};
  const set = (k) => (e) => onChange({ ...v, [k]: e.target.checked });
  return (
    <fieldset className={`mk-wa-consent ${className}`} style={{ border: 0, padding: 0, margin: "14px 0 4px", display: "grid", gap: 8 }}>
      {!compact && <legend style={{ fontWeight: 600, fontSize: 14, marginBottom: 6, padding: 0 }}>{t("wa_consent_title")}</legend>}
      <label style={{ display: "flex", gap: 10, alignItems: "flex-start", fontSize: 14, lineHeight: 1.4, cursor: "pointer" }}>
        <input type="checkbox" checked={!!v.utility} onChange={set("utility")} style={{ marginTop: 3, width: "auto", flex: "none" }} />
        <span>{t("wa_consent_utility")}</span>
      </label>
      <label style={{ display: "flex", gap: 10, alignItems: "flex-start", fontSize: 14, lineHeight: 1.4, cursor: "pointer" }}>
        <input type="checkbox" checked={!!v.marketing} onChange={set("marketing")} style={{ marginTop: 3, width: "auto", flex: "none" }} />
        <span>{t("wa_consent_marketing")}</span>
      </label>
      {!compact && <small style={{ opacity: 0.7, fontSize: 12, lineHeight: 1.4 }}>{t("wa_consent_note")}</small>}
    </fieldset>
  );
}


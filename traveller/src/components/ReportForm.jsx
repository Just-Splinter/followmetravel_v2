import { useState } from "react";
import { GoogleReCaptchaProvider, useGoogleReCaptcha } from "react-google-recaptcha-v3";
import { Send } from "lucide-react";
import { useI18n } from "../i18n.jsx";
import { sendReport } from "../lib/api.js";

// Clé reCAPTCHA v3 de followmetravel.ma (à créer, ou domaine ajouté à la clé du site).
// Sans clé (recette : RECAPTCHA_DISABLED côté API), le formulaire part sans jeton.
const SITE_KEY = import.meta.env.VITE_RECAPTCHA_SITE_KEY || "";
const KINDS = ["appointment_delay", "documents", "refusal", "arrival"];

function Form({ countrySlug, getToken }) {
  const { t, lang } = useI18n();
  const [f, setF] = useState({ kind: "appointment_delay", city: "", days: "", text: "" });
  const [state, setState] = useState({ status: "idle", error: "" });
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }));
  const delay = f.kind === "appointment_delay";

  const submit = async (e) => {
    e.preventDefault();
    setState({ status: "sending", error: "" });
    try {
      const recaptchaToken = getToken ? await getToken() : undefined;
      await sendReport({ country: countrySlug, kind: f.kind, city: f.city, days: f.days === "" ? null : Number(f.days), text: f.text, lang, recaptchaToken });
      setState({ status: "sent", error: "" });
      setF({ kind: f.kind, city: "", days: "", text: "" });
    } catch (err) {
      setState({ status: "idle", error: err?.message || t("error_generic") });
    }
  };

  if (state.status === "sent") return <p className="fm-alert fm-alert--ok" role="status">{t("rp_thanks")}</p>;

  return (
    <form className="fm-form" onSubmit={submit}>
      <label>
        {t("rp_kind")}
        <select value={f.kind} onChange={set("kind")}>
          {KINDS.map((k) => <option key={k} value={k}>{t(`rk_${k}`)}</option>)}
        </select>
      </label>
      {(delay || f.kind === "refusal" || f.kind === "documents") && (
        <label>
          {t("rp_city")}
          <input value={f.city} onChange={set("city")} placeholder={t("rp_city_ph")} maxLength={60} />
        </label>
      )}
      {delay && (
        <label>
          {t("rp_days")}
          <input type="number" min={0} max={365} inputMode="numeric" required value={f.days} onChange={set("days")} />
        </label>
      )}
      <label>
        {t("rp_text")}
        <textarea value={f.text} onChange={set("text")} placeholder={t("rp_text_ph")} maxLength={600} required={!delay} />
      </label>
      {state.error && <p className="fm-alert fm-alert--error" role="alert">{state.error}</p>}
      <button type="submit" className="fm-btn fm-btn--action" disabled={state.status === "sending"}>
        <Send size={16} aria-hidden="true" />
        {state.status === "sending" ? t("rp_sending") : t("rp_send")}
      </button>
    </form>
  );
}

function WithCaptcha({ countrySlug }) {
  const { executeRecaptcha } = useGoogleReCaptcha();
  const getToken = async () => (executeRecaptcha ? executeRecaptcha("traveller_report") : undefined);
  return <Form countrySlug={countrySlug} getToken={getToken} />;
}

export default function ReportForm({ countrySlug }) {
  if (!SITE_KEY) return <Form countrySlug={countrySlug} />;
  return (
    <GoogleReCaptchaProvider reCaptchaKey={SITE_KEY}>
      <WithCaptcha countrySlug={countrySlug} />
    </GoogleReCaptchaProvider>
  );
}

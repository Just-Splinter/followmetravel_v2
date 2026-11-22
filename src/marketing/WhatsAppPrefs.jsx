import { useEffect, useState } from "react";
import { getMyConsent, setMyConsent, whatsappConsentBody } from "../services/chatPublic";
import { useLocale } from "./i18n";
import WhatsAppConsent from "./WhatsAppConsent";

/**
 * Espace client : numéro WhatsApp et accords (suivi du dossier, offres),
 * modifiables à tout moment — une case décochée retire l'accord.
 */
export default function WhatsAppPrefs() {
  const { t } = useLocale();
  const [state, setState] = useState(null); // null = chargement
  const [phone, setPhone] = useState("");
  const [consent, setConsent] = useState({ utility: false, marketing: false });
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    getMyConsent()
      .then((r) => {
        if (!alive) return;
        setState(r || {});
        setPhone(r?.phone || "");
        setConsent({ utility: !!r?.utility, marketing: !!r?.marketing });
      })
      .catch(() => alive && setState({}));
    return () => {
      alive = false;
    };
  }, []);

  if (state === null) return null;

  const save = async (e) => {
    e.preventDefault();
    setBusy(true);
    setMsg("");
    try {
      const r = await setMyConsent({ phone, ...whatsappConsentBody(t, consent) });
      setState(r || {});
      setConsent({ utility: !!r?.utility, marketing: !!r?.marketing });
      setMsg(t("pf_wa_saved"));
    } catch {
      setMsg(t("pf_wa_err"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="mk-pf-news" onSubmit={save}>
      <h4>{t("pf_wa_title")}</h4>
      <p style={{ margin: "4px 0 10px" }}>{t("pf_wa_intro")}</p>
      <label style={{ display: "grid", gap: 4, fontSize: 14 }}>
        {t("pf_wa_phone")}
        <input type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} autoComplete="tel" placeholder="06 12 34 56 78" style={{ padding: "8px 10px", borderRadius: 10, border: "1px solid #ddd2c2", font: "inherit" }} />
      </label>
      <WhatsAppConsent value={consent} onChange={setConsent} compact />
      {state.stopped && <p style={{ fontSize: 13, opacity: 0.8 }}>{t("pf_wa_stopped")}</p>}
      <button type="submit" className="mk-btn mk-btn--sm mk-btn--action" disabled={busy || !phone.trim()} style={{ marginTop: 8 }}>{t("pf_wa_save")}</button>
      {msg && <p style={{ fontSize: 13, marginTop: 8 }} role="status">{msg}</p>}
    </form>
  );
}

// Brouillon d'un réglage du module WhatsApp (une clé de chat_settings),
// enregistré d'un coup : PUT /v1/chat-admin/settings/:key.
import { useState } from "react";
import { saveSetting } from "../../services/whatsapp";

/**
 * Brouillon d'un réglage (une clé de chat_settings) : modifié localement,
 * enregistré par « Enregistrer ». `onSaved(value)` met l'aperçu à jour ;
 * `normalize(draft)` (facultatif) : valeur ramenée dans ses bornes avant l'envoi.
 */
export function useSettingDraft(key, initial, onSaved, normalize) {
  const [draft, setDraft] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  const dirty = JSON.stringify(draft) !== JSON.stringify(initial);
  const patch = (p) => setDraft((d) => ({ ...d, ...(typeof p === "function" ? p(d) : p) }));
  const save = async () => {
    setBusy(true);
    setMsg(null);
    try {
      const value = normalize ? normalize(draft) : draft;
      const res = await saveSetting(key, value);
      setDraft(res?.value ?? value);
      onSaved?.(res?.value ?? value);
      setMsg({ tone: "ok", text: "Réglages enregistrés." });
    } catch (e) {
      setMsg({ tone: "danger", text: e?.message || "Enregistrement impossible." });
    } finally {
      setBusy(false);
    }
  };
  return { draft, setDraft, patch, save, busy, msg, dirty, reset: () => setDraft(initial) };
}

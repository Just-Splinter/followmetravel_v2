import { useI18n } from "../i18n.jsx";

const TONE = { visa_free: "ok", evisa: "info", visa_on_arrival: "info", visa: "warn", unknown: "off" };

/** Statut d'entrée pour le passeport marocain : vert sans visa, bleu simple, ambre visa à préparer. */
export default function StatusChip({ status, large }) {
  const { t } = useI18n();
  return (
    <span className={`fm-chip fm-chip--${TONE[status] || "off"}`} style={large ? { minHeight: 32, fontSize: 14, paddingInline: 14 } : undefined}>
      {t(`st_${status}`)}
    </span>
  );
}

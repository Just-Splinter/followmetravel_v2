import { Languages } from "lucide-react";
import { translationDay, translationMoment } from "../services/translationStatus";
import "../styles/TranslationTag.css";

/**
 * Étiquette de traduction automatique (voyages, programmes Omra) :
 *   « Traduit EN · AR · 24 nov. 2026 », « Traduction à refaire » (textes modifiés depuis),
 *   « Non traduit ». `info` : packageTranslation() / omraTranslation().
 */
export default function TranslationTag({ info, compact = false, showNone = true }) {
  if (!info || info.status === "none") {
    if (!showNone) return null;
    return (
      <span className="tr-tag is-none" title="Aucune traduction automatique enregistrée">
        <Languages size={12} aria-hidden="true" /> Non traduit
      </span>
    );
  }
  const langs = info.langs.join(" · ");
  const when = translationMoment(info.at);
  if (info.status === "stale") {
    return (
      <span className="tr-tag is-stale" title={`Traduit en ${langs} le ${when}, mais les textes ont été modifiés depuis : relancez la traduction.`}>
        <Languages size={12} aria-hidden="true" /> Traduction à refaire{compact ? "" : ` · ${translationDay(info.at)}`}
      </span>
    );
  }
  return (
    <span className="tr-tag is-ok" title={`Traduction automatique (IA) en ${langs} le ${when}`}>
      <Languages size={12} aria-hidden="true" /> Traduit {langs}{compact ? "" : ` · ${translationDay(info.at)}`}
    </span>
  );
}

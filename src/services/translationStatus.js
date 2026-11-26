// État de la traduction automatique d'un contenu, affiché au dashboard (étiquette « Traduit EN · AR
// le 24 nov. 2026 ») : voyages (data.i18n, écrit par withTranslations) et programmes Omra
// (translation, écrit par l'éditeur Omra). À la traduction, une empreinte des textes source est
// gardée (`src`) : si les textes changent ensuite, la traduction est signalée « à refaire ».
import { extractTranslatable, sourceFingerprint } from "./translate";

/**
 * @typedef {{ status: "none" } | { status: "ok" | "stale", at: string, langs: string[] }} TranslationInfo
 */

const LANG_LABEL = { en: "EN", ar: "AR", fr: "FR" };
const hasText = (v) => !!v && (typeof v === "string" ? !!v.trim() : Object.keys(v).length > 0);

/** Voyage : `data` = blob du voyage (data.i18n = { en, ar, at, src }). @returns {TranslationInfo} */
export function packageTranslation(data) {
  const i18n = data?.i18n;
  if (!i18n?.at || Number.isNaN(Date.parse(i18n.at))) return { status: "none" };
  const langs = ["en", "ar"].filter((l) => hasText(i18n[l])).map((l) => LANG_LABEL[l]);
  if (!langs.length) return { status: "none" };
  const stale = !!i18n.src && i18n.src !== sourceFingerprint(extractTranslatable(data));
  return { status: stale ? "stale" : "ok", at: i18n.at, langs };
}

/** Textes source d'un programme Omra (langue de saisie) : ce que l'IA traduit. */
export const omraSource = (o) => {
  const from = o?.lang || "ar";
  return { text: o?.text?.[from] || {}, tiers: (o?.tiers || []).map((t) => t?.[from] || "") };
};

/** Programme Omra : `translation` = { at, from, to, src }. @returns {TranslationInfo} */
export function omraTranslation(o) {
  const t = o?.translation;
  if (!t?.at || Number.isNaN(Date.parse(t.at))) return { status: "none" };
  const langs = (Array.isArray(t.to) ? t.to : []).map((l) => LANG_LABEL[l] || String(l).toUpperCase());
  const stale = !!t.src && (t.from || "ar") === (o?.lang || "ar") && t.src !== sourceFingerprint(omraSource(o));
  return { status: stale ? "stale" : "ok", at: t.at, langs };
}

/** Trace à enregistrer sur un programme Omra au moment de sa traduction. */
export const omraTranslationStamp = (o, now = new Date()) => ({
  at: now.toISOString(),
  from: o?.lang || "ar",
  to: ["fr", "en"],
  src: sourceFingerprint(omraSource(o)),
});

/** « 24 nov. 2026 » */
export const translationDay = (iso) => new Date(iso).toLocaleDateString("fr-FR", { day: "numeric", month: "short", year: "numeric" });
/** « 24/11/2026 à 15:42 » (infobulle) */
export const translationMoment = (iso) =>
  new Date(iso).toLocaleString("fr-FR", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }).replace(" ", " à ");

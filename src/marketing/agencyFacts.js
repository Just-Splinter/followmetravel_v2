// Page « L'agence » (/agence) : fiche d'identité de l'agence (Paramètres →
// Agence) et horaires d'ouverture lisibles. Module pur, sans navigateur.
import { isFilled } from "../services/agency";

/** Adresse affichée tant que la fiche agence n'en a pas (même texte que la page Contact). */
export const DEFAULT_AGENCY_ADDRESS = "Offices Center B, N° 402 Bd Mohammed V — 4ᵉ étage, Casablanca 20000";

const INTL = { ar: "ar-MA", en: "en-GB", fr: "fr-FR" };
// Lundi d'abord ; mêmes clés que agency.openingHours (sun … sat).
const ORDER = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];

/**
 * Horaires groupés par jours consécutifs identiques, jours fermés omis :
 * [{ days: "lun. – sam.", hours: "09:00–19:00" }].
 */
export function openingHoursLines(hours, locale = "fr") {
  const fmt = new Intl.DateTimeFormat(INTL[locale] || INTL.fr, { weekday: "short" });
  // 1er janvier 2024 : un lundi.
  const dayName = (i) => fmt.format(new Date(2024, 0, 1 + i));
  const slot = (d) =>
    ((hours && hours[d]) || [])
      .filter((r) => r?.from && r?.to)
      .map((r) => `${r.from}–${r.to}`)
      .join(", ");
  const lines = [];
  let start = 0;
  for (let i = 1; i <= ORDER.length; i++) {
    if (i < ORDER.length && slot(ORDER[i]) === slot(ORDER[start])) continue;
    const s = slot(ORDER[start]);
    if (s) lines.push({ days: i - 1 > start ? `${dayName(start)} – ${dayName(i - 1)}` : dayName(start), hours: s });
    start = i;
  }
  return lines;
}

/**
 * Lignes de la fiche « L'agence en bref » : seulement les champs renseignés
 * (les « [à compléter] » sont écartés). `key` sert de libellé i18n (ag_<key>) ;
 * les numéros de téléphone sont regroupés sur une ligne (`items`).
 */
export function agencyFactRows(agency = {}) {
  const val = (v) => (isFilled(v) ? String(v).trim() : "");
  const phones = (agency.phones || []).filter(isFilled);
  const rows = [
    { key: "legal", value: val(agency.legalName) },
    { key: "licence", value: val(agency.licenceNumber) },
    { key: "ice", value: val(agency.ice) },
    { key: "rc", value: val(agency.rc) },
    { key: "address", value: val(agency.address) || DEFAULT_AGENCY_ADDRESS },
    { key: "phone", items: phones.map((p) => ({ value: String(p).trim(), href: `tel:${String(p).replace(/[^\d+]/g, "")}` })) },
    { key: "email", items: val(agency.email) ? [{ value: String(agency.email).trim(), href: `mailto:${String(agency.email).trim()}` }] : [] },
  ];
  return rows
    .map((r) => (r.items ? r : { key: r.key, items: r.value ? [{ value: r.value }] : [] }))
    .filter((r) => r.items.length);
}

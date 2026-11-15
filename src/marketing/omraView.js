// Helpers d'affichage du modèle Omra v2 (page /omra et réservation) — purs,
// testés dans omraView.test.js. Le modèle et les calculs restent dans
// services/omra.js.
import { OMRA_CITIES, ROOM_KEYS } from "../services/omra";

const INTL = { ar: "ar-MA", fr: "fr-FR", en: "en-GB" };
const intlLocale = (locale) => INTL[locale] || INTL.fr;

/** « 27 nov. » (sans année) ou « 27 nov. 2026 » — date ISO lue en UTC. */
export function formatDay(iso, locale, withYear = false) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(iso || ""))) return String(iso || "");
  return new Intl.DateTimeFormat(intlLocale(locale), {
    day: "numeric",
    month: "short",
    ...(withYear ? { year: "numeric" } : {}),
    timeZone: "UTC",
  }).format(new Date(`${iso}T00:00:00Z`));
}

/** { from, to } pour un départ : année seulement sur la seconde date (sauf années différentes). */
export function formatRange(from, to, locale) {
  if (!from) return { from: "", to: "" };
  if (!to) return { from: formatDay(from, locale, true), to: "" };
  const sameYear = from.slice(0, 4) === to.slice(0, 4);
  return { from: formatDay(from, locale, !sameYear), to: formatDay(to, locale, true) };
}

/** « nuit(s) » accordé — l'arabe a son duel et son pluriel 3–10. */
export function nightsWord(n, locale) {
  const k = Number(n) || 0;
  if (locale === "ar") {
    if (k === 1) return "ليلة";
    if (k === 2) return "ليلتان";
    if (k >= 3 && k <= 10) return "ليالٍ";
    return "ليلة";
  }
  if (locale === "en") return k === 1 ? "night" : "nights";
  return k <= 1 ? "nuit" : "nuits";
}

/**
 * Villes des colonnes « hôtel » : ordre des séjours du premier départ, puis
 * toute ville qui a un hôtel dans une formule. Défaut : Makkah puis Madinah.
 */
export function stayCities(o) {
  const order = [];
  const add = (c) => OMRA_CITIES[c] && !order.includes(c) && order.push(c);
  for (const s of o?.departures?.[0]?.stays || []) add(s.city);
  for (const c of Object.keys(OMRA_CITIES)) {
    if ((o?.formulas || []).some((f) => f?.[c]?.name || f?.[c]?.nameLatin)) add(c);
  }
  if (!order.length) Object.keys(OMRA_CITIES).forEach(add);
  return order;
}

/** Nuits passées dans une ville si tous les départs s'accordent, sinon null. */
export function cityNights(o, city) {
  const values = (o?.departures || [])
    .map((d) => (d.stays || []).filter((s) => s.city === city).reduce((a, s) => a + (Number(s.nights) || 0), 0))
    .filter((n) => n > 0);
  if (!values.length) return null;
  return values.every((n) => n === values[0]) ? values[0] : null;
}

/** Séjours d'un départ avec nuits, dans leur ordre (villes inconnues ignorées). */
export function departureStays(d) {
  return (d?.stays || []).filter((s) => OMRA_CITIES[s.city] && Number(s.nights) > 0);
}

/** Libellé d'une formule pour le back-office : « Makkah — Nom · Madinah — Nom » (latin, sinon arabe). */
export function formulaHotelsLabel(f, cities = ["makkah", "madinah"]) {
  const parts = cities
    .map((c) => {
      const name = f?.[c]?.nameLatin || f?.[c]?.name;
      return name ? `${OMRA_CITIES[c].fr} — ${name}` : "";
    })
    .filter(Boolean);
  return parts.join(" · ") || "Omra";
}

/** Lignes chambres de la réservation (format attendu par l'API). */
export function omraRoomLines(lines, children = 0) {
  const out = ROOM_KEYS.map((type) => ({ type, qty: Math.max(0, Math.floor(Number(lines?.[type]) || 0)) }))
    .filter((l) => l.qty > 0);
  const kids = Math.max(0, Math.floor(Number(children) || 0));
  if (kids) out.push({ type: "child", qty: kids });
  return out;
}

/** Étoiles affichées (0–5). */
export const starsOf = (n) => "★".repeat(Math.max(0, Math.min(5, Number(n) || 0)));

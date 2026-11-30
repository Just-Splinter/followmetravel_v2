// Filtres de la recherche (/search) calculés sur les données des voyages :
// mois de départ, durée, départ confirmé (« garanti »), pension et étoiles des
// hôtels. Module pur (testé dans searchFilters.test.js) :
//   - tripFacts(data)      : ce qu'un voyage propose (blob `products.data`) ;
//   - searchFacets(facts)  : valeurs proposées, un filtre n'est affiché que
//                            s'il a au moins 2 valeurs (ou une valeur choisie) ;
//   - readFilters / writeFilters : filtres lus et écrits dans l'URL (lien
//                            partageable) ; le mois reprend la date choisie
//                            dans la recherche de l'accueil (?date=, ?dateTo=).
// Affichage seul : aucun prix n'est calculé ici.
import { parseDDMM } from "./dates";
import { formuleNights } from "../services/formules";

/** Durées proposées, de la plus courte à la plus longue (bornes en nuits). */
export const DURATIONS = [
  { key: "courte", max: 4 },
  { key: "semaine", min: 5, max: 8 },
  { key: "longue", min: 9 },
];
/** Pensions reconnues, dans l'ordre d'affichage. */
export const BOARDS = ["ro", "bb", "hb", "fb", "ai"];

const EMPTY = Object.freeze({ dest: "", country: "", city: "", adventures: [], months: [], durations: [], guaranteed: false, boards: [], stars: [] });
export const NO_FILTERS = EMPTY;

const ISO_DAY = /^(\d{4})-(\d{2})-(\d{2})$/;
const MONTH_KEY = /^\d{4}-(0[1-9]|1[0-2])$/;
export const isMonthKey = (v) => MONTH_KEY.test(String(v || ""));

const pad = (n) => String(n).padStart(2, "0");
const monthOf = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
const fold = (s) =>
  String(s || "")
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9؀-ۿ]+/g, " ")
    .trim();

/** Clé de pension d'un texte libre (« Demi-pension », « Half board », « DP »…), ou null. */
export function boardKey(text) {
  const s = ` ${fold(text)} `;
  if (!s.trim()) return null;
  if (/ (tout compris|all inclusive|all in|ultra all inclusive|ai) /.test(s) || s.includes("tout inclus")) return "ai";
  if (/ (pension complete|full board|pc|fb) /.test(s) || s.includes("اقامة كاملة")) return "fb";
  if (/ (demi pension|half board|dp|hb) /.test(s) || s.includes("نصف اقامة")) return "hb";
  if (/ (petit dejeuner|petits dejeuners|breakfast|lpd|bb) /.test(s) || s.includes("فطور")) return "bb";
  if (/ (logement seul|room only|sans repas|ro) /.test(s)) return "ro";
  return null;
}

/** Nuits d'un voyage : libellé de durée (« 08 Jours / 07 Nuits »), sinon formules, sinon premier départ. */
export function tripNights(data) {
  const label = String(data?.durationLabel || "");
  const n = /(\d{1,3})\s*(?:nuits?|nights?|n\b|ليال|ليلة)/i.exec(label);
  if (n) return Number(n[1]);
  const j = /(\d{1,3})\s*(?:jours?|days?|j\b|أيام|يوم)/i.exec(label);
  if (j && Number(j[1]) > 1) return Number(j[1]) - 1;
  const fromFormules = Math.max(0, ...(Array.isArray(data?.hotelCategories) ? data.hotelCategories : []).map((c) => formuleNights(c)));
  if (fromFormules > 0) return fromFormules;
  const first = (Array.isArray(data?.departureDates) ? data.departureDates : []).find((d) => parseDDMM(d?.from) && parseDDMM(d?.to));
  if (first) {
    const a = parseDDMM(first.from);
    const b = parseDDMM(first.to);
    const start = new Date(2025, a.month - 1, a.day);
    let end = new Date(2025, b.month - 1, b.day);
    if (end < start) end = new Date(2026, b.month - 1, b.day);
    const nights = Math.round((end - start) / 86400000);
    if (nights > 0) return nights;
  }
  return 0;
}

/** Durée (clé de DURATIONS) pour un nombre de nuits, ou "" si inconnu. */
export function durationKey(nights) {
  if (!(nights > 0)) return "";
  return DURATIONS.find((d) => (d.min == null || nights >= d.min) && (d.max == null || nights <= d.max))?.key || "";
}

/**
 * Départs à venir d'un voyage, sans les départs fermés : mois (« 2026-12 ») et
 * mention « garanti ». Les dates « JJ/MM » sans année désignent la prochaine
 * occurrence (comme upcomingDepartures) ; une date ISO est prise telle quelle.
 */
export function tripDepartures(dates, today = new Date()) {
  const floor = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  return (Array.isArray(dates) ? dates : [])
    .filter((d) => d && !d.closed)
    .map((d) => {
      const iso = ISO_DAY.exec(String(d.from || ""));
      let when;
      if (iso) {
        when = new Date(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3]));
        if (when < floor) return null;
      } else {
        const p = parseDDMM(d.from);
        if (!p) return null;
        when = new Date(floor.getFullYear(), p.month - 1, p.day);
        if (when < floor) when = new Date(floor.getFullYear() + 1, p.month - 1, p.day);
      }
      return { month: monthOf(when), guaranteed: !!d.guaranteed };
    })
    .filter(Boolean);
}

/** Étoiles des hôtels d'une formule : champ `stars` des hôtels, sinon le nom (« 4 Étoiles », « 5* »). */
function formuleStars(category) {
  const fromHotels = (category?.hotels || []).map((h) => Math.round(Number(h?.stars) || 0)).filter((n) => n >= 1 && n <= 5);
  if (fromHotels.length) return fromHotels;
  const m = /([1-5])\s*(?:★|\*|etoiles?|étoiles?|stars?|نجوم|نجمة)/i.exec(String(category?.label || ""));
  return m ? [Number(m[1])] : [];
}

/** Ce que propose un voyage (blob `data` du package, non traduit). */
export function tripFacts(data, today = new Date()) {
  const cats = Array.isArray(data?.hotelCategories) ? data.hotelCategories : [];
  const nights = tripNights(data);
  return {
    departures: tripDepartures(data?.departureDates, today),
    nights,
    duration: durationKey(nights),
    boards: [...new Set(cats.map((c) => boardKey(c?.board)).filter(Boolean))],
    stars: [...new Set(cats.flatMap(formuleStars))],
  };
}

const countBy = (factsList, valuesOf) => {
  const counts = new Map();
  for (const f of factsList) for (const v of new Set(valuesOf(f))) counts.set(v, (counts.get(v) || 0) + 1);
  return counts;
};

/** Valeurs d'un filtre : au moins 2 valeurs, sinon rien — sauf les valeurs choisies, toujours gardées (pour les retirer). */
function facet(counts, order, selected = []) {
  const keys = [...counts.keys()];
  const sorted = order ? order.filter((k) => keys.includes(k)) : keys.sort();
  const list = sorted.map((key) => ({ key, count: counts.get(key) }));
  for (const key of selected) if (!counts.has(key)) list.push({ key, count: 0 });
  return list.length >= 2 || selected.length ? list : [];
}

/**
 * Filtres proposés pour un catalogue (`factsList` = tripFacts de chaque voyage).
 * `guaranteed` ({ show, count }) n'est proposé que s'il départage les voyages
 * (certains ont un départ confirmé, pas tous).
 */
export function searchFacets(factsList = [], filters = EMPTY) {
  const f = { ...EMPTY, ...filters };
  const months = countBy(factsList, (t) => t.departures.map((d) => d.month));
  const withGuaranteed = factsList.filter((t) => t.departures.some((d) => d.guaranteed)).length;
  const monthList = facet(months, null, f.months);
  return {
    months: monthList.sort((a, b) => a.key.localeCompare(b.key)),
    durations: facet(countBy(factsList, (t) => (t.duration ? [t.duration] : [])), DURATIONS.map((d) => d.key), f.durations),
    guaranteed: { show: (withGuaranteed > 0 && withGuaranteed < factsList.length) || f.guaranteed, count: withGuaranteed },
    boards: facet(countBy(factsList, (t) => t.boards), BOARDS, f.boards),
    stars: facet(countBy(factsList, (t) => t.stars), [5, 4, 3, 2, 1], f.stars),
  };
}

/** Le voyage correspond-il aux filtres ? Mois et « garanti » portent sur le même départ. */
export function matchesFilters(facts, filters = EMPTY) {
  const f = { ...EMPTY, ...filters };
  if (f.months.length || f.guaranteed) {
    const ok = facts.departures.some((d) => (!f.months.length || f.months.includes(d.month)) && (!f.guaranteed || d.guaranteed));
    if (!ok) return false;
  }
  if (f.durations.length && !f.durations.includes(facts.duration)) return false;
  if (f.boards.length && !f.boards.some((b) => facts.boards.includes(b))) return false;
  if (f.stars.length && !f.stars.some((s) => facts.stars.includes(s))) return false;
  return true;
}

/** Mois couverts par les dates de l'accueil (?date=AAAA-MM-JJ, ?dateTo=…), 12 au plus. */
export function monthsBetween(from, to) {
  const a = ISO_DAY.exec(String(from || ""));
  if (!a) return [];
  const b = ISO_DAY.exec(String(to || ""));
  let y = Number(a[1]);
  let m = Number(a[2]);
  if (m < 1 || m > 12) return [];
  const end = b && `${b[1]}-${b[2]}` >= `${a[1]}-${a[2]}` ? `${b[1]}-${b[2]}` : `${a[1]}-${a[2]}`;
  const out = [];
  while (out.length < 12) {
    const key = `${y}-${pad(m)}`;
    out.push(key);
    if (key >= end) break;
    m += 1;
    if (m > 12) {
      m = 1;
      y += 1;
    }
  }
  return out;
}

const listParam = (params, key) =>
  String(params.get(key) || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
const uniq = (list) => [...new Set(list)];

/**
 * Filtres de l'URL. `mois` absent : mois des dates de l'accueil ; `mois=` (vide) :
 * le visiteur a retiré ce mois, la date reste transmise à la fiche voyage.
 */
export function readFilters(params) {
  const p = params instanceof URLSearchParams ? params : new URLSearchParams(params || "");
  const months = p.has("mois") ? listParam(p, "mois").filter(isMonthKey) : monthsBetween(p.get("date"), p.get("dateTo"));
  return {
    dest: p.get("dest") || "",
    country: p.get("country") || "",
    city: String(p.get("ville") || "").trim(),
    adventures: uniq(listParam(p, "adventures")),
    months: uniq(months),
    durations: uniq(listParam(p, "duree").filter((k) => DURATIONS.some((d) => d.key === k))),
    guaranteed: p.get("garanti") === "1",
    boards: uniq(listParam(p, "pension").filter((k) => BOARDS.includes(k))),
    stars: uniq(listParam(p, "etoiles").map(Number).filter((n) => Number.isInteger(n) && n >= 1 && n <= 5)),
  };
}

/** Nouveaux paramètres d'URL : les autres paramètres (date, adults, apercu…) sont gardés. */
export function writeFilters(params, filters) {
  const f = { ...EMPTY, ...filters };
  const next = new URLSearchParams(params instanceof URLSearchParams ? params : params || "");
  const put = (key, value) => (value ? next.set(key, value) : next.delete(key));
  put("dest", f.dest);
  put("country", f.country);
  put("ville", f.city);
  put("adventures", f.adventures.join(","));
  put("duree", f.durations.join(","));
  put("garanti", f.guaranteed ? "1" : "");
  put("pension", f.boards.join(","));
  put("etoiles", f.stars.join(","));
  const fromHome = monthsBetween(next.get("date"), next.get("dateTo"));
  const same = f.months.length === fromHome.length && f.months.every((m) => fromHome.includes(m));
  if (same) next.delete("mois");
  else next.set("mois", f.months.join(","));
  return next;
}

/** Nombre de valeurs choisies (compteur « Filtres (n) »). */
export function activeFilterCount(filters = EMPTY) {
  const f = { ...EMPTY, ...filters };
  return (f.dest ? 1 : 0) + (f.country ? 1 : 0) + (f.city ? 1 : 0) + f.adventures.length + f.months.length + f.durations.length + (f.guaranteed ? 1 : 0) + f.boards.length + f.stars.length;
}

/** Ajoute ou retire `value` d'une liste (choix multiple). */
export const toggleIn = (list, value) => (list.includes(value) ? list.filter((v) => v !== value) : [...list, value]);

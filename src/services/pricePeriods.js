// Périodes tarifaires d'un voyage (Noël, été…) — décision du gérant du 05/12/2026
// (docs/tarifs-par-depart.md § 8). Une période porte un nom, des dates (JJ/MM,
// à cheval sur l'année possible), une grille de prix par hôtel (même forme que
// `hotelSupplements` d'un départ : l'écart au prix par défaut) et les formules
// fermées pendant la période (`closedFormules`, libellés des formules).
//
// La période ne change pas le calcul des prix : elle REMPLIT les départs dont la
// date de début tombe dedans (libellé, prix par hôtel, formules fermées), avec
// les champs que l'API sait déjà lire. Ordre de priorité : prix propres au départ
// (`periodOwn`, saisis départ par départ après coup) > période > prix par défaut.
import { parseDDMM } from "../marketing/dates";
import { normLabel } from "./roomTypes";

/** Clé de tri d'un JJ/MM (mois × 100 + jour) ; null si la date est incomplète. */
const keyOf = (ddmm) => {
  const p = parseDDMM(ddmm);
  return p ? p.month * 100 + p.day : null;
};

/** La période a-t-elle des dates complètes ? */
export const periodHasDates = (p) => keyOf(p?.from) !== null && keyOf(p?.to) !== null;

/** Le JJ/MM tombe-t-il dans la période (bornes comprises, du 20/12 au 05/01 possible) ? */
export function inPeriod(ddmm, period) {
  const k = keyOf(ddmm);
  const a = keyOf(period?.from);
  const b = keyOf(period?.to);
  if (k === null || a === null || b === null) return false;
  return a <= b ? k >= a && k <= b : k >= a || k <= b;
}

/** La première période (dans l'ordre de la liste) qui contient la date de début du départ. */
export const periodOf = (d, periods = []) => (periods || []).find((p) => periodHasDates(p) && inPeriod(d?.from, p)) || null;

/** Départs dont la date de début tombe dans la période. */
export const departuresInPeriod = (departures = [], period) => (departures || []).filter((d) => inPeriod(d?.from, period));

/** Formules fermées d'un départ ou d'une période (libellés). */
export const closedFormulesOf = (x) => (Array.isArray(x?.closedFormules) ? x.closedFormules.map(String).filter((s) => s.trim()) : []);

/** Cette formule est-elle fermée sur ce départ (ou dans cette période) ? Même règle que l'API (pricing.ts). */
export const isFormuleClosed = (x, label) => closedFormulesOf(x).some((f) => normLabel(f) === normLabel(label));

/** Liste `closedFormules` après avoir coché / décoché une formule. */
export function toggleFormule(x, label, open) {
  const others = closedFormulesOf(x).filter((f) => normLabel(f) !== normLabel(label));
  return open ? others : [...others, String(label ?? "")];
}

/** Paires de périodes qui se chevauchent (la première de la liste l'emporte sur les départs communs). */
export function overlappingPeriods(periods = []) {
  const list = (periods || []).filter(periodHasDates);
  const out = [];
  for (let i = 0; i < list.length; i += 1) {
    for (let j = i + 1; j < list.length; j += 1) {
      const [a, b] = [list[i], list[j]];
      if (inPeriod(a.from, b) || inPeriod(a.to, b) || inPeriod(b.from, a) || inPeriod(b.to, a)) out.push([a, b]);
    }
  }
  return out;
}

const cloneRates = (list) => (Array.isArray(list) ? list.map((s) => ({ ...s, rooms: { ...(s.rooms || {}) } })) : []);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** Ce que la période écrit sur un départ (sans toucher aux prix d'un départ « prix propres »). */
function fromPeriod(d, p) {
  const next = { ...d, periodId: p.id };
  const name = String(p.name ?? "").trim();
  if (name) next.label = name;
  else delete next.label;
  const closed = closedFormulesOf(p);
  if (closed.length) next.closedFormules = [...closed];
  else delete next.closedFormules;
  if (!d.periodOwn) next.hotelSupplements = cloneRates(p.hotelSupplements);
  return next;
}

/** Départ sorti de sa période (période supprimée, dates changées) : il revient aux prix par défaut. */
function leavePeriod(d) {
  const next = { ...d };
  delete next.periodId;
  delete next.closedFormules;
  delete next.label;
  if (d.periodOwn) delete next.periodOwn;
  else next.hotelSupplements = [];
  return next;
}

/**
 * Départs après application des périodes. Un départ dont la date de début tombe
 * dans une période en reprend le libellé, les formules fermées et (sauf prix
 * propres) la grille de prix ; un départ qui en sort revient aux prix par défaut.
 * Les autres départs ne changent pas. Renvoie la même liste si rien ne change.
 */
export function applyPeriods(departures, periods) {
  if (!Array.isArray(departures)) return departures;
  let changed = false;
  const next = departures.map((d) => {
    const p = periodOf(d, periods);
    const out = p ? fromPeriod(d, p) : d?.periodId ? leavePeriod(d) : d;
    if (out === d || same(out, d)) return d;
    changed = true;
    return out;
  });
  return changed ? next : departures;
}

/** Nouvelle période vide (aucun écart : prix par défaut, toutes les formules proposées). */
export const newPeriod = (id) => ({ id, name: "", from: "", to: "", hotelSupplements: [], closedFormules: [] });

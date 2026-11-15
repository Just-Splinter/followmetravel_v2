// Logique pure de l'éditeur de programmes Omra (Catalogue → Omra) : lignes de
// la liste, validation, séjours, duplication. Le modèle lui-même (v2) est
// dans src/services/omra.js.
import {
  OMRA_CITIES,
  ROOM_KEYS,
  nightsBetween,
  normalizeOmra,
  omraId,
  omraMinPrice,
  emptyOmra,
  omraTitle,
  parseOmra,
} from "../../services/omra";

const toNum = (v) => {
  const n = Number(String(v ?? "").replace(/[\s  ,]/g, ""));
  return Number.isFinite(n) && n > 0 ? n : 0;
};

/** « 2026-11-25 » → « 25/11/2026 » (vide si incomplet). */
export function frDate(iso) {
  const m = String(iso || "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : "";
}

/** « 2026-11-25 » → « 25/11 ». */
export const shortDate = (iso) => frDate(iso).slice(0, 5);

/** Ajoute n jours à une date ISO. */
export function addDays(iso, n) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(iso || ""))) return "";
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + Number(n || 0));
  return d.toISOString().slice(0, 10);
}

/** Programmes Omra des documents products, ordre d'affichage puis titre. */
export function omraRows(packages) {
  return (packages || [])
    .map((doc) => parseOmra(doc))
    .filter(Boolean)
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0) || omraTitle(a, "fr").localeCompare(omraTitle(b, "fr")));
}

/** Résumé d'un programme pour la liste du dashboard. */
export function omraSummary(o) {
  const deps = (o.departures || []).filter((d) => d.from).sort((a, b) => a.from.localeCompare(b.from));
  const titleAr = o.text?.ar?.title || "";
  const titleFr = o.text?.fr?.title || "";
  return {
    titleAr,
    titleFr: titleFr || (titleAr ? "" : omraTitle(o, "fr")),
    period: [o.hijriYear && `${o.hijriYear} H`, o.year].filter(Boolean).join(" · "),
    departures: deps.map((d) => (d.to ? `${shortDate(d.from)} → ${shortDate(d.to)}` : shortDate(d.from))),
    minPrice: omraMinPrice(o),
    formulas: (o.formulas || []).length,
    draft: o.status === "draft",
  };
}

/** Nouveau programme pour le formulaire : toujours en brouillon. */
export const newOmra = (year) => ({ ...emptyOmra(year), status: "draft" });

/** Nouveau départ : Makkah puis Madinah, sans dates. */
export const emptyDeparture = () => ({
  id: omraId("d"),
  from: "",
  to: "",
  label: "",
  stays: [
    { city: "makkah", from: "", to: "", nights: 0 },
    { city: "madinah", from: "", to: "", nights: 0 },
  ],
});

export const emptyHotel = () => ({ name: "", nameLatin: "", stars: null, meals: "breakfast", orEquivalent: false, distance: "" });

export const emptyFormula = (tierId = "") => ({
  id: omraId("f"),
  tierId,
  makkah: emptyHotel(),
  madinah: emptyHotel(),
  prices: Object.fromEntries(ROOM_KEYS.map((k) => [k, 0])),
});

export const emptyFlight = () => ({ route: "", date: "", number: "", dep: "", arr: "" });

/** Séjour modifié : les nuits suivent les dates quand les deux sont renseignées. */
export function updateStay(stay, patch) {
  const next = { ...stay, ...patch };
  if ("from" in patch || "to" in patch) {
    const n = nightsBetween(next.from, next.to);
    if (n) next.nights = n;
  }
  return next;
}

/**
 * Enchaîne les dates des séjours à partir du début du départ : chaque séjour
 * commence le jour où le précédent se termine (durée = nuits).
 */
export function chainStays(dep) {
  let cursor = dep.from;
  const stays = (dep.stays || []).map((s) => {
    if (!cursor) return s;
    const from = cursor;
    const to = s.nights ? addDays(from, s.nights) : "";
    cursor = to;
    return { ...s, from, to };
  });
  return { ...dep, stays };
}

/** Nuits du voyage (dates du départ) et somme des séjours. */
export function departureNights(dep) {
  return {
    trip: nightsBetween(dep.from, dep.to),
    stays: (dep.stays || []).reduce((s, x) => s + toNum(x.nights), 0),
  };
}

/** Déplace l'élément i de `delta` (−1 / +1) ; liste inchangée hors limites. */
export function move(list, i, delta) {
  const j = i + delta;
  if (i < 0 || j < 0 || i >= list.length || j >= list.length) return list;
  const next = [...list];
  [next[i], next[j]] = [next[j], next[i]];
  return next;
}

/** Retire une gamme ; ses formules passent « sans gamme ». */
export function removeTier(o, tierId) {
  return {
    ...o,
    tiers: (o.tiers || []).filter((t) => t.id !== tierId),
    formulas: (o.formulas || []).map((f) => (f.tierId === tierId ? { ...f, tierId: "" } : f)),
  };
}

/** Texte d'une liste (une ligne par élément) → tableau propre. */
export const linesToList = (text) => String(text || "").split("\n").map((s) => s.trim()).filter(Boolean);

/** Prix saisi → nombre (0 = chambre non proposée). */
export const priceValue = toNum;

/** Copie d'un programme pour « Dupliquer » : nouveaux ids, brouillon, sans $id. */
export function duplicateOmra(o) {
  const rest = { ...o };
  delete rest.$id;
  delete rest.docTitle;
  const base = normalizeOmra({ ...rest, v: 2 });
  const suffix = { ar: " (نسخة)", fr: " (copie)", en: " (copy)" };
  const text = Object.fromEntries(
    Object.entries(base.text).map(([l, t]) => [l, { ...t, title: t.title ? `${t.title}${suffix[l] || ""}` : "" }])
  );
  return {
    ...base,
    text,
    status: "draft",
    departures: base.departures.map((d) => ({ ...d, id: omraId("d"), stays: d.stays.map((s) => ({ ...s })) })),
    formulas: base.formulas.map((f) => ({ ...f, id: omraId("f") })),
  };
}

/**
 * Erreurs bloquantes, par onglet : { departures: [msg], formulas: [msg] }.
 * Objet vide = programme enregistrable.
 */
export function validateOmra(o) {
  const errors = {};
  const push = (tab, msg) => (errors[tab] = [...(errors[tab] || []), msg]);
  const deps = o.departures || [];
  if (!deps.some((d) => d.from)) push("departures", "Ajoutez au moins un départ avec une date de début.");
  deps.forEach((d, i) => {
    if (d.from && d.to && d.to < d.from) push("departures", `Départ ${i + 1} : la date de retour précède la date de départ.`);
    if (!d.from && (d.to || d.label)) push("departures", `Départ ${i + 1} : indiquez la date de départ (ou retirez-le).`);
    (d.stays || []).forEach((s, k) => {
      if (!OMRA_CITIES[s.city]) push("departures", `Départ ${i + 1}, séjour ${k + 1} : choisissez la ville.`);
      if (s.from && s.to && s.to < s.from) push("departures", `Départ ${i + 1}, séjour ${k + 1} : la date de fin précède la date de début.`);
    });
  });
  const forms = o.formulas || [];
  if (!forms.some((f) => ROOM_KEYS.some((k) => toNum(f.prices?.[k]) > 0))) push("formulas", "Ajoutez au moins une formule avec un prix.");
  return errors;
}

/** Avertissements non bloquants (affichés dans l'onglet concerné). */
export function omraWarnings(o) {
  const warn = {};
  const push = (tab, msg) => (warn[tab] = [...(warn[tab] || []), msg]);
  (o.departures || []).forEach((d, i) => {
    const n = departureNights(d);
    if (n.trip && n.stays && n.trip !== n.stays) push("departures", `Départ ${i + 1} : ${n.stays} nuits de séjour pour ${n.trip} nuits de voyage.`);
  });
  (o.formulas || []).forEach((f, i) => {
    const priced = ROOM_KEYS.some((k) => toNum(f.prices?.[k]) > 0);
    if (priced && !f.makkah?.name && !f.madinah?.name) push("formulas", `Formule ${i + 1} : aucun hôtel renseigné.`);
  });
  return warn;
}

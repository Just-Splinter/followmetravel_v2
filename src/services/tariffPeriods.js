// Tarifs par période (décision du gérant du 08/12/2026, docs/rapports/tarifs-par-periode.html).
// Miroir de l'API : api/src/reservations/tariffs.ts (mêmes règles, mêmes clés).
//
// Un voyage « à périodes » (`tariffPeriods` présent) : chaque période (nom, dates JJ/MM,
// supplément ou prix par personne) dit quels packages (formules) et quels hôtels sont
// proposés, et à quel prix. Un départ prend tout de la plus courte période qui contient sa
// date de début. Pas de période = pas de vente. Les prix d'une période ont la forme de
// `hotel.cols` : prix aux positions des chambres, null = colonne non tarifaire (Pension…).
import { formuleMode, groupPrice } from "./formules";
import { childBand, isInfantColumn, parsePriceCell, roomCapacity, roomTypesFor } from "./roomTypes";

/** Clé d'un package dans une période : son id, sinon son libellé. */
export const tariffFormuleKey = (c) => String(c?.id ?? c?.label ?? "");
/** Clé d'un hôtel d'un package : id de la ligne, sinon id du catalogue, sinon nom. */
export const tariffHotelKey = (h) => String(h?.id ?? h?.hotelId ?? h?.name ?? "");

/** Le voyage est-il tarifé par périodes ? */
export const hasTariffs = (pkg) => Array.isArray(pkg?.tariffPeriods);

const DAYS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

/** Jour de l'année (1–365) d'un « JJ/MM » ; null si invalide. */
export function dayOfYear(ddmm) {
  const m = /^(\d{1,2})\/(\d{1,2})$/.exec(String(ddmm ?? "").trim());
  if (!m) return null;
  const day = Number(m[1]);
  const month = Number(m[2]);
  if (month < 1 || month > 12 || day < 1 || day > (month === 2 ? 29 : DAYS[month - 1])) return null;
  return DAYS.slice(0, month - 1).reduce((a, b) => a + b, 0) + Math.min(day, DAYS[month - 1]);
}

/** Jours couverts par la période (bornes comprises, passage d'année possible) ; null si dates invalides. */
export function periodLength(p) {
  const a = dayOfYear(p?.from);
  const b = dayOfYear(p?.to);
  if (a === null || b === null) return null;
  return a <= b ? b - a + 1 : 365 - a + 1 + b;
}

/** Le « JJ/MM » tombe-t-il dans la période ? */
export function inTariffPeriod(ddmm, p) {
  const k = dayOfYear(ddmm);
  const a = dayOfYear(p?.from);
  const b = dayOfYear(p?.to);
  if (k === null || a === null || b === null) return false;
  return a <= b ? k >= a && k <= b : k >= a || k <= b;
}

/** Période d'une date de début : la plus courte qui la contient (à égalité, la première). */
export function tariffPeriodFor(pkg, ddmm) {
  let best = null;
  let bestLen = Infinity;
  for (const p of Array.isArray(pkg?.tariffPeriods) ? pkg.tariffPeriods : []) {
    if (!inTariffPeriod(ddmm, p)) continue;
    const len = periodLength(p) ?? Infinity;
    if (len < bestLen) {
      best = p;
      bestLen = len;
    }
  }
  return best;
}

/** Voyage à périodes et aucune période ne couvre ce départ. */
export const isWithoutTariff = (pkg, d) => hasTariffs(pkg) && !tariffPeriodFor(pkg, d?.from);

const mergeCols = (base, own) => {
  const out = Array.isArray(base) ? [...base] : [];
  (own || []).forEach((v, i) => {
    if (v !== null && v !== undefined) out[i] = v;
  });
  return out;
};

const supplementOf = (p) => {
  const n = Number(p?.supplement);
  return Number.isFinite(n) ? Math.round(n) : 0;
};

/**
 * Le voyage tel que vendu pour ce départ (même règle que l'API) : packages et hôtels proposés,
 * prix, supplément et libellé de la période. Ancien modèle : inchangé. Sans tarif : null.
 */
export function soldPackage(pkg, departure) {
  if (!hasTariffs(pkg)) return { pkg, departure: departure ?? null, period: null };
  if (!departure) return null;
  const period = tariffPeriodFor(pkg, departure.from);
  if (!period) return null;
  const closed = [];
  const hotelCategories = (pkg.hotelCategories || []).map((c) => {
    const f = period.formules?.[tariffFormuleKey(c)];
    if (!f?.open) {
      closed.push(String(c.label ?? ""));
      return { ...c, hotels: [] };
    }
    const hotels = (c.hotels || [])
      .filter((h) => f.hotels?.[tariffHotelKey(h)]?.open)
      .map((h) => ({ ...h, cols: mergeCols(h.cols, f.hotels[tariffHotelKey(h)].cols) }));
    return { ...c, hotels };
  });
  const sold = { ...departure, supplement: supplementOf(period), label: String(period.name ?? "").trim(), hotelSupplements: [], closedFormules: closed };
  const perPerson = Number(period.pricePerPerson);
  const next = {
    ...pkg,
    ...(Number.isFinite(perPerson) && perPerson > 0 ? { basePrice: perPerson } : {}),
    hotelCategories,
    departureDates: (pkg.departureDates || []).map((d) => (d === departure ? sold : d)),
  };
  delete next.tariffPeriods;
  return { pkg: next, departure: sold, period };
}

/** Voyage sans aucun prix par chambre (vendu au prix par personne). */
export const isPerPersonTrip = (pkg) =>
  !(pkg?.hotelCategories || []).some((c) => roomTypesFor(c).some((t) => (c.hotels || []).some((h) => parsePriceCell(h?.cols?.[t.colIdx]) > 0)));

/**
 * Prix « dès » par personne d'un départ d'un voyage à périodes (comme l'API) : la chambre la
 * moins chère (lits, hors enfant) des packages et hôtels proposés, plus le supplément de la
 * période ; voyage au prix par personne : ce prix. Sans tarif : null.
 */
export function tariffFromPrice(pkg, d, tripNights = 0) {
  const sold = soldPackage(pkg, d);
  if (!sold) return null;
  let best = null;
  for (const cat of sold.pkg.hotelCategories || []) {
    const types = roomTypesFor(cat).filter((t) => !childBand(t.label) && roomCapacity(t.label));
    const hotels = cat.hotels || [];
    const groups = formuleMode(cat, tripNights) === "circuit" ? [hotels] : hotels.map((h) => [h]);
    for (const g of groups) {
      for (const t of types) {
        const unit = groupPrice(g, t.colIdx);
        if (g.length && unit > 0 && (best === null || unit < best)) best = unit;
      }
    }
  }
  const perPerson = best ?? (parsePriceCell(sold.pkg.basePrice) > 0 ? parsePriceCell(sold.pkg.basePrice) : null);
  return perPerson === null ? null : Math.max(0, perPerson + supplementOf(sold.period));
}

/**
 * Prix « à partir de » d'un voyage à périodes : le plus bas des départs en vente (pas fermés,
 * couverts par une période). null s'il n'y en a aucun.
 */
export function tariffBasePrice(pkg, tripNights = 0) {
  const prices = (pkg?.departureDates || [])
    .filter((d) => d?.from && !d.closed)
    .map((d) => tariffFromPrice(pkg, d, tripNights))
    .filter((n) => n !== null && n > 0);
  return prices.length ? Math.min(...prices) : null;
}

/* ── Éditeur ─────────────────────────────────────────────────────────── */

/**
 * Colonnes de prix (types de chambre) d'un package. Une colonne de texte (« Pension »,
 * « Catégorie / Vue » : pas un type de chambre connu, et des lettres dans ses cases) n'en est
 * pas une : elle reste dans la description de la formule, hors des grilles de prix.
 */
export function priceColumns(cat) {
  const hotels = cat?.hotels || [];
  return roomTypesFor(cat).filter((t) => {
    if (roomCapacity(t.label) || childBand(t.label)) return true;
    return !hotels.some((h) => {
      const v = String(h?.cols?.[t.colIdx] ?? "").trim();
      return /[a-zà-ÿ]/i.test(v) && !(parsePriceCell(v) > 0);
    });
  });
}

/** Positions des prix (chambres) d'un package dans `hotel.cols`. */
const priceIndexes = (cat) => priceColumns(cat).map((t) => t.colIdx);

/** Prix d'une ligne d'hôtel au format d'une période : les prix actuels de la ligne, null ailleurs. */
export function colsFromHotel(cat, h) {
  const idx = new Set(priceIndexes(cat));
  const width = Math.max(Array.isArray(h?.cols) ? h.cols.length : 0, ...[...idx].map((i) => i + 1));
  return Array.from({ length: width }, (_, i) => (idx.has(i) ? String(h?.cols?.[i] ?? "") : null));
}

/** Packages d'une période remplis avec les prix actuels de la grille (tout proposé). */
export function formulesFromGrid(pkg) {
  const out = {};
  for (const c of pkg?.hotelCategories || []) {
    out[tariffFormuleKey(c)] = { open: true, hotels: Object.fromEntries((c.hotels || []).map((h) => [tariffHotelKey(h), { open: true, cols: colsFromHotel(c, h) }])) };
  }
  return out;
}

/** Première période d'un voyage : « Toute l'année », avec les prix actuels de la grille. */
export function firstPeriod(pkg, id) {
  const perPerson = isPerPersonTrip(pkg) ? parsePriceCell(pkg?.basePrice) || null : null;
  return { id, name: "Toute l'année", from: "01/01", to: "31/12", supplement: 0, ...(perPerson ? { pricePerPerson: perPerson } : {}), formules: formulesFromGrid(pkg) };
}

/** Copie d'une période (« Dupliquer… ») : mêmes packages, hôtels et prix, dates à choisir. */
export const duplicatePeriod = (p, id, name) => ({ ...JSON.parse(JSON.stringify(p)), id, name: name ?? `${p?.name || "Période"} (copie)`, from: "", to: "" });

/** État d'un package dans la période. */
export const formuleIn = (p, cat) => p?.formules?.[tariffFormuleKey(cat)] || { open: false, hotels: {} };
/** État d'un hôtel d'un package dans la période. */
export const hotelIn = (p, cat, h) => formuleIn(p, cat).hotels?.[tariffHotelKey(h)] || { open: false, cols: [] };

/** Période après avoir (dés)activé un package. Première activation : ses hôtels, cochés, aux prix actuels. */
export function setFormuleOpen(p, cat, open) {
  const key = tariffFormuleKey(cat);
  const cur = p?.formules?.[key];
  const hotels = cur?.hotels && Object.keys(cur.hotels).length
    ? cur.hotels
    : Object.fromEntries((cat.hotels || []).map((h) => [tariffHotelKey(h), { open: true, cols: colsFromHotel(cat, h) }]));
  return { ...p, formules: { ...(p?.formules || {}), [key]: { ...(cur || {}), open, hotels } } };
}

/** Période après avoir coché / décoché un hôtel. Première fois : prix actuels de la ligne. */
export function setHotelOpen(p, cat, h, open) {
  const f = formuleIn(p, cat);
  const key = tariffHotelKey(h);
  const cur = f.hotels?.[key];
  const cols = Array.isArray(cur?.cols) && cur.cols.some((v) => v !== null && v !== "") ? cur.cols : colsFromHotel(cat, h);
  return { ...p, formules: { ...(p?.formules || {}), [tariffFormuleKey(cat)]: { ...f, hotels: { ...(f.hotels || {}), [key]: { ...(cur || {}), open, cols } } } } };
}

/** Prix saisi pour un hôtel et une chambre (texte de la case). */
export const hotelPrice = (p, cat, h, colIdx) => {
  const v = hotelIn(p, cat, h).cols?.[colIdx];
  return v === null || v === undefined ? "" : String(v);
};

/**
 * Période après la saisie d'un prix. `hotels` : les lignes à mettre au même prix (un circuit se
 * vend au prix de la formule, posé sur toutes ses étapes) ; sinon l'hôtel seul.
 */
export function setHotelPrice(p, cat, hotels, colIdx, value) {
  let next = p;
  for (const h of hotels) {
    const f = formuleIn(next, cat);
    const key = tariffHotelKey(h);
    const cur = f.hotels?.[key] || { open: true, cols: colsFromHotel(cat, h) };
    const cols = [...(cur.cols?.length ? cur.cols : colsFromHotel(cat, h))];
    while (cols.length <= colIdx) cols.push(null);
    cols[colIdx] = String(value ?? "");
    next = { ...next, formules: { ...(next.formules || {}), [tariffFormuleKey(cat)]: { ...f, hotels: { ...(f.hotels || {}), [key]: { ...cur, cols } } } } };
  }
  return next;
}

/* ── Restes de l'ancien système sur les départs ─────────────────────────── */

const legacyRates = (d) => (Array.isArray(d?.hotelSupplements) ? d.hotelSupplements : []).filter((s) => Object.values(s?.rooms || {}).some((v) => Number(v)));

/**
 * Départs d'un voyage à périodes qui portent encore un supplément, un libellé ou des prix de
 * l'ancien système : ignorés au calcul (c'est la période qui donne prix, supplément et libellé).
 */
export const legacyDepartures = (pkg) =>
  hasTariffs(pkg) ? (pkg.departureDates || []).filter((d) => Number(d?.supplement) || String(d?.label ?? "").trim() || legacyRates(d).length) : [];

const ordinal = (ddmm, today = new Date()) => {
  const k = dayOfYear(ddmm);
  const t = dayOfYear(`${today.getDate()}/${today.getMonth() + 1}`) || 1;
  return k === null ? Infinity : (k - t + 365) % 365;
};

/**
 * Transforme ces restes en périodes : chaque suite de départs consécutifs au même traitement
 * devient une période (du premier au dernier départ) qui reprend la période la plus large
 * (« Toute l'année »), plus le supplément, le libellé et les écarts de prix par hôtel du départ.
 * Renvoie { periods, departures } (départs nettoyés) ; null s'il n'y a rien à transformer.
 */
export function periodsFromLegacy(pkg, newId) {
  const legacy = legacyDepartures(pkg);
  if (!legacy.length) return null;
  const periods = Array.isArray(pkg.tariffPeriods) ? pkg.tariffPeriods : [];
  const widest = [...periods].sort((a, b) => (periodLength(b) ?? 0) - (periodLength(a) ?? 0))[0];
  const baseFormules = widest?.formules ? JSON.parse(JSON.stringify(widest.formules)) : formulesFromGrid(pkg);
  const sig = (d) => JSON.stringify([Number(d.supplement) || 0, String(d.label ?? "").trim(), legacyRates(d)]);
  const sorted = [...(pkg.departureDates || [])].sort((a, b) => ordinal(a.from) - ordinal(b.from));
  const groups = [];
  for (const d of sorted) {
    const isLegacy = legacy.includes(d);
    const last = groups[groups.length - 1];
    if (isLegacy && last && last.open && sig(last.items[0]) === sig(d)) last.items.push(d);
    else groups.push({ open: isLegacy, items: [d] });
  }
  const created = groups.filter((g) => g.open).map((g) => {
    const first = g.items[0];
    const lastDep = g.items[g.items.length - 1];
    const supp = Number(first.supplement) || 0;
    const formules = JSON.parse(JSON.stringify(baseFormules));
    // Écarts de prix par hôtel de l'ancien système, ajoutés aux prix de la période de base.
    for (const r of legacyRates(first)) {
      const cat = (pkg.hotelCategories || []).find((c) => String(c.label ?? "").trim().toLowerCase() === String(r.category ?? "").trim().toLowerCase());
      if (!cat) continue;
      const h = (cat.hotels || []).find((x) => (r.hotelId && x.hotelId ? String(x.hotelId) === String(r.hotelId) : String(x.name ?? "").trim().toLowerCase() === String(r.name ?? "").trim().toLowerCase()));
      const entry = h && formules[tariffFormuleKey(cat)]?.hotels?.[tariffHotelKey(h)];
      if (!entry) continue;
      for (const t of priceColumns(cat)) {
        const delta = Number(Object.entries(r.rooms || {}).find(([k]) => k.trim().toLowerCase() === t.label.trim().toLowerCase())?.[1]) || 0;
        if (delta && entry.cols) entry.cols[t.colIdx] = String(Math.max(0, parsePriceCell(entry.cols[t.colIdx]) + delta));
      }
    }
    const label = String(first.label ?? "").trim();
    return { id: newId(), name: label || (supp ? `Supplément ${supp > 0 ? "+" : ""}${supp} DH` : "Tarif spécial"), from: first.from, to: lastDep.from, supplement: supp, formules };
  });
  const departures = (pkg.departureDates || []).map((d) => {
    if (!legacy.includes(d)) return d;
    const out = { ...d };
    delete out.supplement;
    delete out.label;
    delete out.hotelSupplements;
    delete out.closedFormules;
    return out;
  });
  return { periods: [...periods, ...created], departures, created };
}

/** Départs dont la période est celle-ci (la plus courte qui les contient). */
export const periodDepartures = (pkg, p) => (pkg?.departureDates || []).filter((d) => tariffPeriodFor(pkg, d?.from) === p);

/** Départs du voyage sans tarif (aucune période ne les couvre). */
export const departuresWithoutTariff = (pkg) => (pkg?.departureDates || []).filter((d) => d?.from && isWithoutTariff(pkg, d));

/** Colonnes de prix enfant d'un package (tranches d'âge et bébé). */
export const childColumns = (cat) => priceColumns(cat).filter((t) => childBand(t.label) || isInfantColumn(t.label));

/** Prix effectif d'une case dans la période : celui de la période, sinon celui de la grille (comme soldPackage). */
const effectivePrice = (p, cat, h, colIdx) => {
  const own = hotelIn(p, cat, h).cols?.[colIdx];
  return parsePriceCell(own === null || own === undefined ? h?.cols?.[colIdx] : own);
};

/**
 * Prix enfant manquants (alerte de l'éditeur, décision du 20/12) : sans eux, le site ne
 * compte pas de prix enfant (petit enfant gratuit, plus grand au prix de la chambre, bébé au
 * tarif de l'agence). Par période et par package proposé :
 *   - « noColumns » : le package n'a aucune colonne enfant alors qu'un autre package du voyage en a ;
 *   - « missing » : des hôtels proposés ont une colonne enfant vide ou à 0 dans la période
 *     (circuit : le prix du circuit, une ligne).
 * `none` : aucun package du voyage n'a de colonne enfant (simple information).
 */
export function childPriceAlerts(pkg, tripNights = 0) {
  const cats = pkg?.hotelCategories || [];
  if (!hasTariffs(pkg) || isPerPersonTrip(pkg)) return { none: false, items: [] };
  const anyColumns = cats.some((c) => childColumns(c).length > 0);
  const items = [];
  for (const p of pkg.tariffPeriods) {
    for (const c of cats) {
      if (!formuleIn(p, c).open) continue;
      const cols = childColumns(c);
      if (!cols.length) {
        if (anyColumns) items.push({ periodId: p.id, period: p.name || "Sans nom", formule: c.label || "Package sans nom", kind: "noColumns" });
        continue;
      }
      const hotels = (c.hotels || []).filter((h) => hotelIn(p, c, h).open);
      const circuit = formuleMode(c, tripNights) === "circuit" && (c.hotels || []).length > 1;
      const rows = circuit ? [{ name: "Circuit", stages: c.hotels }] : hotels.map((h) => ({ name: h.name || "Hôtel sans nom", stages: [h] }));
      const missing = rows
        .map((r) => ({ hotel: r.name, columns: cols.filter((t) => !r.stages.some((h) => effectivePrice(p, c, h, t.colIdx) > 0)).map((t) => t.label.trim()) }))
        .filter((r) => r.columns.length);
      if (missing.length) items.push({ periodId: p.id, period: p.name || "Sans nom", formule: c.label || "Package sans nom", kind: "missing", hotels: missing });
    }
  }
  return { none: !anyColumns, items };
}

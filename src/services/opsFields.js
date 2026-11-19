// Champs des opérations d'un départ (vols, hôtels par étape, coûts fournisseurs) : formats
// contrôlés et corrigés à la saisie, copie d'un départ à l'autre avec décalage des dates.
// Les dates des départs sont en JJ/MM (valables chaque année), les heures en HH:MM.

export const DDMM = /^(0[1-9]|[12]\d|3[01])\/(0[1-9]|1[0-2])$/;
export const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

/** « 5/12 », « 05.12 », « 5-12 » → « 05/12 » ; le reste est rendu tel quel (puis signalé). */
export function normalizeDDMM(value) {
  const s = String(value ?? "").trim();
  const m = s.match(/^(\d{1,2})\s*[/.-]\s*(\d{1,2})$/);
  return m ? `${m[1].padStart(2, "0")}/${m[2].padStart(2, "0")}` : s;
}

/** « 09/30 », « 9h30 », « 930 », « 9.30 », « 9h » → « 09:30 » / « 09:00 ». */
export function normalizeHHMM(value) {
  const s = String(value ?? "").trim().toLowerCase();
  if (!s) return "";
  const m = s.match(/^(\d{1,2})\s*[:h./-]?\s*(\d{2})?$/);
  return m ? `${m[1].padStart(2, "0")}:${m[2] ?? "00"}` : s;
}

/** Type de chaque champ : contrôle et correction à la sortie du champ. */
export const FIELD_KIND = {
  flights: { date: "ddmm", dep: "hhmm", arr: "hhmm" },
  stays: { from: "ddmm", to: "ddmm" },
};

export function fieldError(kind, value) {
  const v = String(value ?? "").trim();
  if (!v) return null;
  if (kind === "ddmm" && !DDMM.test(v)) return "Date au format JJ/MM (ex. 08/12)";
  if (kind === "hhmm" && !HHMM.test(v)) return "Heure au format HH:MM (ex. 09:30)";
  return null;
}

export function normalizeField(kind, value) {
  if (kind === "ddmm") return normalizeDDMM(value);
  if (kind === "hhmm") return normalizeHHMM(value);
  return value;
}

// Une année de référence non bissextile suffit : les départs sont des JJ/MM sans année.
const REF = 2025;
const toDate = (ddmm) => {
  const m = String(ddmm ?? "").match(DDMM);
  return m ? new Date(Date.UTC(REF, Number(m[2]) - 1, Number(m[1]))) : null;
};
const fmt = (d) => `${String(d.getUTCDate()).padStart(2, "0")}/${String(d.getUTCMonth() + 1).padStart(2, "0")}`;

/** Écart en jours entre deux départs JJ/MM (le plus court, dans un sens ou dans l'autre de l'année). */
export function dayOffset(fromDDMM, toDDMM) {
  const a = toDate(fromDDMM);
  const b = toDate(toDDMM);
  if (!a || !b) return 0;
  let diff = Math.round((b - a) / 86_400_000);
  if (diff > 182) diff -= 365;
  if (diff < -182) diff += 365;
  return diff;
}

export function shiftDDMM(ddmm, days) {
  const d = toDate(ddmm);
  if (!d || !days) return ddmm;
  d.setUTCDate(d.getUTCDate() + days);
  return fmt(d);
}

const shiftIso = (iso, days) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(iso ?? "")) || !days) return iso;
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};

/**
 * Vols, hôtels et coûts d'un départ recopiés sur un autre : dates décalées de l'écart entre les
 * deux départs, coûts non réglés (« Réglé le » vidé).
 */
export function copyOps(source, fromDDMM, toDDMM) {
  const days = dayOffset(fromDDMM, toDDMM);
  return {
    flights: (source.flights ?? []).map((f) => ({ ...f, date: shiftDDMM(f.date, days) })),
    stays: (source.stays ?? []).map((s) => ({ ...s, from: shiftDDMM(s.from, days), to: shiftDDMM(s.to, days) })),
    supplierCosts: (source.supplierCosts ?? []).map((c) => ({ ...c, dueDate: shiftIso(c.dueDate, days), paidAt: "" })),
  };
}

export const opsCount = (d) => (d?.flights?.length || 0) + (d?.stays?.length || 0) + (d?.supplierCosts?.length || 0);

/** Voyageurs vendus par départ (dossiers actifs du package, rapprochés par leur JJ/MM de départ). */
export function soldByDeparture(reservations, packageId) {
  const out = {};
  for (const r of reservations ?? []) {
    if (r.packageId !== packageId) continue;
    if (!["pending", "confirmed", "paid"].includes(String(r.status ?? "pending"))) continue;
    const key = normalizeDDMM(r.dateFrom);
    out[key] = (out[key] || 0) + (Number(r.totalPax) || 0);
  }
  return out;
}

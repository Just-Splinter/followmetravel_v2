// Où en est le voyage, à la date LOCALE du voyageur (il est à l'étranger : son
// « aujourd'hui » n'est pas forcément celui du Maroc). Même règle que l'API
// (api/src/traveller/traveller.core.ts, tripPhase).

const DAY_MS = 86_400_000;
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

const dayNumber = (iso) => Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)) / DAY_MS;

/** AAAA-MM-JJ du jour, dans le fuseau de l'appareil. */
export function localToday(now = new Date()) {
  const p = (n) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}`;
}

export function tripPhase(start, end, today) {
  const s0 = typeof start === "string" ? start.slice(0, 10) : "";
  if (!ISO_DAY.test(s0) || !ISO_DAY.test(today)) return { phase: "unknown", day: null, daysToGo: null, totalDays: null };
  const s = dayNumber(s0);
  const e0 = typeof end === "string" ? end.slice(0, 10) : "";
  const e = ISO_DAY.test(e0) ? Math.max(dayNumber(e0), s) : s;
  const t = dayNumber(today);
  const totalDays = e - s + 1;
  if (t < s) return { phase: "before", day: null, daysToGo: s - t, totalDays };
  if (t > e) return { phase: "after", day: null, daysToGo: null, totalDays };
  return { phase: "during", day: t - s + 1, daysToGo: null, totalDays };
}

/** Jour N du programme : par son numéro, sinon par sa position. */
export function programDay(days, n) {
  if (!Array.isArray(days) || !n || n < 1) return null;
  return days.find((d) => String(d.num) === String(n)) ?? days[n - 1] ?? null;
}

/** Numéro WhatsApp pour wa.me : chiffres seuls, préfixe 212 pour un numéro marocain en 0. */
export function waNumber(phone) {
  const digits = String(phone || "").replace(/\D/g, "");
  if (!digits) return "";
  if (digits.startsWith("00")) return digits.slice(2);
  if (digits.startsWith("0") && digits.length === 10) return `212${digits.slice(1)}`;
  return digits;
}

export const waLink = (phone, text) => {
  const n = waNumber(phone);
  return n ? `https://wa.me/${n}${text ? `?text=${encodeURIComponent(text)}` : ""}` : "";
};

/** Destinations retenues par la recherche (budget total pour le groupe, prix « dès » par personne). */
export function withinBudget(country, travelers, budget) {
  if (!budget || !country?.fromPriceMad) return true;
  return country.fromPriceMad * Math.max(1, travelers || 1) <= budget;
}

export const STATUS_GROUPS = {
  all: () => true,
  free: (c) => c.entryStatus === "visa_free",
  simple: (c) => c.entryStatus === "evisa" || c.entryStatus === "visa_on_arrival",
  visa: (c) => c.entryStatus === "visa",
};

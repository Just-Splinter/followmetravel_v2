/* Year-less "DD/MM" departure dates are evergreen: an entry whose day/month
   has already passed this year refers to next year's occurrence. The legacy
   viewer dropped past entries entirely, leaving packages unbookable for most
   of the year. Labels (and the reservation payload) keep the raw strings. */

export function daysInMonth(month) {
  if (month === 2) return 28;
  if ([4, 6, 9, 11].includes(month)) return 30;
  return 31;
}

/**
 * Parse a "DD/MM" string, rejecting anything JS's `Date` would otherwise
 * silently overflow-normalize (e.g. "31/02" or "99/13" rolling into some
 * other month/year instead of being treated as invalid).
 */
export function parseDDMM(str) {
  const m = /^(\d{1,2})\/(\d{1,2})$/.exec(String(str || "").trim());
  if (!m) return null;
  const day = Number(m[1]);
  const month = Number(m[2]);
  if (month < 1 || month > 12) return null;
  if (day < 1 || day > daysInMonth(month)) return null;
  return { day, month };
}

export const formatDDMM = (day, month) =>
  `${String(day).padStart(2, "0")}/${String(month).padStart(2, "0")}`;

export function upcomingDepartures(dates) {
  const today = new Date();
  const floor = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  return (dates || [])
    .map((d) => {
      const parsed = parseDDMM(d.from);
      if (!parsed) return null;
      let when = new Date(today.getFullYear(), parsed.month - 1, parsed.day);
      if (when < floor) when = new Date(today.getFullYear() + 1, parsed.month - 1, parsed.day);
      return { ...d, when };
    })
    .filter(Boolean)
    .sort((a, b) => a.when - b.when);
}

/**
 * Date ISO du retour d'un départ : « JJ/MM » de fin rapporté à l'année du
 * départ (`startIso`), ou à l'année suivante s'il tombe avant (27/12 → 04/01).
 */
export function departureEndIso(startIso, to) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(startIso || ""));
  const end = parseDDMM(to);
  if (!m || !end) return "";
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const year = end.month < mo || (end.month === mo && end.day < d) ? y + 1 : y;
  return `${year}-${String(end.month).padStart(2, "0")}-${String(end.day).padStart(2, "0")}`;
}

/**
 * Regroupe des départs par mois (« 2026-12 »), dans l'ordre où ils arrivent.
 * `isoOf(item)` donne la date ISO du départ ; sans date, l'élément va dans un
 * groupe de clé "" (affiché sans titre de mois).
 * @returns {Array<{ key: string, items: Array<{ item: any, index: number }> }>}
 */
export function groupByMonth(list, isoOf) {
  const groups = [];
  const byKey = new Map();
  (list || []).forEach((item, index) => {
    const m = /^(\d{4})-(\d{2})/.exec(String(isoOf(item) || ""));
    const key = m ? `${m[1]}-${m[2]}` : "";
    let g = byKey.get(key);
    if (!g) {
      g = { key, items: [] };
      byKey.set(key, g);
      groups.push(g);
    }
    g.items.push({ item, index });
  });
  return groups;
}

/**
 * Période d'un voyage d'après ses départs (dates ISO « AAAA-MM-JJ ») : les mois, pas les dates
 * exactes. 1 à 3 mois : « Décembre 2026 · Janvier 2027 » (l'année une fois par année) ; au-delà,
 * `range` (« De {a} à {b} ») avec le premier et le dernier mois. Vide sans départ.
 */
export function departureMonthsLabel(isoList, locale = "fr", range = "{a} – {b}") {
  const tag = locale === "ar" ? "ar-MA" : locale === "en" ? "en-GB" : "fr-FR";
  const months = [...new Set((isoList || []).filter((d) => /^\d{4}-\d{2}/.test(d || "")).map((d) => d.slice(0, 7)))].sort();
  if (!months.length) return "";
  const at = (ym) => new Date(Date.UTC(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)) - 1, 1));
  const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
  const name = (ym, withYear, upper = true) => {
    const s = new Intl.DateTimeFormat(tag, { month: "long", ...(withYear ? { year: "numeric" } : {}), timeZone: "UTC" }).format(at(ym));
    return upper ? cap(s) : s;
  };
  if (months.length > 3) return cap(range.replace("{a}", name(months[0], true, false)).replace("{b}", name(months[months.length - 1], true, false)));
  // L'année seulement sur le dernier mois de chaque année : « Mars · Avril 2027 ».
  return months.map((ym, i) => name(ym, i === months.length - 1 || months[i + 1].slice(0, 4) !== ym.slice(0, 4))).join(" · ");
}

// Villes d'un voyage, pour la recherche de l'accueil (« Istanbul », « Louxor »…)
// et le filtre ?ville= de /search. La destination reste le pays (décision du
// gérant du 28/11) : les villes ne sont jamais des destinations, elles sont
// lues dans les voyages en ligne. Module pur (tripPlaces.test.js).
//   - circuit : villes des hôtels, étape par étape (« Assouan - Louxor » = 2 villes) ;
//   - séjour  : la ville du titre (« Séjour à Dubaï ») — les hôtels au choix
//               sont souvent des quartiers (Bur Dubaï, Al Barsha) ; sans ville
//               dans le titre, celles des hôtels.
import { formuleMode } from "../services/formules";
import { tripDepartures, tripNights } from "./searchFilters";

/** Texte replié pour comparer (accents, casse, ponctuation). */
export const foldPlace = (s) =>
  String(s || "")
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9؀-ۿ]+/g, " ")
    .trim();

const SPLIT = /\s+[-–—/]\s+|\s*[,;&+]\s*|\s+et\s+/i;
// « Séjour à Istanbul 8J/7N », « Week-end à Marrakech », « Escapade au Caire ».
const TITLE_CITY = /(?:^|\s)(?:à|a|au|aux)\s+((?:le |la |les )?[A-ZÀ-ÖØ-Ý][\p{L}'’-]*(?:\s+[A-ZÀ-ÖØ-Ý][\p{L}'’-]*){0,2})/u;

const clean = (s) => String(s || "").replace(/\s+/g, " ").trim();

/** Ville citée dans le titre (« Séjour à Istanbul 8J/7N » → « Istanbul »), ou "". */
export function titleCity(title) {
  const m = TITLE_CITY.exec(String(title || ""));
  return m ? clean(m[1].replace(/^(le|la|les)\s/i, (x) => x.charAt(0).toUpperCase() + x.slice(1))) : "";
}

/** Villes listées après « : » dans le titre (« Grand Tour du Sud : Merzouga & Ouarzazat 4J/3N »). */
export function titleList(title) {
  const i = String(title || "").indexOf(":");
  if (i < 0) return [];
  return String(title)
    .slice(i + 1)
    .replace(/\d+\s*[jJ]\s*\/\s*\d+\s*[nN].*$/, "")
    .split(SPLIT)
    .map(clean)
    .filter((w) => /^[A-ZÀ-ÖØ-Ý]/.test(w) && w.split(" ").length <= 3);
}

/**
 * Villes d'un voyage (blob `data` du package + titre et pays du document),
 * sans doublon ni le nom du pays.
 */
export function tripCities(data, title = "", country = "") {
  const cats = Array.isArray(data?.hotelCategories) ? data.hotelCategories : [];
  const nights = tripNights(data);
  const circuit = cats.some((c) => formuleMode(c, nights) === "circuit");
  const fromHotels = cats.flatMap((c) => (c?.hotels || []).map((h) => h?.city)).flatMap((c) => String(c || "").split(SPLIT));
  const fromTitle = titleCity(title);
  const list = circuit || !fromTitle ? [fromTitle, ...titleList(title), ...fromHotels] : [fromTitle];
  const seen = new Set([foldPlace(country), ""]);
  const out = [];
  for (const raw of list) {
    const name = clean(raw);
    const key = foldPlace(name);
    if (seen.has(key) || name.length < 3 || /\d/.test(name)) continue;
    seen.add(key);
    out.push(name.charAt(0).toUpperCase() + name.slice(1));
  }
  return out;
}

/** Le voyage passe-t-il par `city` ? Ville du voyage ou nom cité dans le titre. */
export function visitsCity(trip, city) {
  const q = foldPlace(city);
  if (!q) return true;
  if ((trip.cities || []).some((c) => foldPlace(c) === q)) return true;
  return ` ${foldPlace(trip.title)} `.includes(` ${q} `);
}

/** Villes de tout le catalogue avec leur nombre de voyages, les plus fréquentes d'abord. */
export function cityIndex(trips = []) {
  const map = new Map();
  for (const t of trips) {
    for (const name of t.cities || []) {
      const key = foldPlace(name);
      const cur = map.get(key) || { name, count: 0 };
      cur.count += 1;
      map.set(key, cur);
    }
  }
  return [...map.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, "fr"));
}

const parseData = (p) => {
  if (p?.data && typeof p.data === "object") return p.data;
  try {
    return JSON.parse(p?.data || "{}") || {};
  } catch {
    return {};
  }
};

/**
 * Voyages du catalogue (documents `products` déjà filtrés par l'API : en ligne
 * seulement), réduits à ce que la recherche et les sections de l'accueil
 * utilisent : { id, title, country, cities, img }. Les fiches techniques du
 * site (agence, contact…) sont écartées par `isSiteDoc`.
 */
export function catalogTrips(packages = [], isSiteDoc = () => false) {
  return (packages || [])
    .filter((p) => p && !isSiteDoc(p))
    .map((p) => {
      const data = parseData(p);
      const title = p.title || data.destination || "";
      return {
        id: p.$id, title, country: p.country || "", cities: tripCities(data, title, p.country || ""), img: data.heroBg || "",
        // Mois (AAAA-MM) des prochains départs ouverts.
        months: [...new Set(tripDepartures(data.departureDates).map((d) => d.month))],
      };
    })
    .filter((t) => t.id && t.title);
}

/** Mois de départ du catalogue, dans l'ordre, avec le nombre de voyages : [{ key: "2027-01", count }]. */
export function tripMonths(trips = [], max = 12) {
  const counts = new Map();
  for (const t of trips || []) for (const m of t.months || []) counts.set(m, (counts.get(m) || 0) + 1);
  return [...counts.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .slice(0, max)
    .map(([key, count]) => ({ key, count }));
}

/** Photos distinctes des voyages (couvertures), dans l'ordre du catalogue. */
export const tripPhotos = (trips = []) => [...new Set((trips || []).map((t) => t.img).filter(Boolean))];

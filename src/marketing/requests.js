// Demandes « sur demande » du site : billet d'avion, hôtel, voyage sur mesure
// (avec son type). Envoyées comme demandes de devis par l'endpoint existant
// (POST /v1/leads, source « quote ») : prospect dans l'app des conseillers,
// e-mail et notification à l'équipe. L'API n'est pas modifiée : les 4 champs
// structurés (destination, period, travelers, budget) gardent leur sens, le
// reste de la demande va dans le message, en français pour l'équipe.
// Module pur (testé dans requests.test.js).

export const REQUEST_PATHS = {
  flight: "/demande/billet",
  hotel: "/demande/hotel",
  custom: "/sur-mesure",
  group: "/sur-mesure?type=groupe",
};

/** Types de voyage du formulaire sur mesure (clé dans l'URL ?type=, libellé pour l'équipe). */
export const TRIP_TYPES = [
  ["noces", "Voyage de noces"],
  ["famille", "En famille"],
  ["luxe", "Luxe"],
  ["aventure", "Aventure"],
  ["circuit-prive", "Circuit privé"],
  ["groupe", "Groupe / entreprise"],
  ["autre", "Autre"],
];
const TRIP_TYPE_FR = Object.fromEntries(TRIP_TYPES);
export const isTripType = (v) => Object.hasOwn(TRIP_TYPE_FR, String(v || ""));

export const CABINS = [
  ["eco", "Économique"],
  ["premium", "Premium économique"],
  ["business", "Affaires"],
  ["first", "Première"],
];
export const HOTEL_CATEGORIES = [
  ["any", "Indifférent"],
  ["3", "3 étoiles"],
  ["4", "4 étoiles"],
  ["5", "5 étoiles"],
];
const LANG_FR = { fr: "français", en: "anglais", ar: "arabe" };

export const EMPTY_FLIGHT = { from: "", to: "", trip: "rt", depart: "", ret: "", adults: "1", children: "0", infants: "0", cabin: "eco", name: "", phone: "", email: "", message: "" };
export const EMPTY_HOTEL = { destination: "", checkin: "", checkout: "", rooms: "1", adults: "2", children: "0", category: "any", budget: "", name: "", phone: "", email: "", message: "" };

const ISO_DAY = /^(\d{4})-(\d{2})-(\d{2})$/;
const EMAIL = /^[^\s@<>",;]+@[^\s@<>",;]+\.[^\s@<>",;]+$/;
const str = (v) => String(v ?? "").trim();
const int = (v) => (/^\d+$/.test(str(v)) ? Number(str(v)) : NaN);
const isDay = (v) => {
  const m = ISO_DAY.exec(str(v));
  if (!m) return false;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return d.getMonth() === Number(m[2]) - 1 && d.getDate() === Number(m[3]);
};
/** « 2026-12-14 » → « 14/12/2026 ». */
export const frDay = (iso) => {
  const m = ISO_DAY.exec(str(iso));
  return m ? `${m[3]}/${m[2]}/${m[1]}` : str(iso);
};
/** Nuits entre deux dates ISO (0 si incomplet ou dans le désordre). */
export function nightsBetween(a, b) {
  if (!isDay(a) || !isDay(b)) return 0;
  const [ya, ma, da] = a.split("-").map(Number);
  const [yb, mb, db] = b.split("-").map(Number);
  const n = Math.round((Date.UTC(yb, mb - 1, db) - Date.UTC(ya, ma - 1, da)) / 86400000);
  return n > 0 ? n : 0;
}
const plural = (n, one, many) => `${n} ${n > 1 ? many : one}`;

/** Erreurs communes : nom, e-mail, téléphone (le conseiller rappelle avec un prix ferme). */
function contactErrors(f) {
  const er = {};
  if (!str(f.name)) er.name = "required";
  if (!str(f.email)) er.email = "required";
  else if (!EMAIL.test(str(f.email)) || str(f.email).length > 200) er.email = "email";
  if (str(f.phone).replace(/\D/g, "").length < 8) er.phone = str(f.phone) ? "phone" : "required";
  return er;
}

/**
 * Erreurs d'une demande de billet : { champ: code } (vide = valide).
 * Codes : required, email, phone, past (date passée), order (retour avant l'aller),
 * count (nombre invalide), infants (plus de bébés que d'adultes).
 */
export function flightErrors(f, today) {
  const er = {};
  if (!str(f.from)) er.from = "required";
  if (!str(f.to)) er.to = "required";
  if (!isDay(f.depart)) er.depart = "required";
  else if (today && f.depart < today) er.depart = "past";
  if (f.trip !== "ow") {
    if (!isDay(f.ret)) er.ret = "required";
    else if (isDay(f.depart) && f.ret < f.depart) er.ret = "order";
  }
  const adults = int(f.adults);
  const children = int(f.children);
  const infants = int(f.infants);
  if (!(adults >= 1 && adults <= 50)) er.adults = "count";
  if (!(children >= 0 && children <= 50)) er.children = "count";
  if (!(infants >= 0 && infants <= 50)) er.infants = "count";
  else if (adults >= 1 && infants > adults) er.infants = "infants";
  return { ...er, ...contactErrors(f) };
}

/** Erreurs d'une demande d'hôtel (mêmes codes). */
export function hotelErrors(f, today) {
  const er = {};
  if (!str(f.destination)) er.destination = "required";
  if (!isDay(f.checkin)) er.checkin = "required";
  else if (today && f.checkin < today) er.checkin = "past";
  if (!isDay(f.checkout)) er.checkout = "required";
  else if (isDay(f.checkin) && f.checkout <= f.checkin) er.checkout = "order";
  const rooms = int(f.rooms);
  const adults = int(f.adults);
  const children = int(f.children);
  if (!(rooms >= 1 && rooms <= 30)) er.rooms = "count";
  if (!(adults >= 1 && adults <= 90)) er.adults = "count";
  else if (rooms >= 1 && adults < rooms) er.adults = "rooms";
  if (!(children >= 0 && children <= 60)) er.children = "count";
  return { ...er, ...contactErrors(f) };
}

const contact = (f) => ({ name: str(f.name).slice(0, 120), email: str(f.email).toLowerCase(), phone: str(f.phone).slice(0, 40) });
const finish = (lines, f, locale) =>
  [...lines, LANG_FR[locale] ? `Langue du site : ${LANG_FR[locale]}` : "", str(f.message) ? `\nMessage du client :\n${str(f.message).slice(0, 1000)}` : ""]
    .filter(Boolean)
    .join("\n");

/** Corps POST /v1/leads d'une demande de billet d'avion. */
export function flightLead(f, locale = "fr") {
  const oneWay = f.trip === "ow";
  const adults = int(f.adults) || 1;
  const children = int(f.children) || 0;
  const infants = int(f.infants) || 0;
  const pax = [plural(adults, "adulte", "adultes"), children && `${plural(children, "enfant", "enfants")} (2-11 ans)`, infants && `${plural(infants, "bébé", "bébés")} (moins de 2 ans)`].filter(Boolean).join(", ");
  const cabin = Object.fromEntries(CABINS)[f.cabin] || CABINS[0][1];
  return {
    source: "quote",
    subject: "Demande de billet d'avion",
    ...contact(f),
    destination: `Vol ${str(f.from)} → ${str(f.to)}`.slice(0, 120),
    period: oneWay ? `${frDay(f.depart)} (aller simple)` : `${frDay(f.depart)} → ${frDay(f.ret)}`,
    travelers: String(adults + children + infants),
    message: finish(
      [
        "Demande de billet d'avion (sur demande, prix à confirmer par un conseiller)",
        `Trajet : ${oneWay ? "aller simple" : "aller-retour"}`,
        `Départ : ${str(f.from)}`,
        `Destination : ${str(f.to)}`,
        `Aller : ${frDay(f.depart)}`,
        oneWay ? "" : `Retour : ${frDay(f.ret)}`,
        `Voyageurs : ${pax}`,
        `Classe : ${cabin}`,
      ].filter(Boolean),
      f,
      locale,
    ),
  };
}

/** Corps POST /v1/leads d'une demande d'hôtel. */
export function hotelLead(f, locale = "fr") {
  const rooms = int(f.rooms) || 1;
  const adults = int(f.adults) || 1;
  const children = int(f.children) || 0;
  const nights = nightsBetween(f.checkin, f.checkout);
  const category = Object.fromEntries(HOTEL_CATEGORIES)[f.category] || HOTEL_CATEGORIES[0][1];
  const budget = str(f.budget).slice(0, 120);
  return {
    source: "quote",
    subject: "Demande d'hôtel",
    ...contact(f),
    destination: `Hôtel ${str(f.destination)}`.slice(0, 120),
    period: `${frDay(f.checkin)} → ${frDay(f.checkout)}${nights ? ` (${plural(nights, "nuit", "nuits")})` : ""}`,
    travelers: String(adults + children),
    budget,
    message: finish(
      [
        "Demande d'hôtel (sur demande, prix à confirmer par un conseiller)",
        `Destination : ${str(f.destination)}`,
        `Arrivée : ${frDay(f.checkin)}`,
        `Départ : ${frDay(f.checkout)}${nights ? ` (${plural(nights, "nuit", "nuits")})` : ""}`,
        `Chambres : ${rooms}`,
        `Voyageurs : ${[plural(adults, "adulte", "adultes"), children && plural(children, "enfant", "enfants")].filter(Boolean).join(", ")}`,
        `Catégorie souhaitée : ${category}`,
        budget ? `Budget : ${budget}` : "",
      ].filter(Boolean),
      f,
      locale,
    ),
  };
}

/**
 * Demande « voyage sur mesure » (formulaire CustomTrip) : les champs du
 * formulaire tels quels, le type de voyage en tête du message et dans l'objet.
 */
export function customTripLead(data, tripType = "") {
  const label = TRIP_TYPE_FR[tripType] || "";
  const message = [label ? `Type de voyage : ${label}` : "", str(data.message)].filter(Boolean).join("\n");
  return {
    source: "quote",
    ...data,
    ...(label ? { subject: `Voyage sur mesure — ${label}` } : {}),
    message,
  };
}

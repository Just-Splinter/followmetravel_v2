// Liens entrants de la page de réservation → valeurs de départ du parcours.
// Nouveaux paramètres : ?date=AAAA-MM-JJ&adults=2&ages=4,9&h=<hotelId>
// (Omra : &men=1&women=2). Anciens liens toujours acceptés (fiche voyage,
// assistant chat/WhatsApp, devis de l'app) : ?depart=<n> (rang du départ),
// ?children=<n>, ?formule=<n>&hotel=<n> (rangs dans les formules du voyage),
// ?date= une date souhaitée quelconque (formulaire d'accueil).
import { MAX_CHILD_AGE, isIsoDay, nearestDeparture } from "../../services/bookingLogic";

const int = (v) => (v === null || v === undefined || v === "" || isNaN(Number(v)) ? null : Math.floor(Number(v)));

/**
 * @param {URLSearchParams} q
 * @param {{ departures: Array<{date:string, closed?:boolean}>, hotelCategories?: Array }} ctx
 */
export function bookingPrefill(q, { departures = [], hotelCategories = [] } = {}) {
  const wanted = q.get("date");
  let date = "";
  if (wanted && departures.some((d) => d.date === wanted)) date = wanted;
  else if (wanted) date = nearestDeparture(departures, isIsoDay(wanted) ? wanted : String(wanted).slice(0, 10)) || "";
  const idx = int(q.get("depart"));
  if (!date && idx !== null && departures[idx]) date = departures[idx].date;

  const agesParam = q.get("ages");
  const allAges = agesParam
    ? agesParam.split(",").map((a) => (a.trim() === "" ? "" : Math.max(0, Math.min(17, int(a) ?? 0)))).slice(0, 10)
    : Array.from({ length: Math.max(0, Math.min(10, int(q.get("children")) || 0)) }, () => "");
  // À partir de 12 ans (MAX_CHILD_AGE + 1), un voyageur compte comme adulte (lien du Concierge, devis de l'app).
  const ages = allAges.filter((a) => a === "" || a <= MAX_CHILD_AGE);
  const teens = allAges.length - ages.length;
  const adultsParam = int(q.get("adults"));

  let hotelId = q.get("h") || "";
  const f = int(q.get("formule"));
  const h = int(q.get("hotel"));
  if (!hotelId && f !== null && h !== null) hotelId = String(hotelCategories?.[f]?.hotels?.[h]?.hotelId || "");

  return {
    date,
    // Sans « adults » dans le lien, le parcours part de 2 adultes : les ados s'y ajoutent.
    adults: adultsParam ? adultsParam + teens : teens ? 2 + teens : undefined,
    men: int(q.get("men")) ?? undefined,
    women: int(q.get("women")) ?? undefined,
    ages,
    hotelId,
    formulaId: q.get("formula") || "",
    // Attribution : lien envoyé par l'assistant (?conv=) ou par un devis de l'app (?quote=).
    conversationId: q.get("conv") || "",
    quoteId: q.get("quote") || "",
  };
}

/** Lien vers la page de réservation d'un voyage, depuis la fiche. */
export function tripBookingPath(id, { date, adults, children, hotelId } = {}) {
  const q = new URLSearchParams();
  if (date) q.set("date", date);
  if (adults) q.set("adults", String(adults));
  if (children) q.set("children", String(children));
  if (hotelId) q.set("h", hotelId);
  const qs = q.toString();
  return `/reserver/${encodeURIComponent(id)}${qs ? `?${qs}` : ""}`;
}

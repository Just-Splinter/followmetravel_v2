// Parcours de réservation client (docs/parcours-reservation.md, contrat §10) :
// logique pure, sans React ni réseau — normalisation des réponses de l'API,
// voyageurs par âge, places Omra, récapitulatif, comptes à rebours, frise du
// dossier, pièces exigées, validation des coordonnées. Le serveur recalcule
// tout : ces chiffres ne servent qu'à l'affichage.

const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
const str = (v) => (v === null || v === undefined ? "" : String(v));
const arr = (v) => (Array.isArray(v) ? v : []);
const pick = (...values) => values.find((v) => v !== undefined && v !== null && v !== "");
const jsonList = (v) => {
  if (Array.isArray(v)) return v;
  if (typeof v !== "string" || !v.trim()) return [];
  try {
    const parsed = JSON.parse(v);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
};

/** Champ objet d'un document (objet ou JSON en texte), sinon null. */
export function asObject(v) {
  if (v && typeof v === "object" && !Array.isArray(v)) return v;
  if (typeof v !== "string" || !v.trim()) return null;
  try {
    const o = JSON.parse(v);
    return o && typeof o === "object" && !Array.isArray(o) ? o : null;
  } catch {
    return null;
  }
}

export const MAX_TRAVELERS = 20;
/** Enfant : jusqu'à 11 ans (décision du gérant du 20/12, comme la colonne « -12 ans ») ; à partir de 12 ans, adulte. */
export const MAX_CHILD_AGE = 11;

/* ─── Dates ───────────────────────────────────────────────────────────── */

/** Date locale → « AAAA-MM-JJ » (sans passer par UTC). */
export function toIsoDay(d) {
  if (!(d instanceof Date) || isNaN(d)) return "";
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
export const isIsoDay = (v) => ISO_DAY.test(str(v));

/**
 * Départs proposés au client, triés, au format commun du parcours :
 * `{ date, to, label, remaining, supplement, guaranteed, closed }`.
 * - voyage : `departureDates` « JJ/MM » résolus (upcomingDepartures, champ
 *   `when`) + disponibilité publique (`start` ISO calculé par l'API) ;
 * - Omra : départs ISO (`from` / `to`).
 * Départs passés retirés ; `today` = « AAAA-MM-JJ ».
 */
export function departureOptions({ trip = [], availability = [], omra = [] } = {}, today = toIsoDay(new Date())) {
  const fromTrip = trip.map((d) => {
    const a = availability.find((x) => x.from === d.from && (!d.to || x.to === d.to)) || null;
    return {
      date: isIsoDay(a?.start) ? a.start : toIsoDay(d.when),
      to: isIsoDay(a?.end) ? a.end : "",
      label: `${d.from} → ${d.to}`,
      remaining: a && a.remaining !== null && a.remaining !== undefined ? num(a.remaining) : null,
      supplement: num(a ? a.supplement : d.supplement),
      guaranteed: !!(a ? a.guaranteed : d.guaranteed),
      closed: !!(a ? a.closed : d.closed),
      // Prix « dès » par personne du départ et libellé (« Haute saison · Noël ») : API, si fournis.
      fromPrice: a && a.fromPrice !== null && a.fromPrice !== undefined && num(a.fromPrice) > 0 ? num(a.fromPrice) : null,
      season: a && a.label ? String(a.label) : "",
    };
  });
  const fromOmra = omra
    .filter((d) => isIsoDay(d.from))
    .map((d) => ({ date: d.from, to: isIsoDay(d.to) ? d.to : "", label: "", remaining: null, supplement: num(d.supplement), guaranteed: !!d.guaranteed, closed: !!d.closed }));
  const seen = new Set();
  return [...fromTrip, ...fromOmra]
    .filter((d) => d.date && d.date >= today)
    .filter((d) => (seen.has(d.date) ? false : seen.add(d.date)))
    .sort((a, b) => a.date.localeCompare(b.date));
}

/** Départ ouvert le plus proche d'une date souhaitée (formulaire d'accueil), ou null. */
export function nearestDeparture(options, wanted) {
  const open = options.filter((d) => !d.closed);
  if (!open.length || !isIsoDay(wanted)) return null;
  const t = Date.parse(wanted);
  return open.reduce((best, d) => (Math.abs(Date.parse(d.date) - t) < Math.abs(Date.parse(best.date) - t) ? d : best), open[0]).date;
}

/* ─── Voyageurs ───────────────────────────────────────────────────────── */

/** Âges saisis → entiers 0..17 (une case par enfant ; vide = pas encore saisi). */
export const childAges = (ages) => arr(ages).map((a) => (a === "" || a === null || a === undefined ? null : Math.max(0, Math.min(MAX_CHILD_AGE, Math.floor(num(a))))));
export const agesComplete = (ages) => childAges(ages).every((a) => a !== null);
/** Bébé : moins de `infantMaxAge` ans (2 par défaut), sans lit. */
export const isInfant = (age, infantMaxAge = 2) => age !== null && age < infantMaxAge;

/** Groupe → query de stay-options (contrat §10). */
export function stayQuery({ kind, date, adults = 0, men = 0, women = 0, ages = [], formulaId }) {
  const children = childAges(ages).filter((a) => a !== null).join(",");
  const base = { date: String(date), ...(children ? { children } : {}) };
  if (kind === "omra") return { ...base, men: String(num(men)), women: String(num(women)), ...(formulaId ? { formulaId: String(formulaId) } : {}) };
  return { ...base, adults: String(num(adults)) };
}

/* ─── Choix du séjour ─────────────────────────────────────────────────── */

export const DOCUMENT_KINDS = ["passport", "cin", "passport_or_cin", "photo", "vaccine", "other"];

/**
 * Pièce exigée : "passport" ou { kind: "other", label } → { kind, label }. Plusieurs pièces « autre »
 * (miroir de parseRequiredDocuments de l'API) : la 1re dépose sous « other », les suivantes
 * (libellé non vide et distinct, 5 au plus) sous « other2 »… (`slot`).
 */
export const MAX_OTHER_DOCUMENTS = 5;
export function normalizeRequiredDocs(list) {
  const seen = [];
  return arr(list)
    .map((d) => (typeof d === "string" ? { kind: d, label: "" } : { kind: str(d?.kind || d?.type), label: str(d?.label) }))
    .filter((d) => DOCUMENT_KINDS.includes(d.kind))
    .map((d) => {
      const label = d.label.trim().toLowerCase();
      if (d.kind !== "other" || !label || seen.includes(label) || seen.length >= MAX_OTHER_DOCUMENTS) return d;
      seen.push(label);
      return seen.length > 1 ? { ...d, slot: `other${seen.length}` } : d;
    });
}

/** Emplacement de dépôt d'une pièce exigée (« other2 » pour la 2e pièce « autre »). */
export const docSlot = (d) => d?.slot || d?.kind;

/** Réponse de GET /v1/packages/:id/stay-options → forme sûre (champs manquants tolérés). */
export function normalizeStayOptions(raw) {
  const r = raw && typeof raw === "object" ? raw : {};
  const dep = r.departure || {};
  const pax = r.pax || {};
  const children = arr(pax.children).map((c) => (typeof c === "object" ? { age: num(c?.age), band: str(c?.band) } : { age: num(c), band: "" }));
  const hotels = arr(r.hotels)
    .map((h) => ({
      hotelId: str(h.hotelId),
      name: str(h.name),
      city: str(h.city),
      stars: Math.max(0, Math.min(5, Math.round(num(h.stars)))),
      nights: num(h.nights),
      photo: str(h.photo),
      // Galerie de la fiche hôtel ({ url, alt } ; une simple liste d'URL est aussi acceptée).
      photos: arr(h.photos)
        .map((p) => (typeof p === "string" ? { url: str(p), alt: "" } : { url: str(p?.url), alt: str(p?.alt) }))
        .filter((p) => p.url),
      formula: str(h.formula),
      itinerary: arr(h.itinerary).map((s) => ({ name: str(s.name), city: str(s.city), nights: num(s.nights), stars: num(s.stars) || null, photo: str(s.photo) || null })),
      options: arr(h.options)
        .map((o) => ({
          key: str(o.key),
          // label : nom affiché (« Double » pour la colonne « DBL / pers. ») ; type : clé de la colonne.
          rooms: arr(o.rooms).map((rm) => ({ type: str(rm.type), qty: num(rm.qty), capacity: num(rm.capacity), label: str(rm.label) || str(rm.type), photo: str(rm.photo), description: str(rm.description), ...(num(rm.childBeds) > 0 ? { childBeds: num(rm.childBeds) } : {}) })),
          onRequest: !!o.onRequest,
          perPerson: num(o.perPerson),
          total: num(o.total),
          // Supplément de saison des hôtels pour ce départ, compris dans total (récapitulatif).
          seasonSupplement: num(o.seasonSupplement),
          // Détail du prix : voyageurs au prix de la chambre, lits d'appoint, enfants, bébés, gratuits.
          breakdown: arr(o.breakdown)
            .map((b) => ({ kind: str(b?.kind), label: str(b?.label), persons: num(b?.persons), unit: num(b?.unit), total: num(b?.total) }))
            .filter((b) => PRICE_LINE_KINDS.includes(b.kind) && b.persons > 0),
        }))
        .filter((o) => o.key),
      // Chambre familiale sur devis (dès deux enfants), en plus des chambres à prix fixe.
      familyRoom: !!h.familyRoom,
    }))
    // Un hôtel sans combinaison ni chambre familiale n'est jamais proposé (l'API les retire déjà).
    .filter((h) => h.hotelId && (h.options.length || h.familyRoom));
  const omra = r.omra && typeof r.omra === "object"
    ? {
        placeTypes: arr(r.omra.placeTypes)
          .map((p) => ({ type: str(p.type), pricePerPerson: num(p.pricePerPerson), available: p.available === null || p.available === undefined ? null : num(p.available), onRequest: !!p.onRequest }))
          .filter((p) => PLACE_TYPES.includes(p.type)),
        wholeRoom: !!r.omra.wholeRoom,
      }
    : null;
  return {
    packageId: str(r.packageId),
    kind: r.kind === "omra" ? "omra" : "trip",
    mode: ["sejour", "circuit", "omra"].includes(r.mode) ? r.mode : "sejour",
    departure: {
      date: str(dep.date),
      to: str(dep.to),
      remaining: dep.remaining === null || dep.remaining === undefined ? null : num(dep.remaining),
      supplement: num(dep.supplement),
      guaranteed: !!dep.guaranteed,
      closed: !!dep.closed,
      label: str(dep.label),
    },
    pax: { adults: num(pax.adults), children, infants: num(pax.infants), total: num(pax.total) || num(pax.adults) + children.length },
    hotels,
    omra,
    supplements: arr(r.supplements)
      .map((s) => ({
        id: str(s.id),
        label: str(s.label),
        pricePerPerson: num(s.pricePerPerson),
        mandatory: !!s.mandatory,
        // « fee » : frais d'une section (visa…), affiché à part ; « activity » sinon.
        kind: s.kind === "fee" ? "fee" : "activity",
        // Détail montré au client : texte, « ce qui est inclus », jours du programme liés.
        description: str(s.description),
        includes: arr(s.includes).map(str).filter(Boolean),
        days: arr(s.days).map((d) => ({ num: str(d?.num), title: str(d?.title), activities: arr(d?.activities).map(str).filter(Boolean) })).filter((d) => d.title || d.num),
        icon: str(s.icon),
        iconData: Array.isArray(s.iconData) ? s.iconData : null,
        iconColor: str(s.iconColor),
      }))
      .filter((s) => s.id),
    // full : règlement en une fois après acceptation (solde J-x déjà atteint), comme l'échéancier du dossier.
    deposit: { percent: num(r.deposit?.percent), full: !!r.deposit?.full },
    balanceDaysBeforeDeparture: num(r.balanceDaysBeforeDeparture),
    requiredDocuments: normalizeRequiredDocs(r.requiredDocuments),
    // Barème d'annulation (lignes lisibles de l'API), affiché dès le choix.
    cancellation: arr(r.cancellation).map(str).filter(Boolean),
  };
}

/** Libellé d'une combinaison : « 1 Double + 1 Single ». */
export const optionLabel = (option) =>
  arr(option?.rooms)
    .map((r) => `${r.qty} ${r.label || r.type}`)
    .join(" + ");

/** Lits d'appoint de l'option occupés par un enfant (au tarif enfant). */
export const childExtraBeds = (option) => arr(option?.rooms).reduce((s, r) => s + num(r.childBeds), 0);

/**
 * Tranches tarifées (colonnes enfant) présentes dans l'option, pour préciser l'âge accepté sur la
 * note du lit d'appoint. Dès 2 enfants la carte client ne propose que la chambre familiale sur devis
 * (API ≥ 0.19.23) : une option chiffrée a donc au plus un enfant, et cette liste vaut sa tranche.
 */
export const childBedBands = (option) => [...new Set(arr(option?.breakdown).filter((b) => b.kind === "child" && b.label).map((b) => b.label))];

/**
 * Avantage enfant d'une option, pour le badge des cartes (« 1 enfant gratuit »,
 * « enfant à −30 % »), lu dans le détail du prix (breakdown) :
 * - `free` : enfants (ou bébés) dont le total est 0 — lignes `free` et `infant` gratuites ;
 * - `reduced` / `pct` : enfants au tarif d'une colonne enfant inférieure au prix adulte
 *   (le meilleur pourcentage de remise). Le prix adulte de référence est le plus bas de l'option.
 */
export function childDeal(option) {
  const adult = adultPrice(option);
  let free = 0;
  let reduced = 0;
  let pct = 0;
  for (const b of arr(option?.breakdown)) {
    if ((b.kind === "free" || b.kind === "infant") && b.total === 0) free += b.persons;
    else if (b.kind === "child" && b.unit > 0 && adult !== null && b.unit < adult) {
      reduced += b.persons;
      pct = Math.max(pct, Math.round((1 - b.unit / adult) * 100));
    }
  }
  return { free, reduced, pct };
}

export const PRICE_LINE_KINDS = ["room", "extraBed", "child", "infant", "free"];

/** Prix adulte d'une option : le plus bas prix par personne de ses chambres (null sans détail). */
export const adultPrice = (option) =>
  arr(option?.breakdown).reduce((min, b) => (b.kind === "room" && b.unit > 0 && (min === null || b.unit < min) ? b.unit : min), null);

/** L'option a-t-elle plusieurs prix adulte (Double + Single…) ? */
export const mixedAdultPrices = (option) => new Set(arr(option?.breakdown).filter((b) => b.kind === "room" && b.unit > 0).map((b) => b.unit)).size > 1;

/**
 * Comparaison des répartitions d'un hôtel (façon Expedia : repère « le moins cher »
 * + écart de prix). Parmi les options chiffrées (total > 0 ; la chambre familiale
 * sur devis est ignorée), renvoie la clé de la moins chère et l'écart de prix de
 * chacune par rapport à elle. S'il n'y a qu'une seule option chiffrée, pas de
 * comparaison (cheapestKey à null : aucun repère affiché).
 * @returns {{ cheapestKey: string|null, delta: Record<string, number> }}
 */
export function optionCompare(options) {
  const priced = arr(options).filter((o) => o && o.key && !o.familyRoom && num(o.total) > 0);
  if (priced.length < 2) return { cheapestKey: null, delta: {} };
  const min = priced.reduce((m, o) => Math.min(m, num(o.total)), Infinity);
  const cheapest = priced.find((o) => num(o.total) === min);
  const delta = {};
  for (const o of priced) {
    const d = num(o.total) - min;
    if (d > 0) delta[o.key] = d;
  }
  return { cheapestKey: cheapest ? cheapest.key : null, delta };
}

/** Le moins cher par adulte d'un hôtel (en-tête de la carte, tri par prix) ; sans détail, le prix moyen par personne. */
export const cheapestPerPerson = (hotel) =>
  arr(hotel?.options).reduce((min, o) => {
    const p = adultPrice(o) ?? (o.perPerson > 0 ? o.perPerson : null);
    return p !== null && (min === null || p < min) ? p : min;
  }, null);

/** Clé de la chambre familiale sur devis (FAMILY_ROOM_KEY de l'API) et son option : pas de prix, l'équipe le met dans l'offre. */
export const FAMILY_ROOM_KEY = "famille";
export const familyRoomOption = Object.freeze({ key: FAMILY_ROOM_KEY, familyRoom: true, rooms: [], onRequest: true, perPerson: 0, total: 0, seasonSupplement: 0 });

/** Combinaison `{ hotelId, optionKey }` encore proposée dans ces options, ou null. */
export function findSelection(stay, selection) {
  if (!stay || !selection) return null;
  const hotel = stay.hotels.find((h) => h.hotelId === selection.hotelId);
  const option = selection.optionKey === FAMILY_ROOM_KEY ? (hotel?.familyRoom ? familyRoomOption : null) : hotel?.options.find((o) => o.key === selection.optionKey);
  return hotel && option ? { hotel, option } : null;
}

/* ─── Omra : places ───────────────────────────────────────────────────── */

export const PLACE_TYPES = ["quad", "triple", "double", "single"];
export const PLACE_CAPACITY = { quad: 4, triple: 3, double: 2, single: 1 };

/**
 * Pèlerins du groupe, un par ligne : `{ id, gender: "m" | "f" | "child", age }`.
 * Les bébés (sans lit) ne prennent pas de place.
 */
export function omraPilgrims({ men = 0, women = 0, ages = [] }, infantMaxAge = 2) {
  const list = [];
  for (let i = 0; i < num(men); i++) list.push({ id: `m${i}`, gender: "m", age: null });
  for (let i = 0; i < num(women); i++) list.push({ id: `f${i}`, gender: "f", age: null });
  childAges(ages).forEach((age, i) => {
    if (!isInfant(age, infantMaxAge)) list.push({ id: `c${i}`, gender: "child", age });
  });
  return list;
}

/** Type de chambre que le groupe remplit exactement (chambre entière), sinon null. */
export const wholeRoomType = (count) => PLACE_TYPES.find((t) => PLACE_CAPACITY[t] === count) || null;

/**
 * Choix par pèlerin → `places` du contrat : `[{ type, gender, count }]`.
 * Chambre entière : tous dans le type qui loge exactement le groupe.
 */
export function omraPlaces(pilgrims, chosen = {}, { wholeRoom = false } = {}) {
  const whole = wholeRoom ? wholeRoomType(pilgrims.length) : null;
  const map = new Map();
  for (const p of pilgrims) {
    const type = whole || chosen[p.id];
    if (!PLACE_TYPES.includes(type)) continue;
    const k = `${type}|${p.gender}`;
    map.set(k, (map.get(k) || 0) + 1);
  }
  return [...map.entries()].map(([k, count]) => {
    const [type, gender] = k.split("|");
    return { type, gender, count };
  });
}

/** Places Omra : prix total affiché (tarif par personne du type de place). */
export function omraPlacesTotal(places, placeTypes, departureSupplement = 0) {
  return arr(places).reduce((a, p) => {
    const t = arr(placeTypes).find((x) => x.type === p.type);
    return a + (num(t?.pricePerPerson) + num(departureSupplement)) * num(p.count);
  }, 0);
}

/* ─── Récapitulatif ───────────────────────────────────────────────────── */

/** Voyageurs par complément : choix borné à 0..total, obligatoires = tout le groupe. */
export function supplementPersons(supplements, chosen, paxTotal) {
  const out = {};
  for (const s of arr(supplements)) {
    out[s.id] = s.mandatory ? paxTotal : Math.max(0, Math.min(paxTotal, Math.floor(num(chosen?.[s.id]))));
  }
  return out;
}

/**
 * Récapitulatif. `stayTotal` = total de la combinaison (voyage) ou des places
 * (Omra), supplément de départ compris (perPerson = chambres + supplément de
 * départ, contrat §10) : il est détaillé à part, jamais ajouté deux fois.
 */
export function recapTotals({ stayTotal = 0, supplements = [], chosen = {}, paxTotal = 0, payingPax = paxTotal, departureSupplement = 0, depositPercent = 0, seasonSupplement = 0, fullPayment = false }) {
  const persons = supplementPersons(supplements, chosen, paxTotal);
  const supplementLines = arr(supplements)
    .filter((s) => persons[s.id] > 0)
    .map((s) => ({ id: s.id, label: s.label, persons: persons[s.id], unit: s.pricePerPerson, total: s.pricePerPerson * persons[s.id], mandatory: s.mandatory }));
  const supplementsTotal = supplementLines.reduce((a, l) => a + l.total, 0);
  const departureTotal = stayTotal > 0 ? num(departureSupplement) * num(payingPax) : 0;
  const total = num(stayTotal) + supplementsTotal;
  const seasonTotal = stayTotal > 0 ? num(seasonSupplement) : 0;
  return {
    roomsTotal: num(stayTotal) - departureTotal - seasonTotal,
    departureTotal,
    seasonTotal,
    supplementLines,
    supplementsTotal,
    total,
    // Règlement en une fois (solde J-x déjà atteint) : le total, pas l'acompte.
    deposit: fullPayment ? total : depositAmount(total, depositPercent),
    fullPayment: !!fullPayment,
    persons,
  };
}

export const depositAmount = (total, percent) => Math.round((num(total) * Math.max(0, Math.min(100, num(percent)))) / 100);

/* ─── Coordonnées ─────────────────────────────────────────────────────── */

/**
 * Téléphone saisi → format international. Numéros marocains acceptés sous
 * leurs formes courantes : « 06 12 34 56 78 », « 0612345678 »,
 * « +212 6 12 34 56 78 », « 00212… ». "" si le numéro n'est pas exploitable.
 */
export function normalizePhone(input) {
  const raw = str(input).trim();
  if (!raw) return "";
  const plus = raw.startsWith("+");
  let digits = raw.replace(/\D/g, "");
  if (!plus && digits.startsWith("00")) digits = digits.slice(2);
  else if (!plus && /^0[5-7]\d{8}$/.test(digits)) digits = `212${digits.slice(1)}`;
  else if (!plus && /^[5-7]\d{8}$/.test(digits)) digits = `212${digits}`;
  if (digits.startsWith("2120")) digits = `212${digits.slice(4)}`; // « +212 06… »
  if (digits.startsWith("212")) return /^212[5-7]\d{8}$/.test(digits) ? `+${digits}` : "";
  return digits.length >= 8 && digits.length <= 15 && (plus || raw.startsWith("00")) ? `+${digits}` : "";
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/** Erreurs du formulaire de coordonnées (nom, téléphone et e-mail obligatoires) : clés i18n. */
export function validateContact({ name, phone, email } = {}) {
  const errors = {};
  if (str(name).trim().length < 2) errors.name = "pr_err_name";
  if (!normalizePhone(phone)) errors.phone = "pr_err_phone";
  if (!EMAIL.test(str(email).trim())) errors.email = "pr_err_email";
  return errors;
}

/** Besoins cochés, réduits aux clés connues ; null si aucun. */
export const NEED_KEYS = ["adjacentRooms", "cot", "familySuite"];
const needsOf = (needs) => {
  const on = NEED_KEYS.filter((k) => needs?.[k] === true);
  return on.length ? Object.fromEntries(on.map((k) => [k, true])) : null;
};

/** Libellés des besoins pour l'équipe (fiche du dossier), dans l'ordre de NEED_KEYS. */
export const NEED_LABELS = { adjacentRooms: "Chambres côte à côte", cot: "Lit bébé", familySuite: "Suite familiale demandée (hors package, à chiffrer)" };
export const needsList = (needs) => {
  const on = needsOf(asObject(needs));
  return on ? NEED_KEYS.filter((k) => on[k]).map((k) => ({ key: k, label: NEED_LABELS[k] })) : [];
};

/** Corps de POST /v1/prereservations (contrat §10), voyage ou Omra. */
export function prereservationBody({ kind, packageId, date, adults, men, women, ages, selection, formulaId, places, wholeRoom, supplements, chosen, paxTotal, contact, whatsappConsent, notes, needs, recaptchaToken, clientTotal, conversationId, quoteId, draftId }) {
  const persons = supplementPersons(supplements, chosen, paxTotal);
  const children = childAges(ages).filter((a) => a !== null);
  const group = kind === "omra"
    ? { men: num(men), women: num(women), children, formulaId: str(formulaId), places: arr(places), wholeRoom: !!wholeRoom }
    : { adults: num(adults), children, hotelId: selection.hotelId, optionKey: selection.optionKey };
  return {
    packageId,
    date,
    ...group,
    supplements: arr(supplements).filter((s) => persons[s.id] > 0).map((s) => ({ id: s.id, persons: persons[s.id] })),
    contact: { name: str(contact?.name).trim(), phone: normalizePhone(contact?.phone), email: str(contact?.email).trim() },
    whatsappConsent: !!whatsappConsent,
    ...(str(notes).trim() ? { notes: str(notes).trim() } : {}),
    // Besoins de la famille (cases cochées) : chambres côte à côte, lit bébé, suite familiale.
    ...(needsOf(needs) ? { needs: needsOf(needs) } : {}),
    recaptchaToken: recaptchaToken || null,
    clientTotal: num(clientTotal),
    ...(str(conversationId) ? { conversationId: str(conversationId) } : {}),
    ...(str(quoteId) ? { quoteId: str(quoteId) } : {}),
    // Brouillon d'abandon à marquer « converti » (pas de relance).
    ...(str(draftId) ? { draftId: str(draftId) } : {}),
  };
}

/**
 * Corps de POST /v1/prereservation-drafts (relance d'abandon) : voyage ou Omra, choix partiel
 * accepté. `draftId` pour mettre à jour le même brouillon. L'e-mail (normalisé plus bas) est le
 * seul champ exigé par l'API.
 */
export function bookingDraftBody({ kind, draftId, packageId, date, adults, men, women, ages, selection, formulaId, contact }) {
  const children = childAges(ages).filter((a) => a !== null);
  return {
    ...(str(draftId) ? { draftId: str(draftId) } : {}),
    packageId: str(packageId),
    date: str(date),
    children,
    ...(kind === "omra" ? { men: num(men), women: num(women), formulaId: str(formulaId) } : { adults: num(adults), hotelId: str(selection?.hotelId), optionKey: str(selection?.optionKey) }),
    contact: { name: str(contact?.name).trim(), email: str(contact?.email).trim() },
  };
}

/* ─── Erreurs de l'API ────────────────────────────────────────────────── */

const KNOWN_ERRORS = ["room_unavailable", "departure_full", "departure_closed", "offer_expired"];

/**
 * Erreur de services/api.js (`code` HTTP, `type`) → cas du parcours :
 * room_unavailable | departure_full | departure_closed | offer_expired |
 * validation | rate_limited | not_found | forbidden | network | unknown.
 */
export function bookingErrorKind(err) {
  const type = str(err?.type || err?.cause?.type);
  const code = num(err?.code || err?.cause?.code);
  if (KNOWN_ERRORS.includes(type)) return type;
  if (code === 0 && type === "network_error") return "network";
  if (code === 429) return "rate_limited";
  if (code === 404) return "not_found";
  if (code === 401 || code === 403) return "forbidden";
  if (code === 400 || type === "validation") return "validation";
  return "unknown";
}

/* ─── Comptes à rebours ───────────────────────────────────────────────── */

/** Temps restant jusqu'à `deadline` (ISO ou ms). */
export function countdownParts(deadline, now = Date.now()) {
  const end = typeof deadline === "number" ? deadline : Date.parse(deadline);
  if (!Number.isFinite(end)) return null;
  const ms = end - now;
  const total = Math.max(0, Math.floor(ms / 1000));
  return {
    expired: ms <= 0,
    ms,
    days: Math.floor(total / 86400),
    hours: Math.floor((total % 86400) / 3600),
    minutes: Math.floor((total % 3600) / 60),
    seconds: total % 60,
    urgent: ms > 0 && ms < 3600_000, // moins d'une heure
  };
}

/** « 1 h 05 min », « 2 j 4 h », « 12 min », « moins d'une minute » ; `u` : unités traduites. */
export function formatCountdown(parts, u = { d: "j", h: "h", min: "min", lt1: "moins d'une minute" }) {
  if (!parts || parts.expired) return "";
  if (parts.days > 0) return `${parts.days} ${u.d} ${parts.hours} ${u.h}`;
  if (parts.hours > 0) return `${parts.hours} ${u.h} ${String(parts.minutes).padStart(2, "0")} ${u.min}`;
  if (parts.minutes > 0) return `${parts.minutes} ${u.min}`;
  return u.lt1;
}

/**
 * Échéance exacte, à l'heure de l'agence : « vendredi 20 novembre · 10:30 ».
 * L'heure affichée est celle du décalage écrit dans l'ISO par l'API (contrat
 * §10), pas celle des règles de fuseau du navigateur : beaucoup de navigateurs
 * (et Node) ont encore le Maroc à UTC+1, alors qu'il est à UTC+0 depuis le
 * 20/09/2026 (tzdata 2026c).
 */
export function formatDeadline(iso, locale = "fr") {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return "";
  const m = /([+-])(\d{2}):?(\d{2})$/.exec(str(iso));
  const offsetMin = m ? (m[1] === "-" ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3])) : 0;
  const wall = t + offsetMin * 60000;
  const tag = locale === "ar" ? "ar-MA" : locale === "en" ? "en-GB" : "fr-FR";
  const opts = { timeZone: "UTC" };
  const day = new Intl.DateTimeFormat(tag, { ...opts, weekday: "long", day: "numeric", month: "long" }).format(wall);
  const time = new Intl.DateTimeFormat(tag, { ...opts, hour: "2-digit", minute: "2-digit", hour12: false }).format(wall);
  return `${day} · ${time}`;
}

/* ─── Dossier client ──────────────────────────────────────────────────── */

/** Pièce déposée `{ name, uploadedAt }` pour un genre de pièce, ou null. */
function travelerDoc(t, kind, id, attachments) {
  const doc = t?.documents?.[kind] ?? null;
  if (doc) return typeof doc === "object" ? { name: str(doc.name || doc.fileName), uploadedAt: str(doc.uploadedAt || doc.at) } : { name: "", uploadedAt: "" };
  const att = attachments.find((a) => str(a?.key || a?.name || a?.id) === `${kind}:${id}`);
  return att ? { name: str(att.fileName || att.label), uploadedAt: str(att.uploadedAt || att.at) } : null;
}

const UPLOAD_KINDS = ["passport", "cin", "photo", "vaccine", "other", "other2", "other3", "other4", "other5"];

// Numéro masqué par l'API (« ••••567 ») : affiché en indice, jamais renvoyé tel quel.
export const isMasked = (v) => /[•*]/.test(str(v));

function normalizeTraveler(t, i, attachments) {
  const id = str(pick(t?.id, t?.tid, t?.travelerId, i));
  // Vue de l'API : documents = [{ kind, label, received, at }] par pièce exigée.
  const docList = Array.isArray(t?.documents)
    ? t.documents.map((x) => ({ kind: str(x?.kind), ...(str(x?.slot) ? { slot: str(x.slot) } : {}), label: str(x?.label), received: !!x?.received, at: str(x?.at) }))
    : null;
  const fromList = (kind) => {
    const x = docList?.find((e) => docSlot(e) === kind && e.received);
    return x ? { name: "", uploadedAt: x.at } : null;
  };
  return {
    id,
    civility: str(t?.civility),
    fullName: str(t?.fullName),
    birthDate: str(t?.birthDate).slice(0, 10),
    nationality: str(t?.nationality),
    passportNumber: str(pick(t?.passportNumber, t?.docNumber)),
    passportExpiry: str(t?.passportExpiry).slice(0, 10),
    cin: str(pick(t?.cin, t?.cinNumber)),
    type: str(t?.type),
    age: t?.age === null || t?.age === undefined ? null : num(t.age),
    docList,
    documents: Object.fromEntries(UPLOAD_KINDS.map((k) => [k, docList ? fromList(k) : travelerDoc(t, k, id, attachments)])),
  };
}

/**
 * État des pièces d'un voyageur : `[{ kind, label, uploadKinds, done }]`.
 * « passport_or_cin » est satisfait par l'un ou l'autre.
 */
export function travelerDocStatus(traveler, requiredDocuments) {
  const d = traveler?.documents || {};
  const list = traveler?.docList;
  return normalizeRequiredDocs(requiredDocuments).map((r) => {
    const uploadKinds = r.kind === "passport_or_cin" ? ["passport", "cin"] : [docSlot(r)];
    const entry = list?.find((e) => docSlot(e) === docSlot(r));
    return { ...r, label: r.label || entry?.label || "", uploadKinds, done: entry ? entry.received : uploadKinds.some((k) => !!d[k]) };
  });
}

export const travelerDocsComplete = (traveler, requiredDocuments) => travelerDocStatus(traveler, requiredDocuments).every((s) => s.done);

/** Réponse de GET /v1/dossiers/:id → vue client sûre (alias tolérés). */
export function normalizeDossier(raw) {
  const r = raw && typeof raw === "object" ? raw : {};
  const amounts = r.amounts || {};
  const total = num(pick(amounts.total, r.total, r.totalEstimate));
  const paid = num(pick(amounts.paid, r.paid));
  const schedule = arr(pick(amounts.schedule, r.schedule, r.installments)).map((s, i) => ({
    id: str(pick(s.id, i)),
    label: str(s.label),
    dueDate: str(pick(s.dueDate, s.due, s.date)).slice(0, 10),
    amount: num(s.amount),
    remaining: num(pick(s.remaining, s.amount)),
    status: str(s.status),
  }));
  const attachments = arr(r.attachments);
  const pax = r.pax || {};
  const totalPax = num(pick(pax.total, r.totalPax));
  const offerRaw = asObject(r.offer);
  const snapshot = (o) => (o ? { hotelName: str(o.hotelName), rooms: arr(o.rooms).map((rm) => ({ type: str(rm?.type), qty: num(rm?.qty) })), total: o.total === undefined || o.total === null ? null : num(o.total) } : null);
  const offer = offerRaw
    ? {
        version: num(pick(offerRaw.version, 1)),
        sentAt: str(offerRaw.sentAt),
        acceptBy: str(pick(offerRaw.acceptBy, r.deadlines?.acceptBy)),
        note: str(offerRaw.note),
        alternative: !!offerRaw.alternative,
        ...snapshot(offerRaw),
        // Écarts par rapport à la demande : textes de l'API, ou { label, before, after }.
        changes: arr(pick(offerRaw.changes, offerRaw.diff)).map((c) =>
          typeof c === "string" ? { text: c, label: "", before: "", after: "" } : { text: "", label: str(pick(c.label, c.field)), before: str(pick(c.before, c.from)), after: str(pick(c.after, c.to)) }
        ),
      }
    : null;
  if (offer && (offer.version > 1 || offer.changes.length > 0)) offer.alternative = true;
  const cancel = asObject(r.cancellation);
  const cancellation = cancel
    ? { reason: str(cancel.reason), at: str(pick(cancel.at, cancel.cancelledAt)), note: str(pick(cancel.note, cancel.message, cancel.text)) }
    : r.status === "cancelled" ? { reason: "", at: "", note: "" } : null;
  return {
    id: str(pick(r.id, r.$id)),
    ref: str(r.ref),
    status: ["pending", "confirmed", "paid", "completed", "cancelled"].includes(r.status) ? r.status : "pending",
    bookingStep: ["review", "offer", "payment", "payment_review"].includes(pick(r.bookingStep, r.step)) ? pick(r.bookingStep, r.step) : null,
    kind: r.kind === "omra" ? "omra" : "trip",
    packageId: str(r.packageId),
    packageTitle: str(pick(r.packageTitle, r.package?.title)),
    travelStart: str(pick(r.travelStart, r.departure?.date, r.date)),
    travelEnd: str(pick(r.travelEnd, r.departure?.to)),
    createdAt: str(pick(r.createdAt, r.$createdAt)),
    pax: { total: totalPax },
    offer,
    request: snapshot(asObject(r.request)),
    paymentDueAt: str(pick(r.paymentDueAt, r.deadlines?.paymentDueAt)),
    confirmedAt: str(r.confirmedAt),
    cancellation,
    amounts: {
      total,
      // Chambre familiale sur devis : pas encore de prix (offre de l'équipe à venir).
      onQuote: !!amounts.onQuote,
      deposit: num(pick(amounts.deposit, r.deposit?.amount, r.depositAmount)),
      paid,
      remaining: num(pick(amounts.remaining, Math.max(0, total - paid))),
      schedule,
    },
    balanceDueDate: str(pick(r.balanceDueDate, r.balanceDueAt, schedule.find((s) => /solde|balance/i.test(s.label))?.dueDate)).slice(0, 10),
    paymentInstructions: str(pick(r.paymentInstructions, r.payment?.instructions)),
    paymentProofs: arr(pick(r.paymentProofs, jsonList(r.paymentProofs))).map((p, i) => ({
      id: str(pick(p.id, i)),
      uploadedAt: str(pick(p.uploadedAt, p.at)),
      amount: p.amount === undefined || p.amount === null ? null : num(p.amount),
      method: str(p.method),
      status: ["pending", "accepted", "rejected"].includes(p.status) ? p.status : "pending",
      reason: str(p.reason),
      fileName: str(p.fileName || p.name),
    })),
    hotels: arr(pick(Array.isArray(r.stay?.hotels) ? r.stay.hotels : null, Array.isArray(r.rooms) ? r.rooms : null, jsonList(r.hotels))).map((h) => ({
      name: str(pick(h.name, h.hotelName)),
      rooms: arr(h.rooms).map((rm) => ({ type: str(rm.type), qty: num(rm.qty) })),
    })),
    // « Hôtel : 1 × Double » rédigé par l'API (chambres choisies, pas les lignes de prix).
    roomsText: str(r.stay?.rooms),
    supplements: arr(jsonList(r.supplements)).map((s) => ({ label: str(pick(s.label, s.id, s.key)), persons: num(pick(s.persons, s.qty)) })),
    travelers: arr(pick(r.travelers, jsonList(r.participants))).map((t, i) => normalizeTraveler(t, i, attachments)),
    requiredDocuments: normalizeRequiredDocs(r.requiredDocuments),
    documents: arr(r.documents).map((d) => ({ type: str(d.type), label: str(pick(d.label, d.type)), url: str(d.url) })),
    messages: arr(pick(r.messages, r.history, r.sends))
      .map((m, i) => ({ id: str(pick(m.id, m.messageId, i)), at: str(pick(m.at, m.sentAt, m.createdAt)), trigger: str(pick(m.trigger, m.kind)), channel: str(pick(m.channel, "email")), status: str(pick(m.status, "sent")) }))
      .sort((a, b) => b.at.localeCompare(a.at)),
  };
}

/** Rooms → « 1 × Double, 1 × Single ». */
export const roomsLine = (rooms) => arr(rooms).filter((r) => r.type).map((r) => `${r.qty} × ${r.type}`).join(", ");

/**
 * Alternative : lignes « votre demande / notre offre » (hôtel, chambres, prix)
 * calculées depuis la demande et l'offre, seulement là où elles diffèrent.
 * `money` : formatage des montants.
 */
export function offerComparison(d, money = (n) => String(n)) {
  const req = d?.request;
  const off = d?.offer;
  if (!req || !off) return [];
  const rows = [];
  if (off.hotelName && req.hotelName && off.hotelName !== req.hotelName) rows.push({ key: "hotel", before: req.hotelName, after: off.hotelName });
  const a = roomsLine(req.rooms);
  const b = roomsLine(off.rooms);
  if (a && b && a !== b) rows.push({ key: "rooms", before: a, after: b });
  if (req.total !== null && off.total !== null && req.total !== off.total) rows.push({ key: "total", before: money(req.total), after: money(off.total) });
  return rows;
}

/** Le dossier suit-il le parcours de pré-réservation ? Les anciens restent affichés comme avant. */
export const isPrereservationFlow = (r) => !!(r && (r.bookingStep || r.offer || r.flow === "prereservation" || r.source === "prereservation"));

export const TIMELINE_STEPS = ["request", "offer", "payment", "confirmed", "balance", "ids"];

/**
 * Frise du dossier : `[{ key, state }]`, state = done | current | todo | failed.
 * Annulé : l'étape qui a échoué (refus, offre expirée, acompte non reçu) est `failed`.
 */
export function dossierTimeline(d) {
  const idsDone = d.pax.total > 0 && d.travelers.length >= d.pax.total && d.travelers.every((t) => travelerDocsComplete(t, d.requiredDocuments));
  const balanceDone = ["paid", "completed"].includes(d.status) || (d.amounts.total > 0 && d.amounts.remaining <= 0);
  const states = Object.fromEntries(TIMELINE_STEPS.map((k) => [k, "todo"]));
  const upTo = (key, last) => {
    for (const k of TIMELINE_STEPS) {
      if (k === key) break;
      states[k] = "done";
    }
    states[key] = last;
  };
  if (d.status === "cancelled") {
    const reason = d.cancellation?.reason;
    const failedAt = reason === "payment_expired" ? "payment" : reason === "offer_expired" ? "offer" : reason === "declined" ? "request" : d.confirmedAt ? "confirmed" : d.offer ? "offer" : "request";
    upTo(failedAt, "failed");
  } else if (d.status === "pending") {
    const step = d.bookingStep === "payment" || d.bookingStep === "payment_review" ? "payment" : d.bookingStep === "offer" ? "offer" : "request";
    upTo(step, "current");
  } else if (d.status === "completed") {
    TIMELINE_STEPS.forEach((k) => (states[k] = "done"));
  } else {
    upTo("confirmed", "done");
    states.balance = balanceDone ? "done" : "current";
    states.ids = idsDone ? "done" : "current";
  }
  return TIMELINE_STEPS.map((key) => ({ key, state: states[key] }));
}

/** Étape principale affichée du dossier. */
export function dossierStage(d) {
  if (d.status === "cancelled") return "cancelled";
  if (d.status === "pending") return d.bookingStep || "review";
  if (d.status === "completed") return "completed";
  return "confirmed";
}

/* ─── Équipe ──────────────────────────────────────────────────────────── */

export const STEP_LABELS = {
  review: "À étudier",
  offer: "Offre envoyée",
  payment: "Acompte attendu",
  payment_review: "Paiement à vérifier",
};

export const CANCEL_REASON_LABELS = {
  offer_expired: "Offre non acceptée dans le délai",
  payment_expired: "Acompte non reçu dans le délai",
  declined: "Refusée par l'agence",
};

/** Messages qu'on peut renvoyer selon l'étape du dossier (POST /resend, §8). */
export function resendTriggers(r) {
  if (!r) return [];
  if (r.status === "pending") {
    return { review: ["prereservation_received"], offer: ["offer_sent"], payment: ["offer_accepted"], payment_review: ["payment_proof_received"] }[r.bookingStep] || [];
  }
  if (r.status === "cancelled") {
    const reason = asObject(r.cancellation)?.reason;
    if (reason === "declined") return ["prereservation_declined"];
    if (reason === "offer_expired" || reason === "payment_expired") return ["prereservation_expired"];
    return [];
  }
  if (["confirmed", "paid"].includes(r.status) && isPrereservationFlow(r)) return ["reservation_confirmed", "documents_request"];
  return [];
}

/** Délais de l'offre (heures d'ouverture) : réglage agence, sinon défauts du parcours (2 h / 28 h). */
export function offerDefaults(agency) {
  const h = (v, fb) => (Number(v) > 0 ? Number(v) : fb);
  return { acceptHours: h(agency?.offerAcceptHours, 2), payHours: h(agency?.paymentDelayHours, 28) };
}

/** Échéance suivie sur un dossier (offre ou acompte ; aucune en « paiement à vérifier »). */
export function stepDeadline(r) {
  if (r?.status !== "pending") return null;
  if (r.bookingStep === "offer") return asObject(r.offer)?.acceptBy || null;
  if (r.bookingStep === "payment") return r.paymentDueAt || null;
  return null;
}

/**
 * Retard d'une pré-réservation à l'étude : l'heure d'alerte fixée par l'API
 * (`reviewDueAt`, comptée en heures d'ouverture de l'agence) ; à défaut, le délai
 * d'alerte en heures pleines depuis la création.
 */
export function reviewOverdue(r, ageMin, alertHours = 2, now = Date.now()) {
  const due = Date.parse(r?.reviewDueAt);
  if (Number.isFinite(due)) return now >= due;
  return ageMin >= num(alertHours) * 60;
}

/**
 * File « À étudier » : dossiers `review`, les plus anciens d'abord, avec
 * l'âge en minutes et le dépassement du délai d'alerte (voir reviewOverdue).
 */
export function reviewQueue(reservations, alertHours = 2, now = Date.now()) {
  return arr(reservations)
    .filter((r) => r.status === "pending" && r.bookingStep === "review")
    .map((r) => {
      const created = Date.parse(r.$createdAt || r.createdAt);
      const ageMin = Number.isFinite(created) ? Math.max(0, Math.round((now - created) / 60000)) : 0;
      return { r, ageMin, overdue: reviewOverdue(r, ageMin, alertHours, now) };
    })
    .sort((a, b) => b.ageMin - a.ageMin);
}

/** Reçus de paiement d'un dossier équipe (objet ou JSON). */
export const paymentProofsOf = (r) => arr(pick(Array.isArray(r?.paymentProofs) ? r.paymentProofs : null, jsonList(r?.paymentProofs)));

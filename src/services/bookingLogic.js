// Parcours de réservation client (docs/parcours-reservation.md) : logique
// pure, sans React ni réseau — normalisation des réponses de l'API, calcul
// du récapitulatif, comptes à rebours, frise du dossier, validation du
// formulaire de coordonnées. Le serveur recalcule tout : ces chiffres ne
// servent qu'à l'affichage.

const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
const str = (v) => (v === null || v === undefined ? "" : String(v));
const arr = (v) => (Array.isArray(v) ? v : []);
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

export const MAX_TRAVELERS = 20;
export const REQUIRED_IDS = ["passport", "cin", "either"];

/* ─── Choix du séjour ─────────────────────────────────────────────────── */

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
 * - voyage : `departureDates` « JJ/MM » déjà résolus (upcomingDepartures,
 *   champ `when`) + disponibilité publique (`start` ISO calculé par l'API) ;
 * - Omra : départs ISO (`from` / `to`).
 * Les départs passés sont retirés ; `today` = « AAAA-MM-JJ ».
 */
export function departureOptions({ trip = [], availability = [], omra = [] } = {}, today = toIsoDay(new Date())) {
  const fromTrip = trip.map((d) => {
    const a = availability.find((x) => x.from === d.from && (!d.to || x.to === d.to)) || null;
    const date = isIsoDay(a?.start) ? a.start : toIsoDay(d.when);
    return {
      date,
      to: isIsoDay(a?.end) ? a.end : "",
      label: `${d.from} → ${d.to}`,
      remaining: a && a.remaining !== null && a.remaining !== undefined ? num(a.remaining) : null,
      supplement: num(a ? a.supplement : d.supplement),
      guaranteed: !!(a ? a.guaranteed : d.guaranteed),
      closed: !!(a ? a.closed : d.closed),
    };
  });
  const fromOmra = omra
    .filter((d) => isIsoDay(d.from))
    .map((d) => ({
      date: d.from,
      to: isIsoDay(d.to) ? d.to : "",
      label: "",
      remaining: null,
      supplement: num(d.supplement),
      guaranteed: !!d.guaranteed,
      closed: !!d.closed,
    }));
  const seen = new Set();
  return [...fromTrip, ...fromOmra]
    .filter((d) => d.date && d.date >= today)
    .filter((d) => (seen.has(d.date) ? false : seen.add(d.date)))
    .sort((a, b) => a.date.localeCompare(b.date));
}

/** Départ le plus proche d'une date souhaitée (formulaire d'accueil), ou null. */
export function nearestDeparture(options, wanted) {
  const open = options.filter((d) => !d.closed);
  if (!open.length || !isIsoDay(wanted)) return null;
  const t = Date.parse(wanted);
  return open.reduce((best, d) => (Math.abs(Date.parse(d.date) - t) < Math.abs(Date.parse(best.date) - t) ? d : best), open[0]).date;
}

/** Réponse de GET /v1/packages/:id/stay-options → forme sûre (champs manquants tolérés). */
export function normalizeStayOptions(raw) {
  const r = raw && typeof raw === "object" ? raw : {};
  const dep = r.departure || {};
  const pax = r.pax || {};
  const hotels = arr(r.hotels)
    .map((h) => ({
      hotelId: str(h.hotelId),
      name: str(h.name),
      city: str(h.city),
      stars: Math.max(0, Math.min(5, Math.round(num(h.stars)))),
      nights: num(h.nights),
      photo: str(h.photo),
      formula: str(h.formula),
      itinerary: arr(h.itinerary).map((s) => ({ name: str(s.name), city: str(s.city), nights: num(s.nights) })),
      options: arr(h.options)
        .map((o) => ({
          key: str(o.key),
          rooms: arr(o.rooms).map((rm) => ({ type: str(rm.type), qty: num(rm.qty), capacity: num(rm.capacity), available: rm.available === undefined || rm.available === null ? null : num(rm.available) })),
          perPerson: num(o.perPerson),
          total: num(o.total),
        }))
        .filter((o) => o.key),
    }))
    // Un hôtel sans combinaison n'est jamais proposé (l'API les retire déjà).
    .filter((h) => h.hotelId && h.options.length);
  const requiredId = REQUIRED_IDS.includes(r.requiredId) ? r.requiredId : "passport";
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
    },
    pax: { adults: num(pax.adults), children: num(pax.children), total: num(pax.total) || num(pax.adults) + num(pax.children) },
    hotels,
    supplements: arr(r.supplements)
      .map((s) => ({ id: str(s.id), label: str(s.label), pricePerPerson: num(s.pricePerPerson), mandatory: !!s.mandatory }))
      .filter((s) => s.id),
    deposit: { percent: num(r.deposit?.percent) },
    balanceDaysBeforeDeparture: num(r.balanceDaysBeforeDeparture),
    requiredId,
  };
}

/** Libellé d'une combinaison : « 1 Double + 1 Single ». */
export const optionLabel = (option) =>
  arr(option?.rooms)
    .map((r) => `${r.qty} ${r.type}`)
    .join(" + ");

/** Le moins cher par personne d'un hôtel (en-tête de la carte). */
export const cheapestPerPerson = (hotel) =>
  arr(hotel?.options).reduce((min, o) => (o.perPerson > 0 && (min === null || o.perPerson < min) ? o.perPerson : min), null);

/** Combinaison choisie `{ hotelId, optionKey }` encore proposée dans ces options, ou null. */
export function findSelection(stay, selection) {
  if (!stay || !selection) return null;
  const hotel = stay.hotels.find((h) => h.hotelId === selection.hotelId);
  const option = hotel?.options.find((o) => o.key === selection.optionKey);
  return hotel && option ? { hotel, option } : null;
}

/**
 * Voyageurs par complément : choix du client borné à 0..total, les
 * compléments obligatoires valent toujours le nombre de voyageurs.
 */
export function supplementPersons(supplements, chosen, paxTotal) {
  const out = {};
  for (const s of arr(supplements)) {
    out[s.id] = s.mandatory ? paxTotal : Math.max(0, Math.min(paxTotal, Math.floor(num(chosen?.[s.id]))));
  }
  return out;
}

/**
 * Récapitulatif affiché à côté du choix. `option.total` contient déjà le
 * supplément du départ (perPerson = chambres + supplément de départ, contrat
 * §8) : il est seulement détaillé à part, jamais ajouté une deuxième fois.
 */
export function recapTotals({ option, supplements = [], chosen = {}, paxTotal = 0, departureSupplement = 0, depositPercent = 0 }) {
  const persons = supplementPersons(supplements, chosen, paxTotal);
  const supplementLines = arr(supplements)
    .filter((s) => persons[s.id] > 0)
    .map((s) => ({ id: s.id, label: s.label, persons: persons[s.id], unit: s.pricePerPerson, total: s.pricePerPerson * persons[s.id], mandatory: s.mandatory }));
  const supplementsTotal = supplementLines.reduce((a, l) => a + l.total, 0);
  const stayTotal = num(option?.total);
  const departureTotal = option ? num(departureSupplement) * paxTotal : 0;
  const total = stayTotal + supplementsTotal;
  return {
    roomsTotal: stayTotal - departureTotal,
    departureTotal,
    supplementLines,
    supplementsTotal,
    total,
    deposit: depositAmount(total, depositPercent),
    persons,
  };
}

export const depositAmount = (total, percent) => Math.round((num(total) * Math.max(0, Math.min(100, num(percent)))) / 100);

/* ─── Coordonnées ─────────────────────────────────────────────────────── */

/**
 * Téléphone saisi → format international. Numéros marocains acceptés sous
 * toutes leurs formes courantes : « 06 12 34 56 78 », « 0612345678 »,
 * « 212612345678 », « +212 6 12 34 56 78 », « 00212… ». Renvoie "" si le
 * numéro n'est pas exploitable.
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

/** Erreurs du formulaire de coordonnées : { name?, phone?, email? } (clés i18n). */
export function validateContact({ name, phone, email } = {}) {
  const errors = {};
  if (str(name).trim().length < 2) errors.name = "pr_err_name";
  if (!normalizePhone(phone)) errors.phone = "pr_err_phone";
  if (!EMAIL.test(str(email).trim())) errors.email = "pr_err_email";
  return errors;
}

/** Corps de POST /v1/prereservations (contrat §8). */
export function prereservationBody({ packageId, date, adults, children, selection, supplements, chosen, contact, whatsappConsent, notes, recaptchaToken, clientTotal }) {
  const paxTotal = num(adults) + num(children);
  const persons = supplementPersons(supplements, chosen, paxTotal);
  return {
    packageId,
    date,
    adults: num(adults),
    children: num(children),
    hotelId: selection.hotelId,
    optionKey: selection.optionKey,
    supplements: arr(supplements).filter((s) => persons[s.id] > 0).map((s) => ({ id: s.id, persons: persons[s.id] })),
    contact: { name: str(contact?.name).trim(), phone: normalizePhone(contact?.phone), email: str(contact?.email).trim() },
    whatsappConsent: !!whatsappConsent,
    ...(str(notes).trim() ? { notes: str(notes).trim() } : {}),
    recaptchaToken: recaptchaToken || null,
    clientTotal: num(clientTotal),
  };
}

/* ─── Erreurs de l'API ────────────────────────────────────────────────── */

const KNOWN_ERRORS = ["room_unavailable", "departure_full", "departure_closed", "offer_expired"];

/**
 * Erreur levée par services/api.js (`code` HTTP, `type`) → cas du parcours :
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
    // Moins d'une heure : affichage pressant.
    urgent: ms > 0 && ms < 3600_000,
  };
}

/**
 * « 1 h 05 min », « 2 j 4 h », « 12 min », « moins d'une minute ».
 * `u` : unités traduites { d, h, min, lt1 } (FR par défaut).
 */
export function formatCountdown(parts, u = { d: "j", h: "h", min: "min", lt1: "moins d'une minute" }) {
  if (!parts || parts.expired) return "";
  if (parts.days > 0) return `${parts.days} ${u.d} ${parts.hours} ${u.h}`;
  if (parts.hours > 0) return `${parts.hours} ${u.h} ${String(parts.minutes).padStart(2, "0")} ${u.min}`;
  if (parts.minutes > 0) return `${parts.minutes} ${u.min}`;
  return u.lt1;
}

/* ─── Dossier client ──────────────────────────────────────────────────── */

const pick = (...values) => values.find((v) => v !== undefined && v !== null && v !== "");

function normalizeTraveler(t, i, attachments) {
  const id = str(pick(t?.id, t?.tid, t?.travelerId, i));
  const has = (kind) => {
    const doc = t?.documents?.[kind] ?? t?.[`${kind}File`] ?? null;
    if (doc) return typeof doc === "object" ? { name: str(doc.name || doc.fileName), uploadedAt: str(doc.uploadedAt || doc.at) } : { name: "", uploadedAt: "" };
    const att = attachments.find((a) => str(a?.key || a?.name || a?.id) === `${kind}:${id}`);
    return att ? { name: str(att.fileName || att.label || ""), uploadedAt: str(att.uploadedAt || att.at || "") } : null;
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
    child: !!t?.child,
    documents: { passport: has("passport"), cin: has("cin") },
  };
}

/** Pièce(s) manquante(s) d'un voyageur selon `requiredId`. */
export function travelerIdComplete(traveler, requiredId) {
  const d = traveler?.documents || {};
  if (requiredId === "cin") return !!d.cin;
  if (requiredId === "either") return !!(d.passport || d.cin);
  return !!d.passport;
}

/** Réponse de GET /v1/dossiers/:id → vue client sûre (alias tolérés, voir rapport). */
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
  const totalPax = num(pick(pax.total, r.totalPax)) || num(pax.adults) + num(pax.children);
  const travelers = arr(pick(r.travelers, jsonList(r.participants))).map((t, i) => normalizeTraveler(t, i, attachments));
  const requiredId = REQUIRED_IDS.includes(r.requiredId) ? r.requiredId : "passport";
  const offer = r.offer && typeof r.offer === "object"
    ? { sentAt: str(r.offer.sentAt), acceptBy: str(r.offer.acceptBy), payHours: num(r.offer.payHours), note: str(r.offer.note) }
    : null;
  const cancellation = r.cancellation && typeof r.cancellation === "object"
    ? { reason: str(r.cancellation.reason), at: str(pick(r.cancellation.at, r.cancellation.cancelledAt)), note: str(pick(r.cancellation.note, r.cancellation.message, r.cancellation.text)) }
    : r.status === "cancelled" ? { reason: "", at: "", note: "" } : null;
  return {
    id: str(pick(r.id, r.$id)),
    ref: str(r.ref),
    status: ["pending", "confirmed", "paid", "completed", "cancelled"].includes(r.status) ? r.status : "pending",
    bookingStep: ["review", "offer", "payment"].includes(r.bookingStep) ? r.bookingStep : null,
    kind: r.kind === "omra" ? "omra" : "trip",
    packageId: str(r.packageId),
    packageTitle: str(pick(r.packageTitle, r.package?.title)),
    photo: str(pick(r.photo, r.package?.photo)),
    travelStart: str(pick(r.travelStart, r.departure?.date, r.date)),
    travelEnd: str(pick(r.travelEnd, r.departure?.to)),
    dateFrom: str(r.dateFrom),
    dateTo: str(r.dateTo),
    createdAt: str(pick(r.createdAt, r.$createdAt)),
    pax: { adults: num(pax.adults), children: num(pax.children), total: totalPax },
    contact: { name: str(pick(r.contact?.name, r.userName)), email: str(pick(r.contact?.email, r.userEmail)), phone: str(r.contact?.phone) },
    offer,
    paymentDueAt: str(r.paymentDueAt),
    confirmedAt: str(r.confirmedAt),
    clientValidatedAt: str(r.clientValidatedAt),
    cancellation,
    amounts: {
      total,
      deposit: num(pick(amounts.deposit, r.deposit?.amount, r.depositAmount)),
      depositPercent: num(pick(amounts.depositPercent, r.deposit?.percent)),
      paid,
      remaining: num(pick(amounts.remaining, Math.max(0, total - paid))),
      schedule,
    },
    balanceDueDate: str(pick(r.balanceDueDate, r.balanceDueAt, schedule.find((s) => /solde|balance/i.test(s.label))?.dueDate)).slice(0, 10),
    paymentInstructions: str(pick(r.paymentInstructions, r.payment?.instructions)),
    hotels: arr(pick(r.rooms, r.hotels, jsonList(r.hotels))).map((h) => ({
      name: str(pick(h.name, h.hotelName)),
      city: str(h.city),
      formula: str(h.formula),
      rooms: arr(h.rooms).map((rm) => ({ type: str(rm.type), qty: num(rm.qty) })),
    })),
    supplements: arr(pick(r.supplements, jsonList(r.supplements))).map((s) => ({
      label: str(pick(s.label, s.id, s.key)),
      persons: num(pick(s.persons, s.qty)),
      total: num(s.total),
    })),
    travelers,
    requiredId,
    documents: arr(r.documents).map((d) => ({ type: str(d.type), label: str(pick(d.label, d.type)), url: str(d.url) })),
    messages: arr(pick(r.messages, r.history, r.sends))
      .map((m, i) => ({
        id: str(pick(m.id, m.messageId, i)),
        at: str(pick(m.at, m.sentAt, m.createdAt)),
        trigger: str(m.trigger),
        channel: str(pick(m.channel, "email")),
        status: str(pick(m.status, "sent")),
        subject: str(m.subject),
      }))
      .sort((a, b) => b.at.localeCompare(a.at)),
  };
}

/** Le dossier suit-il le nouveau parcours (pré-réservation) ? Les anciens restent affichés comme avant. */
export const isPrereservationFlow = (r) => !!(r && (r.bookingStep || r.offer || r.flow === "prereservation" || r.source === "prereservation"));

export const TIMELINE_STEPS = ["request", "offer", "payment", "confirmed", "balance", "ids"];

/**
 * Frise du dossier : `[{ key, state }]`, state = done | current | todo | failed.
 * Annulé : l'étape qui a échoué (offre expirée, acompte non reçu, refus de
 * l'agence) est marquée `failed`.
 */
export function dossierTimeline(d) {
  const idsDone = d.travelers.length >= d.pax.total && d.pax.total > 0 && d.travelers.every((t) => travelerIdComplete(t, d.requiredId));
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
    upTo(d.bookingStep === "payment" ? "payment" : d.bookingStep === "offer" ? "offer" : "request", "current");
  } else {
    upTo("confirmed", "done");
    states.balance = balanceDone ? "done" : "current";
    states.ids = idsDone ? "done" : "current";
    if (d.status === "completed") {
      states.balance = "done";
      states.ids = "done";
    }
  }
  return TIMELINE_STEPS.map((key) => ({ key, state: states[key] }));
}

/** Étape « active » du dossier, pour l'affichage principal. */
export function dossierStage(d) {
  if (d.status === "cancelled") return "cancelled";
  if (d.status === "pending") return d.bookingStep || "review";
  if (d.status === "completed") return "completed";
  return "confirmed";
}

/* ─── Équipe ──────────────────────────────────────────────────────────── */

/** Champ objet d'un document réservation (objet ou JSON en texte), sinon null. */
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

export const STEP_LABELS = {
  review: "À étudier",
  offer: "Offre envoyée",
  payment: "Acompte attendu",
};

export const CANCEL_REASON_LABELS = {
  offer_expired: "Offre non acceptée dans le délai",
  payment_expired: "Acompte non reçu dans le délai",
  declined: "Refusée par l'agence",
};

/** E-mails qu'on peut renvoyer selon l'étape du dossier (POST /resend). */
export function resendTriggers(r) {
  if (!r) return [];
  if (r.status === "pending") {
    if (r.bookingStep === "review") return ["prereservation_received"];
    if (r.bookingStep === "offer") return ["offer_sent"];
    if (r.bookingStep === "payment") return ["offer_accepted"];
    return [];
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

/** Délais de l'offre (h) : réglage agence, sinon défauts du parcours (2 h / 28 h). */
export function offerDefaults(agency) {
  const h = (v, fb) => (Number(v) > 0 ? Number(v) : fb);
  return { acceptHours: h(agency?.offerAcceptHours, 2), payHours: h(agency?.paymentDelayHours, 28) };
}

/** Échéance à suivre sur la ligne du dossier (offre ou acompte), sinon null. */
export function stepDeadline(r) {
  if (r?.status !== "pending") return null;
  if (r.bookingStep === "offer") return asObject(r.offer)?.acceptBy || null;
  if (r.bookingStep === "payment") return r.paymentDueAt || null;
  return null;
}

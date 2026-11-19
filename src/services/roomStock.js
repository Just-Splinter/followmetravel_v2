// Stock de chambres côté tableau de bord, avec les règles de l'API
// (api/src/booking/stay.ts : onDeparture / heldRooms / stockOf) : un
// contingent vaut pour un départ. Une chambre comptée en novembre ne bloque
// pas décembre.
//
// - dossiers actifs : pending, confirmed, paid, completed (statut absent = pending) ;
// - départ du dossier : `travelStart` figé par le serveur, sinon la prochaine
//   occurrence de `dateFrom` (JJ/MM) à partir de la création du dossier
//   (reservationTravel, api/src/finance/schedule.ts) ;
// - par voyage, par départ, par hôtel du catalogue (hotelId) et par type de
//   chambre (libellé comparé sans casse ni tiret typographique, normLabel).

export const ACTIVE_STATUSES = ["pending", "confirmed", "paid", "completed"];

export const isActiveReservation = (res) => ACTIVE_STATUSES.includes(String(res?.status ?? "pending") || "pending");

/** « 2–5 ans » / « 2-5 ans » / « Triple » : comme normLabel (api/src/reservations/pricing.ts). */
export const normLabel = (s) =>
  String(s ?? "")
    .replace(/[–—]/g, "-")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();

const DAYS = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

function parseDayMonth(value) {
  const s = String(value ?? "").trim();
  let m = /^(\d{1,2})\/(\d{1,2})(?:\/(\d{4}))?$/.exec(s);
  if (m) {
    const day = Number(m[1]);
    const month = Number(m[2]);
    if (month < 1 || month > 12 || day < 1 || day > DAYS[month - 1]) return null;
    return { day, month, year: m[3] ? Number(m[3]) : undefined };
  }
  m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  if (m) return { year: Number(m[1]), month: Number(m[2]), day: Number(m[3]) };
  return null;
}

const iso = (d) => d.toISOString().slice(0, 10);

/** Prochaine occurrence (≥ jour de référence, en UTC) d'une date JJ/MM ; année explicite respectée. Copie de travel-dates.ts. */
export function nextOccurrence(value, reference) {
  const p = parseDayMonth(value);
  if (!p) return null;
  const r = reference instanceof Date ? reference : new Date(reference);
  if (Number.isNaN(r.getTime())) return null;
  const ref = new Date(Date.UTC(r.getUTCFullYear(), r.getUTCMonth(), r.getUTCDate()));
  if (p.year) return new Date(Date.UTC(p.year, p.month - 1, p.day));
  const build = (y) => {
    const leap = (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
    return new Date(Date.UTC(y, p.month - 1, p.month === 2 && p.day === 29 && !leap ? 28 : p.day));
  };
  const thisYear = build(ref.getUTCFullYear());
  return thisYear >= ref ? thisYear : build(ref.getUTCFullYear() + 1);
}

/** Départ d'un dossier (AAAA-MM-JJ) comme reservationTravel côté API ; null si indéterminé. */
export function reservationTravelStart(res) {
  if (typeof res?.travelStart === "string" && res.travelStart) return res.travelStart;
  const start = nextOccurrence(res?.dateFrom, res?.$createdAt || res?.createdAt || new Date());
  return start ? iso(start) : null;
}

function parseHotels(raw) {
  try {
    const v = typeof raw === "string" ? JSON.parse(raw) : raw;
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}

/**
 * Chambres tenues par départ : `{ [packageId]: { [travelStart]: { [hotelId]: { [type normalisé]: qty } } } }`.
 * Dossiers sans départ lisible rangés sous la clé "" (l'API ne les compte sur aucun départ).
 */
export function bookedRoomsByDeparture(reservationDocs) {
  const map = {};
  (reservationDocs || []).forEach((res) => {
    if (!res?.packageId || !isActiveReservation(res)) return;
    const start = reservationTravelStart(res) || "";
    parseHotels(res.hotels).forEach((h) => {
      if (!h?.hotelId) return;
      (h.rooms || []).forEach((r) => {
        const qty = Number(r?.qty) || 0;
        if (!r?.type || qty <= 0) return;
        const perHotel = (((map[res.packageId] ||= {})[start] ||= {})[h.hotelId] ||= {});
        const key = normLabel(r.type);
        perHotel[key] = (perHotel[key] || 0) + qty;
      });
    });
  });
  return map;
}

/**
 * Résumé `{ [hotelId]: { [packageId]: { [type]: n } } }` : pour chaque type,
 * le départ le plus rempli (le contingent s'applique à chaque départ ; un
 * total sur toute l'année n'aurait pas de sens face au quota). Sert aux
 * vues sans départ choisi (éditeur de voyage, fiche voyage) et au
 * `bookedSnapshot` historique. Le libellé du type est gardé tel que saisi.
 */
export function computeBookedRooms(reservationDocs) {
  const perDeparture = {};
  (reservationDocs || []).forEach((res) => {
    if (!res?.packageId || !isActiveReservation(res)) return;
    const start = reservationTravelStart(res) || "";
    parseHotels(res.hotels).forEach((h) => {
      if (!h?.hotelId) return;
      (h.rooms || []).forEach((r) => {
        if (!r?.type) return;
        const perType = ((((perDeparture[h.hotelId] ||= {})[res.packageId] ||= {})[r.type] ||= {}));
        perType[start] = (perType[start] || 0) + (Number(r.qty) || 0);
      });
    });
  });
  const map = {};
  Object.entries(perDeparture).forEach(([hotelId, perPackage]) => {
    Object.entries(perPackage).forEach(([packageId, perType]) => {
      Object.entries(perType).forEach(([type, byStart]) => {
        ((map[hotelId] ||= {})[packageId] ||= {})[type] = Math.max(...Object.values(byStart));
      });
    });
  });
  return map;
}

/** Chambres tenues sur un départ précis (0 si rien). */
export function bookedOnDeparture(byDeparture, { packageId, start, hotelId, type }) {
  return byDeparture?.[packageId]?.[start || ""]?.[hotelId]?.[normLabel(type)] || 0;
}

/**
 * Quantité de ce type que le dossier tient lui-même sur son départ (0 s'il
 * n'est pas actif : il n'est alors pas compté dans le stock).
 */
export function ownHeldQty(res, hotelId, type) {
  if (!res || !isActiveReservation(res)) return 0;
  const key = normLabel(type);
  return parseHotels(res.hotels)
    .filter((h) => h?.hotelId === hotelId)
    .flatMap((h) => h.rooms || [])
    .filter((r) => normLabel(r?.type) === key)
    .reduce((s, r) => s + (Number(r.qty) || 0), 0);
}

/**
 * Formule (catégorie) du voyage d'où vient la ligne d'hôtel du dossier :
 * celle de `category` qui contient l'hôtel, sinon la première qui le contient.
 */
export function packageHotelEntry(pkgData, hotelId, category) {
  if (!pkgData || !hotelId) return null;
  const cats = pkgData.hotelCategories || [];
  const wanted = normLabel(category);
  const find = (cat) => (cat.hotels || []).find((h) => h.hotelId === hotelId);
  if (wanted) {
    for (const cat of cats) {
      if (normLabel(cat.label) !== wanted) continue;
      const hit = find(cat);
      if (hit) return { row: hit, cat };
    }
  }
  for (const cat of cats) {
    const hit = find(cat);
    if (hit) return { row: hit, cat };
  }
  return null;
}

/**
 * Le dossier ferait-il dépasser le contingent de ce départ ? `globalBooked`
 * (chambres tenues sur le départ) inclut déjà la quantité enregistrée du
 * dossier (`originalQty`) : on la retire avant d'ajouter le brouillon.
 */
export function wouldExceedCapacity({ draftQty, catalogTotal, globalBooked, originalQty }) {
  const bookedByOthers = (globalBooked || 0) - (originalQty || 0);
  return bookedByOthers + (draftQty || 0) > (catalogTotal || 0);
}

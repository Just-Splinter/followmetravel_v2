// Encarts « Être prévenu » du site public : quand proposer l'abonnement aux
// notifications, et ce que ce navigateur a déjà choisi. Fonctions pures
// (testées dans pushOffer.test.js) + petit stockage local, toujours protégé
// (navigation privée, stockage bloqué : rien ne casse, l'encart s'affiche).
//
// Règles :
//  - jamais de demande d'autorisation à l'arrivée : l'encart est dans la page,
//    l'autorisation du navigateur n'est demandée qu'au clic ;
//  - une seule proposition par visite (onglet), sur la première page qui en a une ;
//  - « Non merci » mémorisé 90 jours ;
//  - rien si le navigateur ne sait pas, a bloqué, ou si l'intérêt est déjà suivi.

const DISMISS_KEY = "fmt_push_dismissed";
const INTERESTS_KEY = "fmt_push_interests";
const OFFER_KEY = "fmt_push_offer";
export const DISMISS_DAYS = 90;

const safe = (fn, fallback = null) => {
  try {
    return fn();
  } catch {
    return fallback;
  }
};

/** Identifiant d'intérêt d'une destination : id du catalogue, sinon « pays:<nom> ». */
export function destinationInterest(id, name) {
  if (id && /^[A-Za-z0-9:_-]{1,60}$/.test(id)) return id;
  const slug = String(name || "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 50);
  return slug ? `pays:${slug}` : null;
}

/** L'intérêt demandé est-il déjà suivi par ce navigateur ? */
export function interestCovered(known, interest) {
  if (!known || !interest) return false;
  if (interest.omra) return !!known.omra;
  const wanted = interest.destinations || [];
  return wanted.length > 0 && wanted.every((d) => (known.destinations || []).includes(d));
}

/**
 * Décision pour un encart : "hide", "show" (bouton « Me prévenir ») ou
 * "ios" (iPhone dans Safari : expliquer l'ajout à l'écran d'accueil).
 */
export function offerDecision({ env, dismissedAt = null, now = Date.now(), sessionOffer = null, key, known = null, interest = null }) {
  if (["unsupported", "ios-old", "denied"].includes(env)) return "hide";
  if (dismissedAt && now - dismissedAt < DISMISS_DAYS * 86_400_000) return "hide";
  if (interestCovered(known, interest)) return "hide";
  if (sessionOffer && sessionOffer !== key) return "hide";
  return env === "ios-install" ? "ios" : "show";
}

/* ── Stockage (protégé) ──────────────────────────────────────────────── */

export const dismissedAt = () => safe(() => Number(localStorage.getItem(DISMISS_KEY)) || null);
export const dismissOffers = () => safe(() => localStorage.setItem(DISMISS_KEY, String(Date.now())));
export const sessionOffer = () => safe(() => sessionStorage.getItem(OFFER_KEY));
/** Cette page prend la proposition de la visite (les autres pages n'en affichent plus). */
export const claimOffer = (key) => safe(() => sessionStorage.getItem(OFFER_KEY) || sessionStorage.setItem(OFFER_KEY, key));

export function knownInterests() {
  return safe(() => JSON.parse(localStorage.getItem(INTERESTS_KEY) || "null"));
}

export function rememberInterests(interests = {}, { replace = false } = {}) {
  safe(() => {
    const prev = replace ? {} : knownInterests() || {};
    const next = {
      destinations: [...new Set([...(prev.destinations || []), ...(interests.destinations || [])])],
      omra: !!(prev.omra || interests.omra),
    };
    if (!next.omra && !next.destinations.length) localStorage.removeItem(INTERESTS_KEY);
    else localStorage.setItem(INTERESTS_KEY, JSON.stringify(next));
  });
}

// Concierge du site (FollowmeAgent présenté en barre, conversation et cartes).
// Logique pure, partagée par l'accueil (bundle d'entrée) et le panneau du chat
// (chargé à la demande) : réglages par défaut, cartes d'offres, puces, payloads.
// Les cartes viennent toujours du serveur (GET /v1/chat/messages,
// GET /v1/chat/featured-offers) ou des voyages publiés déjà chargés : aucun
// prix n'est écrit ici. Testé dans concierge.test.js.

/** Textes par défaut quand le dashboard ne fournit pas `concierge` (Console › Chat du site). */
export const CONCIERGE_DEFAULTS = {
  fr: {
    name: "Votre assistant voyage Follow Me",
    promise: "Réponses immédiates · conseillers aux heures d'ouverture",
    inspirations: [
      { value: "soleil", label: "Vacances au soleil" },
      { value: "famille", label: "Voyage en famille" },
      { value: "omra", label: "Omra" },
      { value: "luxe", label: "Séjour de luxe" },
      { value: "culture", label: "Culture & découverte" },
    ],
  },
  en: {
    name: "Your Follow Me travel assistant",
    promise: "Instant answers · advisors during opening hours",
    inspirations: [
      { value: "soleil", label: "Sunny holidays" },
      { value: "famille", label: "Family trip" },
      { value: "omra", label: "Umrah" },
      { value: "luxe", label: "Luxury stay" },
      { value: "culture", label: "Culture & discovery" },
    ],
  },
  ar: {
    name: "مساعدك للسفر من Follow Me",
    promise: "ردود فورية · مستشارون خلال أوقات العمل",
    inspirations: [
      { value: "soleil", label: "عطلة تحت الشمس" },
      { value: "famille", label: "سفر مع العائلة" },
      { value: "omra", label: "عمرة" },
      { value: "luxe", label: "إقامة فاخرة" },
      { value: "culture", label: "ثقافة واكتشاف" },
    ],
  },
};

export const MAX_INSPIRATIONS = 6;
export const MAX_BUDGET_BANDS = 6;
export const MAX_CARDS = 4;

const str = (v, max = 200) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const isObj = (v) => !!v && typeof v === "object" && !Array.isArray(v);

/** Puces { value, label } valides (libellé et valeur non vides, sans doublon de valeur). */
export function cleanOptions(list, max = MAX_INSPIRATIONS) {
  const seen = new Set();
  const out = [];
  for (const o of Array.isArray(list) ? list : []) {
    if (!isObj(o)) continue;
    const value = str(o.value, 60);
    const label = str(o.label, 80);
    if (!value || !label || seen.has(value)) continue;
    seen.add(value);
    out.push({ value, label });
    if (out.length >= max) break;
  }
  return out;
}

/** Tranches de budget { value, label, max } (max : plafond par personne en DH, null pour la dernière tranche ouverte). */
export function cleanBudgetBands(list) {
  const seen = new Set();
  const out = [];
  for (const o of Array.isArray(list) ? list : []) {
    if (!isObj(o)) continue;
    const value = str(o.value, 60);
    const label = str(o.label, 80);
    const n = Number(o.max);
    const max = o.max === null || o.max === undefined || o.max === "" || !Number.isFinite(n) || n <= 0 ? null : Math.round(n);
    if (!value || !label || seen.has(value)) continue;
    seen.add(value);
    out.push({ value, label, max });
    if (out.length >= MAX_BUDGET_BANDS) break;
  }
  return out;
}

/** URL d'avatar acceptée : https, http en local, ou chemin du site. */
export function safeAvatarUrl(v) {
  const s = str(v, 600);
  if (!s) return "";
  if (/^https:\/\//i.test(s) || /^http:\/\/localhost[:/]/i.test(s) || /^\/(?!\/)/.test(s)) return s;
  return "";
}

/**
 * Réglages du Concierge à partir de la config publique du chat
 * (`config.concierge`, facultatif) : défauts par langue quand un champ manque.
 */
export function conciergeSettings(config, locale = "fr") {
  const d = CONCIERGE_DEFAULTS[locale] || CONCIERGE_DEFAULTS.fr;
  const c = isObj(config?.concierge) ? config.concierge : {};
  const inspirations = cleanOptions(c.inspirations);
  return {
    name: str(c.name, 80) || d.name,
    promise: str(c.promise, 160) || d.promise,
    avatarUrl: safeAvatarUrl(c.avatarUrl),
    inspirations: inspirations.length ? inspirations : d.inspirations,
    budgetBands: cleanBudgetBands(c.budgetBands),
  };
}

/* ── Cartes d'offres ─────────────────────────────────────────────────── */

const ISO_DAY = /^\d{4}-\d{2}-\d{2}/;

/** Lien interne du site (navigation sans rechargement) : « /… » mais pas « //… ». */
export const isInternalHref = (href) => typeof href === "string" && /^\/(?!\/)/.test(href);

/** Lien accepté sur une carte : chemin du site ou https. */
const safeHref = (href) => (isInternalHref(href) || /^https:\/\//i.test(String(href || "")) ? href : "");

/** Carte « offer » du contrat, nettoyée ; null si inutilisable (pas d'identifiant, de titre ou de lien). */
export function normalizeCard(c) {
  if (!isObj(c) || (c.type && c.type !== "offer")) return null;
  const packageId = str(c.packageId, 80);
  const title = str(c.title, 120);
  const href = safeHref(c.href);
  if (!packageId || !title || !href) return null;
  const price = Number(c.fromPrice);
  return {
    type: "offer",
    packageId,
    title,
    country: str(c.country, 80),
    duration: str(c.duration, 60),
    tagline: str(c.tagline, 160) || null,
    image: typeof c.image === "string" && c.image ? c.image : null,
    fromPrice: c.fromPrice !== null && c.fromPrice !== undefined && Number.isFinite(price) && price > 0 ? price : null,
    perPerson: true,
    nextDepartures: (Array.isArray(c.nextDepartures) ? c.nextDepartures : []).filter((d) => typeof d === "string" && ISO_DAY.test(d)).slice(0, 3),
    budgetFit: c.budgetFit === "in" || c.budgetFit === "above" ? c.budgetFit : null,
    href,
    bookHref: safeHref(c.bookHref) || null,
  };
}

/** Liste de cartes valides, sans doublon de voyage, `max` au plus. */
export function normalizeCards(list, max = MAX_CARDS) {
  const seen = new Set();
  const out = [];
  for (const raw of Array.isArray(list) ? list : []) {
    const c = normalizeCard(raw);
    if (!c || seen.has(c.packageId)) continue;
    seen.add(c.packageId);
    out.push(c);
    if (out.length >= max) break;
  }
  return out;
}

/** Cartes du dernier message (assistant ou conseiller) qui en porte. */
export function lastConversationCards(messages, max = MAX_CARDS) {
  const list = messages || [];
  for (let i = list.length - 1; i >= 0; i--) {
    const m = list[i];
    if (!m || m.from === "visitor") continue;
    const cards = normalizeCards(m.cards, max);
    if (cards.length) return cards;
  }
  return [];
}

/**
 * Repli de la colonne « Votre sélection » : voyages publiés « À la une »
 * déjà chargés par l'accueil (homeData.packageCards), au format des cartes.
 */
export function featuredFallbackCards(homeCards, packagePath, max = 3) {
  return normalizeCards(
    (homeCards || [])
      .filter((p) => p && p.featured)
      .map((p) => ({
        type: "offer",
        packageId: p.id,
        title: p.title,
        country: p.country,
        duration: p.duration,
        tagline: p.tagline || null,
        image: p.img || null,
        fromPrice: p.price > 0 ? p.price : null,
        nextDepartures: p.next ? [p.next] : [],
        budgetFit: null,
        href: packagePath(p.id, p.title),
        bookHref: `/reserver/${encodeURIComponent(p.id)}${p.next ? `?date=${p.next}` : ""}`,
      })),
    max,
  );
}

/**
 * Cartes de la colonne « Votre sélection » : celles de la conversation en
 * cours, sinon la sélection du serveur (featured-offers), sinon les voyages
 * « À la une » de l'accueil ; aucune → colonne masquée.
 */
export function selectionCards({ conversation, featured, fallback, max = 3 } = {}) {
  const pick = (list) => normalizeCards(list, max);
  const conv = pick(conversation);
  if (conv.length) return { source: "conversation", cards: conv };
  const feat = pick(featured);
  if (feat.length) return { source: "featured", cards: feat };
  const fb = pick(fallback);
  if (fb.length) return { source: "fallback", cards: fb };
  return { source: null, cards: [] };
}

/* ── Puces (questions du brief) ──────────────────────────────────────── */

export const ASK_SLOTS = ["mood", "month", "travelers", "budget"];

/**
 * Question en attente : `ask` du dernier message du fil, s'il vient de
 * l'assistant ou d'un conseiller (suggestion validée) — le visiteur n'a pas
 * encore répondu. null sinon.
 */
export function pendingAsk(messages) {
  const list = messages || [];
  const last = list[list.length - 1];
  if (!last || (last.from !== "agent" && last.from !== "human") || !isObj(last.ask)) return null;
  const slot = ASK_SLOTS.includes(last.ask.slot) ? last.ask.slot : null;
  const options = cleanOptions(last.ask.options, 8);
  if (!slot || !options.length) return null;
  return { slot, question: str(last.ask.question, 300), options, messageId: last.id };
}

/** Le visiteur n'a encore rien écrit : état 1 (puces d'inspiration). */
export const isFreshConversation = (messages) => !(messages || []).some((m) => m && m.from === "visitor");

/* ── Envoi ───────────────────────────────────────────────────────────── */

/** Contexte de page envoyé avec chaque message : chemin et voyage consulté. */
export function pageContext(pathname, packageId) {
  const page = String(pathname || "/").slice(0, 300) || "/";
  return packageId ? { page, packageId: String(packageId) } : { page };
}

/** Réponse par puce : { slot, value } si la puce est valide, sinon null. */
export function chipAnswer(slot, option) {
  if (!ASK_SLOTS.includes(slot) || !option || !str(option.value, 60)) return null;
  return { slot, value: str(option.value, 60) };
}

/* ── Affichage ───────────────────────────────────────────────────────── */

const intlTag = (locale) => (locale === "ar" ? "ar-MA" : locale === "en" ? "en-GB" : "fr-FR");

/** « 9 900 DH » (montant du serveur, jamais recalculé). */
export function formatDh(n, locale = "fr") {
  return `${new Intl.NumberFormat(locale === "ar" ? "ar-MA" : "fr-MA").format(Math.round(Number(n) || 0))} DH`;
}

/** « 3 août » — date ISO lue comme un jour civil (sans fuseau). */
export function shortDay(iso, locale = "fr") {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || ""));
  if (!m) return "";
  return new Intl.DateTimeFormat(intlTag(locale), { day: "numeric", month: "short", timeZone: "UTC" }).format(Date.UTC(+m[1], +m[2] - 1, +m[3]));
}

/** Initiale du visuel neutre d'une carte sans photo (première lettre ou chiffre du titre). */
export function cardInitial(title) {
  const m = /[\p{L}\p{N}]/u.exec(String(title || ""));
  return m ? m[0].toUpperCase() : "·";
}

/** « Istanbul · 8 jours » : pays (s'il diffère du titre) et durée. */
export function cardMeta(card) {
  const parts = [];
  if (card.country && card.country.toLowerCase() !== card.title.toLowerCase()) parts.push(card.country);
  if (card.duration) parts.push(card.duration);
  return parts.join(" · ");
}

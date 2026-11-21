import { packagePath } from "../common/slug";
import { MOOD_ANY, bookingPath, cleanText, type BudgetBand, type ConciergeOption, type ConciergeSettings } from "./chat.core";

/**
 * Concierge du site — fonctions pures (testées dans api/test/concierge.test.ts) :
 * le brief de la conversation (envie, période, voyageurs, budget), la
 * question suivante sans IA, le classement des voyages du catalogue, les
 * cartes d'offres et les phrases gabarits. Aucun nombre ne vient de l'IA :
 * prix, dates, photos et liens des cartes sont lus dans le catalogue.
 */

export type Slot = "mood" | "month" | "travelers" | "budget";
export const SLOTS: Slot[] = ["mood", "month", "travelers", "budget"];
export const isSlot = (v: unknown): v is Slot => SLOTS.includes(v as Slot);
export const TRAVELERS = ["solo", "couple", "family", "group"] as const;
export type Travelers = (typeof TRAVELERS)[number];
export const MONTH_FLEX = "flex";
/** Au plus trois questions avant les premières cartes. */
export const MAX_QUESTIONS = 3;
export const MAX_CARDS = 4;

const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

export interface Brief {
  mood: string | null;
  /** Destination citée en texte libre (outil update_brief). */
  destination: string | null;
  /** « AAAA-MM » ou « flex ». */
  month: string | null;
  travelers: Travelers | null;
  adults: number | null;
  childrenAges: number[];
  /** Valeur de la tranche choisie (réglages du chat du site). */
  budget: string | null;
  /** Plafond par personne en DH ; null avec une tranche = sans plafond. */
  budgetMax: number | null;
  /** Questions à puces déjà posées. */
  asked: number;
  /** Cartes montrées au client (pour le conseiller et pour varier les propositions). */
  shown: { id: string; title: string; at: string }[];
  /** Page consultée au dernier message (voyage vérifié en base). */
  context: { page: string | null; packageId: string | null; title: string | null } | null;
  pages: { page: string; packageId: string | null; title: string | null; at: string }[];
  updatedAt: string | null;
}

export const emptyBrief = (): Brief => ({
  mood: null, destination: null, month: null, travelers: null, adults: null, childrenAges: [], budget: null, budgetMax: null,
  asked: 0, shown: [], context: null, pages: [], updatedAt: null,
});

const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === "object" && !Array.isArray(v);
const s = (v: unknown, n: number) => (typeof v === "string" && v.trim() ? cleanText(v, n) : null);
const intOr = (v: unknown, min: number, max: number): number | null => {
  const n = Number(v);
  return v !== null && v !== undefined && v !== "" && Number.isInteger(n) && n >= min && n <= max ? n : null;
};
export const isMonth = (v: unknown): v is string => typeof v === "string" && (v === MONTH_FLEX || MONTH_RE.test(v));
/** Chemin de page envoyé par le navigateur : chemin du site seulement, borné (jamais de texte libre au prompt). */
export const cleanPage = (v: unknown): string | null => {
  const p = typeof v === "string" ? v.trim().slice(0, 200) : "";
  return /^\/[A-Za-z0-9\-._~/%]*$/.test(p) ? p : null;
};
export const ages = (v: unknown): number[] =>
  (Array.isArray(v) ? v : []).map((a) => intOr(a, 0, 17)).filter((a): a is number => a !== null).slice(0, 10);

/** Brief enregistré (jsonb) → valeur complète et bornée. */
export function parseBrief(raw: unknown): Brief {
  const r = isObj(raw) ? raw : {};
  const ctx = isObj(r.context) ? r.context : null;
  return {
    mood: s(r.mood, 24),
    destination: s(r.destination, 80),
    month: isMonth(r.month) ? r.month : null,
    travelers: TRAVELERS.includes(r.travelers) ? r.travelers : null,
    adults: intOr(r.adults, 1, 60),
    childrenAges: ages(r.childrenAges),
    budget: s(r.budget, 24),
    budgetMax: intOr(r.budgetMax, 1, 10_000_000),
    asked: intOr(r.asked, 0, 50) ?? 0,
    shown: (Array.isArray(r.shown) ? r.shown : [])
      .filter((x: unknown) => isObj(x) && typeof x.id === "string")
      .slice(-12)
      .map((x: Record<string, unknown>) => ({ id: String(x.id).slice(0, 40), title: String(x.title ?? "").slice(0, 120), at: String(x.at ?? "").slice(0, 30) })),
    context: ctx ? { page: cleanPage(ctx.page), packageId: s(ctx.packageId, 40), title: s(ctx.title, 120) } : null,
    pages: (Array.isArray(r.pages) ? r.pages : [])
      .filter((x: unknown) => isObj(x) && cleanPage(x.page))
      .slice(0, 5)
      .map((x: Record<string, unknown>) => ({ page: cleanPage(x.page)!, packageId: s(x.packageId, 40), title: s(x.title, 120), at: String(x.at ?? "").slice(0, 30) })),
    updatedAt: typeof r.updatedAt === "string" ? r.updatedAt.slice(0, 30) : null,
  };
}

export const hasBudget = (b: Brief) => !!b.budget || b.budgetMax !== null;

export function slotKnown(b: Brief, slot: Slot): boolean {
  switch (slot) {
    case "mood": return !!(b.mood || b.destination);
    case "month": return !!b.month;
    case "travelers": return !!b.travelers || b.adults !== null;
    case "budget": return hasBudget(b);
  }
}

/** Assez pour chercher : une envie ou une destination, ET une période ou un budget. */
export const briefSufficient = (b: Brief) => slotKnown(b, "mood") && (slotKnown(b, "month") || slotKnown(b, "budget"));

/** Première case encore vide, dans l'ordre envie → période → voyageurs → budget. */
export const nextSlot = (b: Brief): Slot | null => SLOTS.find((x) => !slotKnown(b, x)) ?? null;

/**
 * Après une réponse : la recherche dès que le brief suffit (ou après trois
 * questions, pour montrer des offres vite), sinon la question suivante — on
 * saute ce qui est déjà connu.
 */
export function planAfterAnswer(b: Brief): { ask: Slot } | { search: true } {
  const next = nextSlot(b);
  if (!next || briefSufficient(b) || b.asked >= MAX_QUESTIONS) return { search: true };
  return { ask: next };
}

/** Réponse par puce → nouveau brief, ou null si la valeur n'est pas une option valide. */
export function applyAnswer(b: Brief, slot: Slot, value: unknown, c: ConciergeSettings): Brief | null {
  const v = typeof value === "string" ? value.trim().slice(0, 24) : "";
  const next: Brief = { ...b, childrenAges: [...b.childrenAges] };
  switch (slot) {
    case "mood":
      if (v !== MOOD_ANY && !c.inspirations.some((o) => o.value === v)) return null;
      next.mood = v;
      break;
    case "month":
      if (!isMonth(v)) return null;
      next.month = v;
      break;
    case "travelers":
      if (!TRAVELERS.includes(v as Travelers)) return null;
      next.travelers = v as Travelers;
      next.adults = v === "solo" ? 1 : v === "couple" ? 2 : v === "family" ? (b.adults && b.adults >= 1 ? b.adults : 2) : null;
      if (v !== "family") next.childrenAges = [];
      break;
    case "budget": {
      const band = c.budgetBands.find((o) => o.value === v);
      if (!band) return null;
      next.budget = band.value;
      next.budgetMax = band.max;
      break;
    }
  }
  return next;
}

/** Plafond cité en texte libre (outil update_brief) → tranche correspondante (la plus petite qui le contient). */
export function bandFor(max: number, bands: BudgetBand[]): BudgetBand | null {
  return bands.find((b) => b.max !== null && max <= b.max) ?? bands.find((b) => b.max === null) ?? null;
}

/** Comparaison serveur du prix « à partir de » par personne au plafond du brief (pas un devis). */
export function budgetFit(fromPrice: number | null, b: Brief | null): "in" | "above" | null {
  if (!b || !hasBudget(b) || fromPrice === null || !(fromPrice > 0)) return null;
  if (b.budgetMax === null) return "in";
  return fromPrice <= b.budgetMax ? "in" : "above";
}

/* ── Catalogue → cartes ───────────────────────────────────────────────── */

/** Voyage publié tel que le serveur le lit (hors Omra), départs ouverts en ISO triés. */
export interface CatalogEntry {
  id: string;
  title: string;
  country: string;
  duration: string;
  tagline: string | null;
  image: string | null;
  fromPrice: number | null;
  departures: string[];
  featured: boolean;
  childRate: boolean;
  mode: "sejour" | "circuit" | "mixte" | null;
  maxStars: number | null;
  /** Mots du titre, du pays, de l'accroche et des tags (classement par envie). */
  words: string[];
}

export interface OfferCard {
  type: "offer";
  packageId: string;
  title: string;
  country: string;
  duration: string;
  tagline: string | null;
  image: string | null;
  fromPrice: number | null;
  perPerson: true;
  nextDepartures: string[];
  budgetFit: "in" | "above" | null;
  href: string;
  bookHref: string;
}

export interface Ask {
  slot: Slot;
  question: string;
  options: ConciergeOption[];
}

export const words = (v: string) => v.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().split(/[^a-z0-9؀-ۿ]+/).filter((w) => w.length > 1);

/** Départs de la carte : ceux du mois choisi s'il y en a, sinon les prochains ; trois au plus. */
export function cardDepartures(e: CatalogEntry, b: Brief | null): string[] {
  const m = b?.month && b.month !== MONTH_FLEX ? b.month : null;
  const inMonth = m ? e.departures.filter((d) => d.startsWith(m)) : [];
  return (inMonth.length ? inMonth : e.departures).filter((d) => ISO_DAY.test(d)).slice(0, 3);
}

/** Carte d'offre : uniquement des données du catalogue, liens vers la fiche et la réservation pré-remplie. */
export function offerCard(e: CatalogEntry, o: { brief?: Brief | null; conversationId?: string | null } = {}): OfferCard {
  const b = o.brief ?? null;
  const nextDepartures = cardDepartures(e, b);
  const family = b && (b.travelers === "family" || b.childrenAges.length);
  return {
    type: "offer",
    packageId: e.id,
    title: e.title,
    country: e.country,
    duration: e.duration,
    tagline: e.tagline,
    image: e.image,
    fromPrice: e.fromPrice,
    perPerson: true,
    nextDepartures,
    budgetFit: budgetFit(e.fromPrice, b),
    href: packagePath(e.id, e.title),
    bookHref: bookingPath({
      packageId: e.id, channel: "web", conversationId: o.conversationId ?? null, date: nextDepartures[0] ?? null,
      adults: b?.adults ?? null, ages: family ? b!.childrenAges : null, campaign: "concierge",
    }),
  };
}

/** Mots associés aux puces d'inspiration par défaut (classement doux : le catalogue n'a pas encore d'ambiances). */
const MOOD_WORDS: Record<string, string[]> = {
  soleil: ["plage", "soleil", "mer", "beach", "balneaire", "ile", "iles", "lagon", "maldives", "bali", "zanzibar", "antalya", "bodrum", "phuket", "thailande", "seychelles", "maurice", "tenerife", "sun", "tropical"],
  famille: ["famille", "family", "enfant", "enfants", "kids", "parc", "disney"],
  luxe: ["luxe", "luxury", "prestige", "premium", "palace", "exception", "exclusif"],
  culture: ["culture", "culturel", "decouverte", "histoire", "historique", "patrimoine", "circuit", "musee", "tour"],
};

export function moodScore(e: CatalogEntry, mood: string | null, label = ""): number {
  if (!mood || mood === MOOD_ANY) return 0;
  const list = MOOD_WORDS[mood] ?? words(label);
  let score = list.filter((w) => e.words.some((h) => h.startsWith(w))).length;
  if (mood === "famille" && e.childRate) score += 2;
  if (mood === "luxe") score += (e.featured ? 1 : 0) + ((e.maxStars ?? 0) >= 5 ? 2 : 0);
  if (mood === "culture" && e.mode === "circuit") score += 2;
  return score;
}

/**
 * Voyages proposés pour un brief : filtre du mois (et de la destination si
 * elle est connue), puis dans le budget d'abord, l'envie, « À la une », les
 * voyages pas encore montrés, le prochain départ. Trois au plus.
 */
export function rankOffers(entries: CatalogEntry[], b: Brief, o: { moodLabel?: string; limit?: number } = {}): CatalogEntry[] {
  const m = b.month && b.month !== MONTH_FLEX ? b.month : null;
  let list = entries.filter((e) => e.departures.length && (!m || e.departures.some((d) => d.startsWith(m))));
  if (b.destination) {
    const q = words(b.destination);
    list = list.filter((e) => q.some((w) => e.words.some((h) => h.startsWith(w) || w.startsWith(h))));
  }
  const seen = new Set(b.shown.map((x) => x.id));
  const score = (e: CatalogEntry) => {
    const fit = budgetFit(e.fromPrice, b);
    return (fit === "in" ? 2 : fit === null ? 1 : 0) * 1000 + moodScore(e, b.mood, o.moodLabel) * 20 + (e.featured ? 10 : 0) + (seen.has(e.id) ? 0 : 5);
  };
  return list
    .map((e) => ({ e, sc: score(e) }))
    .sort((x, y) => y.sc - x.sc || (x.e.departures[0] ?? "9").localeCompare(y.e.departures[0] ?? "9") || x.e.title.localeCompare(y.e.title))
    .slice(0, o.limit ?? 3)
    .map((x) => x.e);
}

/** Mois (AAAA-MM) des prochains départs ouverts du catalogue, à partir du mois en cours. */
export function departureMonths(entries: CatalogEntry[], today: string, max = 6): string[] {
  const from = today.slice(0, 7);
  return [...new Set(entries.flatMap((e) => e.departures.map((d) => d.slice(0, 7))))].filter((m) => MONTH_RE.test(m) && m >= from).sort().slice(0, max);
}

/** « À la une » avec un départ ouvert d'abord, complétés par les prochains départs. */
export function featuredEntries(entries: CatalogEntry[], max = 3): CatalogEntry[] {
  const withDep = entries.filter((e) => e.departures.length);
  const byNext = (a: CatalogEntry, b: CatalogEntry) => a.departures[0].localeCompare(b.departures[0]) || a.title.localeCompare(b.title);
  const featured = withDep.filter((e) => e.featured).sort(byNext);
  const others = withDep.filter((e) => !e.featured).sort(byNext);
  return [...featured, ...others].slice(0, max);
}

/* ── Textes ───────────────────────────────────────────────────────────── */

export type Lang = "fr" | "en" | "ar";
export const langOf = (v: unknown): Lang => (v === "en" || v === "ar" ? v : "fr");
const LOCALE: Record<Lang, string> = { fr: "fr-FR", en: "en-GB", ar: "ar-MA" };

export function monthLabel(month: string, lang: Lang, capital = false): string {
  if (!MONTH_RE.test(month)) return month;
  const t = new Intl.DateTimeFormat(LOCALE[lang], { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${month}-01T00:00:00Z`));
  return capital ? t.charAt(0).toUpperCase() + t.slice(1) : t;
}

const T = {
  fr: {
    q: { mood: "Quelle envie pour ce voyage ?", month: "Quand souhaitez-vous partir ?", travelers: "Avec qui partez-vous ?", budget: "Quel budget par personne prévoyez-vous ?" },
    ack: "Avec plaisir.",
    noted: "C'est noté.",
    familyHint: "Si vous le souhaitez, écrivez-moi l'âge des enfants.",
    travelers: { solo: "Seul(e)", couple: "En couple", family: "En famille", group: "Entre amis ou en groupe" },
    flex: "Je suis flexible",
    any: "Je ne sais pas encore",
    otherDates: "Envie d'autres dates ?",
    otherBudget: "Un autre budget ?",
    refineBudget: "Pour affiner, quel budget par personne prévoyez-vous ?",
    results: (n: number, month: string | null, fit: "all" | "some" | "none" | null) => {
      const what = n === 1 ? "un voyage" : `${n} voyages`;
      const when = month ? ` en ${month}` : "";
      if (fit === "all") return `Voici ${what}${when} dans votre budget :`;
      if (fit === "none") return `Je n'ai rien trouvé${when} dans votre budget ; voici ${n === 1 ? "le voyage le plus proche" : `les ${n} voyages les plus proches`} :`;
      if (fit === "some") return `Voici ${what}${when} ; certains dépassent votre budget :`;
      return n === 1 ? `Voici un voyage${when} qui pourrait vous plaire :` : `Voici ${n} voyages${when} qui pourraient vous plaire :`;
    },
    none: (month: string | null) =>
      `Je n'ai pas trouvé de voyage${month ? ` avec un départ en ${month}` : ""} qui corresponde à votre demande. Un conseiller peut vous proposer d'autres options : laissez-nous vos coordonnées, ou continuez sur WhatsApp.`,
    omra: (url: string, open: boolean, opening: string | null) =>
      `Pour l'Omra, un conseiller confirme toujours le programme, le prix et les places. Découvrez nos programmes sur la page Omra : ${url}\nUn conseiller peut vous accompagner ${open ? "dès maintenant" : opening ? `${opening} (l'agence est fermée en ce moment)` : "à la réouverture de l'agence"}.`,
  },
  en: {
    q: { mood: "What kind of trip are you dreaming of?", month: "When would you like to travel?", travelers: "Who are you travelling with?", budget: "What is your budget per person?" },
    ack: "With pleasure.",
    noted: "Noted.",
    familyHint: "If you like, tell me the children's ages.",
    travelers: { solo: "On my own", couple: "As a couple", family: "With family", group: "With friends or a group" },
    flex: "I'm flexible",
    any: "Not sure yet",
    otherDates: "Other dates?",
    otherBudget: "Another budget?",
    refineBudget: "To narrow it down, what is your budget per person?",
    results: (n: number, month: string | null, fit: "all" | "some" | "none" | null) => {
      const what = n === 1 ? "one trip" : `${n} trips`;
      const when = month ? ` in ${month}` : "";
      if (fit === "all") return `Here ${n === 1 ? "is" : "are"} ${what}${when} within your budget:`;
      if (fit === "none") return `I found nothing${when} within your budget; here ${n === 1 ? "is the closest trip" : `are the ${n} closest trips`}:`;
      if (fit === "some") return `Here ${n === 1 ? "is" : "are"} ${what}${when}; some are above your budget:`;
      return `Here ${n === 1 ? "is" : "are"} ${what}${when} you might like:`;
    },
    none: (month: string | null) =>
      `I couldn't find a trip${month ? ` departing in ${month}` : ""} matching your request. An advisor can suggest other options: leave your details, or continue on WhatsApp.`,
    omra: (url: string, open: boolean, opening: string | null) =>
      `For Umrah, an advisor always confirms the programme, price and availability. See our programmes on the Umrah page: ${url}\nAn advisor can help you ${open ? "right now" : opening ? `from ${opening} (the agency is closed at the moment)` : "when the agency reopens"}.`,
  },
  ar: {
    q: { mood: "ما نوع الرحلة التي تحلم بها؟", month: "متى تريد السفر؟", travelers: "مع من ستسافر؟", budget: "ما هي ميزانيتك للشخص الواحد؟" },
    ack: "بكل سرور.",
    noted: "تم التسجيل.",
    familyHint: "يمكنك أن تكتب لي أعمار الأطفال إن أردت.",
    travelers: { solo: "وحدي", couple: "زوجان", family: "مع العائلة", group: "مع الأصدقاء أو مجموعة" },
    flex: "تواريخي مرنة",
    any: "لا أعرف بعد",
    otherDates: "تواريخ أخرى؟",
    otherBudget: "ميزانية أخرى؟",
    refineBudget: "لتدقيق الاختيار، ما هي ميزانيتك للشخص الواحد؟",
    results: (n: number, month: string | null, fit: "all" | "some" | "none" | null) => {
      const when = month ? ` في ${month}` : "";
      if (fit === "all") return `إليك رحلات${when} ضمن ميزانيتك:`;
      if (fit === "none") return `لم أجد رحلات${when} ضمن ميزانيتك؛ إليك الأقرب:`;
      if (fit === "some") return `إليك رحلات${when}؛ بعضها يتجاوز ميزانيتك:`;
      return `إليك رحلات${when} قد تعجبك:`;
    },
    none: (month: string | null) => `لم أجد رحلة${month ? ` تنطلق في ${month}` : ""} تناسب طلبك. يمكن لمستشار أن يقترح عليك خيارات أخرى: اترك لنا معلوماتك أو تابع على واتساب.`,
    omra: (url: string, open: boolean, _opening: string | null) =>
      `بالنسبة للعمرة، يؤكد مستشار دائما البرنامج والسعر والأماكن. اكتشف برامجنا في صفحة العمرة: ${url}\n${open ? "يمكن لمستشار مساعدتك الآن." : "سيتواصل معك مستشار عند إعادة فتح الوكالة."}`,
  },
};

export const texts = (lang: Lang) => T[lang];

/** Question à puces d'une case du brief (options tirées des réglages et du catalogue). */
export function askFor(slot: Slot, c: ConciergeSettings, months: string[], lang: Lang, o: { question?: string; exclude?: string | null } = {}): Ask {
  const t = T[lang];
  let options: ConciergeOption[];
  switch (slot) {
    case "mood": options = [...c.inspirations, { value: MOOD_ANY, label: t.any }]; break;
    case "month": options = [...months.map((m) => ({ value: m, label: monthLabel(m, lang, true) })), { value: MONTH_FLEX, label: t.flex }]; break;
    case "travelers": options = TRAVELERS.map((v) => ({ value: v, label: t.travelers[v] })); break;
    case "budget": options = c.budgetBands.map((b) => ({ value: b.value, label: b.label })); break;
  }
  if (o.exclude) options = options.filter((x) => x.value !== o.exclude);
  return { slot, question: o.question ?? t.q[slot], options };
}

/** Relance sous les cartes : le budget s'il manque (badge « Dans votre budget »), puis d'autres dates, puis un autre budget. */
export function followUpAsk(b: Brief, c: ConciergeSettings, months: string[], lang: Lang): Ask | null {
  const t = T[lang];
  if (!hasBudget(b) && c.budgetBands.length) return askFor("budget", c, months, lang, { question: t.refineBudget });
  if (b.month && b.month !== MONTH_FLEX && months.some((m) => m !== b.month)) {
    return askFor("month", c, months.filter((m) => m !== b.month).slice(0, 4), lang, { question: t.otherDates });
  }
  if (hasBudget(b) && c.budgetBands.length > 1) return askFor("budget", c, months, lang, { question: t.otherBudget, exclude: b.budget });
  if (!b.month && months.length) return askFor("month", c, months, lang);
  return null;
}

/** Phrase gabarit au-dessus des cartes (sans montant : les prix sont sur les cartes). */
export function resultsText(cards: OfferCard[], b: Brief, lang: Lang): string {
  const month = b.month && b.month !== MONTH_FLEX ? monthLabel(b.month, lang) : null;
  const fits = cards.map((x) => x.budgetFit);
  const fit = !hasBudget(b) ? null : fits.every((f) => f === "in") ? "all" : fits.every((f) => f === "above") ? "none" : fits.some((f) => f === "above") ? "some" : "all";
  return T[lang].results(cards.length, month, fit);
}

/** Résumé du brief pour le conseiller (inbox du dashboard et de l'app). */
export function briefDigest(b: Brief, c: ConciergeSettings): string {
  const parts: string[] = [];
  const mood = b.mood === MOOD_ANY ? "pas encore d'idée" : c.inspirations.find((o) => o.value === b.mood)?.label ?? b.mood;
  if (mood) parts.push(`Envie : ${mood}`);
  if (b.destination) parts.push(`Destination : ${b.destination}`);
  if (b.month) parts.push(`Période : ${b.month === MONTH_FLEX ? "flexible" : monthLabel(b.month, "fr")}`);
  if (b.travelers || b.adults !== null) {
    const who = b.travelers ? { solo: "seul(e)", couple: "en couple", family: "en famille", group: "en groupe" }[b.travelers] : "";
    const detail = [b.adults !== null ? `${b.adults} adulte${b.adults > 1 ? "s" : ""}` : "", b.childrenAges.length ? `enfants de ${b.childrenAges.join(", ")} ans` : ""].filter(Boolean).join(", ");
    parts.push(`Voyageurs : ${[who, detail && `(${detail})`].filter(Boolean).join(" ")}`);
  }
  if (hasBudget(b)) {
    const band = c.budgetBands.find((o) => o.value === b.budget);
    // Tranche choisie par puce ; plafond exact s'il a été écrit en texte libre.
    const label = band && band.max === b.budgetMax ? band.label : b.budgetMax !== null ? `${b.budgetMax} DH au plus` : band?.label ?? "sans plafond";
    parts.push(`Budget par personne : ${label}`);
  }
  const lines = parts.length ? [parts.join(" · ")] : [];
  if (b.shown.length) lines.push(`Cartes montrées : ${[...new Set(b.shown.map((x) => x.title))].slice(-8).join(", ")}`);
  if (b.pages.length) lines.push(`Pages vues : ${b.pages.map((p) => p.title || p.page).join(", ")}`);
  return lines.join("\n");
}

/** Libellé d'une réponse par puce (texte du message du visiteur si le site n'en envoie pas). */
export function answerLabel(slot: Slot, value: string, c: ConciergeSettings, lang: Lang): string {
  const t = T[lang];
  switch (slot) {
    case "mood": return value === MOOD_ANY ? t.any : c.inspirations.find((o) => o.value === value)?.label ?? value;
    case "month": return value === MONTH_FLEX ? t.flex : monthLabel(value, lang, true);
    case "travelers": return t.travelers[value as Travelers] ?? value;
    case "budget": return c.budgetBands.find((o) => o.value === value)?.label ?? value;
  }
}

/** Page consultée (voyage vérifié) ajoutée au brief : contexte courant et cinq dernières pages. */
export function withPage(b: Brief, ctx: { page: string | null; packageId: string | null; title: string | null }, at = new Date()): Brief {
  const pages = ctx.page ? [{ page: ctx.page, packageId: ctx.packageId, title: ctx.title, at: at.toISOString() }, ...b.pages.filter((p) => p.page !== ctx.page)].slice(0, 5) : b.pages;
  return { ...b, context: ctx, pages };
}

/** Cartes montrées ajoutées au brief (dernières en fin de liste, sans doublon). */
export function withShown(b: Brief, cards: OfferCard[], at = new Date()): Brief {
  const ids = new Set(cards.map((x) => x.packageId));
  return { ...b, shown: [...b.shown.filter((x) => !ids.has(x.id)), ...cards.map((x) => ({ id: x.packageId, title: x.title, at: at.toISOString() }))].slice(-12) };
}

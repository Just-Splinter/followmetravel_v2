// Fiche agence : coordonnées, mentions légales, politique de paiement et
// d'annulation, CGV. Singleton dans `products` (data.kind = "agency"), comme
// le hero, l'omra et le contact — éditée dans Paramètres → Agence, lue par le
// site (WhatsApp, pied de page, CGV), l'API (PDF, échéancier, relances).
//
// Les valeurs par défaut doivent rester alignées avec api/src/agency/agency.ts.

export const AGENCY_KIND = "agency";

export const DEFAULT_CANCELLATION = [
  { daysBefore: 30, feePercent: 10 },
  { daysBefore: 15, feePercent: 30 },
  { daysBefore: 7, feePercent: 50 },
  { daysBefore: 0, feePercent: 100 },
];

/**
 * Garanties affichées sur les fiches voyage (liste du gérant du 30/11/2026).
 * La troisième annonce les conditions d'annulation, détaillées juste dessous
 * (celles du voyage, sinon celles de l'agence).
 */
export const DEFAULT_TRUST_BADGES = [
  "Agence agréée par le ministère du Tourisme · {licence}",
  "Assistance pendant le voyage",
  "Conditions d'annulation selon le voyage",
  "Paiement en deux échéances avant le départ",
];
/** Ancienne liste par défaut, jamais modifiée par l'agence : remplacée par la nouvelle. */
const LEGACY_TRUST_BADGES = ["Agence de voyages agréée", "Assistance 7j/7 pendant le voyage", "Paiement en plusieurs fois", "Conseiller dédié"];

const badgeList = (v) => (Array.isArray(v) ? v : String(v || "").split("\n")).map((b) => String(b || "").trim()).filter(Boolean);

/** Liste encore égale à l'ancienne liste par défaut (jamais personnalisée) ? */
export function isLegacyTrustBadges(value) {
  const raw = badgeList(value);
  return raw.length === LEGACY_TRUST_BADGES.length && raw.every((b, i) => b === LEGACY_TRUST_BADGES[i]);
}

/** Garanties de la fiche agence ({licence} remplacé, retiré s'il n'y a pas de licence). */
export function trustBadgesOf(agency = {}) {
  const raw = badgeList(agency.trustBadges);
  const list = raw.length && !isLegacyTrustBadges(raw) ? raw : DEFAULT_TRUST_BADGES;
  const licence = String(agency.licenceNumber || "").trim();
  return list
    .map((b) => (licence ? b.replaceAll("{licence}", licence) : b.replace(/\s*[·—–-]?\s*\{licence\}/g, "")).trim())
    .filter(Boolean);
}

/** Lundi–samedi 9 h–19 h, fermé le dimanche (mêmes clés que api/src/booking/opening-hours.ts). */
export const WEEK_DAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
export const DEFAULT_OPENING_HOURS = {
  sun: [],
  mon: [{ from: "09:00", to: "19:00" }],
  tue: [{ from: "09:00", to: "19:00" }],
  wed: [{ from: "09:00", to: "19:00" }],
  thu: [{ from: "09:00", to: "19:00" }],
  fri: [{ from: "09:00", to: "19:00" }],
  sat: [{ from: "09:00", to: "19:00" }],
};

/** Minutes d'ouverture par semaine (aperçu des réglages). */
export function weeklyOpenMinutes(hours) {
  const toMin = (v) => {
    const m = /^(\d{1,2}):(\d{2})$/.exec(String(v || ""));
    return m ? Number(m[1]) * 60 + Number(m[2]) : null;
  };
  let total = 0;
  for (const d of WEEK_DAYS) {
    for (const r of (hours && hours[d]) || []) {
      const a = toMin(r.from);
      const b = toMin(r.to);
      if (a !== null && b !== null && b > a) total += b - a;
    }
  }
  return total;
}

export const DEFAULT_AGENCY = {
  tradeName: "Asfari Voyage",
  legalName: "ASFARI VOYAGE",
  address: "",
  city: "",
  phones: ["+212 664 586 425", "+212 520 655 575"],
  // Encart « Besoin d'aide ? » des fiches voyage (vide : les téléphones ci-dessus).
  advisorPhones: [],
  whatsapp: "+212664586425",
  email: "contact@asfari.ma",
  website: "www.asfari.ma",
  licenceNumber: "",
  ice: "",
  rc: "",
  taxId: "",
  patente: "",
  capital: "",
  bankName: "",
  rib: "",
  invoiceMention: "",
  // Paiement : acompte à la confirmation, solde avant le départ.
  depositPercent: 30,
  depositDueDays: 3,
  balanceDaysBeforeDeparture: 15,
  reminderDaysBefore: 7,
  overdueReminderEveryDays: 7,
  maxOverdueReminders: 3,
  cancellationPolicy: DEFAULT_CANCELLATION,
  // Réservation en ligne (docs/parcours-reservation.md §2, §7) : délais comptés
  // en heures d'ouverture, horaires par jour (sun … sat), jours fermés (ISO).
  openingHours: DEFAULT_OPENING_HOURS,
  closedDays: [],
  offerAcceptHours: 2,
  paymentDelayHours: 28,
  reviewAlertHours: 2,
  paymentInstructions: "",
  infantMaxAge: 2,
  infantPrice: 0,
  // Enfants (miroir d'api/src/agency/agency.ts) : lit à partir de 5 ans, lit bébé sur demande,
  // suite familiale sur demande.
  childBedFromAge: 5,
  cotPolicy: "on_request",
  familySuiteOnRequest: true,
  // Relance d'abandon : un e-mail de rappel si une pré-réservation est commencée (e-mail saisi)
  // mais non envoyée, après N heures d'ouverture. Désactivable.
  abandonedRecovery: true,
  abandonedRecoveryHours: 2,
  requiredDocumentsDefault: ["passport"],
  // Vide : la page /legal/cgv affiche le texte par défaut du site.
  cgvText: "",
  // Avant le lancement : les visiteurs ne voient que la page « Bientôt en ligne »
  // (l'équipe connectée voit le site complet). Titre / message vides = textes par défaut.
  comingSoon: false,
  launchDate: "",
  comingSoonTitle: "",
  comingSoonMessage: "",
  // Passeport valable au moins N mois après le retour (0 = pas de contrôle).
  passportValidityMonths: 6,
  // Fiche de réservation : valeurs par défaut (modifiables par dossier) et mention N.B.
  refundable: false,
  modifiable: false,
  reservationNote: "Selon la loi du bureau de change, l'agence déduit un montant de la dotation touristique des clients pour régler le paiement des hôtels et des services internationaux.",
  // Garanties des fiches voyage (« Conditions & garanties »), une par ligne ;
  // {licence} = n° de licence de la fiche agence. Voir trustBadgesOf.
  trustBadges: DEFAULT_TRUST_BADGES,
  // Chiffres affichés sur la page d'accueil — un chiffre vide n'est pas affiché.
  foundedYear: "",
  travelersCount: "",
  destinationsCount: "",
  googleRating: "",
  googleReviewsCount: "",
  googleReviewsUrl: "",
  // Application mobile de l'équipe (réglages internes, jamais envoyés au site public) —
  // alignés avec api/src/agency/agency.ts.
  discountCeilingPercent: { agent: 5, accounting: 0 },
  cancellationRequiresAdmin: true,
  transferReceiptRequiredAbove: 5000,
  monthlyTargets: { agency: null, users: {} },
};

export function parseAgency(doc) {
  try {
    const data = typeof doc.data === "string" ? JSON.parse(doc.data) : doc.data;
    if (data?.kind !== AGENCY_KIND) return null;
    return { $id: doc.$id, ...DEFAULT_AGENCY, ...data };
  } catch {
    return null;
  }
}

export function isAgencyDoc(doc) {
  return parseAgency(doc) !== null;
}

/** La fiche agence depuis le tableau brut des products, sinon les valeurs par défaut. */
export function agencyFromPackages(packages) {
  for (const doc of packages || []) {
    const a = parseAgency(doc);
    if (a) return a;
  }
  return { ...DEFAULT_AGENCY };
}

export function agencyDocumentAttrs(info) {
  return {
    title: "Site — Agence",
    category: "destinations",
    status: "draft", // jamais affiché comme un package
    basePrice: 0,
    tags: [],
    data: JSON.stringify({ kind: AGENCY_KIND, ...info, $id: undefined }),
  };
}

/** Numéro WhatsApp au format wa.me (chiffres seulement, indicatif compris). */
export function whatsappNumber(agency) {
  const digits = String(agency?.whatsapp || "").replace(/\D/g, "");
  if (digits.startsWith("00")) return digits.slice(2);
  if (digits.startsWith("0")) return `212${digits.slice(1)}`;
  return digits;
}

/** Valeur de réglage réellement renseignée (pas vide, pas un « [à compléter] » du modèle). */
export const isFilled = (v) => !!String(v ?? "").trim() && !/\[à compléter\]/i.test(String(v));

export function whatsappLink(agency, message) {
  const n = whatsappNumber(agency);
  if (!n) return null;
  return `https://wa.me/${n}${message ? `?text=${encodeURIComponent(message)}` : ""}`;
}

/** Paliers triés du plus tôt au plus tard avant le départ. */
export function cancellationTiers(policy) {
  return [...(Array.isArray(policy) && policy.length ? policy : DEFAULT_CANCELLATION)]
    .map((t) => ({ daysBefore: Number(t.daysBefore) || 0, feePercent: Number(t.feePercent) || 0 }))
    .sort((a, b) => b.daysBefore - a.daysBefore);
}

/** Phrases lisibles : « Plus de 30 jours avant le départ : 10 % du prix ». */
export function cancellationLines(policy) {
  const tiers = cancellationTiers(policy);
  return tiers.map((t, i) => {
    const prev = tiers[i - 1];
    const range =
      i === 0
        ? `Plus de ${t.daysBefore} jours avant le départ`
        : t.daysBefore === 0
          ? `Moins de ${prev.daysBefore} jours avant le départ`
          : `De ${prev.daysBefore} à ${t.daysBefore} jours avant le départ`;
    return `${range} : ${t.feePercent === 100 ? "100 % du prix (aucun remboursement)" : `${t.feePercent} % du prix`}`;
  });
}

/**
 * Chiffres de la page d'accueil, uniquement ceux renseignés dans
 * Paramètres → Agence (jamais de valeur inventée).
 */
export function agencyStats(agency, year = new Date().getFullYear()) {
  const n = (v) => {
    const x = Number(String(v ?? "").replace(",", ".").replace(/\s/g, ""));
    return Number.isFinite(x) && x > 0 ? x : 0;
  };
  const founded = n(agency?.foundedYear);
  const years = founded >= 1950 && founded <= year ? year - founded : 0;
  return {
    years,
    travelers: n(agency?.travelersCount),
    destinations: n(agency?.destinationsCount),
    rating: Math.min(n(agency?.googleRating), 5),
    reviews: n(agency?.googleReviewsCount),
    reviewsUrl: String(agency?.googleReviewsUrl || "").trim(),
  };
}

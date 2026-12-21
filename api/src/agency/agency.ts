import { Injectable } from "@nestjs/common";
import { DEFAULT_OPENING_HOURS, parseClosedDays, parseWeeklyHours, type WeeklyHours } from "../booking/opening-hours";
import { DEFAULT_REQUIRED_DOCUMENTS, parseRequiredDocuments, type RequiredDocument } from "../booking/required-documents";
import { DbService } from "../db/db.service";

// Fiche agence (singleton `products`, data.kind = "agency") — miroir de
// src/services/agency.js : garder les valeurs par défaut alignées.

export interface CancellationTier {
  daysBefore: number;
  feePercent: number;
}

/** Lit bébé : fourni d'office, sur demande (sans supplément) ou non proposé. */
export type CotPolicy = "provided" | "on_request" | "none";
export const COT_POLICIES: CotPolicy[] = ["provided", "on_request", "none"];

export interface Agency {
  tradeName: string;
  legalName: string;
  address: string;
  city: string;
  phones: string[];
  whatsapp: string;
  email: string;
  website: string;
  licenceNumber: string;
  ice: string;
  rc: string;
  taxId: string;
  patente: string;
  capital: string;
  bankName: string;
  rib: string;
  invoiceMention: string;
  depositPercent: number;
  depositDueDays: number;
  balanceDaysBeforeDeparture: number;
  reminderDaysBefore: number;
  overdueReminderEveryDays: number;
  maxOverdueReminders: number;
  cancellationPolicy: CancellationTier[];
  cgvText: string;
  /** Passeport valable au moins N mois après le retour (0 = pas de contrôle). */
  passportValidityMonths: number;
  /** Valeurs par défaut de la fiche de réservation (modifiables par dossier). */
  refundable: boolean;
  modifiable: boolean;
  /** Mention « N.B. » de la fiche de réservation. */
  reservationNote: string;
  /**
   * Application mobile (réglages internes, jamais renvoyés hors équipe) :
   * remise maximale sans validation du gérant, par rôle (admin : sans plafond).
   */
  discountCeilingPercent: { agent: number; accounting: number };
  /** Annulation par un conseiller : demande validée par le gérant. */
  cancellationRequiresAdmin: boolean;
  /** Virement au-delà de ce montant (DH) : photo du reçu obligatoire. */
  transferReceiptRequiredAbove: number;
  /** Objectifs d'encaissement du mois (DH) : agence et par membre (id du compte). */
  monthlyTargets: { agency: number | null; users: Record<string, number> };
  /**
   * Parcours de réservation (docs/parcours-reservation.md §7) : horaires
   * d'ouverture et jours fermés (les délais ne courent que pendant ces horaires).
   */
  openingHours: WeeklyHours;
  closedDays: string[];
  /** Délais par défaut, en heures d'ouverture : acceptation de l'offre, paiement de l'acompte, alerte équipe. */
  offerAcceptHours: number;
  paymentDelayHours: number;
  reviewAlertHours: number;
  /** Modalités de paiement envoyées à l'acceptation (vide : texte construit depuis le RIB et l'adresse). */
  paymentInstructions: string;
  /** Bébés : moins de `infantMaxAge` ans, sans lit, au tarif `infantPrice` (DH). */
  infantMaxAge: number;
  infantPrice: number;
  /**
   * Enfants : à partir de `childBedFromAge` ans, un enfant occupe un lit (chambre Triple ou deux
   * chambres, jamais à trois dans une Double) et paie comme un adulte ; plus jeune, il partage le lit
   * de ses parents au tarif de la colonne enfant qui couvre son âge. 0 : pas de règle (colonnes seules).
   */
  childBedFromAge: number;
  /** Lit bébé : fourni d'office, sur demande (case à cocher, sans supplément) ou non proposé. */
  cotPolicy: CotPolicy;
  /** Suite familiale proposée sur demande (hors packages) : l'agence étudie et chiffre. */
  familySuiteOnRequest: boolean;
  /**
   * Relance d'abandon : si un visiteur commence une pré-réservation (e-mail saisi) sans l'envoyer,
   * un unique e-mail de rappel part après `abandonedRecoveryHours` heures d'ouverture, avec un lien
   * pour reprendre. Désactivable par l'agence.
   */
  abandonedRecovery: boolean;
  abandonedRecoveryHours: number;
  /** Pièces exigées par voyageur quand le voyage n'en fixe pas. */
  requiredDocumentsDefault: RequiredDocument[];
}

/** Réglages internes de la fiche agence : retirés de la lecture publique du singleton. */
export const INTERNAL_AGENCY_KEYS = ["discountCeilingPercent", "cancellationRequiresAdmin", "transferReceiptRequiredAbove", "monthlyTargets"] as const;

export const DEFAULT_CANCELLATION: CancellationTier[] = [
  { daysBefore: 30, feePercent: 10 },
  { daysBefore: 15, feePercent: 30 },
  { daysBefore: 7, feePercent: 50 },
  { daysBefore: 0, feePercent: 100 },
];

export const DEFAULT_AGENCY: Agency = {
  tradeName: "Asfari Voyage",
  legalName: "ASFARI VOYAGE",
  address: "",
  city: "",
  phones: ["+212 664 586 425", "+212 520 655 575"],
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
  depositPercent: 30,
  depositDueDays: 3,
  balanceDaysBeforeDeparture: 15,
  reminderDaysBefore: 7,
  overdueReminderEveryDays: 7,
  maxOverdueReminders: 3,
  cancellationPolicy: DEFAULT_CANCELLATION,
  cgvText: "",
  passportValidityMonths: 6,
  refundable: false,
  modifiable: false,
  reservationNote: "Selon la loi du bureau de change, l'agence déduit un montant de la dotation touristique des clients pour régler le paiement des hôtels et des services internationaux.",
  discountCeilingPercent: { agent: 5, accounting: 0 },
  cancellationRequiresAdmin: true,
  transferReceiptRequiredAbove: 5000,
  monthlyTargets: { agency: null, users: {} },
  openingHours: DEFAULT_OPENING_HOURS,
  closedDays: [],
  offerAcceptHours: 2,
  paymentDelayHours: 28,
  reviewAlertHours: 2,
  paymentInstructions: "",
  infantMaxAge: 2,
  infantPrice: 0,
  childBedFromAge: 5,
  cotPolicy: "on_request",
  familySuiteOnRequest: true,
  abandonedRecovery: true,
  abandonedRecoveryHours: 2,
  requiredDocumentsDefault: DEFAULT_REQUIRED_DOCUMENTS,
};

const percent = (v: unknown, fallback: number) => {
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? Math.min(n, 100) : fallback;
};
const amount = (v: unknown): number | null => {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? n : null;
};

/** Réglages mobiles saisis sur le web → valeurs sûres (défauts si absents ou invalides). */
export function mobileSettings(data: Record<string, unknown>) {
  const ceiling = (data.discountCeilingPercent ?? {}) as Record<string, unknown>;
  const targets = (data.monthlyTargets ?? {}) as Record<string, unknown>;
  const users: Record<string, number> = {};
  if (targets.users && typeof targets.users === "object" && !Array.isArray(targets.users)) {
    for (const [id, v] of Object.entries(targets.users as Record<string, unknown>)) {
      const n = amount(v);
      if (n !== null && /^[a-zA-Z0-9._-]{1,40}$/.test(id)) users[id] = n;
    }
  }
  const above = Number(data.transferReceiptRequiredAbove);
  return {
    discountCeilingPercent: {
      agent: percent(ceiling.agent, DEFAULT_AGENCY.discountCeilingPercent.agent),
      accounting: percent(ceiling.accounting, DEFAULT_AGENCY.discountCeilingPercent.accounting),
    },
    cancellationRequiresAdmin: typeof data.cancellationRequiresAdmin === "boolean" ? data.cancellationRequiresAdmin : DEFAULT_AGENCY.cancellationRequiresAdmin,
    transferReceiptRequiredAbove: Number.isFinite(above) && above >= 0 && data.transferReceiptRequiredAbove !== "" && data.transferReceiptRequiredAbove !== null ? above : DEFAULT_AGENCY.transferReceiptRequiredAbove,
    monthlyTargets: { agency: amount(targets.agency), users },
  };
}

const NUMERIC: (keyof Agency)[] = [
  "depositPercent", "depositDueDays", "balanceDaysBeforeDeparture",
  "reminderDaysBefore", "overdueReminderEveryDays", "maxOverdueReminders", "passportValidityMonths",
  "infantMaxAge", "infantPrice", "childBedFromAge",
];
/** Délais en heures : strictement positifs (0 ferait expirer l'offre dès l'envoi), 30 jours au plus. */
const HOURS: (keyof Agency)[] = ["offerAcceptHours", "paymentDelayHours", "reviewAlertHours", "abandonedRecoveryHours"];

export function parseAgencyData(raw: unknown): Agency | null {
  let data: Record<string, unknown> | null = null;
  try {
    data = typeof raw === "string" ? JSON.parse(raw) : (raw as Record<string, unknown>);
  } catch {
    return null;
  }
  if (data?.kind !== "agency") return null;
  const agency = { ...DEFAULT_AGENCY, ...data } as Agency & Record<string, unknown>;
  for (const k of NUMERIC) {
    const n = Number(agency[k]);
    (agency as Record<string, unknown>)[k] = Number.isFinite(n) && n >= 0 ? n : DEFAULT_AGENCY[k];
  }
  for (const k of HOURS) {
    const n = Number(agency[k]);
    (agency as Record<string, unknown>)[k] = Number.isFinite(n) && n > 0 ? Math.min(n, 24 * 30) : DEFAULT_AGENCY[k];
  }
  agency.depositPercent = Math.min(agency.depositPercent, 100);
  agency.childBedFromAge = Math.min(Math.floor(agency.childBedFromAge), 17);
  agency.cotPolicy = COT_POLICIES.includes(data.cotPolicy as CotPolicy) ? (data.cotPolicy as CotPolicy) : DEFAULT_AGENCY.cotPolicy;
  agency.familySuiteOnRequest = typeof data.familySuiteOnRequest === "boolean" ? data.familySuiteOnRequest : DEFAULT_AGENCY.familySuiteOnRequest;
  agency.abandonedRecovery = typeof data.abandonedRecovery === "boolean" ? data.abandonedRecovery : DEFAULT_AGENCY.abandonedRecovery;
  agency.openingHours = parseWeeklyHours(data.openingHours);
  agency.closedDays = parseClosedDays(data.closedDays);
  agency.paymentInstructions = typeof data.paymentInstructions === "string" ? data.paymentInstructions.slice(0, 3000) : "";
  agency.requiredDocumentsDefault = parseRequiredDocuments(data.requiredDocumentsDefault) ?? DEFAULT_REQUIRED_DOCUMENTS;
  if (!Array.isArray(agency.phones)) agency.phones = DEFAULT_AGENCY.phones;
  if (!Array.isArray(agency.cancellationPolicy) || !agency.cancellationPolicy.length) {
    agency.cancellationPolicy = DEFAULT_CANCELLATION;
  }
  Object.assign(agency, mobileSettings(data));
  return agency;
}

export function cancellationTiers(policy: unknown): CancellationTier[] {
  const list = Array.isArray(policy) && policy.length ? policy : DEFAULT_CANCELLATION;
  return list
    .map((t: Record<string, unknown>) => ({ daysBefore: Number(t.daysBefore) || 0, feePercent: Number(t.feePercent) || 0 }))
    .sort((a, b) => b.daysBefore - a.daysBefore);
}

/** Lignes lisibles de la politique d'annulation (PDF contrat, emails). */
export function cancellationLines(policy: unknown): string[] {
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

/** Modalités de paiement : le texte de la fiche agence, sinon RIB, adresse et téléphones. */
export function paymentInstructionsOf(a: Agency): string {
  if (a.paymentInstructions.trim()) return a.paymentInstructions.trim();
  const lines = [
    a.rib && `Virement ou versement bancaire${a.bankName ? ` (${a.bankName})` : ""} : RIB ${a.rib}`,
    (a.address || a.city) && `Règlement à l'agence : ${[a.address, a.city].filter(Boolean).join(", ")}`,
    a.phones?.length && `Renseignements : ${a.phones.join(" · ")}`,
  ].filter(Boolean);
  return [...lines, "Merci d'indiquer la référence de votre dossier avec votre règlement."].join("\n");
}

@Injectable()
export class AgencyService {
  constructor(private readonly db: DbService) {}

  async get(): Promise<Agency> {
    const { rows } = await this.db.query<{ data: Record<string, unknown> }>(
      `SELECT data FROM documents WHERE collection = 'products' AND data->>'data' LIKE '%"kind":"agency"%' ORDER BY created_at LIMIT 1`,
    );
    return (rows[0] && parseAgencyData(rows[0].data.data)) || { ...DEFAULT_AGENCY };
  }
}

/**
 * Modèle commun des fournisseurs : ce que tout connecteur renvoie (offres
 * BRUTES, avec les codes du fournisseur) et ce que le reste du système lit
 * (offres MAPPÉES, avec notre vocabulaire et le prix de vente en dirhams).
 */

export const SUPPLIER_KINDS = ["hotel", "flight", "activity", "transfer"] as const;
export type SupplierKind = (typeof SUPPLIER_KINDS)[number];

export const MAPPING_ENTITIES = ["destination", "hotel", "room", "board", "status"] as const;
export type MappingEntity = (typeof MAPPING_ENTITIES)[number];

type Label = { fr: string; en: string; ar: string };

/** Types de chambre de notre modèle. */
export const ROOM_TYPES: Record<string, Label> = {
  single: { fr: "Chambre individuelle", en: "Single room", ar: "غرفة فردية" },
  double: { fr: "Chambre double", en: "Double room", ar: "غرفة مزدوجة" },
  twin: { fr: "Chambre deux lits", en: "Twin room", ar: "غرفة بسريرين" },
  triple: { fr: "Chambre triple", en: "Triple room", ar: "غرفة ثلاثية" },
  quadruple: { fr: "Chambre quadruple", en: "Quadruple room", ar: "غرفة رباعية" },
  family: { fr: "Chambre familiale", en: "Family room", ar: "غرفة عائلية" },
  suite: { fr: "Suite", en: "Suite", ar: "جناح" },
  studio: { fr: "Studio", en: "Studio", ar: "استوديو" },
  apartment: { fr: "Appartement", en: "Apartment", ar: "شقة" },
};

/** Pensions de notre modèle. */
export const BOARDS: Record<string, Label> = {
  room_only: { fr: "Logement seul", en: "Room only", ar: "إقامة فقط" },
  breakfast: { fr: "Petit-déjeuner", en: "Breakfast", ar: "فطور الصباح" },
  half_board: { fr: "Demi-pension", en: "Half board", ar: "نصف إقامة" },
  full_board: { fr: "Pension complète", en: "Full board", ar: "إقامة كاملة" },
  all_inclusive: { fr: "Tout compris", en: "All inclusive", ar: "شامل كليًا" },
};

/** Statuts de réservation chez le fournisseur, ramenés aux nôtres. */
export const BOOKING_STATUSES: Record<string, Label> = {
  confirmed: { fr: "Confirmée", en: "Confirmed", ar: "مؤكدة" },
  on_request: { fr: "Sur demande", en: "On request", ar: "عند الطلب" },
  cancelled: { fr: "Annulée", en: "Cancelled", ar: "ملغاة" },
  failed: { fr: "Échec", en: "Failed", ar: "فشل" },
};

export interface Money {
  amount: number;
  currency: string;
}

/** Recherche d'hôtels (notre format, traduit par chaque connecteur). */
export interface HotelSearch {
  country: string;
  city?: string;
  checkIn: string;
  checkOut: string;
  rooms: { adults: number; children: number[] }[];
}

/** Offre brute d'un connecteur : uniquement les codes et libellés du fournisseur. */
export interface RawHotelOffer {
  destinationCode: string;
  destinationLabel: string;
  hotelCode: string;
  hotelName: string;
  stars: number | null;
  address?: string;
  rooms: {
    rateKey: string;
    roomCode: string;
    roomLabel: string;
    boardCode: string;
    boardLabel: string;
    net: Money;
    refundable: boolean;
    /** Annulation gratuite jusqu'à cette date (AAAA-MM-JJ), sinon null. */
    freeCancellationUntil: string | null;
    statusCode: string;
  }[];
}

/** Offre mappée : ce que voient le planificateur et la réservation. */
export interface HotelOffer {
  supplierId: string;
  hotelCode: string;
  hotel: { source: "catalog" | "supplier"; catalogId: string | null; name: string; stars: number | null };
  country: string;
  city: string;
  rooms: {
    rateKey: string;
    room: string;
    board: string;
    status: string;
    refundable: boolean;
    freeCancellationUntil: string | null;
    net: Money;
    price: PriceBreakdown;
  }[];
}

export interface PriceBreakdown {
  /** Prix net converti en dirhams (sans marge). */
  netMad: number;
  /** Marge de change en DH. */
  fxMarginMad: number;
  /** Marge de revente en DH. */
  markupMad: number;
  /** Prix de vente en DH, arrondi au dirham supérieur. */
  totalMad: number;
  /** Règle de revente appliquée (null : aucune). */
  ruleId: string | null;
}

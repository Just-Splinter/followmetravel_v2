import type { HotelSearch, RawHotelOffer, SupplierKind } from "../suppliers.model";

/**
 * Connecteur d'un fournisseur : la seule partie écrite en code (appels,
 * authentification, format de son API). Il renvoie des offres BRUTES avec les
 * codes du fournisseur ; le mapping et les prix se font ensuite, à partir de
 * ce qui est réglé dans la Console.
 */
export interface ConnectorContext {
  environment: "test" | "live";
  settings: Record<string, string>;
  /** Accès déchiffrés (jamais journalisés ni renvoyés au navigateur). */
  credentials: Record<string, string>;
  signal: AbortSignal;
}

export interface CredentialField {
  key: string;
  label: string;
  secret: boolean;
}

export interface SupplierConnector {
  id: string;
  label: string;
  kinds: readonly SupplierKind[];
  /** Champs d'accès demandés dans la Console. */
  credentialFields: CredentialField[];
  /** Réglages non secrets (adresse de l'API, code agence…). */
  settingFields: { key: string; label: string }[];
  testConnection(ctx: ConnectorContext): Promise<{ ok: boolean; message: string }>;
  searchHotels?(ctx: ConnectorContext, search: HotelSearch): Promise<RawHotelOffer[]>;
}

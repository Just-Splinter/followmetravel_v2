import type { SupplierConnector } from "./connector";
import { demoConnector } from "./demo.connector";

/**
 * Connecteurs disponibles. Un nouveau fournisseur = un fichier dans ce dossier
 * (son API vers RawHotelOffer…) ajouté ici ; tout le reste (accès, mapping,
 * marges, activation) se règle dans la Console › Fournisseurs.
 */
export const CONNECTORS: Record<string, SupplierConnector> = {
  [demoConnector.id]: demoConnector,
};

export const connectorIds = () => Object.keys(CONNECTORS);

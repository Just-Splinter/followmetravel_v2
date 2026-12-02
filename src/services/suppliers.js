// Fournisseurs de Follow Me Traveller (revente) — contrat : api/src/suppliers/suppliers.controller.ts.
import { request } from "./api";

const enc = encodeURIComponent;

export const KIND_LABELS = { hotel: "Hôtels", flight: "Vols", activity: "Activités", transfer: "Transferts" };
export const ENTITY_LABELS = { destination: "Destination", hotel: "Hôtel", room: "Type de chambre", board: "Pension", status: "Statut" };
export const UNIT_LABELS = { booking: "par réservation", person: "par personne", night: "par nuit", person_night: "par personne et par nuit" };
export const DROP_LABELS = {
  hotel_or_destination_unmapped: "hôtel ou destination à mapper",
  room_unmapped: "chambre, pension ou statut à mapper",
};

export const listSuppliers = () => request("GET", "/v1/suppliers");
export const saveSupplier = (id, body) => request("PUT", `/v1/suppliers/item/${enc(id)}`, { body });
export const deleteSupplier = (id) => request("DELETE", `/v1/suppliers/item/${enc(id)}`);
export const setSupplierCredentials = (id, credentials) => request("PUT", `/v1/suppliers/item/${enc(id)}/credentials`, { body: { credentials } });
export const testSupplier = (id) => request("POST", `/v1/suppliers/item/${enc(id)}/test`, { body: {} });

export const getPricing = () => request("GET", "/v1/suppliers/pricing");
export const saveFx = (currency, body) => request("PUT", `/v1/suppliers/pricing/fx/${enc(currency)}`, { body });
export const addMarkup = (body) => request("POST", "/v1/suppliers/pricing/markups", { body });
export const saveMarkup = (id, body) => request("PUT", `/v1/suppliers/pricing/markups/${enc(id)}`, { body });
export const deleteMarkup = (id) => request("DELETE", `/v1/suppliers/pricing/markups/${enc(id)}`);

export const listMappings = (query) => request("GET", "/v1/suppliers/mappings", { query });
export const updateMapping = (id, body) => request("PUT", `/v1/suppliers/mappings/${enc(id)}`, { body });
export const searchCatalogHotels = (q) => request("GET", "/v1/suppliers/catalog-hotels", { query: { q } });

export const searchHotels = (body) => request("POST", "/v1/suppliers/search/hotels", { body });
export const listSupplierLogs = (supplier) => request("GET", "/v1/suppliers/logs", { query: supplier ? { supplier } : {} });

/** « TN:Hammamet » → « TN · Hammamet » ; « catalog:abc » → « Fiche du catalogue » ; « supplier » → « Description du fournisseur ». */
export function internalLabel(entity, value, vocabulary) {
  if (!value) return "—";
  if (entity === "destination") return value.replace(":", " · ");
  if (entity === "hotel") return value === "supplier" ? "Description du fournisseur" : `Fiche du catalogue (${value.slice(8)})`;
  return vocabulary?.[entity]?.[value]?.fr || value;
}

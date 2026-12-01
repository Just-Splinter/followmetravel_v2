// Follow Me Traveller (traveller/, followmetravel.ma) — appels de l'équipe :
// pays et règles d'entrée, signalements des voyageurs, Follow Me Pass d'une
// réservation. Contrat : api/src/traveller/traveller.controller.ts.
import { request } from "./api";

const enc = encodeURIComponent;

export const ENTRY_STATUS_LABELS = {
  visa_free: "Sans visa",
  evisa: "e-Visa",
  visa_on_arrival: "Visa à l'arrivée",
  visa: "Visa à préparer",
  unknown: "À renseigner",
};

/** Classe de pastille (Badge de OpsUI) par statut d'entrée. */
export const ENTRY_STATUS_BADGE = { visa_free: "ok", evisa: "info", visa_on_arrival: "info", visa: "warn", unknown: "muted" };

export const REPORT_KIND_LABELS = {
  appointment_delay: "Délai de rendez-vous visa",
  documents: "Pièces demandées",
  refusal: "Refus de visa",
  arrival: "Passage à l'arrivée",
};

export const ALERT_LEVEL_LABELS = { info: "Information", action: "Action à faire", resolved: "Réglé par l'équipe" };

export const LANG_LABELS = { fr: "Français", en: "English", ar: "العربية" };

export const listCountries = () => request("GET", "/v1/traveller/admin/countries");
export const saveCountry = (code, body) => request("PUT", `/v1/traveller/admin/countries/${enc(code)}`, { body });
export const verifyCountry = (code) => request("POST", `/v1/traveller/admin/countries/${enc(code)}/verify`, { body: {} });
export const publishCountry = (code, published) => request("POST", `/v1/traveller/admin/countries/${enc(code)}/publish`, { body: { published } });
export const deleteCountry = (code) => request("DELETE", `/v1/traveller/admin/countries/${enc(code)}`);

export const listReports = (status = "pending") => request("GET", "/v1/traveller/admin/reports", { query: { status } });
export const moderateReport = (id, status) => request("POST", `/v1/traveller/admin/reports/${enc(id)}/moderate`, { body: { status } });

export const getPass = (reservationId) => request("GET", `/v1/traveller/admin/pass/${enc(reservationId)}`);
export const savePass = (reservationId, body) => request("PUT", `/v1/traveller/admin/pass/${enc(reservationId)}`, { body });
export const addPassAlert = (reservationId, body) => request("POST", `/v1/traveller/admin/pass/${enc(reservationId)}/alerts`, { body });

/** Fiche vide pour un nouveau pays (textes fr/en/ar). */
export const emptyCountry = () => ({
  code: "",
  slug: "",
  name: { fr: "", en: "", ar: "" },
  region: "",
  entryStatus: "unknown",
  maxStayDays: "",
  requirements: [],
  notes: { fr: "", en: "", ar: "" },
  summary: { fr: "", en: "", ar: "" },
  cities: [],
  sourceUrl: "",
  heroImage: "",
  heroCredit: "",
  fromPriceMad: "",
});

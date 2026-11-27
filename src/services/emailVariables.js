// Reference catalog for the email template editor's variable picker — every
// entry here names a variable, where it *would* come from, and a realistic
// preview value. Nothing in this repo actually sends these emails (no
// Appwrite Function, no messaging integration) — templates are edited and
// previewed here, but {{variable}} substitution with live data would happen
// wherever a future send step lives. This list only covers data that
// genuinely exists elsewhere in the app (reservation, participant, package,
// account fields) — see BookingFlow.jsx/OmraBooking.jsx (the reservation
// payload), ReservationsManager.jsx (the fields shown per reservation) and
// PackageeditorPage.jsx (the package fields) for where each one is sourced.
// `label` : nom affiché dans l'éditeur (étiquette dans le texte, liste « { } Variable ») ;
// le code {{key}} reste ce qui est enregistré et remplacé à l'envoi (api/src/mail/templates.ts).
export const EMAIL_VARIABLE_GROUPS = [
  {
    label: "Client",
    variables: [
      { key: "client_name", label: "Nom du client", description: "Nom du compte connecté (Google ou email/mot de passe)", preview: "Sara Amrani" },
      { key: "client_email", label: "E-mail du client", description: "Email du compte connecté", preview: "sara.amrani@example.com" },
      { key: "participant_name", label: "Voyageur principal", description: "Nom du participant principal de la réservation", preview: "Sara Amrani" },
      { key: "participant_phone", label: "Téléphone du voyageur", description: "Téléphone du participant principal", preview: "06 12 34 56 78" },
      { key: "client_space_url", label: "Lien espace client", description: "Lien vers l'espace client (valider ou annuler la réservation)", preview: "https://www.followmetravel.ma/profil#reservations" },
    ],
  },
  {
    label: "Réservation",
    variables: [
      { key: "reservation_ref", label: "Réf. réservation", description: "Référence de la réservation", preview: "RES-2026-0142" },
      { key: "reservation_status", label: "Statut", description: "Statut (en attente, confirmée, payée, terminée, annulée)", preview: "En attente" },
      { key: "reservation_travel_start", label: "Date de départ", description: "Date de départ réelle (JJ/MM/AAAA)", preview: "15/06/2027" },
      { key: "reservation_travel_end", label: "Date de retour", description: "Date de retour réelle (JJ/MM/AAAA)", preview: "22/06/2027" },
      { key: "reservation_date_from", label: "Départ (JJ/MM)", description: "Date de départ (JJ/MM)", preview: "15/06" },
      { key: "reservation_date_to", label: "Fin de période (JJ/MM)", description: "Fin de la fenêtre de départ (JJ/MM)", preview: "22/06" },
      { key: "reservation_pax", label: "Voyageurs", description: "Nombre total de voyageurs", preview: "4" },
      { key: "reservation_category", label: "Formule", description: "Formule choisie (ex: 4 Étoiles)", preview: "4 Étoiles" },
      { key: "reservation_created_at", label: "Date de la demande", description: "Date de la demande", preview: "12 mars 2026" },
    ],
  },
  {
    label: "Voyage",
    variables: [
      { key: "package_title", label: "Titre du voyage", description: "Titre du package réservé", preview: "Voyage organisé à Dakhla" },
      { key: "package_destination", label: "Destination", description: "Destination", preview: "Dakhla" },
      { key: "package_country", label: "Pays", description: "Pays", preview: "Maroc" },
      { key: "package_duration", label: "Durée", description: "Durée affichée (ex: 08 Jours / 07 Nuits)", preview: "08 Jours / 07 Nuits" },
      { key: "package_price", label: "Prix de base", description: "Prix de base affiché sur la fiche package", preview: "4 990" },
      { key: "package_phone", label: "Téléphone du voyage", description: "Téléphone de contact configuré sur le package", preview: "0664 586 425" },
      { key: "package_website", label: "Site du voyage", description: "Site web configuré sur le package", preview: "www.followmetravel.ma" },
      { key: "package_url", label: "Lien vers la fiche", description: "Lien vers la fiche du voyage (relance d'abandon)", preview: "https://followmetravel.ma/packages/view?pkgId=…" },
    ],
  },
  {
    label: "Paiement",
    variables: [
      { key: "reservation_total", label: "Montant total", description: "Montant total estimé (DH)", preview: "18 500" },
      { key: "reservation_paid", label: "Déjà réglé", description: "Montant déjà réglé (DH)", preview: "5 000" },
      { key: "reservation_remaining", label: "Reste à payer", description: "Reste à payer (DH)", preview: "13 500" },
      { key: "installment_label", label: "Échéance", description: "Échéance concernée (rappel de paiement)", preview: "Acompte 30 %" },
      { key: "installment_amount", label: "Montant de l'échéance", description: "Montant restant de l'échéance (DH)", preview: "5 550" },
      { key: "installment_due_date", label: "Date limite de l'échéance", description: "Date limite de l'échéance", preview: "20/05/2027" },
      { key: "installment_days_late", label: "Jours de retard", description: "Jours de retard (0 si à venir)", preview: "3" },
      { key: "agency_rib", label: "Banque et RIB", description: "Banque et RIB pour les virements", preview: "Banque — 000 000 …" },
    ],
  },
  {
    label: "Agence",
    variables: [
      { key: "company_name", label: "Nom de l'agence", description: "Nom de l'agence", preview: "Follow Me Travel" },
      { key: "site_url", label: "Site de l'agence", description: "URL du site public", preview: "https://followmetravel.ma" },
      { key: "agency_phone", label: "Téléphone de l'agence", description: "Téléphones de l'agence (fiche agence)", preview: "+212 664 586 425" },
      { key: "agency_whatsapp", label: "WhatsApp de l'agence", description: "Numéro WhatsApp", preview: "+212664586425" },
      { key: "agency_email", label: "E-mail de l'agence", description: "Email de l'agence", preview: "contact@followmetravel.ma" },
    ],
  },
];

/** Flat lookup by key, e.g. to validate a template only uses known variables. */
export const EMAIL_VARIABLE_KEYS = EMAIL_VARIABLE_GROUPS.flatMap((g) => g.variables.map((v) => v.key));

/** key -> {key, description, preview} — for looking up one variable's catalog entry by name. */
export const EMAIL_VARIABLE_INDEX = Object.fromEntries(
  EMAIL_VARIABLE_GROUPS.flatMap((g) => g.variables.map((v) => [v.key, v]))
);

// Email-notification settings live in the `products` collection as a
// singleton document with data.kind = "email-settings" — the same
// backend-without-a-new-collection pattern as hero slides, omra and the
// contact page (see siteContact.js). Configures, per lifecycle event,
// whether a template email should fire and which template to use.

export const EMAIL_SETTINGS_KIND = "email-settings";

/**
 * Every point in the app that can send a template email. `audience`
 * decides where the email goes: "client" uses the reservation's own
 * email/user id, "admin" uses the agency address(es) configured below
 * (adminEmails) instead of anything caller-supplied.
 */
export const EMAIL_TRIGGERS = [
  // ── Parcours de réservation (docs/parcours-reservation.md §8) : modèle par
  // défaut actif d'office (`defaultOn`), remplaçable par un template ; copie
  // WhatsApp si le client l'a accepté et qu'un modèle Meta est approuvé.
  {
    key: "prereservation_received",
    label: "Demande reçue (client)",
    audience: "client",
    defaultOn: true,
    hint: "Dès l'envoi de la pré-réservation : « Notre équipe étudie votre dossier et vérifie les disponibilités ». Lien du dossier.",
  },
  {
    key: "prereservation_admin",
    label: "Nouvelle pré-réservation — alerte équipe",
    audience: "admin",
    defaultOn: true,
    hint: "À l'équipe, dès qu'une pré-réservation arrive dans la file « À étudier ».",
  },
  {
    key: "prereservation_abandoned",
    label: "Pré-réservation non terminée — relance",
    audience: "client",
    defaultOn: true,
    hint: "Automatique : un e-mail unique si un visiteur a commencé une réservation (e-mail saisi) sans l'envoyer, avec un lien pour reprendre (réglages dans Paramètres → Agence : activation et délai).",
  },
  {
    key: "review_overdue",
    label: "Pré-réservation non traitée — alerte gérant",
    audience: "admin",
    defaultOn: true,
    hint: "Au gérant (e-mail et notification de l'app) quand une demande attend au-delà du délai d'alerte (Paramètres → Agence).",
  },
  {
    key: "offer_sent",
    label: "Offre envoyée",
    audience: "client",
    defaultOn: true,
    hint: "« Valider et envoyer l'offre » ou « Proposer une alternative » : fiche de réservation, conditions (PDF), échéance et bouton « Accepter ».",
  },
  {
    key: "offer_reminder",
    label: "Rappel — offre à accepter",
    audience: "client",
    defaultOn: true,
    hint: "À mi-délai puis 30 min avant l'échéance d'acceptation (heures d'ouverture).",
  },
  {
    key: "offer_accepted",
    label: "Offre acceptée — modalités de paiement",
    audience: "client",
    defaultOn: true,
    hint: "Automatique à l'acceptation : modalités de paiement, montant de l'acompte, date et heure limite.",
  },
  {
    key: "payment_reminder_deadline",
    label: "Rappel — acompte à régler",
    audience: "client",
    defaultOn: true,
    hint: "À mi-délai puis 30 min avant l'échéance de paiement, tant qu'aucun reçu n'est déposé.",
  },
  {
    key: "payment_proof_received",
    label: "Reçu de paiement reçu",
    audience: "client",
    defaultOn: true,
    hint: "Le client a déposé son reçu : paiement à vérifier, le délai est suspendu. L'équipe est alertée.",
  },
  {
    key: "payment_proof_rejected",
    label: "Reçu de paiement refusé",
    audience: "client",
    defaultOn: true,
    hint: "« Refuser le reçu » : motif et nouvelle échéance de paiement.",
  },
  {
    key: "prereservation_expired",
    label: "Pré-réservation expirée",
    audience: "client",
    defaultOn: true,
    hint: "Offre non acceptée ou acompte non reçu à temps : dossier annulé, chambres libérées, délai expiré précisé.",
  },
  {
    key: "prereservation_declined",
    label: "Pré-réservation refusée",
    audience: "client",
    defaultOn: true,
    hint: "« Refuser » : rien de disponible à proposer, avec le motif.",
  },
  {
    key: "documents_request",
    label: "Pièces à fournir",
    audience: "client",
    defaultOn: true,
    hint: "Avec la confirmation finale : liste des pièces exigées pour chaque voyageur.",
  },
  {
    key: "documents_reminder",
    label: "Rappel — pièces manquantes",
    audience: "client",
    defaultOn: true,
    hint: "Une fois par semaine jusqu'au solde, tant qu'une pièce manque.",
  },
  {
    key: "reservation_created_client",
    label: "Nouvelle réservation reçue",
    audience: "client",
    hint: "Envoyé au client dès qu'il soumet une réservation.",
  },
  {
    key: "reservation_created_admin",
    label: "Nouvelle réservation — alerte agence",
    audience: "admin",
    hint: "Envoyé à l'agence dès qu'une réservation est créée.",
  },
  {
    key: "reservation_confirmed",
    label: "Réservation confirmée",
    audience: "client",
    hint: "Envoyé au client quand le statut passe à « Confirmée » ; pour une pré-réservation, automatiquement dès que l'acompte est atteint (confirmation finale).",
  },
  {
    key: "reservation_paid",
    label: "Paiement reçu",
    audience: "client",
    hint: 'Envoyé au client quand le statut passe à "Payée".',
  },
  {
    key: "reservation_cancelled",
    label: "Réservation annulée",
    audience: "client",
    hint: 'Envoyé au client quand le statut passe à "Annulée".',
  },
  {
    key: "reservation_completed",
    label: "Voyage terminé",
    audience: "client",
    hint: 'Envoyé au client quand le statut passe à "Terminée".',
  },
  {
    key: "payment_reminder",
    label: "Rappel de paiement",
    audience: "client",
    hint: "Envoyé automatiquement chaque matin avant une échéance, puis en cas de retard (réglages dans Paramètres → Agence). Échéancier PDF joint.",
  },
  {
    key: "site_launch",
    label: "Le site est en ligne (inscrits)",
    audience: "client",
    defaultOn: true,
    hint: "Envoyé à la main depuis Console › Agence › Lancement (« Prévenir les inscrits ») aux visiteurs inscrits sur la page d'attente, une fois par adresse, avec un lien de désinscription.",
  },
  {
    key: "booking_abandoned",
    label: "Réservation non finalisée",
    audience: "client",
    hint: "Envoyé à la main depuis Relances, à un client connecté qui a abandonné sa réservation.",
  },
];

export function parseEmailSettings(doc) {
  try {
    const data = typeof doc.data === "string" ? JSON.parse(doc.data) : doc.data;
    if (data?.kind !== EMAIL_SETTINGS_KIND) return null;
    return { $id: doc.$id, ...data };
  } catch {
    return null;
  }
}

/** The singleton settings from the raw products array (or null). */
export function emailSettingsFromPackages(packages) {
  for (const doc of packages || []) {
    const s = parseEmailSettings(doc);
    if (s) return s;
  }
  return null;
}

export function emailSettingsDocumentAttrs(info) {
  return {
    title: "Site — Notifications email",
    category: "destinations",
    status: "draft", // never surfaces as a package anywhere
    basePrice: 0,
    tags: [],
    data: JSON.stringify({ kind: EMAIL_SETTINGS_KIND, ...info, $id: undefined }),
  };
}

/**
 * {enabled, templateId} for one trigger — safe default when unconfigured:
 * off, except the booking-flow triggers whose default template is on.
 */
export function triggerConfig(settings, key) {
  const fallback = { enabled: !!EMAIL_TRIGGERS.find((t) => t.key === key)?.defaultOn, templateId: "" };
  return settings?.triggers?.[key] || fallback;
}

/** Un déclencheur activé peut-il partir sans template choisi ? (modèle par défaut) */
export const hasDefaultTemplate = (key) => !!EMAIL_TRIGGERS.find((t) => t.key === key)?.defaultOn;

export function splitEmails(str) {
  if (!str) return [];
  return String(str)
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

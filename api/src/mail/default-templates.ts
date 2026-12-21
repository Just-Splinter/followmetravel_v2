// Modèles d'e-mail par défaut du parcours de réservation (docs/parcours-reservation.md §8).
// Actifs d'office : un déclencheur sans réglage dans `email-settings` utilise
// le modèle `tpl-default-<déclencheur>` de la collection email_templates
// (créé au démarrage, modifiable dans le dashboard), sinon ce texte.

export interface DefaultTemplate {
  name: string;
  category: string;
  subject: string;
  preheader: string;
  html: string;
  /** Étiquettes de l'éditeur (défaut : « parcours de réservation »). */
  tags?: string[];
}

/**
 * Contenu seul : le logo, la police et le pied de page (nom, téléphone, email,
 * site) sont ajoutés à l'envoi par la mise en page commune (email-layout.ts).
 * Pas de cadre, de bandeau, de fond ni de couleur.
 */
const layout = (title: string, body: string, cta: { label: string; url: string } | null, footer = "") => `<h1 style="margin:0 0 18px;font-size:22px;line-height:1.3">${title}</h1>
${body}
${cta ? `<p style="margin:24px 0"><a href="${cta.url}" style="font-weight:bold">${cta.label}</a></p>` : ""}
<p style="margin:24px 0 0">À très bientôt,<br>L'équipe {{agency_name}}</p>${footer ? `
<p style="margin:24px 0 0;font-size:12px">${footer}</p>` : ""}`;

const recap = `<table style="width:100%;border-collapse:collapse;margin:14px 0;font-size:14px">
      <tr><td style="padding:5px 0">Dossier</td><td style="padding:5px 0;text-align:right"><b>{{reservation_ref}}</b></td></tr>
      <tr><td style="padding:5px 0">Voyage</td><td style="padding:5px 0;text-align:right">{{package_title}}</td></tr>
      <tr><td style="padding:5px 0">Dates</td><td style="padding:5px 0;text-align:right">du {{reservation_travel_start}} au {{reservation_travel_end}}</td></tr>
      <tr><td style="padding:5px 0">Hébergement</td><td style="padding:5px 0;text-align:right">{{booking_rooms}}</td></tr>
      <tr><td style="padding:5px 0">Voyageurs</td><td style="padding:5px 0;text-align:right">{{reservation_pax}}</td></tr>
      <tr><td style="padding:5px 0">Total</td><td style="padding:5px 0;text-align:right"><b>{{reservation_total}} DH</b></td></tr>
    </table>`;
const block = (v: string) => `<div style="white-space:pre-line;margin:12px 0">{{${v}}}</div>`;
const dossier = { label: "Voir mon dossier", url: "{{dossier_url}}" };

export const DEFAULT_TEMPLATES: Record<string, DefaultTemplate> = {
  prereservation_received: {
    name: "Pré-réservation reçue (client)", category: "Réservation",
    subject: "Nous avons bien reçu votre demande {{reservation_ref}}",
    preheader: "Notre équipe vérifie les disponibilités et revient vers vous au plus vite.",
    html: layout("Merci pour votre demande !", `<p>Bonjour {{client_name}},</p>
    <p>Votre pré-réservation pour <b>{{package_title}}</b> est bien arrivée. Nous avons bloqué votre hébergement le temps de vérifier les disponibilités auprès de nos partenaires : notre équipe revient vers vous au plus vite avec une offre.</p>
    ${recap}
    <p>Aucun paiement n'est demandé à ce stade.</p>`, dossier),
  },
  prereservation_admin: {
    name: "Nouvelle pré-réservation (équipe)", category: "Interne",
    subject: "Nouvelle pré-réservation {{reservation_ref}} — {{package_title}}",
    preheader: "{{client_name}} · {{reservation_pax}} voyageur(s) · {{reservation_total}} DH",
    html: layout("Pré-réservation à étudier", `<p>Une pré-réservation vient d'arriver du site. À étudier avant le {{review_due_at}}.</p>
    ${recap}
    <p><b>Client :</b> {{client_name}} — {{client_phone}} — {{client_email}}</p>
    ${block("booking_notes")}`, { label: "Ouvrir le dashboard", url: "{{dashboard_url}}" }),
  },
  prereservation_abandoned: {
    name: "Pré-réservation non terminée (relance)", category: "Réservation",
    subject: "Vous étiez presque prêt pour {{package_title}}",
    preheader: "Reprenez votre réservation là où vous l'avez laissée.",
    html: layout("Reprenez votre réservation", `<p>Bonjour {{client_name}},</p>
    <p>Vous avez commencé une réservation pour <b>{{package_title}}</b> mais ne l'avez pas terminée. Vos choix sont toujours là : reprenez en un clic, il n'y a rien à payer maintenant.</p>
    <p>Des questions sur les dates, les chambres ou le prix ? Appelez-nous au {{agency_phone}}, nous sommes là pour vous aider.</p>`, { label: "Reprendre ma réservation", url: "{{recover_url}}" }),
  },
  offer_sent: {
    name: "Offre de réservation", category: "Réservation",
    subject: "Votre offre pour {{package_title}} — à accepter avant le {{offer_accept_by}}",
    preheader: "Fiche de réservation et conditions de vente jointes.",
    html: layout("Votre offre est prête", `<p>Bonjour {{client_name}},</p>
    <p>Bonne nouvelle : nous avons vérifié les disponibilités pour votre voyage <b>{{package_title}}</b>. Voici notre offre.</p>
    ${block("offer_change")}
    ${recap}
    ${block("offer_note")}
    <p>Vous trouverez en pièces jointes la <b>fiche de réservation</b> et nos <b>conditions de vente et d'annulation</b>. Pour garder votre place, merci d'accepter l'offre avant le <b>{{offer_accept_by}}</b>.</p>`, { label: "Voir et accepter l'offre", url: "{{dossier_url}}" }),
  },
  offer_reminder: {
    name: "Rappel : offre à accepter", category: "Réservation",
    subject: "Rappel : votre offre {{reservation_ref}} expire le {{offer_accept_by}}",
    preheader: "Acceptez l'offre pour garder votre place.",
    html: layout("Votre offre vous attend", `<p>Bonjour {{client_name}},</p>
    <p>Petit rappel : notre offre pour <b>{{package_title}}</b> est valable jusqu'au <b>{{offer_accept_by}}</b>. Passé ce délai, la pré-réservation sera annulée et l'hébergement libéré.</p>
    <p>Une question ? Appelez-nous au {{agency_phone}}.</p>`, { label: "Accepter l'offre", url: "{{dossier_url}}" }),
  },
  offer_accepted: {
    name: "Offre acceptée — modalités de paiement", category: "Paiement",
    subject: "Offre acceptée : acompte de {{deposit_amount}} DH avant le {{payment_due_at}}",
    preheader: "Les modalités de paiement de votre dossier {{reservation_ref}}.",
    html: layout("Merci, votre offre est acceptée", `<p>Bonjour {{client_name}},</p>
    <p>Pour confirmer votre voyage <b>{{package_title}}</b>, il reste à régler l'acompte de <b>{{deposit_amount}} DH</b> avant le <b>{{payment_due_at}}</b>.</p>
    ${block("payment_instructions")}
    <p>Après votre règlement, vous pouvez déposer votre reçu dans votre dossier : le délai est alors suspendu le temps de notre vérification.</p>`, dossier),
  },
  payment_reminder_deadline: {
    name: "Rappel : acompte à régler", category: "Paiement",
    subject: "Rappel : acompte de {{deposit_amount}} DH avant le {{payment_due_at}}",
    preheader: "Votre dossier {{reservation_ref}} sera annulé sans règlement ni reçu.",
    html: layout("Votre acompte est attendu", `<p>Bonjour {{client_name}},</p>
    <p>Petit rappel : l'acompte de <b>{{deposit_amount}} DH</b> pour <b>{{package_title}}</b> est attendu avant le <b>{{payment_due_at}}</b>. Sans règlement ni reçu déposé d'ici là, la réservation sera annulée.</p>
    ${block("payment_instructions")}`, { label: "Déposer mon reçu", url: "{{dossier_url}}" }),
  },
  payment_proof_received: {
    name: "Reçu de paiement reçu", category: "Paiement",
    subject: "Nous avons bien reçu votre reçu — dossier {{reservation_ref}}",
    preheader: "Notre équipe vérifie votre paiement.",
    html: layout("Reçu bien reçu", `<p>Bonjour {{client_name}},</p>
    <p>Merci ! Votre reçu de paiement pour <b>{{package_title}}</b> est arrivé. Notre équipe le vérifie ; vous recevez la confirmation de votre voyage dès que le paiement est enregistré.</p>`, dossier),
  },
  payment_proof_rejected: {
    name: "Reçu de paiement à renvoyer", category: "Paiement",
    subject: "Votre reçu n'a pas pu être validé — dossier {{reservation_ref}}",
    preheader: "Merci de nous renvoyer un justificatif avant le {{payment_due_at}}.",
    html: layout("Votre reçu n'a pas pu être validé", `<p>Bonjour {{client_name}},</p>
    <p>Nous n'avons pas pu valider le reçu déposé pour <b>{{package_title}}</b> :</p>
    ${block("proof_reject_reason")}
    <p>Merci de régler l'acompte de <b>{{deposit_amount}} DH</b> ou de déposer un nouveau reçu avant le <b>{{payment_due_at}}</b>.</p>
    ${block("payment_instructions")}`, { label: "Déposer un nouveau reçu", url: "{{dossier_url}}" }),
  },
  prereservation_expired: {
    name: "Pré-réservation annulée (délai dépassé)", category: "Réservation",
    subject: "Votre pré-réservation {{reservation_ref}} est annulée",
    preheader: "{{expired_deadline}} est dépassé.",
    html: layout("Pré-réservation annulée", `<p>Bonjour {{client_name}},</p>
    <p>{{expired_deadline}} (le {{expired_at}}) est dépassé : votre pré-réservation pour <b>{{package_title}}</b> a été annulée et l'hébergement libéré.</p>
    <p>Vous souhaitez toujours partir ? Faites une nouvelle demande sur notre site ou appelez-nous au {{agency_phone}} : nous ferons de notre mieux pour vous trouver une place.</p>`, null),
  },
  prereservation_declined: {
    name: "Pré-réservation non disponible", category: "Réservation",
    subject: "Votre demande {{reservation_ref}} : pas de disponibilité",
    preheader: "Nous sommes désolés, nous ne pouvons pas confirmer ce voyage.",
    html: layout("Nous sommes désolés", `<p>Bonjour {{client_name}},</p>
    <p>Malgré nos recherches, nous ne pouvons pas confirmer votre demande pour <b>{{package_title}}</b>.</p>
    ${block("decline_reason")}
    <p>N'hésitez pas à choisir une autre date sur notre site ou à nous appeler au {{agency_phone}} : nous serons ravis de vous proposer une autre solution.</p>`, null),
  },
  reservation_confirmed: {
    name: "Réservation confirmée", category: "Réservation",
    subject: "Votre voyage {{package_title}} est confirmé",
    preheader: "Dossier {{reservation_ref}} : acompte bien reçu.",
    html: layout("Votre voyage est confirmé", `<p>Bonjour {{client_name}},</p>
    <p>Merci, nous avons bien reçu votre acompte : votre réservation <b>{{reservation_ref}}</b> est confirmée.</p>
    ${recap}
    <p>Reste à régler : <b>{{reservation_remaining}} DH</b>, au plus tard le {{balance_due_date}}.</p>`, dossier),
  },
  documents_request: {
    name: "Pièces des voyageurs à déposer", category: "Réservation",
    subject: "Dossier {{reservation_ref}} : les pièces des voyageurs",
    preheader: "Déposez les pièces de chaque voyageur dans votre dossier.",
    html: layout("Préparons votre départ", `<p>Bonjour {{client_name}},</p>
    <p>Pour préparer votre voyage <b>{{package_title}}</b>, merci de déposer dans votre dossier, pour chaque voyageur :</p>
    ${block("documents_list")}`, { label: "Déposer les pièces", url: "{{dossier_url}}" }),
  },
  documents_reminder: {
    name: "Rappel : pièces manquantes", category: "Réservation",
    subject: "Rappel : pièces à déposer — dossier {{reservation_ref}}",
    preheader: "Il manque encore des pièces pour votre voyage.",
    html: layout("Il manque encore quelques pièces", `<p>Bonjour {{client_name}},</p>
    <p>Votre départ pour <b>{{package_title}}</b> approche. Il nous manque encore :</p>
    ${block("documents_list")}`, { label: "Déposer les pièces", url: "{{dossier_url}}" }),
  },
  review_overdue: {
    name: "Pré-réservation en attente (équipe)", category: "Interne",
    subject: "À traiter : pré-réservation {{reservation_ref}} en attente",
    preheader: "Reçue le {{reservation_created_at}}, toujours sans offre.",
    html: layout("Une pré-réservation attend", `<p>La pré-réservation <b>{{reservation_ref}}</b> de {{client_name}} ({{client_phone}}) attend une réponse depuis le délai fixé. Une demande qui attend est un client perdu.</p>
    <p>Tant qu'elle n'est pas traitée, elle <b>bloque ses places</b> sur ce départ : rien n'est libéré automatiquement. Envoyez l'offre, ou refusez la demande pour libérer les places. Ce rappel est renvoyé chaque jour.</p>
    ${recap}`, { label: "Ouvrir le dashboard", url: "{{dashboard_url}}" }),
  },
  payment_reminder: {
    name: "Rappel de paiement", category: "Paiement",
    subject: "Rappel : {{installment_label}} de {{installment_amount}} DH — {{reservation_ref}}",
    preheader: "Échéance du {{installment_due_date}} pour votre voyage {{package_title}}.",
    html: layout("Rappel de paiement", `<p>Bonjour {{client_name}},</p>
    <p>Pour votre voyage <b>{{package_title}}</b> (départ le {{reservation_travel_start}}), l'échéance <b>{{installment_label}}</b> de <b>{{installment_amount}} DH</b> est attendue pour le <b>{{installment_due_date}}</b>.</p>
    <p>Règlement en agence ou par virement ({{agency_rib}}) avec la référence <b>{{reservation_ref}}</b>. Si vous avez déjà réglé, merci de ne pas tenir compte de ce message.</p>`, null),
  },
  // Hors dossier : envoyé à la main aux inscrits de la page « Bientôt en ligne »
  // (Console › Agence › Lancement, « Prévenir les inscrits » — launch-notice.service.ts).
  site_launch: {
    name: "Le site est en ligne (inscrits)", category: "Marketing",
    subject: "{{agency_name}} est en ligne",
    preheader: "Vous nous aviez demandé de vous prévenir : c'est le grand jour.",
    html: layout("Notre site est en ligne !", `<p>Bonjour,</p>
    <p>Vous nous aviez laissé votre adresse pour être prévenu du lancement de notre site : c'est chose faite. Nos voyages, nos prochains départs et la réservation en ligne vous attendent.</p>
    <p>Merci pour votre patience et votre confiance. Une question, une envie de voyage ? Répondez simplement à cet e-mail ou appelez-nous au {{agency_phone}}.</p>`, { label: "Découvrir le site", url: "{{site_url}}" },
      `<a href="{{unsubscribe_url}}">Ne plus recevoir nos e-mails</a>`),
    tags: ["lancement du site"],
  },
};

/** Déclencheur de l'e-mail « Le site est en ligne » (hors dossier, pas dans EMAIL_TRIGGERS des réservations). */
export const SITE_LAUNCH_TRIGGER = "site_launch";

export const defaultTemplateId = (trigger: string) => `tpl-default-${trigger.replace(/_/g, "-")}`;

/** Variables {{…}} d'un modèle (champ `variables` de l'éditeur). */
export const templateVariables = (t: DefaultTemplate) => [...new Set([...`${t.subject} ${t.preheader} ${t.html}`.matchAll(/\{\{(\w+)\}\}/g)].map((m) => m[1]))];

/** Document email_templates du modèle par défaut (mêmes champs que l'éditeur du dashboard). */
export function defaultTemplateDocument(trigger: string, senderName: string) {
  const t = DEFAULT_TEMPLATES[trigger];
  const today = new Date().toISOString().slice(0, 10);
  return {
    name: t.name, category: t.category, subject: t.subject, preheader: t.preheader, html: t.html,
    fromName: senderName, fromEmail: "", replyTo: "", ccEmails: "", bccEmails: "",
    variables: JSON.stringify(templateVariables(t).map((key) => ({ key, default: "" }))),
    tags: JSON.stringify(t.tags ?? ["parcours de réservation"]), trigger, createdAt: today, updatedAt: today,
  };
}

/**
 * Ancienne mise en page « carte » d'un modèle enregistré → contenu seul de la
 * nouvelle mise en page. Deux variantes connues : modèles par défaut (bandeau
 * or ou orange, pied « {{agency_name}} · {{agency_phone}} · {{agency_email}} »)
 * et modèles du script de données de départ (bandeau vert, nom et pied écrits
 * en dur : « Follow Me Travel · 0664… · www.followmetravel.ma »).
 * Le bandeau (nom de l'agence) et la ligne de coordonnées du pied disparaissent :
 * la mise en page commune les remplace (logo, pied de la Fiche agence). Ce qui
 * suit cette ligne (lien de désinscription) est gardé.
 * null si le HTML n'a pas (ou plus) cette structure : il est alors laissé tel
 * quel, et ses couleurs, fonds et bordures sont de toute façon retirés à l'envoi.
 */
export function unwrapLegacyCard(html: string): string | null {
  if (!/border-radius:\s*12px;\s*overflow:\s*hidden/i.test(html)) return null;
  const title = /<h1[^>]*>([\s\S]*?)<\/h1>/i.exec(html)?.[1]?.trim();
  const parts = /<\/h1>\s*<\/div>\s*<div style="padding:\s*\d+px \d+px[^"]*">([\s\S]*?)<\/div>\s*<div style="background:[^"]*">([\s\S]*?)<\/div>\s*<\/div>\s*$/i.exec(html);
  if (!title || !parts) return null;
  const body = parts[1].trim();
  const footer = parts[2].trim();
  // Ligne de coordonnées (avant le premier <br>) retirée ; le reste (désinscription) gardé.
  const br = footer.search(/<br\s*\/?>/i);
  const extra = br < 0 ? "" : footer.slice(br).replace(/^<br\s*\/?>/i, "").trim();
  const cleanBody = body.replace(/<p style="margin:\s*2\dpx 0 \dpx">/gi, '<p style="margin:24px 0">');
  return `<h1 style="margin:0 0 18px;font-size:22px;line-height:1.3">${title}</h1>
${cleanBody}${extra ? `
<p style="margin:24px 0 0;font-size:12px">${extra}</p>` : ""}`;
}

const OLD_BRAND = /follow\s*-?\s*me\s*-?\s*travel/gi;

/**
 * Ancien nom dans un modèle enregistré (objet, aperçu, texte, nom d'expéditeur) :
 * « Follow Me Travel » → « Asfari Voyage », adresses @followmetravel.ma →
 * contact@asfari.ma, followmetravel.ma → asfari.ma. Champs modifiés seuls, ou null.
 */
export function rebrandTemplateFields(data: Record<string, unknown>): Record<string, string> | null {
  const changed: Record<string, string> = {};
  for (const field of ["subject", "preheader", "html", "fromName", "fromEmail", "replyTo"]) {
    const value = data[field];
    if (typeof value !== "string" || !value) continue;
    const next = value
      .replace(/[a-z0-9._%+-]+@followmetravel\.ma/gi, "contact@asfari.ma")
      .replace(/(https?:\/\/)?(www\.)?followmetravel\.ma/gi, (_m, proto?: string, www?: string) => `${proto ?? ""}${www ?? ""}asfari.ma`)
      .replace(OLD_BRAND, "Asfari Voyage");
    if (next !== value) changed[field] = next;
  }
  return Object.keys(changed).length ? changed : null;
}

// Textes des pages légales (/legal/<slug>) : lus par LegalPage.jsx (site) et par
// scripts/prerender.mjs (HTML statique, lisible sans JavaScript : moteurs de
// recherche, validation Google de l'écran de connexion). Module pur, sans React.
// CGV : texte d'ASFARI VOYAGE (cgvContent.js), repris par le PDF des dossiers.
import { CGV_SECTIONS } from "./cgvContent.js";

const CONTACT = "contact@asfari.ma";

export const LEGAL_CONTENT = {
  cgv: {
    title: "Conditions générales de vente",
    sections: CGV_SECTIONS,
  },
  confidentialite: {
    title: "Politique de confidentialité",
    sections: [
      {
        heading: "1. Responsable du traitement",
        body: [
          `Le site www.asfari.ma et les services associés (espace client, réservation en ligne, chat du site, WhatsApp) sont édités par ASFARI VOYAGE (« Asfari Voyage », « l'Agence »), agence de voyage et tourisme à Casablanca. Pour toute question sur vos données : ${CONTACT}.`,
          "Cette politique explique quelles données nous collectons, pourquoi, avec qui elles sont partagées, combien de temps nous les gardons et comment exercer vos droits.",
        ],
      },
      {
        heading: "2. Données collectées",
        body: [
          { sub: "Données que vous nous donnez" },
          {
            list: [
              "Identité et coordonnées : nom, adresse email, numéro de téléphone.",
              "Réservation : voyage choisi, dates, nombre et âge des participants, chambres, options, demandes particulières.",
              "Documents de voyage, lorsque le voyage l'exige (visa, Omra, vols) : nom, date de naissance, nationalité, numéro et date d'expiration du passeport ou de la CIN, et la copie que vous envoyez.",
              "Paiements : montants, échéances et justificatifs de virement que vous transmettez. Aucune donnée de carte bancaire n'est saisie sur le site.",
              "Messages : demandes envoyées par les formulaires, le chat du site, WhatsApp ou email.",
            ],
          },
          { sub: "Compte client" },
          {
            list: [
              "Création de compte par email et mot de passe : nom, adresse email et mot de passe. Le mot de passe est enregistré sous forme chiffrée (empreinte argon2) : personne à l'Agence ne peut le lire.",
              "Connexion avec Google : voir la section 3.",
            ],
          },
          { sub: "Données techniques" },
          {
            list: [
              "Mesure d'audience interne : pages consultées, parcours sur le site, type d'appareil, langue, provenance (lien, réseau social). Cette mesure est faite par nos propres serveurs : il n'y a ni Google Analytics ni pixel publicitaire sur le site.",
              "Sécurité : adresse IP et informations du navigateur, utilisées contre la fraude et les abus (reCAPTCHA, limitation des tentatives de connexion).",
            ],
          },
        ],
      },
      {
        heading: "3. Connexion avec Google",
        body: [
          "Si vous choisissez « Continuer avec Google », Google nous transmet, avec votre accord donné sur l'écran de Google : votre nom, votre adresse email (et le fait qu'elle soit vérifiée par Google) et l'identifiant technique de votre compte Google. Nous ne recevons jamais votre mot de passe Google et nous n'accédons à aucune autre donnée de votre compte Google (contacts, agenda, fichiers, etc.).",
          "Ces informations servent uniquement à créer votre compte client et à vous y connecter : retrouver vos réservations, vos documents, vos messages et vos favoris. Elles ne sont jamais utilisées à des fins publicitaires, jamais vendues, et ne sont pas partagées avec des tiers, sauf obligation légale.",
          "L'utilisation des informations reçues des API de Google respecte les Règles relatives aux données utilisateur des services API Google, y compris les exigences d'utilisation limitée (Limited Use).",
          `Vous pouvez à tout moment retirer l'accès depuis les paramètres de votre compte Google (Sécurité › Applications tierces) et demander la suppression de votre compte client en écrivant à ${CONTACT}.`,
        ],
      },
      {
        heading: "4. Finalités du traitement",
        body: [
          {
            list: [
              "Traiter vos demandes et réservations : étude, offre, confirmation, documents de voyage (contrat, facture, bon d'échange, programme), échéances de paiement.",
              "Organiser le voyage avec les prestataires concernés (hôtels, compagnies aériennes, transporteurs, autorités pour les visas).",
              "Vous répondre et vous informer sur votre dossier (email, WhatsApp, notifications, espace client).",
              "Vous envoyer nos offres, seulement si vous l'avez accepté (newsletter, offres sur WhatsApp, notifications) ; vous pouvez retirer cet accord à tout moment.",
              "Améliorer le site par des statistiques d'usage, et assurer sa sécurité.",
              "Respecter nos obligations légales (comptabilité, facturation, réglementation des agences de voyage).",
            ],
          },
        ],
      },
      {
        heading: "5. Destinataires et prestataires",
        body: [
          "Vos données sont accessibles uniquement à l'équipe de l'Agence qui en a besoin, et aux prestataires suivants, chacun pour sa seule mission :",
          {
            list: [
              "Prestataires du voyage : hôtels, compagnies aériennes, transporteurs, et autorités ou plateformes de visa lorsque c'est nécessaire.",
              "Hébergement du site et des données : hébergeur professionnel (OVHcloud).",
              "Google : reCAPTCHA (protection des formulaires contre les robots) et connexion avec Google.",
              "Assistant du chat : les messages écrits dans le chat du site ou sur WhatsApp peuvent être traités par un fournisseur d'intelligence artificielle (DeepSeek, OpenRouter) pour préparer une réponse ; un conseiller peut reprendre la conversation à tout moment. Ne communiquez jamais de numéro de passeport ni de carte bancaire dans le chat.",
              "WhatsApp (Meta), si vous nous écrivez sur WhatsApp ou acceptez d'y recevoir des messages.",
              "Envoi des emails : notre prestataire de messagerie.",
            ],
          },
          "Aucune donnée n'est vendue. Certains prestataires peuvent être situés hors du Maroc ; dans ce cas, le transfert se limite à ce qui est nécessaire au service demandé.",
        ],
      },
      {
        heading: "6. Durée de conservation",
        body: [
          {
            list: [
              "Dossiers de voyage et factures : pendant la relation commerciale, puis pendant les délais légaux (comptabilité, garanties, litiges).",
              "Copies de passeport et de CIN : le temps nécessaire au voyage et aux formalités ; vous pouvez demander leur suppression une fois le voyage terminé.",
              "Compte client : tant qu'il est utilisé ; supprimé à votre demande.",
              "Messages du chat et de WhatsApp : le temps nécessaire au suivi de votre demande.",
              "Mesure d'audience : le temps nécessaire aux statistiques internes du site.",
            ],
          },
        ],
      },
      {
        heading: "7. Vos droits",
        body: [
          `Conformément à la loi n° 09-08 relative à la protection des personnes physiques à l'égard du traitement des données à caractère personnel, vous disposez d'un droit d'accès, de rectification, d'opposition et de suppression de vos données. Pour l'exercer, écrivez à ${CONTACT} en précisant votre demande ; nous vous répondons dans les meilleurs délais.`,
          "Le traitement des données d'ASFARI VOYAGE est déclaré auprès de la Commission Nationale de contrôle de la protection des Données à caractère Personnel (CNDP) sous le numéro [À COMPLÉTER].",
        ],
      },
      {
        heading: "8. Sécurité",
        body: [
          "Connexions chiffrées (HTTPS), mots de passe chiffrés, accès aux données réservé à l'équipe habilitée, documents de voyage (passeports, justificatifs) stockés dans un espace privé, sauvegardes régulières. Malgré ces mesures, aucun système n'est infaillible : en cas d'incident touchant vos données, nous vous en informerons conformément à la loi.",
        ],
      },
      {
        heading: "9. Notifications push",
        body: [
          "Avec votre accord explicite (bouton « Me prévenir » ou « Activer sur cet appareil »), le site peut vous envoyer des notifications sur votre téléphone ou votre ordinateur : nouveaux départs, ouverture des inscriptions, offres, et pour les clients connectés, le suivi de leurs dossiers (confirmation, documents, échéances, messages).",
          "Données conservées : l'adresse technique d'abonnement fournie par votre navigateur, la langue, les sujets choisis (destinations, Omra), la date et le texte du consentement. Aucune donnée personnelle sensible n'apparaît dans les notifications.",
          "Désinscription à tout moment, en un clic : bouton « Se désabonner » de la notification, page Notifications du site, espace client, ou réglages du navigateur. Les abonnements inactifs sont supprimés automatiquement.",
        ],
      },
      {
        heading: "10. Modifications",
        body: [
          "Cette politique peut évoluer, par exemple lors de l'ajout d'un service. La date de mise à jour figure en haut de la page ; en cas de changement important, nous vous en informerons par email ou sur le site.",
        ],
      },
    ],
  },
  cookies: {
    title: "Politique des cookies",
    sections: [
      {
        heading: "1. Qu'est-ce qu'un cookie ?",
        body: [
          "Un cookie est un petit fichier déposé sur votre appareil lors de la navigation, permettant au site de fonctionner correctement ou de mesurer sa fréquentation.",
        ],
      },
      {
        heading: "2. Cookies utilisés sur ce site",
        body: [
          "Cookies essentiels : nécessaires à la navigation et à la session (connexion, panier de réservation en cours). Ils ne peuvent pas être désactivés sans altérer le fonctionnement du site.",
          "Cookies de mesure d'audience : utilisés pour comprendre l'usage du site (pages consultées, parcours, appareil) afin d'améliorer l'expérience proposée. Ces données sont utilisées à des fins internes et ne sont pas partagées à des fins publicitaires par l'Agence.",
          "Google reCAPTCHA, utilisé sur les formulaires de réservation pour les protéger contre les robots, peut déposer ses propres cookies.",
        ],
      },
      {
        heading: "3. Gestion des cookies",
        body: [
          "Vous pouvez à tout moment configurer votre navigateur pour refuser les cookies ou être averti avant leur dépôt. Le refus des cookies non essentiels n'empêche pas la navigation ou la réservation sur le site.",
        ],
      },
    ],
  },
};

/** Date affichée « Dernière mise à jour » (confidentialité et cookies). */
export const LEGAL_UPDATED_LABEL = "29 novembre 2026";

import { cancellationLines, type Agency } from "../agency/agency";
import { GOLD, Layout, frDate } from "./layout";

// Conditions générales de vente en PDF à part. Texte : Paramètres → Agence
// (Markdown) s'il est renseigné, sinon le texte par défaut du site
// (src/marketing/cgvContent.js), complété par le barème d'annulation et la
// règle de validité des passeports configurés.

/** Corps d'une section : paragraphe, sous-article ({ sub }) ou liste ({ list }). */
export type CgvBlock = string | { sub: string } | { list: string[] };

// Texte d'ASFARI VOYAGE (24/11/2026) : copie de src/marketing/cgvContent.js (test croisé :
// api/test/cgv-content.test.ts). Toute modification se fait des deux côtés.
export const DEFAULT_CGV: { heading: string; body: CgvBlock[] }[] = [
  {
    heading: "Préambule",
    body: [
      "Les présentes Conditions Générales de Vente (CGV) régissent les relations contractuelles entre ASFARI VOYAGE, agence de voyages agréée sous le numéro ODV 13736, et toute personne physique ou morale souhaitant réserver ou acheter une prestation touristique auprès de l'Agence.",
      "ASFARI VOYAGE commercialise ses prestations touristiques notamment sous sa marque commerciale FOLLOW ME TRAVEL, à travers son site internet www.followmetravel.ma, ses réseaux sociaux, ses services commerciaux et ses bureaux.",
      "Toute réservation effectuée auprès de l'Agence implique la prise de connaissance et l'acceptation des présentes Conditions Générales de Vente, sous réserve des dispositions légales impératives applicables."
    ]
  },
  {
    heading: "Identification de l'agence",
    body: [
      {
        list: [
          "Dénomination : ASFARI VOYAGE",
          "Fondateur / Responsable : M. BENDAOUMA Mohammed",
          "Registre de Commerce (RC) : 20925",
          "Identifiant Commun de l'Entreprise (ICE) : 003500559000058",
          "Agrément d'agence de voyages : ODV 13736",
          "Patente : 31204495",
          "Identifiant Fiscal (IF) : 65946093",
          "Adresse : 4ème étage, Fidaa Mall, Bureau N° 20, Boulevard Mohammed VI, Casablanca 20000, Maroc"
        ]
      },
      "Coordonnées :",
      {
        list: [
          "Téléphone : +212 6 64 63 91 11",
          "Téléphone : +212 6 64 58 64 25",
          "E-mail : contact@asfari.ma",
          "Site internet : www.followmetravel.ma",
          "Réseaux sociaux : FOLLOW ME TRAVEL"
        ]
      }
    ]
  },
  {
    heading: "Objet",
    body: [
      "Les présentes Conditions Générales de Vente ont pour objet de définir les droits et obligations des parties dans le cadre de la commercialisation et de la réservation de prestations touristiques par ASFARI VOYAGE, notamment à travers sa marque commerciale FOLLOW ME TRAVEL.",
      "Les prestations concernées comprennent notamment les séjours touristiques, circuits organisés, forfaits de voyage, réservations hôtelières, billets d'avion, transferts, excursions et autres services liés au tourisme.",
      "FOLLOW ME TRAVEL est une marque commerciale appartenant à ASFARI VOYAGE et exploitée par cette dernière. Elle ne constitue pas une entité juridique distincte.",
      "Dans le cadre des présentes conditions, les termes « ASFARI VOYAGE », « FOLLOW ME TRAVEL » et « l'Agence » désignent ASFARI VOYAGE."
    ]
  },
  {
    heading: "Définitions",
    body: [
      "Les termes utilisés dans les présentes CGV ont les significations suivantes :",
      {
        list: [
          "L'Agence : ASFARI VOYAGE, agence de voyages agréée sous le numéro ODV 13736.",
          "FOLLOW ME TRAVEL : marque commerciale appartenant à ASFARI VOYAGE.",
          "Le Client : toute personne physique ou morale effectuant une réservation ou achetant une prestation auprès de l'Agence.",
          "Le Site : plateforme internet accessible à l'adresse www.followmetravel.ma.",
          "La Réservation : demande d'achat ou de réservation d'une prestation touristique.",
          "Les Prestataires : compagnies aériennes, hôtels, transporteurs, guides, organisateurs locaux et autres fournisseurs intervenant dans la réalisation des prestations.",
          "Le Bon de commande : document récapitulatif précisant les caractéristiques, le prix et les conditions de la prestation réservée."
        ]
      }
    ]
  },
  {
    heading: "Article 1 – Généralités",
    body: [
      "Le site internet www.followmetravel.ma est exploité par ASFARI VOYAGE, agence de voyages agréée sous le numéro ODV 13736, qui commercialise ses prestations sous la marque FOLLOW ME TRAVEL.",
      "La marque FOLLOW ME TRAVEL appartient à ASFARI VOYAGE et constitue son identité commerciale pour la commercialisation et la distribution de ses offres touristiques.",
      "Les présentes CGV s'appliquent à toutes les réservations effectuées auprès de l'Agence, que ce soit :",
      {
        list: [
          "Sur le site internet www.followmetravel.ma ;",
          "Par téléphone ;",
          "Via WhatsApp ;",
          "Par courrier électronique ;",
          "Directement dans les bureaux de l'Agence."
        ]
      },
      "En effectuant une réservation, le Client reconnaît avoir pris connaissance des présentes conditions et s'engage à fournir des informations exactes, complètes et à jour.",
      "Le Client est notamment responsable de l'exactitude des noms, prénoms, dates de naissance et informations relatives aux documents de voyage communiqués lors de la réservation."
    ]
  },
  {
    heading: "Article 2 – Moyens de paiement",
    body: [
      {
        sub: "2.1 – Modes de paiement"
      },
      "Pour régler sa réservation, le Client peut utiliser les moyens de paiement proposés par ASFARI VOYAGE, selon les modalités communiquées au moment de la réservation.",
      "Les moyens de paiement acceptés peuvent notamment comprendre :",
      {
        list: [
          "Carte bancaire ;",
          "Espèces ;",
          "Chèque bancaire ;",
          "Virement ou versement bancaire."
        ]
      },
      "Les moyens de paiement effectivement disponibles sont précisés par l'Agence lors de la réservation.",
      "En cas de paiement en ligne par carte bancaire, la transaction est traitée par l'intermédiaire de la plateforme de paiement sécurisée utilisée par l'Agence, notamment le Centre Monétique Interbancaire (CMI), lorsque ce service est proposé.",
      "Le Client garantit disposer des autorisations nécessaires pour utiliser le moyen de paiement choisi.",
      "Toute transaction par carte bancaire est soumise aux conditions de sécurité et aux procédures de contrôle de l'établissement bancaire et de la plateforme de paiement concernée.",
      {
        sub: "2.2 – Preuve des transactions"
      },
      "Les données enregistrées par la plateforme de paiement utilisée par ASFARI VOYAGE constituent des éléments de preuve des transactions réalisées, conformément aux dispositions légales applicables.",
      {
        sub: "2.3 – Sécurisation des paiements"
      },
      "ASFARI VOYAGE met en œuvre les moyens nécessaires pour assurer la sécurité des transactions effectuées sur son site internet.",
      "Le Client est invité à vérifier les informations relatives à sa réservation avant de procéder au règlement."
    ]
  },
  {
    heading: "Article 3 – Réservation et confirmation",
    body: [
      {
        sub: "3.1 – Demande de réservation"
      },
      "Le Client peut effectuer une demande de réservation directement sur le site www.followmetravel.ma ou auprès des services commerciaux d'ASFARI VOYAGE.",
      "Toute demande de réservation est soumise à la vérification préalable des disponibilités auprès des prestataires concernés.",
      "La validation d'une demande sur le site ne constitue pas automatiquement une confirmation définitive de la réservation.",
      "L'Agence communique au Client les disponibilités, le tarif définitif, les modalités de paiement et les éventuelles conditions particulières applicables.",
      {
        sub: "3.2 – Confirmation de réservation"
      },
      "La réservation est considérée comme confirmée après :",
      {
        list: [
          "La validation de la disponibilité par l'Agence ;",
          "L'acceptation du prix et des conditions applicables par le Client ;",
          "La réception de l'acompte ou du règlement intégral demandé, selon les modalités communiquées."
        ]
      },
      "Une confirmation de réservation ou un document récapitulatif est transmis au Client.",
      "Certaines prestations peuvent nécessiter un délai supplémentaire de confirmation en raison des procédures propres aux fournisseurs.",
      {
        sub: "3.3 – Prestations aériennes"
      },
      "Le Client est tenu de respecter les conditions de transport définies par la compagnie aérienne, notamment :",
      {
        list: [
          "Les horaires d'enregistrement et d'embarquement ;",
          "Les franchises et restrictions relatives aux bagages ;",
          "Les conditions de modification et d'annulation des billets ;",
          "Les formalités et documents exigés pour l'embarquement."
        ]
      },
      "Les horaires de vol peuvent être modifiés par les compagnies aériennes conformément aux conditions applicables.",
      "En cas de retard, d'annulation, de modification d'horaire ou de refus d'embarquement, les droits du Client et les responsabilités des parties sont déterminés conformément à la réglementation applicable et aux conditions du transporteur.",
      "L'Agence accompagne le Client dans le suivi de son dossier lorsque cela relève de son intervention.",
      {
        sub: "3.4 – Prestations hôtelières"
      },
      "Le Client est tenu de respecter les conditions d'hébergement définies par l'établissement hôtelier, notamment les horaires de check-in et check-out, les règles d'occupation des chambres et les conditions relatives aux enfants.",
      "Le Client doit présenter son voucher ou sa confirmation d'hébergement à son arrivée, lorsque ce document est requis.",
      "Les catégories de chambres, les régimes de restauration et les prestations incluses sont ceux mentionnés dans la confirmation de réservation.",
      "Toute demande particulière reste soumise à l'acceptation de l'établissement hôtelier.",
      {
        sub: "3.5 – Vérification du carnet de voyage"
      },
      "Le Client est tenu de vérifier attentivement les informations figurant sur ses documents de voyage dès leur réception.",
      "Cette vérification concerne notamment :",
      "Pour les vols :",
      {
        list: [
          "Les noms et prénoms des passagers ;",
          "Les dates et horaires de départ et d'arrivée ;",
          "Les aéroports de départ et de destination ;",
          "La compagnie aérienne et les numéros de vol ;",
          "Les informations relatives aux bagages ;",
          "Les éventuelles escales et correspondances."
        ]
      },
      "Pour les hôtels :",
      {
        list: [
          "Le nom des établissements ;",
          "Les noms et prénoms des occupants ;",
          "Les dates d'arrivée et de départ ;",
          "Le type et la catégorie de chambre ;",
          "Les âges des enfants, le cas échéant ;",
          "Le régime de restauration réservé."
        ]
      },
      "Toute erreur ou anomalie doit être signalée immédiatement à l'Agence afin de vérifier les possibilités de correction.",
      "Les frais de rectification éventuellement appliqués par les prestataires seront communiqués au Client."
    ]
  },
  {
    heading: "Article 4 – Tarification",
    body: [
      "Les prix affichés sur le site www.followmetravel.ma sont exprimés en dirhams marocains (MAD/DH), sauf indication contraire.",
      "Les tarifs sont établis en fonction des disponibilités et des conditions tarifaires communiquées par les fournisseurs.",
      "Les prix affichés peuvent évoluer en fonction de la période de voyage, de la disponibilité des vols, des hôtels, du nombre de participants et des conditions commerciales des prestataires.",
      "Le prix définitif est celui communiqué et accepté par le Client au moment de la confirmation de la réservation.",
      "Chaque offre précise les prestations incluses et, le cas échéant, celles qui ne sont pas comprises dans le prix.",
      "Pour certains forfaits touristiques, le nom de l'établissement hôtelier peut être indiqué à titre indicatif avec la mention « ou similaire ».",
      "Dans ce cas, si l'établissement initialement prévu n'est plus disponible, un établissement de catégorie et de caractéristiques similaires pourra être proposé, dans le respect des engagements contractuels et des droits du Client.",
      "Les éventuels suppléments, taxes ou frais obligatoires sont communiqués au Client avant la confirmation définitive de sa réservation."
    ]
  },
  {
    heading: "Article 5 – Modification, annulation et remboursement",
    body: [
      {
        sub: "5.1 – Modification et annulation à l'initiative du Client"
      },
      "Toute demande de modification ou d'annulation doit être adressée à ASFARI VOYAGE par écrit, notamment par courrier électronique ou par tout autre moyen permettant d'en conserver une preuve.",
      "Les possibilités de modification et les conditions d'annulation dépendent de la nature de la prestation réservée et des conditions contractuelles des prestataires concernés.",
      "Les réservations de billets d'avion, les tarifs promotionnels, les prestations non remboursables et certains forfaits peuvent être soumis à des conditions particulières.",
      "Des frais de modification ou d'annulation peuvent être appliqués lorsqu'ils sont prévus dans les conditions communiquées et acceptées par le Client.",
      "Le Client est informé des conditions spécifiques applicables à son offre avant la confirmation de sa réservation.",
      {
        sub: "5.2 – Modification et annulation à l'initiative de l'Agence"
      },
      "En cas d'impossibilité d'exécuter une prestation ou d'annulation indépendante de la volonté de l'Agence, ASFARI VOYAGE informe le Client dans les meilleurs délais.",
      "Selon la nature de la prestation, les circonstances et les dispositions légales applicables, l'Agence pourra proposer une solution alternative, un report ou un remboursement des sommes dues.",
      "Toute modification substantielle sera traitée conformément aux obligations contractuelles et réglementaires applicables.",
      {
        sub: "5.3 – Remboursement"
      },
      "Les demandes de remboursement sont examinées en fonction des conditions de réservation, des prestations effectivement fournies et des conditions applicables auprès des prestataires.",
      "Lorsque le remboursement est dû, son montant tient compte des sommes récupérables auprès des fournisseurs et des éventuelles retenues contractuellement justifiées et légalement applicables.",
      "Les délais de traitement peuvent varier selon les procédures des compagnies aériennes, établissements hôteliers et autres prestataires concernés.",
      "Aucune disposition du présent article ne peut priver le Client des droits au remboursement qui lui sont reconnus par la législation applicable.",
      {
        sub: "5.4 – Litiges et réclamations"
      },
      "ASFARI VOYAGE assure le suivi des réclamations relatives aux prestations commercialisées sous sa marque FOLLOW ME TRAVEL.",
      "Lorsque la réclamation concerne une prestation exécutée par un partenaire ou un fournisseur, l'Agence intervient auprès de celui-ci afin de rechercher une solution dans la limite de ses obligations contractuelles et légales.",
      "La responsabilité de chaque intervenant est appréciée en fonction de ses obligations respectives, du contrat conclu et de la réglementation applicable.",
      "Le Client est invité à signaler tout incident dans les meilleurs délais afin de faciliter le traitement de sa réclamation."
    ]
  },
  {
    heading: "Article 6 – Formalités administratives et documents de voyage",
    body: [
      "Le Client est responsable de la vérification et de la validité des documents nécessaires à son voyage.",
      "Il doit notamment s'assurer de disposer :",
      {
        list: [
          "D'un passeport valide pendant la durée exigée par le pays de destination ;",
          "Des visas éventuellement nécessaires ;",
          "Des autorisations administratives requises ;",
          "Des autorisations parentales pour les mineurs, lorsque cela est exigé ;",
          "De tout autre document sanitaire ou administratif obligatoire."
        ]
      },
      "Les formalités d'entrée, de séjour et de transit peuvent varier selon la nationalité du voyageur, le pays de destination et les réglementations en vigueur.",
      "L'Agence peut fournir des informations et une assistance concernant ces formalités, sans se substituer aux autorités compétentes.",
      "Le Client demeure responsable de la conformité de ses documents et du respect des exigences des autorités concernées.",
      "Les conséquences d'un refus d'embarquement, de visa ou d'entrée sur le territoire résultant d'un défaut de documents ou du non-respect des formalités par le Client seront traitées conformément à la réglementation applicable et aux conditions des prestataires.",
      "Pour les prestations impliquant des paiements à l'étranger, les opérations financières sont effectuées dans le respect de la réglementation marocaine des changes en vigueur et des dispositions applicables à la dotation touristique, le cas échéant."
    ]
  },
  {
    heading: "Article 7 – Droit applicable et juridictions compétentes",
    body: [
      "Les présentes Conditions Générales de Vente sont soumises au droit marocain.",
      "En cas de différend relatif à l'interprétation, l'exécution ou l'application des présentes conditions, les parties s'engagent à rechercher prioritairement une solution amiable.",
      "À défaut de résolution amiable, le litige pourra être soumis aux juridictions marocaines compétentes, conformément aux règles légales de compétence territoriale et matérielle applicables."
    ]
  },
  {
    heading: "Article 8 – Acceptation des conditions générales de vente",
    body: [
      "Toute réservation effectuée auprès d'ASFARI VOYAGE, sous la marque commerciale FOLLOW ME TRAVEL, implique la prise de connaissance et l'acceptation des présentes Conditions Générales de Vente.",
      "Le Client reconnaît avoir eu accès aux informations relatives aux prestations réservées, aux tarifs et aux conditions particulières applicables avant la confirmation de sa commande.",
      "Les présentes CGV sont complétées, le cas échéant, par les conditions particulières figurant sur le devis, le contrat de voyage ou la confirmation de réservation.",
      "En cas de contradiction entre les présentes CGV et une disposition légale impérative, cette dernière prévaut."
    ]
  }
];

/** Markdown simple de Paramètres → Agence : titres (#), puces (- / *), paragraphes. */
function renderMarkdown(l: Layout, text: string) {
  let para: string[] = [];
  const flush = () => {
    if (para.length) l.paragraph(para.join(" ").replace(/[*_`]/g, ""), { size: 9 });
    para = [];
  };
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) {
      flush();
    } else if (/^#{1,6}\s/.test(line)) {
      flush();
      l.section(line.replace(/^#+\s*/, ""));
    } else if (/^[-*]\s/.test(line)) {
      flush();
      l.paragraph(`•  ${line.replace(/^[-*]\s*/, "").replace(/[*_`]/g, "")}`, { size: 9 });
    } else {
      para.push(line);
    }
  }
  flush();
}

export async function renderCgv(agency: Agency, r: Record<string, any>, pkgPolicy: unknown, travelEnd?: string | null): Promise<Buffer> {
  const l = new Layout(agency, "Conditions de vente", [
    { label: "Dossier", value: String(r.ref || "") },
    { label: "Client", value: String(r.userName || "") },
  ], { brand: GOLD.brand, brandFooter: "DES VOYAGES QUI RAPPROCHENT" });

  l.paragraph(
    `Conditions applicables au dossier ${r.ref || ""}${r.packageTitle ? ` (${r.packageTitle})` : ""}, conclu avec ${agency.legalName || agency.tradeName}${agency.licenceNumber ? `, agence de voyages titulaire de la licence n° ${agency.licenceNumber}` : ""}.`,
    { muted: true },
  );

  if (agency.cgvText?.trim()) renderMarkdown(l, agency.cgvText);
  else
    for (const s of DEFAULT_CGV) {
      l.section(s.heading);
      for (const p of s.body) {
        if (typeof p === "string") l.paragraph(p, { size: 9 });
        else if ("sub" in p) l.paragraph(p.sub, { size: 9, bold: true });
        else for (const li of p.list) l.paragraph(`•  ${li}`, { size: 9 });
      }
    }

  l.section("Barème des frais d'annulation");
  l.table(
    [{ header: "Date de l'annulation", width: 60 }, { header: "Frais retenus", width: 40 }],
    cancellationLines(pkgPolicy ?? agency.cancellationPolicy).map((line) => {
      const [when, fee] = line.split(" : ");
      return [when, fee ?? ""];
    }),
  );
  if (agency.passportValidityMonths) {
    l.section("Passeports");
    l.paragraph(
      `Chaque voyageur doit présenter un passeport valable au moins ${agency.passportValidityMonths} mois après la date de retour${travelEnd ? ` (soit après le ${frDate(travelEnd)} pour ce voyage)` : ""}. Une réservation avec un passeport ne respectant pas cette règle ne peut pas être acceptée.`,
      { size: 9 },
    );
  }
  l.section("Acceptation");
  l.paragraph(
    r.clientValidatedAt
      ? `Conditions acceptées par le client le ${frDate(String(r.clientValidatedAt).slice(0, 10))} lors de la validation de sa réservation dans son espace client.`
      : "La validation de la réservation depuis l'espace client vaut acceptation des présentes conditions générales de vente.",
    { size: 9 },
  );
  return l.finish();
}

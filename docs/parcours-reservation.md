# Parcours de réservation client — pré-réservation → confirmation

Validé avec le gérant le 19/11/2026. S'applique aux **voyages** et aux **programmes Omra**.

## 1. Principe

Réserver doit être simple : le client choisit **une date** et **le nombre de voyageurs**. Le site
affiche les hôtels disponibles, et pour chacun **seulement les chambres qui correspondent**. C'est la
chambre qui se réserve, pas l'hôtel. Exemple : 2 personnes → chambre double.

Le client envoie une **pré-réservation** sans compte. Nom, téléphone et e-mail suffisent.

La suite se passe par e-mail, et dans son dossier en ligne, accessible par lien sécurisé :

| Étape | Qui | Ce qui se passe | E-mail au client |
|---|---|---|---|
| 1. Demande | client | pré-réservation envoyée, chambres **bloquées** | « Notre équipe étudie votre dossier et vérifie les disponibilités, elle revient vers vous au plus vite » |
| 2. Offre | agence | valide (ou refuse) et fixe les délais : acceptation (défaut **2 h**) et paiement (défaut **28 h**) | offre : fiche de réservation, conditions de vente et d'annulation (PDF), bouton « Accepter », délais |
| 3. Acceptation | client | accepte l'offre dans le délai | **automatiquement** : modalités de paiement (virement/RIB ou à l'agence, adresse et horaires), montant de l'acompte, date et heure limite |
| 4. Paiement | agence | l'acompte est reçu (dashboard ou app) | **confirmation finale** + demande des pièces d'identité des voyageurs |
| 5. Solde | client | solde dû **15 jours avant le départ** (défaut, réglable par voyage) | rappels existants |
| 6. Pièces | client | passeport et/ou CIN de **chaque** voyageur, déposés dans son dossier | — |

**Délai dépassé** : l'acceptation ou le paiement n'arrive pas à temps. La pré-réservation est alors
**annulée automatiquement** et les chambres sont libérées. Le client reçoit un e-mail qui l'indique
et précise quel délai a expiré.

**Refus de l'agence** (indisponible) : la pré-réservation est annulée et le client reçoit un e-mail.

**Traçabilité** : tout envoi au client est gardé dans son dossier, avec son état (envoyé / échec)
et son identifiant de message. Cela couvre les e-mails, les PDF joints et le WhatsApp.

## 2. Choix du séjour (page du voyage)

1. **Date** : les départs à venir, avec places restantes, supplément éventuel et « garanti ».
2. **Voyageurs** : adultes, enfants (âges selon les tarifs du voyage).
3. **Hôtels disponibles** : une carte par hôtel de la formule, avec photo, ville, étoiles et nuits.
   - Chaque carte ne propose que les **combinaisons de chambres** qui logent exactement le groupe et
     qui sont **en stock** pour cette date.
   - Exemples : 1 → Single ; 2 → Double ; 3 → Triple, ou Double + Single ; 4 → 2 Doubles, ou Quadruple
     (Omra) ; les enfants partagent selon les tarifs enfant.
   - Pour chaque combinaison : **prix par personne** et **total**.
   - Un hôtel sans aucune combinaison possible n'est pas affiché. S'il n'en reste aucun, le site
     l'annonce et propose les autres dates.
   - Un circuit (hôtels successifs) affiche une seule carte avec l'itinéraire.
4. **Compléments par personne** (excursions, transferts, visa, assurance…). Le client choisit
   chaque complément et **pour combien de voyageurs** (0 à N). Prix = tarif par personne × nombre.
5. **Récapitulatif** : chambres, compléments, supplément de départ, total, acompte demandé, et
   « aucun paiement maintenant ».
6. **Coordonnées** : nom, téléphone, e-mail, accord WhatsApp. Puis « Envoyer ma pré-réservation ».

Les identités des voyageurs ne sont **pas** demandées ici. Elles viennent après la confirmation.

Le **serveur recalcule tout**, prix, stock et délais. Les chiffres du navigateur ne sont qu'un
affichage.

## 3. Stock des chambres

- Le contingent (allotment) d'un hôtel de la formule s'applique **à chaque départ**, par type de
  chambre.
- Disponible = contingent − chambres tenues par les dossiers **actifs** du même voyage, du même
  départ, du même hôtel et du même type. Les dossiers actifs sont : en attente (étude, offre,
  paiement), confirmés, soldés, terminés.
- La pré-réservation bloque ses chambres dès l'envoi. Le refus, l'annulation ou l'expiration les
  libèrent.
- Le contrôle se fait sous verrou, côté API, à la création. Fini le compteur `bookedSnapshot`
  modifié par le navigateur.
- La capacité du départ, en voyageurs, reste contrôlée. Elle l'est aussi pour l'Omra.

## 4. Statuts

Les statuts existants sont gardés, pour que le dashboard, la finance et l'app mobile continuent
de fonctionner. Une sous-étape s'ajoute **dans « en attente »** :

| `status` | `bookingStep` | Sens |
|---|---|---|
| `pending` | `review` | pré-réservation à étudier |
| `pending` | `offer` | offre envoyée, en attente d'acceptation (`offer.acceptBy`) |
| `pending` | `payment` | offre acceptée, en attente de l'acompte (`paymentDueAt`) |
| `confirmed` | — | acompte reçu, confirmation finale envoyée |
| `paid` / `completed` / `cancelled` | — | inchangés |

Une annulation automatique porte `cancellation.reason` = `offer_expired` ou `payment_expired`.
Un refus de l'agence porte `declined`.

Les dossiers créés avant ce parcours n'ont pas de `bookingStep`. Ils suivent l'ancien fonctionnement.

## 5. Réglages

- **Agence** (dashboard › Paramètres) :
  - délai d'acceptation par défaut (h) et délai de paiement par défaut (h) ;
  - acompte (%) ;
  - solde J-x (défaut **15**) ;
  - texte des modalités de paiement (RIB, agence, horaires) ;
  - pièce d'identité par défaut.
- **Voyage** (éditeur du voyage) :
  - solde J-x propre au voyage ;
  - pièce exigée : `passport` / `cin` / `either` (Omra : passeport) ;
  - contingents par type de chambre (existants).
- **À la validation** : le conseiller peut changer les deux délais pour ce dossier. Le client les voit
  dans l'e-mail d'offre et dans son dossier.

## 6. Modèles d'e-mails

Chaque étape a un déclencheur et un modèle par défaut, modifiable dans le dashboard (Modèles d'e-mails) :

`prereservation_received` (client), `prereservation_admin` (équipe), `offer_sent`,
`offer_accepted` (modalités de paiement), `prereservation_expired`, `prereservation_declined`,
`reservation_confirmed` (confirmation finale, existant), `documents_request` (pièces d'identité),
`payment_reminder` (existant).

## 7. Côté équipe

- Dashboard et app mobile : file « Pré-réservations à étudier ».
- Actions :
  - « Valider et envoyer l'offre » (délais préremplis, modifiables, note) ;
  - « Refuser » (motif) ;
  - « Renvoyer » un e-mail.
- Compte à rebours visible sur chaque dossier en offre ou en paiement.
- Un dossier qui expire reste consultable, avec le motif de l'annulation.

## 8. Contrat technique (API)

Montants en DH. Les dates de départ sont des ISO `AAAA-MM-JJ` (année résolue par l'API). Le jour
de référence est `Africa/Casablanca` (tzdata 2026c, voir `api/assets/icu-tz`).

### Public, sans compte

`GET /v1/packages/:id/stay-options?date=AAAA-MM-JJ&adults=2&children=0`
```jsonc
{
  "packageId": "…", "kind": "trip" | "omra", "mode": "sejour" | "circuit" | "omra",
  "departure": { "date": "2026-12-13", "to": "2026-12-22", "remaining": 14, "supplement": 0, "guaranteed": true, "closed": false },
  "pax": { "adults": 2, "children": 0, "total": 2 },
  "hotels": [{
    "hotelId": "…", "name": "…", "city": "…", "stars": 4, "nights": 9, "photo": "https://…",
    "formula": "Confort",
    "itinerary": [{ "name": "…", "city": "…", "nights": 3 }],
    "options": [{
      "key": "Double:1",
      "rooms": [{ "type": "Double", "qty": 1, "capacity": 2, "available": 3 }],
      "perPerson": 14900,
      "total": 29800
    }]
  }],
  "supplements": [{ "id": "…", "label": "Excursion …", "pricePerPerson": 450, "mandatory": false }],
  "deposit": { "percent": 30 }, "balanceDaysBeforeDeparture": 15, "requiredId": "passport" | "cin" | "either"
}
```
- `formula` : libellé de la formule (Omra : formule Makkah/Madinah).
- `itinerary` : étapes d'un circuit ou de l'Omra.
- `options[].key` : identifiant stable de la combinaison de chambres.
- `perPerson` : prix moyen par personne (chambres + supplément de départ).

Les hôtels sans combinaison possible sont absents. Erreurs : `404` si le voyage n'existe pas,
`409 departure_closed` si le départ est fermé.

`POST /v1/prereservations` (reCAPTCHA, 5/min par IP)
```jsonc
{ "packageId": "…", "date": "2026-12-13", "adults": 2, "children": 0,
  "hotelId": "…", "optionKey": "Double:1",
  "supplements": [{ "id": "…", "persons": 2 }],
  "contact": { "name": "…", "phone": "+212…", "email": "…" },
  "whatsappConsent": true, "notes": "…", "recaptchaToken": "…", "clientTotal": 29800 }
```
→ `201 { "id", "ref", "accessUrl" }`.
- Le serveur recalcule le prix et vérifie le stock sous verrou.
- Il crée le dossier `pending` / `review`.
- Il envoie `prereservation_received` au client et `prereservation_admin` à l'équipe.
- Erreurs : `409 room_unavailable`, `409 departure_full`, `409 departure_closed`, `400 validation`.

**Accès au dossier sans compte**
- `accessUrl` = `https://<site>/dossier/<id>?t=<jeton>`.
- Le jeton est un HMAC de l'id avec un secret de l'API (`DOSSIER_LINK_SECRET`) : rien n'est
  stocké, la comparaison se fait en temps constant.
- Le client connecté avec le même e-mail y accède aussi par sa session.

`GET /v1/dossiers/:id?t=…` → vue client. Ne renvoie jamais les champs privés. Contenu :
- étape et délais (`offer.acceptBy`, `paymentDueAt`) ;
- montants : total, acompte, payé, reste, échéancier ;
- modalités de paiement, à l'étape `payment` seulement ;
- chambres et compléments ;
- voyageurs, pièces exigées et pièces déposées ;
- documents (fiche, CGV…) et historique des envois.

`POST /v1/dossiers/:id/accept?t=…`
- Seulement à l'étape `offer` et avant `acceptBy`. Sinon `409 offer_expired`.
- Passe à l'étape `payment` et calcule `paymentDueAt` = maintenant + délai de paiement.
- Envoie `offer_accepted`, avec les modalités de paiement.
- Fixe aussi `clientValidatedAt`.

`PUT /v1/dossiers/:id/travelers/:tid?t=…`
- Champs : civilité, nom complet, date de naissance, nationalité, n° et expiration du passeport,
  ou n° de CIN.
- Seulement après confirmation.

`POST /v1/dossiers/:id/travelers/:tid/documents?t=…` (multipart `file`, `kind=passport|cin`)
- Le fichier va dans le bucket **privé**.
- Il devient la pièce jointe `passport:<tid>` ou `cin:<tid>` du dossier.
- L'envoi est audité.

### Équipe

- `POST /v1/reservations/:id/offer` `{ acceptHours?, payHours?, note? }`
  - Seulement à l'étape `review` ; passe à l'étape `offer`.
  - Renseigne `offer = { sentAt, sentBy, acceptBy, payHours, note }`.
  - Envoie `offer_sent`.
- `POST /v1/reservations/:id/decline` `{ reason }`
  - Passe le dossier à `cancelled`, motif `declined`, et libère les chambres.
  - Envoie `prereservation_declined`.
- `POST /v1/reservations/:id/resend` `{ trigger }` : renvoie le dernier e-mail d'une étape.

### Tâche de fond (chaque minute, verrou applicatif)

1. Étape `offer` et `acceptBy` dépassé : `cancelled`, motif `offer_expired`, e-mail `prereservation_expired`.
2. Étape `payment` :
   - acompte atteint (paiements ≥ acompte dû) : `confirmed` (`confirmedAt`), puis
     `reservation_confirmed` et `documents_request` ;
   - sinon `paymentDueAt` dépassé : `cancelled`, motif `payment_expired`, `prereservation_expired`.

La tâche est idempotente : un dossier n'est traité qu'une fois par transition.

# Parcours de réservation client — pré-réservation → confirmation

Validé avec le gérant le 19/11/2026 et revu selon la pratique de l'agence. Concerne les
**voyages** et les **programmes Omra**.

## 1. Principe

Réserver doit être simple. Le client choisit **une date** et **qui voyage**, puis le site lui montre
ce qui est **réellement réservable** : les hôtels, et pour chacun **seulement les chambres qui
conviennent**. Pour un voyage, on réserve une **chambre**. Pour l'Omra, on réserve une **place** :
les chambres peuvent être partagées entre pèlerins du même sexe (§3).

Le client envoie une **pré-réservation** sans créer de compte. Il donne son nom, son téléphone et
son e-mail, qui sont **obligatoires**. La suite passe par **e-mail**. S'il a accepté WhatsApp, il
reçoit aussi **chaque étape par WhatsApp** (modèles approuvés par Meta). Il peut tout suivre dans
son **dossier en ligne**, ouvert par un lien sécurisé.

| Étape | Qui | Ce qui se passe | Envoyé au client |
|---|---|---|---|
| 1. Demande | client | pré-réservation reçue ; chambres ou places **bloquées** | « Notre équipe étudie votre dossier et vérifie les disponibilités ; elle revient vers vous au plus vite » |
| 2. Offre | agence | vérifie auprès de l'hôtel ou du fournisseur. Valide **tel quel**, **propose une alternative** (autre chambre, hôtel ou prix) ou **refuse**. Fixe les délais | offre : fiche de réservation, conditions de vente et d'annulation (PDF), délais, bouton « Accepter » |
| 3. Acceptation | client | accepte **cette version** de l'offre dans le délai | **automatiquement** : modalités de paiement, montant de l'acompte, date et heure limite |
| 4. Paiement | client puis agence | le client paie : à l'agence, par virement, versement ou Wafacash/Cash Plus. Il peut **déposer son reçu**, ce qui met le délai en pause (« paiement à vérifier »). L'agence enregistre le paiement | — |
| 5. Confirmation | auto | acompte atteint | **confirmation finale** et liste des pièces à fournir |
| 6. Solde | client | solde dû **15 jours avant le départ** (par défaut, réglable par voyage) | rappels de paiement existants |
| 7. Pièces | client | dépose, pour **chaque voyageur**, les pièces exigées par le voyage (§5) | relances si une pièce manque |

**Rappels avant expiration** : un rappel part à **mi-délai**, puis **30 min avant** l'échéance
(minutes d'ouverture). Aucun dossier n'est annulé sans prévenir.

**Délai dépassé** : sans acceptation, ou sans paiement ni reçu, la pré-réservation est **annulée
automatiquement**. Les chambres ou places sont libérées, et le client est prévenu du délai expiré.

**Refus de l'agence** (indisponible et rien à proposer) : dossier annulé, client prévenu.

**Alerte équipe** : si une pré-réservation n'est pas traitée dans le délai fixé (défaut **2 h
d'ouverture**), le gérant est alerté (notification de l'app et e-mail). Une demande qui attend est
un client perdu.

**Traçabilité** : tout envoi au client est gardé dans son dossier : e-mails, PDF, WhatsApp, avec
leur état (envoyé ou échec) et l'identifiant du message.

## 2. Délais comptés en heures d'ouverture

- **Horaires de l'agence** (Paramètres) : plages horaires par jour de semaine (exemple : lun.–sam.
  9 h–19 h, fermé le dimanche), plus les **jours fermés** (fêtes).
- Les délais d'acceptation et de paiement courent **seulement pendant ces horaires**. Une offre de
  2 h envoyée à 18 h 30 expire le lendemain à 10 h 30. Rien n'expire la nuit ni un jour fermé.
- **Option fournisseur** : le conseiller peut aussi fixer une **échéance absolue** (date et heure).
  C'est celle de l'option tenue par l'hôtel ou la compagnie. Dans ce cas, c'est l'échéance la plus
  proche qui s'applique.
- Le client voit toujours **une date et une heure précises**, jamais un nombre d'heures.

## 3. Choix du séjour (page du voyage ou de l'Omra)

**Voyage**

1. **Date** : les départs à venir, avec les places restantes, le supplément éventuel et la mention « garanti ».
2. **Voyageurs** : nombre d'adultes et **âge de chaque enfant**.
   - Moins de 2 ans : bébé, sans lit, au tarif bébé de l'agence (gratuit par défaut).
   - Enfant de moins de **5 ans** (réglage de l'agence) : il partage le lit des parents, au tarif de
     la colonne enfant du voyage qui couvre son âge (« 2–5 ans », « ENF 2-4,99 », « CHD 2-11 »).
     Sans colonne qui le couvre : tarif adulte, avec un lit.
   - À partir de **5 ans** : l'enfant a **son propre lit**, au prix adulte, même si une colonne
     enfant couvre son âge. Deux parents et un enfant de 6 ans ne logent donc jamais dans une
     Double : Triple, ou Double + Single (deux chambres).
   - Cases proposées au client à l'étape contact, enregistrées sur le dossier (`needs`) :
     « Chambres côte à côte » (dès deux chambres), « Lit bébé » (enfant de moins de 5 ans, sur
     demande et sans supplément), « Suite familiale » (hors package : l'équipe vérifie avec
     l'hôtel et propose un prix ; le choix du client reste réservé en attendant).
3. **Hôtels** : une carte par hôtel de la formule, avec photo, ville, étoiles et nuits. Un circuit
   donne une seule carte avec l'itinéraire. Chaque carte ne propose que les **combinaisons de
   chambres** qui logent exactement le groupe :
   - 1 → Single ;
   - 2 → Double, ou Twin si le voyage en a ;
   - 3 → Triple, ou Double + Single ;
   - 4 → 2 Doubles, etc.

   Chaque combinaison affiche le **prix par personne** et le **total**.
4. **Stock** :
   - si l'hôtel a un contingent **bloquant** (« bloquer quand complet ») et qu'il est épuisé, la
     combinaison disparaît ;
   - s'il n'est pas bloquant, elle reste proposée avec le badge **« Disponibilité à confirmer »**
     (sur demande) ;
   - un hôtel sans aucune combinaison possible n'est pas affiché ; si plus rien n'est disponible,
     le site le dit et propose les autres dates.
5. **Compléments par personne** (excursions, transferts, visa, assurance…) : le client choisit
   chaque complément et **pour combien de voyageurs**. Prix = tarif par personne × nombre. Les
   compléments obligatoires s'appliquent à tous.
6. **Récapitulatif** : chambres, compléments, supplément de départ, total, acompte demandé, et la
   mention « Aucun paiement maintenant ».
7. **Coordonnées** : nom, téléphone, e-mail, accord WhatsApp, note libre. Puis « Envoyer ma
   pré-réservation ».

**Omra : réservation par place**

1. **Départ** et **formule** : hôtels de La Mecque et de Médine, avec l'itinéraire.
2. **Pèlerins** : nombre d'hommes, de femmes et d'enfants (âges), et le **type de place** pour
   chacun : quadruple, triple, double ou single. Les places en chambre partagée sont attribuées
   par l'agence entre pèlerins du **même sexe**.
3. **« Chambre entière pour notre groupe »** (famille) : proposée quand le groupe remplit
   exactement la chambre. Le groupe peut alors être mixte, et l'agence ne complète pas la chambre.
4. Compléments par personne, récapitulatif et coordonnées, comme pour un voyage. La composition
   des chambres (rooming) se fait ensuite dans l'outil existant (app mobile, liste des chambres).

Les identités des voyageurs ne sont **pas** demandées à ce stade. Elles le sont après la
confirmation (§1, étape 7).

Le **serveur recalcule tout** : prix, stock, capacité et délais. Les chiffres affichés par le
navigateur ne servent qu'à l'affichage.

## 4. Stock et capacité

- Le contingent d'un hôtel de la formule (par type de chambre) s'applique **à chaque départ**.
- Disponible = contingent − chambres tenues par les dossiers actifs du même voyage, du même départ,
  du même hôtel et du même type. Les dossiers actifs sont ceux en attente (étude, offre, paiement,
  paiement à vérifier), confirmés, soldés et terminés.
- Les anciens et les nouveaux dossiers sont comptés ensemble (même format `hotels[].rooms[]`).
- La pré-réservation bloque ses chambres ou places dès l'envoi. Le refus, l'annulation ou
  l'expiration les libèrent.
- Contrôle sous verrou (`pg_advisory_xact_lock` sur voyage + départ, la même clé que la création
  actuelle). Fini le `bookedSnapshot` modifié par le navigateur.
- **Capacité du départ** (en voyageurs) contrôlée pour les voyages et pour l'**Omra**. Elle ne
  l'était pas jusqu'ici pour l'Omra.

## 5. Pièces exigées, par voyage

Chaque voyage définit une **liste** de pièces par voyageur, à choisir parmi :
- passeport ;
- CIN ;
- passeport **ou** CIN ;
- photo d'identité ;
- certificat de vaccination ;
- autre, avec un libellé libre.

Pour l'Omra, la liste par défaut est : passeport, photo, vaccin contre la méningite.

Le passeport doit être valide **N mois après le retour** (réglage existant). Le dossier en ligne
montre, pour chaque voyageur, ce qui manque et ce qui est déposé. Les fichiers vont dans le bucket
**privé**, et chaque consultation par l'équipe est auditée.

## 6. Statuts

Les statuts existants restent les mêmes. Une sous-étape `bookingStep` s'ajoute **dans « en attente »** :

| `status` | `bookingStep` | Sens |
|---|---|---|
| `pending` | `review` | pré-réservation à étudier |
| `pending` | `offer` | offre envoyée, en attente d'acceptation (`offer.acceptBy`) |
| `pending` | `payment` | offre acceptée, en attente de l'acompte (`paymentDueAt`) |
| `pending` | `payment_review` | reçu déposé par le client, paiement à vérifier : **pas d'expiration** |
| `confirmed` | — | acompte reçu, confirmation finale envoyée |
| `paid` / `completed` / `cancelled` | — | inchangés |

- `cancellation.reason` vaut `offer_expired`, `payment_expired` ou `declined`.
- Reçu refusé par le conseiller (illisible, montant faux…) : retour à `payment`, avec une nouvelle
  échéance fixée par le conseiller, et le client est prévenu.
- Les dossiers créés avant ce parcours n'ont pas de `bookingStep` : ils gardent l'ancien
  fonctionnement.

## 7. Réglages

- **Agence** :
  - horaires d'ouverture et jours fermés ;
  - délai d'acceptation (défaut **2 h** d'ouverture) ;
  - délai de paiement (défaut **28 h** d'ouverture) ;
  - délai d'alerte équipe (défaut **2 h**) ;
  - acompte (%) ;
  - solde J-x (défaut **15**) ;
  - texte des modalités de paiement (RIB, adresse, horaires, Wafacash/Cash Plus) ;
  - tarif et âge limite des bébés (défaut : moins de 2 ans, gratuit) ;
  - enfants : âge à partir duquel l'enfant a son propre lit (défaut **5 ans** ; 0 = selon les
    colonnes enfant du voyage seules), lit bébé (sur demande par défaut, fourni d'office ou non
    proposé), suite familiale sur demande (oui par défaut) ;
  - pièces exigées par défaut.
- **Voyage** :
  - solde J-x (recopié dans le dossier à la réservation) ;
  - liste des pièces exigées ;
  - contingents par type de chambre et « bloquer quand complet » (existants).
- **À l'envoi de l'offre**, le conseiller peut, pour ce dossier :
  - modifier les chambres, l'hôtel ou le prix (alternative) ;
  - changer les deux délais ;
  - fixer l'échéance de l'option fournisseur ;
  - ajouter une note au client.

## 8. Messages (e-mail et WhatsApp)

Chaque étape a un déclencheur et un modèle par défaut, **actif d'office** et modifiable dans le
dashboard :
- `prereservation_received` et `prereservation_admin` (équipe) ;
- `offer_sent` et `offer_reminder` ;
- `offer_accepted` (modalités de paiement) et `payment_reminder_deadline` ;
- `payment_proof_received` et `payment_proof_rejected` ;
- `prereservation_expired` et `prereservation_declined` ;
- `reservation_confirmed` (confirmation finale, existant) ;
- `documents_request` et `documents_reminder` ;
- `review_overdue` (équipe) ;
- `payment_reminder` (solde, existant).

Le **WhatsApp** suit les modèles approuvés et l'accord du client. Si aucun modèle n'est approuvé,
le message part par e-mail seulement.

## 9. Côté équipe (dashboard et app mobile)

- File **« À étudier »**, triée par ancienneté, avec le délai d'alerte.
- Sur un dossier :
  - « Valider et envoyer l'offre » ;
  - « Proposer une alternative » (chambres, hôtel ou prix) ;
  - « Refuser » ;
  - « Enregistrer le paiement » ;
  - « Valider » ou « Refuser le reçu » ;
  - « Renvoyer le message ».
- Le compte à rebours de chaque dossier en offre ou en paiement est visible.
- La fiche affiche les besoins cochés par la famille (chambres côte à côte, lit bébé, suite
  familiale) et la précision écrite par le client.
- Les dossiers expirés restent consultables, avec le motif.

## 10. Contrat technique (API)

Montants en DH. Les départs sont des dates ISO `AAAA-MM-JJ` (année résolue par l'API). Fuseau
`Africa/Casablanca` (tzdata 2026c, `api/assets/icu-tz`). Les échéances sont des ISO 8601 avec fuseau.

### Public, sans compte

`GET /v1/packages/:id/stay-options?date=AAAA-MM-JJ&adults=2&children=4,9`, ou pour l'Omra
`&men=1&women=2&children=7`
```jsonc
{
  "packageId": "…", "kind": "trip" | "omra", "mode": "sejour" | "circuit" | "omra",
  "departure": { "date": "2026-12-13", "to": "2026-12-22", "remaining": 14, "supplement": 0, "guaranteed": true, "closed": false },
  "pax": { "adults": 2, "children": [{ "age": 4, "band": "2–5 ans" }, { "age": 9, "band": "adulte" }], "infants": 0, "total": 4 },
  "hotels": [{
    "hotelId": "…", "name": "…", "city": "…", "stars": 4, "nights": 9, "photo": "https://…",
    "photos": [{ "url": "https://…", "alt": "Façade" }],
    "formula": "Confort",
    "itinerary": [{ "name": "…", "city": "…", "nights": 3 }],
    "options": [{
      "key": "Double:1|Single:1",
      "rooms": [{ "type": "Double", "qty": 1, "capacity": 2, "label": "Double",
                  "photo": "https://…" | null, "description": "Lit queen, 25 m²" | null }],
      "onRequest": false,
      "perPerson": 14900, "total": 29800
    }]
  }],
  "omra": {
    "placeTypes": [{ "type": "quad", "pricePerPerson": 15000, "available": 12, "onRequest": false }],
    "wholeRoom": true
  },
  "supplements": [{ "id": "…", "label": "…", "pricePerPerson": 450, "mandatory": false }],
  "deposit": { "percent": 30 }, "balanceDaysBeforeDeparture": 15,
  "requiredDocuments": ["passport", "photo"]
}
```
- `hotels` est vide pour l'Omra. L'objet `omra` n'existe que pour l'Omra : les types de place de la
  formule choisie, avec `formulaId` en paramètre.
- `onRequest` : la combinaison dépasse un contingent non bloquant, d'où le badge « Disponibilité à
  confirmer ».
- Les hôtels sans combinaison sont absents.
- Photos (ajout de novembre 2026, contrat additif) : elles viennent de la **fiche hôtel du
  catalogue** (collection `hotels`), partagée par tous les voyages qui utilisent l'hôtel.
  - `photo` : couverture (première photo de `gallery`, sinon l'ancien champ `image`), `null`
    sans photo. Le site affiche alors un visuel neutre, jamais une photo du voyage.
  - `photos` : galerie ordonnée `{ url, alt }`, couverture comprise ; vide pour un circuit de
    plusieurs hôtels (la couverture est celle de la première étape).
  - `rooms[].photo` / `rooms[].description` : première photo et description du type de chambre
    canonique (`single`, `double`, `twin`, `triple`, `quad`) de la fiche (`roomMedia`), d'après le
    libellé de la colonne (« DBL / pers. » → `double`, `canonicalRoomType()` de
    `api/src/reservations/pricing.ts`, miroir de `src/services/roomTypes.js`) ; `null` sinon. Ces
    deux champs ne sont jamais enregistrés dans le dossier.
- Erreurs : `404` (voyage inconnu), `409 departure_closed`.

`POST /v1/prereservations` (reCAPTCHA, 5 requêtes par minute et par IP)
```jsonc
{ "packageId": "…", "date": "2026-12-13",
  "adults": 2, "children": [4, 9],                 // voyage
  "men": 1, "women": 2,                            // Omra (children = âges)
  "hotelId": "…", "optionKey": "Double:1|Single:1", // voyage
  "formulaId": "…", "places": [{ "type": "quad", "gender": "f", "count": 2 }], "wholeRoom": false, // Omra
  "supplements": [{ "id": "…", "persons": 2 }],
  "contact": { "name": "…", "phone": "+212…", "email": "…" },
  "whatsappConsent": true, "notes": "…", "recaptchaToken": "…", "clientTotal": 29800 }
```
→ `201 { "id", "ref", "accessUrl" }`. Dossier créé en `pending` / `review`, avec les messages
`prereservation_received` et `prereservation_admin`.

Erreurs : `409 room_unavailable`, `409 departure_full`, `409 departure_closed`, `400 validation`.

**Lien du dossier** : `https://<site>/dossier/<id>?t=<jeton>`.
- Le jeton est un HMAC de l'id, calculé avec `DOSSIER_LINK_SECRET`.
- Ce secret doit être créé dans `api-env` **et** `api-env-recette` avant le déploiement.
- Le jeton n'est pas stocké ; la comparaison se fait en temps constant.
- Un client connecté avec le même e-mail y accède aussi.

`GET /v1/dossiers/:id?t=…` renvoie la vue client. Elle ne contient jamais de champ privé :
- étape et échéances ;
- offre (version acceptée ou à accepter, avec l'écart par rapport à la demande) ;
- montants et échéancier ;
- modalités de paiement (étapes `payment` et `payment_review`) ;
- reçus déposés ;
- voyageurs et pièces (exigées ou déposées) ;
- documents (PDF) ;
- historique des envois.

| Méthode | Route | Effet |
|---|---|---|
| `POST` | `/v1/dossiers/:id/accept?t=…` `{ offerVersion }` | Seulement à l'étape `offer` et avant `acceptBy`. Passe à `payment`, calcule `paymentDueAt` en heures d'ouverture, envoie `offer_accepted`. |
| `POST` | `/v1/dossiers/:id/payment-proofs?t=…` | Multipart (`file`, `amount?`, `method?`). Étape `payment` seulement. Le reçu va dans le bucket privé, l'étape passe à `payment_review`, envoie `payment_proof_received` et alerte l'équipe. |
| `PUT` | `/v1/dossiers/:id/travelers/:tid?t=…` | Identité du voyageur. Seulement après confirmation. |
| `POST` | `/v1/dossiers/:id/travelers/:tid/documents?t=…` | Multipart (`file`, `kind`). Bucket privé, pièce jointe `<kind>:<tid>`, audité. |

### Équipe

- `POST /v1/reservations/:id/offer`
  `{ rooms?, hotelId?, total?, acceptHours?, payHours?, supplierOptionUntil?, note? }`
  - Étape `review`.
  - Sans modification, l'offre reprend la demande ; avec, elle devient une **alternative** (`offer.version` + 1).
  - Envoie `offer_sent`.
- `POST /v1/reservations/:id/decline` `{ reason }`.
- `POST /v1/reservations/:id/payment-proofs/:proofId/reject` `{ reason, payHours? }`.
- Le paiement passe par les écrans existants : l'acompte atteint confirme le dossier (tâche de fond).
- `POST /v1/reservations/:id/resend` `{ trigger }`.

### Tâche de fond (chaque minute, verrou applicatif, `BOOKING_SCHEDULER=off` pour la couper)

Chaque transition se fait par un `UPDATE … WHERE status/bookingStep = attendu RETURNING`, donc une
seule fois par dossier.

1. **Rappels** :
   - à mi-délai et 30 min avant l'échéance (offre ou paiement), une seule fois chacun ;
   - `review_overdue` après le délai d'alerte de l'équipe ;
   - relance des pièces manquantes, une fois par semaine jusqu'à J-x.
2. `offer` dont `acceptBy` est dépassé → `cancelled` / `offer_expired`.
3. `payment` (ou `payment_review`) dont l'acompte est atteint → `confirmed`, puis
   `reservation_confirmed` et `documents_request`.
4. `payment` dont `paymentDueAt` est dépassé, sans reçu → `cancelled` / `payment_expired`.
   `payment_review` n'expire jamais.

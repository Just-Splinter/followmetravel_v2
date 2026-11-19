# Follow Me Agence — contrat d'API mobile, lots 3 et 4

Suite de `docs/mobile/API_CONTRACT.md` (règles générales, erreurs, rôles : identiques).
Base existante à réutiliser : `FinanceService` (planning par départ avec `revenue`, `costs`, `margin`,
`availability`, `upcomingDepartures`, `receivables`), `PlanningExport` (Excel), `bulk-price`,
`ReviewsController` (`GET /v1/reviews/google`), modèle Omra v2 (`src/services/omra.js`,
`api/src/reservations/omra.ts`), WhatsApp/chat (`api/src/chat`, `api/src/whatsapp`), stockage, PDF, audit.

## Lot 3 — Omra, voyage, catalogue, liste des chambres

### Programme Omra (gestion légère)
`GET /v1/mobile/omra/:programId` →
```json
{ "id", "title", "hijriYear", "status": "published|draft", "lastSeats": false,
  "departures": [ { "id", "from", "to", "sold": 41, "capacity": 45 } ],
  "formulas": [ { "id", "tierLabel", "makkah", "madinah", "prices": { "quad", "triple", "double", "single" },
                  "sold": 18, "closed": false } ] }
```
`PATCH /v1/mobile/omra/:programId` (admin) : `{ status?, lastSeats? }`
`PATCH /v1/mobile/omra/:programId/formulas/:formulaId` (admin) : `{ closed?, prices? }` — un changement de prix
demande `{ confirm: true }`, est audité (ancien → nouveau) et n'affecte pas les dossiers déjà réservés.
`closed` : la formule n'est plus proposée à la réservation publique ni dans les devis (vérifié serveur).

### Étapes du pèlerin
Stockées sur chaque voyageur d'un dossier Omra (`participants[i].omra`) :
```json
{ "photo": { "status": "missing|received", "at" },
  "visa": { "status": "todo|submitted|accepted|refused", "submittedAt", "decidedAt", "note" },
  "vaccine": { "status": "missing|received", "at", "fileId" },
  "briefing": { "status": "invited|attended|absent", "at" } }
```
`GET /v1/mobile/omra/:programId/departures/:from/pilgrims` →
`{ "summary": { "total": 41, "visaAccepted": 38, "visaPending": 3, "visaRefused": 0, "vaccineMissing": 2, "photoMissing": 1, "passportMissing": 3 }, "pilgrims": [ { "dossierId", "travelerId", "name", "passportOk", "steps": <ci-dessus>, "balanceDue" } ] }`
`PATCH /v1/mobile/dossiers/:id/travelers/:travelerId/omra` `{ step, status, at?, fileId?, note? }` (staff, audité).
Visa `refused` → événement push équipe `omra_visa_refused` (`data.url` vers le dossier) + dossier marqué.

### Groupe sur place
`GET /v1/mobile/trips/:packageId/:from` →
`{ "title", "day": 3, "nights": 14, "currentStay": { "city": "makkah", "hotel", "from", "to" }, "guide": { "name", "phone" },
   "emergency": [ { "label", "phone" } ], "rooms": [ { "hotel", "type", "names": [] } ],
   "rollCalls": [ { "id", "at", "present": 40, "absent": [ "name" ] } ] }`
`PUT /v1/mobile/trips/:packageId/:from/guide` `{ name, phone }` (admin)
`POST /v1/mobile/trips/:packageId/:from/roll-calls` `{ absent: [travelerId] }` → appel enregistré (audit).
Données de vol / hôtels par départ : saisies sur le web (`departureDates[i].flights`, `stays`) — nouveaux champs du package.
La vue les renvoie normalisées (dates JJ/MM rapportées à l'année du départ) :
`"flights": [ { "number", "route", "date": "AAAA-MM-JJ" | null, "dep", "arr" } ]` triés par date puis heure de départ (heures telles que saisies, lignes vides écartées) ;
`"stays": [ { "city", "hotel", "hotelId", "from", "to", "address", "phone", "stars", "current" } ]` triés par arrivée. Avec `hotelId`, l'hôtel du catalogue
(collection `hotels`) donne `hotel` (son nom l'emporte), `address`, `phone`, `stars` ; sans `hotelId` (ou hôtel supprimé), le texte saisi est gardé et ces champs valent `null`.
`current` marque le séjour du jour (même règle que `currentStay`).

### En voyage, incidents, message groupé
`GET /v1/mobile/trips/active` → `[ { packageId, from, to, title, day, nights, travelers, openIncidents } ]`
(départs où aujourd'hui ∈ [from, to]).
`GET/POST /v1/mobile/trips/:packageId/:from/incidents` `{ kind: "flight_delay|baggage|health|hotel|other", title, detail, travelerIds? }`
`PATCH …/incidents/:id` `{ status: "open|handled|closed", note }`. Chaque incident est audité ; push équipe `trip_incident`.
`POST /v1/mobile/trips/:packageId/:from/broadcast` `{ templateName, variables, dryRun }` → envoi WhatsApp (modèle UTILITY validé)
aux voyageurs du départ ayant un consentement « suivi » ; `dryRun` renvoie `{ recipients, withoutConsent }`.

### Retour : avis et fidélisation
`GET /v1/mobile/trips/:packageId/:from/return` →
`{ "reviewRequests": { "sent": 18, "reviews": 9, "average": 4.8 }, "recentReviews": [ { id, author, rating, text, at, replied } ], "suggestions": [ { packageId, title, nextDeparture, fromPrice } ] }`
Demande d'avis automatique : une seule fois par client, J+1 après `travelEnd`, si consentement (déclencheur WhatsApp existant `fmt_voyage_termine` + lien d'avis Google).
Réponse à un avis : lien vers la fiche Google (l'API Google Business n'est pas branchée — TODO).
`POST /v1/mobile/trips/:packageId/:from/offer` `{ packageId, message }` → proposition du prochain voyage (MARKETING, consentement offres).

### Catalogue léger
`GET /v1/mobile/catalogue?filter=published|draft|lastSeats|full` →
`[ { id, title, kind: "package|omra", status, lastSeats, fromPrice, nextDeparture: { from, sold, capacity, closed }, views30d, sales30d } ]`
`PATCH /v1/mobile/catalogue/:id` (admin ; agent : `lastSeats` seulement) `{ status?, lastSeats? }`
`POST /v1/mobile/catalogue/:id/price` (admin) `{ newFromPrice?, percent?, amount?, confirm: true }` → réutilise `bulk-price` pour un seul package ; audit.
Fermer un départ : route du lot 1 (`/v1/mobile/departures/:packageId/:from/close`).
Partager : `POST /v1/mobile/catalogue/:id/share` `{ departureFrom?, channel: "whatsapp|link|story" }` → `{ url (lien court suivi /go/<code>), text, imageUrl }`.

### Liste des chambres
`GET /v1/mobile/departures/:packageId/:from/rooming` →
`{ "hotels": [ { "name", "city", "rooms": [ { "type": "quad|triple|double|single", "travelers": [ { dossierId, name } ] } ] } ], "unassigned": [ { dossierId, name } ] }`
`PUT …/rooming` `{ hotels }` (staff) · `GET …/rooming/export?format=pdf|xlsx` (fichier) ·
`POST …/rooming/send` `{ supplier: "hotel|airline", email }` (e-mail avec pièce jointe, audit).

## Lot 4 — Caisse, comptabilité, rentabilité, équipe

### Caisse du jour et dépenses
`GET /v1/mobile/cash?date=YYYY-MM-DD&userId=` (agent : sa caisse ; admin/accounting : toutes) →
`{ "date", "byMethod": { "cash", "transfer", "card", "cheque" }, "payments": [ { id, dossierId, ref, client, amount, method, by, at } ],
   "expenses": [ { id, label, amount, method, receiptFileId, by, at } ], "expectedCash", "countedCash", "gap", "closedAt", "closedBy" }`
`POST /v1/mobile/cash/expenses` (`X-Idempotency-Key`) `{ label, amount, method, receiptFileId, date }`
`POST /v1/mobile/cash/close` `{ date, countedCash, note }` → clôture (verrouille la journée ; réouverture admin seulement, auditée).

### Comptabilité
Factures : numérotation existante (`counters`, préfixe `FMT-YYYY-NNNN`), jamais côté app.
Avoirs : créés par l'annulation (lot 2), numérotés `AV-YYYY-NNNN`, `GET /v1/mobile/credits?status=open|used|expired`.
`GET /v1/mobile/accounting/export?month=YYYY-MM&format=xlsx|csv` (admin, accounting) → factures, avoirs, encaissements par mode,
dépenses, TVA si applicable (TODO : régime de l'agence à confirmer) ; audit de chaque export.

### Rentabilité (admin)
`GET /v1/mobile/profitability?from=&to=` → réutilise le planning :
`{ "totals": { revenue, costs, margin, marginPct }, "departures": [ { packageId, title, from, sold, capacity, revenue, costs, margin, marginPct, breakEvenSeats, daysLeft } ],
   "cashflow30d": { "toCollect", "toPay", "suppliers": [ { name, label, amount, dueDate, departure } ] } }`
Coûts fournisseurs par départ (nouveaux champs du package, saisis sur le web) : `departureDates[i].supplierCosts: [ { supplier, label, amount, perPax, dueDate, paidAt } ]`.
`breakEvenSeats` = coûts fixes du départ ÷ (prix moyen − coût variable par voyageur), arrondi au-dessus (fonction pure testée).

### Équipe
`GET /v1/mobile/team?period=month` (admin) →
`{ "members": [ { userId, name, role, dossiers, revenue, firstResponseMedianMin, prospectsWonPct, objective, achieved } ],
   "agent": { conversations, firstResponseMedianSec, resolvedWithoutHumanPct, revenueAttributed },
   "waiting": [ { conversationId, client, sinceMin, assignedTo } ], "recentActions": [ { at, who, message } ] }`
`POST /v1/mobile/team/reassign` `{ kind: "conversation|dossier", id, toUserId }` (admin, audité, push au nouveau responsable).
Agent : `GET /v1/mobile/me/kpis?period=month` → ses propres chiffres uniquement.

## Tests attendus (API)
Lot 3 : fermeture de formule refusée à la réservation et au devis ; prix Omra audité et sans effet sur l'existant ;
agrégation des étapes ; visa refusé → push ; trips actifs selon les dates (bornes incluses) ; broadcast sans consentement exclu ;
rooming : non-affectés détectés, export ; partage : lien court créé et compté.
Lot 4 : idempotence des dépenses ; clôture de caisse (écart, verrouillage, réouverture admin) ; totaux par mode =
somme des paiements ; export comptable (contenu, droits) ; rentabilité = planning (mêmes chiffres) ; point mort (cas limites) ;
équipe : agent ne voit que lui, réaffectation auditée.

## Implémentation (API, branche feat/mobile-api) — précisions et écarts

Réserves de sécurité (préalables à la production) :
- **Pièces sensibles** : `POST /v1/storage/files` avec `purpose` = `payment_receipt`, `passport`,
  `document`, `vaccine`, `expense_receipt`, `photo` ou `visa` → bucket MinIO **privé**
  (`S3_PRIVATE_BUCKET`), réponse `{ id, url: null, private: true }`. Lecture : `GET /v1/files/:id/url?dossierId=`
  (équipe, journalisé `file_viewed`) → `{ url, expiresAt }` valable **10 minutes**, servi par
  `GET /v1/files/:id/content?exp=&t=` (sans en-tête, `Cache-Control: no-store`). Fichiers déjà envoyés :
  `node dist/cli/move-sensitive-files.js --dry-run` puis `--apply` (voir infra/k8s/README.md).
- **Jeton rejoué** : un jeton remplacé présenté après ses 60 s de grâce (requête ou refresh) →
  `401 session_revoked` et toutes les sessions de la même connexion (famille) révoquées.
- **Notifications fr / ar** : langue de l'appareil (`locale` de `POST /v1/push/devices`) ; historique :
  `GET /v1/push/inbox?lang=ar` ou `Accept-Language`.

Lot 3 :
- `GET /v1/mobile/omra/:programId` : `title` (texte FR, sinon AR), `departures[].to` peut être null.
  `PATCH …/formulas/:id` : changement de prix sans `confirm: true` → `409 { type: "confirm_required" }`.
  Formule fermée : `409 formula_closed` à la réservation publique (`POST /v1/reservations`) et au devis ;
  le site masque la formule. Un départ fermé est aussi refusé au devis (`409 departure_closed`) ;
  la modification d'un dossier déjà sur ce départ reste possible.
- Étapes : `PATCH …/travelers/:travelerId/omra` répond `{ travelerId, name, steps, alert }` ;
  visa refusé → `data.omraAlert` sur le dossier + push `omra_visa_refused`.
- Groupe : la réponse ajoute `from`, `to`, `flights`, `stays` (dates JJ/MM du web ramenées à l'année
  du départ), `travelers`. `day` = null hors des dates du voyage. Appel :
  `absent: ["<dossierId>:<travelerId>"]` (un id de voyageur n'est unique que dans son dossier).
- Incidents : push `trip_incident`. Message groupé et offre : `{ templateName, language?, variables, dryRun }`
  → `{ dryRun, recipients, withoutConsent, queued }` ; un message par client (voyageur principal),
  par la file d'envoi WhatsApp (heures calmes, consentement revérifié à l'envoi). Offre : modèle
  MARKETING obligatoire + `packageId` du voyage proposé.
- Avis : `POST /v1/jobs/review-requests` (CronJob `review-requests`, X-Cron-Token, ou gérant) — J+1 après
  le retour (rattrapage 7 jours), une fois par client, déclencheur WhatsApp existant `reservation_completed`
  avec `review_url`. `recentReviews` = avis Google de l'agence (pas par départ) ; `replied` = null (API Google
  Business non branchée).
- Catalogue : `PATCH` accepte `status: published|draft` (rangé `active` / `draft` comme le dashboard) ;
  conseiller : `lastSeats` seulement, comptable : aucun accès (matrice des rôles). Prix : Omra exclu
  (prix par formule). Partage : `{ code, url, text, imageUrl }`, lien `https://<site>/go/<code>`
  (même table et même comptage que les liens des Réseaux) ; clics : `GET /v1/mobile/share/:code`.
- Liste des chambres : `GET` renvoie aussi `saved` (sinon proposition depuis les dossiers) ; `PUT` contrôle
  les types, la capacité de chaque chambre et les voyageurs (`409`/`400 rooming_invalid`). Envoi : PDF + Excel.
- Éditeur de package (web) : par départ, vols, hôtels par étape (JJ/MM) et coûts fournisseurs.

Lot 4 :
- Caisse : réponse + `userId`, `collected`, `refundsDue` (gérant / comptable). Clôture : `userId` facultatif
  pour le gérant / la comptabilité (absent = caisse de l'agence, qui verrouille toute l'équipe) ;
  journée close → `409 cash_closed` sur dépenses **et** encaissements. Réouverture :
  `POST /v1/mobile/cash/reopen { date, userId?, note }` (gérant, motif obligatoire).
  Remboursement : `POST /v1/mobile/cash/refunds/:reservationId { method, date? }` (`X-Idempotency-Key`,
  gérant / comptable) → sortie de caisse, `cancellation.refundStatus` passe à `paid`.
- Factures : numérotation existante conservée (`F2026-0001`, pas `FMT-YYYY-NNNN` : pas de rupture de série).
  Avoirs : `AV-AAAA-NNNN`, créés à l'annulation avec avoir (statut `expired` calculé à la lecture).
- Export : feuilles Synthèse / Factures / Avoirs / Encaissements / Dépenses ; CSV `;` UTF-8 avec BOM,
  colonne `type`. TVA non calculée (régime à confirmer avec le comptable).
- Rentabilité : chiffres du planning ; `breakEvenSeats` = coûts fixes fournisseurs (à défaut : coûts du
  planning) ÷ (prix moyen − coût par voyageur), null si jamais rentable ; `cashflow30d.toCollect` = échéances
  clients à 30 jours.
- Équipe : `firstResponseMedianMin` sur les conversations attribuées ; `prospectsWonPct` = ventes ÷
  (ventes + prospects) de la période ; push `dossier_assigned` au seul nouveau responsable.
  `GET /v1/mobile/me/kpis` : ses propres chiffres pour tout membre (format `scope: "me"` de `/kpis`).
- **Utilisation d'un avoir** : `POST /v1/mobile/credits/:id/apply { reservationId }` (gérant, comptabilité ;
  `X-Idempotency-Key` obligatoire, `:id` = id ou numéro AV-…). Enregistre un paiement de mode `credit` sur le
  dossier par le chemin des encaissements (verrou du dossier, clé unique), montant = min(reste de l'avoir, reste dû).
  Réponse : celle de l'encaissement + `credit: { number, amount, used, remaining, status, expiresAt }` ;
  201 nouveau, 200 rejoué (l'avoir n'est débité qu'une fois, même en parallèle : table `credit_uses`, migration 016).
  Utilisation partielle : le reste reste `open` ; épuisé : `used` ; `expired` d'après `expiresAt`.
  Erreurs 409 : `credit_other_client` (autre client : ni même compte, ni même email, ni même téléphone),
  `credit_used`, `credit_expired`, `nothing_due`. Journalisé. Un règlement par avoir n'est pas un encaissement :
  exclu des totaux par mode, des espèces attendues et des chiffres « encaissé » (`creditsApplied` à part dans la
  caisse et la synthèse comptable), et n'est pas bloqué par une caisse clôturée. Dashboard : affiché « Avoir »
  dans les paiements du dossier (non saisissable à la main).


# Follow Me Agence — contrat d'API mobile (v1)

Référence commune entre l'API NestJS (`api/`) et l'app native (`mobile/`).
Spécifications fonctionnelles : `docs/mobile/SPECS.html` (copie de
https://claude.ai/artifact/1T5ybzbNXFGponkv3pAsX4). Maquettes : https://claude.ai/artifact/3K36GfzR9fpvPP4ZNQChqf

Règles générales
- Base : `https://api-followmetravel.oneiro-lego.com` (prod) / URL de recette via `EXPO_PUBLIC_API_URL`.
- En-têtes envoyés par l'app : `Authorization: Bearer <token>`, `X-Fmt-Client: mobile`,
  `X-App-Version: <semver>`, `Accept-Language: fr|ar`. Les écritures mobiles sont exemptées du
  contrôle CSRF par cookie (jeton porteur) mais gardent `X-Fmt-Client`.
- Erreurs : format existant `{ statusCode, message, type?, code? }`. Types attendus par l'app :
  `session_expired`, `session_revoked` (401 → déconnexion + purge locale), `forbidden` (403),
  `conflict` (409, ex. `overpay`, `stale`), `validation` (400), `not_found` (404).
- Montants : nombres en DH (entiers ou 2 décimales). Dates : ISO `YYYY-MM-DD`, horodatages ISO 8601 UTC.
- Les droits sont vérifiés par l'API (rôles `admin`, `agent`, `accounting`) ; l'app n'est jamais la garantie.
- Les montants engageants (devis, modification, annulation, remise) sont calculés par le serveur.

## Lot 1

### Authentification par jeton
`POST /v1/account/sessions/token`
```json
{ "email": "…", "password": "…",
  "device": { "id": "uuid-stable-par-installation", "name": "iPhone de Saad", "platform": "ios|android", "model": "iPhone15,2", "appVersion": "1.0.0" } }
```
201 → `{ "token": "opaque", "expiresAt": "…", "user": { "id", "name", "email", "roles": ["admin"] } }`
- Jeton opaque aléatoire (≥ 32 octets), stocké en SHA-256 dans `sessions` (provider `mobile`) avec les champs appareil.
- Expiration glissante 30 jours. `POST /v1/account/sessions/token/refresh` → nouveau jeton (l'ancien reste valable 60 s).
- `DELETE /v1/account/sessions/current` → déconnexion (révoque aussi le jeton push de l'appareil).
- Comptes clients (sans rôle staff) : 403 `forbidden` — l'app est réservée à l'équipe.
- Limitation : 10 essais / min / IP, comme la connexion web.

`GET /v1/account/devices` → `[{ "id", "name", "platform", "model", "appVersion", "lastSeenAt", "current": true }]`
`DELETE /v1/account/devices/:id` → révoque les sessions et le jeton push de cet appareil (audit).
Un admin peut révoquer les appareils d'un membre : `DELETE /v1/users/:userId/devices/:id`.

### Notifications natives
`POST /v1/push/devices` `{ "deviceId", "expoPushToken", "locale": "fr|ar" }` (staff) · `DELETE /v1/push/devices/:deviceId`
- Les événements équipe existants (`STAFF_EVENTS`, préférences `push_prefs`) sont aussi envoyés aux jetons Expo
  (API Expo Push, par lots de 100, reçus vérifiés, jetons `DeviceNotRegistered` supprimés).
- `data` de chaque notification : `{ "type": "<événement>", "url": "fmtagence://<route>" }`
  Routes : `dossier/<id>`, `prospect/<id>`, `messages/<conversationId>`, `approvals`, `departures/<packageId>`,
  `trips/<packageId>/<from>` (incident en voyage), `today`.
- Historique : `GET /v1/push/inbox?cursor=` → `{ items: [{ id, type, title, body, url, createdAt, readAt }], nextCursor }`,
  `POST /v1/push/inbox/read` `{ ids: [] | "all" }`.

### Aujourd'hui
`GET /v1/mobile/today?scope=agency|me` (agent/accounting : `me` forcé pour l'argent de l'agence)
```json
{ "generatedAt": "…", "scope": "agency",
  "kpis": { "collectedMonth": 412600, "collectedToday": 18400, "monthTarget": 600000, "deltaPrevMonthPct": 12,
            "newProspects": 5, "newReservations": 3, "seatsSoldMonth": 64 },
  "mine": { "objective": 224000, "achieved": 188400 },
  "todo": [ { "kind": "new_reservations", "count": 3, "label": "3 réservations et 5 prospects", "target": { "screen": "dossiers", "params": { "stage": "new" } } },
            { "kind": "overdue_payments", "count": 2, "amount": 13900, "target": { "screen": "dossiers", "params": { "filter": "overdue" } } },
            { "kind": "agent_replies", "count": 4, "target": { "screen": "approvals" } },
            { "kind": "missing_passports", "count": 3, "target": { "screen": "departure", "params": { "packageId": "…" } } },
            { "kind": "posts_to_approve", "count": 1, "target": { "screen": "approvals", "params": { "tab": "posts" } } } ],
  "departures": [ { "packageId", "title", "from": "2026-11-25", "to", "sold": 41, "capacity": 45, "missingPassports": 3, "unpaidBalances": 2, "daysLeft": 8, "guaranteed": false } ] }
```
- Pour `agent` : `kpis.collectedMonth/monthTarget/deltaPrevMonthPct` = `null` (jamais l'argent de l'agence) ; `mine` rempli.
- Un seul appel, cible < 300 ms ; cache serveur 30 s par (rôle, utilisateur).

### Dossiers et pipeline
Étapes (calculées serveur, fonction pure testée `api/src/mobile/stage.ts`) :
`prospect → quote → reserved → confirmed → paid → travelling → completed`, plus `cancelled`, `lost`.
- prospect : client/lead sans réservation ; quote : devis envoyé ; reserved : réservation `pending` ;
  confirmed : `confirmed` avec reste à payer ; paid : soldé avant départ ; travelling : aujourd'hui ∈ [travelStart, travelEnd] ;
  completed : après travelEnd ou statut `completed` ; cancelled ; lost (prospect marqué perdu).

`GET /v1/mobile/pipeline/counts?mine=0|1` → `{ "prospect": 5, "quote": 4, "reserved": 3, "confirmed": 12, "paid": 31, "travelling": 6, "completed": 67, "cancelled": 2, "lost": 9 }`

`GET /v1/mobile/dossiers?stage=&filter=new|overdue|mine&q=&cursor=&limit=30`
→ `{ "items": [DossierSummary], "nextCursor": "…|null" }`
```json
DossierSummary = { "id", "kind": "reservation|prospect", "ref": "FMT-20261117-K4PZ|null", "clientName", "phone": "+2126…|null",
  "title": "Istanbul 8J/7N", "dateFrom": "2026-12-05|null", "pax": 2, "total": 13980, "paid": 4000, "stage": "reserved",
  "status": "pending", "isNew": true, "overdue": false, "assignedTo": "userId|null", "source": "site|chat|whatsapp|quote|manual", "updatedAt" }
```
Tri : nouveaux d'abord, puis `updatedAt` décroissant. Pagination par curseur opaque.

`GET /v1/mobile/dossiers/:id` (réservation) →
```json
{ "summary": DossierSummary,
  "reservation": { "packageId", "packageTitle", "category", "hotels", "dateFrom", "dateTo", "travelStart", "travelEnd", "totalPax", "participants", "supplements", "status", "priceVerified", "assignedTo", "validation": { "sentAt", "openedAt", "validatedAt", "cgvAcceptedAt" } },
  "finance": <réponse de GET /v1/reservations/:id/finance>,
  "travelers": [ { "id", "fullName", "type": "adult|child", "passport": { "masked": "VX•••••42|null", "expiry": "2031-03-01|null", "valid": true, "reason": null } } ],
  "documents": { "expected": 8, "received": 5 },
  "timeline": [ { "stage": "prospect", "at": "…" } ],
  "activity": [ { "at", "who", "message" } ] }
```
Prospect : `GET /v1/mobile/prospects/:id` → `{ id, name, phone, email, source, request: { destination, dates, pax, budget, message }, createdAt, isNew, assignedTo, notes: [], suggestions: [ { packageId, title, nextDeparture, fromPrice } ] }`.
`POST /v1/mobile/prospects` (création manuelle) · `PATCH /v1/mobile/prospects/:id` (`assignedTo`, `notes`, `lost: { reason }`, `callbackAt`).
Ouverture : `POST /v1/reservations/:id/opened` (existant) et `POST /v1/mobile/prospects/:id/opened`.

### Encaissement (idempotent)
`POST /v1/reservations/:id/payments` — en-tête obligatoire `X-Idempotency-Key: <clientRef uuid v4>`
```json
{ "amount": 9980, "method": "cash|transfer|card|cheque", "date": "2026-11-17", "receiptFileId": "…|null", "note": "", "confirmOverpay": false }
```
- 201 → `{ "payment": { "id", "amount", "method", "date", "by", "clientRef" }, "finance": <finance à jour> }`.
- Même clé rejouée → 200 avec le même paiement (aucun doublon, même sur deux pods : contrainte unique).
- Montant > reste dû sans `confirmOverpay` → 409 `{ type: "overpay", remaining }`.
- Virement au-delà de `agency.transferReceiptRequiredAbove` sans `receiptFileId` → 400.
- Effets : `payments` du dossier, audit, événement push `payment_recorded`, reçu (e-mail / WhatsApp selon consentement), facture si soldé (logique existante).
Photo : `POST /v1/storage/files` (existant, multipart) → `{ id }`, JPEG ≤ 1600 px sans EXIF.

### Départs
`GET /v1/departures/upcoming?days=60&limit=20` (existant) + `GET /v1/mobile/departures/:packageId/:from` →
`{ title, from, to, sold, capacity, closed, guaranteed, travelers: [ { dossierId, name, passportOk, balanceDue } ], missingPassports, unpaidBalances }`.
`POST /v1/mobile/departures/:packageId/:from/close` `{ closed: true|false }` (admin).

### Recherche
`GET /v1/search?q=` (staff, ≥ 2 caractères) → `{ "clients": [ { id, name, phone } ], "dossiers": [DossierSummary], "packages": [ { id, title } ] }`.
Numéros normalisés en E.164 (`06…`, `6…`, `+2126…`, `002126…` → `+2126…`).

### Réglages agence ajoutés (`api/src/agency/agency.ts`, édités sur le web)
`discountCeilingPercent: { agent: 5, accounting: 0 }`, `cancellationRequiresAdmin: true`,
`transferReceiptRequiredAbove: 5000`, `monthlyTargets: { agency: number|null, users: { [userId]: number } }`.

## Lot 2

- Devis : `POST /v1/quotes` `{ prospectId?, packageId, departureFrom, category?, hotels, rooms, children }` →
  `{ id, total, lines: [ { label, quantity, unit, amount } ], pdfUrl, bookingUrl }` (prix serveur : `computeServerPrice` / `omraServerPrice`).
  `POST /v1/quotes/:id/send` `{ channel: "whatsapp|email" }`.
- Modifier : `POST /v1/reservations/:id/change` `{ dryRun: true|false, dateFrom?, category?, hotels?, participants? }` →
  `{ before: { total }, after: { total, lines }, delta, requiresClientValidation: true }`.
- Annuler : `POST /v1/reservations/:id/cancel` `{ dryRun, reason, settlement: "refund|credit|partial", refundAmount? }` →
  `{ feePercent, fee, paid, refundable, settlement, creditExpiresAt }` ; agent + `cancellationRequiresAdmin` → crée une demande (`approvals`).
- Remise : `POST /v1/reservations/:id/discount` `{ amount? , percent?, reason }` → appliquée si ≤ plafond du rôle, sinon demande.
- Validations : `GET /v1/mobile/approvals?tab=replies|posts|campaigns|requests` (agrège réponses de l'agent `chat-admin`, posts réseaux, campagnes push, demandes de remise / annulation) ;
  `POST /v1/mobile/approvals/:kind/:id` `{ decision: "approve|reject|edit", text? }`.
- Documents : `GET /v1/mobile/dossiers/:id/documents` →
  `[ { key, family: "agency|client|trip", label, status: "expected|received|sent", fileId?, type?, at? } ]` ;
  `POST /v1/mobile/dossiers/:id/documents` `{ key, fileId }` ; `POST /v1/reservations/:id/send-documents` (existant, « carnet »).
- Voyageurs : `PUT /v1/mobile/dossiers/:id/travelers/:travelerId` (champs passeport) ;
  `POST /v1/mobile/travelers/:dossierId/:travelerId/reveal` → numéro complet + audit `passport_viewed` ;
  `POST /v1/mobile/travelers/:dossierId/:travelerId/request` → lien sécurisé vers l'espace client.
- Validation client : `POST /v1/reservations/:id/validate` (existant) ; relance `POST /v1/mobile/dossiers/:id/validation/remind` `{ channel }`.
- Clients : `GET /v1/mobile/clients/:id` (dossiers, paiements, conversations, consentements) ;
  `DELETE /v1/mobile/clients/:id/consents/:kind` (retrait journalisé, appliqué aux envois).
- Messages : routes existantes `/v1/chat-admin/*`.
- Pilotage : `GET /v1/mobile/kpis?period=week|month|year` ; analytics : `/v1/analytics/summary` (existant).

## Implémentation des lots 1 et 2 (API, branche feat/mobile-api) — précisions et écarts

Écarts minimes au contrat ci-dessus, à suivre par l'app :

- **Erreurs** : pour l'app (jeton porteur ou `X-Fmt-Client: mobile`) : `{ statusCode, message, type, code, …détails }`.
  `type` = catégorie (`session_expired`, `session_revoked`, `unauthorized`, `forbidden`,
  `validation`, `not_found`, `rate_limited`, `server_error`) ; pour un **409**, `type` = la raison
  précise (`overpay`, `stale`, `departure_full`…, `conflict` par défaut). `code` = raison précise.
  Dépassement du reste dû : `409 { type: "overpay", code: "overpay", remaining }`. Codes utiles : `idempotency_key_required`, `idempotency_conflict`, `receipt_required`,
  `reservation_cancelled`, `passport_expiry`, `price_unverified`, `departure_full`,
  `departure_closed`, `request_pending`, `stale`, `wa_window_closed`, `reason_required`.
  Le site et le dashboard gardent leur format.
- **Aujourd'hui** : la comptable voit les encaissements (`collectedMonth`, `collectedToday`,
  `deltaPrevMonthPct`) mais pas `monthTarget` (matrice des rôles : « Encaissements, retards ») ; le
  conseiller ne voit jamais l'argent de l'agence (`null`). Portée : gérant au choix (défaut
  `agency`), conseiller `me` forcé (ses dossiers + nouveaux non attribués), comptable `agency`.
  `todo` ne contient que les éléments non nuls ; `new_reservations` porte aussi `reservations` et
  `prospects`, cible `{ screen: "dossiers", params: { filter: "new" } }` ; nouveau type
  `requests_to_approve` (gérant) ; `missing_passports.target.params` contient `packageId` et `from`
  (AAAA-MM-JJ). Ajout `settings: { transferReceiptRequiredAbove, discountCeilingPercent (rôle de
  l'appelant ; null = gérant, sans plafond), monthlyTarget (objectif du membre ou null) }` : l'app
  peut exiger la photo du reçu avant l'envoi (le 400 du serveur reste la garantie). Les requêtes partent en parallèle (index des dossiers,
  catalogue, compteurs à valider), cache 30 s par membre.
- **Dossiers** : `stage=new` est accepté comme alias de `filter=new` (cible de « À traiter »).
  Fiche dossier : `reservation.participants` = nombre de voyageurs saisis (détail masqué dans
  `travelers`) ; `finance` sans `costs` ni `margin` pour un conseiller ; `finance.payments =
  [{ id, amount, method, date, by, clientRef, receiptFileId }]` (onglet Paiements, aussi dans la
  réponse de l'encaissement). `source` vaut `manual`
  pour un dossier saisi sans compte client.
- **Prospect** : fiche `clients` ; `notes` = `[{ at, source, author, text }]` ; PATCH `notes` (texte
  ajouté), `lost: { reason: prix|dates|concurrence|sans_reponse|autre, note? } | null`,
  `callbackAt`, `assignedTo` (un conseiller ne peut attribuer qu'à lui-même). Réponse avec
  `quotes`, `lost`, `callbackAt`. Création : `{ name, phone|email, destination?, dates?, pax?,
  budget?, message? }` ; un client déjà connu (même téléphone ou email) est complété (`existing: true`).
- **Encaissement** : clé `X-Idempotency-Key` de 8 à 80 caractères `[A-Za-z0-9_-]` ; le chèque
  est rangé `check` comme dans le dashboard (renvoyé `cheque`) ; réponse + `receipt`
  (`whatsapp` | `email` | null) et `replayed`. Le seuil du virement est strict (« au-delà de »).
- **Départs** : `:from` = date AAAA-MM-JJ (`today.departures[].from`, `start` de
  `/v1/departures/upcoming`) ; JJ/MM toléré (prochaine occurrence). Réponse + `daysLeft`,
  `remaining`, `inCatalogue` ; `balanceDue` porté par le premier voyageur de chaque dossier.
- **Notifications** : `data.url` est toujours présent (`fmtagence://today` par défaut).
  `POST /v1/push/devices` exige que `deviceId` soit celui de la session ;
  `id` des éléments de l'historique = chaîne. Nouvel événement `approval_requested` (gérant).
  Jeton d'accès Expo facultatif : variable `EXPO_ACCESS_TOKEN`.
- **Devis** : `hotels` = ids ou index des hôtels de la formule (ou lignes `{ hotelId, rooms }`),
  `rooms: [{ type: "double"|"triple"|"single" (Omra : "quad"…), qty }]`, `children` (2–5 ans /
  tarif enfant Omra), `pax` pour un voyage au prix par personne ; Omra : `hotels` = id de la
  formule, `departureFrom` ISO. `pdfUrl` = lien signé valable 30 jours (aussi envoyé au client) ;
  `bookingUrl` = `/reserver/:id?depart=&formule=&hotel=&adults=&quote=` (Omra : page Omra sans
  pré-remplissage). La réservation créée depuis ce lien garde `quoteId`. `GET /v1/quotes/:id` ajouté.
  Envoi : `{ channel, phone?, email? }` ; WhatsApp seulement dans la fenêtre de 24 h (sinon 409
  `wa_window_closed` : modèle depuis Messages, ou email).
- **Modifier** : accepte aussi `rooms`, `children` ; réponse + `finance` une fois appliquée ;
  conseiller ou gérant (la comptable peut seulement voir l'aperçu).
- **Annuler** : palier = premier palier du barème (package, sinon agence) tel que jours restants ≥ N
  (« à partir de N jours ») ; départ passé : 100 %. Réponse + `daysBefore`, `refundAmount`,
  `creditAmount`, `applied`, `request`. Remboursement noté `refundStatus: "to_pay"` (exécution
  par la comptabilité : lot 4).
- **Remise** : plafond appliqué au cumul des remises du dossier (% du prix avant remises) ;
  comptable à plafond 0 → 403 ; conseiller → toujours une demande au-delà. Ligne « Remise — motif »
  sur facture et devis.
- **Validations** : `GET /v1/mobile/approvals?tab=` → `{ tab, tabs, counts, items }` ; `kind` de la
  décision : `reply`, `post`, `campaign`, `request`. `edit` seulement pour les réponses de
  l'assistant ; refuser un post exige `text` (motif) ; refuser une campagne l'annule.
- **Documents** : clés `passport:<voyageur>`, `visa:<voyageur>`, `receipt:<paiement>`, `tickets`,
  `voucher`, `insurance`, `photo`, `other` (suffixe facultatif) ; `type` = PDF de
  `GET /v1/reservations/:id/documents/:type`.
- **Photo (reçu, passeport)** : `POST /v1/storage/files` multipart, champ `file` (JPEG/PNG/WebP/PDF,
  20 Mo au plus ; l'app envoie un JPEG ≤ 1600 px sans EXIF), champs facultatifs `purpose`
  (`payment_receipt` | `passport` | `document` | `vaccine` | `expense_receipt` | `photo` | `visa` :
  bucket **privé**, `url: null`, lecture par lien signé de 10 min `GET /v1/files/:id/url`, voir
  API_CONTRACT_LOT3-4.md) et `reservationId` (accepté, non utilisé). Ouvert à toute l'équipe
  (comptabilité comprise). Réponse `{ id, … }` (l'ancien format Appwrite `$id` reste présent).
- **Voyageurs** : `travelerId` = `id` du voyageur, sinon son index ; PUT sur l'index suivant =
  ajout. Passeport en clair : gérant et conseillers. Lien de demande : `{ channel?: whatsapp|email }`
  (sans canal : lien à partager) ; WhatsApp = modèle « passeports à compléter » selon l'accord.
  Relance de validation : `email` par défaut (fiche + facture + CGV), `whatsapp` dans la fenêtre de 24 h.
- **Clients** : `:id` = fiche `clients`. Consentements `whatsapp_utility`, `whatsapp_marketing`,
  `email_marketing` (alias `email`). Le retrait est appliqué immédiatement (contrôle d'envoi
  WhatsApp existant, relance « réservation abandonnée » par email refusée).
- **Pilotage** : `{ period, from, to, role, scope, mine | agency + treasury + team | treasury }`.
- **Réglages agence** : édités dans Paramètres → Agence → « Application mobile » ; jamais renvoyés
  au site public.

### Données de test E2E (recette uniquement)
`api/src/cli/seed-e2e.ts` (compilé dans `dist/cli/seed-e2e.js`). Refus si `NODE_ENV=production`,
si l'hôte ou la base ressemble à la production (`postgres.followmetravel.svc…`, « prod »), ou sans
`E2E_SEED=1`. Tout est préfixé `[TEST]` (ids `test-…`, emails `@test.followmetravel.ma`).
- `E2E_SEED=1 E2E_PASSWORD=… DATABASE_URL=… node dist/cli/seed-e2e.js seed` — idempotent :
  comptes `e2e-admin@`, `e2e-agent@`, `e2e-compta@`, `e2e-client@test.followmetravel.ma` (mot de
  passe `E2E_PASSWORD`), 3 voyages avec un départ (J+10, J+25, J+50), 1 programme Omra (J+40),
  8 réservations et 3 prospects couvrant toutes les étapes (nouveau, retard, soldé, en voyage,
  terminé, annulé, devis envoyé, perdu). Rejoué, il remet ces données dans leur état de départ.
- `… seed-e2e.js create-reservation` — réservation passée par le service du site (notifications de
  l'équipe, emails) ; seule sortie standard : l'id créé (`SEED_CMD` de Maestro, E-03 / E-20).
- `… seed-e2e.js purge` — supprime tout ce qui est `[TEST]` (dossiers, prospects, voyages,
  comptes, encaissements, demandes, devis, journal associé).

## Lots 3 et 4 (à détailler avant développement)
Omra (étapes pèlerin, groupe), en voyage (incidents, message groupé), catalogue léger, liste des chambres,
caisse et dépenses, export comptable, rentabilité (coûts par départ), équipe.

## Alignement avec l'app (branche feat/mobile-gaps, numéros de mobile/README.md « différences restantes »)

1. **Validations** : chaque réponse de l'assistant (`tab=replies`) porte
   `incoming: { text, channel: "whatsapp" | "web", at } | null` — le dernier message du client avant la
   suggestion (texte, ou transcription d'un audio).
3. **Fiche dossier** : `clientId` (fiche `clients` du même email, sinon du même téléphone ; null si aucune)
   → `GET /v1/mobile/clients/:clientId`.
4. **Pilotage** (`GET /v1/mobile/kpis`) : en plus des blocs existants, `series: [{ date, revenue, collected,
   newDossiers, reservations }]` (un point par jour de la période ; `collected` hors règlements par avoir),
   `sources: [{ source: site|chat|whatsapp|quote|manual, dossiers, reservations, revenue }]` (réservations
   non annulées et prospects de la période), `previous: { from, to, reservations, sales, seats, cancelled,
   collected, avgBasket }` (période précédente de même durée) et `variation: { sales, collected,
   reservations, seats }` (en %, null si la période précédente est à zéro). Conseiller : sur ses seuls dossiers.
5. **Messages** : l'inbox de l'équipe est bien `/v1/conversations` (liste, détail, réponse, modèle,
   prise en main) — admin et conseillers, la comptabilité n'y a pas accès. `/v1/chat-admin/overview`
   reste lisible par l'admin et les conseillers (modèles WhatsApp pour l'envoi hors fenêtre de 24 h) ;
   les autres routes `/v1/chat-admin/*` sont des réglages du dashboard (admin).
6. **Journal des passeports** : `GET /v1/mobile/audit/passports?userId=&limit=` (≤ 100) →
   `{ total, entries: [{ id, at, userId, userName, collection, documentId, action, changes, message }] }` :
   conseiller et comptable : leurs propres affichages ; gérant : tous, ou ceux de `userId`.
   (`/v1/audit` accepte aussi `action=`, mais reste réservé à l'admin hors historique d'un dossier.)
7. **Confirmer** : `POST /v1/mobile/dossiers/:id/confirm` (équipe) → `{ id, status: "confirmed", confirmedAt,
   finance }` ; seulement depuis `pending` (409 `already_confirmed` / `not_confirmable`). Mêmes suites que le
   dashboard : journal (frise des étapes), notifications, email « réservation confirmée » et WhatsApp
   équivalent selon l'accord du client. Ne plus passer par le PATCH générique.
8. **Remise** : `POST /v1/reservations/:id/discount { dryRun: true, amount? | percent? }` (motif facultatif) →
   `{ dryRun: true, applied: false, amount, percent, cumulativePercent, ceiling (null = gérant, sans plafond),
   action: "apply" | "request" | "forbidden", requiresApproval, totalAfter }` ; rien n'est écrit.
9. **Annulation** (dryRun et application) : en plus, `tiers: [{ daysBefore, feePercent }]` (grille appliquée,
   du plus tôt au plus tard), `appliedTier: { daysBefore, feePercent } | null`, `policySource: "package" | "agency"` ;
   remboursement et avoir calculés : `refundAmount`, `creditAmount`, `creditExpiresAt`.
10. **Voyage en cours** : `travelers` reste un nombre. Appel du matin :
    `GET /v1/mobile/trips/:packageId/:from/travelers` → `[{ dossierId, travelerId, name, phone }]` ;
    `POST …/roll-calls { absent: ["<dossierId>:<travelerId>"] }`.
11. **Liens et signalements** : push `trip_incident` → `data.url = fmtagence://trips/<packageId>/<from>` ;
    fiche dossier : `omraAlert: { kind: "visa_refused", travelerId, at, by } | null`.
13. **Étapes Omra** : `PATCH /v1/mobile/dossiers/:id/travelers/:travelerId/omra { step, status, fileId? }` —
    `fileId` (vaccin, photo ou visa) doit être un fichier du bucket privé (envoyé avec `purpose` `vaccine`,
    `photo` ou `visa`), sinon 400 `file_not_private` ; il est renvoyé dans `steps.<étape>.fileId` (réponse et
    liste des pèlerins). Lecture : `GET /v1/files/:id/url`.
14. **Signature** : préférence `messageSignature` des préférences du compte — `PATCH /v1/account/prefs
    { prefs: { …, messageSignature } }` remplace l'objet entier (fusion côté app), `GET /v1/account/prefs` la relit ;
    fonctionne avec le jeton porteur. L'API ne l'ajoute pas aux messages : c'est l'app qui l'ajoute au texte.

## Pré-réservations du site dans l'app (branche feat/booking-mobile)

Parcours de réservation : `docs/parcours-reservation.md` (§6 étapes, §9 côté équipe, §10 contrat).
Les dossiers créés avant ce parcours (sans `bookingFlow`) ne changent pas : leurs résumés n'ont
pas de bloc `booking` et leur fiche porte `booking: null`. L'étape du pipeline reste `reserved`.

- **Résumé** (`DossierSummary`, listes et recherche) : champ facultatif, présent seulement pour une
  pré-réservation :
  ```json
  "booking": { "step": "review|offer|payment|payment_review|null", "receivedAt": "…",
               "dueAt": "…|null", "reviewOverdue": false, "proofsToCheck": 0,
               "cancelReason": "offer_expired|payment_expired|declined|client_cancelled|null" }
  ```
  `step` = étape en cours (dossier `pending`), `null` une fois confirmé ou annulé. `dueAt` =
  échéance suivie : `reviewDueAt` (alerte équipe) à l'étude, `offer.acceptBy` en offre,
  `paymentDueAt` en attente d'acompte, `null` en « paiement à vérifier » (pas d'expiration).
- **File « Pré-réservations »** : `GET /v1/mobile/dossiers?filter=prereservation` → dossiers dont
  `booking.step` n'est pas nul, triés : à étudier (les plus anciens d'abord), reçus à vérifier
  (plus anciens d'abord), puis offres et acomptes (échéance la plus proche d'abord). Curseur
  propre à ce tri (ne pas le réutiliser sur une autre liste).
- **Aujourd'hui** : ligne `todo` `{ kind: "prereservations", count, review, overdue, proofs,
  oldestAt, label, target: { screen: "dossiers", params: { filter: "prereservation" } } }`
  (`count = review + proofs` ; `overdue` = à étudier au-delà du délai d'alerte). Conseiller : les
  siennes et celles que personne n'a prises ; comptable : les reçus seulement (`review = 0`).
  `settings` ajoute `offerAcceptHours`, `paymentDelayHours`, `reviewAlertHours` (heures
  d'ouverture, réglages de l'agence).
- **Fiche** (`GET /v1/mobile/dossiers/:id`) : `booking` = le résumé ci-dessus, plus
  ```json
  { "status": "pending", "kind": "trip|omra", "reviewDueAt": "…",
    "request": { "hotelId", "hotelName", "formula", "rooms": [ { "type", "qty" } | { "type", "gender", "count" } ],
                 "total", "onRequest", "party": { "adults" | "men", "women", "children": [ { "age", "band" } ], "infants", "total" },
                 "places": [ { "type", "gender", "count" } ] | null, "wholeRoom",
                 "supplements": [ { "label", "persons", "pricePerPerson", "total" } ], "departureSupplement", "notes" },
    "offer": { "version", "alternative", "sentAt", "acceptBy", "payHours", "supplierOptionUntil", "note",
               "hotelName", "rooms", "total", "changes": [], "acceptedVersion", "acceptedAt" } | null,
    "paymentDueAt": "…|null", "deposit": 6390,
    "paymentProofs": [ { "id", "at", "amount", "method", "status": "pending|rejected|accepted", "reason",
                         "fileId", "fileUrl": "/v1/files/<fileId>/url?dossierId=<id>" } ],
    "cancellation": { "reason", "at", "note" } | null,
    "resend": [ "offer_sent", … ],
    "defaults": { "acceptHours": 2, "payHours": 28, "reviewAlertHours": 2 } }
  ```
  `request` = ce que le client a demandé (inchangé par une alternative). `fileUrl` : GET équipe →
  lien signé de 10 minutes, journalisé `file_viewed` (même mécanisme que les passeports et reçus).
  `resend` : messages renvoyables maintenant, le plus utile d'abord. `cancellation.note` : motif du
  refus (agence) ou de l'annulation (client).
- **Actions** (routes existantes, jeton porteur de l'app accepté comme la session du dashboard,
  `X-Fmt-Client` exigé) :
  - `POST /v1/reservations/:id/offer` `{ total?, rooms?, hotelId?, acceptHours?, payHours?, supplierOptionUntil?, note? }`
    (gérant, conseiller ; étape `review`) → `{ offer, step: "offer" }` ;
  - `POST /v1/reservations/:id/decline` `{ reason }` (gérant, conseiller ; `review` ou `offer`) → `{ status: "cancelled", cancellation }` ;
  - `POST /v1/reservations/:id/payment-proofs/:proofId/reject` `{ reason, payHours? }` (équipe) → `{ step: "payment", paymentDueAt }` ;
  - `POST /v1/reservations/:id/resend` `{ trigger }` (gérant, conseiller) → `{ sent, … }` ;
  - valider un reçu = enregistrer le paiement (`POST /v1/reservations/:id/payments`, `receiptFileId`
    = `fileId` du reçu) : l'acompte atteint confirme le dossier (tâche de fond, chaque minute).
  Erreurs 409 : `invalid_step` (le dossier a changé d'étape), `offer_changed`, `offer_expired`,
  `payment_expired`, `trigger_not_applicable`, `room_unavailable` ; 400 `validation` (motif
  manquant, délai hors 0–720 h). Après chaque action, l'index des dossiers et « Aujourd'hui »
  repartent de la base.

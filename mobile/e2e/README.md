# E2E Maestro — Follow Me Agence (lots 1 à 4)

Parcours de bout en bout de la spec §10, joués sur un **build de recette** (EAS `preview`)
contre l'**API de pré-production** remplie de données préfixées `[TEST]`. Jamais contre la
production : `run.sh` et les scripts refusent `api-followmetravel.oneiro-lego.com`.

| Flux | Scénario | Rôle |
| --- | --- | --- |
| `E-01-connexion-face-id.yaml` | Connexion, activation Face ID, relance déverrouillée par Face ID | conseiller |
| `E-02-revocation-a-distance.yaml` | Révocation de l'appareil (seconde session) → déconnexion, données effacées | gérant |
| `E-03-nouvelle-reservation-ouverte.yaml` | Nouvelle réservation → orange → ouverte → plus orange pour un collègue | gérant + conseiller |
| `E-04-recherche-telephone.yaml` | Recherche « 06… » puis « +212 … » → client → dossier | conseiller |
| `E-08-encaisser-hors-ligne.yaml` | Encaisser en mode avion → file → réseau instable → un seul paiement | conseiller |
| `E-20-notification-ouvre-fiche.yaml` | Lien de la notification « nouvelle réservation » → fiche ; idem depuis le centre | gérant |
| `E-21-mode-avion-onglets.yaml` | Mode avion sur chaque onglet → bandeau, aucun crash | tous |
| `E-22-arabe-rtl-sombre.yaml` | E-03, E-08, E-20 en arabe (RTL) et en thème sombre | gérant |
| `E-05-prospect-devis-whatsapp.yaml` | Prospect → devis (prix serveur) → envoi WhatsApp / e-mail → lien de réservation pré-rempli | conseiller |
| `E-06-scanner-passeport.yaml` | Scanner un passeport → voyageur complet → contrôle de validité | conseiller |
| `E-07-envoyer-carnet.yaml` | Envoyer le carnet de voyage (un seul lien) | conseiller |
| `E-10-modifier-date.yaml` | Modifier la date → aperçu de l'écart → enregistrer → fiche à valider | conseiller |
| `E-11-annulation-avoir.yaml` | Annulation à J-20 → frais du palier → avoir | gérant |
| `E-12-remise-hors-plafond.yaml` | Remise hors plafond → demande → validation par le gérant | conseiller + gérant |
| `E-16-reponse-agent.yaml` | Réponse de l'assistant → modifier → envoyer | conseiller |
| `E-17-mes-chiffres-sans-rentabilite.yaml` | « Mes chiffres » visibles, rentabilité / pilotage / analytics refusés même par lien | conseiller |
| `E-19-retrait-consentement.yaml` | Retirer l'accord « offres WhatsApp » → plus de modèle marketing proposé | conseiller |
| `E-09-caisse-cloture.yaml` | Caisse : paiements + dépense → clôture avec le compté → totaux et écart (API) → réouverture motivée | comptable + gérant |
| `E-13-fermer-ventes.yaml` | Fermer les ventes d'un départ → plus réservable (catalogue de l'API) → rouvrir | gérant |
| `E-14-visa-refuse.yaml` | Visa Omra refusé → alerte « Visa Omra refusé » du gérant liée au dossier → retour à « à faire » | conseiller (+ boîte du gérant) |
| `E-15-incident-message-groupe.yaml` | Groupe en voyage : incident → message groupé (aperçu, envoi) → incident au journal (API) | gérant |
| `E-18-depublier-voyage.yaml` | Dépublier depuis le catalogue léger → absent du site public (lecture anonyme) → republier | gérant |

Sous-flux : `flows/fresh-start.yaml` (état propre), `flows/login.yaml` (connexion).
Scripts Maestro (JavaScript, `http.*`) : `scripts/*.js`.

## Sélecteurs

Uniquement des `testID` au format `écran.élément.action` (`dossier.footer.encaisser`,
`collect.submit.save`, `dock.tab.Dossiers`…), jamais des textes : les mêmes flux tournent en
français et en arabe. Seules les données `[TEST]` sont parfois visées par leur texte (E-20).
Les identifiants dynamiques (`dossiers.row.<id>`, `search.client.<id>`) viennent du jeu de données.

## Pré-requis

1. Maestro ≥ 1.39 (`curl -Ls "https://get.maestro.mobile.dev" | bash`).
2. Un build `preview` installé sur l'émulateur Android (ou un build simulateur iOS), pointé
   sur la recette `https://api-recette-followmetravel.oneiro-lego.com` par
   `EXPO_PUBLIC_API_URL` (lue au moment du build) :
   - EAS : `eas env:create --environment preview --name EXPO_PUBLIC_API_URL --value
     https://api-recette-followmetravel.oneiro-lego.com --visibility plaintext`, puis
     `eas build --profile preview --platform android` et `adb install -r <apk>` ;
   - sans EAS (émulateur démarré, `adb devices`) : `export
     EXPO_PUBLIC_API_URL=https://api-recette-followmetravel.oneiro-lego.com`, puis
     `npx expo export --clear --platform android --output-dir dist-check/android` (vide le cache
     Metro : sans cela un paquet en cache garde l'ancienne URL) et
     `npx expo run:android --variant release`.
3. Biométrie enregistrée : simulateur iOS « Features › Face ID › Enrolled », ou empreinte
   enregistrée dans les réglages de l'émulateur Android. `run.sh` envoie la correspondance
   (`simctl … fingerTouch.match` / `adb -e emu finger touch 1`) pendant E-01.
4. Mode avion : `setAirplaneMode` pilote Android. Sur simulateur iOS, couper le réseau de l'hôte
   (Network Link Conditioner « 100% Loss ») pendant E-08 / E-21.
5. Le jeu de recette (spec §9), CLI de l'API `api/src/cli/seed-e2e.ts`, lancée dans le pod de
   recette (refusée en production ; `E2E_SEED` et `E2E_SCHEMA` y sont définis) :
   ```bash
   kubectl -n followmetravel exec deploy/api-recette -- env NODE_ENV=recette node dist/cli/seed-e2e.js seed
   kubectl -n followmetravel exec deploy/api-recette -- env NODE_ENV=recette node dist/cli/seed-e2e.js purge
   ```
   `seed` (idempotent : rejoué, il remet l'état de départ) crée les comptes
   `e2e-admin@`, `e2e-agent@`, `e2e-compta@`, `e2e-client@test.followmetravel.ma` (mot de passe
   `E2E_PASSWORD` du pod), 3 voyages, 1 programme Omra, 8 dossiers `test-res-01…08` et
   3 prospects `test-cl-1…3`. `create-reservation` (réservation passée par le service du site ;
   seule sortie : l'id) est appelée par `run.sh` pour E-03 et E-20 (`SEED_CMD`).

## Variables

`run.sh` a des valeurs par défaut pour la recette et le seed ; toutes se surchargent par
l'environnement. Un flux dont une donnée manque est **ignoré et nommé** (jamais lancé à moitié
configuré).

| Variable | Défaut | Usage |
| --- | --- | --- |
| `API_URL` | `https://api-recette-followmetravel.oneiro-lego.com` (production refusée) | scripts |
| `E2E_PASSWORD` | — (obligatoire, sauf `*_PASSWORD` fournis) | les trois comptes |
| `ADMIN_EMAIL` / `AGENT_EMAIL` / `ACCOUNTING_EMAIL` | `e2e-admin@` / `e2e-agent@` / `e2e-compta@test.followmetravel.ma` | tous |
| `ADMIN_PASSWORD` / `AGENT_PASSWORD` / `ACCOUNTING_PASSWORD` | `E2E_PASSWORD` | tous |
| `TEST_DOSSIER_ID` | `test-res-02` (Bali, confirmé, reste dû, conseillère) | E-04, E-06, E-07, E-08, E-10, E-12 |
| `TEST_TRAVELER_ID` | `1` (voyageur sans passeport de `test-res-02`) | E-06 |
| `TEST_CLIENT_PHONE_LOCAL` / `_INTL` | `0600000002` / `+212 600 000 002` | E-04 |
| `TEST_PROSPECT_ID` | `test-cl-2` (devis `test-quote-1` envoyé) | E-05 |
| `TEST_OMRA_ID` | `test-pkg-omra` | E-14 |
| `TEST_PILGRIM_DOSSIER_ID` / `TEST_PILGRIM_TRAVELER_ID` | `test-res-08` / `0` | E-14 |
| `TEST_CLOSE_PACKAGE_ID` | `test-pkg-bali` | E-13 |
| `TEST_CATALOGUE_ID` | `test-pkg-marrakech` | E-18 |
| `SEED_CMD` | `kubectl -n followmetravel exec deploy/api-recette -- env NODE_ENV=recette node dist/cli/seed-e2e.js create-reservation` | E-03, E-20 |
| `NEW_RESERVATION_E03` / `_E20` | créées par `SEED_CMD` | E-03, E-20 |
| `TEST_CLIENT_ID` | — (fiche client du dossier, `clientId` de `GET /v1/mobile/dossiers/test-res-02`) | E-04, E-19 |
| `TEST_OTHER_DEPARTURE` | — (autre départ ouvert du voyage, JJ/MM) | E-10 |
| `TEST_CANCEL_DOSSIER_ID` | — (dossier `[TEST]` au départ à J+20) | E-11 |
| `TEST_CONVERSATION_ID` / `TEST_MARKETING_TEMPLATE` | — (conversation hors fenêtre, modèle MARKETING approuvé) | E-19 |

Le seed ne crée pas de conversation, ni de dossier à J+20, ni de second départ : E-04, E-10,
E-11 et E-19 sont ignorés tant que ces variables ne sont pas fournies.

E-15 prend le groupe `[TEST]` en voyage aujourd'hui (`GET /v1/mobile/trips/active`, seed
`test-res-05`) et suppose un modèle WhatsApp UTILITY approuvé sur la recette (sans WhatsApp
configuré, l'envoi renvoie `queued: 0` et le flux passe : le contrôle porte sur l'incident).

## Lancer (émulateur Android, build preview installé)

```bash
cd mobile
adb devices                                            # l'émulateur est listé
kubectl -n followmetravel exec deploy/api-recette -- env NODE_ENV=recette node dist/cli/seed-e2e.js seed
E2E_PASSWORD='…' bash e2e/run.sh                       # tous les flux E-*.yaml
E2E_PASSWORD='…' bash e2e/run.sh E-08-encaisser-hors-ligne.yaml E-09-caisse-cloture.yaml
E2E_PASSWORD='…' TEST_CLIENT_ID=… bash e2e/run.sh E-04-recherche-telephone.yaml
```

`run.sh` affiche l'API, les flux lancés et ceux ignorés (avec la variable manquante). Rejouer
`seed` entre deux campagnes remet les dossiers dans leur état de départ.

Rapport JUnit : `e2e/report.xml` ; vidéos : `maestro record` ou `--debug-output`, à joindre à
la demande de validation (spec §9). Matrice : iPhone SE, iPhone 15, Android milieu de gamme,
tablette Android ; FR et AR ; clair et sombre (E-22 couvre AR + sombre).

## Ce que les flux vérifient côté API

- E-09, E-13, E-14, E-15, E-18 : `scripts/ops-check.js` (une lecture par `CHECK`) relit la
  caisse du jour (clôture, dépense, `gap = countedCash − expectedCash`), le catalogue
  (`nextDeparture.closed`), la boîte du gérant (`omra_visa_refused` avec le lien du dossier), les
  incidents du départ, et le produit **sans session** comme le site public. Chaque flux remet la
  recette dans son état (réouverture de la caisse et des ventes, visa « à faire », republication).

- E-02 : après `DELETE /v1/account/devices/:id`, la requête suivante de l'app reçoit `401
  session_revoked` → écran de connexion avec le motif, cache et file effacés.
- E-08 : `scripts/count-payments.js` relit le dossier et exige **un seul** paiement du montant
  du jour, quel que soit le nombre de rejeux (`X-Idempotency-Key` = `clientRef`).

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
2. Un build `preview` installé sur l'émulateur / simulateur :
   `eas build --profile preview --platform android` (APK) ou un build simulateur iOS.
   Le build pointe vers la recette par la variable d'environnement EAS `EXPO_PUBLIC_API_URL`.
3. Biométrie enregistrée : simulateur iOS « Features › Face ID › Enrolled », ou empreinte
   enregistrée dans les réglages de l'émulateur Android. `run.sh` envoie la correspondance
   (`simctl … fingerTouch.match` / `adb -e emu finger touch 1`) pendant E-01.
4. Mode avion : `setAirplaneMode` pilote Android. Sur simulateur iOS, couper le réseau de l'hôte
   (Network Link Conditioner « 100% Loss ») pendant E-08 / E-21.
5. Le jeu de recette (spec §9) : CLI de l'API `api/src/cli/seed-e2e.ts` (compilé en
   `dist/cli/seed-e2e.js`, refusé en production, `E2E_SEED=1`) : `seed` (comptes
   `e2e-admin@`, `e2e-agent@`, `e2e-compta@`, `e2e-client@test.followmetravel.ma`, voyages, Omra,
   8 dossiers et 3 prospects à toutes les étapes), `create-reservation` (réservation passée par le
   service du site ; seule sortie : l'id) et `purge`. `run.sh` l'appelle via `SEED_CMD`.

## Variables

| Variable | Exemple | Usage |
| --- | --- | --- |
| `API_URL` | `https://api-recette.…` | API de recette (scripts) |
| `ADMIN_EMAIL` / `ADMIN_PASSWORD` | `[TEST]` gérant | E-02, E-03, E-20, E-21, E-22 |
| `AGENT_EMAIL` / `AGENT_PASSWORD` | `[TEST]` conseiller | E-01, E-03, E-04, E-08 |
| `TEST_CLIENT_ID` | id du client `[TEST] Nadia` | E-04 |
| `TEST_CLIENT_PHONE_LOCAL` / `_INTL` | `0612345618` / `+212 612 345 618` | E-04 |
| `TEST_DOSSIER_ID` | dossier `[TEST]` confirmé avec un reste dû | E-04, E-08 |
| `SEED_CMD` | `node ../../api/dist/cli/seed-e2e.js create-reservation` (API, `E2E_SEED=1`) | E-03, E-20 |
| `TEST_TRAVELER_ID` | voyageur sans passeport du dossier `TEST_DOSSIER_ID` | E-06 |
| `TEST_PROSPECT_ID` | prospect `[TEST]` « devis envoyé » | E-05 |
| `TEST_OTHER_DEPARTURE` | autre départ ouvert du voyage du dossier (JJ/MM du catalogue) | E-10 |
| `TEST_CANCEL_DOSSIER_ID` | dossier `[TEST]` dont le départ est à J+20 | E-11 |
| `TEST_CONVERSATION_ID` / `TEST_MARKETING_TEMPLATE` | conversation hors fenêtre et modèle MARKETING approuvé | E-19 |
| `ACCOUNTING_EMAIL` / `ACCOUNTING_PASSWORD` | `[TEST]` comptable (`e2e-compta@`) | E-09 |
| `TEST_OMRA_ID` | programme Omra `[TEST]` (défaut `test-pkg-omra`) | E-14 |
| `TEST_PILGRIM_DOSSIER_ID` / `TEST_PILGRIM_TRAVELER_ID` | pèlerin du programme (défaut `test-res-08` / `0`) | E-14 |
| `TEST_CLOSE_PACKAGE_ID` | voyage `[TEST]` au départ ouvert (défaut `test-pkg-bali`) | E-13 |
| `TEST_CATALOGUE_ID` | voyage `[TEST]` publié (défaut `test-pkg-marrakech`) | E-18 |

E-15 prend le groupe `[TEST]` en voyage aujourd'hui (`GET /v1/mobile/trips/active`, seed
`test-res-05`) et suppose un modèle WhatsApp UTILITY approuvé sur la recette (sans WhatsApp
configuré, l'envoi renvoie `queued: 0` et le flux passe : le contrôle porte sur l'incident).

## Lancer

```bash
cd mobile
export API_URL=… ADMIN_EMAIL=… ADMIN_PASSWORD=… AGENT_EMAIL=… AGENT_PASSWORD=… \
       TEST_CLIENT_ID=… TEST_CLIENT_PHONE_LOCAL=0612345618 TEST_CLIENT_PHONE_INTL="+212 612 345 618" \
       TEST_DOSSIER_ID=…
bash e2e/run.sh                         # tous les flux du lot 1
bash e2e/run.sh e2e/E-08-encaisser-hors-ligne.yaml   # un seul
```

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

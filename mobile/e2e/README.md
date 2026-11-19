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
| `E-23-preresa-offre.yaml` | Pré-réservation envoyée comme le site (POST /v1/prereservations, recette) → « À étudier » → envoyer l'offre depuis l'app → « Offre envoyée » avec compte à rebours (API) | gérant |

Sous-flux : `flows/session.yaml` (ouvre « Aujourd'hui » avec un compte en réutilisant la session de
l'appareil quand c'est déjà ce compte, sinon déconnexion par Profil puis connexion), `flows/logout.yaml`,
`flows/fresh-start.yaml` (état effacé, gardé par les flux de sécurité E-01, E-02 et E-22),
`flows/login.yaml` (connexion). `run.sh` joue les flux groupés par compte (ordre `ORDER`) pour
éviter les reconnexions (~35 s chacune) ; `E2E_FRESH=1` fait repartir chaque flux de zéro.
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
3. Biométrie enregistrée : simulateur iOS « Features › Face ID › Enrolled », ou empreinte (et
   code PIN) enregistrés sur l'émulateur Android. `run.sh` pose le doigt (`adb -e emu finger
   touch 1`, puis le relève) seulement quand l'invite biométrique est affichée depuis ~4 s : E-01
   voit l'écran verrouillé de l'app avant le déverrouillage.
4. Mode avion : `setAirplaneMode` pilote Android. `run.sh` règle `wifi_apm_state=0` (sinon
   Android 14 garde le Wi-Fi en mode avion) et repart hors mode avion ; chaque flux le désactive
   aussi en tête (`flows/fresh-start.yaml`). Sur simulateur iOS, couper le réseau de l'hôte
   (Network Link Conditioner « 100% Loss ») pendant E-08 / E-21.
5. Émulateur Android réservé à la campagne : démarrage `emulator -avd <avd> -no-snapshot
   -no-audio -no-boot-anim -dns-server 8.8.8.8,1.1.1.1` (sans `-no-snapshot`, le DNS se perd ;
   contrôle : `adb shell ping -c1 api-recette-followmetravel.oneiro-lego.com`). Écran verrouillé
   au démarrage : `E2E_DEVICE_PIN=<pin>` le déverrouille. Aucun autre outil (Metro / Expo d'un
   autre projet, autre agent `adb`) ne doit piloter le même émulateur pendant la campagne : une
   app lancée ou une touche « Accueil » envoyée par un tiers fait échouer le flux en cours.
6. API de recette à jour de la branche (routes de l'alignement : aperçu de remise `dryRun`,
   `GET /v1/mobile/trips/:packageId/:from/travelers`, `/v1/mobile/audit/passports`…) : E-12
   échoue contre une image plus ancienne (aperçu refusé, « motif obligatoire »).
7. Le jeu de recette (spec §9), CLI de l'API `api/src/cli/seed-e2e.ts`, lancée dans le pod de
   recette (refusée en production ; `E2E_SEED` et `E2E_SCHEMA` y sont définis) :
   ```bash
   kubectl -n followmetravel exec deploy/api-recette -- env NODE_ENV=recette node dist/cli/seed-e2e.js seed
   kubectl -n followmetravel exec deploy/api-recette -- env NODE_ENV=recette node dist/cli/seed-e2e.js purge
   ```
   `seed` (idempotent : rejoué, il remet l'état de départ) crée les comptes
   `e2e-admin@`, `e2e-agent@`, `e2e-compta@`, `e2e-client@test.followmetravel.ma` (mot de passe
   `E2E_PASSWORD` du pod), 3 voyages (Bali avec un second départ à J+32, Istanbul avec un départ
   à J+20), 1 programme Omra, 9 dossiers `test-res-01…09`, 3 prospects `test-cl-1…3`, la fiche
   client `test-client-02` (téléphone du dossier `test-res-02`), son contact WhatsApp (offres
   acceptées) et sa conversation hors fenêtre `test-conv-02`, les modèles approuvés
   `test_offre_e2e` (MARKETING) et `test_suivi_e2e` (UTILITY), une conversation du chat du site
   avec une réponse de l'assistant en attente (E-16) ; il supprime les réservations créées par les
   campagnes précédentes. `create-reservation <libellé>` (réservation passée par le service du
   site, voyageurs « [TEST] Voyageur <libellé> A/B » ; seule sortie : l'id) est appelée par
   `run.sh` pour E-03, E-20 et E-22 (`SEED_CMD`, trois essais).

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
| `TEST_CLIENT_ID` | `test-client-02` | E-04, E-19 |
| `TEST_OTHER_DEPARTURE` | second départ de Bali, J+32 en « JJ/MM » (calculé, fuseau Africa/Casablanca) | E-10 |
| `TEST_CANCEL_DOSSIER_ID` | `test-res-09` (départ à J+20) | E-11 |
| `TEST_CONVERSATION_ID` / `TEST_MARKETING_TEMPLATE` | `test-conv-02` / `test_offre_e2e` | E-19 |
| `E2E_RESEED` | `0` ; `1` rejoue `seed` avant les flux | tous |
| `E2E_DEVICE_PIN` | — (code de l'émulateur s'il démarre verrouillé) | tous |

Un flux dont une variable est vide est ignoré et nommé (aucun ne l'est avec le seed actuel).

E-15 prend le groupe `[TEST]` en voyage aujourd'hui (`GET /v1/mobile/trips/active`, seed
`test-res-05`) et suppose un modèle WhatsApp UTILITY approuvé sur la recette (sans WhatsApp
configuré, l'envoi renvoie `queued: 0` et le flux passe : le contrôle porte sur l'incident).

## Lancer (émulateur Android, build preview installé)

```bash
cd mobile
adb devices                                            # l'émulateur est listé
export E2E_PASSWORD="$(kubectl -n followmetravel get secret api-env-recette -o jsonpath='{.data.E2E_PASSWORD}' | base64 -d)"
E2E_RESEED=1 E2E_DEVICE_PIN=1111 bash e2e/run.sh        # seed puis tous les flux E-*.yaml
bash e2e/run.sh E-08-encaisser-hors-ligne.yaml E-09-caisse-cloture.yaml
```

`run.sh` affiche l'API, les flux lancés et ceux ignorés (avec la variable manquante). Rejouer
`seed` entre deux campagnes (`E2E_RESEED=1`) remet les données dans leur état de départ ; chaque
flux remet aussi en état ce qu'il modifie (caisse, ventes, visa, publication). Captures des
échecs : `~/.maestro/tests/<campagne>/<flux>/screenshots/` (les écrans des voyageurs sont noirs :
captures bloquées par l'app, la hiérarchie `screen-hierarchy/` reste lisible).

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

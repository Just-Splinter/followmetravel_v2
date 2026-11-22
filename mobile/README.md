# Follow Me Agence — app mobile de l'équipe

Application native (iOS + Android) de l'équipe Follow Me Travel : suivre, décider et agir sur
chaque dossier, du premier contact au retour du voyage. Expo SDK 57 · React Native 0.86 ·
React 19.2 · TypeScript strict · Hermes.

- Spécifications : `../docs/mobile/SPECS.html` (rôles §2, architecture §3, modules M1–M16, UI §6,
  performance §7, sécurité §8, tests §9, E2E §10, lots §12).
- Contrat d'API v1 : `../docs/mobile/API_CONTRACT.md` (section « Implémentation des lots 1 et 2 »)
  et `../docs/mobile/API_CONTRACT_LOT3-4.md`, implémentés sur `feat/mobile-api`. Les fixtures de
  l'app sont vérifiées contre la source de l'API (`test/contract*.test.ts`) ; les différences
  restantes sont listées en fin de document.
- **Lot 1** : socle (connexion + Face ID, rôles, thème clair / sombre, FR / AR + RTL, hors ligne,
  notifications), Aujourd'hui, Dossiers, fiche dossier (« Confirmer »), Encaisser, Prochains
  départs, centre de notifications, Profil (signature, journal des passeports consultés).
- **Lot 2** : prospects et devis, messages (fenêtre de 24 h, modèles), validations (réponses de
  l'assistant, publications, campagnes, demandes), fiche client et accords, Pilotage / Mes
  chiffres / analytics, voyageurs (scan de passeport) et documents, modifier / annuler / remise.
- **Lots 3 et 4** : Omra (programme, groupe, pèlerin), en voyage (appel, incidents, message
  groupé), retour (avis, prochain voyage), catalogue léger et partage, liste des chambres,
  caisse du jour (dépenses, clôture, réouverture, remboursements, avoirs), utilisation d'un avoir
  sur un dossier, export comptable, rentabilité, équipe.

Projet npm autonome (le dépôt n'est pas un workspace) : tout se lance depuis `mobile/`.

## Démarrer

```bash
cd mobile
npm install
# API de recette (jamais en dur dans le code) :
EXPO_PUBLIC_API_URL=https://<api-de-recette> npx expo start
# Sans API : les réponses du contrat servies localement (fixtures, écritures en mémoire)
EXPO_PUBLIC_API_URL=mock npx expo start
```

Avec `mock`, n'importe quel mot de passe connecte (sauf `wrong`) ; `imane@…` est conseillère,
`yassine@…` comptable, les autres adresses gérant. Les modules natifs (caméra, Face ID,
notifications, écran sécurisé) demandent un build de développement ou de recette (`expo run:*`
ou EAS), pas Expo Go.

### Variables d'environnement

| Variable | Où | Rôle |
| --- | --- | --- |
| `EXPO_PUBLIC_API_URL` | environnement EAS du profil (development / preview / production), ou shell en local | URL de l'API. `mock` = fixtures locales. Production : `https://api-followmetravel.oneiro-lego.com` (environnement EAS `production`, pas le code). |
| `EAS_PROJECT_ID` | facultatif | Projet EAS `@oneiroteams-team/follow-me-agence` (`c59e55bc-…`), écrit dans `app.config.ts` (identifiant public : jetons Expo Push, EAS Update). La variable ne sert qu'à le remplacer. |
| `EXPO_PUBLIC_SENTRY_DSN` | environnement EAS | DSN Sentry (public par nature). Absent : Sentry n'est pas démarré. |
| `SENTRY_AUTH_TOKEN` / `SENTRY_ORG` / `SENTRY_PROJECT` | secret EAS / CI | Envoi des source maps par `sentry-cli` (voir « Sentry »), jamais dans le code. |

Aucun secret dans le code ni dans `app.config.ts` : le jeton de session vit dans le Keychain /
Keystore (expo-secure-store), créé à la connexion.

## Scripts

| Commande | Effet |
| --- | --- |
| `npm start` | Metro / Expo |
| `npm run android` / `npm run ios` | build natif local (dev) |
| `npm run typecheck` | `tsc --noEmit` (strict) |
| `npm test` | vitest : logique pure + écrans |
| `npm run bundle:android` / `bundle:ios` | `expo export` : vérifie que le paquet JS se construit (Hermes) |
| `npm run check` | typecheck + tests + paquet Android |
| `bash e2e/run.sh` | parcours Maestro des lots 1 à 4 sur la recette (voir `e2e/README.md`) |

## Architecture (spec §3)

```
mobile/
  app.config.ts  eas.json  babel.config.js  metro.config.js  index.js
  assets/                  icônes et splash PROVISOIRES (TODO designer, voir plus bas)
  src/
    App.tsx                polices, amorçage, navigation (piles + onglets), liens profonds
    api/
      client.ts            fetch + en-têtes (Bearer, X-Fmt-Client, X-App-Version, Accept-Language),
                           erreurs typées, 401 → déconnexion + purge, upload multipart (XHR)
      endpoints.ts endpoints2.ts endpoints3.ts   routes des lots 1, 2, 3–4 + clés + staleTime
      queries.ts queries2.ts queries3.ts         hooks TanStack Query
      types.ts types2.ts types3.ts               types alignés sur la source de l'API
      fixtures*.ts mock*.ts  réponses réalistes du contrat (tests, mode `mock`)
    lib/
      i18n.ts messages/    FR / AR (tables vérifiées par tsc), pluriels arabes, RTL au lancement
      format.ts            montants « 13 980 DH » (U+202F), pourcentages, dates FR / AR (sans Intl)
      phone.ts             normalisation des numéros marocains (E.164), surlignage sans accents
      permissions.ts       droits par rôle, onglets, tri « À traiter », masquage de l'argent agence
      stages.ts            étapes du pipeline : libellés, couleurs, frise, état de paiement
      queue.ts offline.ts  file d'actions hors ligne (encaissements) idempotente et persistée
      session.ts device.ts jeton (SecureStore), appareil, renouvellement, déconnexion + purge
      lock.ts lockPolicy.ts verrou Face ID / empreinte après 1, 5 ou 15 min en arrière-plan
      push.ts deeplink.ts nav.ts  notifications natives, liens fmtagence://, navigation
      query.ts viewState.ts amount.ts  cache persisté, états d'écran, contrôle du montant
      chat.ts decisions.ts quote.ts passport.ts  fenêtre WhatsApp, validations, accords,
                           devis (options lues du catalogue), passeport (lot 2)
      ops.ts files.ts      étapes Omra, chambres, appel, écart de caisse ; fichiers privés
                           (lien signé de 10 min, jamais stocké), exports partagés
      scrub.ts sentry.ts   client Sentry (envelope), beforeSend / beforeBreadcrumb sans données personnelles
      reload.ts            rechargement après changement de direction (expo-updates)
    theme/                 jetons Follow Me clair / sombre (sombre dessiné, pas inversé), polices
    components/            Masthead Page Group Row Pill Segmented Toggle Dock Sheet Toast
                           EmptyState ErrorState SkeletonRows StaleLine ConfirmCard OfflineBanner…
    features/
      auth/                Connexion, écran verrouillé, proposition Face ID
      today/               Aujourd'hui (gérant : chiffres de l'agence ; conseiller : son objectif)
      dossiers/            pipeline (FlashList), fiche dossier, prospect (lecture)
      payments/            bouton + / Encaisser, photo du reçu (caméra chargée à la demande)
      search/              recherche globale
      departures/          prochains départs, détail d'un départ, fermer les ventes (gérant)
      notifications/       centre de notifications et réglages des alertes
      profile/             langue, thème, Face ID, appareils, file d'envoi, déconnexion
      prospects/ messages/ approvals/ clients/ pilotage/ changes/ travelers/   lot 2
      omra/ trips/ catalogue/ finance/   lots 3 et 4 (catalogue/ : catalogue, partage, chambres ;
                           finance/ : caisse, rentabilité, équipe)
      soon/                écran « Bientôt » restant (fonction absente pour un rôle)
  test/                    vitest : unitaires, écrans, parcours, contrat (stubs des modules natifs)
  e2e/                     flux Maestro (lots 1 à 4)
```

### Points clés

- **Données** : TanStack Query, cache persisté (AsyncStorage, 24 h, `buster` par version) :
  Aujourd'hui s'affiche instantanément depuis le cache puis se rafraîchit en silence. staleTime :
  Aujourd'hui 30 s, listes 30 s, fiche 15 s, départs 2 min. La fiche est préchargée au toucher
  d'une ligne. Une requête refusée (4xx) n'est pas rejouée ; réseau / 5xx : deux fois.
- **Hors ligne** : un encaissement est écrit dans la file **avant** le premier envoi, avec un
  `clientRef` (uuid v4) qui sert de `X-Idempotency-Key` à chaque tentative ; reprise au retour
  du réseau, au retour au premier plan et toutes les 30 s (délai exponentiel 5 s → 15 min) ;
  la file survit au redémarrage ; un refus du serveur reste visible avec sa raison
  (« Renvoyer » / « Supprimer » confirmé dans l'écran). Bandeau « Hors ligne · N encaissements
  partiront au retour du réseau ». Les montants ne sont jamais optimistes.
- **Rôles** : l'API reste la garante. L'app ne demande l'argent de l'agence (`scope=agency`)
  que pour le gérant et efface ces champs avant l'affichage pour les autres rôles. Dock :
  gérant Aujourd'hui · Dossiers · + · Messages · Pilotage ; conseiller … · Mes chiffres ;
  comptable … · Départs · Caisse. Un lien profond vers Pilotage ramène un conseiller à Aujourd'hui.
- **Sécurité** : jeton en SecureStore, verrou biométrique, captures bloquées sur les onglets
  Voyageurs / Documents (expo-screen-capture), photos de reçus sans EXIF (ré-encodées ≤ 1600 px)
  gardées dans le dossier de l'app (jamais la galerie, jamais `expo-image` en cache disque),
  sauvegarde Android désactivée, purge complète à la déconnexion / révocation (les préférences
  de langue et de thème restent : elles appartiennent à l'appareil).
- **Liens profonds** : schéma `fmtagence://` (`dossier/<id>`, `prospect/<id>`,
  `messages/<id>`, `approvals[/<onglet>]`, `client/<id>`, `departures/<packageId>[/<from>]`,
  `today`, `notifications`, `search`, `pilotage`, `analytics`, `omra/<id>`,
  `trips[/<packageId>/<from>]`, `rooming/<packageId>/<from>`, `catalogue`, `caisse`,
  `rentabilite`, `equipe`), branchés aux notifications (`data.url`, traduit par l'API depuis le
  lien du dashboard). Pilotage, analytics, rentabilité et équipe sont refusés par rôle (E-17).
- **Fichiers privés** (passeports, reçus, pièces) : `GET /v1/files/:id/url` à chaque ouverture
  (lien signé de 10 min, audité), jamais mis en cache ni stocké.
- **Session** : un 401 avec jeton (dont `session_revoked` après réutilisation d'un jeton de
  renouvellement) déconnecte, efface le cache, la file et le verrou, et affiche le motif.
- **Écritures sensibles** : encaissement, dépense, remboursement, utilisation d'un avoir portent
  `X-Idempotency-Key` (identifiant stable par formulaire) ; les 409 précis (`cash_closed`,
  `formula_closed`, `credit_other_client`, `credit_used`, `credit_expired`, `nothing_due`,
  `departure_closed`, `receipt_required`…) ont chacun leur message FR / AR.
- **Mises à jour** : expo-updates sur les canaux `preview` / `production` (`runtimeVersion` =
  version de l'app) ; passer de l'arabe au français (ou l'inverse) recharge l'app tout de suite
  pour appliquer la direction.
- **Sentry** (`src/lib/sentry.ts`) : client maison du protocole d'envelope de Sentry, sans le
  SDK `@sentry/react-native` (880 Ko de JavaScript, 1,3 Mo de bytecode, surtout le client
  navigateur, le replay et le widget de retour). Démarré seulement avec `EXPO_PUBLIC_SENTRY_DSN` :
  erreurs JS (gestionnaire global, rejets de promesses Hermes, ErrorBoundary), fil d'Ariane de
  navigation, id du membre. `beforeSend` / `beforeBreadcrumb` = `scrubEvent` / `scrubBreadcrumb`
  (`src/lib/scrub.ts`) : téléphones, e-mails, noms, montants, références, passeports, jetons et
  requêtes d'URL retirés (testé). Pas de rapport natif (plantage Java / Objective-C) ni de
  traces de performance : à ajouter avec le SDK si le budget du paquet le permet un jour.
- **Performance** : FlashList v2 (mesure automatique, plus d'`estimatedItemSize`), lignes
  `memo`, `expo-image`, caméra chargée à la demande (`React.lazy`), un appel agrégé par écran
  principal, aucun calcul financier sur l'appareil (seulement des comparaisons d'affichage).

## Conventions

- **Textes** : toute chaîne passe par `t('clé')` ; `src/lib/messages/fr.ts` et `ar.ts` (tsc
  refuse une clé arabe manquante, un test vérifie les variables). Pluriels par `count`
  (formes arabes zéro / un / deux / quelques / beaucoup).
- **RTL** : uniquement `start` / `end` (`marginStart`, `paddingEnd`…), jamais left / right ;
  icônes directionnelles inversées en arabe ; chiffres latins pour montants et références.
  Changer de langue applique textes, polices et direction tout de suite (rechargement).
- **Montants** : `formatMoney()` → `13 980 DH` avec espace fine insécable (U+202F), chiffres
  tabulaires (`fontVariant: tabular-nums`). Dates « 17/11 », « mar. 17 nov. », mois marocains en arabe.
- **Couleurs** : orange `#F9871D` pour les remplissages et signaux, jamais pour du petit texte ;
  `#B85B05` pour liens, chiffres clés et badges (texte blanc) ; états toujours avec un libellé.
- **Accessibilité** : chaque élément tactile a `accessibilityLabel` et une cible ≥ 44 pt
  (`hitSlop`) ; les tests d'écrans échouent si un `Pressable` n'a pas de libellé.
- **testID** : chaque élément interactif a un `testID` `écran.élément.action`
  (`dossier.footer.encaisser`, `collect.submit.save`) ; les tests d'écrans échouent sinon.
- **Actions** : une seule action principale (encre) par écran, en bas ; confirmations
  destructives dans l'écran (`ConfirmCard`), jamais de boîte système ; toast après chaque action ;
  retour haptique sur encaisser / valider.

## Tests

```bash
npm test             # tous les tests (vitest)
npx vitest run test/queue.test.ts
npm run typecheck
```

- **Unitaires** (`test/*.test.ts`) : formats FR / AR, téléphones (U-SEARCH-01), droits et menus
  (U-AUTH-02, U-TODAY-01/02), liens profonds (U-NOTIF-01, E-17), étapes (U-PIPE-01), file hors
  ligne (U-PAY-01/02), contrôle du montant (U-PAY-03), client d'API et session (U-AUTH-01/03,
  E-02), i18n, verrou, états (U-STATE-01) ; lot 2 (`lot2.test.ts` : fenêtre WhatsApp, modèles,
  validations, accords, devis, passeport) ; Sentry (`scrub.test.ts`, `sentry.test.ts`) ; lots 3–4
  (`lot34.test.ts` : étapes Omra, chambres, appel, écart de caisse, exports, numéro d'avoir).
- **Contrat** (`test/contract.test.ts`, `test/contract3.test.ts`) : fixtures, routes, clés
  d'idempotence et codes d'erreur contre la source de l'API (`FMT_API_SRC`, `../api/src` après
  fusion, ou le worktree voisin `fmt-mobile-api`) ; sautés si la source est absente.
- **Parcours** (`flows*.test.tsx`) : interactions complètes (corps envoyés, en-têtes, toasts,
  erreurs 409) pour chaque lot.
- **Écrans** (`screens*.test.tsx`) : chaque écran en états chargement / vide / erreur /
  données, pour chaque rôle qui l'ouvre, en français et en arabe, rendu dans Node avec
  react-test-renderer et des stubs des modules natifs (`test/stubs`), comme l'app de référence
  business-network. Les stubs gardent la règle de React Native qui ferme l'app en release
  (texte hors `<Text>`). La spec §9 cite jest-expo + RNTL : vitest a été retenu pour rester sur
  la pile de l'app de référence (même couverture d'états, plus rapide).
- **E2E** : `e2e/` (Maestro), voir `e2e/README.md`.

## Builds EAS

`eas.json` : profils `development` (APK interne, simulateur iOS), `preview` (recette, APK
interne) et `production` (stores, numéro de build auto-incrémenté). Chaque profil lit son
environnement EAS (`development`, `preview`, `production`) qui fournit `EXPO_PUBLIC_API_URL`
et `EAS_PROJECT_ID` :

```bash
eas env:create --environment preview --name EXPO_PUBLIC_API_URL --value https://<api-de-recette> --visibility plaintext
eas env:create --environment production --name EXPO_PUBLIC_API_URL --value https://api-followmetravel.oneiro-lego.com --visibility plaintext
eas build --profile preview --platform android
```

Déjà en place : projet lié (`owner: oneiroteams-team`), `EXPO_PUBLIC_API_URL` de l'environnement
`preview` = API de recette.

**iOS preview** (distribution interne « ad hoc », compte Apple Developer payant) : chaque iPhone de
test est enregistré une fois, puis le build est relancé quand on en ajoute un.

```bash
eas device:create                               # lien à ouvrir sur l'iPhone : installe le profil, relève l'UDID
eas build --profile preview --platform ios      # connexion Apple ; EAS crée certificat, profil ad hoc et clé push
```

Identifiants : `ma.followmetravel.agence` (iOS bundle id et package Android), schéma
`fmtagence`. Permissions et textes en français dans `app.config.ts` : caméra (passeports,
reçus), Face ID ; micro et stockage externe bloqués sur Android.

**TODO designer** : `assets/icon.png`, `assets/adaptive-icon.png` (premier plan dans la zone
sûre de 66 %), `assets/splash.png` et `assets/notification-icon.png` (monochrome) sont des
images provisoires générées depuis le logo du site.

## Paquet JS

Hermes (`expo export`, `.hbc`) : Android **3,38 Mo**, iOS **3,37 Mo** (budget : 4 Mo).

| Étape | Android |
| --- | --- |
| Lot 1 avec Reanimated et gesture-handler | 4,2 Mo |
| Animations natives (`Animated`), sans Reanimated ni gesture-handler | 2,99 Mo |
| Lots 2 à 4 + `@sentry/react-native` | 4,86 Mo |
| Client Sentry maison, fixtures exclues hors mode `mock` (`metro.config.js`) | **3,38 Mo** |

Le build `EXPO_PUBLIC_API_URL=mock` embarque les fixtures (3,44 Mo).

## Sentry

Symbolication : envoyer le paquet et sa carte pour la release
`ma.followmetravel.agence@<version>` (et `dist` = id de la mise à jour EAS si publiée par EAS
Update), par exemple après `npx expo export --source-maps` :

```bash
npx @sentry/cli sourcemaps upload --org "$SENTRY_ORG" --project "$SENTRY_PROJECT" \
  --release "ma.followmetravel.agence@1.0.0" dist/_expo/static/js
```

Les cadres des événements pointent vers `app:///index.android.bundle` / `index.ios.bundle`.

## Différences restantes avec l'API

Les écarts relevés par l'app sont corrigés côté API (`../docs/mobile/API_CONTRACT.md` ›
« Alignement avec l'app ») et l'app les utilise ; les tests de contrat le vérifient
(`test/contract.test.ts` › « Alignement … »). Numérotation d'origine :

1. *Aligné* — Validations : `incoming` (message du client) affiché au-dessus du brouillon.
2. **Devis** : pas de route des options (catégories, hôtels, chambres) ; l'app les lit dans le
   document du catalogue (`quoteOptionsFromDocument`), le prix reste calculé par le serveur.
3. *Aligné* — Fiche dossier : `clientId` → « Fiche client » (`GET /v1/mobile/clients/:id`).
4. *Aligné* — Pilotage : `series` (barres par jour, par mois au-delà de 62 jours ; ventes, encaissé,
   réservations), `sources`, `variation` vs `previous` (conseiller : ses dossiers, côté API).
5. Messages : `/v1/conversations` est bien l'inbox de l'équipe (confirmé par l'API).
6. *Aligné* — Journal des passeports : `GET /v1/mobile/audit/passports` (gérant : tous ; conseiller et
   comptable : leurs propres consultations, « Mes passeports consultés »).
7. *Aligné* — Confirmer : `POST /v1/mobile/dossiers/:id/confirm` (409 `already_confirmed`,
   `not_confirmable` expliqués).
8. *Aligné* — Remise : aperçu serveur `dryRun` (montant, cumul, plafond, `action`, total après) au lieu
   de l'estimation locale ; bouton désactivé si `forbidden`.
9. *Aligné* — Annulation : grille `tiers`, palier appliqué en évidence, `policySource`.
10. *Aligné* — Appel du matin : `GET /v1/mobile/trips/:packageId/:from/travelers` (absents
    `dossierId:travelerId`).
11. *Aligné* — `trip_incident` → `fmtagence://trips/<packageId>/<from>` (l'ancien lien
    `departures/<id>` ouvre « En voyage ») ; `omraAlert` affiché en tête du dossier.
12. **Avis** : réponse aux avis Google non gérée par l'API ; l'app ouvre la fiche Google (`url`).
13. *Aligné* — Étapes Omra : photo du certificat de vaccin (et photo, visa) envoyée au bucket privé
    (`purpose` = étape), `fileId` enregistré, « Voir la pièce » par lien signé ;
    400 `file_not_private` expliqué.
14. Signature : préférence `messageSignature`, ajoutée par l'app (confirmé par l'API).
15. **Heures calmes** des notifications : sur le web uniquement (pas de route).
16. **E-05** : la réservation depuis le lien pré-rempli se termine sur le site (E2E web).

## Recette (E2E sur émulateur Android)

API de recette : `https://api-recette-followmetravel.oneiro-lego.com`, données `[TEST]`.

```bash
cd mobile
# 1. Build preview pointé sur la recette (EAS, environnement « preview »)
eas env:create --environment preview --name EXPO_PUBLIC_API_URL \
  --value https://api-recette-followmetravel.oneiro-lego.com --visibility plaintext
eas build --profile preview --platform android            # APK interne
#    ou, sans EAS, un build release local sur l'émulateur démarré. L'URL est inscrite dans le
#    paquet au moment du build : vider d'abord le cache Metro, sinon un paquet déjà en cache
#    garde l'ancienne valeur (EAS part toujours d'un cache vide).
export EXPO_PUBLIC_API_URL=https://api-recette-followmetravel.oneiro-lego.com
npx expo export --clear --platform android --output-dir dist-check/android   # vide le cache, vérifie le paquet
npx expo run:android --variant release
# 2. Installer l'APK : adb install -r <fichier>.apk
# 3. Données [TEST] (dans le pod de recette) :
kubectl -n followmetravel exec deploy/api-recette -- env NODE_ENV=recette node dist/cli/seed-e2e.js seed
# 4. Tous les flux (comptes e2e-admin|agent|compta@test.followmetravel.ma, mot de passe du seed)
E2E_PASSWORD='…' bash e2e/run.sh
```

Détail des variables, des flux ignorés faute de données et des contrôles : `e2e/README.md`.

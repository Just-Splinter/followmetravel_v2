# Follow Me Agence — app mobile de l'équipe

Application native (iOS + Android) de l'équipe Follow Me Travel : suivre, décider et agir sur
chaque dossier, du premier contact au retour du voyage. Expo SDK 57 · React Native 0.86 ·
React 19.2 · TypeScript strict · Hermes.

- Spécifications : `../docs/mobile/SPECS.html` (rôles §2, architecture §3, modules M1–M16, UI §6,
  performance §7, sécurité §8, tests §9, E2E §10, lots §12).
- Contrat d'API v1 : `../docs/mobile/API_CONTRACT.md` (l'app le suit à la lettre ; les écarts
  supposés sont listés plus bas).
- Ce dossier contient le **lot 1** : socle (connexion + Face ID, rôles, thème clair / sombre,
  FR / AR + RTL, hors ligne, notifications), Aujourd'hui, Dossiers, fiche dossier, Encaisser,
  Prochains départs, centre de notifications, Profil, états (vide / erreur / hors ligne / chargement).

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
| `EAS_PROJECT_ID` | environnement EAS | Identifiant public du projet EAS (jetons Expo Push). |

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
| `bash e2e/run.sh` | parcours Maestro du lot 1 sur la recette (voir `e2e/README.md`) |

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
      endpoints.ts         chaque route du lot 1 + clés de requêtes + staleTime par écran
      queries.ts           hooks TanStack Query (Aujourd'hui, pipeline, dossier, départs, boîte)
      types.ts             types du contrat v1
      fixtures.ts mock.ts  réponses réalistes du contrat (tests, mode `mock`)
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
      soon/                onglets et écrans des lots suivants (« Bientôt »), Mes chiffres
  test/                    vitest : unitaires + écrans (stubs des modules natifs)
  e2e/                     flux Maestro E-01 … E-22 du lot 1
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
  `messages/<id>`, `approvals`, `departures/<packageId>[/<from>]`, `today`, + `departures`,
  `notifications`, `search`, `pilotage`), branchés aux notifications (`data.url`).
- **Performance** : FlashList v2 (mesure automatique, plus d'`estimatedItemSize`), lignes
  `memo`, `expo-image`, caméra chargée à la demande (`React.lazy`), un appel agrégé par écran
  principal, aucun calcul financier sur l'appareil (seulement des comparaisons d'affichage).

## Conventions

- **Textes** : toute chaîne passe par `t('clé')` ; `src/lib/messages/fr.ts` et `ar.ts` (tsc
  refuse une clé arabe manquante, un test vérifie les variables). Pluriels par `count`
  (formes arabes zéro / un / deux / quelques / beaucoup).
- **RTL** : uniquement `start` / `end` (`marginStart`, `paddingEnd`…), jamais left / right ;
  icônes directionnelles inversées en arabe ; chiffres latins pour montants et références.
  Changer de langue applique textes et polices tout de suite, la direction au lancement suivant.
- **Montants** : `formatMoney()` → `13 980 DH` avec espace fine insécable (U+202F), chiffres
  tabulaires (`fontVariant: tabular-nums`). Dates « 17/11 », « mar. 17 nov. », mois marocains en arabe.
- **Couleurs** : orange `#E8630A` pour les remplissages et signaux, jamais pour du petit texte ;
  `#C25105` pour liens, chiffres clés et badges (texte blanc) ; états toujours avec un libellé.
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
  E-02), i18n, verrou, états (U-STATE-01).
- **Écrans** (`test/screens.test.tsx`) : chaque écran du lot 1 en états chargement / vide /
  erreur / données, gérant et conseiller, français et arabe, rendu dans Node avec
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

Identifiants : `ma.followmetravel.agence` (iOS bundle id et package Android), schéma
`fmtagence`. Permissions et textes en français dans `app.config.ts` : caméra (passeports,
reçus), Face ID ; micro et stockage externe bloqués sur Android.

**TODO designer** : `assets/icon.png`, `assets/adaptive-icon.png` (premier plan dans la zone
sûre de 66 %), `assets/splash.png` et `assets/notification-icon.png` (monochrome) sont des
images provisoires générées depuis le logo du site.

## Écarts au contrat supposés (à aligner avec l'équipe API)

1. `GET /v1/mobile/dossiers/:id` → `finance.payments: [{ id, amount, method, date, by, clientRef }]`
   (la réponse de `/v1/reservations/:id/finance` ne liste pas les paiements ; l'onglet
   Paiements et le contrôle E-08 en ont besoin).
2. `GET /v1/mobile/today` → `settings.transferReceiptRequiredAbove` (seuil de photo obligatoire
   pour un virement) : sans lui l'app rend la photo facultative et s'appuie sur le 400 du serveur.
3. Détail d'un départ : `GET /v1/mobile/departures/:packageId/:from` appelé avec `from` =
   date de départ ISO `YYYY-MM-DD` (le `from` de `today.departures`, le `start` de
   `/v1/departures/upcoming`, dont le `from` est au format « JJ/MM »).
4. Cible « À traiter » `{ screen: "dossiers", params: { stage: "new" } }` : lue comme le filtre
   `filter=new` (« new » n'est pas une étape).
5. Erreur de trop-perçu : acceptée sous la forme `409 { type: "overpay", remaining }` ou
   `409 { type: "conflict", code: "overpay", remaining }`.
6. Notifications : la cible vient de `data.url` ; sans url, l'app route d'après `data.type`
   (événements `STAFF_EVENTS`). Réglages : routes existantes `GET/PUT /v1/push/prefs` avec le
   jeton porteur ; les heures calmes restent sur le web (pas de route).
7. Upload du reçu : `POST /v1/storage/files` multipart, champ `file` (+ `purpose`,
   `reservationId`), réponse `{ id }`.

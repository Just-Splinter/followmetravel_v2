# Déploiement du site web et du dashboard (cPanel)

Le site public et le dashboard forment **une seule application** React/Vite, construite dans `dist/`
et servie par Apache sur l'hébergement cPanel (`public_html`). L'API (NestJS) tourne à part, sur le
cluster OVH : voir `infra/k8s/README.md`.

## 1. Éléments

| Élément | Valeur |
|---|---|
| Hébergement | cPanel `https://followmetravel.ma:2083`, compte `followmetravel` |
| Racine du site | `/home/followmetravel/public_html` |
| Dépôt des archives | `/home/followmetravel/deploy` |
| Sauvegardes | `/home/followmetravel/backups/front-AAAAMMJJ-HHMM` |
| Jeton d'API cPanel | fichier local **hors dépôt** `C:\Users\<vous>\.ssh\cpanel_token.txt`. Il se crée dans cPanel › Sécurité › Gérer les jetons d'API. Ne jamais le copier dans le dépôt, un ticket ou un message |
| En-tête d'appel | `Authorization: cpanel followmetravel:<jeton>` |
| API de prod | `https://api-followmetravel.oneiro-lego.com` |
| Version en ligne | `https://www.followmetravel.ma/version.json` (`build`, `date`) |
| Réécritures Apache | `public/.htaccess` (HTTPS, domaine `www`, SEO dynamique par `seo.php`, sinon l'application) |

**Variables de build** (fichier `.env` local, jamais commité) :
- `VITE_API_URL` : l'API de prod ;
- `VITE_MEDIA_URL` : le stockage des médias ;
- `VITE_APPWRITE_*` : l'ancien stockage, s'il est encore utilisé.

Tout ce qui commence par `VITE_` part dans le code envoyé aux navigateurs. **Aucun secret** ne doit
donc porter ce préfixe : clés d'IA, SMTP, jetons… Ces clés vont dans les secrets de l'API.

## 2. Ordre de mise en production

1. **API d'abord** quand le site appelle de nouvelles routes. C'est le cas du parcours de
   réservation : `/v1/packages/:id/stay-options`, `/v1/prereservations` et `/v1/dossiers/*`.
   Voir `infra/k8s/README.md` : sauvegarde de la base, migrations au démarrage du pod, secrets requis.
2. **Ensuite le site**, avec la procédure ci-dessous.
3. Si l'API doit être annulée, remettre aussi le site précédent (§ 6).

## 3. Avant de construire

```powershell
Set-Location 'C:\saad\github\followmetravel\followmetravel_v2'   # lettre de lecteur en MAJUSCULE (vitest)
npx vitest run          # tests du site
npx eslint src          # 0 erreur
```

Vérifier aussi que :
- `.env` pointe bien sur l'API de **prod**, pas sur la recette ;
- l'API de prod répond : `curl https://api-followmetravel.oneiro-lego.com/health` doit renvoyer 200.

## 4. Construire

```bash
npm run build      # vite build puis scripts/prerender.mjs
```

`prerender.mjs` interroge l'API de prod pour pré-rendre les pages publiques (voyages, Omra) et
`sitemap.xml`. Si l'API ne répond pas, il ne produit que les pages statiques : refaire le build une
fois l'API joignable.

**Contrôles sur `dist/`** :
- `dist/version.json` existe ;
- `dist/.htaccess`, `dist/seo.php` et `dist/index.html` sont présents ;
- aucune clé dans le code : `grep -rlE "sk-[A-Za-z0-9]{20,}" dist` ne doit rien trouver.

## 5. Mettre en ligne

Toutes les commandes passent par l'API cPanel avec le jeton lu dans le fichier, jamais affiché.

```bash
T=$(tr -d '\r\n ' < ~/.ssh/cpanel_token.txt)
H="Authorization: cpanel followmetravel:$T"
B=https://followmetravel.ma:2083
api2() { curl -s -H "$H" "$B/json-api/cpanel?cpanel_jsonapi_user=followmetravel&cpanel_jsonapi_apiversion=2&cpanel_jsonapi_module=Fileman&$1"; }
STAMP=$(date +%Y%m%d-%H%M); BK=/home/followmetravel/backups/front-$STAMP
```

1. **Archive** : zipper le **contenu** de `dist/` (sans le dossier lui-même) dans
   `front-$STAMP.zip`, avec des chemins en `/`.
2. **Sauvegarde de l'existant**. Créer `$BK`, puis y copier les fichiers que le zip va écraser
   (`index.html`, `.htaccess`, `seo.php`, `version.json`, `sw.js`, les pages pré-rendues) :
   ```bash
   api2 "cpanel_jsonapi_func=mkdir&path=/home/followmetravel/backups&name=front-$STAMP"
   for f in index.html .htaccess seo.php version.json sw.js; do
     api2 "cpanel_jsonapi_func=fileop&op=copy&sourcefiles=/home/followmetravel/public_html/$f&destfiles=$BK/$f&doubledecode=0"
   done
   ```
3. **Envoi** de l'archive dans `~/deploy` :
   ```bash
   curl -s -H "$H" -F "dir=deploy" -F "overwrite=1" -F "file-1=@front-$STAMP.zip" "$B/execute/Fileman/upload_files"
   ```
   La réponse doit avoir `status: 1` et la liste `uploads`.
4. **Décompression** par-dessus `public_html` :
   ```bash
   api2 "cpanel_jsonapi_func=fileop&op=extract&sourcefiles=/home/followmetravel/deploy/front-$STAMP.zip&destfiles=/home/followmetravel/public_html&doubledecode=0"
   ```
   Le résultat doit valoir `result: 1`, avec autant de lignes « inflating » que de fichiers dans le zip.
5. **Vérifications** (§ 7).
6. **Ménage des anciens `assets`**. Les fichiers versionnés du build précédent restent dans
   `public_html/assets`. Il faut les déplacer, pas les supprimer, vers `$BK/assets-old`, car des
   onglets ouverts peuvent encore les demander quelques minutes :
   ```bash
   curl -s -H "$H" "$B/execute/Fileman/list_files?dir=public_html/assets"   # liste du serveur
   ls dist/assets                                                          # liste du nouveau build
   # obsolètes = présents sur le serveur, absents de dist/assets
   api2 "cpanel_jsonapi_func=mkdir&path=$BK&name=assets-old"
   api2 "cpanel_jsonapi_func=fileop&op=move&sourcefiles=/home/followmetravel/public_html/assets/<fichier>&destfiles=$BK/assets-old/<fichier>&doubledecode=0"
   ```
7. Supprimer l'archive de `~/deploy` une fois le site vérifié.

## 6. Revenir en arrière

1. Copier `$BK/index.html`, `.htaccess`, `seo.php`, `version.json` et `sw.js` dans `public_html`
   (`fileop&op=copy`).
2. Remettre les fichiers de `$BK/assets-old` dans `public_html/assets` (`fileop&op=move`).
3. Contrôler `version.json`, qui doit afficher l'ancien `build`, puis les pages du § 7.

## 7. Vérifications après mise en ligne

- `https://www.followmetravel.ma/version.json` affiche le **nouveau** `build`.
- Pages publiques : `/`, `/search`, `/omra`, une page voyage (`/voyages/<id>`) et `/contact`.
  Elles doivent se charger sans erreur dans la console du navigateur.
- **Parcours de réservation** :
  - `/reserver/<id voyage>` : départs, voyageurs, hôtels avec leurs chambres, récapitulatif ;
  - `/omra/reserver/<id>` : places par pèlerin ;
  - sans envoyer de vraie demande.
- `/dossier/<id>?t=…` : utiliser le lien reçu pour un dossier de test.
- Dashboard (`/dashboard`) :
  - connexion ;
  - Réservations › « Pré-réservations à étudier » ;
  - Paramètres › Agence › « Réservation en ligne » ;
  - éditeur de voyage et éditeur Omra.
- `https://www.followmetravel.ma/sitemap.xml` répond.
- L'application installée (PWA) se met à jour d'elle-même au prochain chargement : elle compare
  `version.json`.

## 8. Règles

- Jamais de jeton ni de secret dans le dépôt, les commandes enregistrées ou les messages.
- Toujours une sauvegarde (`$BK`) avant la décompression.
- Jamais de données de test (`[TEST]`) envoyées en prod ; les essais se font sur la recette
  (`https://api-recette-followmetravel.oneiro-lego.com`).

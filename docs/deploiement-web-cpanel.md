# Déploiement du site web et du dashboard (cPanel)

Le site public et le dashboard forment **une seule application** React/Vite, construite dans `dist/`
et servie par Apache sur l'hébergement cPanel (`public_html`). L'API (NestJS) tourne à part, sur le
cluster OVH : voir `infra/k8s/README.md`.

## 1. Éléments

Depuis le changement de marque (29/11/2026), le site est servi sous **www.asfari.ma**, par un
**nouveau compte cPanel**. L'ancien compte (`followmetravel`) ne garde qu'une redirection 301.
Les deux comptes sont sur le même serveur (`51.68.152.53`).

| Élément | Nouveau site (Asfari Voyage) | Ancien site (redirection) |
|---|---|---|
| cPanel | `https://asfari.ma:2083` (serveur `51.68.152.53`) | `https://followmetravel.ma:2083` |
| Compte | `<compte asfari>` (à renseigner) | `followmetravel` |
| Racine du site | `/home/<compte>/public_html` | `/home/followmetravel/public_html` |
| Dépôt des archives | `/home/<compte>/deploy` | — |
| Sauvegardes | `/home/<compte>/backups/front-AAAAMMJJ-HHMM` | `/home/followmetravel/backups/…` |
| Jeton d'API cPanel | `C:\Users\<vous>\.ssh\cpanel_token_asfari.txt` | `C:\Users\<vous>\.ssh\cpanel_token.txt` |
| Domaine | `www.asfari.ma` (et `asfari.ma` → `www`) | `followmetravel.ma` → `www.asfari.ma` |
| Version en ligne | `https://www.asfari.ma/version.json` | — |

| Élément commun | Valeur |
|---|---|
| Jetons | cPanel › Sécurité › Gérer les jetons d'API. **Hors dépôt**, jamais copiés dans un ticket ou un message |
| En-tête d'appel | `Authorization: cpanel <compte>:<jeton>` |
| API de prod | `https://api.asfari.ma` (depuis le 30/11 ; l'ancien hôte `api-followmetravel.oneiro-lego.com` répond encore pour les webhooks et l'app mobile) — `VITE_API_URL` du build |
| Réécritures Apache | `public/.htaccess` (HTTPS, domaine `www.asfari.ma`, SEO dynamique par `seo.php`, sinon l'application) |
| Redirection de l'ancien site | `infra/cpanel/followmetravel-redirection.htaccess` |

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

## 2 bis. Bascule vers asfari.ma (une seule fois)

Dans cet ordre : chaque étape suppose la précédente.

1. **DNS** : `asfari.ma` et `www.asfari.ma` → `51.68.152.53` (fait).
2. **Certificat** du nouveau compte : cPanel › Sécurité › SSL/TLS Status › « Run AutoSSL », pour
   `asfari.ma` et `www.asfari.ma`. Contrôle : `https://www.asfari.ma` s'ouvre sans alerte.
   `public/.htaccess` laisse passer `/.well-known/` (validation du certificat).
3. **API** (cluster) : appliquer la ConfigMap `api-config` (`FRONT_ORIGINS` avec asfari.ma,
   `SITE_URL`, nom d'expéditeur) **et** le Deployment `api`. Sans `FRONT_ORIGINS`, le site sur
   asfari.ma ne peut plus appeler l'API (CORS) : connexion, réservations, chat.
4. **Site** sur le nouveau compte : `CPANEL_USER=<compte> scripts/deploy-cpanel.sh` (§ 5).
   Tester avec `?apercu` tant que le site est en « Bientôt en ligne ».
5. **Ancien site** : remplacer `public_html/.htaccess` du compte `followmetravel` par
   `infra/cpanel/followmetravel-redirection.htaccess` (après avoir sauvegardé l'ancien).
   Contrôle : `https://www.followmetravel.ma/omra` → 301 vers `https://www.asfari.ma/omra`.
6. **Services externes** : domaines autorisés reCAPTCHA (`asfari.ma`), Google OAuth (écran de
   consentement), Search Console (nouvelle propriété + « Changement d'adresse »), Meta / TikTok.

## 3. Avant de construire

```powershell
Set-Location 'C:\saad\github\followmetravel\followmetravel_v2'   # lettre de lecteur en MAJUSCULE (vitest)
npx vitest run          # tests du site
npx eslint src          # 0 erreur
```

Vérifier aussi que :
- `.env` pointe bien sur l'API de **prod**, pas sur la recette ;
- l'API de prod répond : `curl https://api.asfari.ma/health` doit renvoyer 200.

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

Le script `scripts/deploy-cpanel.sh` enchaîne tout : build, contrôles de `dist/`, archive (sans
les vidéos non suivies de `public/`), sauvegarde de l'existant, envoi, extraction, anciens
`assets` déplacés dans la sauvegarde, contrôle de `version.json`. Le jeton est lu dans le fichier
et n'est jamais affiché.

```bash
CPANEL_USER=<compte> DRY_RUN=1 scripts/deploy-cpanel.sh   # build + archive seulement
CPANEL_USER=<compte> scripts/deploy-cpanel.sh             # mise en ligne
```

Variables : `CPANEL_URL` (défaut `https://asfari.ma:2083`), `CPANEL_TOKEN_FILE`
(défaut `~/.ssh/cpanel_token_asfari.txt`), `SITE_URL` (défaut `https://www.asfari.ma`),
`SKIP_BUILD=1` pour réutiliser `dist/`.

Détail des étapes (équivalent manuel, avec l'ancien compte en exemple) :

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

- `https://www.asfari.ma/version.json` affiche le **nouveau** `build`.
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
- `https://www.asfari.ma/sitemap.xml` répond, avec des adresses en `https://www.asfari.ma/`.
- L'application installée (PWA) se met à jour d'elle-même au prochain chargement : elle compare
  `version.json`.

## 8. Règles

- Jamais de jeton ni de secret dans le dépôt, les commandes enregistrées ou les messages.
- Toujours une sauvegarde (`$BK`) avant la décompression.
- Jamais de données de test (`[TEST]`) envoyées en prod ; les essais se font sur la recette
  (`https://api-recette-followmetravel.oneiro-lego.com`).

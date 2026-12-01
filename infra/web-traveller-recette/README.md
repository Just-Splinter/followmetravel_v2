# Follow Me Traveller — recette

`https://recette-traveller.oneiro-lego.com` : l'app `traveller/` branchée sur l'API de recette
(schéma `recette`, aucun e-mail ni WhatsApp envoyé). Jamais indexée (`X-Robots-Tag: noindex`).
Les pays, signalements et Pass se gèrent dans le dashboard de recette
(`https://recette-followmetravel.oneiro-lego.com/dashboard/traveller/pays`).

## Construire et publier

Depuis la racine du dépôt, Docker démarré :

```bash
TAG=$(git rev-parse --short HEAD)
VITE_API_URL=https://api-recette-followmetravel.oneiro-lego.com \
VITE_MEDIA_URL=https://s3-followmetravel.oneiro-lego.com/followmetravel-recette \
npm run traveller:build
docker build -f infra/web-traveller-recette/Dockerfile -t hamzashoul/followmetravel-web-traveller-recette:$TAG .
docker push hamzashoul/followmetravel-web-traveller-recette:$TAG
# puis newTag de followmetravel/web-traveller-recette dans infra/k8s/recette/kustomization.yaml, et :
kubectl apply -k infra/k8s/recette
```

Pas de `VITE_RECAPTCHA_SITE_KEY` en recette : l'API de recette a `RECAPTCHA_DISABLED`.

## Pays de départ

Après le premier démarrage de l'API (migration 021) :

```bash
kubectl -n followmetravel exec deploy/api-recette -- node dist/cli/seed-traveller.js
```

Quatre pays (Tunisie, Sénégal, Malaisie, Turquie) sont créés **en brouillon**, statut
« à renseigner » : rien n'est publié tant que l'équipe n'a pas renseigné et vérifié la règle.

## Passage en production (followmetravel.ma) — sur feu vert du gérant uniquement

1. API : `TRAVELLER_SITE_URL=https://www.followmetravel.ma` et `https://www.followmetravel.ma`
   dans `FRONT_ORIGINS` (ConfigMap `api-config`), puis l'image de l'API avec la migration 021.
2. reCAPTCHA : ajouter `followmetravel.ma` à la clé v3 (ou en créer une), `VITE_RECAPTCHA_SITE_KEY`.
3. Build : `VITE_API_URL=https://api.asfari.ma VITE_MEDIA_URL=<média prod> npm run traveller:build`.
4. Compte cPanel `followmetravel` : remplacer la page d'annonce (`infra/cpanel/followmetravel-annonce`)
   par `dist-traveller/`, avec un `.htaccess` qui renvoie toute adresse inconnue vers `index.html`
   et garde les jetons de dossier de l'ancien site en 301 vers www.asfari.ma.
5. Plus tard (comptes clients sur followmetravel.ma) : un hôte `api.followmetravel.ma` sur la même
   API, pour que le cookie de session ne soit pas un cookie tiers.

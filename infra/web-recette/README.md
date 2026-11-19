# Site et dashboard de recette

`https://recette-followmetravel.oneiro-lego.com` : le site public et le dashboard (`/dashboard`),
branchés sur l'API de recette (schéma `recette`, comptes `[TEST]`, aucun e-mail ni WhatsApp
envoyé). Jamais indexé (`X-Robots-Tag: noindex`, `robots.txt` fermé).

## Construire et publier

Depuis la racine du dépôt, Docker démarré :

```bash
TAG=$(git rev-parse --short HEAD)
VITE_API_URL=https://api-recette-followmetravel.oneiro-lego.com \
VITE_MEDIA_URL=https://s3-followmetravel.oneiro-lego.com/followmetravel-recette \
VITE_BUILD_ID=recette-$TAG \
npx vite build --outDir dist-recette --emptyOutDir
docker build -f infra/web-recette/Dockerfile -t hamzashoul/followmetravel-web-recette:$TAG .
docker push hamzashoul/followmetravel-web-recette:$TAG
# puis newTag dans infra/k8s/recette/kustomization.yaml, et :
kubectl apply -k infra/k8s/recette
```

`dist-recette/` est ignoré par git. Les variables d'environnement du shell priment sur `.env.local`
(qui pointe sur la prod) : les trois `VITE_*` ci-dessus sont obligatoires.

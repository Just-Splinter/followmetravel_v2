# Infra Kubernetes — followmetravel (cluster OVH)

Namespace `followmetravel` sur le cluster OVH (`KUBECONFIG=C:\saad\oneiro-srv`).

| Composant | Accès interne (depuis l'API) | Accès externe |
|---|---|---|
| PostgreSQL 17 | `postgres.followmetravel.svc.cluster.local:5432` | aucun — `port-forward` |
| MinIO (S3) | `http://minio.followmetravel.svc.cluster.local:9000` | `https://s3-followmetravel.oneiro-lego.com` (lecture d'objets seulement) |
| Console MinIO | `minio:9001` | aucun — `port-forward` |
| API NestJS (`api/`) | `api.followmetravel.svc.cluster.local:3000` | `https://api-followmetravel.oneiro-lego.com` |
| Worker WhatsApp Web (`wweb/`) | `wweb.followmetravel.svc.cluster.local:3100` (API seulement, NetworkPolicy) | aucun |

Bucket : `followmetravel`. Lecture anonyme des objets (`GetObject`) ; listing et
écriture anonymes refusés (403). Les URLs publiques des images ont la forme
`https://s3-followmetravel.oneiro-lego.com/followmetravel/<clé>`.

## Déployer / mettre à jour

```powershell
$env:KUBECONFIG = "C:\saad\oneiro-srv"
kubectl kustomize infra\k8s > $env:TEMP\fmt-infra.yaml
kubectl apply --dry-run=server -f $env:TEMP\fmt-infra.yaml
kubectl apply -f $env:TEMP\fmt-infra.yaml
```

Le Job `minio-bucket-init` est immuable : pour le relancer,
`kubectl -n followmetravel delete job minio-bucket-init` puis ré-appliquer.

## Secrets (hors git)

Créés une seule fois avec des mots de passe aléatoires :

```bash
kubectl -n followmetravel create secret generic postgres-credentials \
  --from-literal=POSTGRES_DB=followmetravel --from-literal=POSTGRES_USER=followmetravel \
  --from-literal=POSTGRES_PASSWORD="$(openssl rand -hex 24)"
kubectl -n followmetravel create secret generic minio-credentials \
  --from-literal=MINIO_ROOT_USER=followmetravel-admin \
  --from-literal=MINIO_ROOT_PASSWORD="$(openssl rand -hex 24)"
```

Lire une valeur :

```powershell
kubectl -n followmetravel get secret postgres-credentials -o jsonpath="{.data.POSTGRES_PASSWORD}" |
  % { [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($_)) }
```

## API

Image `hamzashoul/followmetravel-api:<tag>` (Docker Hub, publique — aucun secret
dedans). Nouvelle version :

```powershell
docker build -t hamzashoul/followmetravel-api:<tag> api
docker push hamzashoul/followmetravel-api:<tag>
# puis newTag: "<tag>" dans infra/k8s/kustomization.yaml, et « Déployer » ci-dessus
kubectl -n followmetravel rollout status deploy/api
```

Les migrations SQL (`api/migrations/*.sql`) s'appliquent au démarrage du pod.

Configuration : ConfigMap `api-config` (dans `api.yaml`) + Secret `api-env` (hors git) :

| Clé de `api-env` | Contenu |
|---|---|
| `DATABASE_URL` | `postgres://followmetravel:<POSTGRES_PASSWORD>@postgres.followmetravel.svc.cluster.local:5432/followmetravel` |
| `SESSION_SECRET` | `openssl rand -hex 32` |
| `SECRETS_ENCRYPTION_KEY` | facultatif, recommandé — `openssl rand -hex 32` : chiffre les clés saisies dans Paramètres → Intégrations (table `app_secrets`). Absente : clé dérivée de `SESSION_SECRET`, dont la rotation oblige alors à ressaisir ces clés. Ne plus la changer une fois posée |
| `S3_ACCESS_KEY` / `S3_SECRET_KEY` | utilisateur MinIO `followmetravel-api` (politique limitée au bucket) |
| `SMTP_URL` | `smtps://noreply%40followmetravel.ma:<mdp>@mail.followmetravel.ma:465` |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` | client OAuth Google (redirect : `<API_PUBLIC_URL>/v1/account/sessions/oauth2/callback/google`) |
| `RECAPTCHA_SECRET` | clé secrète reCAPTCHA v3 (sans elle, `POST /v1/reservations` répond 500) |
| `CRON_TOKEN` | `openssl rand -hex 32` — authentifie le CronJob `payment-reminders` |
| `DOSSIER_LINK_SECRET` | `openssl rand -hex 32` — **obligatoire** : l'API refuse de démarrer sans (`NODE_ENV=production` dans l'image, recette comprise). Signe les liens « dossier » du parcours de réservation (`/dossier/<id>?t=…`). À créer aussi dans `api-env-recette` avant de déployer. Le changer invalide les liens déjà envoyés aux clients |
| `GOOGLE_PLACES_API_KEY` | clé Google Cloud (Places API « New » activée, clé restreinte à cette API) — avis Google de la page d'accueil. Absente : le site garde les témoignages du CMS |
| `DEEPSEEK_API_KEY` | clé DeepSeek — traduction EN/AR des packages et agent IA de l'éditeur (`/v1/ai/translate`, `/v1/ai/package-agent`). Absente : ces fonctions répondent 503 et le dashboard les affiche indisponibles |
| `OPENROUTER_API_KEY` | clé OpenRouter — import PDF → package (`/v1/ai/pdf-package`). Absente : bouton d'import grisé |

`GOOGLE_PLACES_API_KEY`, `DEEPSEEK_API_KEY` et `OPENROUTER_API_KEY` peuvent désormais se gérer depuis le dashboard (**Paramètres → Intégrations**, admin uniquement) : clé chiffrée en base (AES-256-GCM), jamais réaffichée (4 derniers caractères seulement), testée par un appel gratuit au fournisseur, modification journalisée sans la valeur, prise en compte sans redémarrage (≤ 30 s sur les autres pods). La clé du dashboard passe avant celle de `api-env`, qui reste un repli (« Supprimer » dans le dashboard y revient). Une clé publiée par erreur se révoque chez le fournisseur.

Ces clés ne vont **que** dans l'API (`api-env` ou dashboard) : jamais dans le build du front (tout `VITE_*` finit en clair dans le bundle public). Modèles optionnels (ConfigMap ou Secret) : `AI_TRANSLATE_MODEL`, `AI_AGENT_MODEL`, `AI_PDF_MODEL`, `AI_PDF_VISION_MODEL`, essayés avant la chaîne par défaut.

Un import PDF peut durer plusieurs minutes (modèles gratuits, chaîne de repli ; l'API coupe à 280 s) : l'ingress de l'API doit laisser passer, sinon ingress-nginx répond 504 au bout de 60 s — annotations `nginx.ingress.kubernetes.io/proxy-read-timeout: "300"` et `proxy-send-timeout: "300"`.

Modifier une valeur puis redémarrer l'API :

```powershell
kubectl -n followmetravel patch secret api-env --type merge -p '{"stringData":{"SMTP_URL":"smtps://..."}}'
kubectl -n followmetravel rollout restart deploy/api
```

Premier administrateur :

```powershell
kubectl -n followmetravel exec deploy/api -- node dist/cli/create-user.js --email <email> --password <mdp> --name <nom> --admin
```

Smoke test (crée et supprime ses propres données ; deux comptes requis) :
`node api/scripts/smoke.mjs https://api-followmetravel.oneiro-lego.com <admin> <mdp> <client> <mdp>`

### Passage sur api.followmetravel.ma

1. Zone DNS cPanel : enregistrement A `api` → `5.39.71.95`.
2. Ajouter l'hôte `api.followmetravel.ma` à l'Ingress `api` (règle + TLS).
3. `api-config` : `API_PUBLIC_URL=https://api.followmetravel.ma`, `COOKIE_SAMESITE=lax`.
4. Google Cloud : ajouter le nouveau redirect URI.
5. Rebuild du front avec `VITE_API_URL=https://api.followmetravel.ma`.

Tant que l'API est sur `oneiro-lego.com` (site différent du front), le cookie
de session est `SameSite=None` : Safari et les navigateurs qui bloquent les
cookies tiers ne garderont pas la connexion.

## SEO dynamique (`/v1/seo`, site cPanel)

Le SEO du site public (titres, descriptions, contenus indexables, sitemap) suit
le catalogue en temps réel et se gère dans le dashboard (**Configuration → SEO**,
admin et agent). Côté API : module `api/src/seo/`, migration `005_seo.sql`
(tables `seo_overrides`, `seo_agent_runs`, `seo_proposals`, `seo_settings`,
jamais exposées par `/v1/collections`).

- Routes publiques (cache mémoire 5 min, invalidé à chaque écriture SEO) :
  `GET /v1/seo/pages`, `/v1/seo/snapshot?path=…`, `/v1/seo/sitemap.xml`,
  `/v1/seo/indexnow/<clé>.txt`.
- ConfigMap `api-config` (facultatif) : `SITE_URL` (défaut
  `https://www.followmetravel.ma`), `SEO_INDEXNOW=false` pour couper IndexNow.
- Agent IA (`POST /v1/seo/agent/runs`) : ~150 requêtes d'autocomplétion Google
  (sortie HTTP vers `suggestqueries.google.com` depuis le pod), puis un appel
  DeepSeek (clé de Paramètres → Intégrations). Sans clé : recherche seule.
  Une seule analyse à la fois, en mémoire : un redémarrage du pod la passe en
  échec (« interrompue »). L'appel DeepSeek peut durer jusqu'à 4 min, mais la
  route répond tout de suite (le dashboard interroge l'état) : pas de délai
  d'ingress à prévoir.
- IndexNow : à chaque surcharge enregistrée / proposition acceptée, l'URL est
  envoyée à `api.indexnow.org` (5 s maximum, jamais bloquant, résultat visible
  dans l'onglet Indexation). La clé est générée au premier besoin et servie par
  le site à `/<clé>.txt` (publique par conception).

Site cPanel : `public/seo.php` (copié dans `dist/` par Vite) et les règles de
`public/.htaccess` envoient `/`, `/search`, `/omra`, `/contact`, `/voyages/*`,
`/voyages-organises/*`, `/sitemap.xml` et `/<clé IndexNow>.txt` à l'API (cURL,
3 s), avec un cache fichier de 5 min dans `~/seo-cache` (hors `public_html`,
repli : dossier temporaire de PHP). API injoignable : dernier rendu en cache
(24 h), sinon page pré-rendue au build, sinon `app.html`. L'URL de l'API est
écrite au build dans `dist/seo-config.php` (depuis `VITE_API_URL`) : rebuilder
le front si elle change. Un en-tête `X-Seo-Source` (api, cache, stale, static…)
indique l'origine de chaque réponse.

Ordre de mise en production : 1) API (la migration 005 s'applique au
démarrage), 2) front (`npm run build`, puis envoi de `dist/` sur cPanel, y
compris `seo.php`, `seo-config.php` et `.htaccess`). Vérifier ensuite :
`curl -sI https://www.followmetravel.ma/voyages-organises/<slug>` (`X-Seo-Source: api`),
`https://www.followmetravel.ma/sitemap.xml`, puis soumettre le sitemap dans la
Search Console (propriété de domaine : enregistrement TXT dans la zone DNS cPanel).
Vider le cache après un changement urgent : supprimer `~/seo-cache/*.json`.

## Réseaux sociaux (`/v1/social`, dashboard → Configuration → Réseaux)

Publication programmée (Facebook, Instagram, TikTok en direct ; tous les
réseaux via Postiz, au choix réseau par réseau) et mesure des posts, avec
validation humaine obligatoire (l'admin valide ; agent : création et
soumission). Côté API : module `api/src/social/`, migration `006_social.sql`
(tables `social_accounts`, `social_settings`, `social_posts`,
`social_post_targets`, `social_links`, `social_clicks`, `social_metrics`,
jamais exposées par `/v1/collections`). Tout se configure dans le dashboard :
aucune variable d'environnement à ajouter.

- **Planificateur interne** (dans le pod, `replicas: 1`) : toutes les 60 s,
  publie les posts arrivés à échéance (verrou SQL : une cible n'est jamais
  publiée deux fois, même pendant un déploiement où deux pods coexistent) ;
  toutes les 6 h, collecte les métriques Meta des posts de moins de 30 jours ;
  une fois par jour, vérifie les jetons. Échec : nouvel essai à 1 min, 5 min,
  15 min puis 1 h, ensuite « échec » (visible dans le dashboard et le journal
  d'audit). Jeton expiré : compte « expiré », pas de nouvel essai. Une
  publication coupée par un redémarrage passe en échec « à vérifier » (jamais
  republiée d'office). `SOCIAL_SCHEDULER=off` dans `api-config` le coupe.
- **Sortie HTTP** du pod vers `graph.facebook.com` ; Meta télécharge les
  images depuis `MEDIA_PUBLIC_URL` (doit rester joignable depuis Internet ;
  Instagram : JPEG uniquement, vérifié à la saisie).
- **Jetons et App Secret** chiffrés en base avec la même clé que
  Paramètres → Intégrations (`SECRETS_ENCRYPTION_KEY`, sinon dérivée de
  `SESSION_SECRET`) : changer cette clé oblige à ressaisir l'App Secret et à
  reconnecter les comptes. Rien n'est renvoyé au dashboard ni journalisé.

### Application Meta (une fois, dashboard → Réseaux → Connexions)

1. developers.facebook.com : compte développeur, application de type
   **Business**, produit **Facebook Login for Business** (ou Facebook Login).
2. Paramètres → Général : App ID et App Secret à saisir dans le dashboard ;
   **Domaines de l'app** : `api-followmetravel.oneiro-lego.com` (l'hôte
   d'`API_PUBLIC_URL`) et `followmetravel.ma`.
3. Facebook Login → Paramètres : **URI de redirection OAuth valide** =
   `https://api-followmetravel.oneiro-lego.com/v1/social/meta/callback`
   (affichée et copiable dans le dashboard). « Connexion OAuth Web » et
   « Mode strict pour les URI de redirection » activés.
4. Rôles de l'app : l'admin de la Page Facebook doit être administrateur ou
   développeur de l'app (le mode développement suffit pour publier sur ses
   propres comptes, sans revue de l'app). Le compte Instagram doit être
   professionnel et relié à la Page.
5. Dashboard : « Connecter Facebook / Instagram » → autorisation Meta → choix
   de la Page (le compte Instagram lié est ajouté automatiquement).

Au passage sur `api.followmetravel.ma` : changer l'URI de redirection et le
domaine dans l'application Meta, puis reconnecter.

### Liens courts `/go/<code>` (site cPanel)

Chaque post reçoit un lien court par réseau, inséré dans la légende
(`https://www.followmetravel.ma/go/<code>`, Instagram : « Lien dans la bio »
+ le lien). `public/.htaccess` envoie `/go/*` à `seo.php`, qui appelle
`GET /v1/social/go/<code>` (sans cache : chaque clic compte ; IP, navigateur
et référent transmis en `X-Go-*` pour être hachés, jamais stockés en clair),
puis redirige (302) vers la page avec `utm_source=<réseau>&utm_medium=social&utm_campaign=<code du post>`.
Code invalide ou inconnu, API injoignable : redirection vers l'accueil. Les
robots d'aperçu (Facebook, WhatsApp…) ne sont pas comptés. Secours sans
cPanel : `GET /v1/social/go/<code>?redirect=1` (302 direct).

À vérifier après l'envoi de `dist/` sur cPanel (avec un code réel, visible
dans le dashboard) :

```bash
curl -sI https://www.followmetravel.ma/go/<code>      # 302, Location: …utm_source=…, X-Seo-Source: go, Cache-Control: no-store
curl -sI https://www.followmetravel.ma/go/inconnu1    # 302, Location: /, X-Seo-Source: go-home
curl -sI https://www.followmetravel.ma/go/<code>/     # 301 vers /go/<code> (règle « / » final)
curl -sI https://www.followmetravel.ma/omra           # toujours X-Seo-Source: api (DirectorySlash Off intact)
```

Ordre de mise en production : 1) API (migration 006 au démarrage), 2) front
(dashboard + `seo.php` + `.htaccess`). Avant l'API, `/go/*` redirige vers
l'accueil (API en 404), sans erreur.

### Vidéos marketing (`/v1/social/videos`, dashboard → Réseaux → éditeur de post)

Diaporamas générés **dans le pod de l'API** (gratuit, sans service tiers) à
partir des photos du catalogue : 1080×1920 (Reels / TikTok / Shorts),
1080×1080 ou 1920×1080, 30 i/s, H.264 high yuv420p `+faststart`, 10 à 45 s,
zoom lent, fondus enchaînés, textes FR ou AR (ouverture, une scène par photo,
prix, dates, fin avec logo), musique facultative (AAC). Module
`api/src/social/video/`, migration `007_social_video.sql` (table
`social_videos`). Aucune variable d'environnement à ajouter.

- **Image** : `ffmpeg` de Debian (`apt --no-install-recommends`) et les polices
  Noto Sans + Noto Sans Arabic (`api/assets/fonts/`, licence OFL) ; les textes
  sont rendus par sharp (librsvg + pango : mise en forme de l'arabe et sens
  de lecture), pas par `drawtext`. `FONTCONFIG_FILE` est posé par le
  Dockerfile ; cache fontconfig dans `/tmp`.
- **Mémoire / disque** : un rendu à la fois (file en mémoire, 5 en attente au
  plus → 429), coupé au bout de 5 min. Photos préparées par sharp, puis un
  processus ffmpeg par scène (2 à 4 images ouvertes, fondu enchaîné inclus)
  et assemblage sans réencodage : la mémoire ne dépend pas du nombre de
  photos. Fichiers de travail dans `/tmp` (l'`emptyDir` de `api.yaml`, racine
  en lecture seule ; ~50 Mo par rendu), supprimés après chaque rendu, même en
  erreur. `MALLOC_ARENA_MAX=2` (Dockerfile) limite la fragmentation mémoire de
  sharp. Pic mesuré en conteneur limité à 1 Go : **518 Mo** pour 45 s en
  1080×1920, 10 photos 4K et musique (rendu seul, sans le reste de l'API) —
  la limite `1Gi` suffit, ne pas la baisser. Le rendu prend du CPU (x264
  `veryfast`, 2 fils) : prévoir 1 à 3 min selon la charge du nœud.
- **Résultat** : MP4 + vignette JPEG dans MinIO (`video-<id>.mp4|jpg`, URL
  publique `MEDIA_PUBLIC_URL`). Photos et musique lues dans MinIO (réseau
  interne), uniquement si elles viennent du stockage du site.
- **Redémarrage** : un rendu en cours ou en attente passe en « échec » (à
  relancer depuis le dashboard), jamais relancé d'office.
- **Publication** : un post peut porter **une** vidéo (jamais mêlée à des
  images) → Instagram : Reel (`media_type=REELS`, attente du traitement
  jusqu'à ~5 min, puis `media_publish`) ; Facebook : vidéo de Page
  (`POST graph-video.facebook.com/{page}/videos` avec `file_url`). Meta
  télécharge le MP4 depuis `MEDIA_PUBLIC_URL`. Mode manuel (TikTok, YouTube,
  LinkedIn…) : le dashboard exporte le MP4. Aucune permission Meta en plus
  (`instagram_content_publish`, `pages_manage_posts` suffisent).
- **Musiques** : fichiers audio (MP3, M4A, AAC, WAV, 15 Mo au plus) envoyés
  par `/v1/storage/files` (admin + agent) ; bibliothèque dans les réglages du
  module (`PUT /v1/social/settings { music: [{ url, title, credit }] }`,
  admin). L'équipe doit détenir les droits d'utilisation des pistes.

Après déploiement, vérifier dans le pod :

```powershell
kubectl -n followmetravel exec deploy/api -- ffmpeg -hide_banner -version
kubectl -n followmetravel top pod -l app=api    # pendant un rendu
```

### TikTok (publication directe, dashboard → Réseaux → Connexions)

Module `api/src/social/` (`tiktok.client.ts`), migration
`009_social_tiktok_postiz.sql` (colonnes `refresh_token_enc`,
`refresh_expires_at` des comptes ; `provider`, `options`, `notice`,
`publish_id`, `sent_at` des cibles ; statut `sent_to_inbox`). Aucune variable
d'environnement : Client key et Client secret saisis dans le dashboard
(secret chiffré comme l'App Secret Meta, jamais renvoyé). **Sortie HTTP** du
pod vers `open.tiktokapis.com` et `open-upload.tiktokapis.com`.

- **Vidéo uniquement** (MP4 rendu par le module Vidéos). L'API lit le MP4
  dans MinIO et l'envoie elle-même (`FILE_UPLOAD`, morceaux de 10 Mo, en
  mémoire, 300 Mo au plus) : aucune vérification de domaine nécessaire. Le
  mode photo (exige `PULL_FROM_URL` + domaine vérifié) n'est pas pris en
  charge.
- **Mode « Brouillon dans l'app » (`inbox`, défaut)** : la vidéo arrive dans
  la boîte de réception de l'app TikTok (`video.upload`) ; l'utilisateur la
  finalise et la publie depuis l'app (la légende n'est pas transmise par
  TikTok dans ce mode : la copier depuis l'export). Cible en
  `sent_to_inbox`, puis `published` toute seule quand TikTok signale la
  publication (suivi 48 h), ou à la main (« marquer publié »). 5 brouillons
  en attente au plus sur 24 h (limite TikTok).
- **Mode « Publication directe » (`direct`)** : `video.publish`,
  `creator_info` relu avant chaque envoi (visibilités permises,
  interactions désactivées, durée max), visibilité choisie dans l'éditeur
  (aucune valeur par défaut). **Application non auditée** : visibilité
  forcée `SELF_ONLY` (avertissement sur la cible), le compte TikTok doit
  être **privé** (sinon `unaudited_client_can_only_post_to_private_accounts`),
  nombre d'utilisateurs limité par jour ; « contenu de marque » impossible.
  Cocher « Audit TikTok accordé » seulement une fois l'audit obtenu.
- **Jetons** : accès ≈ 2 h (rafraîchi par le planificateur 30 min avant
  l'expiration), rafraîchissement ≈ 180 jours, renouvelé à chaque fois
  (TikTok invalide l'ancien : un seul rafraîchissement à la fois, verrou
  SQL). Refus du rafraîchissement : compte « expiré », à reconnecter. Les
  durées viennent des réponses de TikTok (`expires_in`,
  `refresh_expires_in`), jamais codées en dur.
- **Suivi** : après l'envoi, statut lu quelques secondes puis par le
  planificateur (30 s → 15 min, 1 h au plus) ; une vidéo acceptée par TikTok
  n'est jamais renvoyée (pas de doublon) — au-delà d'1 h, échec « à
  vérifier ».

Portail https://developers.tiktok.com (une fois) :

1. Compte développeur, **Manage apps → Connect an app** (plateforme **Web**) :
   icône, nom, catégorie, description, **Terms of Service URL** et
   **Privacy Policy URL** (pages du site), **Web/Desktop URL** =
   `https://www.followmetravel.ma`.
2. **Products** : ajouter **Login Kit** et **Content Posting API** (activer
   « Direct Post » pour le mode direct). Login Kit → **Redirect URI** =
   `https://api-followmetravel.oneiro-lego.com/v1/social/tiktok/callback`
   (affichée et copiable dans le dashboard, https, à l'identique, sans
   paramètre).
3. **Scopes** : `user.info.basic`, `video.upload`, `video.publish` ;
   facultatif `video.list` (mesure des vues : cocher aussi « video.list » dans
   le dashboard avant de connecter).
4. **Sandbox** (avant l'audit) : ajouter le compte TikTok de l'agence en
   « Target users » ; copier le Client key / Client secret de la sandbox
   (ou de production) dans le dashboard.
5. Dashboard : « Connecter TikTok » → autorisation (accepter toutes les
   autorisations, sinon `reason=scope`).
6. Pour publier en public : **Submit for review** (audit Content Posting
   API) avec une vidéo de démonstration du dashboard : compte publiant
   affiché, choix de la visibilité sans valeur par défaut, interactions,
   divulgation du contenu commercial, aperçu, consentement avant l'envoi.

Au passage sur `api.followmetravel.ma` : changer la Redirect URI dans l'app
TikTok, puis reconnecter.

### Postiz (fournisseur optionnel, réseau par réseau)

Pour chaque réseau, le dashboard choisit **direct** (API de la plateforme :
Facebook, Instagram, TikTok), **Postiz** (YouTube, LinkedIn et X ne sont
automatiques que par là) ou **à la main**. Postiz cloud
(`https://api.postiz.com/public/v1`) ou instance auto-hébergée
(`https://<domaine>/api/public/v1`, https publique uniquement). Clé API
(Postiz → Settings → Public API) saisie dans le dashboard, chiffrée, jamais
renvoyée ni journalisée. **Sortie HTTP** du pod vers l'hôte Postiz.

- Les comptes sociaux se connectent **dans Postiz** ; le dashboard liste les
  comptes (`GET /integrations`, cache 2 min) et l'admin choisit le compte
  par réseau.
- Publication : à l'heure prévue, **notre planificateur** envoie les médias
  (`POST /upload`, multipart, lus dans MinIO) puis crée le post en
  `type: "now"`. Choix délibéré (plutôt que `schedule` chez Postiz) : la
  validation humaine, l'annulation, l'heure et les nouveaux essais restent
  chez nous. Statut suivi par `GET /posts` (un appel pour tous les posts
  en attente, toutes les 2 min au moins) : `PUBLISHED` → URL du post
  (`releaseURL`), `ERROR` → nouvel essai (1, 5, 15, 60 min) avec le message
  de la plateforme ; sans réponse après 6 h : échec « à vérifier ».
- TikTok via Postiz : mêmes choix que l'éditeur (visibilité, interactions,
  divulgation commerciale) ; mode « Brouillon » = `UPLOAD` (Postiz l'annonce
  « publié » : la cible passe en `sent_to_inbox`, à publier dans l'app sous
  24 h). L'audit à considérer est celui de l'app TikTok de Postiz.
- Limites Postiz : ≈ 100 créations de posts par heure en cloud (la
  spécification OpenAPI annonce même 30 requêtes / heure) ; corps de
  `/posts` ≤ 50 Mo. Métriques : `GET /analytics/post/{id}` (10 posts par
  collecte).

### IA pour créer les posts (`/v1/social/ai/compose`, `/v1/social/agent/runs`)

Deux usages, équipe (admin + agent), **jamais de publication sans
validation humaine** :

- **« Créer avec l'IA »** (éditeur de post) : `POST /v1/social/ai/compose`
  à partir d'un package (et d'un départ précis), d'une destination, de
  l'Omra ou d'un texte libre → légendes par réseau (FR, AR ou bilingue FR
  puis AR), hashtags, photos du catalogue, faits utilisés, créneau libre
  suggéré, pré-remplissage vidéo. Rien n'est enregistré.
- **Agent Réseaux** (onglet Posts) : `POST /v1/social/agent/runs` (202, une
  exécution à la fois, suivie dans `GET /v1/social/agent/runs[/:id]`)
  choisit les sujets de la semaine (départs dans 7 à 60 jours, priorité aux
  places restantes faibles et aux départs garantis, Omra selon la saison,
  nouveautés, destinations peu mises en avant ; jamais un sujet publié ou
  programmé depuis moins de 14 jours), rédige comme « Créer avec l'IA » et
  crée des **brouillons** (`source = agent:<id>`, justification, créneaux du
  plan répartis sur 7 jours). Nombre de posts = plan (posts/semaine des
  réseaux activés, regroupés en posts multi-réseaux).

Côté API : `api/src/social/social.ai.ts` (règles pures), `social.agent.ts`,
`social.agent.controller.ts`, migration `012_social_agent.sql` (table
`social_agent_runs`, colonne `social_posts.rationale`). Aucune variable
d'environnement à ajouter.

- **Modèle** : fonction « Agent Réseaux » (`socialAgent`) dans Paramètres →
  Intégrations → Modèles IA (DeepSeek `deepseek-chat` par défaut, repli
  `deepseek/deepseek-chat` via OpenRouter ; `AI_AGENT_MODEL` sert de défaut
  comme pour l'agent SEO). Sans clé : 503 « configurez un modèle dans
  Paramètres → Intégrations ». Sortie HTTP déjà ouverte (DeepSeek,
  OpenRouter).
- **Chiffres vérifiés** : prix « à partir de », dates, places restantes,
  durée, inclusions viennent du catalogue (mêmes calculs que le SEO et le
  pré-remplissage vidéo) ; tout nombre d'une légende doit figurer dans ces
  faits (ou être l'année en cours / suivante, chiffres arabes compris),
  aucune promesse de visa, « dernières places » seulement si le départ a
  **au plus 6 places restantes** (capacité saisie dans le package moins les
  réservations actives). Légende rejetée : une seule nouvelle rédaction,
  puis avertissement (compose) ou réseau écarté du brouillon (agent).
- **Lancement automatique** : réglage `socialAgent: { autoWeekly, day,
  hour }` de `PUT /v1/social/settings` (admin ; heure du fuseau des
  réglages, Maroc par défaut ; défaut : désactivé, dimanche 18:00). Le
  planificateur Réseaux (chaque minute) lance l'exécution à l'heure — une
  seule fois par semaine, même avec deux pods (`week_key` unique) ;
  rattrapage dans les 24 h si l'API était arrêtée. Ensuite notification
  push « Posts proposés à valider » (`social_drafts_ready`, activée par
  défaut pour admin et agent). `SOCIAL_SCHEDULER=off` coupe aussi ce
  lancement.
- **Redémarrage** pendant une exécution : passée en « échec » (à relancer),
  les brouillons déjà créés restent.

Ordre de mise en production : 1) API (migration 012 au démarrage), 2)
dashboard. Avant l'API, le dashboard affiche « Disponible après la mise à
jour de l'API » (404). Après le déploiement : Paramètres → Intégrations →
Modèles IA → « Agent Réseaux » → Tester, puis un « Créer avec l'IA » sur un
package avec départs et relecture des légendes FR et AR.


## WhatsApp Web (worker `wweb/`, dashboard → WhatsApp → Automatisations)

Fournisseur WhatsApp optionnel : le numéro de l'agence connecté par QR code
(whatsapp-web.js + Chromium). Guide d'usage : `docs/whatsapp-web.md`. Tant que
le dashboard reste sur « API officielle (Kapso) », le worker ne sert à rien
(il peut tourner sans session).

- `wweb.yaml` : Deployment `wweb` (replicas 1, stratégie `Recreate` : jamais deux
  navigateurs sur la même session), PVC `wweb-session` (1 Gi, session WhatsApp),
  Service ClusterIP `wweb:3100` **sans Ingress**, NetworkPolicy : seuls les pods
  `app=api` le joignent. Mémoire : 300 Mi demandés, 900 Mi au plus.
- Requêtes API ⇄ worker signées dans les deux sens (HMAC-SHA256, horodatage ±5 min)
  avec **le même** `WWEB_SHARED_SECRET`. Le navigateur ne voit jamais l'adresse
  du worker ni le secret.
- L'API reçoit les messages sur `POST /v1/whatsapp/wweb/inbound` (appel interne :
  une requête passée par l'Ingress est refusée).

Mise en place (une fois, secret aléatoire jamais affiché) :

```bash
S=$(openssl rand -hex 32)
kubectl -n followmetravel create secret generic wweb-env --from-literal=WWEB_SHARED_SECRET="$S"
# même valeur dans le Secret de l'API (WWEB_URL est déjà dans api-config) :
kubectl -n followmetravel patch secret api-env --type merge -p "{\"stringData\":{\"WWEB_SHARED_SECRET\":\"$S\"}}"
unset S
```

Image (publique, sans secret ni session), puis « Déployer » ci-dessus :

```powershell
docker build -t hamzashoul/followmetravel-wweb:<tag> wweb
docker push hamzashoul/followmetravel-wweb:<tag>
# newTag de followmetravel/wweb dans infra/k8s/kustomization.yaml, puis appliquer
kubectl -n followmetravel rollout status deploy/wweb
kubectl -n followmetravel rollout restart deploy/api   # relit WWEB_SHARED_SECRET
```

Connexion : dashboard → WhatsApp → Automatisations → « Fournisseur WhatsApp » →
WhatsApp Web, puis scanner le QR code avec le téléphone de l'agence (WhatsApp ›
Appareils connectés › Connecter un appareil). Journaux sans texte ni numéro en
clair : `kubectl -n followmetravel logs deploy/wweb`.

Perte du volume = nouveau scan (aucune autre donnée dedans). WhatsApp change
régulièrement son site : QR code qui ne vient plus ou envois en échec → nouvelle
version de whatsapp-web.js dans `wweb/package.json`, nouvelle image.

## Pièces sensibles (bucket MinIO privé)

Passeports, reçus de paiement, certificats de vaccin, justificatifs de dépense et
photos des pèlerins (app mobile, `purpose` de `POST /v1/storage/files`) vont dans
le bucket `followmetravel-private` (`S3_PRIVATE_BUCKET`), **sans lecture anonyme**.
L'équipe les ouvre par un lien signé de 10 minutes (`GET /v1/files/:id/url`,
journalisé), servi par l'API (`GET /v1/files/:id/content`).

À faire une fois, avant de déployer cette version (rien n'est appliqué automatiquement) :

```sh
kubectl -n followmetravel delete job minio-bucket-init --ignore-not-found
kubectl -n followmetravel apply -f minio.yaml          # crée le bucket privé (mc anonymous set none)
kubectl -n followmetravel apply -f api.yaml            # S3_PRIVATE_BUCKET
# vérifier : la lecture anonyme du bucket privé doit être refusée
curl -sI https://<media>/followmetravel-private/<id>   # 403 attendu
```

Puis migrer les pièces déjà envoyées dans le bucket public (aperçu d'abord) :

```sh
kubectl -n followmetravel exec deploy/api -- node dist/cli/move-sensitive-files.js --dry-run
kubectl -n followmetravel exec deploy/api -- node dist/cli/move-sensitive-files.js --apply
```

La sauvegarde nocturne (`media-backup`) copie aussi le bucket privé (`/backups/media-private`).

## Tâches planifiées (`cronjobs.yaml`, heure de Casablanca)

| CronJob | Quand | Rôle |
|---|---|---|
| `payment-reminders` | 08:00 | Rappels d'échéance et relances de retard (règles : dashboard → Paramètres → Agence). Appelle l'API avec `CRON_TOKEN` (clé du Secret `api-env`). |
| `postgres-backup` | 02:30 | `pg_dump` compressé dans le volume `backups`, 14 jours conservés. |
| `media-backup` | 03:00 | Copie miroir du bucket MinIO dans le volume `backups`. |

Lancer une tâche à la main : `kubectl -n followmetravel create job manuel-1 --from=cronjob/postgres-backup`

### Sauvegardes

Le volume `backups` est sur le même nœud que la base : il protège d'une erreur
de manipulation, **pas d'une panne du serveur**. Le copier régulièrement ailleurs :

```powershell
$pod = kubectl -n followmetravel run backup-copy --image=busybox:1.37 --restart=Never --overrides='{\"spec\":{\"volumes\":[{\"name\":\"b\",\"persistentVolumeClaim\":{\"claimName\":\"backups\"}}],\"containers\":[{\"name\":\"c\",\"image\":\"busybox:1.37\",\"command\":[\"sleep\",\"600\"],\"volumeMounts\":[{\"name\":\"b\",\"mountPath\":\"/backups\"}]}]}}'
kubectl -n followmetravel cp backup-copy:/backups .\backups-followmetravel
kubectl -n followmetravel delete pod backup-copy
```

Restaurer un dump : `gunzip -c dump.sql.gz | kubectl -n followmetravel exec -i postgres-0 -- psql -U followmetravel -d followmetravel`
(sur une base vide, ou après accord : le dump recrée les tables).

## Accès depuis un poste

```powershell
kubectl -n followmetravel port-forward svc/postgres 5432:5432   # psql / DBeaver / Prisma
kubectl -n followmetravel port-forward svc/minio 9001:9001      # console http://localhost:9001
```

## Notes

- Image MinIO : `pgsty/minio` (fork maintenu). MinIO Inc. ne publie plus
  d'images publiques (quay.io/minio et docker.io/minio → 401).
- Stockage `local-path` sur l'unique nœud : **pas de réplication**. Prévoir une
  sauvegarde (pg_dump + `mc mirror`) avant la mise en production.
- Volumes en `Retain` : supprimer le StatefulSet ne supprime pas les données.

## Recette (E2E de l'app mobile)

Même namespace et mêmes serveurs que la prod, mais **isolée** :

- **PostgreSQL** : schéma `recette`, rôle `fmt_recette` (propriétaire du schéma, `search_path = recette`).
  Ce rôle ne peut lire **aucune** table du schéma `public` (la prod) — vérifié aussi par `seed-e2e`.
- **MinIO** : buckets `followmetravel-recette` (lecture publique) et `followmetravel-recette-private`,
  utilisateur `fmt-recette-api` limité à ces deux buckets (Job `minio-recette-init`).
- **API** : Deployment `api-recette`, https://api-recette-followmetravel.oneiro-lego.com.
  Pas de `SMTP_URL` (aucun email), WhatsApp et réseaux coupés, reCAPTCHA désactivé, pas de CronJob.
- Manifestes à part : `infra/k8s/recette/` (**non inclus** dans le déploiement de la prod).
- **WhatsApp Web** : worker `wweb-recette` à lui (session, volume, secret `wweb-env-recette`), joignable par
  `api-recette` seulement : il ne peut pas utiliser le numéro de la prod. **replicas 0** par défaut (mémoire
  du nœud) ; pour un test avec un numéro de **test** : `kubectl -n followmetravel scale deploy/wweb-recette --replicas=1`,
  QR code scanné depuis le dashboard branché sur la recette, puis `--replicas=0`.

Création (une seule fois, mots de passe aléatoires jamais affichés) :

```bash
P=$(openssl rand -hex 24)
W=$(openssl rand -hex 32)   # secret API ⇄ worker WhatsApp Web de la recette
kubectl -n followmetravel exec -i postgres-0 -- sh -c 'psql -v ON_ERROR_STOP=1 -q -U "$POSTGRES_USER" -d "$POSTGRES_DB"' <<SQL
CREATE ROLE fmt_recette LOGIN PASSWORD '$P' CONNECTION LIMIT 20;
CREATE SCHEMA recette AUTHORIZATION fmt_recette;
ALTER ROLE fmt_recette SET search_path = recette;
REVOKE CREATE ON SCHEMA public FROM fmt_recette;
SQL
kubectl -n followmetravel create secret generic api-env-recette \
  --from-literal=DATABASE_URL="postgres://fmt_recette:${P}@postgres.followmetravel.svc.cluster.local:5432/followmetravel" \
  --from-literal=SESSION_SECRET="$(openssl rand -hex 32)" --from-literal=SECRETS_ENCRYPTION_KEY="$(openssl rand -hex 32)" \
  --from-literal=S3_ACCESS_KEY=fmt-recette-api --from-literal=S3_SECRET_KEY="$(openssl rand -hex 24)" \
  --from-literal=CRON_TOKEN="$(openssl rand -hex 32)" --from-literal=DOSSIER_LINK_SECRET="$(openssl rand -hex 32)" \
  --from-literal=E2E_PASSWORD="E2e-$(openssl rand -hex 8)" --from-literal=WWEB_SHARED_SECRET="$W"
kubectl -n followmetravel create secret generic wweb-env-recette --from-literal=WWEB_SHARED_SECRET="$W"
unset P W
kubectl apply -k infra/k8s/recette
```

Données de test (`[TEST]`, comptes `e2e-admin|agent|compta@test.followmetravel.ma`, mot de passe `E2E_PASSWORD`) :

```bash
kubectl -n followmetravel exec deploy/api-recette -- env NODE_ENV=recette node dist/cli/seed-e2e.js seed
kubectl -n followmetravel exec deploy/api-recette -- env NODE_ENV=recette node dist/cli/seed-e2e.js purge
```

Nouvelle image : changer `newTag` dans `infra/k8s/recette/kustomization.yaml` puis `kubectl apply -k infra/k8s/recette`.
Supprimer la recette : `kubectl delete -k infra/k8s/recette`, `kubectl -n followmetravel delete secret api-env-recette`,
puis `DROP SCHEMA recette CASCADE; DROP ROLE fmt_recette;` et `mc rb --force` des deux buckets.

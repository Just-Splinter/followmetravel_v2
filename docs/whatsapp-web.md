# WhatsApp Web (QR code) — guide de l'agence

Le dashboard peut envoyer les messages WhatsApp de deux façons ; **une seule est active à la fois**
(WhatsApp → Automatisations → « Fournisseur WhatsApp ») :

| | API officielle (Kapso) | WhatsApp Web (QR code) |
|---|---|---|
| Numéro | numéro connecté à l'API de Meta | **le numéro de l'agence**, relié comme un ordinateur |
| Messages envoyés par l'agence d'elle-même | modèles approuvés par Meta | textes locaux, modifiables dans le dashboard |
| Fenêtre de 24 h | oui | non (mais voir les garde-fous) |
| Risque de blocage | aucun lié à l'outil | **réel** : WhatsApp n'autorise pas l'automatisation |

Les conversations, l'inbox, l'assistant, les consentements (suivi de dossier, offres) et les heures
calmes sont les mêmes avec les deux.

## Connecter le numéro

1. WhatsApp → Automatisations → « Fournisseur WhatsApp » : choisir **WhatsApp Web**, cocher
   « J'ai compris » (risque de blocage), puis « Utiliser ce fournisseur ».
2. Bloc « Connexion WhatsApp Web » : un QR code s'affiche (sinon, cliquer sur **Redémarrer**).
3. Sur le téléphone de l'agence : WhatsApp › **Appareils connectés** › **Connecter un appareil**,
   viser le QR code. L'état passe à « Connecté » avec le numéro.
4. Cocher « Envois WhatsApp activés » et enregistrer.
5. Relire les **textes des notifications** (repris de `docs/whatsapp-modeles.md`, mêmes variables),
   puis activer les notifications voulues dans « Notifications du dossier ».

Le téléphone doit rester allumé et connecté à Internet. Il apparaît dans « Appareils connectés »
sous le nom « Asfari Voyage » (« Follow Me Travel » avant le nouveau scan du QR) : ne pas le supprimer. Les messages écrits directement sur le
téléphone apparaissent dans l'inbox (l'assistant se met alors en pause).

## Garde-fous (WhatsApp → Automatisations → Garde-fous anti-blocage)

| Règle | Par défaut | Bornes |
|---|---|---|
| Attente aléatoire entre deux notifications | 8 à 20 s | 5 à 300 s |
| Notifications automatiques par heure | 25 | 1 à 60 |
| Notifications automatiques par 24 h glissantes | 120 | 1 à 300 |
| Relances commerciales (« Réservation abandonnée ») | **coupées** | à activer à vos risques |
| Échecs d'affilée avant suspension | 3 | 2 à 10 |

Toujours appliqué :

- jamais de message à un numéro qui ne nous a pas écrit, **sauf** une notification de suivi de
  son propre dossier (option « Plus prudent » : même pas celle-ci) ;
- accord « suivi de mon dossier sur WhatsApp » obligatoire, accord « offres » pour une relance ;
- heures calmes : envoi repoussé ;
- une notification à la fois, avec une frappe simulée de quelques secondes ;
- plafond atteint : les notifications attendent dans la file (rien n'est perdu).

Les réponses de l'équipe à un client qui écrit ne sont ni espacées ni plafonnées (seule la frappe
simulée ajoute 1 à 4 secondes).

## Si l'appareil est déconnecté, ou le numéro bloqué

Le gérant reçoit une notification « WhatsApp Web suspendu » et les envois s'arrêtent.

- **Appareil déconnecté** (supprimé du téléphone, session expirée) : cliquer sur **Redémarrer**,
  scanner le nouveau QR code. Les envois reprennent seuls.
- **Échecs répétés** : vérifier le téléphone (Internet, WhatsApp à jour), puis **Reprendre les
  envois**. Si cela recommence, revenir à l'API officielle (ci-dessous).
- **Numéro restreint par WhatsApp** (« conditions d'utilisation ») : ne pas insister ni relancer
  d'envois. Ouvrir WhatsApp sur le téléphone et suivre la procédure de demande de réexamen ; en
  attendant, passer sur l'API officielle (Kapso) ou répondre à la main depuis le téléphone.
- **Déconnecter volontairement** : bouton **Déconnecter** (l'appareil disparaît du téléphone, la
  session est effacée).

## Revenir à l'API officielle (Kapso)

WhatsApp → Automatisations → « Fournisseur WhatsApp » → **API officielle (Kapso)** → « Utiliser ce
fournisseur ». Les notifications utilisent de nouveau les modèles Meta (onglet Modèles) ; une
notification déjà en file pour WhatsApp Web ne trouve pas de modèle Meta et n'est pas envoyée (motif
dans la file d'envoi). Pensez ensuite à **Déconnecter** WhatsApp Web si le numéro ne doit plus
être relié.

## Technique (pour l'équipe technique)

- Worker `wweb/` (whatsapp-web.js + Chromium), session sur un volume : `infra/k8s/wweb.yaml`,
  secrets et déploiement : `infra/k8s/README.md` (« WhatsApp Web »). Recette : worker et session
  séparés, jamais le numéro de la prod.
- API ⇄ worker : requêtes signées (HMAC, `WWEB_SHARED_SECRET`), worker joignable par l'API
  seulement. Le navigateur ne voit ni l'adresse du worker ni le secret.
- Messages reçus et accusés (envoyé, distribué, lu) : `POST /v1/whatsapp/wweb/inbound`, même
  traitement que les webhooks Kapso. Pas de média téléchargé : une photo ou une note vocale
  apparaît comme « [Photo] », « [Message vocal] » (à voir sur le téléphone).

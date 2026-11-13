-- Module « Réseaux » : TikTok (Login Kit + Content Posting API) et Postiz
-- (fournisseur de publication optionnel, choisi réseau par réseau).
-- Réglages (social_settings, clé → JSON, rien à créer ici) : tiktok_app
-- (client key, client secret chiffré, mode inbox | direct, audit accordé),
-- tiktok_oauth (connexion en cours : nonce à usage unique), postiz (clé API
-- chiffrée, URL de l'API), providers (par réseau : direct | postiz | manual
-- et compte Postiz choisi).

-- TikTok : jeton d'accès court (≈ 2 h, token_enc / token_expires_at) et jeton
-- de rafraîchissement (≈ 180 jours, renouvelé à chaque rafraîchissement),
-- chiffré comme token_enc (AES-256-GCM, données authentifiées propres).
ALTER TABLE social_accounts
  ADD COLUMN refresh_token_enc   text,
  ADD COLUMN refresh_expires_at  timestamptz;

-- Cibles :
--  provider    : direct | postiz | manual, figé à la validation ;
--  options     : réglages propres au réseau (TikTok : confidentialité,
--                interactions, divulgation commerciale, couverture) ;
--  notice      : information lisible (brouillon envoyé dans l'app TikTok,
--                publication privée forcée…) ;
--  publish_id  : identifiant de suivi chez le fournisseur (publish_id TikTok,
--                id du post Postiz) : une fois posé, la cible n'est plus
--                jamais renvoyée, seulement suivie (pas de doublon) ;
--  sent_at     : début du suivi (envoi accepté par le fournisseur).
-- Nouveau statut de cible et de post : « sent_to_inbox » (brouillon déposé
-- dans l'app TikTok, à finaliser par l'utilisateur).
ALTER TABLE social_post_targets
  ADD COLUMN provider    text,
  ADD COLUMN options     jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN notice      text,
  ADD COLUMN publish_id  text,
  ADD COLUMN sent_at     timestamptz;

-- Suivi des envois en cours (planificateur).
CREATE INDEX social_targets_follow_idx ON social_post_targets (next_attempt_at)
  WHERE publish_id IS NOT NULL AND status IN ('publishing', 'sent_to_inbox');

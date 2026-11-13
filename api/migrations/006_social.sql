-- Module « Réseaux » (api/src/social) : comptes connectés (Meta), réglages,
-- posts et leurs déclinaisons par réseau, liens courts et clics, métriques.
-- Tables dédiées, lues et écrites uniquement par SocialService /
-- SocialPublisher : jamais exposées par /v1/collections.

-- Comptes connectés : une Page Facebook, le compte Instagram professionnel lié.
-- token_enc : jeton de Page chiffré (AES-256-GCM, même chiffrement que
-- app_secrets, réseau + identifiant en données authentifiées). Vidé à la
-- déconnexion. Le jeton en clair n'est jamais stocké ni renvoyé.
CREATE TABLE social_accounts (
  id                text        PRIMARY KEY,
  network           text        NOT NULL,                         -- facebook | instagram | …
  external_id       text        NOT NULL,                         -- id de Page / id utilisateur IG
  name              text        NOT NULL DEFAULT '',
  avatar            text,
  token_enc         text,
  token_expires_at  timestamptz,                                  -- NULL : n'expire pas (jeton de Page)
  scopes            text[]      NOT NULL DEFAULT '{}',
  status            text        NOT NULL DEFAULT 'connected',     -- connected | expired | error | disconnected
  last_error        text,
  meta              jsonb       NOT NULL DEFAULT '{}'::jsonb,     -- username IG, Page liée…
  connected_by      text,
  connected_at      timestamptz NOT NULL DEFAULT now(),
  checked_at        timestamptz,
  updated_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (network, external_id)
);

-- Réglages (clé → valeur JSON) : meta_app (App ID, secret chiffré, version
-- de l'API Graph), plans (par réseau), timezone, meta_oauth (connexion en
-- cours : nonce à usage unique), meta_pending (Pages proposées après
-- l'autorisation, jetons chiffrés, 30 min).
CREATE TABLE social_settings (
  name        text        PRIMARY KEY,
  value       jsonb       NOT NULL,
  updated_at  timestamptz NOT NULL DEFAULT now(),
  updated_by  text
);

-- Posts : un contenu validé par un humain, décliné par réseau (targets).
CREATE TABLE social_posts (
  id                text        PRIMARY KEY,
  title             text        NOT NULL DEFAULT '',
  status            text        NOT NULL DEFAULT 'draft',
    -- draft | pending | approved | scheduled | publishing | published | failed | cancelled
  scheduled_at      timestamptz,                                  -- UTC
  created_by        text,
  created_by_name   text,
  approved_by       text,
  approved_at       timestamptz,
  rejection_reason  text,
  source            text        NOT NULL DEFAULT 'manual',        -- manual | catalog:* (phase 2)
  link_url          text,                                         -- page du site ciblée (sans UTM)
  media             text[]      NOT NULL DEFAULT '{}',            -- URLs publiques (MEDIA_PUBLIC_URL)
  campaign          text        NOT NULL UNIQUE,                  -- utm_campaign (minuscules)
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX social_posts_status_idx ON social_posts (status, scheduled_at);
CREATE INDEX social_posts_scheduled_idx ON social_posts (scheduled_at);

CREATE TABLE social_post_targets (
  id                text        PRIMARY KEY,
  post_id           text        NOT NULL REFERENCES social_posts (id) ON DELETE CASCADE,
  network           text        NOT NULL,
  account_id        text        REFERENCES social_accounts (id) ON DELETE SET NULL,
  caption           text        NOT NULL DEFAULT '',
  format            text        NOT NULL DEFAULT 'square',        -- square | portrait | landscape | vertical
  status            text        NOT NULL DEFAULT 'draft',         -- mêmes valeurs que le post
  mode              text        NOT NULL DEFAULT 'manual',        -- auto | manual
  attempts          integer     NOT NULL DEFAULT 0,
  next_attempt_at   timestamptz,
  locked_at         timestamptz,                                  -- passage en « publishing »
  external_post_id  text,
  external_url      text,
  published_at      timestamptz,
  last_error        text,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (post_id, network)
);
-- Planificateur : cibles automatiques à publier.
CREATE INDEX social_targets_due_idx ON social_post_targets (status, mode, next_attempt_at);
CREATE INDEX social_targets_published_idx ON social_post_targets (published_at) WHERE status = 'published';

-- Liens courts (www.followmetravel.ma/go/<code>) : un par post et par réseau.
CREATE TABLE social_links (
  code        text        PRIMARY KEY,                            -- base62, 7 caractères
  post_id     text        NOT NULL REFERENCES social_posts (id) ON DELETE CASCADE,
  network     text        NOT NULL,
  target_url  text        NOT NULL,                               -- avec utm_source / utm_medium / utm_campaign
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (post_id, network)
);

-- Clics : jamais l'IP ni le navigateur en clair (HMAC avec une clé du serveur),
-- référent réduit à son origine. Robots (aperçus de liens) non comptés.
CREATE TABLE social_clicks (
  id        bigserial   PRIMARY KEY,
  code      text        NOT NULL REFERENCES social_links (code) ON DELETE CASCADE,
  at        timestamptz NOT NULL DEFAULT now(),
  ua_hash   text,
  ip_hash   text,
  referrer  text
);
CREATE INDEX social_clicks_code_at_idx ON social_clicks (code, at);
CREATE INDEX social_clicks_at_idx ON social_clicks (at);

-- Métriques plateforme (insights Meta), une ligne par collecte.
CREATE TABLE social_metrics (
  id           bigserial   PRIMARY KEY,
  target_id    text        NOT NULL REFERENCES social_post_targets (id) ON DELETE CASCADE,
  fetched_at   timestamptz NOT NULL DEFAULT now(),
  impressions  integer,
  reach        integer,
  likes        integer,
  comments     integer,
  shares       integer,
  saves        integer,
  clicks       integer
);
CREATE INDEX social_metrics_target_idx ON social_metrics (target_id, fetched_at DESC);

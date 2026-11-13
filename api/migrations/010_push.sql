-- Notifications Web Push (api/src/push) : standard Web Push + VAPID, sans
-- service tiers. Phase 1 : notifications de l'équipe (audience « staff »).
-- Phase 2 (visiteurs et clients, audience « public ») : mêmes tables —
-- centres d'intérêt, consentement, campagnes, clics.
-- Tables lues et écrites uniquement par PushService : jamais exposées par
-- /v1/collections.

-- Réglages (clé → valeur JSON) :
--   vapid  : { publicKey, privateKeyEnc, createdAt, createdBy } — clé privée
--            chiffrée (AES-256-GCM, même chiffrement que app_secrets, clé
--            publique en données authentifiées). Créées à la première
--            utilisation, régénérables depuis le dashboard (admin).
--   config : { subject } — contact « mailto: » ou « https: » envoyé aux
--            services push (par défaut : l'email de la fiche agence).
CREATE TABLE push_settings (
  name        text        PRIMARY KEY,
  value       jsonb       NOT NULL,
  updated_at  timestamptz NOT NULL DEFAULT now(),
  updated_by  text
);

-- Abonnements : un par navigateur (endpoint unique). user_id : compte
-- connecté au moment de l'abonnement (NULL : visiteur anonyme, phase 2).
-- endpoint, p256dh et auth ne sont jamais renvoyés au dashboard (seulement
-- un libellé d'appareil et une empreinte de l'endpoint).
CREATE TABLE push_subscriptions (
  id               text        PRIMARY KEY,
  endpoint         text        NOT NULL UNIQUE,
  p256dh           text        NOT NULL,                        -- clé publique P-256 du navigateur (base64url)
  auth             text        NOT NULL,                        -- secret d'authentification (base64url, 16 octets)
  user_id          text        REFERENCES users (id) ON DELETE CASCADE,
  audience         text        NOT NULL DEFAULT 'public' CHECK (audience IN ('staff', 'public')),
  lang             text        NOT NULL DEFAULT 'fr',
  interests        jsonb       NOT NULL DEFAULT '{}'::jsonb,    -- phase 2 : { destinations: [...], omra: true, … }
  user_agent       text,                                        -- court (navigateur + système), pour reconnaître l'appareil
  consent_at       timestamptz,                                 -- phase 2 : consentement explicite (loi 09-08)
  vapid_key        text,                                        -- clé publique VAPID utilisée à l'abonnement
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  last_success_at  timestamptz,
  last_failure_at  timestamptz,
  failure_count    integer     NOT NULL DEFAULT 0,               -- échecs consécutifs (remis à 0 au premier succès)
  last_error       text
);
CREATE INDEX push_subscriptions_user_idx ON push_subscriptions (audience, user_id);

-- Préférences de l'équipe : une ligne par membre et par événement modifié
-- (sans ligne : valeur par défaut du catalogue selon le rôle).
-- scope : all (tous les dossiers) | mine (seulement mes dossiers, et ceux
-- qui n'ont pas encore de conseiller).
CREATE TABLE push_prefs (
  user_id     text        NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  event       text        NOT NULL,
  enabled     boolean     NOT NULL,
  scope       text        NOT NULL DEFAULT 'all' CHECK (scope IN ('all', 'mine')),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, event)
);

-- Historique : notifications d'événements de l'équipe, tests, et (phase 2)
-- campagnes composées dans le dashboard, avec programmation et validation.
CREATE TABLE push_messages (
  id               text        PRIMARY KEY,
  kind             text        NOT NULL,                        -- event | test | campaign
  event            text,                                        -- type d'événement (kind = event)
  title            text        NOT NULL,
  body             text        NOT NULL DEFAULT '',
  image            text,
  url              text,                                        -- page ouverte au clic (chemin du site)
  audience         text        NOT NULL DEFAULT 'staff' CHECK (audience IN ('staff', 'public')),
  segment          jsonb       NOT NULL DEFAULT '{}'::jsonb,    -- destinataires visés (membres, centres d'intérêt, langue…)
  status           text        NOT NULL DEFAULT 'draft',
    -- draft | pending | approved | scheduled | sending | sent | failed | cancelled
  scheduled_at     timestamptz,
  sent_at          timestamptz,
  dedupe_key       text        UNIQUE,                          -- un même événement n'est notifié qu'une fois
  recipients       integer     NOT NULL DEFAULT 0,               -- appareils visés
  sent_count       integer     NOT NULL DEFAULT 0,
  failed_count     integer     NOT NULL DEFAULT 0,
  clicked_count    integer     NOT NULL DEFAULT 0,
  created_by       text,
  created_by_name  text,
  approved_by      text,
  approved_at      timestamptz,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX push_messages_created_idx ON push_messages (created_at DESC);
CREATE INDEX push_messages_status_idx ON push_messages (status, scheduled_at);

-- Clics sur une notification (ping du service worker, jeton signé) : un par
-- message et par appareil.
CREATE TABLE push_clicks (
  id               bigserial   PRIMARY KEY,
  message_id       text        NOT NULL REFERENCES push_messages (id) ON DELETE CASCADE,
  subscription_id  text,                                        -- sans clé étrangère : l'abonnement peut disparaître, le clic reste
  action           text,                                        -- bouton d'action cliqué (vide : la notification elle-même)
  clicked_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (message_id, subscription_id)
);

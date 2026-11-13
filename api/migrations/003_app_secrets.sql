-- Clés des services externes (DeepSeek, OpenRouter, Google Places) saisies
-- depuis le dashboard (Paramètres → Intégrations). Table dédiée, lue
-- uniquement par SecretsService : jamais exposée par /v1/collections.
-- value_enc : AES-256-GCM, « v1:<iv>:<tag>:<chiffré> » (base64), IV aléatoire
-- par valeur, nom de la clé en données authentifiées (une valeur ne peut pas
-- être recopiée sous un autre nom). La valeur en clair n'est jamais stockée.
CREATE TABLE app_secrets (
  name        text        PRIMARY KEY,
  value_enc   text        NOT NULL,
  -- 4 derniers caractères, pour reconnaître la clé dans le dashboard
  last4       text,
  updated_at  timestamptz NOT NULL DEFAULT now(),
  updated_by  text
);

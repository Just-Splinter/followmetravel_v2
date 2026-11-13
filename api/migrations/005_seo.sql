-- SEO dynamique (module api/src/seo) : surcharges des pages publiques,
-- exécutions et propositions de l'agent IA, réglages (clé IndexNow, envois).
-- Tables dédiées, lues et écrites uniquement par SeoService / SeoAgentService :
-- jamais exposées par /v1/collections.

-- Champs SEO modifiés par l'équipe, par clé de page (home, search, omra,
-- contact, package:<id>, destination:<id>). Un champ absent = valeur par défaut
-- calculée par l'API à partir du catalogue.
CREATE TABLE seo_overrides (
  key         text        PRIMARY KEY,
  fields      jsonb       NOT NULL DEFAULT '{}'::jsonb,
  updated_at  timestamptz NOT NULL DEFAULT now(),
  updated_by  text
);

-- Exécutions de l'agent IA (recherche de mots-clés puis propositions).
-- Exécution en mémoire : un redémarrage de l'API la passe en « failed ».
CREATE TABLE seo_agent_runs (
  id             text        PRIMARY KEY,
  status         text        NOT NULL DEFAULT 'running',  -- running | done | failed
  step           text        NOT NULL DEFAULT 'research',
  research       jsonb       NOT NULL DEFAULT '{"keywords":[]}'::jsonb,
  opportunities  jsonb       NOT NULL DEFAULT '[]'::jsonb,
  error          text,
  started_at     timestamptz NOT NULL DEFAULT now(),
  finished_at    timestamptz,
  created_by     text
);
CREATE INDEX seo_agent_runs_started_idx ON seo_agent_runs (started_at DESC);

-- Propositions de l'agent : jamais appliquées sans validation de l'équipe.
CREATE TABLE seo_proposals (
  id               text        PRIMARY KEY,
  run_id           text        NOT NULL REFERENCES seo_agent_runs (id) ON DELETE CASCADE,
  key              text        NOT NULL,
  current          jsonb       NOT NULL DEFAULT '{}'::jsonb,
  proposed         jsonb       NOT NULL DEFAULT '{}'::jsonb,
  rationale        text        NOT NULL DEFAULT '',
  target_keywords  jsonb       NOT NULL DEFAULT '[]'::jsonb,
  status           text        NOT NULL DEFAULT 'pending',  -- pending | accepted | rejected
  created_at       timestamptz NOT NULL DEFAULT now(),
  decided_at       timestamptz,
  decided_by       text
);
CREATE INDEX seo_proposals_status_idx ON seo_proposals (status, created_at DESC);

-- Réglages SEO (clé → valeur JSON) : indexnow_key (générée au premier
-- besoin, publique par conception), indexnow_pings (derniers envois).
CREATE TABLE seo_settings (
  name        text        PRIMARY KEY,
  value       jsonb       NOT NULL,
  updated_at  timestamptz NOT NULL DEFAULT now()
);

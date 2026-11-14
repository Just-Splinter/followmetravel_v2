-- Module « Réseaux » : IA pour créer les posts (api/src/social/social.ai.ts,
-- social.agent.ts). « Créer avec l'IA » (POST /v1/social/ai/compose) ne
-- stocke rien ; l'Agent Réseaux propose les posts de la semaine en
-- BROUILLONS (jamais soumis ni publiés automatiquement) et suit ses
-- exécutions ici. Réglage du lancement automatique hebdomadaire :
-- social_settings « social_agent » ({ autoWeekly, day, hour }, rien à créer).
-- Table lue et écrite uniquement par SocialAgentService : jamais exposée par
-- /v1/collections.

-- Exécutions de l'Agent Réseaux (en mémoire dans le pod, suivies en base :
-- un redémarrage de l'API passe une exécution « running » en « failed »).
CREATE TABLE social_agent_runs (
  id               text        PRIMARY KEY,
  status           text        NOT NULL DEFAULT 'running',     -- running | done | failed
  step             text        NOT NULL DEFAULT 'topics',      -- topics | writing | drafts | done
  kind             text        NOT NULL DEFAULT 'manual',      -- manual | weekly
  -- Exécution automatique : lundi (AAAA-MM-JJ, heure du Maroc) de la semaine
  -- visée. Unique : une seule exécution automatique par semaine, même avec
  -- deux pods (verrou SQL). NULL pour un lancement à la main.
  week_key         text        UNIQUE,
  done             integer     NOT NULL DEFAULT 0,             -- progression : posts rédigés
  total            integer     NOT NULL DEFAULT 0,             -- posts prévus par le plan
  summary          jsonb       NOT NULL DEFAULT '{}'::jsonb,   -- sujets retenus, brouillons créés, modèle
  errors           jsonb       NOT NULL DEFAULT '[]'::jsonb,   -- messages lisibles (sans secret)
  created_by       text,
  created_by_name  text,
  started_at       timestamptz NOT NULL DEFAULT now(),
  finished_at      timestamptz
);
CREATE INDEX social_agent_runs_started_idx ON social_agent_runs (started_at DESC);
-- Une seule exécution en cours à la fois (deux clics, deux pods).
CREATE UNIQUE INDEX social_agent_runs_running_idx ON social_agent_runs (status) WHERE status = 'running';

-- Posts proposés par l'agent : source = 'agent:<id de l'exécution>' et
-- justification du sujet (pourquoi ce départ, cette destination…).
ALTER TABLE social_posts ADD COLUMN rationale text;
CREATE INDEX social_posts_source_idx ON social_posts (source);

-- Conversations clients : WhatsApp (via Kapso.ai) et chat du site
-- (« FollowmeAgent »), un seul modèle avec une colonne `channel`
-- ('whatsapp' | 'web'). Kapso n'est que la couche WhatsApp : contacts,
-- conversations, messages, décisions de l'agent et consentements sont chez
-- nous (api/src/chat, api/src/whatsapp). Tables lues et écrites uniquement
-- par ces modules : jamais exposées par /v1/collections.

-- Réglages (clé → valeur JSON) : connection (phoneNumberId, wabaId, numéro
-- affiché), triggers (déclencheur → { enabled, template, language }), agent
-- (persona, modes par intention et par canal, seuils, horaires, outils),
-- routing (pause après une réponse humaine, SLA), quiet_hours, webchat.
CREATE TABLE chat_settings (
  key         text        PRIMARY KEY,
  value       jsonb       NOT NULL,
  updated_at  timestamptz NOT NULL DEFAULT now(),
  updated_by  text
);

-- Contacts. Identité WhatsApp : BSUID (business_scoped_user_id) d'abord,
-- numéro E.164 ensuite (nullable : Meta peut ne plus l'envoyer). Visiteur du
-- site : web_visitor_id (identifiant anonyme du navigateur).
-- Consentements séparés (loi 09-08, règles Meta) : suivi de dossier
-- (utility) et offres (marketing), chacun avec date, source et texte accepté.
CREATE TABLE chat_contacts (
  id                       text        PRIMARY KEY,
  bsuid                    text        UNIQUE,
  parent_bsuid             text,
  username                 text,
  wa_id                    text,
  phone_e164               text,
  web_visitor_id           text        UNIQUE,
  profile_name             text,
  email                    text,
  user_id                  text,
  client_id                text,
  lang                     text,
  interests                jsonb       NOT NULL DEFAULT '[]'::jsonb,
  last_inbound_at          timestamptz,
  utility_opt_in_at        timestamptz,
  utility_opt_in_source    text,
  utility_opt_in_proof     text,
  utility_opt_out_at       timestamptz,
  marketing_opt_in_at      timestamptz,
  marketing_opt_in_source  text,
  marketing_opt_in_proof   text,
  -- unknown | opted_in | opted_out | stopped (« Arrêter les promotions » dans WhatsApp)
  marketing_status         text        NOT NULL DEFAULT 'unknown',
  marketing_pref_seq       bigint,
  blocked                  boolean     NOT NULL DEFAULT false,
  tags                     jsonb       NOT NULL DEFAULT '[]'::jsonb,
  created_at               timestamptz NOT NULL DEFAULT now(),
  updated_at               timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX chat_contacts_phone_idx ON chat_contacts (phone_e164);
CREATE INDEX chat_contacts_user_idx ON chat_contacts (user_id);

-- Conversations. owner : agent (l'assistant prépare les réponses) | human
-- (un conseiller a pris la main) | none. csw_expires_at : fin de la fenêtre
-- de 24 h de WhatsApp (message libre possible avant, modèle obligatoire après).
-- agent_due_at : tour de l'agent programmé (regroupe les messages envoyés
-- d'affilée en une seule réponse) ; pris par un seul pod (FOR UPDATE SKIP LOCKED).
CREATE TABLE chat_conversations (
  id                        text        PRIMARY KEY,
  channel                   text        NOT NULL CHECK (channel IN ('whatsapp', 'web')),
  kapso_id                  text        UNIQUE,
  contact_id                text        NOT NULL REFERENCES chat_contacts (id) ON DELETE CASCADE,
  status                    text        NOT NULL DEFAULT 'open',     -- open | closed
  owner                     text        NOT NULL DEFAULT 'agent',    -- agent | human | none
  assigned_to               text,
  agent_paused_until        timestamptz,
  agent_disabled            boolean     NOT NULL DEFAULT false,      -- interrupteur par conversation
  agent_due_at              timestamptz,
  agent_running_since       timestamptz,
  csw_expires_at            timestamptz,
  source                    text,                                    -- ref | booking | site | whatsapp…
  ref_code                  text,
  package_id                text,
  web_session_id            text,
  page                      text,
  reservation_id            text,
  intent                    text,
  summary                   text,
  handoff_reason            text,
  handoff_at                timestamptz,
  callback_at               timestamptz,
  lead_client_id            text,
  booking_links             integer     NOT NULL DEFAULT 0,
  unread                    integer     NOT NULL DEFAULT 0,
  last_message_at           timestamptz,
  last_inbound_at           timestamptz,
  last_outbound_at          timestamptz,
  first_response_at         timestamptz,
  first_agent_response_at   timestamptz,
  first_human_response_at   timestamptz,
  sla_notified_for          timestamptz,
  created_at                timestamptz NOT NULL DEFAULT now(),
  updated_at                timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX chat_conversations_contact_idx ON chat_conversations (contact_id, created_at DESC);
CREATE INDEX chat_conversations_last_idx ON chat_conversations (last_message_at DESC NULLS LAST);
CREATE INDEX chat_conversations_due_idx ON chat_conversations (agent_due_at) WHERE agent_due_at IS NOT NULL;
CREATE INDEX chat_conversations_channel_idx ON chat_conversations (channel, created_at);

-- Messages (fil complet, deux canaux). origin : contact | agent |
-- human_dashboard | human_kapso (réponse depuis l'inbox Kapso) | system |
-- campaign. internal : note interne de l'équipe, jamais envoyée.
CREATE TABLE chat_messages (
  id               text        PRIMARY KEY,
  conversation_id  text        NOT NULL REFERENCES chat_conversations (id) ON DELETE CASCADE,
  channel          text        NOT NULL,
  wamid            text        UNIQUE,
  client_msg_id    text,
  direction        text        NOT NULL CHECK (direction IN ('in', 'out', 'note')),
  type             text        NOT NULL DEFAULT 'text',
  body             text        NOT NULL DEFAULT '',
  media_url        text,
  media_key        text,
  media_type       text,
  transcript       text,
  template_name    text,
  category         text,
  -- received | pending | sent | delivered | read | failed
  status           text        NOT NULL DEFAULT 'received',
  error_code       text,
  error_title      text,
  origin           text        NOT NULL DEFAULT 'contact',
  author_id        text,
  author_name      text,
  agent_run_id     text,
  created_at       timestamptz NOT NULL DEFAULT now(),
  sent_at          timestamptz,
  delivered_at     timestamptz,
  read_at          timestamptz,
  UNIQUE (conversation_id, client_msg_id)
);
CREATE INDEX chat_messages_conv_idx ON chat_messages (conversation_id, created_at);
CREATE INDEX chat_messages_created_idx ON chat_messages (created_at);

-- Exécutions de l'agent (trace complète, réservée à l'administrateur) :
-- entrée, appels d'outils (entrées et sorties), réponse proposée, contrôle
-- du validateur, décision (pending | sent | edited | rejected | handoff |
-- blocked | auto_sent | simulated | error), modèle, tokens, coût, latence.
CREATE TABLE chat_agent_runs (
  id                 text        PRIMARY KEY,
  conversation_id    text        REFERENCES chat_conversations (id) ON DELETE CASCADE,
  channel            text        NOT NULL,
  mode               text        NOT NULL,                     -- suggestion | auto | simulation
  input              jsonb       NOT NULL DEFAULT '{}'::jsonb,
  tool_calls         jsonb       NOT NULL DEFAULT '[]'::jsonb,
  proposed_reply     text,
  final_reply        text,
  intent             text,
  lang               text,
  decision           text        NOT NULL DEFAULT 'pending',
  decided_by         text,
  decided_at         timestamptz,
  validator          jsonb       NOT NULL DEFAULT '{}'::jsonb,
  handoff_reason     text,
  provider           text,
  model              text,
  tokens_in          integer     NOT NULL DEFAULT 0,
  tokens_out         integer     NOT NULL DEFAULT 0,
  cost_usd           numeric(12, 6),
  latency_ms         integer,
  error              text,
  created_at         timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX chat_agent_runs_conv_idx ON chat_agent_runs (conversation_id, created_at DESC);
CREATE INDEX chat_agent_runs_created_idx ON chat_agent_runs (created_at DESC);

-- Base de connaissances validée par l'équipe (FAQ), en français, arabe et darija.
CREATE TABLE chat_knowledge (
  id             text        PRIMARY KEY,
  topic          text        NOT NULL,
  question       text        NOT NULL,
  answer_fr      text        NOT NULL DEFAULT '',
  answer_ar      text        NOT NULL DEFAULT '',
  answer_darija  text        NOT NULL DEFAULT '',
  tags           jsonb       NOT NULL DEFAULT '[]'::jsonb,
  validated      boolean     NOT NULL DEFAULT false,
  updated_at     timestamptz NOT NULL DEFAULT now(),
  updated_by     text
);

-- Codes [ref:XXXXXX] du bouton WhatsApp du site : le message pré-rempli porte
-- un code court qui relie la conversation au voyage consulté et à la visite.
CREATE TABLE chat_refs (
  code        text        PRIMARY KEY,
  package_id  text,
  session_id  text,
  page        text,
  departure   text,
  pax         integer,
  created_at  timestamptz NOT NULL DEFAULT now()
);

-- Modèles WhatsApp (synchronisés depuis Meta via Kapso) et correspondance de
-- leurs variables avec nos données (mapping : [{ component, key, source }]).
CREATE TABLE wa_templates (
  id          text        PRIMARY KEY,
  meta_id     text,
  name        text        NOT NULL,
  language    text        NOT NULL,
  category    text        NOT NULL DEFAULT 'UTILITY',
  status      text        NOT NULL DEFAULT 'PENDING',
  quality     text,
  rejected_reason text,
  components  jsonb       NOT NULL DEFAULT '[]'::jsonb,
  mapping     jsonb       NOT NULL DEFAULT '[]'::jsonb,
  synced_at   timestamptz,
  updated_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (name, language)
);

-- File d'envoi des notifications WhatsApp : dedupe_key unique (un même
-- événement ne part qu'une fois, même avec deux pods), heure d'envoi
-- (heures calmes), essais. status : pending | sending | sent | failed |
-- skipped | cancelled.
CREATE TABLE wa_outbox (
  id               text        PRIMARY KEY,
  dedupe_key       text        NOT NULL UNIQUE,
  trigger          text,
  contact_id       text        REFERENCES chat_contacts (id) ON DELETE CASCADE,
  reservation_id   text,
  template_name    text,
  language         text,
  category         text,
  payload          jsonb       NOT NULL DEFAULT '{}'::jsonb,
  scheduled_for    timestamptz NOT NULL DEFAULT now(),
  status           text        NOT NULL DEFAULT 'pending',
  attempts         integer     NOT NULL DEFAULT 0,
  last_error       text,
  message_id       text,
  wamid            text,
  locked_at        timestamptz,
  created_by       text,
  created_at       timestamptz NOT NULL DEFAULT now(),
  sent_at          timestamptz
);
CREATE INDEX wa_outbox_due_idx ON wa_outbox (status, scheduled_for);

-- Webhooks Kapso reçus : X-Idempotency-Key unique (Kapso renvoie deux fois au
-- plus), corps conservé pour un nouveau traitement si un pod tombe en route.
CREATE TABLE wa_webhook_events (
  idempotency_key  text        PRIMARY KEY,
  event            text        NOT NULL,
  payload          jsonb       NOT NULL,
  status           text        NOT NULL DEFAULT 'received',   -- received | processing | done | failed
  attempts         integer     NOT NULL DEFAULT 0,
  error            text,
  received_at      timestamptz NOT NULL DEFAULT now(),
  processed_at     timestamptz
);
CREATE INDEX wa_webhook_events_status_idx ON wa_webhook_events (status, received_at);

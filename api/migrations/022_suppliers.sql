-- Follow Me Traveller — lot 2, intégration des fournisseurs (revente).
--
-- Chaque fournisseur (hôtels, vols, activités, transferts) a un connecteur en
-- code (api/src/suppliers/connectors) ; tout ce qui est métier se règle dans la
-- Console : accès (chiffrés), règles de revente, taux de change, et mapping de
-- ses codes vers notre modèle. Un code inconnu part dans la file « à mapper » :
-- tant qu'il n'est pas relié, l'offre n'est jamais montrée au client.

CREATE TABLE IF NOT EXISTS suppliers (
  id                text PRIMARY KEY CHECK (id ~ '^[a-z0-9][a-z0-9-]{1,39}$'),
  name              text NOT NULL,
  kind              text NOT NULL CHECK (kind IN ('hotel', 'flight', 'activity', 'transfer')),
  connector         text NOT NULL,
  environment       text NOT NULL DEFAULT 'test' CHECK (environment IN ('test', 'live')),
  enabled           boolean NOT NULL DEFAULT false,
  priority          integer NOT NULL DEFAULT 100,
  currency          text NOT NULL DEFAULT 'EUR' CHECK (currency ~ '^[A-Z]{3}$'),
  settings          jsonb NOT NULL DEFAULT '{}'::jsonb,
  credentials_enc   text,
  credentials_last4 text,
  last_test_at      timestamptz,
  last_test_ok      boolean,
  last_test_message text,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now()
);

-- Taux vers le dirham (1 unité de la devise = rate_to_mad DH) et marge de change.
CREATE TABLE IF NOT EXISTS supplier_fx_rates (
  currency        text PRIMARY KEY CHECK (currency ~ '^[A-Z]{3}$'),
  rate_to_mad     numeric(12, 6) NOT NULL CHECK (rate_to_mad > 0),
  margin_percent  numeric(6, 2) NOT NULL DEFAULT 0 CHECK (margin_percent BETWEEN 0 AND 50),
  updated_by      text,
  updated_at      timestamptz NOT NULL DEFAULT now()
);

-- Règles de revente : la plus précise s'applique (fournisseur + pays > fournisseur > pays > générale).
CREATE TABLE IF NOT EXISTS supplier_markups (
  id            text PRIMARY KEY,
  supplier_id   text REFERENCES suppliers(id) ON DELETE CASCADE,
  kind          text NOT NULL CHECK (kind IN ('hotel', 'flight', 'activity', 'transfer')),
  country_code  text CHECK (country_code IS NULL OR country_code ~ '^[A-Z]{2}$'),
  percent       numeric(6, 2) NOT NULL DEFAULT 0 CHECK (percent BETWEEN 0 AND 200),
  fixed_mad     numeric(12, 2) NOT NULL DEFAULT 0 CHECK (fixed_mad >= 0),
  unit          text NOT NULL DEFAULT 'booking' CHECK (unit IN ('booking', 'person', 'night', 'person_night')),
  updated_by    text,
  updated_at    timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS supplier_markups_scope_idx
  ON supplier_markups (coalesce(supplier_id, ''), kind, coalesce(country_code, ''));

-- Mapping : code du fournisseur → valeur de notre modèle.
--   destination : « TN » ou « TN:Hammamet »     hotel : « catalog:<id> » ou « supplier »
--   room / board / status : code de notre vocabulaire (suppliers.model.ts)
CREATE TABLE IF NOT EXISTS supplier_mappings (
  id              text PRIMARY KEY,
  supplier_id     text NOT NULL REFERENCES suppliers(id) ON DELETE CASCADE,
  entity          text NOT NULL CHECK (entity IN ('destination', 'hotel', 'room', 'board', 'status')),
  external_code   text NOT NULL,
  external_label  text NOT NULL DEFAULT '',
  internal_value  text,
  status          text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'mapped', 'ignored')),
  sample          jsonb NOT NULL DEFAULT '{}'::jsonb,
  seen_count      integer NOT NULL DEFAULT 1,
  first_seen_at   timestamptz NOT NULL DEFAULT now(),
  last_seen_at    timestamptz NOT NULL DEFAULT now(),
  mapped_by       text,
  mapped_at       timestamptz,
  UNIQUE (supplier_id, entity, external_code)
);
CREATE INDEX IF NOT EXISTS supplier_mappings_queue_idx ON supplier_mappings (status, entity, last_seen_at DESC);

-- Journal des appels (les 30 derniers jours suffisent ; purge par la tâche quotidienne plus tard).
CREATE TABLE IF NOT EXISTS supplier_logs (
  id           bigserial PRIMARY KEY,
  supplier_id  text NOT NULL REFERENCES suppliers(id) ON DELETE CASCADE,
  operation    text NOT NULL,
  ok           boolean NOT NULL,
  duration_ms  integer NOT NULL DEFAULT 0,
  summary      text NOT NULL DEFAULT '',
  created_by   text,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS supplier_logs_idx ON supplier_logs (supplier_id, created_at DESC);

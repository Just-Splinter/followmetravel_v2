-- Follow Me Traveller (traveller/, followmetravel.ma) — lot 1.
--
-- Pays et conditions d'entrée pour le passeport marocain : une ligne par pays
-- (décision « destination = pays »). Textes en jsonb {fr, en, ar} ; le français
-- est obligatoire, les autres langues retombent sur lui. Une règle n'est
-- visible du public qu'une fois publiée ; « verified_at » date la dernière
-- vérification par l'équipe (affichée au voyageur).
CREATE TABLE IF NOT EXISTS traveller_countries (
  code            text PRIMARY KEY CHECK (code ~ '^[A-Z]{2}$'),
  slug            text NOT NULL UNIQUE,
  name            jsonb NOT NULL DEFAULT '{}'::jsonb,
  region          text NOT NULL DEFAULT '',
  entry_status    text NOT NULL DEFAULT 'unknown'
                  CHECK (entry_status IN ('visa_free', 'evisa', 'visa_on_arrival', 'visa', 'unknown')),
  max_stay_days   integer CHECK (max_stay_days IS NULL OR max_stay_days BETWEEN 1 AND 365),
  requirements    jsonb NOT NULL DEFAULT '[]'::jsonb,
  notes           jsonb NOT NULL DEFAULT '{}'::jsonb,
  summary         jsonb NOT NULL DEFAULT '{}'::jsonb,
  cities          jsonb NOT NULL DEFAULT '[]'::jsonb,
  source_url      text NOT NULL DEFAULT '',
  hero_image      text NOT NULL DEFAULT '',
  hero_credit     text NOT NULL DEFAULT '',
  from_price_mad  integer CHECK (from_price_mad IS NULL OR from_price_mad >= 0),
  published       boolean NOT NULL DEFAULT false,
  verified_at     timestamptz,
  verified_by     text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);

-- Signalements des voyageurs (délais de rendez-vous visa, pièces demandées,
-- refus, passage à l'arrivée). Modérés par l'équipe avant d'être comptés.
-- Aucune donnée personnelle : l'IP n'est gardée que hachée, pour limiter la cadence.
CREATE TABLE IF NOT EXISTS traveller_reports (
  id            text PRIMARY KEY,
  country_code  text NOT NULL REFERENCES traveller_countries(code) ON DELETE CASCADE,
  kind          text NOT NULL CHECK (kind IN ('appointment_delay', 'documents', 'refusal', 'arrival')),
  city          text NOT NULL DEFAULT '',
  days          integer CHECK (days IS NULL OR days BETWEEN 0 AND 365),
  text          text NOT NULL DEFAULT '',
  lang          text NOT NULL DEFAULT 'fr',
  status        text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  ip_hash       text NOT NULL DEFAULT '',
  moderated_by  text,
  moderated_at  timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS traveller_reports_country_idx ON traveller_reports (country_code, status, created_at DESC);
CREATE INDEX IF NOT EXISTS traveller_reports_ip_idx ON traveller_reports (ip_hash, created_at DESC);

-- Follow Me Pass : activé par un conseiller sur une réservation existante
-- (documents, collection « reservations »). Le client l'ouvre avec un lien
-- dont le jeton est propre au Pass (consultation seule).
CREATE TABLE IF NOT EXISTS traveller_passes (
  reservation_id  text PRIMARY KEY,
  active          boolean NOT NULL DEFAULT true,
  advisor         text NOT NULL DEFAULT '',
  emergency       jsonb NOT NULL DEFAULT '[]'::jsonb,
  activated_at    timestamptz NOT NULL DEFAULT now(),
  activated_by    text,
  updated_at      timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS traveller_pass_alerts (
  id              text PRIMARY KEY,
  reservation_id  text NOT NULL REFERENCES traveller_passes(reservation_id) ON DELETE CASCADE,
  level           text NOT NULL DEFAULT 'info' CHECK (level IN ('info', 'action', 'resolved')),
  title           text NOT NULL,
  body            text NOT NULL DEFAULT '',
  created_by      text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  read_at         timestamptz
);
CREATE INDEX IF NOT EXISTS traveller_pass_alerts_res_idx ON traveller_pass_alerts (reservation_id, created_at DESC);

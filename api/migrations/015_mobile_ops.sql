-- Application « Follow Me Agence », lots 3 et 4 (docs/mobile/API_CONTRACT_LOT3-4.md)
-- et réserves de sécurité. Tables lues et écrites uniquement par l'API.

-- ── Sessions mobiles : familles (détection de réutilisation d'un jeton) ───
-- Toutes les sessions issues d'une même connexion (rotations successives)
-- partagent family_id ; un jeton remplacé rejoué après sa grâce révoque la famille.
ALTER TABLE sessions ADD COLUMN family_id text;
UPDATE sessions SET family_id = token_hash WHERE provider = 'mobile' AND family_id IS NULL;
CREATE INDEX sessions_family_idx ON sessions (family_id) WHERE family_id IS NOT NULL;

-- ── Notifications : textes arabes de l'historique ─────────────────────────
ALTER TABLE push_inbox ADD COLUMN title_ar text;
ALTER TABLE push_inbox ADD COLUMN body_ar text;

-- ── Liens courts de partage du catalogue (/go/<code>, mêmes clics que les posts) ──
ALTER TABLE social_links ALTER COLUMN post_id DROP NOT NULL;
ALTER TABLE social_links ADD COLUMN package_id text;
ALTER TABLE social_links ADD COLUMN channel text;
ALTER TABLE social_links ADD COLUMN created_by text;
CREATE INDEX social_links_package_idx ON social_links (package_id) WHERE package_id IS NOT NULL;

-- ── Départs : accompagnateur, liste des chambres, appels, incidents ───────
CREATE TABLE departure_ops (
  package_id  text        NOT NULL,
  start       date        NOT NULL,
  guide       jsonb,                                   -- { name, phone }
  rooming     jsonb,                                   -- { hotels: [{ name, city, rooms: [{ type, travelers: [{ dossierId, travelerId, name }] }] }] }
  updated_at  timestamptz NOT NULL DEFAULT now(),
  updated_by  text,
  PRIMARY KEY (package_id, start)
);

CREATE TABLE trip_roll_calls (
  id               text        PRIMARY KEY,
  package_id       text        NOT NULL,
  start            date        NOT NULL,
  at               timestamptz NOT NULL DEFAULT now(),
  present          integer     NOT NULL,
  absent           jsonb       NOT NULL DEFAULT '[]'::jsonb,   -- [{ travelerId, dossierId, name }]
  created_by       text,
  created_by_name  text
);
CREATE INDEX trip_roll_calls_departure_idx ON trip_roll_calls (package_id, start, at DESC);

CREATE TABLE trip_incidents (
  id               text        PRIMARY KEY,
  package_id       text        NOT NULL,
  start            date        NOT NULL,
  kind             text        NOT NULL CHECK (kind IN ('flight_delay', 'baggage', 'health', 'hotel', 'other')),
  title            text        NOT NULL,
  detail           text        NOT NULL DEFAULT '',
  traveler_ids     jsonb       NOT NULL DEFAULT '[]'::jsonb,
  status           text        NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'handled', 'closed')),
  note             text,
  created_by       text,
  created_by_name  text,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX trip_incidents_departure_idx ON trip_incidents (package_id, start, created_at DESC);
CREATE INDEX trip_incidents_open_idx ON trip_incidents (status) WHERE status = 'open';

-- ── Caisse : dépenses (idempotentes), remboursements exécutés, clôtures ───
CREATE TABLE cash_expenses (
  id               text        PRIMARY KEY,
  client_ref       text        UNIQUE,                    -- X-Idempotency-Key
  day              date        NOT NULL,
  kind             text        NOT NULL DEFAULT 'expense' CHECK (kind IN ('expense', 'refund')),
  label            text        NOT NULL,
  amount           numeric(12, 2) NOT NULL CHECK (amount > 0),
  method           text        NOT NULL,
  receipt_file_id  text,
  reservation_id   text,                                  -- remboursement : dossier annulé
  created_by       text        NOT NULL,
  created_by_name  text,
  created_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX cash_expenses_day_idx ON cash_expenses (day, created_by);

-- Clôture d'une journée : caisse d'un membre (user_id) ou de l'agence (user_id = '').
CREATE TABLE cash_closings (
  day            date        NOT NULL,
  user_id        text        NOT NULL DEFAULT '',
  expected_cash  numeric(12, 2) NOT NULL,
  counted_cash   numeric(12, 2) NOT NULL,
  gap            numeric(12, 2) NOT NULL,
  totals         jsonb       NOT NULL DEFAULT '{}'::jsonb,
  note           text,
  closed_at      timestamptz NOT NULL DEFAULT now(),
  closed_by      text        NOT NULL,
  reopened_at    timestamptz,
  reopened_by    text,
  reopen_note    text,
  PRIMARY KEY (day, user_id)
);

-- ── Avoirs (annulation avec avoir), numérotés AV-AAAA-NNNN ────────────────
CREATE TABLE credits (
  id                   text        PRIMARY KEY,
  number               text        NOT NULL UNIQUE,
  reservation_id       text        NOT NULL,
  client_name          text,
  client_email         text,
  amount               numeric(12, 2) NOT NULL,
  expires_at           date        NOT NULL,
  status               text        NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'used')),
  used_at              timestamptz,
  used_reservation_id  text,
  created_by           text,
  created_at           timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX credits_reservation_idx ON credits (reservation_id);

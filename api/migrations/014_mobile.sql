-- Application native de l'équipe « Follow Me Agence » (contrat :
-- docs/mobile/API_CONTRACT.md, lots 1 et 2). Tables lues et écrites
-- uniquement par l'API (src/auth, src/push, src/mobile) : jamais exposées par
-- /v1/collections.

-- ── 1. Sessions par jeton porteur ─────────────────────────────────────────
-- Même table que les sessions du site (cookie) : provider = 'mobile', jeton
-- opaque gardé en SHA-256. Champs de l'appareil (liste « Appareils
-- connectés »), expiration glissante (last_seen_at), révocation gardée en
-- base (revoked_at : 401 session_revoked plutôt qu'un jeton « inconnu »),
-- rotation (replaced_at : l'ancien jeton reste valable 60 s).
ALTER TABLE sessions ADD COLUMN device_id text;
ALTER TABLE sessions ADD COLUMN device_name text;
ALTER TABLE sessions ADD COLUMN platform text;
ALTER TABLE sessions ADD COLUMN device_model text;
ALTER TABLE sessions ADD COLUMN app_version text;
ALTER TABLE sessions ADD COLUMN last_seen_at timestamptz;
ALTER TABLE sessions ADD COLUMN revoked_at timestamptz;
ALTER TABLE sessions ADD COLUMN replaced_at timestamptz;
CREATE INDEX sessions_device_idx ON sessions (user_id, device_id) WHERE device_id IS NOT NULL;

-- ── 2. Notifications natives (Expo) ───────────────────────────────────────
-- Un jeton Expo par appareil et par membre ; un jeton passé à un autre
-- compte (même téléphone, autre membre) change de propriétaire.
CREATE TABLE push_devices (
  id               text        PRIMARY KEY,
  user_id          text        NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  device_id        text        NOT NULL,
  expo_token       text        NOT NULL UNIQUE,
  platform         text,
  locale           text        NOT NULL DEFAULT 'fr',
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  last_success_at  timestamptz,
  last_error       text,
  UNIQUE (user_id, device_id)
);

-- Tickets renvoyés par l'API Expo : les reçus sont vérifiés plus tard
-- (DeviceNotRegistered → jeton supprimé). Pris par un seul pod (SKIP LOCKED).
CREATE TABLE push_expo_tickets (
  ticket_id    text        PRIMARY KEY,
  device_id    text        NOT NULL,                 -- push_devices.id (sans clé étrangère : le jeton peut disparaître)
  message_id   text,
  created_at   timestamptz NOT NULL DEFAULT now(),
  checked_at   timestamptz
);
CREATE INDEX push_expo_tickets_due_idx ON push_expo_tickets (created_at) WHERE checked_at IS NULL;

-- Centre de notifications de l'app (30 jours affichés) : une ligne par membre
-- et par notification reçue, lien profond fmtagence://…
CREATE TABLE push_inbox (
  id          bigserial   PRIMARY KEY,
  user_id     text        NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  message_id  text,
  type        text        NOT NULL,
  title       text        NOT NULL,
  body        text        NOT NULL DEFAULT '',
  url         text,
  created_at  timestamptz NOT NULL DEFAULT now(),
  read_at     timestamptz,
  UNIQUE (user_id, message_id)
);
CREATE INDEX push_inbox_user_idx ON push_inbox (user_id, id DESC);

-- ── 3. Encaissements idempotents ──────────────────────────────────────────
-- X-Idempotency-Key (clientRef) unique : un encaissement rejoué (réseau
-- instable, file hors ligne, deux pods) n'est enregistré qu'une fois. Le
-- paiement lui-même reste dans data.payments du dossier (format du dashboard).
CREATE TABLE reservation_payments (
  client_ref      text        PRIMARY KEY,
  reservation_id  text        NOT NULL,
  payment_id      text        NOT NULL,
  amount          numeric(12, 2) NOT NULL,
  method          text        NOT NULL,
  paid_on         date        NOT NULL,
  receipt_file_id text,
  created_by      text,
  created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX reservation_payments_reservation_idx ON reservation_payments (reservation_id);

-- ── 4. Devis (prix serveur) ───────────────────────────────────────────────
CREATE TABLE quotes (
  id              text        PRIMARY KEY,
  prospect_id     text,                                  -- documents clients
  package_id      text        NOT NULL,
  departure_from  text,
  total           numeric(12, 2) NOT NULL,
  data            jsonb       NOT NULL,                  -- demande, lignes, dossier « fictif » pour le PDF
  booking_url     text,
  created_by      text,
  created_by_name text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  sent_at         timestamptz,
  sent_channel    text
);
CREATE INDEX quotes_prospect_idx ON quotes (prospect_id, created_at DESC);

-- ── 5. Demandes de validation au gérant (remise hors plafond, annulation) ─
CREATE TABLE approval_requests (
  id                 text        PRIMARY KEY,
  kind               text        NOT NULL CHECK (kind IN ('discount', 'cancel')),
  reservation_id     text        NOT NULL,
  status             text        NOT NULL DEFAULT 'pending',   -- pending | approved | rejected
  payload            jsonb       NOT NULL DEFAULT '{}'::jsonb,
  requested_by       text,
  requested_by_name  text,
  created_at         timestamptz NOT NULL DEFAULT now(),
  decided_by         text,
  decided_by_name    text,
  decided_at         timestamptz,
  decision_note      text
);
CREATE INDEX approval_requests_status_idx ON approval_requests (status, created_at DESC);
-- Une seule demande en attente par dossier et par type.
CREATE UNIQUE INDEX approval_requests_pending_idx ON approval_requests (reservation_id, kind) WHERE status = 'pending';

-- ── 6. Index des écrans mobiles ───────────────────────────────────────────
-- Départ (dossiers d'un package), « à moi », suggestions de l'agent à valider.
CREATE INDEX documents_package_idx ON documents (collection, (data->>'packageId'));
CREATE INDEX documents_assigned_idx ON documents (collection, (data->>'assignedTo'));
CREATE INDEX chat_agent_runs_pending_idx ON chat_agent_runs (created_at DESC) WHERE decision IN ('pending', 'blocked');

-- Prospects (fiches clients) déjà traités par l'équipe : ouverts à leur date
-- de création, comme les réservations (migration 004). Seuls les nouveaux
-- arrivent « nouveaux » dans l'app.
UPDATE documents
SET data = data || jsonb_build_object(
  'openedAt', to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
)
WHERE collection = 'clients' AND NOT (data ? 'openedAt');

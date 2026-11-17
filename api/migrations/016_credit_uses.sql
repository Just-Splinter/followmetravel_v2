-- Utilisation des avoirs (app mobile) : un avoir peut régler un ou plusieurs
-- dossiers du même client jusqu'à épuisement. Chaque utilisation est un
-- paiement « credit » du dossier ; credit_uses garde la trace, clé
-- d'idempotence (X-Idempotency-Key) unique : une utilisation rejouée n'est
-- jamais débitée deux fois.
ALTER TABLE credits ADD COLUMN used_amount numeric(12, 2) NOT NULL DEFAULT 0;

CREATE TABLE credit_uses (
  client_ref      text        PRIMARY KEY,
  credit_id       text        NOT NULL REFERENCES credits (id) ON DELETE CASCADE,
  reservation_id  text        NOT NULL,
  amount          numeric(12, 2) NOT NULL CHECK (amount > 0),
  created_by      text,
  created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX credit_uses_credit_idx ON credit_uses (credit_id);

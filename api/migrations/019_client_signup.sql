-- Inscription des clients par email et mot de passe depuis le site.
--
-- Liens de confirmation de l'adresse email (même forme que les liens de
-- réinitialisation du mot de passe : seul le hash du secret est gardé).
CREATE TABLE email_verifications (
  secret_hash text        PRIMARY KEY,
  user_id     text        NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  created_at  timestamptz NOT NULL DEFAULT now(),
  expires_at  timestamptz NOT NULL,
  used_at     timestamptz
);
CREATE INDEX email_verifications_user_idx ON email_verifications (user_id);

-- Jusqu'ici, aucun compte ne se créait depuis le site : ceux qui existent
-- viennent de l'équipe (dashboard, ligne de commande) ou de Google. Leur email
-- est jugé sûr. Seuls les comptes créés désormais depuis le site partent non
-- vérifiés (dossiers et messages rattachés par email après confirmation).
UPDATE users SET email_verification = true WHERE NOT email_verification;

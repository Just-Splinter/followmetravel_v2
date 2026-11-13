-- Notifications push, phase 2 : visiteurs et clients (audience « public »).
--  - push_subscriptions.marketing : le visiteur a accepté les notifications
--    d'offres et de départs (consentement explicite, loi 09-08 : consent_at,
--    texte accepté dans consent_text). Un client connecté peut n'avoir que les
--    notifications de service de ses dossiers (marketing = false, user_id posé).
--  - push_messages : campagnes composées dans le dashboard (kind = campaign),
--    lien du site sans paramètres de mesure (link_url) et code de campagne
--    utm_campaign (campaign) pour attribuer visites, devis et réservations.
--    Notifications de service aux clients : kind = service.
ALTER TABLE push_subscriptions ADD COLUMN marketing boolean NOT NULL DEFAULT false;
ALTER TABLE push_subscriptions ADD COLUMN consent_text text;
CREATE INDEX push_subscriptions_marketing_idx ON push_subscriptions (audience, marketing);
CREATE INDEX push_subscriptions_user_idx2 ON push_subscriptions (user_id);

ALTER TABLE push_messages ADD COLUMN link_url text;
ALTER TABLE push_messages ADD COLUMN campaign text UNIQUE;
ALTER TABLE push_messages ADD COLUMN last_error text;
CREATE INDEX push_messages_kind_idx ON push_messages (kind, created_at DESC);

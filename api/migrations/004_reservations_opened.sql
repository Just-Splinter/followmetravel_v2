-- Réservations « nouvelles » (dashboard) : une réservation l'est tant
-- qu'aucun membre de l'équipe ne l'a ouverte (data.openedAt, posé par
-- POST /v1/reservations/:id/opened). Les dossiers existants, déjà traités
-- par l'équipe, sont marqués ouverts à leur date de création.
UPDATE documents
SET data = data || jsonb_build_object(
  'openedAt', to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
)
WHERE collection = 'reservations' AND NOT (data ? 'openedAt');

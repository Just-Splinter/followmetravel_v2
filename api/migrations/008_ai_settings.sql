-- Modèles IA par fonction (Paramètres → Intégrations → Modèles IA par
-- fonction). Réglages non secrets : fournisseur, modèle, repli, plafonds.
-- Une ligne par fonction modifiée depuis le dashboard ; sans ligne, l'API
-- applique AI_*_MODEL puis ses valeurs par défaut. Table lue et écrite
-- uniquement par AiSettingsService : jamais exposée par /v1/collections.
-- value : { provider, model, fallback?: { provider, model } | null,
--           maxTokens?, temperature? }
CREATE TABLE ai_settings (
  feature     text        PRIMARY KEY,   -- translate | packageAgent | seoAgent | pdfText | pdfVision
  value       jsonb       NOT NULL,
  updated_at  timestamptz NOT NULL DEFAULT now(),
  updated_by  text
);

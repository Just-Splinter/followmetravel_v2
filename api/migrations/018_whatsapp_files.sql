-- Fichiers envoyés sur WhatsApp (programme, documents du dossier) : nom du
-- fichier tel que le client le reçoit, affiché dans l'inbox. Le fichier
-- lui-même n'est pas gardé (il est régénéré ou relu à la demande).
ALTER TABLE chat_messages ADD COLUMN media_name text;

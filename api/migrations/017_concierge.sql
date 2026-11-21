-- Concierge du site (façade de FollowmeAgent) : les cartes d'offres et la
-- question à puces jointes à un message de l'agent, et le « brief » de la
-- conversation (envie, période, voyageurs, budget, cartes montrées, pages
-- vues). Les cartes sont construites par le serveur depuis le catalogue,
-- jamais par l'IA ; elles sont gardées avec le message pour être réaffichées
-- au retour du visiteur et montrées telles quelles au conseiller.
ALTER TABLE chat_messages ADD COLUMN cards jsonb;
ALTER TABLE chat_messages ADD COLUMN ask jsonb;
ALTER TABLE chat_conversations ADD COLUMN brief jsonb;

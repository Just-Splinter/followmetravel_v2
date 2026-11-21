import { Injectable } from "@nestjs/common";
import { ChatStore } from "./chat.store";

/**
 * Statistiques des conversations (onglet Statistiques et tableau de bord
 * analytics) : volumes par canal et par jour, ouvertures du chat (événements
 * analytics « chat »), délais de première réponse (agent et humain),
 * résolution sans humain, transferts et motifs, intentions, voyages demandés,
 * prospects, liens de réservation → réservations attribuées, coût (admin),
 * livraison WhatsApp. Période [from, to[.
 */

const n = (v: unknown) => Number(v) || 0;

/** Motif de transfert → catégorie stable (les motifs détaillés citent un mot-clé, une intention…). */
export function handoffCategory(reason: string | null): string {
  const r = String(reason ?? "").toLowerCase();
  if (!r) return "Autre";
  if (r.includes("validateur")) return "Réponse refusée par le validateur";
  if (r.startsWith("mot-clé")) return "Mot-clé d'escalade";
  if (r.includes("réservée aux conseillers")) return "Intention réservée aux conseillers";
  if (r.includes("plafond")) return "Plafond de l'agent";
  if (r.includes("nombre maximal")) return "Trop de tours";
  if (r.includes("erreur")) return "Agent en erreur";
  if (r.includes("désactivé")) return "Agent désactivé";
  if (r.includes("aucune réponse")) return "Pas de réponse de l'agent";
  if (/omra/.test(r)) return "Omra";
  if (/remise|réduction|discount/.test(r)) return "Demande de remise";
  if (/réclamation|plainte/.test(r)) return "Réclamation";
  if (/humain|conseiller/.test(r)) return "Demande d'un conseiller";
  return "Transfert par l'agent (autre)";
}

@Injectable()
export class ChatStatsService {
  constructor(private readonly store: ChatStore) {}

  private async one(sql: string, p: unknown[]) {
    return (await this.store.query(sql, p)).rows[0] ?? {};
  }

  private async many(sql: string, p: unknown[]) {
    return (await this.store.query(sql, p)).rows;
  }

  async summary(from: Date, to: Date, withCost: boolean) {
    const p = [from, to];
    const [totals, daily, opens, intents, handoffs, packages, wa, origins, reservations, agentRuns, concierge] = await Promise.all([
      this.one(
        `SELECT
           count(*) AS conversations,
           count(*) FILTER (WHERE channel = 'web') AS web,
           count(*) FILTER (WHERE channel = 'whatsapp') AS whatsapp,
           count(*) FILTER (WHERE handoff_at IS NOT NULL) AS handoffs,
           count(*) FILTER (WHERE lead_client_id IS NOT NULL) AS leads,
           coalesce(sum(booking_links), 0) AS booking_links,
           count(*) FILTER (WHERE first_response_at IS NOT NULL) AS answered,
           count(*) FILTER (WHERE handoff_at IS NULL AND first_agent_response_at IS NOT NULL
             AND NOT EXISTS (SELECT 1 FROM chat_messages m WHERE m.conversation_id = c.id AND m.origin IN ('human_dashboard', 'human_kapso') AND m.direction = 'out')) AS resolved_by_agent,
           avg(extract(epoch FROM first_agent_response_at - created_at)) FILTER (WHERE first_agent_response_at IS NOT NULL) AS agent_first_s,
           percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM first_human_response_at - created_at)) FILTER (WHERE first_human_response_at IS NOT NULL) AS human_first_median_s,
           avg(extract(epoch FROM first_human_response_at - created_at)) FILTER (WHERE first_human_response_at IS NOT NULL) AS human_first_s
         FROM chat_conversations c WHERE created_at >= $1 AND created_at < $2`,
        p,
      ),
      this.many(
        `WITH days AS (SELECT generate_series(date_trunc('day', $1::timestamptz), date_trunc('day', $2::timestamptz - interval '1 second'), interval '1 day') AS day)
         SELECT to_char(days.day, 'YYYY-MM-DD') AS day,
                count(c.id) FILTER (WHERE c.channel = 'web')::int AS web,
                count(c.id) FILTER (WHERE c.channel = 'whatsapp')::int AS whatsapp
         FROM days LEFT JOIN chat_conversations c ON date_trunc('day', c.created_at) = days.day
         GROUP BY days.day ORDER BY days.day`,
        p,
      ),
      this.one(
        `SELECT count(DISTINCT data->>'sessionId') FILTER (WHERE data->>'action' = 'open') AS opened,
                count(*) FILTER (WHERE data->>'action' = 'send') AS sent,
                count(DISTINCT data->>'sessionId') FILTER (WHERE data->>'action' = 'whatsapp') AS to_whatsapp
         FROM documents WHERE collection = 'events' AND data->>'event' = 'chat' AND created_at >= $1 AND created_at < $2`,
        p,
      ),
      this.many(
        `SELECT coalesce(intent, 'inconnue') AS key, count(*)::int AS count FROM chat_conversations
         WHERE created_at >= $1 AND created_at < $2 GROUP BY 1 ORDER BY 2 DESC LIMIT 10`,
        p,
      ),
      this.many(
        `SELECT handoff_reason AS reason, count(*)::int AS count FROM chat_conversations
         WHERE created_at >= $1 AND created_at < $2 AND handoff_at IS NOT NULL GROUP BY 1 ORDER BY 2 DESC LIMIT 200`,
        p,
      ),
      this.many(
        `WITH asked AS (
           SELECT package_id AS pid FROM chat_conversations WHERE created_at >= $1 AND created_at < $2 AND package_id IS NOT NULL
           UNION ALL
           SELECT t->'args'->>'package_id' FROM chat_agent_runs r, jsonb_array_elements(r.tool_calls) t
           WHERE r.created_at >= $1 AND r.created_at < $2 AND r.mode <> 'simulation' AND t->>'name' IN ('get_package', 'quote_price', 'send_booking_link'))
         SELECT a.pid AS "packageId", coalesce(max(d.data->>'title'), a.pid) AS title, count(*)::int AS count
         FROM asked a LEFT JOIN documents d ON d.collection = 'products' AND d.id = a.pid
         WHERE a.pid IS NOT NULL GROUP BY a.pid ORDER BY 3 DESC LIMIT 10`,
        p,
      ),
      this.one(
        `SELECT count(*) FILTER (WHERE direction = 'out') AS sent,
                count(*) FILTER (WHERE direction = 'out' AND status IN ('delivered', 'read')) AS delivered,
                count(*) FILTER (WHERE direction = 'out' AND status = 'read') AS read,
                count(*) FILTER (WHERE direction = 'out' AND status = 'failed') AS failed,
                count(*) FILTER (WHERE direction = 'out' AND type = 'template') AS templates,
                count(*) FILTER (WHERE direction = 'in') AS inbound
         FROM chat_messages WHERE channel = 'whatsapp' AND created_at >= $1 AND created_at < $2`,
        p,
      ),
      this.many(
        `SELECT channel, origin, count(*)::int AS count FROM chat_messages
         WHERE created_at >= $1 AND created_at < $2 AND direction <> 'note' GROUP BY 1, 2`,
        p,
      ),
      this.one(
        `SELECT count(*) AS reservations,
                count(*) FILTER (WHERE data->>'source' = 'chat') AS from_chat,
                count(*) FILTER (WHERE data->>'source' = 'whatsapp') AS from_whatsapp,
                coalesce(sum((data->>'totalEstimate')::numeric) FILTER (WHERE data->>'status' IN ('confirmed', 'paid', 'completed')), 0) AS revenue
         FROM documents WHERE collection = 'reservations' AND data->>'conversationId' IS NOT NULL AND created_at >= $1 AND created_at < $2`,
        p,
      ),
      this.one(
        `SELECT count(*) AS runs,
                count(*) FILTER (WHERE decision IN ('sent', 'auto_sent')) AS sent_as_is,
                count(*) FILTER (WHERE decision = 'edited') AS edited,
                count(*) FILTER (WHERE decision = 'rejected') AS rejected,
                count(*) FILTER (WHERE decision = 'blocked') AS blocked,
                count(*) FILTER (WHERE decision = 'handoff') AS handoff,
                count(*) FILTER (WHERE decision = 'error') AS errors,
                coalesce(sum(cost_usd), 0) AS cost,
                coalesce(sum(tokens_in + tokens_out), 0) AS tokens,
                avg(latency_ms) AS latency
         FROM chat_agent_runs WHERE created_at >= $1 AND created_at < $2 AND mode <> 'simulation'`,
        p,
      ),
      // Concierge du site : messages avec cartes, cartes montrées, questions à puces posées.
      this.one(
        `SELECT count(*) FILTER (WHERE jsonb_typeof(cards) = 'array' AND jsonb_array_length(cards) > 0) AS with_cards,
                coalesce(sum(jsonb_array_length(cards)) FILTER (WHERE jsonb_typeof(cards) = 'array'), 0) AS cards,
                count(DISTINCT conversation_id) FILTER (WHERE jsonb_typeof(cards) = 'array' AND jsonb_array_length(cards) > 0) AS conversations,
                count(*) FILTER (WHERE ask IS NOT NULL) AS asks
         FROM chat_messages WHERE channel = 'web' AND direction = 'out' AND created_at >= $1 AND created_at < $2`,
        p,
      ),
    ]);
    const conversations = n(totals.conversations);
    const out = origins as { channel: string; origin: string; count: number }[];
    const outbound = (o: string[]) => out.filter((x) => o.includes(x.origin)).reduce((s, x) => s + x.count, 0);
    const agentMsgs = outbound(["agent"]);
    const humanMsgs = outbound(["human_dashboard", "human_kapso"]);
    const waSent = n(wa.sent);
    const runs = n(agentRuns.runs);
    return {
      from: from.toISOString(),
      to: to.toISOString(),
      totals: {
        conversations,
        web: n(totals.web),
        whatsapp: n(totals.whatsapp),
        handoffs: n(totals.handoffs),
        handoffRate: conversations ? n(totals.handoffs) / conversations : null,
        resolvedByAgent: n(totals.resolved_by_agent),
        resolutionRate: conversations ? n(totals.resolved_by_agent) / conversations : null,
        leads: n(totals.leads),
        bookingLinks: n(totals.booking_links),
        reservations: n(reservations.reservations),
        reservationsFromChat: n(reservations.from_chat),
        reservationsFromWhatsapp: n(reservations.from_whatsapp),
        attributedRevenue: n(reservations.revenue),
        agentFirstResponseS: totals.agent_first_s === null ? null : Math.round(n(totals.agent_first_s)),
        humanFirstResponseS: totals.human_first_s === null ? null : Math.round(n(totals.human_first_s)),
        humanFirstResponseMedianS: totals.human_first_median_s === null ? null : Math.round(n(totals.human_first_median_s)),
      },
      chatWidget: { opened: n(opens.opened), messagesSent: n(opens.sent), toWhatsapp: n(opens.to_whatsapp) },
      concierge: { messagesWithCards: n(concierge.with_cards), cardsShown: n(concierge.cards), conversationsWithCards: n(concierge.conversations), questionsAsked: n(concierge.asks) },
      messages: { byOrigin: out, agent: agentMsgs, human: humanMsgs, agentShare: agentMsgs + humanMsgs ? agentMsgs / (agentMsgs + humanMsgs) : null },
      daily,
      intents,
      handoffReasons: [...(handoffs as { reason: string | null; count: number }[]).reduce((m, h) => m.set(handoffCategory(h.reason), (m.get(handoffCategory(h.reason)) ?? 0) + h.count), new Map<string, number>())]
        .map(([key, count]) => ({ key, count }))
        .sort((a, b) => b.count - a.count),
      packages,
      whatsapp: {
        sent: waSent,
        inbound: n(wa.inbound),
        templates: n(wa.templates),
        deliveredRate: waSent ? n(wa.delivered) / waSent : null,
        readRate: waSent ? n(wa.read) / waSent : null,
        failedRate: waSent ? n(wa.failed) / waSent : null,
      },
      agent: {
        runs,
        sentAsIs: n(agentRuns.sent_as_is),
        edited: n(agentRuns.edited),
        rejected: n(agentRuns.rejected),
        blocked: n(agentRuns.blocked),
        handoff: n(agentRuns.handoff),
        errors: n(agentRuns.errors),
        avgLatencyMs: agentRuns.latency === null ? null : Math.round(n(agentRuns.latency)),
        ...(withCost
          ? { costUsd: Math.round(n(agentRuns.cost) * 10_000) / 10_000, tokens: n(agentRuns.tokens), costPerConversationUsd: conversations ? Math.round((n(agentRuns.cost) / conversations) * 10_000) / 10_000 : null }
          : {}),
      },
    };
  }
}

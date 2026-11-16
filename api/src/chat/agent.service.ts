import { Injectable, Logger } from "@nestjs/common";
import { AgencyService } from "../agency/agency";
import { AiService, type ToolCall } from "../ai/ai.service";
import { todayIso } from "../reservations/travel-dates";
import { DISCLOSURE, agentSystemPrompt, guessIntent, guessLang } from "./agent.prompt";
import { AgentTools, REPLY_TOOL, TOOL_DEFS, type ToolContext, type ToolEffect } from "./agent.tools";
import {
  TOOL_NAMES, estimateCost, factsFrom, isBusinessOpen, isIntent, parseAgentSettings, validateReply,
  type AgentSettings, type Channel, type ToolName, type ValidationResult,
} from "./chat.core";
import { ChatStore, type ContactRow, type ConversationRow, type MessageRow } from "./chat.store";

/**
 * Agent conversationnel (FollowmeAgent), le même pour WhatsApp et le chat du
 * site. Un tour = le fil récent → boucle d'appels d'outils (6 pas au plus)
 * → une réponse consolidée (outil `reply`) → validateur (montants, dates et
 * liens absents des résultats d'outils de CE tour, remises, confirmations de
 * paiement, seuils, Omra) → résultat. Ce service n'envoie jamais rien :
 * ChatService décide (suggestion à valider, envoi automatique sur le site,
 * transfert à un conseiller). Chaque tour est tracé dans chat_agent_runs.
 */

type Json = Record<string, any>;

export const MAX_STEPS = 6;
const HISTORY = 24;
const MSG_CHARS = 2_000;

export interface ToolTrace {
  name: string;
  args: unknown;
  result: unknown;
  ms: number;
  error?: boolean;
}

export interface AgentOutcome {
  runId: string;
  reply: string;
  intent: string;
  lang: string;
  handoff: { reason: string; summary: string } | null;
  validation: ValidationResult;
  effects: ToolEffect;
  tools: ToolTrace[];
  model: string | null;
  provider: string | null;
  tokensIn: number;
  tokensOut: number;
  costUsd: number | null;
  latencyMs: number;
  error: string | null;
}

export interface AgentInput {
  channel: Channel;
  conversation: ConversationRow | null;
  contact: ContactRow | null;
  history: Pick<MessageRow, "direction" | "body" | "transcript" | "type" | "origin">[];
  mode: "suggestion" | "auto" | "simulation";
}

/** Résultat d'outil gardé dans la trace : tel quel, ou tronqué s'il est trop gros. */
const bounded = (v: unknown, n: number) => {
  const s = JSON.stringify(v ?? null);
  return s.length > n ? { truncated: `${s.slice(0, n)}…` } : v;
};

/** Fil → messages du modèle (texte du client, réponses envoyées) ; notes internes exclues. */
export function historyMessages(history: AgentInput["history"]): Json[] {
  return history
    .filter((m) => m.direction !== "note")
    .slice(-HISTORY)
    .map((m) => {
      const text = (m.body || m.transcript || (m.type !== "text" ? `[${m.type}]` : "")).slice(0, MSG_CHARS);
      return m.direction === "in" ? { role: "user", content: text } : { role: "assistant", content: text };
    })
    .filter((m) => m.content);
}

/** Arguments de l'outil reply. */
function parseReply(call: ToolCall): { text: string; intent: string; lang: string } {
  try {
    const a = JSON.parse(call.arguments || "{}");
    return { text: String(a.text ?? "").trim(), intent: isIntent(a.intent) ? a.intent : "", lang: ["fr", "ar", "darija", "en"].includes(a.lang) ? a.lang : "" };
  } catch {
    return { text: "", intent: "", lang: "" };
  }
}

@Injectable()
export class ChatAgentService {
  private readonly logger = new Logger(ChatAgentService.name);
  now = () => Date.now();

  constructor(
    private readonly ai: AiService,
    private readonly tools: AgentTools,
    private readonly store: ChatStore,
    private readonly agency: AgencyService,
  ) {}

  async settings(): Promise<AgentSettings> {
    return parseAgentSettings((await this.store.settings()).agent);
  }

  /** Outils proposés au modèle. Site : pas d'accès aux dossiers (visiteur anonyme, numéro non vérifié). */
  enabledTools(s: AgentSettings, channel: Channel): ToolName[] {
    return TOOL_NAMES.filter((t) => s.tools[t] && !(channel === "web" && (t === "get_my_bookings" || t === "get_balance")));
  }

  async run(input: AgentInput): Promise<AgentOutcome> {
    const started = this.now();
    const s = await this.settings();
    const names = this.enabledTools(s, input.channel);
    const agency = await this.agency.get();
    const lastInbound = [...input.history].reverse().find((m) => m.direction === "in");
    const lastText = String(lastInbound?.body || lastInbound?.transcript || "");
    const firstReply = !input.history.some((m) => m.direction === "out" && m.origin === "agent");
    const run = await this.store.insertRun({
      conversation_id: input.mode === "simulation" ? null : (input.conversation?.id ?? null),
      channel: input.channel,
      mode: input.mode,
      input: { messages: historyMessages(input.history).slice(-8) },
    });

    const ctx: ToolContext = { channel: input.channel, conversation: input.conversation, contact: input.contact, dryRun: input.mode === "simulation" };
    const messages: Json[] = [
      {
        role: "system",
        content: agentSystemPrompt({
          settings: s, channel: input.channel, agencyName: agency.tradeName, today: todayIso(), open: isBusinessOpen(s.hours, new Date(this.now())),
          contactName: input.contact?.profile_name?.split(/\s+/)[0] ?? null, firstReply, tools: names,
        }),
      },
      ...historyMessages(input.history),
    ];
    const defs = [...names.map((n) => TOOL_DEFS[n]), REPLY_TOOL];

    const traces: ToolTrace[] = [];
    const results: unknown[] = [];
    const effects: ToolEffect = {};
    let reply = "";
    let intent = "";
    let lang = "";
    let model: string | null = null;
    let provider: string | null = null;
    let tokensIn = 0;
    let tokensOut = 0;
    let error: string | null = null;

    try {
      for (let step = 0; step < MAX_STEPS; step++) {
        const turn = await this.ai.toolTurn("whatsappAgent", messages, defs);
        model = turn.model;
        provider = turn.provider;
        tokensIn += turn.usage.prompt;
        tokensOut += turn.usage.completion;
        if (!turn.toolCalls.length) {
          reply = turn.content.trim();
          break;
        }
        messages.push({
          role: "assistant",
          content: turn.content || null,
          tool_calls: turn.toolCalls.map((c) => ({ id: c.id, type: "function", function: { name: c.name, arguments: c.arguments } })),
        });
        let done = false;
        for (const call of turn.toolCalls) {
          if (call.name === "reply") {
            const r = parseReply(call);
            reply = r.text;
            intent = r.intent;
            lang = r.lang;
            done = true;
            messages.push({ role: "tool", tool_call_id: call.id, content: JSON.stringify({ data: { ok: true } }) });
            continue;
          }
          const t0 = this.now();
          const allowed = (names as string[]).includes(call.name);
          const res = allowed ? await this.tools.run(call.name, call.arguments, ctx) : { data: { error: "outil non disponible" } };
          let args: unknown = call.arguments;
          try {
            args = JSON.parse(call.arguments || "{}");
          } catch {
            /* trace brute */
          }
          traces.push({ name: call.name, args, result: bounded(res.data, 8_000), ms: this.now() - t0, ...(res.data?.error ? { error: true } : {}) });
          results.push(res.data);
          Object.assign(effects, res.effect ?? {});
          messages.push({ role: "tool", tool_call_id: call.id, content: AgentTools.serialize(res) });
        }
        if (done || effects.handoff) break;
      }
    } catch (e) {
      error = (e as Error).message?.slice(0, 500) || "erreur de l'agent";
      this.logger.warn(`agent ${input.channel} : ${error}`);
    }

    if (!intent) intent = effects.omraQuoted ? "omra" : guessIntent(lastText);
    if (!lang) lang = guessLang(lastText || reply);
    if (!reply && !effects.handoff && !error) effects.handoff = { reason: "aucune réponse de l'agent", summary: "" };

    // Première réponse sur WhatsApp : l'assistant se présente comme tel.
    if (reply && firstReply && input.channel === "whatsapp" && !/assistant|virtuel|virtual|افتراضي/i.test(reply)) {
      reply = `${DISCLOSURE[lang] ?? DISCLOSURE.fr}\n\n${reply}`;
    }

    const validation = validateReply(reply, factsFrom(results), {
      maxAmount: s.thresholds.maxAmount, maxPax: s.thresholds.maxPax, omraAlwaysHuman: s.thresholds.omraAlwaysHuman,
      intent, pax: effects.pax ?? null, omraQuoted: !!effects.omraQuoted,
    });
    const latencyMs = this.now() - started;
    const costUsd = model ? estimateCost(model, tokensIn, tokensOut) : null;
    await this.store.updateRun(run.id, {
      tool_calls: traces,
      proposed_reply: reply || null,
      intent,
      lang,
      validator: { ok: validation.ok, issues: validation.issues, amounts: validation.amounts, dates: validation.dates },
      handoff_reason: effects.handoff?.reason ?? null,
      provider,
      model,
      tokens_in: tokensIn,
      tokens_out: tokensOut,
      cost_usd: costUsd,
      latency_ms: latencyMs,
      error,
      ...(error ? { decision: "error" } : input.mode === "simulation" ? { decision: "simulated" } : {}),
    });

    return {
      runId: run.id, reply, intent, lang, handoff: effects.handoff ?? null, validation, effects, tools: traces,
      model, provider, tokensIn, tokensOut, costUsd, latencyMs, error,
    };
  }
}

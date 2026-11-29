import { Injectable, Logger } from "@nestjs/common";
import { AgencyService } from "../agency/agency";
import { AiService, type ToolCall } from "../ai/ai.service";
import { todayIso } from "../reservations/travel-dates";
import { agentSystemPrompt, disclosure, guessIntent, guessLang } from "./agent.prompt";
import { AgentTools, REPLY_TOOL, TOOL_DEFS, type ToolContext, type ToolEffect } from "./agent.tools";
import {
  TOOL_NAMES, cleanText, estimateCost, factsFrom, isBusinessOpen, isIntent, nextOpening, parseAgentSettings, parseWebchat, validateReply,
  type AgentSettings, type Channel, type ToolName, type ValidationResult,
} from "./chat.core";
import { ChatStore, type ContactRow, type ConversationRow, type MessageRow } from "./chat.store";
import { MAX_CARDS, askFor, departureMonths, followUpAsk, langOf, nextSlot, parseBrief, type Ask, type Brief, type OfferCard } from "./concierge";

/**
 * Agent conversationnel (Assistant Asfari), le même pour WhatsApp et le chat du
 * site. Un tour = le fil récent → boucle d'appels d'outils (6 pas au plus)
 * → une réponse consolidée (outil `reply`) → validateur (montants, dates et
 * liens absents des résultats d'outils de CE tour, remises, confirmations de
 * paiement, seuils, Omra) → résultat. Ce service n'envoie jamais rien :
 * ChatService décide (suggestion à valider, envoi automatique sur le site,
 * transfert à un conseiller). Chaque tour est tracé dans chat_agent_runs.
 */

type Json = Record<string, any>;

export const MAX_STEPS = 6;

/** Refus du validateur qu'une relance avec les outils peut corriger (données non vérifiées). */
const RETRY_CODES = new Set(["amount_not_in_tools", "date_not_in_tools", "url_not_in_tools"]);

/** Consigne de relance (message système, jamais montré au client). */
export function retryNotice(details: string[]): string {
  return `CONTRÔLE AUTOMATIQUE (pas un message du client) : ta réponse n'a pas été envoyée. Elle contient des données qu'aucun outil n'a renvoyées pendant CE tour (${details.slice(0, 4).join(" ; ")}). Les prix, dates et liens déjà écrits plus haut dans la conversation ne comptent pas : ils ont pu changer. Rappelle maintenant les outils (get_package, get_availability, quote_price, send_booking_link…) puis réponds avec reply, ou retire ces données de ta réponse.`;
}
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
  /** Chat du site : cartes construites par le serveur (show_offers), question à puces, brief à la fin du tour. */
  cards: OfferCard[];
  ask: Ask | null;
  brief: Brief | null;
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

/** Identifiants de voyages présents dans un résultat d'outil (seuls ceux-là peuvent devenir des cartes). */
export function collectPackageIds(v: unknown, out: Set<string>, depth = 0): Set<string> {
  if (depth > 6 || !v || typeof v !== "object") return out;
  if (Array.isArray(v)) {
    for (const x of v.slice(0, 200)) collectPackageIds(x, out, depth + 1);
    return out;
  }
  for (const [k, x] of Object.entries(v as Json)) {
    if (k === "package_id" && typeof x === "string" && x) out.add(x);
    else collectPackageIds(x, out, depth + 1);
  }
  return out;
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

  /**
   * Outils proposés au modèle. Site : pas d'accès aux dossiers (visiteur
   * anonyme, numéro non vérifié). WhatsApp : pas de cartes ni de brief (texte
   * seulement, chaque réponse validée par un conseiller).
   */
  enabledTools(s: AgentSettings, channel: Channel): ToolName[] {
    return TOOL_NAMES.filter(
      (t) => s.tools[t] && !(channel === "web" && (t === "get_my_bookings" || t === "get_balance")) && !(channel === "whatsapp" && (t === "update_brief" || t === "show_offers")) && !(channel === "web" && t === "send_programme"),
    );
  }

  async run(input: AgentInput): Promise<AgentOutcome> {
    const started = this.now();
    const raw = await this.store.settings();
    const s = parseAgentSettings(raw.agent);
    const web = input.channel === "web";
    const concierge = web ? parseWebchat(raw.webchat).concierge : undefined;
    const brief = web ? parseBrief(input.conversation?.brief) : undefined;
    const names = this.enabledTools(s, input.channel);
    const agency = await this.agency.get();
    const lastInbound = [...input.history].reverse().find((m) => m.direction === "in");
    const lastText = String(lastInbound?.body || lastInbound?.transcript || "");
    const firstReply = !input.history.some((m) => m.direction === "out" && m.origin === "agent");
    const runInput: Json = { messages: historyMessages(input.history).slice(-8) };
    const run = await this.store.insertRun({
      conversation_id: input.mode === "simulation" ? null : (input.conversation?.id ?? null),
      channel: input.channel,
      mode: input.mode,
      input: runInput,
    });

    const ctx: ToolContext = { channel: input.channel, conversation: input.conversation, contact: input.contact, dryRun: input.mode === "simulation", brief, concierge };
    const at = new Date(this.now());
    const open = isBusinessOpen(s.hours, at);
    const messages: Json[] = [
      {
        role: "system",
        content: agentSystemPrompt({
          settings: s, channel: input.channel, agencyName: agency.tradeName, today: todayIso(), open,
          contactName: input.contact?.profile_name?.split(/\s+/)[0] ?? null, firstReply, tools: names,
          opening: open ? null : nextOpening(s.hours, at)?.label ?? null, concierge, brief, siteUrl: this.tools.site(),
        }),
      },
      ...historyMessages(input.history),
    ];
    const defs = [...names.map((n) => TOOL_DEFS[n]), REPLY_TOOL];

    const traces: ToolTrace[] = [];
    const results: unknown[] = [];
    const effects: ToolEffect = {};
    // Voyages renvoyés par les outils de CE tour : seuls candidats aux cartes.
    const seenIds = new Set<string>();
    let offerIds: string[] = [];
    let reply = "";
    let intent = "";
    let lang = "";
    let model: string | null = null;
    let provider: string | null = null;
    let tokensIn = 0;
    let tokensOut = 0;
    let error: string | null = null;
    let retried = false;
    const opts = { maxAmount: s.thresholds.maxAmount, maxPax: s.thresholds.maxPax, omraAlwaysHuman: s.thresholds.omraAlwaysHuman };
    /**
     * Réponse avec un prix, une date ou un lien qu'aucun outil de CE tour n'a
     * renvoyé (souvent repris de l'historique) : une seule relance, avec la
     * consigne de vérifier par les outils. Le validateur final reste juge.
     */
    const retryUnverified = (): boolean => {
      if (retried || !reply) return false;
      const v = validateReply(reply, factsFrom(results), { ...opts, intent: intent || null, pax: effects.pax ?? null, omraQuoted: !!effects.omraQuoted });
      const unverified = v.issues.filter((i) => RETRY_CODES.has(i.code));
      if (!unverified.length) return false;
      retried = true;
      messages.push({ role: "system", content: retryNotice(unverified.map((i) => i.detail)) });
      reply = "";
      intent = "";
      lang = "";
      return true;
    };

    try {
      for (let step = 0; step < MAX_STEPS; step++) {
        const turn = await this.ai.toolTurn("whatsappAgent", messages, defs);
        model = turn.model;
        provider = turn.provider;
        tokensIn += turn.usage.prompt;
        tokensOut += turn.usage.completion;
        if (!turn.toolCalls.length) {
          reply = turn.content.trim();
          if (step < MAX_STEPS - 1 && reply) {
            messages.push({ role: "assistant", content: reply });
            if (retryUnverified()) continue;
          }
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
          let args: unknown = call.arguments;
          try {
            args = JSON.parse(call.arguments || "{}");
          } catch {
            /* trace brute */
          }
          if (allowed && call.name === "show_offers") {
            // L'IA ne passe que des identifiants ; un identifiant absent des résultats de ce tour est ignoré (et noté).
            const asked = Array.isArray((args as Json)?.package_ids) ? (args as Json).package_ids.filter((x: unknown) => typeof x === "string").slice(0, 8) : [];
            const kept = [...new Set<string>(asked)].filter((id) => seenIds.has(id));
            const ignored = asked.filter((id: string) => !seenIds.has(id));
            if (ignored.length) this.logger.warn(`show_offers : identifiants hors résultats du tour ignorés (${ignored.slice(0, 4).join(", ")})`);
            offerIds = [...new Set([...offerIds, ...kept])].slice(0, MAX_CARDS);
            const data = { ok: true, shown: kept.length, ignored: ignored.length, reason: cleanText((args as Json)?.reason, 200), note: "Le site affiche les cartes (photo, prix « à partir de », départs) ; ne recopie ni prix ni dates." };
            traces.push({ name: call.name, args, result: data, ms: this.now() - t0 });
            messages.push({ role: "tool", tool_call_id: call.id, content: JSON.stringify({ data }) });
            continue;
          }
          const res = allowed ? await this.tools.run(call.name, call.arguments, ctx) : { data: { error: "outil non disponible" } };
          collectPackageIds(res.data, seenIds);
          traces.push({ name: call.name, args, result: bounded(res.data, 8_000), ms: this.now() - t0, ...(res.data?.error ? { error: true } : {}) });
          results.push(res.data);
          Object.assign(effects, res.effect ?? {});
          messages.push({ role: "tool", tool_call_id: call.id, content: AgentTools.serialize(res) });
        }
        if (effects.handoff) break;
        if (done) {
          if (step < MAX_STEPS - 1 && retryUnverified()) continue;
          break;
        }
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
      reply = `${disclosure(lang, agency.tradeName)}\n\n${reply}`;
    }

    const validation = validateReply(reply, factsFrom(results), { ...opts, intent, pax: effects.pax ?? null, omraQuoted: !!effects.omraQuoted });
    // Chat du site : cartes construites par le serveur depuis le catalogue (jamais par l'IA), puis la puce de la suite.
    let cards: OfferCard[] = [];
    let ask: Ask | null = null;
    if (web && concierge && brief && reply && !effects.handoff && !error) {
      try {
        if (offerIds.length) cards = await this.tools.offerCards(offerIds, { brief, conversationId: input.conversation?.id ?? null });
        const months = departureMonths(await this.tools.catalogEntries(), todayIso());
        const l = langOf(lang === "darija" ? "fr" : lang);
        if (cards.length) ask = followUpAsk(brief, concierge, months, l);
        else {
          const slot = nextSlot(brief);
          if (slot && /[?؟]/.test(reply)) ask = askFor(slot, concierge, months, l);
        }
      } catch (e) {
        this.logger.warn(`cartes du Concierge indisponibles : ${(e as Error).message}`);
      }
    }
    if (cards.length || ask) runInput.concierge = { cards, ask };
    // WhatsApp : programme à joindre quand le conseiller validera la suggestion.
    if (!web && effects.programme && reply && !effects.handoff && !error) runInput.attachments = [{ kind: "programme", ...effects.programme }];

    const latencyMs = this.now() - started;
    const costUsd = model ? estimateCost(model, tokensIn, tokensOut) : null;
    await this.store.updateRun(run.id, {
      ...(runInput.concierge || runInput.attachments ? { input: runInput } : {}),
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
      model, provider, tokensIn, tokensOut, costUsd, latencyMs, error, cards, ask, brief: brief ?? null,
    };
  }
}

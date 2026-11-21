import { Injectable, Logger, OnApplicationBootstrap, BeforeApplicationShutdown, Optional } from "@nestjs/common";
import { AuditService } from "../audit/audit.service";
import type { Caller } from "../collections/policies";
import { DocumentsService } from "../collections/documents.service";
import { badRequest, forbidden, notFound } from "../common/errors";
import { AgencyService } from "../agency/agency";
import { financeOf, reservationTravel } from "../finance/schedule";
import { PushService } from "../push/push.service";
import { parseJSON } from "../reservations/pricing";
import { todayIso } from "../reservations/travel-dates";
import { ProgrammeFiles } from "../whatsapp/programme-files";
import { WhatsappSender } from "../whatsapp/whatsapp.sender";
import { HANDOFF_NOTICE } from "./agent.prompt";
import { ChatAgentService, type AgentOutcome } from "./agent.service";
import { AgentTools } from "./agent.tools";
import {
  cleanText, effectiveMode, escalationKeyword, isBusinessOpen, isCswOpen, nextOpening, normalizePhone, parseAgentSettings, parseRouting, parseWebchat,
  type AgentSettings, type Channel, type ConciergeSettings, type Origin,
} from "./chat.core";
import { ChatStore, type ContactRow, type ConversationRow, type MessageRow, type RunRow } from "./chat.store";
import {
  MAX_CARDS, MONTH_FLEX, answerLabel, applyAnswer, askFor, briefDigest, cleanPage, departureMonths, followUpAsk, isSlot, langOf, monthLabel, offerCard, parseBrief,
  planAfterAnswer, rankOffers, resultsText, texts, withPage, withShown, type Ask, type Brief, type OfferCard, type Slot,
} from "./concierge";

/**
 * Conversations (WhatsApp et chat du site) : ce qui arrive (messages du
 * client), ce que fait l'agent (tour programmé, regroupé, décidé ici), ce que
 * fait l'équipe (réponse, validation d'une suggestion, note, prise en main).
 *
 * Décision après un tour de l'agent :
 *  - transfert à un conseiller : outil handoff, validateur en échec,
 *    intention non gérée (mode off), mot-clé d'escalade, plafond atteint ;
 *  - suggestion (WhatsApp toujours, site selon réglage) : un humain valide ;
 *  - envoi automatique : chat du site en mode « auto » seulement.
 * L'agent se tait quand un humain écrit (pause), sur l'interrupteur général
 * ou celui de la conversation, et pour un contact bloqué.
 */

export const TICK_MS = 2_000;
/** Site : intervalle minimal entre deux « un conseiller vous répond » sans autre message sortant. */
export const NOTICE_EVERY_MS = 30 * 60_000;
const PAUSED = "agent en pause (réponse humaine récente)";
const SLA_EVERY_MS = 60_000;

export function chatSchedulerEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return !env.VITEST && env.NODE_ENV !== "test" && env.WHATSAPP_SCHEDULER !== "off";
}

/** L'agent peut-il préparer une réponse dans cette conversation ? (raison sinon) */
export function agentBlocked(s: AgentSettings, conv: ConversationRow, contact: ContactRow | null, now = new Date()): string | null {
  if (!s.enabled) return "agent désactivé";
  if (conv.agent_disabled) return "agent coupé pour cette conversation";
  if (conv.owner !== "agent") return "conversation reprise par un conseiller";
  if (conv.agent_paused_until && new Date(conv.agent_paused_until) > now) return PAUSED;
  if (contact?.blocked) return "contact bloqué";
  if (conv.status !== "open") return "conversation fermée";
  if (conv.channel === "web" && s.web.mode === "off") return "agent désactivé sur le site";
  if (conv.channel === "whatsapp" && Object.values(s.whatsapp.intents).every((m) => m === "off")) return "agent désactivé sur WhatsApp";
  return null;
}

const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === "object" && !Array.isArray(v);

/** Cartes et question à puces gardées avec un message (contrat additif : absentes si vides). */
export function messageExtras(m: Pick<MessageRow, "cards" | "ask">): { cards?: OfferCard[]; ask?: Ask } {
  const cards = Array.isArray(m.cards) && m.cards.length ? (m.cards.slice(0, MAX_CARDS) as OfferCard[]) : null;
  const ask = isObj(m.ask) && isSlot(m.ask.slot) ? (m.ask as Ask) : null;
  return { ...(cards ? { cards } : {}), ...(ask ? { ask } : {}) };
}

/** Vue publique d'un message du chat du site (jamais d'auteur interne ni de note). */
export function publicMessage(m: MessageRow) {
  const from = m.direction === "in" ? "visitor" : m.origin === "agent" ? "agent" : m.origin === "system" ? "system" : "human";
  return {
    id: m.id, from, text: m.body, at: m.created_at.toISOString(),
    ...(from === "human" && m.author_name ? { author: m.author_name.split(/\s+/)[0] } : {}),
    // Cartes et puces : jointes par le serveur à une réponse de l'agent (ou validée par un conseiller).
    ...(from === "agent" || from === "human" ? messageExtras(m) : {}),
  };
}

/** Cartes et puce préparées par un tour de l'agent (gardées dans la trace pour l'envoi après validation). */
const runConcierge = (r: RunRow): { cards: OfferCard[]; ask: Ask | null } => {
  const c = isObj(r.input) && isObj(r.input.concierge) ? r.input.concierge : {};
  const x = messageExtras({ cards: c.cards, ask: c.ask });
  return { cards: x.cards ?? [], ask: x.ask ?? null };
};

/** Programmes à joindre préparés par un tour de l'agent (WhatsApp, outil send_programme). */
export const runAttachments = (r: RunRow): { kind: "programme"; packageId: string; title: string }[] => {
  const list = isObj(r.input) && Array.isArray(r.input.attachments) ? r.input.attachments : [];
  return list
    .filter((a: unknown) => isObj(a) && a.kind === "programme" && typeof a.packageId === "string" && a.packageId)
    .slice(0, 2)
    .map((a: Record<string, unknown>) => ({ kind: "programme" as const, packageId: String(a.packageId).slice(0, 60), title: String(a.title ?? "").slice(0, 120) }));
};

@Injectable()
export class ChatService implements OnApplicationBootstrap, BeforeApplicationShutdown {
  private readonly logger = new Logger(ChatService.name);
  private timer: NodeJS.Timeout | null = null;
  private busy = false;
  private lastSla = 0;
  now = () => Date.now();

  constructor(
    private readonly store: ChatStore,
    private readonly agent: ChatAgentService,
    private readonly sender: WhatsappSender,
    private readonly docs: DocumentsService,
    private readonly agency: AgencyService,
    private readonly tools: AgentTools,
    @Optional() private readonly audit?: AuditService,
    @Optional() private readonly push?: PushService,
    @Optional() private readonly programmes?: ProgrammeFiles,
  ) {}

  onApplicationBootstrap() {
    if (!chatSchedulerEnabled()) return;
    this.timer = setInterval(() => void this.tick(), TICK_MS);
    this.timer.unref?.();
  }

  beforeApplicationShutdown() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  async settings() {
    const raw = await this.store.settings();
    return { agent: parseAgentSettings(raw.agent), routing: parseRouting(raw.routing), webchat: parseWebchat(raw.webchat) };
  }

  /** Un passage : tours de l'agent dus (ce pod seulement), puis alertes SLA (une fois par minute, un seul pod). */
  async tick() {
    if (this.busy) return;
    this.busy = true;
    try {
      for (const conv of await this.store.claimDueTurns(4)) await this.processTurn(conv);
      if (this.now() - this.lastSla > SLA_EVERY_MS) {
        this.lastSla = this.now();
        await this.store.tryLock("chat:sla", () => this.checkSla());
      }
    } catch (e) {
      this.logger.warn(`passage des conversations en échec : ${(e as Error).message}`);
    } finally {
      this.busy = false;
    }
  }

  /* ── Entrant ──────────────────────────────────────────────────────── */

  /**
   * Message du client enregistré : la conversation est mise à jour (fenêtre
   * de 24 h, non lus) et un tour de l'agent est programmé après un court
   * délai — plusieurs messages d'affilée → une seule réponse.
   */
  async afterInbound(conv: ConversationRow, contact: ContactRow, message: MessageRow, o: { isNew?: boolean; noAgent?: boolean } = {}): Promise<ConversationRow> {
    const s = await this.settings();
    const at = message.created_at ?? new Date();
    const patch: Record<string, unknown> = {
      last_inbound_at: at,
      last_message_at: at,
      unread: (conv.unread ?? 0) + 1,
      status: "open",
    };
    if (conv.channel === "whatsapp") patch.csw_expires_at = new Date(new Date(at).getTime() + 24 * 3_600_000);
    const blocked = agentBlocked(s.agent, { ...conv, status: "open" }, contact, new Date(this.now()));
    // Réponse par puce (Concierge) : traitée sans IA, aucun tour programmé.
    if (!blocked && !o.noAgent) patch.agent_due_at = new Date(this.now() + s.agent.debounceSeconds[conv.channel] * 1000);
    const updated = await this.store.updateConversation(conv.id, patch);
    await this.store.updateContact(contact.id, { last_inbound_at: at });

    // Site, agent qui ne répondra pas : le visiteur sait qu'un conseiller répond (jamais de silence).
    if (conv.channel === "web" && blocked && !contact.blocked) {
      const lang = guessLangOf(message.body);
      if (blocked !== PAUSED && !conv.handoff_at && conv.owner === "agent") await this.handoff(updated, blocked, "", lang);
      else await this.waitingNotice(updated, lang, at);
    }
    const payload = { conversationId: conv.id, channel: conv.channel, reservationId: conv.reservation_id, assignedTo: conv.assigned_to, dedupeKey: `chat-in:${conv.id}:${Math.floor(this.now() / 600_000)}` };
    if (conv.reservation_id || contact.user_id) void this.push?.notifyStaff("client_message", payload);
    else if (o.isNew || blocked) void this.push?.notifyStaff("wa_message_new", payload);
    return updated;
  }

  /**
   * Site : conversation suivie par un conseiller (ou agent en pause) — le
   * visiteur qui réécrit reçoit « un conseiller vous répond », au plus une
   * fois par NOTICE_EVERY_MS sans message sortant. N'avance pas
   * last_outbound_at : l'alerte SLA attend toujours une vraie réponse.
   */
  private async waitingNotice(conv: ConversationRow, lang: string, at: Date) {
    const recent = await this.store.messages(conv.id, { limit: 20 });
    const lastOut = [...recent].reverse().find((m) => m.direction === "out");
    if (lastOut && new Date(at).getTime() - new Date(lastOut.created_at).getTime() < NOTICE_EVERY_MS) return;
    await this.store.insertMessage({ conversation_id: conv.id, channel: "web", direction: "out", origin: "system", status: "sent", body: HANDOFF_NOTICE[lang] ?? HANDOFF_NOTICE.fr });
  }

  /* ── Tour de l'agent ──────────────────────────────────────────────── */

  async processTurn(conv: ConversationRow): Promise<AgentOutcome | null> {
    try {
      const s = await this.settings();
      const contact = await this.store.contact(conv.contact_id);
      if (agentBlocked(s.agent, conv, contact, new Date(this.now()))) return null;
      const history = await this.store.messages(conv.id, { limit: 40 });
      const last = [...history].reverse().find((m) => m.direction === "in");
      if (!last) return null;
      // Le dernier message est déjà une réponse : rien à faire.
      if (history[history.length - 1]?.direction === "out" && history[history.length - 1].created_at > last.created_at) return null;
      const lang = guessLangOf(last.body);

      const keyword = escalationKeyword(`${last.body} ${last.transcript ?? ""}`, s.agent.escalation.keywords);
      if (keyword) return this.handoffNoRun(conv, `mot-clé « ${keyword} »`, lang);
      const hourAgo = new Date(this.now() - 3_600_000);
      if ((await this.store.inboundCountSince(conv.contact_id, hourAgo)) >= s.agent.rateCapPerHour) return this.handoffNoRun(conv, "plafond de réponses de l'agent atteint pour ce contact", lang);
      const turns = (await this.store.runs({ conversationId: conv.id, limit: 200 })).length;
      if (turns >= s.agent.escalation.maxAgentTurns) return this.handoffNoRun(conv, "nombre maximal de tours de l'agent atteint", lang);

      const mode = conv.channel === "web" && s.agent.web.mode === "auto" ? "auto" : "suggestion";
      const outcome = await this.agent.run({ channel: conv.channel, conversation: conv, contact, history, mode });
      await this.decide(conv, contact, outcome, s.agent);
      return outcome;
    } catch (e) {
      this.logger.warn(`tour de l'agent (${conv.id}) en échec : ${(e as Error).message}`);
      return null;
    } finally {
      await this.store.updateConversation(conv.id, { agent_running_since: null }).catch(() => null);
    }
  }

  /** Décision après le tour (voir l'en-tête du service). */
  async decide(conv: ConversationRow, contact: ContactRow | null, o: AgentOutcome, s: AgentSettings) {
    const effects: Record<string, unknown> = {};
    if (o.effects.leadClientId) effects.lead_client_id = o.effects.leadClientId;
    if (o.effects.bookingLink) effects.booking_links = (conv.booking_links ?? 0) + 1;
    if (o.effects.callbackAt) effects.callback_at = o.effects.callbackAt;
    if (o.effects.packageId && !conv.package_id) effects.package_id = o.effects.packageId;
    if (o.intent) effects.intent = o.intent;
    if (Object.keys(effects).length) conv = await this.store.updateConversation(conv.id, effects);

    const mode = effectiveMode(s, conv.channel, (o.intent as never) || null);
    let decision: string;
    let reason: string | null = null;
    if (o.error) {
      decision = "error";
      reason = "agent en erreur";
    } else if (o.handoff) {
      decision = "handoff";
      reason = o.handoff.reason;
    } else if (!o.validation.ok) {
      decision = "blocked";
      reason = `réponse refusée par le validateur : ${o.validation.issues.map((i) => i.detail).join(" ; ")}`.slice(0, 300);
    } else if (mode === "off") {
      decision = "handoff";
      reason = `intention « ${o.intent} » réservée aux conseillers`;
    } else if (mode === "auto" && conv.channel === "web") {
      decision = "auto_sent";
    } else {
      decision = "pending";
    }

    if (decision === "auto_sent") {
      await this.deliver(conv, contact!, o.reply, { origin: "agent", runId: o.runId, cards: o.cards, ask: o.ask });
      await this.store.updateRun(o.runId, { decision, final_reply: o.reply, decided_at: new Date() });
      await this.noteShown(conv, o.cards, o.ask);
      return;
    }
    await this.store.updateRun(o.runId, { decision, ...(reason ? { handoff_reason: reason } : {}) });
    if (decision === "pending") {
      await this.store.supersedePending(conv.id, o.runId);
      void this.push?.notifyStaff("wa_message_new", { conversationId: conv.id, channel: conv.channel, reservationId: conv.reservation_id, assignedTo: conv.assigned_to, reason: "suggestion", dedupeKey: `chat-sugg:${o.runId}` });
      return;
    }
    await this.handoff(conv, reason ?? "transfert", o.handoff?.summary ?? "", o.lang);
  }

  private async handoffNoRun(conv: ConversationRow, reason: string, lang: string) {
    await this.handoff(conv, reason, "", lang);
    return null;
  }

  /** Cartes montrées et question posée (Concierge) : notées dans le brief, pour le conseiller et pour varier les propositions. */
  private async noteShown(conv: ConversationRow, cards: OfferCard[], ask: Ask | null) {
    if (conv.channel !== "web" || (!cards.length && !ask)) return;
    const fresh = (await this.store.conversation(conv.id)) ?? conv;
    let b = parseBrief(fresh.brief);
    if (cards.length) b = withShown(b, cards, new Date(this.now()));
    else if (ask && !b.shown.length) b = { ...b, asked: b.asked + 1 };
    await this.store.updateConversation(conv.id, { brief: { ...b, updatedAt: new Date(this.now()).toISOString() } });
  }

  /** Brief du Concierge (envie, période, voyageurs, budget, cartes montrées, pages vues) en clair pour le conseiller. */
  private async conciergeDigest(conv: ConversationRow): Promise<string> {
    if (conv.channel !== "web") return "";
    const fresh = (await this.store.conversation(conv.id)) ?? conv;
    return briefDigest(parseBrief(fresh.brief), (await this.settings()).webchat.concierge);
  }

  /** Un conseiller prend le relais : alerte à l'équipe ; sur le site, le visiteur en est informé. */
  async handoff(conv: ConversationRow, reason: string, summary: string, lang = "fr") {
    const already = conv.owner === "human" && conv.handoff_at;
    // Le conseiller reprend sans reposer de questions : brief et cartes montrées joints au résumé.
    const digest = await this.conciergeDigest(conv).catch(() => "");
    const full = [summary.slice(0, 900), digest && `Concierge — ${digest}`].filter(Boolean).join("\n");
    await this.store.updateConversation(conv.id, {
      owner: "human",
      handoff_at: conv.handoff_at ?? new Date(),
      handoff_reason: reason.slice(0, 300),
      ...(full ? { summary: full.slice(0, 1500) } : {}),
    });
    if (already) return;
    if (conv.channel === "web") {
      await this.store.insertMessage({ conversation_id: conv.id, channel: "web", direction: "out", origin: "system", status: "sent", body: HANDOFF_NOTICE[lang] ?? HANDOFF_NOTICE.fr });
    }
    void this.push?.notifyStaff("wa_handoff", { conversationId: conv.id, channel: conv.channel, reservationId: conv.reservation_id, assignedTo: conv.assigned_to, reason, dedupeKey: `chat-handoff:${conv.id}:${Math.floor(this.now() / 3_600_000)}` });
  }

  /** Envoi d'un message dans la conversation (site : direct ; WhatsApp : via Kapso, fenêtre de 24 h). */
  async deliver(
    conv: ConversationRow,
    contact: ContactRow,
    text: string,
    meta: { origin: Origin; authorId?: string | null; authorName?: string | null; runId?: string | null; cards?: OfferCard[]; ask?: Ask | null },
  ): Promise<MessageRow> {
    const body = cleanText(text, 4000);
    if (!body) throw badRequest("Message vide.");
    // WhatsApp : texte seulement (pas de cartes ni de puces).
    if (conv.channel === "whatsapp") return this.sender.sendText(conv, contact, body, meta);
    const { message } = await this.store.insertMessage({
      conversation_id: conv.id, channel: "web", direction: "out", origin: meta.origin, status: "sent", body,
      author_id: meta.authorId ?? null, author_name: meta.authorName ?? null, agent_run_id: meta.runId ?? null, sent_at: new Date(),
      cards: meta.cards?.length ? meta.cards.slice(0, MAX_CARDS) : null, ask: meta.ask ?? null,
    });
    const now = new Date();
    await this.store.updateConversation(conv.id, {
      last_outbound_at: now,
      last_message_at: now,
      ...(conv.first_response_at ? {} : { first_response_at: now }),
      ...(meta.origin === "agent" && !conv.first_agent_response_at ? { first_agent_response_at: now } : {}),
      ...(meta.origin === "human_dashboard" && !conv.first_human_response_at ? { first_human_response_at: now } : {}),
    });
    return message;
  }

  /** Alerte « client sans réponse » : message entrant plus vieux que le SLA, sans réponse depuis, agence ouverte. */
  async checkSla() {
    const s = await this.settings();
    if (!isBusinessOpen(s.agent.hours, new Date(this.now()))) return;
    const { rows } = await this.store.query<ConversationRow>(
      `SELECT * FROM chat_conversations
       WHERE status = 'open' AND last_inbound_at IS NOT NULL
         AND last_inbound_at < now() - make_interval(mins => $1::int)
         AND last_inbound_at > now() - interval '2 days'
         AND (last_outbound_at IS NULL OR last_outbound_at < last_inbound_at)
         AND (sla_notified_for IS NULL OR sla_notified_for < last_inbound_at)
       LIMIT 20`,
      [s.routing.slaMinutes],
    );
    for (const c of rows) {
      await this.store.updateConversation(c.id, { sla_notified_for: c.last_inbound_at });
      const minutes = Math.round((this.now() - new Date(c.last_inbound_at!).getTime()) / 60_000);
      void this.push?.notifyStaff("wa_sla_breach", { conversationId: c.id, channel: c.channel, reservationId: c.reservation_id, assignedTo: c.assigned_to, minutes, dedupeKey: `chat-sla:${c.id}:${new Date(c.last_inbound_at!).getTime()}` });
    }
  }

  /* ── Équipe (inbox du dashboard) ──────────────────────────────────── */

  private async conv(id: string): Promise<ConversationRow> {
    const c = await this.store.conversation(id);
    if (!c) throw notFound("conversation_not_found", "Conversation introuvable.");
    return c;
  }

  async list(caller: Caller, q: Record<string, unknown>) {
    const rows = await this.store.listConversations({
      channel: q.channel === "web" || q.channel === "whatsapp" ? q.channel : undefined,
      view: typeof q.view === "string" ? q.view : undefined,
      userId: caller.id,
      q: typeof q.q === "string" ? q.q.slice(0, 80) : undefined,
      status: q.status === "closed" ? "closed" : q.status === "all" ? undefined : "open",
      before: typeof q.before === "string" ? q.before : null,
      limit: Number(q.limit) || 40,
    });
    const now = new Date(this.now());
    // WhatsApp Web : pas de fenêtre de 24 h ; réponse libre si le client a écrit (ou dossier relié).
    const wweb = (await this.sender.provider()) === "wweb";
    const open = (r: Record<string, any>) => (wweb && r.channel === "whatsapp" ? !!(r.last_inbound_at || r.reservation_id) : isCswOpen(r as { channel: string; csw_expires_at: Date | null }, now));
    return {
      conversations: rows.map((r) => ({
        id: r.id,
        channel: r.channel,
        status: r.status,
        owner: r.owner,
        assignedTo: r.assigned_to,
        name: r.profile_name || r.username || r.phone_e164 || (r.channel === "web" ? "Visiteur du site" : "Contact WhatsApp"),
        phone: r.phone_e164,
        lastBody: String(r.last_body ?? "").slice(0, 140),
        lastMessageAt: r.last_message_at?.toISOString?.() ?? null,
        unread: r.unread,
        intent: r.intent,
        pendingSuggestions: r.pending_suggestions,
        windowOpen: open(r),
        cswExpiresAt: r.csw_expires_at?.toISOString?.() ?? null,
        handoff: !!r.handoff_at && r.owner !== "agent",
        handoffReason: r.handoff_reason,
        agentDisabled: r.agent_disabled,
        reservationId: r.reservation_id,
        utilityOptIn: !!r.utility_opt_in_at,
        marketingStatus: r.marketing_status,
      })),
    };
  }

  /** Détail : fil (notes comprises), suggestion en attente, fiche client. Trace des outils et coûts : admin seulement. */
  async detail(id: string, caller: Caller) {
    const conv = await this.conv(id);
    const [contact, messages, runs] = await Promise.all([this.store.contact(conv.contact_id), this.store.messages(id, { includeNotes: true, limit: 300 }), this.store.runs({ conversationId: id, limit: 20 })]);
    const pending = runs.find((r) => r.decision === "pending" || r.decision === "blocked") ?? null;
    let view: ReturnType<ChatService["viewConv"]> & { provider?: string; freeReply?: boolean } = this.viewConv(conv);
    if (conv.channel === "whatsapp" && (await this.sender.provider()) === "wweb") {
      const can = await this.sender.canReplyFreely(conv, contact, new Date(this.now()));
      view = { ...view, provider: "wweb", windowOpen: can.ok, freeReply: can.ok };
    }
    return {
      conversation: { ...view, concierge: await this.conciergeView(conv) },
      contact: contact && this.viewContact(contact),
      messages: messages.map((m) => ({
        id: m.id, direction: m.direction, type: m.type, body: m.body, transcript: m.transcript, mediaUrl: m.media_url, mediaType: m.media_type, mediaName: m.media_name ?? null,
        templateName: m.template_name, status: m.status, error: m.error_title, origin: m.origin, author: m.author_name, runId: m.agent_run_id,
        at: m.created_at.toISOString(), ...messageExtras(m),
      })),
      suggestion: pending && this.viewRun(pending, caller, false),
      runs: runs.map((r) => this.viewRun(r, caller, caller.isAdmin)),
      client: contact ? await this.clientPanel(contact, conv) : null,
    };
  }

  /** Concierge (chat du site) pour l'inbox du dashboard et de l'app : brief, résumé en clair, cartes montrées, pages vues. */
  private async conciergeView(c: ConversationRow) {
    if (c.channel !== "web" || !c.brief) return null;
    const b = parseBrief(c.brief);
    const { concierge } = (await this.settings()).webchat;
    return {
      brief: { mood: b.mood, destination: b.destination, month: b.month, travelers: b.travelers, adults: b.adults, childrenAges: b.childrenAges, budget: b.budget, budgetMax: b.budgetMax },
      digest: briefDigest(b, concierge),
      cardsShown: b.shown,
      pages: b.pages,
      updatedAt: b.updatedAt,
    };
  }

  viewConv(c: ConversationRow) {
    return {
      id: c.id, channel: c.channel, status: c.status, owner: c.owner, assignedTo: c.assigned_to, agentDisabled: c.agent_disabled,
      agentPausedUntil: c.agent_paused_until?.toISOString?.() ?? null, cswExpiresAt: c.csw_expires_at?.toISOString?.() ?? null,
      windowOpen: isCswOpen(c, new Date(this.now())), source: c.source, packageId: c.package_id, page: c.page, reservationId: c.reservation_id,
      intent: c.intent, summary: c.summary, handoffReason: c.handoff_reason, handoffAt: c.handoff_at?.toISOString?.() ?? null,
      callbackAt: c.callback_at?.toISOString?.() ?? null, leadClientId: c.lead_client_id, bookingLinks: c.booking_links,
      createdAt: c.created_at.toISOString(), typing: !!(c.agent_due_at || c.agent_running_since),
    };
  }

  viewContact(k: ContactRow) {
    return {
      id: k.id, name: k.profile_name, phone: k.phone_e164, email: k.email, username: k.username, hasBsuid: !!k.bsuid, userId: k.user_id, clientId: k.client_id,
      lang: k.lang, blocked: k.blocked, tags: k.tags,
      utility: { optIn: !!k.utility_opt_in_at && !k.utility_opt_out_at, at: k.utility_opt_in_at?.toISOString?.() ?? null, source: k.utility_opt_in_source, proof: k.utility_opt_in_proof },
      marketing: { status: k.marketing_status, at: k.marketing_opt_in_at?.toISOString?.() ?? null, source: k.marketing_opt_in_source, proof: k.marketing_opt_in_proof },
      lastInboundAt: k.last_inbound_at?.toISOString?.() ?? null,
    };
  }

  /** Exécution de l'agent : la trace complète (outils, coût, modèle) n'est montrée qu'à l'administrateur. */
  viewRun(r: RunRow, caller: Caller, full: boolean) {
    const validator = (r.validator ?? {}) as { ok?: boolean; issues?: { code: string; detail: string }[] };
    return {
      id: r.id, conversationId: r.conversation_id, channel: r.channel, mode: r.mode, decision: r.decision, proposedReply: r.proposed_reply, finalReply: r.final_reply,
      intent: r.intent, lang: r.lang, handoffReason: r.handoff_reason, validator: { ok: validator.ok !== false, issues: validator.issues ?? [] },
      decidedBy: r.decided_by, decidedAt: r.decided_at?.toISOString?.() ?? null, createdAt: r.created_at.toISOString(), error: r.error,
      attachments: runAttachments(r),
      ...(full && caller.isAdmin
        ? { toolCalls: r.tool_calls, input: r.input, model: r.model, provider: r.provider, tokensIn: r.tokens_in, tokensOut: r.tokens_out, costUsd: r.cost_usd === null ? null : Number(r.cost_usd), latencyMs: r.latency_ms }
        : {}),
    };
  }

  /** Dossiers du contact (compte ou numéro du voyageur principal) : statut, total, payé, reste, échéances. */
  private async clientPanel(k: ContactRow, conv: ConversationRow) {
    if (!k.user_id && !k.phone_e164 && !conv.reservation_id) return { reservations: [] };
    const rows = await this.docs.allRows(
      "reservations",
      `(id = $2 OR data->>'userId' = $3 OR data->>'participants' LIKE $4)`,
      [conv.reservation_id ?? "-", k.user_id ?? "-", k.phone_e164 ? `%${k.phone_e164.slice(-9)}%` : "-none-"],
    );
    const agency = await this.agency.get();
    const today = todayIso();
    return {
      reservations: rows
        .filter((r) => r.id === conv.reservation_id || (k.user_id && r.data.userId === k.user_id) || parseJSON<{ phone?: string }[]>(r.data.participants, []).some?.((p) => normalizePhone(p?.phone) === k.phone_e164))
        .slice(-6)
        .map((r) => {
          const f = financeOf(r.data, r.created_at, agency, today);
          const t = reservationTravel(r.data, r.created_at);
          return {
            id: r.id, ref: r.data.ref, packageTitle: r.data.packageTitle, status: r.data.status, travelStart: t?.travelStart ?? null, pax: r.data.totalPax,
            total: f.total, paid: f.paid, remaining: f.remaining, overdue: f.overdue,
            installments: f.installments.map((i) => ({ label: i.label, dueDate: i.dueDate, amount: i.amount, remaining: i.remaining, status: i.status })),
          };
        }),
    };
  }

  /** Réponse d'un conseiller : l'agent se met en pause, la conversation lui est attribuée si personne ne l'a. */
  async reply(id: string, caller: Caller, text: string) {
    const conv = await this.conv(id);
    const contact = await this.store.contact(conv.contact_id);
    if (!contact) throw notFound("contact_not_found", "Contact introuvable.");
    const msg = await this.deliver(conv, contact, text, { origin: "human_dashboard", authorId: caller.id, authorName: caller.name });
    await this.pauseAfterHuman(conv, caller);
    return { message: { id: msg.id, status: msg.status } };
  }

  /** Bouton « Envoyer le programme » de l'inbox : brochure partageable du voyage, sinon le programme PDF généré. */
  async sendProgramme(id: string, caller: Caller, packageId: string, caption?: string) {
    const conv = await this.conv(id);
    if (conv.channel !== "whatsapp") throw badRequest("Envoi de fichier : conversations WhatsApp seulement.");
    const contact = await this.store.contact(conv.contact_id);
    if (!contact) throw notFound("contact_not_found", "Contact introuvable.");
    const { message, source, title } = await this.deliverProgramme(conv, contact, packageId, { origin: "human_dashboard", authorId: caller.id, authorName: caller.name }, caption);
    await this.pauseAfterHuman(conv, caller);
    await this.audit?.record({ caller, collection: "chat_conversations", documentId: conv.id, action: "whatsapp", message: `Programme « ${title} » envoyé sur WhatsApp (${source === "brochure" ? "brochure" : "PDF généré"})` });
    return { message: { id: message.id, status: message.status }, source };
  }

  /** Programme en fichier dans une conversation WhatsApp (conseiller, ou suggestion validée). */
  private async deliverProgramme(conv: ConversationRow, contact: ContactRow, packageId: string, meta: { origin: Origin; authorId?: string | null; authorName?: string | null; runId?: string | null }, caption?: string) {
    if (!this.programmes) throw badRequest("Envoi de programme indisponible.");
    const id = cleanText(packageId, 60);
    if (!id) throw badRequest("Voyage manquant.");
    const p = await this.programmes.forPackage(id);
    const text = cleanText(caption, 1000) || `Programme : ${p.title}`;
    const message = await this.sender.sendFile(conv, contact, p.file, text, meta);
    if (!conv.package_id) await this.store.updateConversation(conv.id, { package_id: id });
    return { message, source: p.source, title: p.title };
  }

  private async pauseAfterHuman(conv: ConversationRow, caller: Caller | null) {
    const { routing } = await this.settings();
    await this.store.updateConversation(conv.id, {
      agent_paused_until: new Date(this.now() + routing.pauseMinutesAfterHuman * 60_000),
      agent_due_at: null,
      unread: 0,
      ...(caller && !conv.assigned_to ? { assigned_to: caller.id } : {}),
    });
  }

  /** Message sortant que nous n'avons pas envoyé (inbox Kapso, application WhatsApp Business) : un humain a répondu → pause. */
  async humanRepliedElsewhere(conv: ConversationRow) {
    await this.pauseAfterHuman(conv, null);
  }

  /** Envoyer (tel quel ou modifié) une suggestion de l'agent. Un seul membre l'emporte. */
  async approve(runId: string, caller: Caller, edited?: string) {
    const run = await this.store.run(runId);
    if (!run || !run.conversation_id) throw notFound("run_not_found", "Suggestion introuvable.");
    if (!["pending", "blocked"].includes(run.decision)) throw badRequest("Cette suggestion a déjà été traitée.");
    const conv = await this.conv(run.conversation_id);
    const contact = await this.store.contact(conv.contact_id);
    if (!contact) throw notFound("contact_not_found", "Contact introuvable.");
    const text = cleanText(edited ?? run.proposed_reply ?? "", 4000);
    if (!text) throw badRequest("Réponse vide.");
    const changed = edited !== undefined && text !== (run.proposed_reply ?? "").trim();
    // Réponse refusée par le validateur : seulement après modification par le conseiller.
    if (run.decision === "blocked" && !changed) throw badRequest("Réponse refusée par le validateur : modifiez-la avant de l'envoyer.");
    if (conv.channel === "whatsapp") {
      const can = await this.sender.canReplyFreely(conv, contact, new Date(this.now()));
      if (!can.ok) throw badRequest(can.provider === "wweb" ? can.message! : "Fenêtre de 24 h fermée : envoyez un modèle WhatsApp.", can.code);
    }
    const claimed = run.decision === "pending"
      ? await this.store.decideRun(runId, { decision: changed ? "edited" : "sent", decided_by: caller.id, decided_at: new Date(), final_reply: text })
      : await this.store.updateRun(runId, { decision: "edited", decided_by: caller.id, decided_at: new Date(), final_reply: text });
    if (!claimed) throw badRequest("Cette suggestion vient d'être traitée par un autre membre.");
    // Chat du site : les cartes préparées par le tour partent avec la réponse validée.
    const extra = conv.channel === "web" ? runConcierge(run) : { cards: [], ask: null };
    const msg = await this.deliver(conv, contact, text, { origin: changed ? "human_dashboard" : "agent", authorId: caller.id, authorName: caller.name, runId, ...extra });
    await this.store.updateConversation(conv.id, { unread: 0, ...(!conv.assigned_to ? { assigned_to: caller.id } : {}) });
    await this.noteShown(conv, extra.cards, extra.ask);
    // WhatsApp : programme(s) préparé(s) par l'agent, envoyés après la réponse. Un échec ne revient pas sur la réponse déjà partie.
    const files: { packageId: string; ok: boolean; error?: string }[] = [];
    if (conv.channel === "whatsapp") {
      for (const a of runAttachments(run)) {
        try {
          await this.deliverProgramme(conv, contact, a.packageId, { origin: "agent", authorId: caller.id, authorName: caller.name, runId });
          files.push({ packageId: a.packageId, ok: true });
        } catch (e) {
          this.logger.warn(`programme ${a.packageId} non envoyé (suggestion ${runId}) : ${(e as Error).message}`);
          files.push({ packageId: a.packageId, ok: false, error: (e as Error).message.slice(0, 200) });
        }
      }
    }
    return { message: { id: msg.id, status: msg.status }, decision: changed ? "edited" : "sent", ...(files.length ? { files } : {}) };
  }

  async rejectSuggestion(runId: string, caller: Caller, reason?: string) {
    const r = await this.store.decideRun(runId, { decision: "rejected", decided_by: caller.id, decided_at: new Date(), handoff_reason: cleanText(reason, 300) || null });
    if (!r) {
      const run = await this.store.run(runId);
      if (run?.decision === "blocked") return { run: this.viewRun(await this.store.updateRun(runId, { decision: "rejected", decided_by: caller.id, decided_at: new Date() }), caller, false) };
      throw badRequest("Cette suggestion a déjà été traitée.");
    }
    return { run: this.viewRun(r, caller, false) };
  }

  /** Relance l'agent à la main (nouvelle suggestion). */
  async regenerate(id: string, caller: Caller) {
    const conv = await this.conv(id);
    if (conv.owner !== "agent") await this.store.updateConversation(id, { owner: "agent", agent_paused_until: null });
    await this.store.updateConversation(id, { agent_due_at: new Date(this.now()) });
    await this.audit?.record({ caller, collection: "chat_conversations", documentId: id, action: "update", message: "Nouvelle suggestion de l'assistant demandée" });
    return { scheduled: true };
  }

  async note(id: string, caller: Caller, text: string) {
    const conv = await this.conv(id);
    const body = cleanText(text, 4000);
    if (!body) throw badRequest("Note vide.");
    const { message } = await this.store.insertMessage({ conversation_id: conv.id, channel: conv.channel, direction: "note", origin: "human_dashboard", status: "sent", body, author_id: caller.id, author_name: caller.name });
    return { message: { id: message.id } };
  }

  async update(id: string, caller: Caller, body: Record<string, unknown>) {
    const conv = await this.conv(id);
    const patch: Record<string, unknown> = {};
    const log: string[] = [];
    if ("assignedTo" in body) {
      patch.assigned_to = typeof body.assignedTo === "string" && body.assignedTo ? body.assignedTo.slice(0, 40) : null;
      log.push(patch.assigned_to ? "attribuée" : "désattribuée");
    }
    if (body.action === "takeover") {
      Object.assign(patch, { owner: "human", assigned_to: caller.id, agent_due_at: null });
      log.push("prise en main par un conseiller");
    }
    if (body.action === "handback") {
      Object.assign(patch, { owner: "agent", agent_paused_until: null, handoff_at: null, handoff_reason: null });
      log.push("rendue à l'assistant");
    }
    if (typeof body.agentDisabled === "boolean") {
      patch.agent_disabled = body.agentDisabled;
      if (body.agentDisabled) patch.agent_due_at = null;
      log.push(body.agentDisabled ? "assistant coupé" : "assistant réactivé");
    }
    if (body.status === "closed" || body.status === "open") {
      patch.status = body.status;
      log.push(body.status === "closed" ? "fermée" : "rouverte");
    }
    if (body.read === true) patch.unread = 0;
    if (!Object.keys(patch).length) throw badRequest("Rien à modifier.");
    const updated = await this.store.updateConversation(conv.id, patch);
    if (log.length) await this.audit?.record({ caller, collection: "chat_conversations", documentId: id, action: "update", message: `Conversation ${conv.channel === "web" ? "du site" : "WhatsApp"} ${log.join(", ")}` });
    return { conversation: this.viewConv(updated) };
  }

  /** Contact : blocage, étiquettes (consentements : seulement par le client lui-même ou WhatsApp). */
  async updateContact(id: string, caller: Caller, body: Record<string, unknown>) {
    const k = await this.store.contact(id);
    if (!k) throw notFound("contact_not_found", "Contact introuvable.");
    const patch: Record<string, unknown> = {};
    if (typeof body.blocked === "boolean") patch.blocked = body.blocked;
    if (Array.isArray(body.tags)) patch.tags = body.tags.map((t) => cleanText(t, 40)).filter(Boolean).slice(0, 20);
    if (typeof body.name === "string") patch.profile_name = cleanText(body.name, 120) || null;
    if (!Object.keys(patch).length) throw badRequest("Rien à modifier.");
    const updated = await this.store.updateContact(id, patch);
    await this.audit?.record({ caller, collection: "chat_contacts", documentId: id, action: "update", message: `Contact ${"blocked" in patch ? (patch.blocked ? "bloqué" : "débloqué") : "modifié"}` });
    return { contact: this.viewContact(updated) };
  }

  /** Simulateur (onglet Agent) : un tour complet, outils en lecture seule, rien n'est envoyé ni créé. */
  async simulate(caller: Caller, body: Record<string, unknown>) {
    if (!caller.isAdmin) throw forbidden("Simulateur : réservé à l'administrateur.");
    const channel: Channel = body.channel === "web" ? "web" : "whatsapp";
    const list = Array.isArray(body.messages) ? body.messages.slice(-20) : [];
    const history = list
      .map((m) => ({ direction: (m as { role?: string }).role === "assistant" ? ("out" as const) : ("in" as const), body: cleanText((m as { text?: unknown }).text, 2000), transcript: null, type: "text", origin: (m as { role?: string }).role === "assistant" ? "agent" : "contact" }))
      .filter((m) => m.body);
    if (!history.length || history[history.length - 1].direction !== "in") throw badRequest("Le dernier message doit venir du client.");
    const s = await this.settings();
    const o = await this.agent.run({ channel, conversation: null, contact: null, history, mode: "simulation" });
    const mode = effectiveMode({ ...s.agent, enabled: true }, channel, (o.intent as never) || null);
    const wouldBe = o.error ? "erreur" : o.handoff ? "transfert à un conseiller" : !o.validation.ok ? "bloquée par le validateur → transfert" : mode === "off" ? "intention réservée aux conseillers → transfert" : mode === "auto" && channel === "web" ? "envoyée automatiquement" : "proposée à un conseiller (suggestion)";
    return { ...o, decision: wouldBe };
  }

  async runs(caller: Caller, q: Record<string, unknown>) {
    const rows = await this.store.runs({ decision: typeof q.decision === "string" ? q.decision : undefined, before: typeof q.before === "string" ? q.before : null, limit: Number(q.limit) || 50 });
    return { runs: rows.map((r) => this.viewRun(r, caller, true)) };
  }

  /* ── Chat du site ─────────────────────────────────────────────────── */

  /** Session du visiteur : contact anonyme et conversation ouverte (message d'accueil à la création). */
  async webSession(visitorId: string, o: { lang: string; page: string | null; sessionId: string | null }) {
    const { webchat } = await this.settings();
    const contact = await this.store.upsertWebContact(visitorId);
    if (o.lang && contact.lang !== o.lang) await this.store.updateContact(contact.id, { lang: o.lang });
    const { conv, created } = await this.store.openConversation(contact.id, "web", { source: "site", page: o.page, web_session_id: o.sessionId });
    if (created) {
      const lang = o.lang === "ar" ? "ar" : o.lang === "en" ? "en" : "fr";
      await this.store.insertMessage({ conversation_id: conv.id, channel: "web", direction: "out", origin: "system", status: "sent", body: webchat.greeting[lang] });
    }
    return { conv, contact, created };
  }

  async webConversation(visitorId: string) {
    const contact = await this.store.upsertWebContact(visitorId);
    const { conv } = await this.store.openConversation(contact.id, "web", { source: "site" });
    return { conv, contact };
  }

  /**
   * Message du visiteur. `answer` (puce du Concierge) : traité sans IA et
   * hors compteur de tours — le brief est mis à jour, puis la question
   * suivante ou les cartes partent tout de suite (`reply`). `context` : page
   * et voyage consultés, le voyage est vérifié en base avant d'aller au prompt.
   */
  async webPost(visitorId: string, text: string, clientMsgId: string | null, extra: { answer?: unknown; context?: unknown } = {}) {
    const { conv: conv0, contact } = await this.webConversation(visitorId);
    if (contact.blocked) throw forbidden("Conversation indisponible.");
    const s = await this.settings();
    const concierge = s.webchat.concierge;
    const lang = langOf(contact.lang);
    let brief = parseBrief(conv0.brief);
    const a = isObj(extra.answer) ? extra.answer : null;
    const slot: Slot | null = a && isSlot(a.slot) ? a.slot : null;
    // Valeur inconnue (réglages changés depuis l'affichage…) : traité comme du texte libre.
    const answered = slot ? applyAnswer(brief, slot, a!.value, concierge) : null;
    const body = cleanText(text, 1500) || (answered && slot ? answerLabel(slot, String(a!.value), concierge, lang) : "");
    if (!body) throw badRequest("Message vide.");
    const { message, inserted } = await this.store.insertMessage({ conversation_id: conv0.id, channel: "web", direction: "in", origin: "contact", status: "received", body, client_msg_id: clientMsgId });
    if (!inserted) return { message: publicMessage(message) };

    let conv = conv0;
    const page = await this.pageContext(extra.context);
    if (page) brief = withPage(brief, page, new Date(this.now()));
    if (answered) brief = { ...answered, context: brief.context, pages: brief.pages };
    if (page || answered) conv = await this.store.updateConversation(conv.id, { brief: { ...brief, updatedAt: new Date(this.now()).toISOString() } });
    const auto = !!answered && !agentBlocked(s.agent, { ...conv, status: "open" }, contact, new Date(this.now()));
    conv = await this.afterInbound(conv, contact, message, { isNew: !conv0.last_inbound_at, noAgent: auto });
    if (!auto) return { message: publicMessage(message) };
    const reply = await this.conciergeReply(conv, contact, brief, slot!, lang);
    return { message: publicMessage(message), reply: publicMessage(reply) };
  }

  /** Page consultée envoyée par le navigateur : chemin du site, voyage vérifié en base (jamais de texte libre au prompt). */
  private async pageContext(raw: unknown): Promise<{ page: string | null; packageId: string | null; title: string | null } | null> {
    if (!isObj(raw)) return null;
    const page = cleanPage(raw.page);
    const pkg = raw.packageId ? await this.tools.verifiedPackage(raw.packageId) : null;
    if (!page && !pkg) return null;
    return { page, packageId: pkg?.id ?? null, title: pkg?.title ?? null };
  }

  /**
   * Réponse du Concierge à une puce, sans IA : question suivante (au plus
   * trois avant les premières cartes), ou recherche dans le catalogue et
   * cartes construites par le serveur. Omra : page Omra et conseiller, sans prix.
   */
  private async conciergeReply(conv: ConversationRow, contact: ContactRow, brief: Brief, slot: Slot, lang: ReturnType<typeof langOf>): Promise<MessageRow> {
    const { webchat, agent } = await this.settings();
    const c: ConciergeSettings = webchat.concierge;
    const t = texts(lang);
    const now = new Date(this.now());
    const entries = await this.tools.catalogEntries();
    const months = departureMonths(entries, todayIso());
    let text: string;
    let cards: OfferCard[] = [];
    let ask: Ask | null = null;
    let b = brief;
    const patch: Record<string, unknown> = {};
    if (slot === "mood" && b.mood === "omra") {
      const open = isBusinessOpen(agent.hours, now);
      text = t.omra(`${this.tools.site()}/omra`, open, open || lang !== "fr" ? null : nextOpening(agent.hours, now)?.label ?? null);
      if (!conv.intent) patch.intent = "omra";
    } else {
      const plan = planAfterAnswer(b);
      // Famille : l'âge des enfants peut venir en texte libre (lien de réservation pré-rempli).
      const hint = slot === "travelers" && b.travelers === "family" && !b.childrenAges.length ? t.familyHint : "";
      if ("ask" in plan) {
        ask = askFor(plan.ask, c, months, lang);
        text = [b.asked ? t.noted : t.ack, hint, ask.question].filter(Boolean).join(" ");
        b = { ...b, asked: b.asked + 1 };
      } else {
        const moodLabel = c.inspirations.find((i) => i.value === b.mood)?.label;
        cards = rankOffers(entries, b, { moodLabel }).map((e) => offerCard(e, { brief: b, conversationId: conv.id }));
        const month = b.month && b.month !== MONTH_FLEX ? monthLabel(b.month, lang) : null;
        text = [hint, cards.length ? resultsText(cards, b, lang) : t.none(month)].filter(Boolean).join(" ");
        ask = followUpAsk(b, c, months, lang);
        if (cards.length) b = withShown(b, cards, now);
      }
    }
    await this.store.updateConversation(conv.id, { ...patch, brief: { ...b, updatedAt: now.toISOString() } });
    return this.deliver(conv, contact, text, { origin: "agent", cards, ask });
  }

  /**
   * Coordonnées laissées par le visiteur (facultatives) → fiche prospect
   * (Clients) et consentements WhatsApp s'il a coché les cases.
   */
  async webProfile(visitorId: string, body: Record<string, unknown>) {
    const { conv, contact } = await this.webConversation(visitorId);
    const name = cleanText(body.name, 120);
    const phone = normalizePhone(body.phone);
    const email = /^[^s@]+@[^s@]+.[^s@]+$/.test(String(body.email ?? "")) ? String(body.email).trim().toLowerCase().slice(0, 200) : null;
    if (!phone && !email) throw badRequest("Indiquez un numéro de téléphone ou un email.");
    const updated = await this.store.updateContact(contact.id, { ...(name ? { profile_name: name } : {}), ...(phone ? { phone_e164: phone } : {}), ...(email ? { email } : {}) });
    const lead = await this.tools.createLead(
      { name, phone: phone ?? "", email: email ?? "", message: cleanText(body.message, 500) },
      // Le brief du Concierge (destination, période, voyageurs, budget) complète la fiche prospect.
      { channel: "web", conversation: conv, contact: updated, dryRun: false, brief: parseBrief(conv.brief), concierge: (await this.settings()).webchat.concierge },
    );
    if (lead.effect?.leadClientId) await this.store.updateConversation(conv.id, { lead_client_id: lead.effect.leadClientId });
    const wa = (body.consent ?? {}) as Record<string, unknown>;
    if (phone && (wa.utility === true || wa.marketing === true)) {
      const c = await this.store.recordConsent(phone, { utility: wa.utility === true, marketing: wa.marketing === true }, "web_chat", { utility: cleanText(wa.textUtility, 500), marketing: cleanText(wa.textMarketing, 500) }, { name, email });
      if (c) await this.audit?.record({ caller: null, collection: "chat_contacts", documentId: c.id, action: "consent", message: `Consentement WhatsApp (chat du site) : ${[wa.utility === true && "suivi du dossier", wa.marketing === true && "offres"].filter(Boolean).join(" + ")}` });
    }
    return { ok: true };
  }

  async webPoll(visitorId: string, after: string | null) {
    const { conv } = await this.webConversation(visitorId);
    const messages = await this.store.messages(conv.id, { after, limit: 100 });
    const pending = (await this.store.runs({ conversationId: conv.id, decision: "pending", limit: 1 })).length > 0;
    return {
      conversationId: conv.id,
      messages: messages.map(publicMessage),
      typing: !!(conv.agent_due_at || conv.agent_running_since),
      awaitingHuman: conv.owner !== "agent" || pending,
    };
  }
}

const guessLangOf = (text: string) => (/[؀-ۿ]/.test(text) ? "ar" : /\b(hello|hi|please|thanks)\b/i.test(text) ? "en" : "fr");

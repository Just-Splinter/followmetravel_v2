import { Body, Controller, Get, Header, HttpCode, Inject, Logger, Post, Put, Query, Req } from "@nestjs/common";
import { Throttle } from "@nestjs/throttler";
import type { Request } from "express";
import { hkdfSync } from "node:crypto";
import { AgencyService } from "../agency/agency";
import { AuditService } from "../audit/audit.service";
import { ApiError, badRequest, forbidden, unauthorized } from "../common/errors";
import { CONFIG, type Config } from "../config";
import { REF_ALPHABET, cleanText, isRefCode, newVisitorId, normalizePhone, parseAgentSettings, parseWebchat, signVisitor, verifyVisitor } from "./chat.core";
import { AgentTools } from "./agent.tools";
import { ChatService } from "./chat.service";
import { ChatStore } from "./chat.store";

/**
 * Chat du site (« Assistant Asfari ») — routes publiques, sans secret :
 *   GET  /v1/chat/config     le chat est-il ouvert, accueil, nom de l'assistant, Concierge (puces, tranches)
 *   GET  /v1/chat/featured-offers  sélection d'accueil du Concierge (cartes du catalogue, sans session)
 *   POST /v1/chat/session    visiteur anonyme → jeton signé (gardé par le navigateur)
 *   POST /v1/chat/messages   message du visiteur (texte, ou réponse par puce traitée sans IA)
 *   GET  /v1/chat/messages   nouvelles réponses (sondage), « en train d'écrire », conseiller
 *   POST /v1/chat/profile    nom / téléphone / email facultatifs → prospect, consentements
 *   POST /v1/chat/refs       code [ref:…] du bouton WhatsApp (voyage consulté)
 *   GET|PUT /v1/chat/me/consent  client connecté : ses accords WhatsApp
 * Protection : limites par IP (Throttle), par visiteur (messages / 10 min),
 * reCAPTCHA v3 à l'ouverture d'une session si la clé est configurée.
 */

const VISITOR_MSGS_PER_10_MIN = 30;

@Controller("v1/chat")
export class WebchatController {
  private readonly logger = new Logger(WebchatController.name);
  private readonly key: Buffer;

  constructor(
    private readonly chat: ChatService,
    private readonly store: ChatStore,
    private readonly agency: AgencyService,
    private readonly audit: AuditService,
    @Inject(CONFIG) private readonly config: Config,
    private readonly tools: AgentTools,
  ) {
    this.key = Buffer.from(hkdfSync("sha256", config.cookie.secret, "followmetravel/chat", "chat visitor token v1", 32));
  }

  private visitor(token: unknown): string {
    const id = verifyVisitor(this.key, token);
    if (!id) throw unauthorized("Session du chat invalide : rouvrez le chat.");
    return id;
  }

  private async open() {
    const raw = await this.store.settings();
    return { webchat: parseWebchat(raw.webchat), agent: parseAgentSettings(raw.agent) };
  }

  @Get("config")
  @Header("Cache-Control", "public, max-age=60")
  async configView() {
    const { webchat, agent } = await this.open();
    const agency = await this.agency.get();
    return {
      enabled: webchat.enabled,
      assistant: agent.enabled && agent.web.mode !== "off",
      name: agent.persona.name,
      greeting: webchat.greeting,
      askContact: webchat.askContact,
      whatsapp: webchat.offerWhatsapp ? agency.whatsapp || null : null,
      recaptcha: !!this.config.recaptcha.secret && !this.config.recaptcha.disabled,
      concierge: webchat.concierge,
    };
  }

  /** Cartes de la barre du Concierge (3 au plus) : même constructeur que dans la conversation, sans session ni reCAPTCHA. */
  @Get("featured-offers")
  @Header("Cache-Control", "public, max-age=120")
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  async featuredOffers() {
    return { cards: await this.tools.featuredCards() };
  }

  private async verifyCaptcha(token: unknown) {
    const { secret, disabled, minScore } = this.config.recaptcha;
    if (disabled || !secret) return;
    if (typeof token !== "string" || !token) throw forbidden("Vérification anti-robot manquante.");
    try {
      const res = await fetch("https://www.google.com/recaptcha/api/siteverify", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ secret, response: token }),
        signal: AbortSignal.timeout(8_000),
      });
      const r = (await res.json()) as { success?: boolean; score?: number };
      if (!r.success || (r.score ?? 0) < minScore) throw forbidden("Vérification anti-robot refusée.");
    } catch (e) {
      if (e instanceof ApiError) throw e;
      // Google injoignable : on laisse passer (les limites par IP et par visiteur restent).
      this.logger.warn(`reCAPTCHA injoignable : ${(e as Error).message}`);
    }
  }

  @Post("session")
  @HttpCode(200)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  async session(@Body() body: Record<string, unknown>) {
    const { webchat } = await this.open();
    if (!webchat.enabled) throw new ApiError(503, "chat_closed", "Le chat est fermé pour le moment.");
    let id = verifyVisitor(this.key, body.token);
    if (!id) {
      await this.verifyCaptcha(body.recaptchaToken);
      id = newVisitorId();
    }
    const lang = ["fr", "en", "ar"].includes(String(body.lang)) ? String(body.lang) : "fr";
    const page = typeof body.page === "string" ? body.page.slice(0, 300) : null;
    const sessionId = typeof body.sessionId === "string" ? body.sessionId.slice(0, 80) : null;
    await this.chat.webSession(id, { lang, page, sessionId });
    return { token: signVisitor(this.key, id), ...(await this.chat.webPoll(id, null)) };
  }

  @Post("messages")
  @HttpCode(200)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  async post(@Body() body: Record<string, unknown>) {
    const id = this.visitor(body.token);
    const { webchat } = await this.open();
    if (!webchat.enabled) throw new ApiError(503, "chat_closed", "Le chat est fermé pour le moment.");
    const { conv } = await this.chat.webConversation(id);
    const recent = await this.store.query<{ n: string }>(
      "SELECT count(*) AS n FROM chat_messages WHERE conversation_id = $1 AND direction = 'in' AND created_at > now() - interval '10 minutes'",
      [conv.id],
    );
    if (Number(recent.rows[0]?.n ?? 0) >= VISITOR_MSGS_PER_10_MIN) throw new ApiError(429, "chat_rate_limited", "Trop de messages : patientez quelques minutes.");
    const clientMsgId = typeof body.clientMsgId === "string" && /^[A-Za-z0-9_-]{6,40}$/.test(body.clientMsgId) ? body.clientMsgId : null;
    // { message, reply? } : `reply` = réponse immédiate du Concierge à une puce (aussi renvoyée par le sondage).
    return this.chat.webPost(id, String(body.text ?? ""), clientMsgId, { answer: body.answer, context: body.context });
  }

  @Get("messages")
  @Header("Cache-Control", "private, no-store")
  @Throttle({ default: { limit: 120, ttl: 60_000 } })
  poll(@Query("token") token: string, @Query("after") after?: string) {
    const id = this.visitor(token);
    return this.chat.webPoll(id, after && /^[a-z0-9]{8,40}$/i.test(after) ? after : null);
  }

  @Post("profile")
  @HttpCode(200)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  profile(@Body() body: Record<string, unknown>) {
    return this.chat.webProfile(this.visitor(body.token), body);
  }

  /** Code du bouton WhatsApp : créé par le navigateur, enregistré ici (une fois). */
  @Post("refs")
  @HttpCode(200)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  async ref(@Body() body: Record<string, unknown>) {
    if (!isRefCode(body.code) || ![...body.code].every((ch) => REF_ALPHABET.includes(ch))) throw badRequest("Code invalide.");
    const clip = (v: unknown, n: number) => (typeof v === "string" && v.trim() ? v.trim().slice(0, n) : null);
    const pax = Number(body.pax);
    const saved = await this.store.insertRef({
      code: body.code,
      packageId: clip(body.packageId, 40),
      sessionId: clip(body.sessionId, 80),
      page: clip(body.page, 300),
      departure: clip(body.departure, 40),
      pax: Number.isInteger(pax) && pax > 0 && pax < 100 ? pax : null,
    });
    return { ok: saved };
  }

  /* ── Espace client : accords WhatsApp ─────────────────────────────── */

  @Get("me/consent")
  @Header("Cache-Control", "private, no-store")
  async myConsent(@Req() req: Request) {
    if (!req.user) throw unauthorized();
    const c = await this.store.contactByUser(req.user.id);
    return {
      phone: c?.phone_e164 ?? null,
      utility: !!c?.utility_opt_in_at && !c?.utility_opt_out_at,
      marketing: c?.marketing_status === "opted_in",
      stopped: c?.marketing_status === "stopped",
    };
  }

  @Put("me/consent")
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  async setMyConsent(@Req() req: Request, @Body() body: Record<string, unknown>) {
    if (!req.user) throw unauthorized();
    const phone = normalizePhone(body.phone);
    if (!phone) throw badRequest("Numéro WhatsApp invalide.");
    const c = await this.store.recordConsent(
      phone,
      { utility: body.utility === true, marketing: body.marketing === true, revoke: true },
      "client_space",
      { utility: cleanText(body.textUtility, 500), marketing: cleanText(body.textMarketing, 500) },
      { name: req.user.name, email: req.user.email, userId: req.user.id },
    );
    if (c && !c.user_id) await this.store.updateContact(c.id, { user_id: req.user.id });
    if (c) await this.audit.record({ caller: { id: req.user.id, name: req.user.name || req.user.email, roles: [], isAdmin: false, isStaff: false }, collection: "chat_contacts", documentId: c.id, action: "consent", message: `Accords WhatsApp (espace client) : suivi ${body.utility === true ? "oui" : "non"}, offres ${body.marketing === true ? "oui" : "non"}` });
    return this.myConsent(req);
  }
}

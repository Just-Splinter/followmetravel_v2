import { Body, Controller, Delete, Get, Header, HttpCode, Param, Patch, Post, Put, Query, Req } from "@nestjs/common";
import { Throttle } from "@nestjs/throttler";
import type { Request } from "express";
import { AuditService } from "../audit/audit.service";
import { toCaller } from "../auth/users";
import { EDITORS, hasRole, type Caller } from "../collections/policies";
import { badRequest, forbidden, notFound, unauthorized } from "../common/errors";
import { DbService } from "../db/db.service";
import { WA_TRIGGERS, WA_VARIABLES, parseTriggers, templateBody, templateSlots } from "../whatsapp/whatsapp.core";
import { WhatsappSender, parseConnection } from "../whatsapp/whatsapp.sender";
import { DEFAULT_GUARDRAILS, DEFAULT_WWEB_TEXTS, GUARDRAIL_BOUNDS, parseWwebSettings } from "../whatsapp/wweb.core";
import { WhatsappService } from "../whatsapp/whatsapp.service";
import {
  INTENTS, INTENT_LABELS, TOOL_NAMES, cleanText, parseAgentSettings, parseQuietHours, parseRouting, parseWebchat,
} from "./chat.core";
import { ChatService } from "./chat.service";
import { ChatStatsService } from "./chat.stats";
import { ChatStore } from "./chat.store";

/**
 * Dashboard « WhatsApp » (inbox des deux canaux, automatisations, modèles,
 * agent, contacts, statistiques).
 *   - inbox, contacts, statistiques (sans coûts) : admin et conseiller ;
 *   - réglages, modèles (synchro, variables), simulateur, traces complètes
 *     de l'agent (outils, modèle, tokens, coût) : admin.
 * Écritures : en-tête X-Fmt-Client (requireClientHeader, main.ts).
 */

const SETTING_KEYS = ["connection", "triggers", "agent", "routing", "quiet_hours", "webchat", "wweb"] as const;
type SettingKey = (typeof SETTING_KEYS)[number];
const DAY = 86_400_000;

function caller(req: Request): Caller {
  const c = toCaller(req.user);
  if (!c) throw unauthorized();
  return c;
}

/** Inbox : admin et conseiller (pas la comptabilité). */
function sales(req: Request): Caller {
  const c = caller(req);
  if (!hasRole(c, EDITORS)) throw forbidden("Conversations : réservé à l'administrateur et aux conseillers.");
  return c;
}

function admin(req: Request): Caller {
  const c = caller(req);
  if (!c.isAdmin) throw forbidden("Réglages WhatsApp : réservé à l'administrateur.");
  return c;
}

/** Valeur d'un réglage envoyée par le dashboard → valeur validée. */
export function parseSetting(key: SettingKey, value: unknown): unknown {
  switch (key) {
    case "connection": return parseConnection(value);
    case "triggers": return parseTriggers(value);
    case "agent": return parseAgentSettings(value);
    case "routing": return parseRouting(value);
    case "quiet_hours": return parseQuietHours(value);
    case "webchat": return parseWebchat(value);
    case "wweb": return parseWwebSettings(value);
  }
}

@Controller("v1")
export class ChatController {
  constructor(
    private readonly chat: ChatService,
    private readonly store: ChatStore,
    private readonly stats: ChatStatsService,
    private readonly wa: WhatsappService,
    private readonly sender: WhatsappSender,
    private readonly audit: AuditService,
    private readonly db: DbService,
  ) {}

  /* ── Inbox ────────────────────────────────────────────────────────── */

  @Get("conversations")
  @Header("Cache-Control", "private, no-store")
  list(@Req() req: Request, @Query() q: Record<string, unknown>) {
    return this.chat.list(sales(req), q);
  }

  @Get("conversations/:id")
  @Header("Cache-Control", "private, no-store")
  detail(@Req() req: Request, @Param("id") id: string) {
    return this.chat.detail(id, sales(req));
  }

  @Post("conversations/:id/messages")
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  reply(@Req() req: Request, @Param("id") id: string, @Body() body: Record<string, unknown>) {
    return this.chat.reply(id, sales(req), String(body.text ?? ""));
  }

  /** Programme d'un voyage en fichier (WhatsApp Web) : brochure partageable, sinon le PDF généré. */
  @Post("conversations/:id/programme")
  sendProgramme(@Req() req: Request, @Param("id") id: string, @Body() body: Record<string, unknown>) {
    return this.chat.sendProgramme(id, sales(req), String(body?.packageId ?? ""), typeof body?.caption === "string" ? body.caption : undefined);
  }

  @Post("conversations/:id/notes")
  note(@Req() req: Request, @Param("id") id: string, @Body() body: Record<string, unknown>) {
    return this.chat.note(id, sales(req), String(body.text ?? ""));
  }

  @Patch("conversations/:id")
  update(@Req() req: Request, @Param("id") id: string, @Body() body: Record<string, unknown>) {
    return this.chat.update(id, sales(req), body ?? {});
  }

  /**
   * Suppression définitive de conversations (messages et réponses de l'assistant compris) :
   * administrateur seulement, 500 au plus par appel. Body : { ids: string[] }.
   */
  @Post("conversations/delete")
  @HttpCode(200)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  async deleteConversations(@Req() req: Request, @Body() body: Record<string, unknown>) {
    const c = caller(req);
    if (!c.isAdmin) throw forbidden("Supprimer des conversations : réservé à l'administrateur.");
    const raw = Array.isArray(body?.ids) ? body.ids : [];
    const ids = [...new Set(raw.filter((x): x is string => typeof x === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(x)))];
    if (!ids.length) throw badRequest("Aucune conversation à supprimer.");
    if (ids.length > 500) throw badRequest("500 conversations au plus à la fois.");
    const deleted = await this.store.deleteConversations(ids);
    await this.audit.record({
      caller: c, collection: "chat_conversations", documentId: deleted.length === 1 ? deleted[0] : "bulk", action: "delete",
      message: `${deleted.length} conversation${deleted.length > 1 ? "s" : ""} supprimée${deleted.length > 1 ? "s" : ""} (messages compris)`,
    });
    return { deleted: deleted.length, ids: deleted };
  }

  @Post("conversations/:id/template")
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  template(@Req() req: Request, @Param("id") id: string, @Body() body: Record<string, unknown>) {
    return this.wa.sendTemplateFromInbox(id, sales(req), body ?? {});
  }

  @Post("conversations/:id/regenerate")
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  regenerate(@Req() req: Request, @Param("id") id: string) {
    return this.chat.regenerate(id, sales(req));
  }

  @Post("agent-runs/:id/approve")
  @HttpCode(200)
  approve(@Req() req: Request, @Param("id") id: string, @Body() body: Record<string, unknown>) {
    return this.chat.approve(id, sales(req), typeof body?.text === "string" ? body.text : undefined);
  }

  @Post("agent-runs/:id/reject")
  @HttpCode(200)
  reject(@Req() req: Request, @Param("id") id: string, @Body() body: Record<string, unknown>) {
    return this.chat.rejectSuggestion(id, sales(req), typeof body?.reason === "string" ? body.reason : undefined);
  }

  /* ── Réglages et catalogues ───────────────────────────────────────── */

  /** Tout ce que le dashboard affiche d'un coup : réglages, catalogues, modèles, équipe, état de la connexion. */
  @Get("chat-admin/overview")
  @Header("Cache-Control", "private, no-store")
  async overview(@Req() req: Request) {
    const c = sales(req);
    const raw = await this.store.settings();
    const templates = await this.store.templates();
    const team = await this.db.query<{ id: string; name: string; email: string }>(
      "SELECT id, name, email FROM users WHERE labels && ARRAY['admin','agent']::text[] AND status ORDER BY name",
    );
    const knowledge = await this.store.knowledge(false);
    return {
      isAdmin: c.isAdmin,
      settings: {
        connection: parseConnection(raw.connection),
        triggers: parseTriggers(raw.triggers),
        agent: parseAgentSettings(raw.agent),
        routing: parseRouting(raw.routing),
        quiet_hours: parseQuietHours(raw.quiet_hours),
        webchat: parseWebchat(raw.webchat),
        wweb: parseWwebSettings(raw.wweb),
      },
      connection: c.isAdmin ? await this.wa.connectionView() : null,
      catalog: {
        triggers: WA_TRIGGERS,
        variables: WA_VARIABLES,
        intents: INTENTS.map((k) => ({ key: k, label: INTENT_LABELS[k] })),
        tools: TOOL_NAMES,
        wweb: { defaultTexts: DEFAULT_WWEB_TEXTS, defaultGuardrails: DEFAULT_GUARDRAILS, bounds: GUARDRAIL_BOUNDS },
      },
      templates: templates.map((t) => ({
        name: t.name, language: t.language, category: t.category, status: t.status, quality: t.quality, rejectedReason: t.rejected_reason,
        body: templateBody(t.components), slots: templateSlots(t.components), mapping: t.mapping, syncedAt: t.synced_at?.toISOString?.() ?? null,
      })),
      knowledge: knowledge.map((k) => ({ id: k.id, topic: k.topic, question: k.question, answerFr: k.answer_fr, answerAr: k.answer_ar, answerDarija: k.answer_darija, tags: k.tags, validated: k.validated, updatedAt: k.updated_at.toISOString(), updatedBy: k.updated_by })),
      team: team.rows.map((u) => ({ id: u.id, name: u.name || u.email })),
    };
  }

  @Put("chat-admin/settings/:key")
  async saveSetting(@Req() req: Request, @Param("key") key: string, @Body() body: Record<string, unknown>) {
    const c = admin(req);
    if (!SETTING_KEYS.includes(key as SettingKey)) throw notFound("setting_not_found", "Réglage inconnu.");
    const value = parseSetting(key as SettingKey, body?.value);
    // Fournisseur WhatsApp Web : seulement si le worker est configuré côté serveur.
    if (key === "connection" && (value as { provider?: string }).provider === "wweb" && !this.sender.wweb?.configured()) {
      throw badRequest("WhatsApp Web non configuré sur le serveur (WWEB_URL et WWEB_SHARED_SECRET).", "wweb_not_configured");
    }
    await this.store.setSetting(key, value, c.name || c.id);
    const labels: Record<string, string> = { connection: "Connexion WhatsApp", triggers: "Automatisations WhatsApp", agent: "Agent conversationnel", routing: "Routage des conversations", quiet_hours: "Heures calmes WhatsApp", webchat: "Chat du site", wweb: "WhatsApp Web (textes et garde-fous)" };
    await this.audit.record({ caller: c, collection: "chat_settings", documentId: key, action: "update", message: `${labels[key]} : réglages modifiés` });
    return { key, value };
  }

  @Post("chat-admin/test-connection")
  @HttpCode(200)
  @Throttle({ default: { limit: 20, ttl: 600_000 } })
  async testConnection(@Req() req: Request) {
    admin(req);
    const cfg = await this.sender.config();
    return this.sender.kapso.ping(cfg);
  }

  @Post("chat-admin/templates/sync")
  @HttpCode(200)
  @Throttle({ default: { limit: 10, ttl: 600_000 } })
  sync(@Req() req: Request) {
    return this.wa.syncTemplates(admin(req));
  }

  @Put("chat-admin/templates/:name/:language/mapping")
  async mapping(@Req() req: Request, @Param("name") name: string, @Param("language") language: string, @Body() body: Record<string, unknown>) {
    const t = await this.wa.setMapping(name, language, body?.mapping, admin(req));
    return { mapping: t?.mapping ?? [] };
  }

  @Get("chat-admin/outbox")
  @Header("Cache-Control", "private, no-store")
  async outbox(@Req() req: Request, @Query("status") status?: string) {
    admin(req);
    return { items: await this.store.outbox({ status: status || undefined, limit: 100 }) };
  }

  @Post("chat-admin/reconcile")
  @HttpCode(200)
  @Throttle({ default: { limit: 5, ttl: 600_000 } })
  reconcile(@Req() req: Request) {
    admin(req);
    return this.wa.reconcile();
  }

  /* ── Contacts et consentements ────────────────────────────────────── */

  @Get("chat-admin/contacts")
  @Header("Cache-Control", "private, no-store")
  async contacts(@Req() req: Request, @Query() q: Record<string, string>) {
    sales(req);
    const res = await this.store.listContacts({ search: q.search?.slice(0, 80), consent: q.consent, limit: Number(q.limit) || 50, offset: Number(q.offset) || 0 });
    return { total: res.total, contacts: res.contacts.map((k) => this.chat.viewContact(k)) };
  }

  @Patch("chat-admin/contacts/:id")
  contact(@Req() req: Request, @Param("id") id: string, @Body() body: Record<string, unknown>) {
    return this.chat.updateContact(id, sales(req), body ?? {});
  }

  /* ── Base de connaissances ────────────────────────────────────────── */

  @Put("chat-admin/knowledge")
  async saveKnowledge(@Req() req: Request, @Body() body: Record<string, unknown>) {
    const c = admin(req);
    const topic = cleanText(body.topic, 80);
    const question = cleanText(body.question, 300);
    if (!topic || !question) throw badRequest("Thème et question sont requis.");
    const row = await this.store.saveKnowledge({
      id: typeof body.id === "string" && /^[a-z0-9]{8,40}$/i.test(body.id) ? body.id : undefined,
      topic, question,
      answer_fr: cleanText(body.answerFr, 3000), answer_ar: cleanText(body.answerAr, 3000), answer_darija: cleanText(body.answerDarija, 3000),
      tags: Array.isArray(body.tags) ? body.tags.map((t) => cleanText(t, 40)).filter(Boolean).slice(0, 20) : [],
      validated: body.validated === true,
    }, c.name || c.id);
    await this.audit.record({ caller: c, collection: "chat_knowledge", documentId: row.id, action: "update", message: `FAQ de l'agent : « ${question.slice(0, 80)} »${row.validated ? " (validée)" : ""}` });
    return { id: row.id };
  }

  @Delete("chat-admin/knowledge/:id")
  @HttpCode(200)
  async deleteKnowledge(@Req() req: Request, @Param("id") id: string) {
    const c = admin(req);
    const ok = await this.store.deleteKnowledge(id);
    if (!ok) throw notFound("knowledge_not_found", "Entrée introuvable.");
    await this.audit.record({ caller: c, collection: "chat_knowledge", documentId: id, action: "delete", message: "FAQ de l'agent : entrée supprimée" });
    return { deleted: true };
  }

  /* ── Agent : simulateur, journal ──────────────────────────────────── */

  @Post("chat-admin/simulate")
  @HttpCode(200)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  simulate(@Req() req: Request, @Body() body: Record<string, unknown>) {
    return this.chat.simulate(admin(req), body ?? {});
  }

  @Get("chat-admin/runs")
  @Header("Cache-Control", "private, no-store")
  runs(@Req() req: Request, @Query() q: Record<string, unknown>) {
    return this.chat.runs(admin(req), q);
  }

  /* ── Statistiques ─────────────────────────────────────────────────── */

  @Get("chat-admin/stats")
  @Header("Cache-Control", "private, no-store")
  statsSummary(@Req() req: Request, @Query("from") from?: string, @Query("to") to?: string) {
    const c = sales(req);
    const end = to && /^\d{4}-\d{2}-\d{2}$/.test(to) ? new Date(`${to}T00:00:00Z`) : new Date(Math.ceil(Date.now() / DAY) * DAY);
    const start = from && /^\d{4}-\d{2}-\d{2}$/.test(from) ? new Date(`${from}T00:00:00Z`) : new Date(end.getTime() - 30 * DAY);
    if (!(start < end) || end.getTime() - start.getTime() > 400 * DAY) throw badRequest("Période invalide (400 jours au plus).");
    // Coûts : administrateur seulement.
    return this.stats.summary(start, end, c.isAdmin);
  }
}

import { Body, Controller, Get, Header, HttpCode, Post, Put, Req } from "@nestjs/common";
import { Throttle } from "@nestjs/throttler";
import type { Request } from "express";
import { AuditService } from "../audit/audit.service";
import { toCaller } from "../auth/users";
import type { Caller } from "../collections/policies";
import { ApiError, badRequest, forbidden, unauthorized } from "../common/errors";
import { ChatStore } from "../chat/chat.store";
import { parseConnection } from "./whatsapp.sender";
import { parseProvider } from "./wweb.core";
import { WwebTransport } from "./wweb.transport";

/**
 * Dashboard → WhatsApp → Automatisations, connexion WhatsApp Web (admin) :
 *   GET  /v1/chat-admin/wweb/status    état du worker (QR code compris), suspension, compteurs
 *   POST /v1/chat-admin/wweb/logout    déconnecter l'appareil (session effacée)
 *   POST /v1/chat-admin/wweb/restart   relancer le navigateur (nouveau QR code)
 *   POST /v1/chat-admin/wweb/resume    reprendre les envois suspendus
 *   PUT  /v1/chat-admin/wweb/provider  { provider: "kapso" | "wweb" }
 * Le navigateur ne connaît ni l'adresse du worker ni le secret : tout passe
 * par l'API. Actions (sauf la lecture de l'état, interrogée toutes les 3 s)
 * enregistrées dans le journal d'audit. Textes et garde-fous : PUT
 * /v1/chat-admin/settings/wweb (ChatController, audité).
 */

function admin(req: Request): Caller {
  const c = toCaller(req.user);
  if (!c) throw unauthorized();
  if (!c.isAdmin) throw forbidden("WhatsApp Web : réservé à l'administrateur.");
  return c;
}

const workerError = (e: unknown) => new ApiError(502, "wweb_unavailable", `Service WhatsApp Web : ${(e as Error).message}`.slice(0, 300));

@Controller("v1/chat-admin/wweb")
export class WwebAdminController {
  constructor(
    private readonly wweb: WwebTransport,
    private readonly store: ChatStore,
    private readonly audit: AuditService,
  ) {}

  private requireConfigured() {
    if (!this.wweb.configured()) throw badRequest("WhatsApp Web non configuré sur le serveur (WWEB_URL et WWEB_SHARED_SECRET) : voir infra/k8s/README.md.", "wweb_not_configured");
  }

  @Get("status")
  @Header("Cache-Control", "private, no-store")
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  async status(@Req() req: Request) {
    admin(req);
    const provider = parseConnection((await this.store.settings()).connection).provider;
    return { provider, ...(await this.wweb.view()) };
  }

  @Post("logout")
  @HttpCode(200)
  @Throttle({ default: { limit: 5, ttl: 600_000 } })
  async logout(@Req() req: Request) {
    const c = admin(req);
    this.requireConfigured();
    try {
      await this.wweb.client.logout();
    } catch (e) {
      throw workerError(e);
    }
    await this.audit.record({ caller: c, collection: "chat_settings", documentId: "wweb", action: "update", message: "WhatsApp Web : appareil déconnecté par l'administrateur" });
    return { ok: true };
  }

  @Post("restart")
  @HttpCode(200)
  @Throttle({ default: { limit: 10, ttl: 600_000 } })
  async restart(@Req() req: Request) {
    const c = admin(req);
    this.requireConfigured();
    try {
      await this.wweb.client.restart();
    } catch (e) {
      throw workerError(e);
    }
    await this.audit.record({ caller: c, collection: "chat_settings", documentId: "wweb", action: "update", message: "WhatsApp Web : redémarrage demandé" });
    return { ok: true };
  }

  @Post("resume")
  @HttpCode(200)
  async resume(@Req() req: Request) {
    const c = admin(req);
    return { guard: await this.wweb.resume(c) };
  }

  @Put("provider")
  async provider(@Req() req: Request, @Body() body: Record<string, unknown>) {
    const c = admin(req);
    if (body?.provider !== "kapso" && body?.provider !== "wweb") throw badRequest("Fournisseur inconnu (kapso ou wweb).");
    const provider = parseProvider(body.provider);
    if (provider === "wweb") this.requireConfigured();
    const conn = parseConnection((await this.store.settings()).connection);
    if (conn.provider === provider) return { connection: conn };
    const next = { ...conn, provider };
    await this.store.setSetting("connection", next, c.name || c.id);
    await this.audit.record({ caller: c, collection: "chat_settings", documentId: "connection", action: "update", message: `WhatsApp : fournisseur ${provider === "wweb" ? "WhatsApp Web (QR code)" : "API officielle (Kapso)"} activé` });
    return { connection: next };
  }
}

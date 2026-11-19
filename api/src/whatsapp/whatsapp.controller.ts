import { Body, Controller, HttpCode, Post, Req, Res } from "@nestjs/common";
import { SkipThrottle, Throttle } from "@nestjs/throttler";
import type { Request, Response } from "express";
import { toCaller } from "../auth/users";
import { EDITORS, hasRole } from "../collections/policies";
import { badRequest, forbidden, unauthorized } from "../common/errors";
import { WhatsappService } from "./whatsapp.service";

/**
 * WhatsApp (Kapso) :
 *   POST /v1/whatsapp/webhook           webhooks Kapso (signature HMAC, sans session)
 *   POST /v1/whatsapp/wweb/inbound      événements du worker WhatsApp Web (signature HMAC, interne)
 *   POST /v1/whatsapp/abandon-followup  relance « réservation abandonnée » (équipe)
 */
@Controller("v1/whatsapp")
export class WhatsappController {
  constructor(private readonly wa: WhatsappService) {}

  /**
   * URL à déclarer chez Kapso : https://<api>/v1/whatsapp/webhook. Réponse
   * en moins de 10 s (Kapso renvoie deux fois au plus) : le traitement suit.
   * 401 : signature invalide ; 503 : secret non configuré (Kapso renverra).
   */
  @Post("webhook")
  @SkipThrottle()
  async webhook(@Req() req: Request & { rawBody?: Buffer }, @Res() res: Response) {
    const out = await this.wa.receive(req.rawBody, req.headers as Record<string, unknown>, req.body);
    res.status(out.status).json(out.status === 200 ? { ok: true, ...(out.duplicate ? { duplicate: true } : {}) } : { ok: false });
  }

  /**
   * Événements du worker WhatsApp Web (messages reçus, accusés, état de la
   * connexion). Signature HMAC (WWEB_SHARED_SECRET) ; appel interne au
   * cluster seulement : une requête passée par l'Ingress (X-Forwarded-For,
   * X-Real-IP) est refusée.
   */
  @Post("wweb/inbound")
  @SkipThrottle()
  async wwebInbound(@Req() req: Request & { rawBody?: Buffer }, @Res() res: Response) {
    if (process.env.WWEB_INBOUND_ALLOW_PROXIED !== "true" && (req.headers["x-forwarded-for"] || req.headers["x-real-ip"])) {
      res.status(403).json({ ok: false });
      return;
    }
    const out = await this.wa.receiveWweb(req.rawBody, req.headers as Record<string, unknown>, req.body);
    res.status(out.status).json(out.status === 200 ? { ok: true, ...(out.duplicate ? { duplicate: true } : {}) } : { ok: false });
  }

  @Post("abandon-followup")
  @HttpCode(200)
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  abandon(@Req() req: Request, @Body() body: Record<string, unknown>) {
    const caller = toCaller(req.user);
    if (!caller) throw unauthorized();
    if (!hasRole(caller, EDITORS)) throw forbidden();
    if (typeof body.userId !== "string" || typeof body.packageId !== "string") throw badRequest("userId et packageId sont requis.");
    return this.wa.abandonFollowup(body.userId, body.packageId, caller);
  }
}

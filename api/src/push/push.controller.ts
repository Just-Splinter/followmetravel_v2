import { Body, Controller, Delete, Get, Header, HttpCode, Param, Post, Put, Query, Req } from "@nestjs/common";
import { Throttle } from "@nestjs/throttler";
import type { Request } from "express";
import { toCaller } from "../auth/users";
import type { Caller } from "../collections/policies";
import { badRequest, forbidden, unauthorized } from "../common/errors";
import { PushService } from "./push.service";

const PRIVATE = "private, no-store";

/**
 * Notifications Web Push.
 *  - Public : clé publique VAPID, désabonnement par endpoint, renouvellement
 *    par le service worker, ping de clic (jeton signé).
 *  - Équipe : abonnement de ses appareils, préférences par événement, test.
 *  - Admin : contact VAPID, régénération des clés.
 * Écritures : en-tête X-Fmt-Client exigé par requireClientHeader (main.ts).
 */
@Controller("v1/push")
export class PushController {
  constructor(private readonly push: PushService) {}

  private requireStaff(req: Request): Caller {
    const caller = toCaller(req.user);
    if (!caller) throw unauthorized();
    if (!caller.isStaff) throw forbidden("Notifications : réservé à l'équipe.");
    return caller;
  }

  private requireAdmin(req: Request): Caller {
    const caller = this.requireStaff(req);
    if (!caller.isAdmin) throw forbidden("Réglages des notifications : réservé à l'administrateur.");
    return caller;
  }

  /* ── Public ───────────────────────────────────────────────────────── */

  /** applicationServerKey du navigateur (créée à la première demande). */
  @Get("public-key")
  @Header("Cache-Control", "no-cache")
  async publicKey() {
    return { publicKey: await this.push.publicKey() };
  }

  /** `{ subscription, audience?: "staff" | "public", lang?, interests?, consent? }` */
  @Post("subscriptions")
  @HttpCode(201)
  @Header("Cache-Control", PRIVATE)
  @Throttle({ default: { limit: 20, ttl: 600_000 } })
  subscribe(@Req() req: Request, @Body() body: Record<string, unknown>) {
    return this.push.subscribe(toCaller(req.user), body ?? {}, req.get("user-agent"));
  }

  /** Désabonnement de ce navigateur : `{ endpoint }` (ou ?endpoint=). */
  @Delete("subscriptions")
  @HttpCode(200)
  @Header("Cache-Control", PRIVATE)
  @Throttle({ default: { limit: 30, ttl: 600_000 } })
  unsubscribe(@Body() body: Record<string, unknown>, @Query("endpoint") endpoint?: string) {
    return this.push.unsubscribeEndpoint(body?.endpoint ?? endpoint);
  }

  /** Service worker (pushsubscriptionchange) : `{ oldEndpoint, oldAuth, subscription }`. */
  @Post("subscriptions/renew")
  @HttpCode(200)
  @Header("Cache-Control", PRIVATE)
  @Throttle({ default: { limit: 20, ttl: 600_000 } })
  renew(@Body() body: Record<string, unknown>) {
    return this.push.renew(body ?? {});
  }

  /** Ping du service worker au clic : `{ m, s, t, a? }`. Toujours 200 (rien à apprendre). */
  @Post("clicks")
  @HttpCode(200)
  @Header("Cache-Control", PRIVATE)
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  click(@Body() body: Record<string, unknown>) {
    return this.push.recordClick(body ?? {});
  }

  /* ── Équipe ───────────────────────────────────────────────────────── */

  /** Mes appareils abonnés. */
  @Get("subscriptions")
  @Header("Cache-Control", PRIVATE)
  async devices(@Req() req: Request) {
    const caller = this.requireStaff(req);
    return { devices: await this.push.devices(caller.id) };
  }

  @Delete("subscriptions/:id")
  @HttpCode(200)
  @Header("Cache-Control", PRIVATE)
  @Throttle({ default: { limit: 30, ttl: 600_000 } })
  removeDevice(@Req() req: Request, @Param("id") id: string) {
    const caller = this.requireStaff(req);
    return this.push.removeDevice(caller.id, id);
  }

  @Get("prefs")
  @Header("Cache-Control", PRIVATE)
  prefs(@Req() req: Request) {
    return this.push.prefs(this.requireStaff(req));
  }

  /** `{ prefs: [{ event, enabled, scope?: "all" | "mine" }] }` */
  @Put("prefs")
  @Header("Cache-Control", PRIVATE)
  @Throttle({ default: { limit: 60, ttl: 600_000 } })
  savePrefs(@Req() req: Request, @Body() body: Record<string, unknown>) {
    return this.push.savePrefs(this.requireStaff(req), body);
  }

  /** Notification de test à tous mes appareils. */
  @Post("test")
  @HttpCode(200)
  @Header("Cache-Control", PRIVATE)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  test(@Req() req: Request) {
    return this.push.sendTest(this.requireStaff(req));
  }

  /* ── Admin ────────────────────────────────────────────────────────── */

  @Get("admin/settings")
  @Header("Cache-Control", PRIVATE)
  settings(@Req() req: Request) {
    this.requireAdmin(req);
    return this.push.adminSettings();
  }

  /** `{ subject }` : email ou URL https ; vide pour revenir à l'email de l'agence. */
  @Put("admin/settings")
  @Header("Cache-Control", PRIVATE)
  @Throttle({ default: { limit: 10, ttl: 600_000 } })
  setSettings(@Req() req: Request, @Body() body: Record<string, unknown>) {
    const caller = this.requireAdmin(req);
    return this.push.setSubject(body?.subject, caller);
  }

  /** `{ confirm: true }` : nouvelles clés, tous les abonnements sont à refaire. */
  @Post("admin/keys/regenerate")
  @HttpCode(200)
  @Header("Cache-Control", PRIVATE)
  @Throttle({ default: { limit: 3, ttl: 600_000 } })
  regenerate(@Req() req: Request, @Body() body: Record<string, unknown>) {
    const caller = this.requireAdmin(req);
    if (body?.confirm !== true) throw badRequest("Confirmation requise : tous les abonnements devront être refaits.");
    return this.push.regenerateKeys(caller);
  }
}

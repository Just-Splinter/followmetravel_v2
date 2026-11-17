import { Body, Controller, Delete, Get, Header, HttpCode, Optional, Param, Post, Put, Query, Req } from "@nestjs/common";
import { Throttle } from "@nestjs/throttler";
import type { Request } from "express";
import { toCaller } from "../auth/users";
import { EDITORS, hasRole, type Caller } from "../collections/policies";
import { badRequest, forbidden, unauthorized } from "../common/errors";
import { ExpoPushService } from "./expo.service";
import { staffLangOf } from "./push.i18n";
import { PushCampaignService } from "./push.campaigns";
import { PushService } from "./push.service";

const PRIVATE = "private, no-store";

/**
 * Notifications Web Push.
 *  - Public : clé publique VAPID, désabonnement par endpoint, renouvellement
 *    par le service worker, ping de clic (jeton signé).
 *  - Visiteurs : abonnement aux offres (consentement), gestion de ce
 *    navigateur par son endpoint, désinscription en un clic.
 *  - Comptes connectés : leurs appareils et leurs préférences (équipe :
 *    événements de l'agence ; client : notifications de service), test.
 *  - Campagnes : préparées par l'admin ou un conseiller, envoyées par l'admin.
 *  - Admin : contact VAPID, régénération des clés.
 * Écritures : en-tête X-Fmt-Client exigé par requireClientHeader (main.ts).
 */
@Controller("v1/push")
export class PushController {
  constructor(
    private readonly push: PushService,
    private readonly campaigns: PushCampaignService,
    @Optional() private readonly expo?: ExpoPushService,
  ) {}

  private native(): ExpoPushService {
    if (!this.expo) throw badRequest("Notifications natives indisponibles.");
    return this.expo;
  }

  private requireUser(req: Request): Caller {
    const caller = toCaller(req.user);
    if (!caller) throw unauthorized();
    return caller;
  }

  private requireEditor(req: Request): Caller {
    const caller = this.requireStaff(req);
    if (!hasRole(caller, EDITORS)) throw forbidden("Campagnes push : admin ou conseiller.");
    return caller;
  }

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

  /** Ce navigateur : `{ endpoint }` → abonné ?, offres, centres d'intérêt. */
  @Post("subscriptions/lookup")
  @HttpCode(200)
  @Header("Cache-Control", PRIVATE)
  @Throttle({ default: { limit: 60, ttl: 600_000 } })
  lookup(@Body() body: Record<string, unknown>) {
    return this.push.lookup(body?.endpoint);
  }

  /** Offres reçues par ce navigateur : `{ endpoint, marketing, interests, lang? }`. */
  @Put("subscriptions/marketing")
  @Header("Cache-Control", PRIVATE)
  @Throttle({ default: { limit: 30, ttl: 600_000 } })
  marketing(@Body() body: Record<string, unknown>) {
    return this.push.updateMarketing(body ?? {});
  }

  /** Désinscription en un clic (bouton « Se désabonner » d'une notification) : `{ s, t }`. */
  @Post("unsubscribe")
  @HttpCode(200)
  @Header("Cache-Control", PRIVATE)
  @Throttle({ default: { limit: 30, ttl: 600_000 } })
  unsubscribeOneClick(@Body() body: Record<string, unknown>) {
    return this.push.unsubscribeOneClick(body ?? {});
  }

  /** Ping du service worker au clic : `{ m, s, t, a? }`. Toujours 200 (rien à apprendre). */
  @Post("clicks")
  @HttpCode(200)
  @Header("Cache-Control", PRIVATE)
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  click(@Body() body: Record<string, unknown>) {
    return this.push.recordClick(body ?? {});
  }

  /* ── Comptes connectés (équipe et clients) ───────────────────────── */

  /** Mes appareils abonnés (équipe : ceux du dashboard ; client : ceux de son espace). */
  @Get("subscriptions")
  @Header("Cache-Control", PRIVATE)
  async devices(@Req() req: Request) {
    const caller = this.requireUser(req);
    return { devices: await this.push.devices(caller.id, caller.isStaff ? "staff" : "public") };
  }

  @Delete("subscriptions/:id")
  @HttpCode(200)
  @Header("Cache-Control", PRIVATE)
  @Throttle({ default: { limit: 30, ttl: 600_000 } })
  removeDevice(@Req() req: Request, @Param("id") id: string) {
    const caller = this.requireUser(req);
    return this.push.removeDevice(caller.id, id);
  }

  /** Équipe : événements de l'agence ; client : notifications de service (`?lang=fr|en|ar`). */
  @Get("prefs")
  @Header("Cache-Control", PRIVATE)
  prefs(@Req() req: Request, @Query("lang") lang?: string) {
    return this.push.prefs(this.requireUser(req), lang);
  }

  /** `{ prefs: [{ event, enabled, scope?: "all" | "mine" }] }` */
  @Put("prefs")
  @Header("Cache-Control", PRIVATE)
  @Throttle({ default: { limit: 60, ttl: 600_000 } })
  savePrefs(@Req() req: Request, @Body() body: Record<string, unknown>, @Query("lang") lang?: string) {
    return this.push.savePrefs(this.requireUser(req), body, lang);
  }

  /** Notification de test à tous mes appareils. */
  @Post("test")
  @HttpCode(200)
  @Header("Cache-Control", PRIVATE)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  test(@Req() req: Request) {
    return this.push.sendTest(this.requireStaff(req));
  }

  /* ── Application mobile (Expo) ────────────────────────────────────── */

  /** `{ deviceId, expoPushToken, locale: "fr" | "ar" }` — équipe connectée à l'app. */
  @Post("devices")
  @HttpCode(201)
  @Header("Cache-Control", PRIVATE)
  @Throttle({ default: { limit: 30, ttl: 600_000 } })
  registerDevice(@Req() req: Request, @Body() body: Record<string, unknown>) {
    return this.native().register(this.requireStaff(req), req.mobileSession, body ?? {});
  }

  @Delete("devices/:deviceId")
  @HttpCode(200)
  @Header("Cache-Control", PRIVATE)
  unregisterDevice(@Req() req: Request, @Param("deviceId") deviceId: string) {
    return this.native().unregister(this.requireStaff(req), deviceId);
  }

  /** Centre de notifications de l'app : 30 derniers jours, `?cursor=` pour la suite. */
  @Get("inbox")
  @Header("Cache-Control", PRIVATE)
  inbox(@Req() req: Request, @Query("cursor") cursor?: string, @Query("lang") lang?: string) {
    // Langue : ?lang=, sinon Accept-Language envoyé par l'app.
    return this.native().inbox(this.requireStaff(req).id, cursor, staffLangOf(lang ?? req.get("accept-language")));
  }

  /** `{ ids: [...] }` ou `{ ids: "all" }`. */
  @Post("inbox/read")
  @HttpCode(200)
  @Header("Cache-Control", PRIVATE)
  inboxRead(@Req() req: Request, @Body() body: Record<string, unknown>) {
    return this.native().markRead(this.requireStaff(req).id, body?.ids);
  }

  /* ── Campagnes (admin, conseiller) ────────────────────────────────── */

  @Get("campaigns")
  @Header("Cache-Control", PRIVATE)
  listCampaigns(@Req() req: Request) {
    this.requireEditor(req);
    return this.campaigns.list();
  }

  /** Abonnés par segment (offres, langues, Omra, destinations, départs à venir). */
  @Get("audience")
  @Header("Cache-Control", PRIVATE)
  audience(@Req() req: Request) {
    this.requireEditor(req);
    return this.campaigns.audience();
  }

  /** `{ segment }` → nombre d'abonnés visés. */
  @Post("audience/count")
  @HttpCode(200)
  @Header("Cache-Control", PRIVATE)
  @Throttle({ default: { limit: 120, ttl: 600_000 } })
  countAudience(@Req() req: Request, @Body() body: Record<string, unknown>) {
    this.requireEditor(req);
    return this.campaigns.count(body?.segment);
  }

  @Get("campaigns/:id")
  @Header("Cache-Control", PRIVATE)
  getCampaign(@Req() req: Request, @Param("id") id: string) {
    this.requireEditor(req);
    return this.campaigns.get(id);
  }

  /** `{ title, body, image?, linkPath, segment }` → brouillon. */
  @Post("campaigns")
  @HttpCode(201)
  @Header("Cache-Control", PRIVATE)
  @Throttle({ default: { limit: 30, ttl: 600_000 } })
  createCampaign(@Req() req: Request, @Body() body: Record<string, unknown>) {
    return this.campaigns.create(body, this.requireEditor(req));
  }

  @Put("campaigns/:id")
  @Header("Cache-Control", PRIVATE)
  @Throttle({ default: { limit: 60, ttl: 600_000 } })
  updateCampaign(@Req() req: Request, @Param("id") id: string, @Body() body: Record<string, unknown>) {
    return this.campaigns.update(id, body, this.requireEditor(req));
  }

  @Delete("campaigns/:id")
  @HttpCode(200)
  @Header("Cache-Control", PRIVATE)
  deleteCampaign(@Req() req: Request, @Param("id") id: string) {
    return this.campaigns.remove(id, this.requireEditor(req));
  }

  @Post("campaigns/:id/submit")
  @HttpCode(200)
  @Header("Cache-Control", PRIVATE)
  submitCampaign(@Req() req: Request, @Param("id") id: string) {
    return this.campaigns.submit(id, this.requireEditor(req));
  }

  /** Admin : `{ scheduledLocal?: "AAAA-MM-JJTHH:mm" }` (heure du Maroc) ; sans date : envoi immédiat. */
  @Post("campaigns/:id/approve")
  @HttpCode(200)
  @Header("Cache-Control", PRIVATE)
  @Throttle({ default: { limit: 20, ttl: 600_000 } })
  approveCampaign(@Req() req: Request, @Param("id") id: string, @Body() body: Record<string, unknown>) {
    return this.campaigns.approve(id, body ?? {}, this.requireAdmin(req));
  }

  @Post("campaigns/:id/cancel")
  @HttpCode(200)
  @Header("Cache-Control", PRIVATE)
  cancelCampaign(@Req() req: Request, @Param("id") id: string) {
    return this.campaigns.cancel(id, this.requireEditor(req));
  }

  /** Aperçu réel sur mes appareils de l'équipe. */
  @Post("campaigns/:id/test")
  @HttpCode(200)
  @Header("Cache-Control", PRIVATE)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  testCampaign(@Req() req: Request, @Param("id") id: string) {
    return this.campaigns.test(id, this.requireEditor(req));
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

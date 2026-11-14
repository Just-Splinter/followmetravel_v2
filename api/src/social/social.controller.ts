import { Body, Controller, Delete, Get, Header, HttpCode, Param, Post, Put, Query, Req, Res } from "@nestjs/common";
import { Throttle } from "@nestjs/throttler";
import type { Request, Response } from "express";
import { toCaller } from "../auth/users";
import { ADMIN, EDITORS, hasRole, type Caller } from "../collections/policies";
import { forbidden, notFound, unauthorized } from "../common/errors";
import { SocialService } from "./social.service";

const PRIVATE = "private, no-store";

/**
 * Module « Réseaux » : /v1/social.
 *  - Équipe (admin + agent) : posts (création, édition des brouillons,
 *    soumission), mode manuel, mesure ; lecture des réglages (plans, réseaux
 *    activés : nécessaires à l'éditeur) et de l'état des comptes.
 *  - Admin seulement : modification des réglages (application Meta),
 *    connexion / déconnexion des comptes, validation et refus des posts.
 *  - Public : lien court /go/:code (compte le clic), retours OAuth de Facebook et TikTok
 *    (state signé, à usage unique, lié à l'admin qui a lancé la connexion).
 * Aucune réponse ne contient de jeton ni de secret. Écritures : en-tête
 * X-Fmt-Client exigé par le middleware global (anti-CSRF).
 */
@Controller("v1/social")
export class SocialController {
  constructor(private readonly social: SocialService) {}

  private editor(req: Request): Caller {
    const caller = toCaller(req.user);
    if (!caller) throw unauthorized();
    if (!hasRole(caller, EDITORS)) throw forbidden("Réseaux : admin ou agent.");
    return caller;
  }

  private admin(req: Request): Caller {
    const caller = this.editor(req);
    if (!hasRole(caller, ADMIN)) throw forbidden("Réseaux : réservé à l'administrateur.");
    return caller;
  }

  /* ── Réglages ─────────────────────────────────────────────────────── */

  @Get("settings")
  @Header("Cache-Control", PRIVATE)
  settings(@Req() req: Request) {
    this.editor(req);
    return this.social.settingsView();
  }

  @Put("settings")
  @Header("Cache-Control", PRIVATE)
  @Throttle({ default: { limit: 30, ttl: 600_000 } })
  saveSettings(@Req() req: Request, @Body() body: Record<string, unknown>) {
    const caller = this.admin(req);
    return this.social.saveSettings(body, caller);
  }

  /* ── Comptes et connexion Meta ────────────────────────────────────── */

  @Get("accounts")
  @Header("Cache-Control", PRIVATE)
  accounts(@Req() req: Request) {
    this.editor(req);
    return this.social.listAccounts();
  }

  @Post("accounts/:id/disconnect")
  @HttpCode(200)
  disconnect(@Req() req: Request, @Param("id") id: string) {
    const caller = this.admin(req);
    return this.social.disconnect(id, caller);
  }

  @Get("meta/connect")
  @Header("Cache-Control", PRIVATE)
  @Throttle({ default: { limit: 20, ttl: 600_000 } })
  connect(@Req() req: Request) {
    const caller = this.admin(req);
    return this.social.connectUrl(caller, req.get("origin") ?? null);
  }

  /** Retour de Facebook (navigation pleine page) : toujours une redirection vers le dashboard. */
  @Get("meta/callback")
  @Throttle({ default: { limit: 20, ttl: 600_000 } })
  async callback(
    @Req() req: Request,
    @Res() res: Response,
    @Query("code") code?: string,
    @Query("state") state?: string,
    @Query("error") error?: string,
  ) {
    const target = await this.social.handleCallback({ code, state, error }, req.user?.id ?? null);
    res.setHeader("Cache-Control", PRIVATE);
    res.setHeader("Referrer-Policy", "no-referrer"); // le code d'autorisation ne part pas vers le dashboard
    res.redirect(302, target);
  }

  @Get("meta/pages")
  @Header("Cache-Control", PRIVATE)
  pages(@Req() req: Request) {
    const caller = this.admin(req);
    return this.social.pendingPages(caller);
  }

  @Post("meta/select")
  @HttpCode(200)
  select(@Req() req: Request, @Body() body: Record<string, unknown>) {
    const caller = this.admin(req);
    return this.social.selectPage(body?.pageId, caller);
  }

  /* ── Connexion TikTok ─────────────────────────────────────────────── */

  @Get("tiktok/connect")
  @Header("Cache-Control", PRIVATE)
  @Throttle({ default: { limit: 20, ttl: 600_000 } })
  tiktokConnect(@Req() req: Request) {
    const caller = this.admin(req);
    return this.social.tiktokConnectUrl(caller, req.get("origin") ?? null);
  }

  /** Retour de TikTok (navigation pleine page) : toujours une redirection vers le dashboard. */
  @Get("tiktok/callback")
  @Throttle({ default: { limit: 20, ttl: 600_000 } })
  async tiktokCallback(
    @Req() req: Request,
    @Res() res: Response,
    @Query("code") code?: string,
    @Query("state") state?: string,
    @Query("error") error?: string,
    @Query("scopes") scopes?: string,
  ) {
    const target = await this.social.handleTikTokCallback({ code, state, error, scopes }, req.user?.id ?? null);
    res.setHeader("Cache-Control", PRIVATE);
    res.setHeader("Referrer-Policy", "no-referrer");
    res.redirect(302, target);
  }

  /** Options de l'éditeur pour une cible TikTok (compte publiant, visibilités, interactions, durée max). */
  @Get("tiktok/creator-info")
  @Header("Cache-Control", PRIVATE)
  @Throttle({ default: { limit: 60, ttl: 600_000 } })
  tiktokCreatorInfo(@Req() req: Request) {
    this.editor(req);
    return this.social.tiktokCreatorInfo();
  }

  /* ── Postiz ───────────────────────────────────────────────────────── */

  @Get("postiz/integrations")
  @Header("Cache-Control", PRIVATE)
  @Throttle({ default: { limit: 30, ttl: 600_000 } })
  postizIntegrations(@Req() req: Request, @Query("refresh") refresh?: string) {
    this.editor(req);
    return this.social.postizIntegrations(refresh === "1" || refresh === "true");
  }

  @Post("postiz/test")
  @HttpCode(200)
  @Throttle({ default: { limit: 10, ttl: 600_000 } })
  postizTest(@Req() req: Request, @Body() body: Record<string, unknown>) {
    this.admin(req);
    return this.social.testPostiz(body);
  }

  /* ── Posts ────────────────────────────────────────────────────────── */

  @Get("posts")
  @Header("Cache-Control", PRIVATE)
  list(
    @Req() req: Request,
    @Query("status") status?: string,
    @Query("from") from?: string,
    @Query("to") to?: string,
    @Query("network") network?: string,
    @Query("source") source?: string,
  ) {
    this.editor(req);
    return this.social.listPosts({ status, from, to, network, source: source || undefined });
  }

  @Get("posts/:id")
  @Header("Cache-Control", PRIVATE)
  get(@Req() req: Request, @Param("id") id: string) {
    this.editor(req);
    return this.social.getPost(id);
  }

  @Post("posts")
  create(@Req() req: Request, @Body() body: Record<string, unknown>) {
    const caller = this.editor(req);
    return this.social.createPost(body, caller);
  }

  @Put("posts/:id")
  update(@Req() req: Request, @Param("id") id: string, @Body() body: Record<string, unknown>) {
    const caller = this.editor(req);
    return this.social.updatePost(id, body, caller);
  }

  @Delete("posts/:id")
  @HttpCode(200)
  remove(@Req() req: Request, @Param("id") id: string) {
    const caller = this.editor(req);
    return this.social.deletePost(id, caller);
  }

  @Post("posts/:id/submit")
  @HttpCode(200)
  submit(@Req() req: Request, @Param("id") id: string) {
    const caller = this.editor(req);
    return this.social.submit(id, caller);
  }

  /** Validation humaine : administrateur seulement. */
  @Post("posts/:id/approve")
  @HttpCode(200)
  approve(@Req() req: Request, @Param("id") id: string) {
    const caller = this.admin(req);
    return this.social.approve(id, caller);
  }

  @Post("posts/:id/reject")
  @HttpCode(200)
  reject(@Req() req: Request, @Param("id") id: string, @Body() body: Record<string, unknown>) {
    const caller = this.admin(req);
    return this.social.reject(id, body?.reason, caller);
  }

  /** Admin ; un agent peut retirer son propre post encore en attente (contrôlé par le service). */
  @Post("posts/:id/cancel")
  @HttpCode(200)
  cancel(@Req() req: Request, @Param("id") id: string) {
    const caller = this.editor(req);
    return this.social.cancel(id, caller);
  }

  /* ── Mode manuel ──────────────────────────────────────────────────── */

  @Post("targets/:id/mark-published")
  @HttpCode(200)
  markPublished(@Req() req: Request, @Param("id") id: string, @Body() body: Record<string, unknown>) {
    const caller = this.editor(req);
    return this.social.markPublished(id, body, caller);
  }

  @Get("targets/:id/export")
  @Header("Cache-Control", PRIVATE)
  exportTarget(@Req() req: Request, @Param("id") id: string) {
    this.editor(req);
    return this.social.exportTarget(id);
  }

  /* ── Mesure ───────────────────────────────────────────────────────── */

  @Get("stats")
  @Header("Cache-Control", PRIVATE)
  stats(@Req() req: Request, @Query("from") from?: string, @Query("to") to?: string) {
    this.editor(req);
    return this.social.stats(from, to);
  }

  /**
   * Lien court public. Appelé par public/seo.php (cPanel), qui transmet
   * l'IP, le navigateur et le référent du visiteur (X-Go-Ip, X-Go-Ua,
   * X-Go-Referer : servent seulement au hachage, jamais stockés en clair).
   * `{ url }` ; `?redirect=1` : redirection 302 directe (secours).
   * Code inconnu : 404 (ou, avec redirect=1, redirection vers l'accueil).
   */
  @Get("go/:code")
  async go(@Req() req: Request, @Res() res: Response, @Param("code") code: string, @Query("redirect") redirect?: string) {
    const header = (name: string) => {
      const v = req.get(name);
      return typeof v === "string" ? v.replace(/[\r\n]/g, "").slice(0, 500) : "";
    };
    const url = await this.social.resolveGo(String(code ?? ""), {
      ip: header("x-go-ip") || req.ip || "",
      ua: header("x-go-ua") || header("user-agent"),
      referrer: header("x-go-referer") || header("referer"),
    });
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Robots-Tag", "noindex");
    if (redirect === "1") {
      res.redirect(302, url ?? `${this.social.siteUrl}/`);
      return;
    }
    if (!url) {
      const err = notFound("social_link_not_found", "Lien inconnu.");
      res.status(404).json(err.getResponse());
      return;
    }
    res.json({ url });
  }
}

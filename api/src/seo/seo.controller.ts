import { Body, Controller, Delete, Get, Header, HttpCode, Param, Post, Put, Query, Req } from "@nestjs/common";
import { Throttle } from "@nestjs/throttler";
import type { Request } from "express";
import { toCaller } from "../auth/users";
import { ADMIN, EDITORS, hasRole } from "../collections/policies";
import { forbidden, notFound, unauthorized } from "../common/errors";
import { SeoAgentService } from "./seo.agent";
import { SeoService } from "./seo.service";

const PUBLIC_CACHE = "public, max-age=300";
const PRIVATE_CACHE = "private, no-store";

/**
 * SEO dynamique du site public.
 *  - Public (lecture, mis en cache) : pages et champs effectifs, rendu pour
 *    les robots (servi par public/seo.php sur cPanel), sitemap, clé IndexNow.
 *  - Équipe (admin, agent) : surcharges, état de l'indexation, agent IA qui
 *    propose (l'équipe valide). Écritures : X-Fmt-Client exigé par le middleware global.
 */
@Controller("v1/seo")
export class SeoController {
  constructor(
    private readonly seo: SeoService,
    private readonly agent: SeoAgentService,
  ) {}

  private requireEditor(req: Request) {
    const caller = toCaller(req.user);
    if (!caller) throw unauthorized();
    if (!hasRole(caller, EDITORS)) throw forbidden("SEO : admin ou agent.");
    return caller;
  }

  /** Méta des pages (Console › Référencement) : gérant seulement. */
  private requireAdmin(req: Request) {
    const caller = this.requireEditor(req);
    if (!hasRole(caller, ADMIN)) throw forbidden("SEO des pages : réservé à l'administrateur.");
    return caller;
  }

  /* ── Public ───────────────────────────────────────────────────────── */

  @Get("pages")
  @Header("Cache-Control", PUBLIC_CACHE)
  pages() {
    return this.seo.publicPages();
  }

  @Get("snapshot")
  @Header("Cache-Control", PUBLIC_CACHE)
  snapshot(@Query("path") path?: string) {
    return this.seo.snapshot(path);
  }

  @Get("sitemap.xml")
  @Header("Content-Type", "application/xml; charset=utf-8")
  @Header("Cache-Control", PUBLIC_CACHE)
  sitemap() {
    return this.seo.sitemap();
  }

  @Get("indexnow/:file")
  @Header("Content-Type", "text/plain; charset=utf-8")
  @Header("Cache-Control", PUBLIC_CACHE)
  async indexNowKey(@Param("file") file: string) {
    const key = await this.seo.indexNowKeyFile(file);
    if (!key) throw notFound("seo_key_not_found", "Clé inconnue.");
    return key;
  }

  /* ── Équipe ───────────────────────────────────────────────────────── */

  @Get("admin/pages")
  @Header("Cache-Control", PRIVATE_CACHE)
  adminPages(@Req() req: Request) {
    this.requireEditor(req);
    return this.seo.adminPages();
  }

  @Put("admin/pages/:key")
  savePage(@Req() req: Request, @Param("key") key: string, @Body() body: unknown) {
    const caller = this.requireAdmin(req);
    return this.seo.saveOverride(key, body, caller);
  }

  @Delete("admin/pages/:key")
  resetPage(@Req() req: Request, @Param("key") key: string) {
    const caller = this.requireAdmin(req);
    return this.seo.deleteOverride(key, caller);
  }

  @Get("admin/indexing")
  @Header("Cache-Control", PRIVATE_CACHE)
  indexing(@Req() req: Request) {
    this.requireEditor(req);
    return this.seo.indexing();
  }

  /* ── Agent IA ─────────────────────────────────────────────────────── */

  @Post("agent/runs")
  @HttpCode(202)
  @Throttle({ default: { limit: 4, ttl: 600_000 } })
  startRun(@Req() req: Request) {
    const caller = this.requireEditor(req);
    return this.agent.startRun(caller);
  }

  @Get("agent/runs")
  @Header("Cache-Control", PRIVATE_CACHE)
  runs(@Req() req: Request) {
    this.requireEditor(req);
    return this.agent.listRuns();
  }

  @Get("agent/runs/:id")
  @Header("Cache-Control", PRIVATE_CACHE)
  run(@Req() req: Request, @Param("id") id: string) {
    this.requireEditor(req);
    return this.agent.getRun(id);
  }

  @Get("agent/proposals")
  @Header("Cache-Control", PRIVATE_CACHE)
  proposals(@Req() req: Request, @Query("status") status?: string) {
    this.requireEditor(req);
    return this.agent.listProposals(status || undefined);
  }

  @Post("agent/proposals/:id/accept")
  @HttpCode(200)
  accept(@Req() req: Request, @Param("id") id: string, @Body() body: Record<string, unknown> | undefined) {
    const caller = this.requireEditor(req);
    // Le conseiller accepte ou refuse la proposition telle quelle ; la retoucher, c'est écrire la
    // méta de la page (Console) : gérant seulement.
    if (body?.edits !== undefined && body?.edits !== null && !hasRole(caller, ADMIN)) {
      throw forbidden("Modifier une proposition : réservé à l'administrateur. Acceptez-la telle quelle ou refusez-la.");
    }
    return this.agent.accept(id, body?.edits, caller);
  }

  @Post("agent/proposals/:id/reject")
  @HttpCode(200)
  reject(@Req() req: Request, @Param("id") id: string) {
    const caller = this.requireEditor(req);
    return this.agent.reject(id, caller);
  }
}

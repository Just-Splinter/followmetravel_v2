import { Body, Controller, Delete, Get, Header, HttpCode, Param, Post, Query, Req } from "@nestjs/common";
import { Throttle } from "@nestjs/throttler";
import type { Request } from "express";
import { toCaller } from "../../auth/users";
import { EDITORS, hasRole, type Caller } from "../../collections/policies";
import { forbidden, unauthorized } from "../../common/errors";
import { VideoService } from "./video.service";

const PRIVATE = "private, no-store";

/**
 * Vidéos marketing du module Réseaux : /v1/social/videos, équipe (admin +
 * agent). Écritures : en-tête X-Fmt-Client exigé par le middleware global.
 *  - POST /            → 202 { id, status: "queued", … } (rendu en file)
 *  - GET  /?postId=    → { total, videos }
 *  - GET  /:id         → statut, progression (0-100), URLs
 *  - POST /prefill     → textes depuis le catalogue pour la page liée
 *  - DELETE /:id       → rendu annulé / fichiers supprimés
 */
@Controller("v1/social/videos")
export class VideoController {
  constructor(private readonly videos: VideoService) {}

  private editor(req: Request): Caller {
    const caller = toCaller(req.user);
    if (!caller) throw unauthorized();
    if (!hasRole(caller, EDITORS)) throw forbidden("Réseaux : admin ou agent.");
    return caller;
  }

  @Post()
  @HttpCode(202)
  @Header("Cache-Control", PRIVATE)
  @Throttle({ default: { limit: 30, ttl: 600_000 } })
  create(@Req() req: Request, @Body() body: Record<string, unknown>) {
    const caller = this.editor(req);
    return this.videos.create(body, caller);
  }

  @Post("prefill")
  @HttpCode(200)
  @Header("Cache-Control", PRIVATE)
  prefill(@Req() req: Request, @Body() body: Record<string, unknown>) {
    this.editor(req);
    return this.videos.prefill(body);
  }

  @Get()
  @Header("Cache-Control", PRIVATE)
  list(@Req() req: Request, @Query("postId") postId?: string) {
    this.editor(req);
    return this.videos.list(postId);
  }

  @Get(":id")
  @Header("Cache-Control", PRIVATE)
  get(@Req() req: Request, @Param("id") id: string) {
    this.editor(req);
    return this.videos.get(id);
  }

  @Delete(":id")
  @HttpCode(200)
  remove(@Req() req: Request, @Param("id") id: string) {
    const caller = this.editor(req);
    return this.videos.remove(id, caller);
  }
}

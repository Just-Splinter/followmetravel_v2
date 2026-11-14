import { Body, Controller, Get, Header, HttpCode, Param, Post, Req } from "@nestjs/common";
import { Throttle } from "@nestjs/throttler";
import type { Request } from "express";
import { toCaller } from "../auth/users";
import { EDITORS, hasRole, type Caller } from "../collections/policies";
import { forbidden, unauthorized } from "../common/errors";
import { SocialAgentService } from "./social.agent";

const PRIVATE = "private, no-store";

/**
 * IA pour créer les posts (module Réseaux), équipe : admin + agent.
 *  - POST /v1/social/ai/compose : légendes d'un post à partir d'un package,
 *    d'une destination, de l'Omra ou d'un texte libre (rien n'est enregistré) ;
 *  - /v1/social/agent/runs : Agent Réseaux, qui propose les posts de la
 *    semaine en brouillons (jamais soumis ni publiés automatiquement).
 * Lancement automatique : réglage `socialAgent` de PUT /v1/social/settings
 * (admin). Écritures : en-tête X-Fmt-Client exigé par le middleware global.
 */
@Controller("v1/social")
export class SocialAgentController {
  constructor(private readonly agent: SocialAgentService) {}

  private editor(req: Request): Caller {
    const caller = toCaller(req.user);
    if (!caller) throw unauthorized();
    if (!hasRole(caller, EDITORS)) throw forbidden("Réseaux : admin ou agent.");
    return caller;
  }

  @Post("ai/compose")
  @HttpCode(200)
  @Header("Cache-Control", PRIVATE)
  @Throttle({ default: { limit: 30, ttl: 600_000 } })
  compose(@Req() req: Request, @Body() body: Record<string, unknown>) {
    this.editor(req);
    return this.agent.compose(body);
  }

  @Post("agent/runs")
  @HttpCode(202)
  @Header("Cache-Control", PRIVATE)
  @Throttle({ default: { limit: 4, ttl: 600_000 } })
  startRun(@Req() req: Request) {
    const caller = this.editor(req);
    return this.agent.startRun(caller);
  }

  @Get("agent/runs")
  @Header("Cache-Control", PRIVATE)
  runs(@Req() req: Request) {
    this.editor(req);
    return this.agent.listRuns();
  }

  @Get("agent/runs/:id")
  @Header("Cache-Control", PRIVATE)
  run(@Req() req: Request, @Param("id") id: string) {
    this.editor(req);
    return this.agent.getRun(id);
  }
}

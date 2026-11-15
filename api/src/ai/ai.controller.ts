import { Body, Controller, Get, Header, HttpCode, Post, Req } from "@nestjs/common";
import { Throttle } from "@nestjs/throttler";
import type { Request } from "express";
import { toCaller } from "../auth/users";
import { EDITORS, hasRole } from "../collections/policies";
import { forbidden, unauthorized } from "../common/errors";
import { AiService } from "./ai.service";

/**
 * Fonctions IA du dashboard, réservées à l'équipe qui édite le catalogue
 * (admin, agent). Routes métier étroites plutôt qu'un proxy de complétion :
 * prompts, modèles, max_tokens et tailles d'entrée sont fixés par l'API.
 */
@Controller("v1/ai")
export class AiController {
  constructor(private readonly ai: AiService) {}

  private requireEditor(req: Request) {
    const caller = toCaller(req.user);
    if (!caller) throw unauthorized();
    if (!hasRole(caller, EDITORS)) throw forbidden("Fonctions IA : admin ou agent.");
  }

  /** Fonctions configurées (clé présente) — le dashboard grise les autres. */
  @Get("status")
  @Header("Cache-Control", "private, no-store")
  status(@Req() req: Request) {
    this.requireEditor(req);
    return this.ai.status();
  }

  /** Sous-ensemble traduisible d'un package (FR) → { en, ar } de même forme. */
  @Post("translate")
  @HttpCode(200)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  translate(@Req() req: Request, @Body() body: Record<string, unknown>) {
    this.requireEditor(req);
    return this.ai.translate(body?.source);
  }

  /** Texte extrait (ou pages d'un scan) d'une brochure PDF → { basic, data } du package. */
  @Post("pdf-package")
  @HttpCode(200)
  @Throttle({ default: { limit: 6, ttl: 600_000 } })
  pdfPackage(@Req() req: Request, @Body() body: Record<string, unknown>) {
    this.requireEditor(req);
    return this.ai.pdfPackage({ text: body?.text, images: body?.images });
  }

  /** Flyer d'un programme Omra (pages en images, PDF ou photo) → { omra } au format v2. */
  @Post("pdf-omra")
  @HttpCode(200)
  @Throttle({ default: { limit: 6, ttl: 600_000 } })
  pdfOmra(@Req() req: Request, @Body() body: Record<string, unknown>) {
    this.requireEditor(req);
    return this.ai.pdfOmra({ text: body?.text, images: body?.images });
  }

  /** Textes arabes d'un programme Omra → FR + EN, gammes, noms d'hôtels en lettres latines. */
  @Post("omra-translate")
  @HttpCode(200)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  omraTranslate(@Req() req: Request, @Body() body: Record<string, unknown>) {
    this.requireEditor(req);
    return this.ai.omraTranslate(body);
  }

  /** Conversation de l'agent de l'éditeur → réponse du modèle (JSON d'outils, interprété par le front). */
  @Post("package-agent")
  @HttpCode(200)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  packageAgent(@Req() req: Request, @Body() body: Record<string, unknown>) {
    this.requireEditor(req);
    return this.ai.packageAgent(body?.messages);
  }
}

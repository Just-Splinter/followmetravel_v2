import { Body, Controller, Get, HttpCode, Post, Req } from "@nestjs/common";
import { Throttle } from "@nestjs/throttler";
import type { Request } from "express";
import { admin } from "../mobile/access";
import { LaunchNoticeService } from "./launch-notice.service";

/**
 * « Prévenir les inscrits » (Console › Agence › Lancement) — gérant seulement.
 * L'écriture exige l'en-tête X-Fmt-Client (requireClientHeader, main.ts), comme toute écriture.
 */
@Controller("v1/launch-notice")
export class LaunchNoticeController {
  constructor(private readonly launch: LaunchNoticeService) {}

  @Get("preview")
  preview(@Req() req: Request) {
    admin(req);
    return this.launch.preview();
  }

  @Post("send")
  @HttpCode(202)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  send(@Body() body: Record<string, unknown>, @Req() req: Request) {
    const caller = admin(req);
    return this.launch.send(caller, body?.confirm === true);
  }
}

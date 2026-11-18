import { Body, Controller, Get, Header, Headers, HttpCode, Inject, Param, Patch, Post, Put, Query, Req, Res } from "@nestjs/common";
import { Throttle } from "@nestjs/throttler";
import type { Request, Response } from "express";
import { timingSafeEqual } from "node:crypto";
import { CONFIG, type Config } from "../config";
import { admin, editors, requireRoles, staff } from "./access";
import { CatalogueService } from "./catalogue.service";
import { OmraOpsService } from "./omra.service";
import { TripsService } from "./trips.service";

const PRIVATE = "private, no-store";

/** Lot 3 de l'app : Omra, voyage, retour, catalogue léger, liste des chambres (docs/mobile/API_CONTRACT_LOT3-4.md). */
@Controller("v1/mobile")
export class MobileLot3Controller {
  constructor(
    private readonly omra: OmraOpsService,
    private readonly trips: TripsService,
    private readonly catalogue: CatalogueService,
  ) {}

  /* ── Omra ─────────────────────────────────────────────────────────── */

  @Get("omra/:programId")
  @Header("Cache-Control", PRIVATE)
  program(@Req() req: Request, @Param("programId") id: string) {
    staff(req);
    return this.omra.view(id);
  }

  @Patch("omra/:programId")
  patchProgram(@Req() req: Request, @Param("programId") id: string, @Body() body: Record<string, unknown>) {
    return this.omra.patchProgram(id, admin(req), body ?? {});
  }

  @Patch("omra/:programId/formulas/:formulaId")
  patchFormula(@Req() req: Request, @Param("programId") id: string, @Param("formulaId") formulaId: string, @Body() body: Record<string, unknown>) {
    return this.omra.patchFormula(id, formulaId, admin(req), body ?? {});
  }

  @Get("omra/:programId/departures/:from/pilgrims")
  @Header("Cache-Control", PRIVATE)
  pilgrims(@Req() req: Request, @Param("programId") id: string, @Param("from") from: string) {
    staff(req);
    return this.omra.pilgrims(id, from);
  }

  @Patch("dossiers/:id/travelers/:travelerId/omra")
  @Throttle({ default: { limit: 120, ttl: 60_000 } })
  omraStep(@Req() req: Request, @Param("id") id: string, @Param("travelerId") travelerId: string, @Body() body: Record<string, unknown>) {
    return this.omra.updateStep(id, travelerId, staff(req), body ?? {});
  }

  /* ── Voyage ───────────────────────────────────────────────────────── */

  @Get("trips/active")
  @Header("Cache-Control", PRIVATE)
  active(@Req() req: Request) {
    staff(req);
    return this.trips.active();
  }

  @Get("trips/:packageId/:from")
  @Header("Cache-Control", PRIVATE)
  trip(@Req() req: Request, @Param("packageId") packageId: string, @Param("from") from: string) {
    staff(req);
    return this.trips.trip(packageId, from);
  }

  @Get("trips/:packageId/:from/travelers")
  @Header("Cache-Control", PRIVATE)
  travelers(@Req() req: Request, @Param("packageId") packageId: string, @Param("from") from: string) {
    staff(req);
    return this.trips.travelers(packageId, from);
  }

  @Put("trips/:packageId/:from/guide")
  guide(@Req() req: Request, @Param("packageId") packageId: string, @Param("from") from: string, @Body() body: Record<string, unknown>) {
    return this.trips.setGuide(packageId, from, admin(req), body ?? {});
  }

  @Post("trips/:packageId/:from/roll-calls")
  @HttpCode(201)
  rollCall(@Req() req: Request, @Param("packageId") packageId: string, @Param("from") from: string, @Body() body: Record<string, unknown>) {
    return this.trips.rollCall(packageId, from, staff(req), body ?? {});
  }

  @Get("trips/:packageId/:from/incidents")
  @Header("Cache-Control", PRIVATE)
  incidents(@Req() req: Request, @Param("packageId") packageId: string, @Param("from") from: string) {
    staff(req);
    return this.trips.incidents(packageId, from);
  }

  @Post("trips/:packageId/:from/incidents")
  @HttpCode(201)
  createIncident(@Req() req: Request, @Param("packageId") packageId: string, @Param("from") from: string, @Body() body: Record<string, unknown>) {
    return this.trips.createIncident(packageId, from, staff(req), body ?? {});
  }

  @Patch("trips/:packageId/:from/incidents/:id")
  updateIncident(@Req() req: Request, @Param("packageId") packageId: string, @Param("from") from: string, @Param("id") id: string, @Body() body: Record<string, unknown>) {
    return this.trips.updateIncident(packageId, from, id, staff(req), body ?? {});
  }

  @Post("trips/:packageId/:from/broadcast")
  @HttpCode(200)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  broadcast(@Req() req: Request, @Param("packageId") packageId: string, @Param("from") from: string, @Body() body: Record<string, unknown>) {
    return this.trips.broadcast(packageId, from, editors(req), body ?? {});
  }

  @Get("trips/:packageId/:from/return")
  @Header("Cache-Control", PRIVATE)
  returnView(@Req() req: Request, @Param("packageId") packageId: string, @Param("from") from: string) {
    staff(req);
    return this.trips.returnView(packageId, from);
  }

  @Post("trips/:packageId/:from/offer")
  @HttpCode(200)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  offer(@Req() req: Request, @Param("packageId") packageId: string, @Param("from") from: string, @Body() body: Record<string, unknown>) {
    return this.trips.offer(packageId, from, editors(req), body ?? {});
  }

  /* ── Catalogue léger ──────────────────────────────────────────────── */

  @Get("catalogue")
  @Header("Cache-Control", PRIVATE)
  catalogueList(@Req() req: Request, @Query("filter") filter?: string) {
    editors(req);
    return this.catalogue.list(filter);
  }

  @Patch("catalogue/:id")
  cataloguePatch(@Req() req: Request, @Param("id") id: string, @Body() body: Record<string, unknown>) {
    return this.catalogue.patch(id, editors(req), body ?? {});
  }

  @Post("catalogue/:id/price")
  @HttpCode(200)
  price(@Req() req: Request, @Param("id") id: string, @Body() body: Record<string, unknown>) {
    return this.catalogue.price(id, admin(req), body ?? {});
  }

  @Post("catalogue/:id/share")
  @HttpCode(201)
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  share(@Req() req: Request, @Param("id") id: string, @Body() body: Record<string, unknown>) {
    return this.catalogue.share(id, editors(req), body ?? {});
  }

  @Get("share/:code")
  @Header("Cache-Control", PRIVATE)
  shareStats(@Req() req: Request, @Param("code") code: string) {
    editors(req);
    return this.catalogue.shareStats(code);
  }

  /* ── Liste des chambres ───────────────────────────────────────────── */

  @Get("departures/:packageId/:from/rooming")
  @Header("Cache-Control", PRIVATE)
  rooming(@Req() req: Request, @Param("packageId") packageId: string, @Param("from") from: string) {
    staff(req);
    return this.trips.rooming(packageId, from);
  }

  @Put("departures/:packageId/:from/rooming")
  saveRooming(@Req() req: Request, @Param("packageId") packageId: string, @Param("from") from: string, @Body() body: Record<string, unknown>) {
    return this.trips.saveRooming(packageId, from, staff(req), body ?? {});
  }

  @Get("departures/:packageId/:from/rooming/export")
  async exportRooming(@Req() req: Request, @Res() res: Response, @Param("packageId") packageId: string, @Param("from") from: string, @Query("format") format?: string) {
    staff(req);
    const file = await this.trips.exportRooming(packageId, from, format === "xlsx" ? "xlsx" : "pdf");
    res.set({ "Content-Type": file.contentType, "Content-Disposition": `attachment; filename="${file.filename}"`, "Cache-Control": PRIVATE });
    res.send(file.buffer);
  }

  @Post("departures/:packageId/:from/rooming/send")
  @HttpCode(200)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  sendRooming(@Req() req: Request, @Param("packageId") packageId: string, @Param("from") from: string, @Body() body: Record<string, unknown>) {
    return this.trips.sendRooming(packageId, from, editors(req), body ?? {});
  }
}

/** Tâche du matin : demandes d'avis J+1 après le retour (CronJob, X-Cron-Token, ou gérant). */
@Controller("v1/jobs")
export class MobileJobsController {
  constructor(
    private readonly trips: TripsService,
    @Inject(CONFIG) private readonly config: Config,
  ) {}

  @Post("review-requests")
  @HttpCode(200)
  reviewRequests(@Req() req: Request, @Headers("x-cron-token") token?: string) {
    const expected = this.config.cronToken;
    const byCron = !!expected && !!token && token.length === expected.length && timingSafeEqual(Buffer.from(token), Buffer.from(expected));
    if (!byCron) requireRoles(req, ["admin"]);
    return this.trips.sendReviewRequests();
  }
}

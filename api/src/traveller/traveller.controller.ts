import { Body, Controller, Delete, Get, Param, Post, Put, Query, Req, Res } from "@nestjs/common";
import { Throttle } from "@nestjs/throttler";
import type { Request, Response } from "express";
import { toCaller } from "../auth/users";
import { ADMIN, EDITORS, hasRole, type Caller, type Role } from "../collections/policies";
import { forbidden, unauthorized } from "../common/errors";
import { TravellerService } from "./traveller.service";

function staff(req: Request, roles: readonly Role[] = EDITORS): Caller {
  const caller = toCaller(req.user);
  if (!caller) throw unauthorized();
  if (!hasRole(caller, roles)) throw forbidden();
  return caller;
}

/**
 * Follow Me Traveller (traveller/, followmetravel.ma) — lot 1.
 *
 * Public : pays publiés et conditions d'entrée pour le passeport marocain,
 * signalements des voyageurs (modérés), Follow Me Pass par lien `?t=` propre
 * au Pass (consultation seule). Équipe (conseillers et gérant) : fiches pays,
 * vérification et publication, modération, activation du Pass et alertes.
 * Écritures : X-Fmt-Client exigé par main.ts, comme partout.
 */
@Controller("v1/traveller")
export class TravellerController {
  constructor(private readonly traveller: TravellerService) {}

  /* ── Public ─────────────────────────────────────────────────────── */

  @Get("countries")
  @Throttle({ default: { limit: 120, ttl: 60_000 } })
  countries(@Res({ passthrough: true }) res: Response) {
    res.set("Cache-Control", "public, max-age=60");
    return this.traveller.publicCountries();
  }

  @Get("countries/:slug")
  @Throttle({ default: { limit: 120, ttl: 60_000 } })
  country(@Param("slug") slug: string, @Res({ passthrough: true }) res: Response) {
    res.set("Cache-Control", "public, max-age=60");
    return this.traveller.publicCountry(slug);
  }

  @Post("reports")
  @Throttle({ default: { limit: 5, ttl: 600_000 } })
  report(@Body() body: Record<string, unknown>, @Req() req: Request) {
    return this.traveller.createReport(body ?? {}, req.ip ?? "");
  }

  @Get("pass/:id")
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  pass(@Param("id") id: string, @Query("t") t: string | undefined, @Res({ passthrough: true }) res: Response) {
    res.set("Cache-Control", "private, no-store");
    return this.traveller.pass(id, t);
  }

  @Get("pass/:id/documents/:type")
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  async passDocument(@Param("id") id: string, @Param("type") type: string, @Query("t") t: string | undefined, @Res() res: Response) {
    const doc = await this.traveller.passDocument(id, type.replace(/\.pdf$/, ""), t);
    res.set({ "Content-Type": "application/pdf", "Content-Disposition": `inline; filename="${doc.filename}"`, "Cache-Control": "private, no-store" });
    res.send(doc.buffer);
  }

  @Post("pass/:id/alerts/:alertId/read")
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  readAlert(@Param("id") id: string, @Param("alertId") alertId: string, @Query("t") t: string | undefined) {
    return this.traveller.readAlert(id, alertId, t);
  }

  /* ── Équipe ─────────────────────────────────────────────────────── */

  @Get("admin/countries")
  adminCountries(@Req() req: Request) {
    staff(req);
    return this.traveller.adminCountries();
  }

  @Put("admin/countries/:code")
  saveCountry(@Param("code") code: string, @Body() body: Record<string, unknown>, @Req() req: Request) {
    return this.traveller.saveCountry(code, body ?? {}, staff(req));
  }

  @Post("admin/countries/:code/verify")
  verify(@Param("code") code: string, @Req() req: Request) {
    return this.traveller.verify(code, staff(req));
  }

  @Post("admin/countries/:code/publish")
  publish(@Param("code") code: string, @Body() body: Record<string, unknown>, @Req() req: Request) {
    return this.traveller.setPublished(code, body?.published !== false, staff(req));
  }

  @Delete("admin/countries/:code")
  remove(@Param("code") code: string, @Req() req: Request) {
    return this.traveller.deleteCountry(code, staff(req, ADMIN));
  }

  @Get("admin/reports")
  reports(@Query("status") status: string | undefined, @Req() req: Request) {
    staff(req);
    return this.traveller.reports(String(status ?? "pending"));
  }

  @Post("admin/reports/:id/moderate")
  moderate(@Param("id") id: string, @Body() body: Record<string, unknown>, @Req() req: Request) {
    return this.traveller.moderate(id, body?.status, staff(req));
  }

  @Get("admin/pass/:id")
  adminPass(@Param("id") id: string, @Req() req: Request) {
    staff(req);
    return this.traveller.adminPass(id);
  }

  @Put("admin/pass/:id")
  savePass(@Param("id") id: string, @Body() body: Record<string, unknown>, @Req() req: Request) {
    return this.traveller.savePass(id, body ?? {}, staff(req));
  }

  @Post("admin/pass/:id/alerts")
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  addAlert(@Param("id") id: string, @Body() body: Record<string, unknown>, @Req() req: Request) {
    return this.traveller.addAlert(id, body ?? {}, staff(req));
  }
}

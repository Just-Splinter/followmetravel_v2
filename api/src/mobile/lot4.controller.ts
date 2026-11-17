import { Body, Controller, Get, Header, Headers, HttpCode, Param, Post, Query, Req, Res } from "@nestjs/common";
import { Throttle } from "@nestjs/throttler";
import type { Request, Response } from "express";
import { admin, requireRoles, staff } from "./access";
import { AccountingService, CashService, ProfitabilityService, TeamService } from "./lot4.service";

const PRIVATE = "private, no-store";

/** Lot 4 de l'app : caisse, avoirs, export comptable, rentabilité, équipe (docs/mobile/API_CONTRACT_LOT3-4.md). */
@Controller("v1/mobile")
export class MobileLot4Controller {
  constructor(
    private readonly cash: CashService,
    private readonly accounting: AccountingService,
    private readonly profitability: ProfitabilityService,
    private readonly team: TeamService,
  ) {}

  /** `?date=AAAA-MM-JJ&userId=` (conseiller : sa caisse ; gérant / comptable : toutes). */
  @Get("cash")
  @Header("Cache-Control", PRIVATE)
  cashView(@Req() req: Request, @Query() q: Record<string, unknown>) {
    return this.cash.view(staff(req), q);
  }

  @Post("cash/expenses")
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  async expense(@Req() req: Request, @Res({ passthrough: true }) res: Response, @Headers("x-idempotency-key") key: string | undefined, @Body() body: Record<string, unknown>) {
    const out = await this.cash.addExpense(staff(req), key, body ?? {});
    res.status(out.status);
    return out.body;
  }

  @Post("cash/close")
  @HttpCode(200)
  close(@Req() req: Request, @Body() body: Record<string, unknown>) {
    return this.cash.close(staff(req), body ?? {});
  }

  @Post("cash/reopen")
  @HttpCode(200)
  reopen(@Req() req: Request, @Body() body: Record<string, unknown>) {
    return this.cash.reopen(admin(req), body ?? {});
  }

  /** Exécution d'un remboursement d'annulation (gérant, comptable) — `X-Idempotency-Key`. */
  @Post("cash/refunds/:reservationId")
  async refund(@Req() req: Request, @Res({ passthrough: true }) res: Response, @Param("reservationId") id: string, @Headers("x-idempotency-key") key: string | undefined, @Body() body: Record<string, unknown>) {
    const out = await this.cash.executeRefund(id, requireRoles(req, ["admin", "accounting"]), key, body ?? {});
    res.status(out.status);
    return out.body;
  }

  @Get("credits")
  @Header("Cache-Control", PRIVATE)
  credits(@Req() req: Request, @Query("status") status?: string) {
    requireRoles(req, ["admin", "accounting"]);
    return this.accounting.credits(status);
  }

  /** Utilisation d'un avoir sur un dossier du même client (`X-Idempotency-Key`). */
  @Post("credits/:id/apply")
  async applyCredit(@Req() req: Request, @Res({ passthrough: true }) res: Response, @Param("id") id: string, @Headers("x-idempotency-key") key: string | undefined, @Body() body: Record<string, unknown>) {
    const out = await this.accounting.applyCredit(id, requireRoles(req, ["admin", "accounting"]), key, body ?? {});
    res.status(out.status);
    return out.body;
  }

  @Get("accounting/export")
  async export(@Req() req: Request, @Res() res: Response, @Query("month") month = "", @Query("format") format?: string) {
    const file = await this.accounting.export(requireRoles(req, ["admin", "accounting"]), month, format === "csv" ? "csv" : "xlsx");
    res.set({ "Content-Type": file.contentType, "Content-Disposition": `attachment; filename="${file.filename}"`, "Cache-Control": PRIVATE });
    res.send(file.buffer);
  }

  @Get("profitability")
  @Header("Cache-Control", PRIVATE)
  profit(@Req() req: Request, @Query("from") from?: string, @Query("to") to?: string) {
    admin(req);
    return this.profitability.view(from, to);
  }

  @Get("team")
  @Header("Cache-Control", PRIVATE)
  teamView(@Req() req: Request, @Query("period") period?: string) {
    admin(req);
    return this.team.view(period);
  }

  @Post("team/reassign")
  @HttpCode(200)
  reassign(@Req() req: Request, @Body() body: Record<string, unknown>) {
    return this.team.reassign(admin(req), body ?? {});
  }

  @Get("me/kpis")
  @Header("Cache-Control", PRIVATE)
  me(@Req() req: Request, @Query("period") period?: string) {
    return this.team.me(staff(req), period);
  }
}

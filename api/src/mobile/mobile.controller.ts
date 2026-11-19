import { Body, Controller, Delete, Get, Header, Headers, HttpCode, Param, Patch, Post, Put, Query, Req, Res } from "@nestjs/common";
import { Throttle } from "@nestjs/throttler";
import type { Request, Response } from "express";
import { AuditService } from "../audit/audit.service";
import { badRequest } from "../common/errors";
import { admin, editors, staff } from "./access";
import { ApprovalsService } from "./approvals.service";
import { ChangesService } from "./changes.service";
import { ClientsService } from "./clients.service";
import { DossiersService } from "./dossiers.service";
import { DeparturesService, KpisService, TodayService } from "./overview.service";
import { PaymentsService } from "./payments.service";
import { QuotesService } from "./quotes.service";
import { TravelersService } from "./travelers.service";

const PRIVATE = "private, no-store";

/**
 * Écrans de l'application « Follow Me Agence » (docs/mobile/API_CONTRACT.md).
 * Droits vérifiés ici (rôle) puis dans les services (règles fines : plafonds,
 * passeports, validations). Écritures : X-Fmt-Client exigé (main.ts).
 */
@Controller("v1/mobile")
export class MobileController {
  constructor(
    private readonly today: TodayService,
    private readonly dossiers: DossiersService,
    private readonly departures: DeparturesService,
    private readonly kpisService: KpisService,
    private readonly approvals: ApprovalsService,
    private readonly travelers: TravelersService,
    private readonly clients: ClientsService,
    private readonly changes: ChangesService,
    private readonly audit: AuditService,
  ) {}

  @Get("today")
  @Header("Cache-Control", PRIVATE)
  todayView(@Req() req: Request, @Query("scope") scope?: string) {
    return this.today.today(staff(req), scope);
  }

  @Get("pipeline/counts")
  @Header("Cache-Control", PRIVATE)
  counts(@Req() req: Request, @Query("mine") mine?: string) {
    return this.dossiers.counts(staff(req), mine === "1" || mine === "true");
  }

  /** `?stage=&filter=new|overdue|mine&q=&cursor=&limit=30` */
  @Get("dossiers")
  @Header("Cache-Control", PRIVATE)
  list(@Req() req: Request, @Query() q: Record<string, unknown>) {
    return this.dossiers.list(staff(req), q);
  }

  @Get("dossiers/:id")
  @Header("Cache-Control", PRIVATE)
  detail(@Req() req: Request, @Param("id") id: string) {
    return this.dossiers.detail(id, staff(req));
  }

  /** Confirmer un dossier en attente (statut confirmed, mêmes suites que le dashboard). */
  @Post("dossiers/:id/confirm")
  @HttpCode(200)
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  confirm(@Req() req: Request, @Param("id") id: string) {
    return this.changes.confirm(id, staff(req));
  }

  /** Passeports affichés en clair : les siens (conseiller, comptable), tous ou ceux d'un membre (gérant). */
  @Get("audit/passports")
  @Header("Cache-Control", PRIVATE)
  passportJournal(@Req() req: Request, @Query("userId") userId?: string, @Query("limit") limit?: string) {
    const c = staff(req);
    return this.audit.list({ action: "passport_viewed", collection: "reservations", userId: c.isAdmin ? (userId || undefined) : c.id, limit: Math.min(Math.max(Number(limit) || 50, 1), 100), offset: 0 });
  }

  @Get("dossiers/:id/documents")
  @Header("Cache-Control", PRIVATE)
  documents(@Req() req: Request, @Param("id") id: string) {
    staff(req);
    return this.travelers.documents(id);
  }

  @Post("dossiers/:id/documents")
  @HttpCode(201)
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  attach(@Req() req: Request, @Param("id") id: string, @Body() body: Record<string, unknown>) {
    return this.travelers.attach(id, editors(req), body ?? {});
  }

  @Put("dossiers/:id/travelers/:travelerId")
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  updateTraveler(@Req() req: Request, @Param("id") id: string, @Param("travelerId") travelerId: string, @Body() body: Record<string, unknown>) {
    return this.travelers.updateTraveler(id, travelerId, editors(req), body ?? {});
  }

  @Post("dossiers/:id/validation/remind")
  @HttpCode(200)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  remind(@Req() req: Request, @Param("id") id: string, @Body() body: Record<string, unknown>) {
    return this.travelers.remindValidation(id, editors(req), body ?? {});
  }

  @Post("travelers/:dossierId/:travelerId/reveal")
  @HttpCode(200)
  @Header("Cache-Control", PRIVATE)
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  reveal(@Req() req: Request, @Param("dossierId") dossierId: string, @Param("travelerId") travelerId: string) {
    return this.travelers.reveal(dossierId, travelerId, staff(req));
  }

  @Post("travelers/:dossierId/:travelerId/request")
  @HttpCode(200)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  requestLink(@Req() req: Request, @Param("dossierId") dossierId: string, @Param("travelerId") travelerId: string, @Body() body: Record<string, unknown>) {
    return this.travelers.requestLink(dossierId, travelerId, staff(req), body ?? {});
  }

  /* ── Prospects ────────────────────────────────────────────────────── */

  @Get("prospects/:id")
  @Header("Cache-Control", PRIVATE)
  prospect(@Req() req: Request, @Param("id") id: string) {
    staff(req);
    return this.dossiers.prospect(id);
  }

  @Post("prospects")
  @HttpCode(201)
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  createProspect(@Req() req: Request, @Body() body: Record<string, unknown>) {
    return this.dossiers.createProspect(editors(req), body ?? {});
  }

  @Patch("prospects/:id")
  patchProspect(@Req() req: Request, @Param("id") id: string, @Body() body: Record<string, unknown>) {
    return this.dossiers.patchProspect(id, editors(req), body ?? {});
  }

  @Post("prospects/:id/opened")
  @HttpCode(200)
  @Throttle({ default: { limit: 120, ttl: 60_000 } })
  openedProspect(@Req() req: Request, @Param("id") id: string) {
    return this.dossiers.openedProspect(id, staff(req));
  }

  /* ── Départs ──────────────────────────────────────────────────────── */

  @Get("departures/:packageId/:from")
  @Header("Cache-Control", PRIVATE)
  departure(@Req() req: Request, @Param("packageId") packageId: string, @Param("from") from: string) {
    staff(req);
    return this.departures.detail(packageId, from);
  }

  @Post("departures/:packageId/:from/close")
  @HttpCode(200)
  closeDeparture(@Req() req: Request, @Param("packageId") packageId: string, @Param("from") from: string, @Body() body: Record<string, unknown>) {
    return this.departures.close(packageId, from, body?.closed, admin(req));
  }

  /* ── Validations ──────────────────────────────────────────────────── */

  @Get("approvals")
  @Header("Cache-Control", PRIVATE)
  approvalsList(@Req() req: Request, @Query("tab") tab?: string) {
    return this.approvals.list(staff(req), tab);
  }

  @Post("approvals/:kind/:id")
  @HttpCode(200)
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  decide(@Req() req: Request, @Param("kind") kind: string, @Param("id") id: string, @Body() body: Record<string, unknown>) {
    return this.approvals.decide(kind, id, staff(req), body ?? {});
  }

  /* ── Clients ──────────────────────────────────────────────────────── */

  @Get("clients/:id")
  @Header("Cache-Control", PRIVATE)
  client(@Req() req: Request, @Param("id") id: string) {
    staff(req);
    return this.clients.detail(id);
  }

  @Delete("clients/:id/consents/:kind")
  @HttpCode(200)
  withdraw(@Req() req: Request, @Param("id") id: string, @Param("kind") kind: string) {
    return this.clients.withdraw(id, kind, editors(req));
  }

  /* ── Pilotage ─────────────────────────────────────────────────────── */

  @Get("kpis")
  @Header("Cache-Control", PRIVATE)
  kpis(@Req() req: Request, @Query("period") period?: string) {
    return this.kpisService.kpis(staff(req), period);
  }
}

/** Actions sur un dossier depuis l'app (même préfixe que les routes existantes des réservations). */
@Controller("v1/reservations")
export class MobileReservationsController {
  constructor(
    private readonly payments: PaymentsService,
    private readonly changes: ChangesService,
  ) {}

  /** Encaissement idempotent : en-tête X-Idempotency-Key obligatoire. 201 nouveau, 200 rejoué. */
  @Post(":id/payments")
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  async payment(@Req() req: Request, @Res({ passthrough: true }) res: Response, @Param("id") id: string, @Headers("x-idempotency-key") key: string | undefined, @Body() body: Record<string, unknown>) {
    const out = await this.payments.record(id, staff(req), key, body ?? {});
    res.status(out.status);
    return out.body;
  }

  @Post(":id/change")
  @HttpCode(200)
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  change(@Req() req: Request, @Param("id") id: string, @Body() body: Record<string, unknown>) {
    return this.changes.change(id, staff(req), body ?? {});
  }

  /** Confirmer (dashboard) : même règle que l'app (gérant, ou conseiller acompte reçu). */
  @Post(":id/confirm")
  @HttpCode(200)
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  confirm(@Req() req: Request, @Param("id") id: string) {
    return this.changes.confirm(id, staff(req));
  }

  @Post(":id/cancel")
  @HttpCode(200)
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  cancel(@Req() req: Request, @Param("id") id: string, @Body() body: Record<string, unknown>) {
    return this.changes.cancel(id, staff(req), body ?? {});
  }

  @Post(":id/discount")
  @HttpCode(200)
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  discount(@Req() req: Request, @Param("id") id: string, @Body() body: Record<string, unknown>) {
    return this.changes.discount(id, staff(req), body ?? {});
  }
}

@Controller("v1/quotes")
export class QuotesController {
  constructor(private readonly quotes: QuotesService) {}

  @Post()
  @HttpCode(201)
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  create(@Req() req: Request, @Body() body: Record<string, unknown>) {
    return this.quotes.create(editors(req), body ?? {});
  }

  @Get(":id")
  @Header("Cache-Control", PRIVATE)
  async get(@Req() req: Request, @Param("id") id: string) {
    staff(req);
    const q = await this.quotes.get(id);
    return { id: q.id, prospectId: q.prospect_id, packageId: q.package_id, departureFrom: q.departure_from, total: Number(q.total), lines: q.data.lines ?? [], pdfUrl: this.quotes.pdfUrl(q.id), bookingUrl: q.booking_url, createdAt: q.created_at.toISOString(), sentAt: q.sent_at?.toISOString() ?? null, channel: q.sent_channel };
  }

  /** PDF : lien signé (client, 30 jours) ou équipe connectée. */
  @Get(":id/pdf")
  async pdf(@Req() req: Request, @Res() res: Response, @Param("id") id: string, @Query("exp") exp?: string, @Query("t") t?: string) {
    if (!this.quotes.validLink(id, exp, t)) staff(req);
    const doc = await this.quotes.pdfOf(id);
    res.set({ "Content-Type": "application/pdf", "Content-Disposition": `inline; filename="${doc.filename}"`, "Cache-Control": PRIVATE });
    res.send(doc.buffer);
  }

  @Post(":id/send")
  @HttpCode(200)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  send(@Req() req: Request, @Param("id") id: string, @Body() body: Record<string, unknown>) {
    return this.quotes.send(id, editors(req), body ?? {});
  }
}

@Controller("v1/search")
export class SearchController {
  constructor(private readonly dossiers: DossiersService) {}

  @Get()
  @Header("Cache-Control", PRIVATE)
  @Throttle({ default: { limit: 120, ttl: 60_000 } })
  search(@Req() req: Request, @Query("q") q?: string) {
    staff(req);
    if (typeof q !== "string") throw badRequest("Paramètre q obligatoire (2 caractères au moins).");
    return this.dossiers.search(q.slice(0, 80));
  }
}

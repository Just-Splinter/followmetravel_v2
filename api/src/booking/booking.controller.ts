import { Body, Controller, Get, Optional, Param, Post, Put, Query, Req, Res, UploadedFile, UseInterceptors } from "@nestjs/common";
import { FileInterceptor } from "@nestjs/platform-express";
import { Throttle } from "@nestjs/throttler";
import type { Request, Response } from "express";
import { toCaller } from "../auth/users";
import { EDITORS, STAFF, hasRole, type Caller, type Role } from "../collections/policies";
import { forbidden, unauthorized } from "../common/errors";
import { DossiersService } from "../mobile/dossiers.service";
import { TodayService } from "../mobile/overview.service";
import { BookingService, MAX_UPLOAD_BYTES } from "./booking.service";

const upload = FileInterceptor("file", { limits: { fileSize: MAX_UPLOAD_BYTES, files: 1 } });

function staff(req: Request, roles: readonly Role[]): Caller {
  const caller = toCaller(req.user);
  if (!caller) throw unauthorized();
  if (!hasRole(caller, roles)) throw forbidden();
  return caller;
}

/**
 * Parcours de réservation (docs/parcours-reservation.md §10) : choix du
 * séjour et pré-réservation sans compte, dossier client par lien sécurisé
 * (`?t=` ou session du même e-mail), actions de l'équipe. Les actions de l'équipe acceptent la
 * session du dashboard comme le jeton porteur de l'app mobile (req.user posé par
 * SessionMiddleware, X-Fmt-Client exigé sur les écritures) ; après chacune, les listes de l'app
 * (index des dossiers, « Aujourd'hui ») repartent de la base.
 */
@Controller("v1")
export class BookingController {
  constructor(
    private readonly booking: BookingService,
    @Optional() private readonly dossiers?: DossiersService,
    @Optional() private readonly today?: TodayService,
  ) {}

  private async changed<T>(work: Promise<T>): Promise<T> {
    const out = await work;
    this.dossiers?.invalidate();
    this.today?.invalidate();
    return out;
  }

  @Get("packages/:id/stay-options")
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  stayOptions(@Param("id") id: string, @Query() q: Record<string, unknown>) {
    return this.booking.stayOptions(id, q);
  }

  @Post("prereservations")
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  create(@Body() body: Record<string, unknown>, @Req() req: Request) {
    return this.booking.create(body, req.user ?? null);
  }

  /** Brouillon d'abandon : enregistré quand l'e-mail est saisi mais la demande non envoyée (relance d'abandon). */
  @Post("prereservation-drafts")
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  saveDraft(@Body() body: Record<string, unknown>) {
    return this.booking.saveDraft(body ?? {});
  }

  @Get("dossiers/:id")
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  view(@Param("id") id: string, @Query("t") t: string | undefined, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    res.set("Cache-Control", "private, no-store");
    return this.booking.view(id, t, req.user);
  }

  @Post("dossiers/:id/accept")
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  accept(@Param("id") id: string, @Query("t") t: string | undefined, @Body() body: Record<string, unknown>, @Req() req: Request) {
    return this.booking.accept(id, t, req.user, body ?? {});
  }

  @Post("dossiers/:id/cancel")
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  cancel(@Param("id") id: string, @Query("t") t: string | undefined, @Body() body: Record<string, unknown>, @Req() req: Request) {
    return this.booking.cancelByClient(id, t, req.user, body ?? {});
  }

  @Post("dossiers/:id/payment-proofs")
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @UseInterceptors(upload)
  proof(@Param("id") id: string, @Query("t") t: string | undefined, @UploadedFile() file: Express.Multer.File | undefined, @Body() body: Record<string, unknown>, @Req() req: Request) {
    return this.booking.uploadProof(id, t, req.user, file, body ?? {});
  }

  @Put("dossiers/:id/travelers/:tid")
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  traveler(@Param("id") id: string, @Param("tid") tid: string, @Query("t") t: string | undefined, @Body() body: Record<string, unknown>, @Req() req: Request) {
    return this.booking.updateTraveler(id, tid, t, req.user, body ?? {});
  }

  @Post("dossiers/:id/travelers/:tid/documents")
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @UseInterceptors(upload)
  travelerDocument(@Param("id") id: string, @Param("tid") tid: string, @Query("t") t: string | undefined, @UploadedFile() file: Express.Multer.File | undefined, @Body() body: Record<string, unknown>, @Req() req: Request) {
    return this.booking.uploadDocument(id, tid, t, req.user, file, body?.kind);
  }

  /** PDF du dossier (fiche, CGV, échéancier…) téléchargés depuis le lien du dossier. */
  @Get("dossiers/:id/documents/:type")
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  async document(@Param("id") id: string, @Param("type") type: string, @Query("t") t: string | undefined, @Req() req: Request, @Res() res: Response) {
    const doc = await this.booking.document(id, type.replace(/\.pdf$/, ""), t, req.user);
    res.set({ "Content-Type": "application/pdf", "Content-Disposition": `inline; filename="${doc.filename}"`, "Cache-Control": "private, no-store" });
    res.send(doc.buffer);
  }

  /* ── Équipe ─────────────────────────────────────────────────────── */

  @Post("reservations/:id/offer")
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  offer(@Param("id") id: string, @Body() body: Record<string, unknown>, @Req() req: Request) {
    return this.changed(this.booking.offer(id, staff(req, EDITORS), body ?? {}));
  }

  @Post("reservations/:id/decline")
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  decline(@Param("id") id: string, @Body() body: Record<string, unknown>, @Req() req: Request) {
    return this.changed(this.booking.decline(id, staff(req, EDITORS), body ?? {}));
  }

  @Post("reservations/:id/payment-proofs/:proofId/reject")
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  rejectProof(@Param("id") id: string, @Param("proofId") proofId: string, @Body() body: Record<string, unknown>, @Req() req: Request) {
    return this.changed(this.booking.rejectProof(id, proofId, staff(req, STAFF), body ?? {}));
  }

  @Post("reservations/:id/resend")
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  resend(@Param("id") id: string, @Body() body: Record<string, unknown>, @Req() req: Request) {
    return this.booking.resend(id, staff(req, EDITORS), body ?? {});
  }
}

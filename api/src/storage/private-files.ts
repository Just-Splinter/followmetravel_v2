import { Controller, Get, Header, Inject, Injectable, Param, Query, Req, Res } from "@nestjs/common";
import { Throttle } from "@nestjs/throttler";
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import type { Request, Response } from "express";
import { AuditService } from "../audit/audit.service";
import { toCaller } from "../auth/users";
import { STAFF, hasRole, type Caller } from "../collections/policies";
import { forbidden, notFound, unauthorized } from "../common/errors";
import { CONFIG, type Config } from "../config";
import { parseJSON } from "../reservations/pricing";
import { StorageService } from "./storage.service";

/**
 * Pièces sensibles des dossiers (passeports, reçus de paiement, certificats
 * de vaccin, justificatifs de dépense, photos des pèlerins) : bucket privé,
 * jamais d'URL publique. L'équipe obtient un lien signé de courte durée
 * (10 minutes) par une route authentifiée et journalisée ; le lien seul
 * permet ensuite de lire le fichier (aperçu dans l'app, sans en-tête).
 */

/** `purpose` d'un envoi qui range le fichier dans le bucket privé. */
// « brochure » : PDF ou flyer source d'un voyage / d'une Omra (souvent d'un fournisseur : logo, prix nets).
export const PRIVATE_PURPOSES = ["payment_receipt", "passport", "document", "vaccine", "expense_receipt", "photo", "visa", "brochure"] as const;
export const isPrivatePurpose = (v: unknown) => PRIVATE_PURPOSES.includes(v as (typeof PRIVATE_PURPOSES)[number]);
export const SIGNED_URL_TTL_S = 10 * 60;
const FILE_ID = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,35}$/;
const MAX_BYTES = 25 * 1024 * 1024;

/** Ids des pièces sensibles rattachées aux dossiers (migration des anciens fichiers publics). */
export function sensitiveFileIds(reservations: { data: Record<string, unknown> }[], expenseReceipts: (string | null)[] = []): string[] {
  const ids = new Set<string>();
  const add = (v: unknown) => {
    if (typeof v === "string" && FILE_ID.test(v)) ids.add(v);
  };
  for (const r of reservations) {
    for (const a of parseJSON<{ fileId?: unknown }[]>(r.data.attachments, [])) add(a?.fileId);
    for (const p of parseJSON<{ receiptFileId?: unknown }[]>(r.data.payments, [])) add(p?.receiptFileId);
    for (const t of parseJSON<{ omra?: Record<string, { fileId?: unknown }>; passportFileId?: unknown }[]>(r.data.participants, [])) {
      add(t?.passportFileId);
      for (const step of Object.values(t?.omra ?? {})) add(step?.fileId);
    }
  }
  for (const e of expenseReceipts) add(e);
  return [...ids];
}

@Injectable()
export class PrivateFilesService {
  private readonly key: Buffer;
  now = () => Date.now();

  constructor(
    private readonly storage: StorageService,
    private readonly audit: AuditService,
    @Inject(CONFIG) private readonly config: Config,
  ) {
    this.key = createHash("sha256").update(`${config.cookie.secret}|private-file-link`).digest();
  }

  private sign(id: string, exp: number) {
    return createHmac("sha256", this.key).update(`${id}.${exp}`).digest("base64url").slice(0, 32);
  }

  validToken(id: string, exp: unknown, token: unknown): boolean {
    const e = Number(exp);
    if (!FILE_ID.test(id) || !Number.isInteger(e) || e * 1000 < this.now() || typeof token !== "string") return false;
    const expected = this.sign(id, e);
    return token.length === expected.length && timingSafeEqual(Buffer.from(token), Buffer.from(expected));
  }

  /** Lien signé (10 min) vers une pièce privée ; chaque délivrance est journalisée (qui, quand, quel fichier, quel dossier). */
  async signedUrl(id: string, caller: Caller, context: { dossierId?: string | null }) {
    if (!FILE_ID.test(id)) throw notFound("storage_file_not_found", "Fichier introuvable.");
    const where = await this.storage.locate(id);
    if (where !== "private") throw notFound("storage_file_not_found", "Pièce privée introuvable.");
    const exp = Math.floor(this.now() / 1000) + SIGNED_URL_TTL_S;
    await this.audit.record({
      caller, collection: "files", documentId: id, action: "file_viewed",
      changes: { dossierId: context.dossierId ?? null },
      message: `Pièce privée ouverte${context.dossierId ? ` (dossier ${context.dossierId})` : ""} — lien valable 10 minutes`,
    });
    return { url: `${this.config.apiPublicUrl}/v1/files/${encodeURIComponent(id)}/content?exp=${exp}&t=${this.sign(id, exp)}`, expiresAt: new Date(exp * 1000).toISOString() };
  }

  content(id: string) {
    return this.storage.getPrivate(id, MAX_BYTES);
  }
}

@Controller("v1/files")
export class PrivateFilesController {
  constructor(private readonly files: PrivateFilesService) {}

  /** Équipe : lien signé de 10 minutes (`?dossierId=` pour le journal). */
  @Get(":id/url")
  @Header("Cache-Control", "private, no-store")
  @Throttle({ default: { limit: 120, ttl: 60_000 } })
  url(@Req() req: Request, @Param("id") id: string, @Query("dossierId") dossierId?: string) {
    const caller = toCaller(req.user);
    if (!caller) throw unauthorized();
    if (!hasRole(caller, STAFF)) throw forbidden();
    return this.files.signedUrl(id, caller, { dossierId: dossierId?.slice(0, 40) ?? null });
  }

  /** Contenu d'une pièce privée : lien signé seulement, jamais mis en cache. */
  @Get(":id/content")
  async content(@Param("id") id: string, @Query("exp") exp: string | undefined, @Query("t") t: string | undefined, @Res() res: Response) {
    if (!this.files.validToken(id, exp, t)) throw forbidden("Lien expiré ou invalide.");
    const file = await this.files.content(id);
    res.set({ "Content-Type": file.contentType || "application/octet-stream", "Cache-Control": "private, no-store", "Content-Disposition": "inline", "X-Content-Type-Options": "nosniff" });
    res.send(file.buffer);
  }
}

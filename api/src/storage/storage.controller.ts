import { Body, Controller, Delete, Get, HttpCode, Logger, Param, Post, Req, UploadedFile, UseInterceptors } from "@nestjs/common";
import { FileInterceptor } from "@nestjs/platform-express";
import type { Request } from "express";
import { toCaller } from "../auth/users";
import { EDITORS, STAFF, hasRole } from "../collections/policies";
import { badRequest, forbidden, unauthorized } from "../common/errors";
import { resolveId } from "../common/ids";
import { isPrivatePurpose } from "./private-files";
import { StorageService } from "./storage.service";

const MAX_FILE_SIZE = 20 * 1024 * 1024;
// Images du catalogue (packages, hôtels, hero slides) et PDF. Pas de SVG :
// il peut embarquer du script, servi tel quel par MinIO.
const ALLOWED_MIME = /^(image\/(jpeg|png|webp|gif|avif)|application\/pdf)$/;
/**
 * Pistes audio de la bibliothèque « Musiques » des vidéos (module Réseaux),
 * 15 Mo au plus. Types renvoyés par les navigateurs (alias x-wav, x-m4a,
 * mp3) ramenés au type standard.
 */
export const MAX_AUDIO_SIZE = 15 * 1024 * 1024;
export const AUDIO_MIME: Record<string, string> = {
  "audio/mpeg": "audio/mpeg",
  "audio/mp3": "audio/mpeg",
  "audio/mp4": "audio/mp4",
  "audio/x-m4a": "audio/mp4",
  "audio/m4a": "audio/mp4",
  "audio/aac": "audio/aac",
  "audio/x-aac": "audio/aac",
  "audio/wav": "audio/wav",
  "audio/x-wav": "audio/wav",
  "audio/wave": "audio/wav",
  "audio/vnd.wave": "audio/wav",
};

/** Type accepté (normalisé) ou message d'erreur. */
export function checkUpload(mimetype: string, size: number): { mime: string } | { error: string; type: string } {
  const audio = AUDIO_MIME[String(mimetype).toLowerCase()];
  if (audio) {
    if (size > MAX_AUDIO_SIZE) return { error: "Fichier audio trop volumineux (15 Mo au plus).", type: "storage_file_invalid_size" };
    return { mime: audio };
  }
  if (!ALLOWED_MIME.test(mimetype)) return { error: `Type de fichier non autorisé : ${mimetype}`, type: "storage_file_type_unsupported" };
  return { mime: mimetype };
}

// Uploads depuis le dashboard (éditeur de packages, hôtels, hero slides) :
// admin et conseillers, comme l'édition du catalogue.
function requireEditor(req: Request) {
  const caller = toCaller(req.user);
  if (!caller) throw unauthorized();
  if (!hasRole(caller, EDITORS)) throw forbidden();
}

function requireStaff(req: Request) {
  const caller = toCaller(req.user);
  if (!caller) throw unauthorized();
  if (!hasRole(caller, STAFF)) throw forbidden();
}

/** Mêmes chemins que l'API Appwrite `storage`, sans l'id de bucket. */
@Controller("v1/storage/files")
export class StorageController {
  private readonly logger = new Logger(StorageController.name);

  constructor(private readonly storage: StorageService) {}

  @Post()
  @UseInterceptors(FileInterceptor("file", { limits: { fileSize: MAX_FILE_SIZE } }))
  async upload(@UploadedFile() file: Express.Multer.File | undefined, @Body() body: Record<string, unknown>, @Req() req: Request) {
    // Toute l'équipe : la comptabilité joint aussi des reçus de paiement (application mobile).
    requireStaff(req);
    if (!file) throw badRequest("Fichier manquant (champ `file`).", "storage_file_empty");
    const checked = checkUpload(file.mimetype, file.size);
    if ("error" in checked) throw badRequest(checked.error, checked.type);
    const id = resolveId(body.fileId);
    if (!id) throw badRequest("fileId invalide.");

    // Pièce sensible d'un dossier (reçu, passeport, certificat, justificatif) : bucket privé,
    // servie par lien signé (GET /v1/files/:id/url), jamais d'URL publique ni de copies pour le site.
    const privateUpload = isPrivatePurpose(body.purpose);
    if (privateUpload) await this.storage.putPrivate(id, { ...file, mimetype: checked.mime });
    else await this.storage.put(id, { ...file, mimetype: checked.mime });
    // Copies WebP 640/1280/1920 px pour le site (image-variants.ts). Un échec
    // n'annule pas l'envoi : le site retombe alors sur l'original.
    const variants = privateUpload ? [] : await this.storage.putVariants(id, file.buffer, checked.mime).catch((err: Error) => {
      this.logger.warn(`copies optimisées de ${id} non générées : ${err.message}`);
      return [] as number[];
    });
    const now = new Date().toISOString();
    return {
      // `id` : identifiant attendu par l'app mobile (receiptFileId, documents du dossier).
      id,
      $id: id,
      bucketId: "default",
      $createdAt: now,
      $updatedAt: now,
      $permissions: [],
      name: file.originalname,
      mimeType: checked.mime,
      sizeOriginal: file.size,
      chunksTotal: 1,
      chunksUploaded: 1,
      url: privateUpload ? null : this.storage.publicUrl(id),
      private: privateUpload,
      variants,
    };
  }

  @Get(":id")
  async get(@Param("id") id: string) {
    const stat = await this.storage.stat(id);
    const meta = stat.metaData ?? {};
    return {
      $id: id,
      bucketId: "default",
      $createdAt: stat.lastModified.toISOString(),
      $updatedAt: stat.lastModified.toISOString(),
      name: decodeURIComponent(meta["original-name"] ?? id),
      mimeType: meta["content-type"] ?? "application/octet-stream",
      sizeOriginal: stat.size,
      url: this.storage.publicUrl(id),
    };
  }

  @Delete(":id")
  @HttpCode(204)
  async delete(@Param("id") id: string, @Req() req: Request) {
    requireEditor(req);
    await this.storage.remove(id);
  }
}

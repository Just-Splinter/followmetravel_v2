import { Injectable, Logger } from "@nestjs/common";
import { DocumentsService } from "../collections/documents.service";
import { HIDDEN_STATUSES } from "../collections/policies";
import { notFound } from "../common/errors";
import { PdfService } from "../pdf/pdf.service";
import { parseJSON } from "../reservations/pricing";
import { StorageService } from "../storage/storage.service";
import type { WwebMedia } from "./wweb.client";

/**
 * Brochure source d'un voyage ou d'une Omra : le PDF (ou le flyer) importé,
 * gardé dans le bucket privé (purpose « brochure ») et décrit sur la fiche
 * `products` (attribut `brochure`, JSON). Jamais renvoyée au public : l'API
 * la retire des lectures hors équipe (documents.service).
 *
 * `shareable` : l'équipe a coché « peut être envoyée aux clients ». Une
 * brochure de fournisseur (logo, contact, prix nets) reste non cochée et le
 * client reçoit alors le programme généré par l'API.
 */
export interface Brochure {
  fileId: string;
  name: string;
  mimeType: string;
  size: number;
  shareable: boolean;
  uploadedAt: string | null;
}

export const BROCHURE_TYPES = ["application/pdf", "image/jpeg", "image/png", "image/webp"];
/** Plafond d'une pièce jointe WhatsApp (photo) : au-delà, le programme généré part à la place. */
export const MAX_BROCHURE_BYTES = 16 * 1024 * 1024;
const FILE_ID = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,35}$/;

export function parseBrochure(raw: unknown): Brochure | null {
  const b = parseJSON<Record<string, unknown> | null>(raw, null);
  if (!b || typeof b !== "object" || Array.isArray(b)) return null;
  const fileId = String(b.fileId ?? "");
  const mimeType = String(b.mimeType ?? "").toLowerCase();
  if (!FILE_ID.test(fileId) || !BROCHURE_TYPES.includes(mimeType)) return null;
  return {
    fileId,
    name: String(b.name ?? "").slice(0, 160),
    mimeType,
    size: Math.max(0, Number(b.size) || 0),
    shareable: b.shareable === true,
    uploadedAt: typeof b.uploadedAt === "string" ? b.uploadedAt.slice(0, 40) : null,
  };
}

/** Nom du fichier reçu par le client : « Programme <titre>.<ext> », sans caractères problématiques. */
export function brochureFilename(title: string, mimeType: string): string {
  const ext = mimeType === "application/pdf" ? "pdf" : mimeType === "image/jpeg" ? "jpg" : mimeType.slice(6);
  const base = `Programme ${title}`.normalize("NFD").replace(/\p{M}/gu, "").replace(/[^a-zA-Z0-9 ._-]/g, " ").replace(/\s+/g, " ").trim().slice(0, 110);
  return `${base || "Programme"}.${ext}`;
}

export interface ProgrammeFile {
  file: WwebMedia;
  title: string;
  /** brochure : le fichier importé (partageable) ; generated : le programme PDF de l'API. */
  source: "brochure" | "generated";
}

@Injectable()
export class ProgrammeFiles {
  private readonly logger = new Logger(ProgrammeFiles.name);

  constructor(
    private readonly docs: DocumentsService,
    private readonly storage: StorageService,
    private readonly pdf: PdfService,
  ) {}

  /** Titre affichable d'un voyage ou d'une Omra (texte FR de l'Omra en priorité). */
  static titleOf(data: Record<string, unknown>): string {
    const blob = parseJSON<Record<string, any>>(data.data, {});
    const omraTitle = blob.kind === "omra" ? blob.text?.fr?.title || blob.text?.ar?.title : null;
    return String(omraTitle || data.title || blob.destination || "Programme").trim().slice(0, 120);
  }

  /** Fichier du programme à envoyer : brochure partageable si elle est lisible, sinon le PDF généré. */
  async forPackage(packageId: string): Promise<ProgrammeFile> {
    const row = await this.docs.findRow("products", packageId).catch(() => null);
    // Brouillons et éléments inactifs (dont les réglages du site rangés dans `products`) : jamais envoyés.
    if (!row || HIDDEN_STATUSES.includes(String(row.data.status ?? ""))) throw notFound("package_not_found", "Voyage introuvable.");
    const title = ProgrammeFiles.titleOf(row.data);
    const brochure = parseBrochure(row.data.brochure);
    if (brochure?.shareable) {
      try {
        const { buffer } = await this.storage.getPrivate(brochure.fileId, MAX_BROCHURE_BYTES);
        return { file: { buffer, mimetype: brochure.mimeType, filename: brochureFilename(title, brochure.mimeType) }, title, source: "brochure" };
      } catch (e) {
        // Fichier absent ou trop lourd : le programme généré part à la place (noté pour l'équipe).
        this.logger.warn(`brochure ${brochure.fileId} de ${packageId} illisible, programme généré à la place : ${(e as Error).message}`);
      }
    }
    const doc = await this.pdf.renderPackageProgramme(packageId);
    return { file: { buffer: doc.buffer, mimetype: "application/pdf", filename: doc.filename }, title, source: "generated" };
  }
}

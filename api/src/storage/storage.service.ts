import { Inject, Injectable, Logger, OnModuleInit } from "@nestjs/common";
import { Client } from "minio";
import { CONFIG, Config } from "../config";
import { ApiError, badRequest, notFound } from "../common/errors";
import { VARIANT_WIDTHS, isOptimizableImage, isVariantKey, renderVariants, variantKey } from "./image-variants";

/**
 * Fichiers dans MinIO (remplace le bucket Appwrite Storage). La clé de
 * l'objet est l'id du fichier, comme l'id Appwrite : les URLs publiques sont
 * `${MEDIA_PUBLIC_URL}/${id}`, et les fichiers migrés gardent leur id.
 */
@Injectable()
export class StorageService implements OnModuleInit {
  private readonly logger = new Logger(StorageService.name);
  private readonly client: Client;

  constructor(@Inject(CONFIG) private readonly config: Config) {
    const { endPoint, port, useSSL, accessKey, secretKey } = config.s3;
    this.client = new Client({ endPoint, port, useSSL, accessKey, secretKey });
  }

  async onModuleInit() {
    // Le bucket et sa politique de lecture publique sont créés par le Job
    // minio-bucket-init (infra/k8s) ; ici on vérifie seulement l'accès.
    const exists = await this.client.bucketExists(this.config.s3.bucket).catch((err: Error) => {
      this.logger.error(`MinIO injoignable : ${err.message}`);
      return false;
    });
    if (!exists) this.logger.warn(`bucket "${this.config.s3.bucket}" absent ou inaccessible`);
    const privateOk = await this.client.bucketExists(this.privateBucket).catch(() => false);
    if (!privateOk) this.logger.warn(`bucket privé "${this.privateBucket}" absent : pièces sensibles impossibles à enregistrer (Job minio-bucket-init)`);
  }

  /** Bucket des pièces sensibles (jamais lisible anonymement). */
  get privateBucket() {
    return this.config.s3.privateBucket || `${this.config.s3.bucket}-private`;
  }

  /** Pièce sensible d'un dossier : bucket privé, jamais en cache public, pas de copies pour le site. */
  async putPrivate(id: string, file: { buffer: Buffer; mimetype: string; originalname: string; size: number }) {
    try {
      await this.client.putObject(this.privateBucket, id, file.buffer, file.size, {
        "Content-Type": file.mimetype,
        "Cache-Control": "private, no-store",
        "X-Amz-Meta-Original-Name": encodeURIComponent(file.originalname),
      });
    } catch (e) {
      // Bucket privé absent ou droits manquants (Job minio-bucket-init) : l'équipe le voit dans les
      // journaux, le client lit quoi faire au lieu d'un « Internal server error ».
      const err = e as { code?: string; message?: string };
      this.logger.error(`dépôt privé refusé (${this.privateBucket}) : ${err.code ?? ""} ${err.message ?? e}`);
      throw new ApiError(503, "storage_unavailable", "Le dépôt du fichier est momentanément impossible. Réessayez dans quelques minutes, ou envoyez-le à l'agence par WhatsApp.");
    }
  }

  async statPrivate(id: string) {
    try {
      return await this.client.statObject(this.privateBucket, id);
    } catch {
      throw notFound("storage_file_not_found", "Fichier introuvable.");
    }
  }

  /** Où se trouve un fichier : bucket privé d'abord, puis public ; null s'il n'existe pas. */
  async locate(id: string): Promise<"private" | "public" | null> {
    if (await this.statPrivate(id).then(() => true, () => false)) return "private";
    if (await this.stat(id).then(() => true, () => false)) return "public";
    return null;
  }

  /** Contenu d'une pièce privée (servie par l'API, lien signé). */
  async getPrivate(id: string, maxBytes: number) {
    return this.read(this.privateBucket, id, maxBytes, await this.statPrivate(id));
  }

  /**
   * Déplace une pièce sensible du bucket public vers le bucket privé (copies
   * WebP supprimées). Idempotent : déjà privée → rien.
   */
  async moveToPrivate(id: string): Promise<"moved" | "already_private" | "missing"> {
    const where = await this.locate(id);
    if (where !== "public") return where === "private" ? "already_private" : "missing";
    const { buffer, contentType } = await this.getBuffer(id, 50 * 1024 * 1024);
    const stat = await this.stat(id);
    const name = decodeURIComponent(String((stat.metaData ?? {})["original-name"] ?? id));
    await this.putPrivate(id, { buffer, mimetype: contentType || "application/octet-stream", originalname: name, size: buffer.length });
    await this.client.removeObject(this.config.s3.bucket, id);
    await this.removeVariants(id);
    return "moved";
  }

  publicUrl(id: string) {
    return `${this.config.s3.publicUrl}/${encodeURIComponent(id)}`;
  }

  async put(id: string, file: { buffer: Buffer; mimetype: string; originalname: string; size: number }) {
    await this.client.putObject(this.config.s3.bucket, id, file.buffer, file.size, {
      "Content-Type": file.mimetype,
      // Images servies directement par MinIO : cache long, l'id ne change jamais de contenu.
      "Cache-Control": "public, max-age=31536000, immutable",
      // Nom d'origine encodé : les en-têtes de métadonnées S3 doivent rester ASCII.
      "X-Amz-Meta-Original-Name": encodeURIComponent(file.originalname),
    });
  }

  /**
   * Fichier depuis MinIO (réseau interne, jamais par l'URL publique) :
   * contenu et type, refusé au-delà de `maxBytes` (téléchargement interrompu).
   */
  async getBuffer(id: string, maxBytes: number): Promise<{ buffer: Buffer; contentType: string }> {
    return this.read(this.config.s3.bucket, id, maxBytes, await this.stat(id));
  }

  private async read(bucket: string, id: string, maxBytes: number, stat: { size: number; metaData?: Record<string, unknown> }): Promise<{ buffer: Buffer; contentType: string }> {
    if (stat.size > maxBytes) throw badRequest(`Fichier trop volumineux (${Math.round(maxBytes / 1048576)} Mo au plus) : ${id.slice(0, 40)}`);
    const stream = await this.client.getObject(bucket, id);
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of stream as AsyncIterable<Buffer>) {
      size += chunk.length;
      if (size > maxBytes) {
        (stream as { destroy?: () => void }).destroy?.();
        throw badRequest(`Fichier trop volumineux : ${id.slice(0, 40)}`);
      }
      chunks.push(chunk);
    }
    const meta = stat.metaData ?? {};
    return { buffer: Buffer.concat(chunks), contentType: String(meta["content-type"] ?? meta["Content-Type"] ?? "") };
  }

  /** Envoi d'un fichier local (vidéo rendue) sans le charger en mémoire. */
  async putFile(id: string, path: string, mimetype: string, originalname: string) {
    await this.client.fPutObject(this.config.s3.bucket, id, path, {
      "Content-Type": mimetype,
      "Cache-Control": "public, max-age=31536000, immutable",
      "X-Amz-Meta-Original-Name": encodeURIComponent(originalname),
    });
  }

  /**
   * Copies WebP redimensionnées d'une image (image-variants.ts), à côté de
   * l'original. Rien pour un PDF, un GIF, un audio. Renvoie les largeurs écrites.
   */
  async putVariants(id: string, buffer: Buffer, mimetype: string): Promise<number[]> {
    if (!isOptimizableImage(mimetype) || isVariantKey(id)) return [];
    const variants = await renderVariants(id, buffer);
    for (const v of variants) {
      await this.client.putObject(this.config.s3.bucket, v.key, v.buffer, v.buffer.length, {
        "Content-Type": "image/webp",
        "Cache-Control": "public, max-age=31536000, immutable",
      });
    }
    return variants.map((v) => v.width);
  }

  /** Supprime les copies d'une image (absentes : sans erreur). */
  async removeVariants(id: string) {
    await this.client.removeObjects(this.config.s3.bucket, VARIANT_WIDTHS.map((w) => variantKey(id, w))).catch((err: Error) => {
      this.logger.warn(`copies de ${id} non supprimées : ${err.message}`);
    });
  }

  async stat(id: string) {
    try {
      return await this.client.statObject(this.config.s3.bucket, id);
    } catch {
      throw notFound("storage_file_not_found", "Fichier introuvable.");
    }
  }

  async remove(id: string) {
    await this.stat(id);
    await this.client.removeObject(this.config.s3.bucket, id);
    await this.removeVariants(id);
  }
}

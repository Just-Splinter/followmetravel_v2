import { Inject, Injectable, Logger, OnModuleInit } from "@nestjs/common";
import { Client } from "minio";
import { CONFIG, Config } from "../config";
import { badRequest, notFound } from "../common/errors";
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
    const stat = await this.stat(id);
    if (stat.size > maxBytes) throw badRequest(`Fichier trop volumineux (${Math.round(maxBytes / 1048576)} Mo au plus) : ${id.slice(0, 40)}`);
    const stream = await this.client.getObject(this.config.s3.bucket, id);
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

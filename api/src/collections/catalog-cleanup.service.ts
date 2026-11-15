import { Injectable, Logger, OnApplicationBootstrap, OnModuleInit } from "@nestjs/common";
import { packagePath } from "../common/slug";
import { destinationPath } from "../seo/seo.core";
import { SeoService } from "../seo/seo.service";
import { SocialService } from "../social/social.service";
import { DocumentsService } from "./documents.service";
import type { Caller } from "./policies";

/** Documents `products` qui ne sont pas des packages (réglages du site, Omra). */
const NOT_A_PACKAGE = new Set(["hero-slide", "omra", "site-contact", "email-settings", "agency"]);

const kindOf = (data: Record<string, unknown>): string => {
  try {
    const d = typeof data.data === "string" ? JSON.parse(data.data) : data.data;
    return d && typeof d === "object" ? String((d as { kind?: unknown }).kind ?? "") : "";
  } catch {
    return "";
  }
};

/**
 * Suppression d'un package ou d'une destination : sa page disparaît du site,
 * donc aussi ses réglages SEO, les propositions de l'agent en attente et les
 * posts des réseaux pas encore publiés qui y mènent (voir forgetPage et
 * retirePage). Un programme Omra n'a pas de page à lui (/omra reste) : rien
 * à nettoyer.
 */
@Injectable()
export class CatalogCleanupService implements OnModuleInit, OnApplicationBootstrap {
  private readonly logger = new Logger(CatalogCleanupService.name);

  constructor(
    private readonly docs: DocumentsService,
    private readonly seo: SeoService,
    private readonly social: SocialService,
  ) {}

  onModuleInit() {
    this.docs.onDeleted("catalogue → SEO et réseaux", async (collection, id, data, caller) => {
      await this.cleanup(collection, id, data, caller);
    });
  }

  /** Restes de suppressions antérieures (SEO) : nettoyés au démarrage, sans bloquer. */
  onApplicationBootstrap() {
    void this.seo.sweepOrphans().catch((e: Error) => this.logger.warn(`nettoyage SEO au démarrage en échec : ${e.message}`));
  }

  async cleanup(collection: string, id: string, data: Record<string, unknown>, caller: Caller | null) {
    if (collection === "products") {
      if (NOT_A_PACKAGE.has(kindOf(data))) return null;
      const title = String(data.title ?? "");
      const seo = await this.seo.forgetPage(`package:${id}`, packagePath(id, title), caller);
      const social = await this.social.retirePage(`/voyages/${encodeURIComponent(id)}`, "/search", `Package « ${title} »`, caller);
      return { seo, social };
    }
    if (collection === "destinations") {
      const name = String(data.name ?? "");
      const path = name ? destinationPath(name) : null;
      const seo = await this.seo.forgetPage(`destination:${id}`, path, caller);
      const social = path ? await this.social.retirePage(path, "/search", `Destination « ${name} »`, caller) : { deleted: 0, redirected: 0 };
      return { seo, social };
    }
    return null;
  }
}

import { Body, Controller, Delete, Get, Header, HttpCode, Param, Post, Put, Req } from "@nestjs/common";
import { Throttle } from "@nestjs/throttler";
import type { Request } from "express";
import { AuditService } from "../audit/audit.service";
import { toCaller } from "../auth/users";
import type { Caller } from "../collections/policies";
import { badRequest, forbidden, notFound, unauthorized } from "../common/errors";
import { checkSecretValue } from "./secrets.crypto";
import { INTEGRATIONS, SecretsService, isSecretName, type SecretName } from "./secrets.service";

/**
 * Paramètres → Intégrations : clés DeepSeek, OpenRouter et Google Places,
 * réservées à l'administrateur. Aucune réponse ne contient de clé (au plus
 * ses 4 derniers caractères) ; le corps des requêtes n'est jamais journalisé.
 * Écritures : en-tête X-Fmt-Client exigé par requireClientHeader (main.ts),
 * comme pour toutes les écritures de l'API.
 */
@Controller("v1/settings/integrations")
export class IntegrationsController {
  constructor(
    private readonly secrets: SecretsService,
    private readonly audit: AuditService,
  ) {}

  /** Admin d'abord : un autre compte n'apprend même pas quels noms existent. */
  private requireAdmin(req: Request): Caller {
    const caller = toCaller(req.user);
    if (!caller) throw unauthorized();
    if (!caller.isAdmin) throw forbidden("Intégrations : réservé à l'administrateur.");
    return caller;
  }

  private nameOf(name: string): SecretName {
    if (!isSecretName(name)) throw notFound("integration_not_found", "Intégration inconnue.");
    return name;
  }

  private readValue(body: Record<string, unknown> | undefined): string {
    const checked = checkSecretValue(body?.value);
    if ("error" in checked) throw badRequest(checked.error);
    return checked.value;
  }

  @Get()
  @Header("Cache-Control", "private, no-store")
  async list(@Req() req: Request) {
    this.requireAdmin(req);
    return { integrations: await this.secrets.list() };
  }

  @Put(":name")
  @Header("Cache-Control", "private, no-store")
  @Throttle({ default: { limit: 10, ttl: 600_000 } })
  async set(@Req() req: Request, @Param("name") param: string, @Body() body: Record<string, unknown>) {
    const caller = this.requireAdmin(req);
    const name = this.nameOf(param);
    const value = this.readValue(body);
    const before = await this.secrets.describe(name);
    const view = await this.secrets.set(name, value, caller.name || caller.id);
    const { label } = INTEGRATIONS[name];
    await this.audit.record({
      caller,
      collection: "integrations",
      documentId: name,
      action: "update",
      changes: { source: [before.source, view.source], last4: [before.last4 ? `…${before.last4}` : null, `…${view.last4}`] },
      message: `Clé ${label} modifiée (…${view.last4})`,
    });
    return view;
  }

  @Delete(":name")
  @HttpCode(200)
  @Header("Cache-Control", "private, no-store")
  @Throttle({ default: { limit: 10, ttl: 600_000 } })
  async remove(@Req() req: Request, @Param("name") param: string) {
    const caller = this.requireAdmin(req);
    const name = this.nameOf(param);
    const before = await this.secrets.describe(name);
    const removed = await this.secrets.remove(name);
    const view = await this.secrets.describe(name);
    if (removed) {
      const { label } = INTEGRATIONS[name];
      await this.audit.record({
        caller,
        collection: "integrations",
        documentId: name,
        action: "delete",
        changes: { source: [before.source, view.source] },
        message: `Clé ${label} supprimée du dashboard${before.last4 ? ` (…${before.last4})` : ""} — ${
          view.source === "environment" ? "retour à la variable d'environnement" : "fonction désactivée"
        }`,
      });
    }
    return view;
  }

  /** `{ value }` : teste une clé avant de l'enregistrer ; sinon la clé effective. */
  @Post(":name/test")
  @HttpCode(200)
  @Header("Cache-Control", "private, no-store")
  @Throttle({ default: { limit: 20, ttl: 600_000 } })
  async test(@Req() req: Request, @Param("name") param: string, @Body() body: Record<string, unknown>) {
    this.requireAdmin(req);
    const name = this.nameOf(param);
    const candidate = body?.value === undefined || body?.value === "" ? undefined : this.readValue(body);
    return this.secrets.test(name, candidate);
  }
}

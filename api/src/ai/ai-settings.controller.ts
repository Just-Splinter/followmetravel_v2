import { Body, Controller, Delete, Get, Header, HttpCode, Param, Post, Put, Req } from "@nestjs/common";
import { Throttle } from "@nestjs/throttler";
import type { Request } from "express";
import { AuditService } from "../audit/audit.service";
import { toCaller } from "../auth/users";
import type { Caller } from "../collections/policies";
import { badRequest, forbidden, notFound, unauthorized } from "../common/errors";
import { SecretsService } from "../secrets/secrets.service";
import {
  AI_FEATURES,
  AiSettingsService,
  FEATURES,
  PROVIDERS,
  PROVIDER_LABEL,
  PROVIDER_SECRET,
  MODEL_ID,
  isAiFeature,
  isProvider,
  type AiFeature,
  type ModelList,
  type ModelRef,
  type Provider,
} from "./ai-settings.service";
import { AiService } from "./ai.service";

/**
 * Paramètres → Intégrations → Modèles IA par fonction, réservé à
 * l'administrateur (même cadre que IntegrationsController : no-store,
 * throttle, X-Fmt-Client exigé sur les écritures par requireClientHeader).
 * Aucune réponse ne contient de clé : seulement « configuré » ou non.
 */
@Controller("v1/settings/ai")
export class AiSettingsController {
  constructor(
    private readonly settings: AiSettingsService,
    private readonly ai: AiService,
    private readonly secrets: SecretsService,
    private readonly audit: AuditService,
  ) {}

  private requireAdmin(req: Request): Caller {
    const caller = toCaller(req.user);
    if (!caller) throw unauthorized();
    if (!caller.isAdmin) throw forbidden("Modèles IA : réservé à l'administrateur.");
    return caller;
  }

  private featureOf(param: string): AiFeature {
    if (!isAiFeature(param)) throw notFound("ai_feature_not_found", "Fonction IA inconnue.");
    return param;
  }

  private key(provider: Provider) {
    return this.secrets.get(PROVIDER_SECRET[provider]);
  }

  private models(provider: Provider): Promise<ModelList> {
    return this.key(provider).then((key) => this.settings.models(provider, key));
  }

  private async view(feature: AiFeature) {
    const def = FEATURES[feature];
    const { source, updatedAt, updatedBy, ...current } = await this.settings.describe(feature);
    const { source: _s, ...defaults } = this.settings.defaults(feature);
    return {
      key: feature,
      label: def.label,
      usedFor: def.usedFor,
      advice: def.advice,
      vision: def.vision,
      ...current,
      defaults,
      source,
      updatedAt,
      updatedBy,
    };
  }

  @Get()
  @Header("Cache-Control", "private, no-store")
  async list(@Req() req: Request) {
    this.requireAdmin(req);
    const features = await Promise.all(AI_FEATURES.map((f) => this.view(f)));
    const providers = await Promise.all(
      PROVIDERS.map(async (name) => {
        const key = await this.key(name);
        const list = await this.settings.models(name, key);
        return { name, label: PROVIDER_LABEL[name], secret: PROVIDER_SECRET[name], configured: !!key, models: list.models, modelsError: list.error };
      }),
    );
    return { features, providers };
  }

  @Put(":feature")
  @Header("Cache-Control", "private, no-store")
  @Throttle({ default: { limit: 30, ttl: 600_000 } })
  async set(@Req() req: Request, @Param("feature") param: string, @Body() body: Record<string, unknown>) {
    const caller = this.requireAdmin(req);
    const feature = this.featureOf(param);
    const before = await this.settings.describe(feature);
    const { value, warnings } = await this.settings.check(feature, body, {
      configured: async (p) => !!(await this.key(p)),
      models: (p) => this.models(p),
    });
    await this.settings.set(feature, value, caller.name || caller.id);
    const view = await this.view(feature);
    const ref = (r: ModelRef | null | undefined) => (r ? `${r.provider}/${r.model}` : null);
    await this.audit.record({
      caller,
      collection: "ai_settings",
      documentId: feature,
      action: "update",
      changes: {
        model: [ref(before), ref(view)],
        fallback: [ref(before.fallback), ref(view.fallback)],
        maxTokens: [before.maxTokens, view.maxTokens],
        temperature: [before.temperature, view.temperature],
      },
      message: `Modèle IA « ${FEATURES[feature].label} » : ${ref(view)}${view.fallback ? `, repli ${ref(view.fallback)}` : ", sans repli"}`,
    });
    return { ...view, warnings };
  }

  @Delete(":feature")
  @HttpCode(200)
  @Header("Cache-Control", "private, no-store")
  @Throttle({ default: { limit: 30, ttl: 600_000 } })
  async reset(@Req() req: Request, @Param("feature") param: string) {
    const caller = this.requireAdmin(req);
    const feature = this.featureOf(param);
    const before = await this.settings.describe(feature);
    const removed = await this.settings.reset(feature);
    const view = await this.view(feature);
    if (removed) {
      await this.audit.record({
        caller,
        collection: "ai_settings",
        documentId: feature,
        action: "delete",
        changes: { model: [`${before.provider}/${before.model}`, `${view.provider}/${view.model}`] },
        message: `Modèle IA « ${FEATURES[feature].label} » : retour aux valeurs par défaut (${view.provider}/${view.model})`,
      });
    }
    return { ...view, warnings: [] };
  }

  /** `{ provider, model }` : teste ce couple avant de l'enregistrer ; sinon le réglage effectif. */
  @Post(":feature/test")
  @HttpCode(200)
  @Header("Cache-Control", "private, no-store")
  @Throttle({ default: { limit: 20, ttl: 600_000 } })
  async test(@Req() req: Request, @Param("feature") param: string, @Body() body: Record<string, unknown>) {
    this.requireAdmin(req);
    const feature = this.featureOf(param);
    let candidate: ModelRef | undefined;
    if (body?.provider !== undefined || body?.model !== undefined) {
      const model = typeof body.model === "string" ? body.model.trim() : "";
      if (!isProvider(body.provider)) throw badRequest("Fournisseur « deepseek » ou « openrouter » attendu.");
      if (!MODEL_ID.test(model)) throw badRequest("Identifiant de modèle invalide.");
      candidate = { provider: body.provider, model };
    }
    return this.ai.testFeature(feature, candidate);
  }
}

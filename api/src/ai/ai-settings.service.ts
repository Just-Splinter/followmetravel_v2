import { Inject, Injectable, Logger } from "@nestjs/common";
import { badRequest } from "../common/errors";
import { llmDispatcher } from "../common/network";
import { isTimeoutError, networkMessage } from "../common/net-error";
import { CONFIG, type Config } from "../config";
import { DbService } from "../db/db.service";

/**
 * Modèles IA par fonction (Paramètres → Intégrations), réglages non secrets.
 *
 * Priorité : réglage du dashboard (table ai_settings) > variable
 * d'environnement AI_*_MODEL > valeurs par défaut ci-dessous. Lu par
 * AiService à chaque appel, avec un cache de SETTINGS_TTL_MS invalidé à
 * l'écriture (relu au plus tard après ce délai sur les autres pods).
 *
 * La liste des modèles vient du fournisseur (GET /models), en cache 1 h ;
 * en cas d'échec, la liste connue ci-dessous et un message lisible.
 */

export const PROVIDERS = ["deepseek", "openrouter"] as const;
export type Provider = (typeof PROVIDERS)[number];
export const isProvider = (v: unknown): v is Provider => PROVIDERS.includes(v as Provider);
export const PROVIDER_LABEL: Record<Provider, string> = { deepseek: "DeepSeek", openrouter: "OpenRouter" };
export const PROVIDER_SECRET = { deepseek: "DEEPSEEK_API_KEY", openrouter: "OPENROUTER_API_KEY" } as const;

export const AI_FEATURES = ["translate", "packageAgent", "seoAgent", "socialAgent", "whatsappAgent", "pdfText", "pdfVision"] as const;
export type AiFeature = (typeof AI_FEATURES)[number];
export const isAiFeature = (v: unknown): v is AiFeature => AI_FEATURES.includes(v as AiFeature);

export interface ModelRef {
  provider: Provider;
  model: string;
}

export interface FeatureSettings extends ModelRef {
  fallback: ModelRef | null;
  maxTokens: number;
  /** null : valeur du fournisseur (paramètre non envoyé). */
  temperature: number | null;
}

/** Valeur stockée : seuls provider et model sont obligatoires. */
interface StoredSettings extends ModelRef {
  fallback?: ModelRef | null;
  maxTokens?: number | null;
  temperature?: number | null;
}

export type SettingsSource = "dashboard" | "environment" | "default";

/** Repli par défaut des fonctions DeepSeek : le même modèle, via OpenRouter. */
const DEEPSEEK_VIA_OPENROUTER: ModelRef = { provider: "openrouter", model: "deepseek/deepseek-chat" };

interface FeatureDef {
  label: string;
  usedFor: string;
  /** Conseil affiché dans le dashboard. */
  advice: string;
  /** Le modèle doit accepter des images. */
  vision: boolean;
  defaults: FeatureSettings;
  /**
   * Modèles du fournisseur par défaut essayés après le modèle choisi quand
   * celui-ci est indisponible (id inconnu, crédits, débit) — chaînes « le
   * moins cher d'abord » d'avant les réglages du dashboard.
   */
  alternates: string[];
  env: (c: Config) => string;
}

export const FEATURES: Record<AiFeature, FeatureDef> = {
  translate: {
    label: "Traduction EN/AR",
    usedFor: "Traduction automatique des packages en anglais et en arabe (éditeur de package).",
    advice: "Un modèle économique suffit : la traduction est guidée par un prompt strict et un JSON de même forme.",
    vision: false,
    defaults: { provider: "deepseek", model: "deepseek-v4-flash", fallback: DEEPSEEK_VIA_OPENROUTER, maxTokens: 8192, temperature: 0.2 },
    alternates: ["deepseek-v4-pro"],
    env: (c) => c.ai.translateModel,
  },
  packageAgent: {
    label: "Assistant de l'éditeur",
    usedFor: "Agent conversationnel de l'éditeur de package (modifications guidées).",
    advice: "Réponses courtes et JSON d'outils : un modèle généraliste rapide convient.",
    vision: false,
    defaults: { provider: "deepseek", model: "deepseek-chat", fallback: DEEPSEEK_VIA_OPENROUTER, maxTokens: 800, temperature: null },
    alternates: [],
    env: (c) => c.ai.agentModel,
  },
  seoAgent: {
    label: "Agent SEO",
    usedFor: "Propositions de titres, descriptions et opportunités (SEO → Agent).",
    advice: "Contexte long (catalogue, mots-clés) : préférez un modèle à grande fenêtre de contexte.",
    vision: false,
    defaults: { provider: "deepseek", model: "deepseek-chat", fallback: DEEPSEEK_VIA_OPENROUTER, maxTokens: 8000, temperature: 0.3 },
    alternates: [],
    env: (c) => c.ai.agentModel,
  },
  socialAgent: {
    label: "Agent Réseaux",
    usedFor: "Légendes des posts (« Créer avec l'IA ») et propositions de posts de la semaine (Réseaux → Posts).",
    advice: "Rédaction courte en français et en arabe, JSON strict : un modèle généraliste rapide convient. Les chiffres sont vérifiés par l'API.",
    vision: false,
    defaults: { provider: "deepseek", model: "deepseek-chat", fallback: DEEPSEEK_VIA_OPENROUTER, maxTokens: 4000, temperature: 0.6 },
    alternates: [],
    env: (c) => c.ai.agentModel,
  },
  whatsappAgent: {
    label: "Agent conversationnel (WhatsApp et chat du site)",
    usedFor: "Réponses proposées aux clients sur WhatsApp et dans le chat du site (Assistant Asfari), avec appels d'outils (catalogue, prix, disponibilités).",
    advice: "Le modèle doit gérer les appels d'outils (tools) : deepseek-chat convient. Prix et dates sont vérifiés par l'API avant tout envoi.",
    vision: false,
    defaults: { provider: "deepseek", model: "deepseek-chat", fallback: DEEPSEEK_VIA_OPENROUTER, maxTokens: 1200, temperature: 0.3 },
    alternates: [],
    env: (c) => c.ai.agentModel,
  },
  pdfText: {
    label: "Import PDF (texte)",
    usedFor: "Brochure PDF avec texte sélectionnable → package (Import PDF).",
    advice: "Sorties longues (grilles d'hôtels) : un modèle capable de produire beaucoup de JSON. Les modèles « :free » sont limités en débit.",
    vision: false,
    defaults: { provider: "openrouter", model: "qwen/qwen-2.5-72b-instruct", fallback: null, maxTokens: 12_000, temperature: 0 },
    alternates: [
      "deepseek/deepseek-chat-v3-0324",
      "z-ai/glm-5.2:free",
      "nvidia/nemotron-3-super-120b-a12b:free",
      "google/gemma-4-31b-it:free",
      "nvidia/nemotron-3-nano-30b-a3b:free",
      "poolside/laguna-s-2.1:free",
    ],
    env: (c) => c.ai.pdfModel,
  },
  pdfVision: {
    label: "Import PDF scanné (vision)",
    usedFor: "Brochure scannée : les pages sont envoyées en images au modèle.",
    advice: "Vision obligatoire : le modèle doit accepter des images (OpenRouter l'indique dans sa liste).",
    vision: true,
    // 16/12/2026 : google/gemini-2.5-flash retiré d'OpenRouter (404) ; le repli qwen2.5-vl perdait les
    // offres datées (« Happy New Year ») et le sous-titre. gemini-3-flash-preview : même famille, peu cher.
    defaults: { provider: "openrouter", model: "google/gemini-3-flash-preview", fallback: null, maxTokens: 32_000, temperature: 0 },
    alternates: [
      "qwen/qwen3-vl-235b-a22b-instruct",
      "qwen/qwen2.5-vl-72b-instruct",
      "google/gemma-4-31b-it:free",
      "google/gemma-4-26b-a4b-it:free",
    ],
    env: (c) => c.ai.pdfVisionModel,
  },
};

export const MAX_TOKENS_RANGE = [16, 64_000] as const;
export const SETTINGS_TTL_MS = 30_000;
export const MODELS_TTL_MS = 3_600_000;
export const MODELS_ERROR_TTL_MS = 60_000;
const MODELS_TIMEOUT_MS = 10_000;
export const MODEL_ID = /^[A-Za-z0-9][A-Za-z0-9._:/@+-]{0,149}$/;

/* ── Catalogue des modèles ──────────────────────────────────────────────── */

export interface ModelInfo {
  id: string;
  name: string;
  contextLength?: number;
  /** USD par million de tokens (OpenRouter). */
  pricing?: { prompt: number; completion: number };
  /** Accepte des images ; absent : inconnu. */
  vision?: boolean;
}

const known = (id: string, vision?: boolean): ModelInfo => ({ id, name: id, ...(vision === undefined ? {} : { vision }) });
const VISION_IDS = new Set([FEATURES.pdfVision.defaults.model, ...FEATURES.pdfVision.alternates]);

/** Liste renvoyée quand celle du fournisseur est indisponible. */
export const KNOWN_MODELS: Record<Provider, ModelInfo[]> = {
  deepseek: ["deepseek-chat", "deepseek-reasoner", "deepseek-v4-flash", "deepseek-v4-pro"].map((id) => known(id, false)),
  openrouter: [
    ...new Set([
      DEEPSEEK_VIA_OPENROUTER.model,
      FEATURES.pdfText.defaults.model,
      ...FEATURES.pdfText.alternates,
      ...VISION_IDS,
    ]),
  ].map((id) => known(id, VISION_IDS.has(id) ? true : undefined)),
};

const MODELS_URL: Record<Provider, string> = {
  deepseek: "https://api.deepseek.com/models",
  openrouter: "https://openrouter.ai/api/v1/models",
};

type Json = Record<string, any>;

const perMillion = (v: unknown) => {
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 1e6 * 10_000) / 10_000 : undefined;
};

/** Réponse GET /models du fournisseur → liste normalisée (bornée). */
export function parseModels(provider: Provider, body: Json): ModelInfo[] {
  const data = Array.isArray(body?.data) ? body.data : [];
  const out: ModelInfo[] = [];
  for (const m of data.slice(0, 2000)) {
    const id = typeof m?.id === "string" ? m.id.trim() : "";
    if (!MODEL_ID.test(id)) continue;
    if (provider === "deepseek") {
      out.push({ id, name: id, vision: false });
      continue;
    }
    const info: ModelInfo = { id, name: typeof m.name === "string" && m.name.trim() ? m.name.trim().slice(0, 120) : id };
    if (Number.isFinite(m.context_length) && m.context_length > 0) info.contextLength = m.context_length;
    const prompt = perMillion(m.pricing?.prompt);
    const completion = perMillion(m.pricing?.completion);
    if (prompt !== undefined && completion !== undefined) info.pricing = { prompt, completion };
    const inputs = m.architecture?.input_modalities;
    if (Array.isArray(inputs)) info.vision = inputs.includes("image");
    else if (typeof m.architecture?.modality === "string") info.vision = /image/.test(m.architecture.modality.split("->")[0]);
    out.push(info);
  }
  return out.sort((a, b) => a.id.localeCompare(b.id));
}

export interface ModelList {
  models: ModelInfo[];
  /** Liste du fournisseur indisponible : `models` est la liste connue. */
  error: string | null;
}

/* ── Service ────────────────────────────────────────────────────────────── */

interface Row {
  feature: string;
  value: unknown;
  updated_at: Date;
  updated_by: string | null;
}

interface StoredRow {
  value: StoredSettings;
  updatedAt: Date;
  updatedBy: string | null;
}

export interface EffectiveSettings extends FeatureSettings {
  source: SettingsSource;
}

@Injectable()
export class AiSettingsService {
  private readonly logger = new Logger(AiSettingsService.name);
  private cache: { rows: Map<AiFeature, StoredRow>; until: number } | null = null;
  private generation = 0;
  private readonly modelCache = new Map<Provider, { list: ModelList; until: number }>();
  private readonly modelLoading = new Map<Provider, Promise<ModelList>>();
  now = () => Date.now();

  constructor(
    @Inject(CONFIG) private readonly config: Config,
    private readonly db: DbService,
  ) {}

  /** Valeurs par défaut d'une fonction (AI_*_MODEL compris) : ce que rétablit « Valeurs par défaut ». */
  defaults(feature: AiFeature): EffectiveSettings {
    const def = FEATURES[feature].defaults;
    const env = (FEATURES[feature].env(this.config) || "").trim();
    return env && MODEL_ID.test(env) ? { ...def, model: env, source: "environment" } : { ...def, source: "default" };
  }

  /** Réglage effectif d'une fonction (lu à chaque appel IA). */
  async effective(feature: AiFeature): Promise<EffectiveSettings> {
    let rows: Map<AiFeature, StoredRow>;
    try {
      rows = await this.rows();
    } catch (e) {
      this.logger.warn(`lecture des réglages IA impossible, valeurs par défaut : ${(e as Error).message}`);
      rows = this.cache?.rows ?? new Map();
    }
    return this.merge(feature, rows.get(feature));
  }

  async describe(feature: AiFeature) {
    const rows = await this.rows();
    const row = rows.get(feature);
    return { ...this.merge(feature, row), updatedAt: row?.updatedAt.toISOString() ?? null, updatedBy: row?.updatedBy ?? null };
  }

  async set(feature: AiFeature, value: StoredSettings, updatedBy: string) {
    await this.db.query(
      `INSERT INTO ai_settings (feature, value, updated_at, updated_by)
       VALUES ($1, $2::jsonb, now(), $3)
       ON CONFLICT (feature) DO UPDATE SET value = EXCLUDED.value, updated_at = EXCLUDED.updated_at, updated_by = EXCLUDED.updated_by`,
      [feature, JSON.stringify(value), updatedBy],
    );
    this.invalidate();
  }

  /** false : la fonction était déjà sur ses valeurs par défaut. */
  async reset(feature: AiFeature): Promise<boolean> {
    const res = await this.db.query("DELETE FROM ai_settings WHERE feature = $1", [feature]);
    this.invalidate();
    return (res.rowCount ?? 0) > 0;
  }

  invalidate() {
    this.generation++;
    this.cache = null;
  }

  /**
   * Corps d'un PUT → valeur à enregistrer, ou 400. `ctx` : fournisseurs
   * configurés et listes de modèles (validation contre le catalogue).
   */
  async check(
    feature: AiFeature,
    body: Json | undefined,
    ctx: { configured: (p: Provider) => Promise<boolean>; models: (p: Provider) => Promise<ModelList> },
  ): Promise<{ value: StoredSettings; warnings: string[] }> {
    const def = FEATURES[feature];
    const warnings: string[] = [];
    const ref = async (raw: unknown, what: string): Promise<ModelRef> => {
      const provider = (raw as Json)?.provider;
      const model = typeof (raw as Json)?.model === "string" ? (raw as Json).model.trim() : "";
      if (!isProvider(provider)) throw badRequest(`${what} : fournisseur « deepseek » ou « openrouter » attendu.`);
      if (!MODEL_ID.test(model)) throw badRequest(`${what} : identifiant de modèle invalide (lettres, chiffres, . _ : / @ + -, 150 caractères au plus).`);
      const label = PROVIDER_LABEL[provider];
      const list = await ctx.models(provider);
      const info = list.models.find((m) => m.id === model);
      if (!info) {
        if (!list.error) throw badRequest(`${what} : modèle « ${model} » inconnu chez ${label}.`);
        warnings.push(`${what} : liste des modèles ${label} indisponible, « ${model} » enregistré sans vérification.`);
      }
      if (def.vision) {
        if (provider === "deepseek" || info?.vision === false) throw badRequest(`${what} : « ${model} » n'accepte pas les images (vision obligatoire pour l'import PDF scanné).`);
        if (info?.vision !== true) warnings.push(`${what} : prise en charge des images non confirmée pour « ${model} » — testez-le sur un scan.`);
      }
      return { provider, model };
    };

    if (!body || typeof body !== "object") throw badRequest("Réglage attendu : { provider, model, fallback?, maxTokens?, temperature? }.");
    const primary = await ref(body, "Modèle");
    if (!(await ctx.configured(primary.provider))) {
      throw badRequest(`Aucune clé ${PROVIDER_LABEL[primary.provider]} configurée : enregistrez-la d'abord (carte ${PROVIDER_LABEL[primary.provider]} ci-dessus).`);
    }
    const value: StoredSettings = { ...primary };

    if (body.fallback === null) value.fallback = null;
    else if (body.fallback !== undefined) {
      const fb = await ref(body.fallback, "Repli");
      if (fb.provider === primary.provider && fb.model === primary.model) throw badRequest("Repli : choisissez un autre modèle que le modèle principal.");
      if (fb.provider === primary.provider) warnings.push("Repli chez le même fournisseur : il ne servira pas si ce fournisseur est injoignable.");
      if (!(await ctx.configured(fb.provider))) warnings.push(`Repli : aucune clé ${PROVIDER_LABEL[fb.provider]} configurée, il sera ignoré.`);
      value.fallback = fb;
    }

    if (body.maxTokens !== undefined && body.maxTokens !== null) {
      const n = body.maxTokens;
      if (!Number.isInteger(n) || n < MAX_TOKENS_RANGE[0] || n > MAX_TOKENS_RANGE[1]) {
        throw badRequest(`maxTokens : entier de ${MAX_TOKENS_RANGE[0]} à ${MAX_TOKENS_RANGE[1]}.`);
      }
      value.maxTokens = n;
    }
    if (body.temperature !== undefined && body.temperature !== null) {
      const t = body.temperature;
      if (typeof t !== "number" || !Number.isFinite(t) || t < 0 || t > 2) throw badRequest("temperature : nombre de 0 à 2.");
      value.temperature = Math.round(t * 100) / 100;
    }
    return { value, warnings };
  }

  /** Modèles du fournisseur (cache 1 h ; échec : liste connue + message, réessayé après 1 min). */
  async models(provider: Provider, key: string): Promise<ModelList> {
    const cached = this.modelCache.get(provider);
    if (cached && cached.until > this.now()) return cached.list;
    const pending = this.modelLoading.get(provider);
    if (pending) return pending;
    const loading = this.fetchModels(provider, key)
      .then((models): ModelList => ({ models, error: null }))
      .catch((e): ModelList => {
        const msg = (e as Error)?.message || String(e);
        this.logger.warn(`liste des modèles ${provider} indisponible : ${msg}`);
        return { models: KNOWN_MODELS[provider], error: `Liste des modèles ${PROVIDER_LABEL[provider]} indisponible (${msg}) : liste par défaut affichée, saisie libre possible.` };
      })
      .then((list) => {
        this.modelCache.set(provider, { list, until: this.now() + (list.error ? MODELS_ERROR_TTL_MS : MODELS_TTL_MS) });
        return list;
      })
      .finally(() => this.modelLoading.delete(provider));
    this.modelLoading.set(provider, loading);
    return loading;
  }

  /* ── Interne ──────────────────────────────────────────────────────────── */

  private async fetchModels(provider: Provider, key: string): Promise<ModelInfo[]> {
    // DeepSeek exige la clé ; la liste d'OpenRouter est publique (aucune clé envoyée).
    if (provider === "deepseek" && !key) throw new Error("aucune clé DeepSeek");
    let res: Response;
    try {
      res = await fetch(MODELS_URL[provider], {
        method: "GET",
        headers: provider === "deepseek" ? { Authorization: `Bearer ${key}` } : {},
        signal: AbortSignal.timeout(MODELS_TIMEOUT_MS),
        dispatcher: llmDispatcher(),
      });
    } catch (e) {
      throw new Error(isTimeoutError(e) ? `pas de réponse en ${MODELS_TIMEOUT_MS / 1000} s` : networkMessage(e, [key]));
    }
    if (!res.ok) throw new Error(res.status === 401 ? "clé refusée (HTTP 401)" : `HTTP ${res.status}`);
    const models = parseModels(provider, (await res.json().catch(() => ({}))) as Json);
    if (!models.length) throw new Error("liste vide");
    return models;
  }

  private merge(feature: AiFeature, row: StoredRow | undefined): EffectiveSettings {
    const base = this.defaults(feature);
    if (!row) return base;
    const v = row.value;
    return {
      provider: v.provider,
      model: v.model,
      fallback: v.fallback === undefined ? base.fallback : v.fallback,
      maxTokens: v.maxTokens ?? base.maxTokens,
      temperature: v.temperature === undefined || v.temperature === null ? base.temperature : v.temperature,
      source: "dashboard",
    };
  }

  private async rows(): Promise<Map<AiFeature, StoredRow>> {
    if (this.cache && this.cache.until > this.now()) return this.cache.rows;
    const generation = this.generation;
    const { rows } = await this.db.query<Row>("SELECT feature, value, updated_at, updated_by FROM ai_settings");
    const out = new Map<AiFeature, StoredRow>();
    for (const row of rows) {
      const value = sanitizeStored(row.value);
      if (!isAiFeature(row.feature) || !value) {
        this.logger.warn(`réglage IA ignoré (forme invalide) : ${String(row.feature).slice(0, 40)}`);
        continue;
      }
      out.set(row.feature, { value, updatedAt: row.updated_at, updatedBy: row.updated_by });
    }
    if (generation === this.generation) this.cache = { rows: out, until: this.now() + SETTINGS_TTL_MS };
    return out;
  }
}

/** Valeur lue en base → réglage, ou null si elle n'a pas la forme attendue. */
function sanitizeStored(raw: unknown): StoredSettings | null {
  const v = (typeof raw === "string" ? safeParse(raw) : raw) as Json | null;
  const isRef = (r: Json | null | undefined): boolean => !!r && isProvider(r.provider) && typeof r.model === "string" && MODEL_ID.test(r.model);
  if (!v || !isRef(v)) return null;
  const out: StoredSettings = { provider: v.provider, model: v.model };
  if (v.fallback === null) out.fallback = null;
  else if (isRef(v.fallback)) out.fallback = { provider: v.fallback.provider, model: v.fallback.model };
  if (Number.isInteger(v.maxTokens) && v.maxTokens >= MAX_TOKENS_RANGE[0] && v.maxTokens <= MAX_TOKENS_RANGE[1]) out.maxTokens = v.maxTokens;
  if (typeof v.temperature === "number" && v.temperature >= 0 && v.temperature <= 2) out.temperature = v.temperature;
  return out;
}

function safeParse(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

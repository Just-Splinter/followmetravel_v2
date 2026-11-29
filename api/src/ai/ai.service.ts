import { Injectable, Logger } from "@nestjs/common";
import { ApiError, badRequest } from "../common/errors";
import { llmDispatcher } from "../common/network";
import { describeNetworkError, isTimeoutError, scrubSecrets } from "../common/net-error";
import { SecretsService } from "../secrets/secrets.service";
import {
  AiSettingsService,
  FEATURES,
  PROVIDER_LABEL,
  PROVIDER_SECRET,
  type AiFeature,
  type FeatureSettings,
  type ModelRef,
  type Provider,
} from "./ai-settings.service";
import {
  OMRA_FLYER_PROMPT, OMRA_TRANSLATE_PROMPT, PACKAGE_AGENT_PROMPT, PDF_PACKAGE_PROMPT, SEO_AGENT_PROMPT, SOCIAL_AGENT_PROMPT, TRANSLATE_PROMPT,
} from "./prompts";

/**
 * Appels LLM du dashboard (traduction EN/AR, import PDF → package, agent de
 * l'éditeur, agent SEO, agent Réseaux). Les clés DeepSeek / OpenRouter (Paramètres →
 * Intégrations, sinon variables d'environnement — voir SecretsService) ne
 * quittent jamais l'API : le navigateur n'envoie que des données, les prompts
 * sont fixés ici. Fournisseur, modèle, repli et plafonds de sortie de chaque
 * fonction : AiSettingsService (dashboard > AI_*_MODEL > valeurs par défaut).
 * Chaque fonction a ses plafonds d'entrée et un délai global, pour qu'une
 * session volée ne transforme pas l'API en proxy LLM gratuit. Rien de ce qui
 * est envoyé au modèle n'est journalisé.
 *
 * Fiabilité d'un appel :
 * 1. erreur réseau passagère, 429 ou 5xx → jusqu'à 2 nouveaux essais
 *    (RETRY_DELAYS_MS), dans la limite du délai global ; jamais sur un autre 4xx ;
 * 2. modèle indisponible → modèle suivant de la chaîne du fournisseur ;
 * 3. fournisseur injoignable ou en 5xx → modèle de repli de la fonction chez
 *    l'autre fournisseur, s'il est configuré.
 * Le résultat et les logs indiquent le fournisseur et le modèle qui ont répondu.
 */

const COMPLETIONS_URL: Record<Provider, string> = {
  deepseek: "https://api.deepseek.com/chat/completions",
  openrouter: "https://openrouter.ai/api/v1/chat/completions",
};

export const AI_LIMITS = {
  /** JSON du sous-ensemble traduisible d'un package. */
  translateChars: 100_000,
  translateMaxTokens: FEATURES.translate.defaults.maxTokens,
  translateCallMs: 90_000,
  translateBudgetMs: 120_000,
  /** Texte extrait du PDF (≈ 100 pages de brochure). */
  pdfTextChars: 300_000,
  /** Pages rasterisées d'un scan (le front en envoie au plus 10). */
  pdfImages: 10,
  /** Data-URL JPEG d'une page (~2,2 Mo d'image). */
  pdfImageChars: 3_000_000,
  pdfTextMaxTokens: FEATURES.pdfText.defaults.maxTokens,
  pdfVisionMaxTokens: FEATURES.pdfVision.defaults.maxTokens,
  pdfCallMs: 240_000,
  /** Durée totale d'un import (tous modèles et tentatives confondus). */
  pdfBudgetMs: 280_000,
  agentMessages: 20,
  agentMessageChars: 4_000,
  agentMaxTokens: FEATURES.packageAgent.defaults.maxTokens,
  agentCallMs: 45_000,
  agentBudgetMs: 60_000,
  /** Agent SEO : contexte construit par l'API (catalogue, pages, mots-clés). */
  seoContextChars: 150_000,
  seoMaxTokens: FEATURES.seoAgent.defaults.maxTokens,
  seoCallMs: 240_000,
  seoBudgetMs: 300_000,
  /** Agent Réseaux : faits du catalogue d'un sujet, construits par l'API (src/social/social.ai.ts). */
  socialContextChars: 40_000,
  socialMaxTokens: FEATURES.socialAgent.defaults.maxTokens,
  socialCallMs: 90_000,
  socialBudgetMs: 120_000,
  /** Agent conversationnel : un pas de la boucle (le tour complet est borné par src/chat/agent). */
  chatCallMs: 30_000,
  chatBudgetMs: 40_000,
} as const;

/** Attentes avant les nouveaux essais d'un même appel (erreur réseau, 429, 5xx). */
export const RETRY_DELAYS_MS = [2_000, 6_000] as const;
/** En dessous, un appel n'a plus le temps d'aboutir : on s'arrête. */
const MIN_CALL_MS = 5_000;
const TEST_CALL_MS = 20_000;
/** PNG 1×1 : vérifie qu'un modèle vision accepte une image, pour un coût négligeable. */
const TINY_PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

const IMAGE_DATA_URL = /^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/;

type Json = Record<string, any>;
type ChatMessage = { role: "system" | "user" | "assistant" | "tool"; content: unknown; tool_calls?: unknown; tool_call_id?: string; name?: string };

/** Appel d'outil demandé par le modèle (format OpenAI, DeepSeek et OpenRouter). */
export interface ToolCall {
  id: string;
  name: string;
  /** Arguments JSON (texte brut du modèle, à valider). */
  arguments: string;
}

/** Réponse complète d'un appel : texte, appels d'outils, tokens consommés. */
export interface RawCompletion {
  content: string;
  toolCalls: ToolCall[];
  usage: { prompt: number; completion: number };
}

export interface ToolTurn extends RawCompletion {
  provider: Provider;
  model: string;
  fallback: boolean;
}

/** Échec d'un appel au fournisseur (interne : jamais renvoyé tel quel). */
export class UpstreamError extends Error {
  constructor(
    message: string,
    /** Statut HTTP du fournisseur (0 : pas de réponse — réseau ou délai). */
    readonly status: number,
    /** Vaut la peine d'essayer le modèle suivant. */
    readonly nextModel: boolean,
    /** Réponse inutilisable (JSON tronqué…) : attente avant une seconde tentative du même modèle (0 : aucune). */
    readonly retryAfter = 0,
    /** Erreur réseau passagère, 429 ou 5xx : un nouvel essai du même appel a du sens. */
    readonly transient = false,
  ) {
    super(message);
  }
}

/** Le fournisseur lui-même est en cause (injoignable, délai, 5xx) : le repli chez l'autre a du sens. */
const providerDown = (err: UpstreamError | null) => !!err && (err.status === 0 || err.status >= 500);

/** Modèle inconnu ou refusé : le suivant de la chaîne a du sens (pas une panne, pas la clé). */
const modelRejected = (err: UpstreamError) =>
  [400, 404].includes(err.status) || (err.status >= 400 && err.status < 500 && err.status !== 401 && /model|not found/i.test(err.message));

const isPlainObject = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);
const uniq = (list: string[]) => [...new Set(list.filter(Boolean))];
const where = (r: ModelRef) => `${r.provider}/${r.model}`;

/** Réponse du modèle → objet JSON (balises ``` et prose autour tolérées). */
export function parseModelJson(text: string): Json {
  const stripped = text
    .replace(/^\s*```(json)?\s*/i, "")
    .replace(/\s*```\s*$/, "")
    .trim();
  try {
    return JSON.parse(stripped);
  } catch {
    const start = stripped.indexOf("{");
    const end = stripped.lastIndexOf("}");
    if (start === -1 || end <= start) throw new Error("réponse non-JSON");
    return JSON.parse(stripped.slice(start, end + 1));
  }
}

interface RunOptions<T> {
  /** Préfixe des logs (translate, seo-agent…). */
  tag: string;
  /** « Traduction automatique indisponible » : 503 sans clé. */
  unavailable: string;
  /** Préfixe du 502 final, selon la dernière erreur. */
  failure: (err: UpstreamError | null) => string;
  callMs: number;
  budgetMs: number;
  /** Corps de la requête (sans `model`) pour un réglage donné. */
  body: (s: FeatureSettings, target: ModelRef) => Omit<Json, "model"> & { messages: ChatMessage[] };
  /** Réponse texte → résultat ; lève une UpstreamError si elle est inutilisable. */
  accept: (reply: string, raw: RawCompletion) => T;
  /** Après un échec, essayer le modèle suivant de la chaîne. */
  next: (err: UpstreamError) => boolean;
  /** Détail ajouté au log de succès. */
  info?: string;
}

export interface Answered<T> {
  value: T;
  provider: Provider;
  model: string;
  /** Réponse du modèle de repli (fournisseur principal injoignable). */
  fallback: boolean;
}

export interface FeatureTestResult {
  ok: boolean;
  provider: Provider;
  model: string;
  latencyMs: number;
  message: string;
}

@Injectable()
export class AiService {
  private readonly logger = new Logger(AiService.name);
  /** Attente entre deux tentatives — remplacée dans les tests. */
  sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
  now = () => Date.now();

  constructor(
    private readonly secrets: SecretsService,
    private readonly settings: AiSettingsService,
  ) {}

  /** Fonctions disponibles (clé du fournisseur choisi présente) — le dashboard grise les autres. */
  async status() {
    const [translate, agent, pdfText, pdfVision] = await Promise.all(
      (["translate", "packageAgent", "pdfText", "pdfVision"] as const).map((f) => this.available(f)),
    );
    return { translate, agent, pdfImport: pdfText || pdfVision };
  }

  /** Clé du fournisseur choisi pour la fonction présente (dashboard ou environnement). */
  async available(feature: AiFeature): Promise<boolean> {
    const { provider } = await this.settings.effective(feature);
    return !!(await this.keyOf(provider));
  }

  /* ── Traduction EN/AR d'un package (un appel) ─────────────────────────── */

  async translate(source: unknown): Promise<{ en: Json; ar: Json; model: string; provider: Provider }> {
    if (!isPlainObject(source) || !Object.keys(source).length) throw badRequest("Contenu à traduire manquant.");
    const json = JSON.stringify(source);
    if (json.length > AI_LIMITS.translateChars) {
      throw badRequest(`Contenu à traduire trop long (${json.length} caractères, maximum ${AI_LIMITS.translateChars}).`);
    }
    const out = await this.run("translate", {
      tag: "translate",
      unavailable: "Traduction automatique indisponible",
      failure: () => "Traduction échouée",
      callMs: AI_LIMITS.translateCallMs,
      budgetMs: AI_LIMITS.translateBudgetMs,
      body: (s) => ({
        ...this.sampling(s),
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: TRANSLATE_PROMPT },
          { role: "user", content: json },
        ],
      }),
      accept: (reply) => {
        let parsed: Json;
        try {
          parsed = parseModelJson(reply);
        } catch {
          throw new UpstreamError("réponse de traduction illisible", 200, false);
        }
        if (!isPlainObject(parsed.en) || !isPlainObject(parsed.ar)) {
          throw new UpstreamError("réponse de traduction incomplète (en/ar manquant)", 200, false);
        }
        return { en: parsed.en as Json, ar: parsed.ar as Json };
      },
      next: modelRejected,
      info: `${json.length} car.`,
    });
    return { ...out.value, model: out.model, provider: out.provider };
  }

  /* ── Agent IA de l'éditeur de package ─────────────────────────────────── */

  async packageAgent(messages: unknown): Promise<{ content: string; model: string; provider: Provider }> {
    if (!Array.isArray(messages) || !messages.length) throw badRequest("Conversation manquante.");
    const history = messages.slice(-AI_LIMITS.agentMessages).map((m: unknown) => {
      const role = isPlainObject(m) ? m.role : undefined;
      const content = isPlainObject(m) ? m.content : undefined;
      if ((role !== "user" && role !== "assistant") || typeof content !== "string") {
        throw badRequest("Message invalide (role user|assistant, content texte).");
      }
      if (content.length > AI_LIMITS.agentMessageChars) {
        throw badRequest(`Message trop long (maximum ${AI_LIMITS.agentMessageChars} caractères).`);
      }
      return { role, content } as ChatMessage;
    });
    if (history[history.length - 1].role !== "user") throw badRequest("Le dernier message doit venir de l'utilisateur.");

    const out = await this.run("packageAgent", {
      tag: "package-agent",
      unavailable: "Assistant IA indisponible",
      failure: () => "Assistant IA en erreur",
      callMs: AI_LIMITS.agentCallMs,
      budgetMs: AI_LIMITS.agentBudgetMs,
      body: (s) => ({ ...this.sampling(s), stream: false, messages: [{ role: "system", content: PACKAGE_AGENT_PROMPT }, ...history] }),
      accept: (reply) => reply,
      next: modelRejected,
    });
    return { content: out.value, model: out.model, provider: out.provider };
  }

  /* ── Agent SEO (propositions de champs SEO, un appel) ─────────────────── */

  /** Contexte JSON construit par l'API (jamais par le navigateur) → réponse JSON du modèle, non validée. */
  async seoAgent(context: string): Promise<{ json: Json; model: string; provider: Provider }> {
    if (typeof context !== "string" || !context.trim()) throw badRequest("Contexte SEO manquant.");
    if (context.length > AI_LIMITS.seoContextChars) {
      throw badRequest(`Contexte SEO trop long (${context.length} caractères, maximum ${AI_LIMITS.seoContextChars}).`);
    }
    const out = await this.run("seoAgent", {
      tag: "seo-agent",
      unavailable: "Agent SEO indisponible",
      failure: () => "Agent SEO en erreur",
      callMs: AI_LIMITS.seoCallMs,
      budgetMs: AI_LIMITS.seoBudgetMs,
      body: (s) => ({
        ...this.sampling(s),
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: SEO_AGENT_PROMPT },
          { role: "user", content: context },
        ],
      }),
      accept: (reply) => {
        try {
          return parseModelJson(reply);
        } catch {
          // JSON tronqué (limite de jetons) ou bruité : une seconde tentative du même modèle, puis le suivant.
          throw new UpstreamError("réponse de l'agent SEO illisible (JSON invalide)", 200, true, 1000);
        }
      },
      next: (err) => err.nextModel || modelRejected(err),
      info: `${context.length} car.`,
    });
    return { json: out.value, model: out.model, provider: out.provider };
  }

  /* ── Agent Réseaux (légendes d'un post, un appel) ─────────────────────── */

  /**
   * Contexte JSON construit par l'API (faits du catalogue, réseaux, ton,
   * langues — jamais un texte libre du navigateur comme instruction) →
   * réponse JSON du modèle, non validée (validation : src/social/social.ai.ts).
   */
  async socialAgent(context: string): Promise<{ json: Json; model: string; provider: Provider }> {
    if (typeof context !== "string" || !context.trim()) throw badRequest("Contexte du post manquant.");
    if (context.length > AI_LIMITS.socialContextChars) {
      throw badRequest(`Contexte du post trop long (${context.length} caractères, maximum ${AI_LIMITS.socialContextChars}).`);
    }
    const out = await this.run("socialAgent", {
      tag: "social-agent",
      unavailable: "Agent Réseaux indisponible",
      failure: () => "Agent Réseaux en erreur",
      callMs: AI_LIMITS.socialCallMs,
      budgetMs: AI_LIMITS.socialBudgetMs,
      body: (s) => ({
        ...this.sampling(s),
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: SOCIAL_AGENT_PROMPT },
          { role: "user", content: context },
        ],
      }),
      accept: (reply) => {
        try {
          return parseModelJson(reply);
        } catch {
          // JSON tronqué ou bruité : une seconde tentative du même modèle, puis le suivant
          throw new UpstreamError("réponse de l'agent Réseaux illisible (JSON invalide)", 200, true, 1000);
        }
      },
      next: (err) => err.nextModel,
      info: `${context.length} car.`,
    });
    return { json: out.value, model: out.model, provider: out.provider };
  }

  /* ── Import PDF → package (un appel, chaîne de modèles) ───────────────── */

  async pdfPackage(input: { text?: unknown; images?: unknown }): Promise<Json> {
    const { text, images } = checkPdfInput(input);

    const vision = images.length > 0;
    const userContent = vision
      ? [
          {
            type: "text",
            text: "Voici les pages du PDF sous forme d'images (brochure scannée)." + (text.trim() ? `\n\nTexte partiel extrait :\n${text}` : ""),
          },
          ...images.map((url: string) => ({ type: "image_url", image_url: { url } })),
        ]
      : text;

    const out = await this.run(vision ? "pdfVision" : "pdfText", {
      tag: "pdf-package",
      unavailable: "Import PDF indisponible",
      failure: (err) => (err?.nextModel ? "Analyse IA impossible — tous les modèles ont échoué" : "Analyse IA échouée"),
      callMs: AI_LIMITS.pdfCallMs,
      budgetMs: AI_LIMITS.pdfBudgetMs,
      body: (s) => ({
        // grandes grilles d'hôtels = longues sorties ; les modèles vision gratuits
        // raisonnent parfois des milliers de tokens avant le JSON
        ...this.sampling(s),
        // plusieurs fournisseurs vision refusent response_format : parse tolérant à la place
        ...(vision ? {} : { response_format: { type: "json_object" } }),
        messages: [
          { role: "system", content: PDF_PACKAGE_PROMPT },
          { role: "user", content: userContent },
        ],
      }),
      accept: (reply) => {
        let parsed: Json;
        try {
          parsed = parseModelJson(reply);
        } catch (e) {
          // sortie tronquée ou bruitée : une nouvelle tentative, puis le modèle suivant
          throw new UpstreamError(`JSON invalide du modèle : ${(e as Error).message}`, 200, true, 1000);
        }
        if (!isPlainObject(parsed.basic) || !isPlainObject(parsed.data)) {
          throw new UpstreamError("réponse du modèle incomplète (basic/data manquant)", 200, true, 1000);
        }
        return { basic: parsed.basic, data: parsed.data };
      },
      next: (err) => err.nextModel,
      info: `${text.length} car., ${images.length} page(s) image`,
    });
    return { ...out.value, _model: out.model, _provider: out.provider };
  }

  /* ── Omra : flyer (images) → programme ; traduction des textes ────────── */

  /**
   * Flyer d'un programme Omra (pages en images, texte éventuel) → { omra }
   * au format v2 de src/services/omra.js (le front normalise et attribue les
   * ids). Modèle vision dès qu'il y a une image : les grilles de prix des
   * flyers ne survivent pas à l'extraction de texte.
   */
  async pdfOmra(input: { text?: unknown; images?: unknown }): Promise<Json> {
    const { text, images } = checkPdfInput(input);
    const vision = images.length > 0;
    const userContent = vision
      ? [
          { type: "text", text: `Flyer du programme Omra (images). Date du jour : ${new Date().toISOString().slice(0, 10)}.` + (text.trim() ? `\n\nTexte extrait (ordre parfois incorrect) :\n${text}` : "") },
          ...images.map((url) => ({ type: "image_url", image_url: { url } })),
        ]
      : text;
    const out = await this.run(vision ? "pdfVision" : "pdfText", {
      tag: "pdf-omra",
      unavailable: "Import du flyer indisponible",
      failure: (err) => (err?.nextModel ? "Analyse du flyer impossible — tous les modèles ont échoué" : "Analyse du flyer échouée"),
      callMs: AI_LIMITS.pdfCallMs,
      budgetMs: AI_LIMITS.pdfBudgetMs,
      body: (s) => ({
        ...this.sampling(s),
        ...(vision ? {} : { response_format: { type: "json_object" } }),
        messages: [
          { role: "system", content: OMRA_FLYER_PROMPT },
          { role: "user", content: userContent },
        ],
      }),
      accept: (reply) => {
        let parsed: Json;
        try {
          parsed = parseModelJson(reply);
        } catch (e) {
          throw new UpstreamError(`JSON invalide du modèle : ${(e as Error).message}`, 200, true, 1000);
        }
        if (!Array.isArray(parsed.formulas) || !parsed.formulas.length) {
          throw new UpstreamError("réponse du modèle incomplète (aucune formule lue)", 200, true, 1000);
        }
        return parsed;
      },
      next: (err) => err.nextModel,
      info: `${text.length} car., ${images.length} page(s) image`,
    });
    return { omra: out.value, _model: out.model, _provider: out.provider };
  }

  /** Textes d'un programme Omra (arabe) → FR + EN, gammes traduites, noms d'hôtels en lettres latines. */
  async omraTranslate(input: unknown): Promise<Json> {
    if (!isPlainObject(input) || !isPlainObject(input.text)) throw badRequest("Textes du programme manquants.");
    const t = input.text as Json;
    const payload = {
      from: ["ar", "fr", "en"].includes(String(input.from)) ? String(input.from) : "ar",
      text: { title: String(t.title ?? "").slice(0, 300), subtitle: String(t.subtitle ?? "").slice(0, 500), includes: strs(t.includes, 40), notes: strs(t.notes, 40) },
      tiers: strs(input.tiers, 20),
      hotels: strs(input.hotels, 60),
    };
    const out = await this.run("translate", {
      tag: "omra-translate",
      unavailable: "Traduction automatique indisponible",
      failure: () => "Traduction échouée",
      callMs: AI_LIMITS.translateCallMs,
      budgetMs: AI_LIMITS.translateBudgetMs,
      body: (s) => ({
        ...this.sampling(s),
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: OMRA_TRANSLATE_PROMPT },
          { role: "user", content: JSON.stringify(payload) },
        ],
      }),
      accept: (reply) => {
        let parsed: Json;
        try {
          parsed = parseModelJson(reply);
        } catch {
          throw new UpstreamError("réponse de traduction illisible", 200, true, 1000);
        }
        if (!isPlainObject(parsed.fr) || !isPlainObject(parsed.en)) {
          throw new UpstreamError("réponse de traduction incomplète (fr/en manquant)", 200, true, 1000);
        }
        return parsed;
      },
      next: modelRejected,
      info: `${payload.hotels.length} hôtel(s)`,
    });
    const v = out.value;
    const tiers = isPlainObject(v.tiers) ? v.tiers : {};
    return {
      fr: textBlock(v.fr),
      en: textBlock(v.en),
      tiers: { fr: strs(tiers.fr, 20), en: strs(tiers.en, 20) },
      hotels: strs(v.hotels, 60),
      model: out.model,
      provider: out.provider,
    };
  }

  /* ── Agent conversationnel (WhatsApp, chat du site) : appels d'outils ── */

  /**
   * Un pas de la boucle de l'agent : messages (système, fil, résultats
   * d'outils) + définitions d'outils au format OpenAI → texte et/ou appels
   * d'outils demandés. Même chaîne de modèles et même repli que les autres
   * fonctions. Les outils sont exécutés par l'appelant (src/chat/agent),
   * jamais ici ; rien de la conversation n'est journalisé.
   */
  async toolTurn(feature: AiFeature, messages: Json[], tools: Json[], o: { callMs?: number; budgetMs?: number } = {}): Promise<ToolTurn> {
    if (!Array.isArray(messages) || !messages.length) throw badRequest("Conversation manquante.");
    const out = await this.run(feature, {
      tag: "chat-agent",
      unavailable: "Agent conversationnel indisponible",
      failure: () => "Agent conversationnel en erreur",
      callMs: o.callMs ?? AI_LIMITS.chatCallMs,
      budgetMs: o.budgetMs ?? AI_LIMITS.chatBudgetMs,
      body: (s) => ({
        ...this.sampling(s),
        stream: false,
        messages: messages as ChatMessage[],
        ...(tools.length ? { tools, tool_choice: "auto" } : {}),
      }),
      accept: (_reply, raw) => raw,
      next: (err) => err.nextModel,
    });
    return { ...out.value, provider: out.provider, model: out.model, fallback: out.fallback };
  }

  /* ── Test d'une fonction (Paramètres → Intégrations) ──────────────────── */

  /**
   * Vraie complétion POST (comme les fonctions), minimale : un seul essai,
   * sans repli, `max_tokens` 16 (minimum accepté par certains modèles), une
   * image 1×1 pour la vision. Message rédigé ici ; du fournisseur, au plus un
   * extrait court et nettoyé de toute clé.
   */
  async testFeature(feature: AiFeature, candidate?: ModelRef): Promise<FeatureTestResult> {
    const target = candidate ?? (await this.settings.effective(feature));
    const { provider, model } = target;
    const label = PROVIDER_LABEL[provider];
    const key = await this.keyOf(provider);
    if (!key) return { ok: false, provider, model, latencyMs: 0, message: `Aucune clé ${label} configurée.` };
    const prompt = "Réponds uniquement : OK";
    const started = this.now();
    try {
      await this.complete(provider, key, {
        model,
        max_tokens: 16,
        temperature: 0,
        messages: [
          {
            role: "user",
            content: FEATURES[feature].vision ? [{ type: "text", text: prompt }, { type: "image_url", image_url: { url: TINY_PNG } }] : prompt,
          },
        ],
      }, TEST_CALL_MS, { allowEmpty: true });
      const latencyMs = this.now() - started;
      this.logger.log(`test ${feature} ${provider}/${model} OK (${latencyMs} ms)`);
      return { ok: true, provider, model, latencyMs, message: `${label} · ${model} a répondu en ${latencyMs} ms.` };
    } catch (e) {
      const latencyMs = this.now() - started;
      const err = this.asUpstream(e, key);
      this.logger.warn(`test ${feature} ${provider}/${model} — échec après ${latencyMs} ms : ${err.status || "-"} ${err.message}`);
      const message = err.status === 401
        ? `Clé refusée par ${label} : vérifiez la clé ${label} (carte ci-dessus).`
        : `${label} · ${model} : ${err.status ? `HTTP ${err.status} — ` : ""}${scrubSecrets(err.message, [key], 240)}`;
      return { ok: false, provider, model, latencyMs, message };
    }
  }

  /* ── Exécution d'une fonction ─────────────────────────────────────────── */

  private sampling(s: FeatureSettings): Json {
    return { max_tokens: s.maxTokens, ...(s.temperature === null ? {} : { temperature: s.temperature }) };
  }

  /** Modèle choisi, puis (même fournisseur que par défaut) les modèles par défaut de la fonction. */
  private chain(feature: AiFeature, s: FeatureSettings): string[] {
    const def = FEATURES[feature];
    if (s.provider !== def.defaults.provider) return [s.model];
    return uniq([s.model, this.settings.defaults(feature).model, def.defaults.model, ...def.alternates]);
  }

  private async run<T>(feature: AiFeature, o: RunOptions<T>): Promise<Answered<T>> {
    const s = await this.settings.effective(feature);
    const key = await this.requireKey(s.provider, o.unavailable);
    const deadline = this.now() + o.budgetMs;

    let lastErr: UpstreamError | null = null;
    for (const model of this.chain(feature, s)) {
      const r = await this.tryModel({ provider: s.provider, model }, key, s, o, deadline);
      if (r.ok) return { value: r.value, provider: s.provider, model, fallback: false };
      lastErr = r.err ?? lastErr;
      if (!r.err || !o.next(r.err)) break;
    }

    // Repli chez l'autre fournisseur : seulement si le principal est en cause.
    let fbErr: UpstreamError | null = null;
    const fb = s.fallback;
    if (fb && providerDown(lastErr) && !(fb.provider === s.provider && fb.model === s.model)) {
      const fbKey = await this.keyOf(fb.provider);
      if (!fbKey) {
        this.logger.warn(`${o.tag} — repli ${where(fb)} ignoré : aucune clé ${PROVIDER_LABEL[fb.provider]}`);
      } else {
        this.logger.warn(`${o.tag} — ${s.provider} injoignable ou en panne, repli vers ${where(fb)}`);
        const r = await this.tryModel(fb, fbKey, s, o, deadline);
        if (r.ok) return { value: r.value, provider: fb.provider, model: fb.model, fallback: true };
        fbErr = r.err;
      }
    }
    throw this.failure(o.failure(fbErr ?? lastErr), s.provider, lastErr, fb && fbErr ? { ref: fb, err: fbErr } : null);
  }

  /** Un modèle : appel (avec nouveaux essais réseau/429/5xx) puis une seconde tentative si la réponse est inutilisable. */
  private async tryModel<T>(
    target: ModelRef,
    key: string,
    s: FeatureSettings,
    o: RunOptions<T>,
    deadline: number,
  ): Promise<{ ok: true; value: T } | { ok: false; err: UpstreamError | null }> {
    let err: UpstreamError | null = null;
    for (let attempt = 0; attempt < 2; attempt++) {
      const started = this.now();
      try {
        const raw = await this.send(target, key, { ...o.body(s, target), model: target.model }, o.callMs, deadline, o.tag);
        const value = o.accept(raw.content, raw);
        this.logger.log(`${o.tag} ${where(target)} OK (${this.now() - started} ms${o.info ? `, ${o.info}` : ""})`);
        return { ok: true, value };
      } catch (e) {
        err = this.asUpstream(e, key);
        this.logger.warn(`${o.tag} ${where(target)} — échec : ${err.status || "-"} ${err.message}`);
        if (err.retryAfter && attempt === 0 && deadline - this.now() - err.retryAfter >= MIN_CALL_MS) {
          await this.sleep(err.retryAfter);
          continue;
        }
        return { ok: false, err };
      }
    }
    return { ok: false, err };
  }

  /** complete() avec jusqu'à RETRY_DELAYS_MS.length nouveaux essais sur une erreur passagère, dans le délai global. */
  private async send(target: ModelRef, key: string, body: Json & { model: string; messages: ChatMessage[] }, callMs: number, deadline: number, tag: string) {
    for (let attempt = 0; ; attempt++) {
      const timeout = Math.min(callMs, deadline - this.now());
      if (timeout < MIN_CALL_MS) throw new UpstreamError(`délai global dépassé avant l'appel à ${target.model}`, 0, false);
      try {
        return await this.completeRaw(target.provider, key, body, timeout);
      } catch (e) {
        const err = this.asUpstream(e, key);
        const wait = RETRY_DELAYS_MS[attempt];
        if (!err.transient || wait === undefined || deadline - this.now() - wait < MIN_CALL_MS) throw err;
        this.logger.warn(`${tag} ${where(target)} — essai ${attempt + 1} : ${err.status || "-"} ${err.message} ; nouvel essai dans ${wait / 1000} s`);
        await this.sleep(wait);
      }
    }
  }

  /* ── Appel HTTP au fournisseur ────────────────────────────────────────── */

  /** Clé effective (lue à chaque appel : une clé changée dans le dashboard sert aussitôt). */
  private keyOf(provider: Provider): Promise<string> {
    return this.secrets.get(PROVIDER_SECRET[provider]);
  }

  private async requireKey(provider: Provider, label: string): Promise<string> {
    const key = await this.keyOf(provider);
    if (key) return key;
    throw new ApiError(
      503,
      "ai_unavailable",
      `${label} : aucune clé ${PROVIDER_LABEL[provider]} configurée (Paramètres → Intégrations, ou ${PROVIDER_SECRET[provider]} dans l'API).`,
    );
  }

  private asUpstream(e: unknown, key: string): UpstreamError {
    if (e instanceof UpstreamError) return e;
    return new UpstreamError(scrubSecrets((e as Error)?.message || String(e), [key]), 0, false);
  }

  private failure(label: string, provider: Provider, err: UpstreamError | null, fb: { ref: ModelRef; err: UpstreamError } | null): ApiError {
    if (err?.status === 401) {
      return new ApiError(
        502,
        "ai_upstream_error",
        `${label} : clé refusée par le fournisseur — vérifiez la clé ${PROVIDER_LABEL[provider]} (Paramètres → Intégrations, ou ${PROVIDER_SECRET[provider]}).`,
      );
    }
    const main = err ? err.message : "délai dépassé.";
    const repli = fb ? ` — repli ${fb.ref.model} (${PROVIDER_LABEL[fb.ref.provider]}) : ${fb.err.status === 401 ? "clé refusée" : fb.err.message}` : "";
    return new ApiError(502, "ai_upstream_error", `${label} : ${main}${repli}`.slice(0, 700));
  }

  /** Une complétion (non streamée) → contenu texte de la réponse. */
  private async complete(
    provider: Provider,
    key: string,
    body: { model: string; messages: ChatMessage[] } & Json,
    timeoutMs: number,
    opts: { allowEmpty?: boolean } = {},
  ): Promise<string> {
    return (await this.completeRaw(provider, key, body, timeoutMs, opts)).content;
  }

  /** Une complétion (non streamée) → texte, appels d'outils et tokens. */
  private async completeRaw(
    provider: Provider,
    key: string,
    body: { model: string; messages: ChatMessage[] } & Json,
    timeoutMs: number,
    opts: { allowEmpty?: boolean } = {},
  ): Promise<RawCompletion> {
    const { model } = body;
    const seconds = Math.round(timeoutMs / 1000);
    let res: Response;
    try {
      res = await fetch(COMPLETIONS_URL[provider], {
        method: "POST",
        headers: {
          Authorization: `Bearer ${key}`,
          "Content-Type": "application/json",
          ...(provider === "openrouter" ? { "X-Title": "Asfari Voyage" } : {}),
        },
        body: JSON.stringify(body),
        // interrompt la requête ET un corps de réponse qui ne finit jamais (json() rejette)
        signal: AbortSignal.timeout(timeoutMs),
        // connectTimeout explicite, keep-alive court (voir common/network.ts)
        dispatcher: llmDispatcher(),
      });
    } catch (e) {
      if (isTimeoutError(e)) throw new UpstreamError(`délai dépassé (${seconds}s) pour ${model}`, 0, true);
      const net = describeNetworkError(e, [key]);
      throw new UpstreamError(`erreur réseau (${net.detail})`, 0, true, 0, net.transient);
    }
    let json: Json;
    try {
      json = (await res.json()) as Json;
    } catch (e) {
      const transient = res.status === 429 || res.status >= 500;
      if (isTimeoutError(e)) throw new UpstreamError(`réponse interrompue après ${seconds}s (${model})`, res.status === 200 ? 0 : res.status, true);
      throw new UpstreamError(`réponse illisible de ${model} (HTTP ${res.status})`, res.status, true, 0, transient);
    }
    // OpenRouter renvoie parfois l'erreur du fournisseur dans un 200 (error.code)
    const inner = json?.error?.code;
    if (!res.ok || inner) {
      const status = res.status !== 200 ? res.status : Number(inner) || 500;
      const message = scrubSecrets(json?.error?.message || `HTTP ${status}`, [key]);
      // modèle inconnu (400/404), crédits (402), modèle restreint (403), délai (408),
      // limite de débit (429), panne fournisseur (5xx) : modèle suivant ; 401 : arrêt.
      const nextModel = status >= 500 || [400, 402, 403, 404, 408, 429].includes(status) || /model|not found|invalid|rate.?limit|provider/i.test(message);
      throw new UpstreamError(message, status, status !== 401 && nextModel, 0, status === 429 || status >= 500);
    }
    const message = json.choices?.[0]?.message;
    const content = typeof message?.content === "string" ? message.content : "";
    const toolCalls: ToolCall[] = (Array.isArray(message?.tool_calls) ? message.tool_calls : [])
      .filter((c: Json) => c?.function?.name)
      .slice(0, 10)
      .map((c: Json, i: number) => ({
        id: String(c.id || `call_${i}`),
        name: String(c.function.name),
        arguments: typeof c.function.arguments === "string" ? c.function.arguments : JSON.stringify(c.function.arguments ?? {}),
      }));
    const usage = { prompt: Number(json.usage?.prompt_tokens) || 0, completion: Number(json.usage?.completion_tokens) || 0 };
    if (opts.allowEmpty && Array.isArray(json.choices)) return { content, toolCalls, usage };
    if (!content.trim() && !toolCalls.length) throw new UpstreamError(`réponse vide de ${model}`, res.status, true, 1000);
    return { content, toolCalls, usage };
  }
}

/** Contenu d'un PDF envoyé par le front : texte borné, pages en data-URL image. */
function checkPdfInput(input: { text?: unknown; images?: unknown }): { text: string; images: string[] } {
  const text = input.text ?? "";
  const images = input.images ?? [];
  if (typeof text !== "string") throw badRequest("text doit être une chaîne.");
  if (text.length > AI_LIMITS.pdfTextChars) {
    throw badRequest(`Texte du PDF trop long (${text.length} caractères, maximum ${AI_LIMITS.pdfTextChars}).`);
  }
  if (!Array.isArray(images) || images.length > AI_LIMITS.pdfImages) {
    throw badRequest(`images : au plus ${AI_LIMITS.pdfImages} pages.`);
  }
  for (const img of images) {
    if (typeof img !== "string" || img.length > AI_LIMITS.pdfImageChars || !IMAGE_DATA_URL.test(img)) {
      throw badRequest("images : data-URL JPEG/PNG/WebP en base64 attendue, 3 Mo maximum par page.");
    }
  }
  if (!text.trim() && !images.length) throw badRequest("PDF vide : ni texte ni page.");
  return { text, images: images as string[] };
}

/** Liste de chaînes bornée (réponses de modèle, entrées du dashboard). */
function strs(v: unknown, max: number): string[] {
  return Array.isArray(v) ? v.slice(0, max).map((x) => String(x ?? "").slice(0, 500)) : [];
}

/** Bloc de textes d'un programme Omra (titre, sous-titre, inclus, remarques). */
function textBlock(b: unknown) {
  const o = isPlainObject(b) ? b : {};
  return { title: String(o.title ?? ""), subtitle: String(o.subtitle ?? ""), includes: strs(o.includes, 40), notes: strs(o.notes, 40) };
}

import { Inject, Injectable, Logger } from "@nestjs/common";
import { ApiError, badRequest } from "../common/errors";
import { CONFIG, type Config } from "../config";
import { SecretsService } from "../secrets/secrets.service";
import { PACKAGE_AGENT_PROMPT, PDF_PACKAGE_PROMPT, SEO_AGENT_PROMPT, TRANSLATE_PROMPT } from "./prompts";

/**
 * Appels LLM du dashboard (traduction EN/AR, import PDF → package, agent de
 * l'éditeur). Les clés DeepSeek / OpenRouter (Paramètres → Intégrations, sinon
 * variables d'environnement — voir SecretsService) ne quittent jamais l'API : le
 * navigateur n'envoie que des données, les prompts et les modèles sont fixés
 * ici. Chaque fonction a ses plafonds d'entrée et de sortie (max_tokens) et un
 * délai maximal, pour qu'une session volée ne transforme pas l'API en proxy
 * LLM gratuit. Rien de ce qui est envoyé au modèle n'est journalisé.
 */

const DEEPSEEK_URL = "https://api.deepseek.com/chat/completions";
const OPENROUTER_URL = "https://openrouter.ai/api/v1/chat/completions";

export const AI_LIMITS = {
  /** JSON du sous-ensemble traduisible d'un package. */
  translateChars: 100_000,
  translateMaxTokens: 8192,
  translateCallMs: 90_000,
  translateBudgetMs: 120_000,
  /** Texte extrait du PDF (≈ 100 pages de brochure). */
  pdfTextChars: 300_000,
  /** Pages rasterisées d'un scan (le front en envoie au plus 10). */
  pdfImages: 10,
  /** Data-URL JPEG d'une page (~2,2 Mo d'image). */
  pdfImageChars: 3_000_000,
  pdfTextMaxTokens: 12_000,
  pdfVisionMaxTokens: 32_000,
  pdfCallMs: 240_000,
  /** Durée totale d'un import (tous modèles et tentatives confondus). */
  pdfBudgetMs: 280_000,
  agentMessages: 20,
  agentMessageChars: 4_000,
  agentMaxTokens: 800,
  agentCallMs: 45_000,
  /** Agent SEO : contexte construit par l'API (catalogue, pages, mots-clés). */
  seoContextChars: 150_000,
  seoMaxTokens: 8000,
  seoCallMs: 240_000,
} as const;

// Chaînes « le moins cher d'abord » ; un modèle indisponible (id inconnu,
// plus de crédits, limite de débit du fournisseur) passe au suivant.
const TRANSLATE_MODELS = ["deepseek-v4-flash", "deepseek-v4-pro"];
const AGENT_MODEL = "deepseek-chat";
const PDF_TEXT_MODELS = [
  "qwen/qwen-2.5-72b-instruct",
  "deepseek/deepseek-chat-v3-0324",
  "z-ai/glm-5.2:free",
  "nvidia/nemotron-3-super-120b-a12b:free",
  "google/gemma-4-31b-it:free",
  "dots-studio/dots-3-note-preview:free",
  "nvidia/nemotron-3-nano-30b-a3b:free",
  "poolside/laguna-s-2.1:free",
];
const PDF_VISION_MODELS = [
  "qwen/qwen2.5-vl-72b-instruct",
  "google/gemma-4-31b-it:free",
  "dots-studio/dots-3-note-preview:free",
  "google/gemma-4-26b-a4b-it:free",
  "nvidia/nemotron-nano-12b-v2-vl:free", // se dégrade au-delà de ~3 pages — dernier recours
];

const IMAGE_DATA_URL = /^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/;

type Provider = "deepseek" | "openrouter";
type Json = Record<string, any>;
type ChatMessage = { role: "system" | "user" | "assistant"; content: unknown };

/** Échec d'un appel au fournisseur (interne : jamais renvoyé tel quel). */
export class UpstreamError extends Error {
  constructor(
    message: string,
    readonly status: number,
    /** Vaut la peine d'essayer le modèle suivant. */
    readonly nextModel: boolean,
    /** Attente avant une seconde tentative sur le même modèle (0 : pas de nouvelle tentative). */
    readonly retryAfter = 0,
  ) {
    super(message);
  }
}

const isPlainObject = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);
const uniq = (list: string[]) => [...new Set(list.filter(Boolean))];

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

@Injectable()
export class AiService {
  private readonly logger = new Logger(AiService.name);
  /** Attente entre deux tentatives — remplacée dans les tests. */
  sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

  constructor(
    @Inject(CONFIG) private readonly config: Config,
    private readonly secrets: SecretsService,
  ) {}

  /** Fonctions disponibles (clé effective présente, dashboard ou environnement) — le dashboard grise les autres. */
  async status() {
    const [deepseek, openrouter] = await Promise.all([this.keyOf("deepseek"), this.keyOf("openrouter")]);
    return { translate: !!deepseek, agent: !!deepseek, pdfImport: !!openrouter };
  }

  /* ── Traduction EN/AR d'un package (un appel) ─────────────────────────── */

  async translate(source: unknown): Promise<{ en: Json; ar: Json; model: string }> {
    const key = await this.requireKey("deepseek", "Traduction automatique indisponible");
    if (!isPlainObject(source) || !Object.keys(source).length) throw badRequest("Contenu à traduire manquant.");
    const json = JSON.stringify(source);
    if (json.length > AI_LIMITS.translateChars) {
      throw badRequest(`Contenu à traduire trop long (${json.length} caractères, maximum ${AI_LIMITS.translateChars}).`);
    }

    const deadline = Date.now() + AI_LIMITS.translateBudgetMs;
    let lastErr: UpstreamError | null = null;
    for (const model of uniq([this.config.ai.translateModel, ...TRANSLATE_MODELS])) {
      const timeout = Math.min(AI_LIMITS.translateCallMs, deadline - Date.now());
      if (timeout < 5_000) break;
      try {
        const reply = await this.complete("deepseek", key, {
          model,
          temperature: 0.2,
          max_tokens: AI_LIMITS.translateMaxTokens,
          response_format: { type: "json_object" },
          messages: [
            { role: "system", content: TRANSLATE_PROMPT },
            { role: "user", content: json },
          ],
        }, timeout);
        let parsed: Json;
        try {
          parsed = parseModelJson(reply);
        } catch {
          throw new UpstreamError("réponse de traduction illisible", 200, false);
        }
        if (!isPlainObject(parsed.en) || !isPlainObject(parsed.ar)) {
          throw new UpstreamError("réponse de traduction incomplète (en/ar manquant)", 200, false);
        }
        this.logger.log(`translate ${model} OK (${json.length} car.)`);
        return { en: parsed.en, ar: parsed.ar, model };
      } catch (e) {
        lastErr = this.asUpstream(e, key);
        this.logger.warn(`translate ${model} — échec : ${lastErr.status || "-"} ${lastErr.message}`);
        // Seul un modèle inconnu passe au suivant ; une vraie erreur n'insiste pas.
        const modelNotFound = [400, 404].includes(lastErr.status) || /model|not found/i.test(lastErr.message);
        if (!modelNotFound) break;
      }
    }
    throw this.failure("Traduction échouée", "deepseek", lastErr);
  }

  /* ── Agent IA de l'éditeur de package ─────────────────────────────────── */

  async packageAgent(messages: unknown): Promise<{ content: string; model: string }> {
    const key = await this.requireKey("deepseek", "Assistant IA indisponible");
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
      return { role, content };
    });
    if (history[history.length - 1].role !== "user") throw badRequest("Le dernier message doit venir de l'utilisateur.");

    const model = this.config.ai.agentModel || AGENT_MODEL;
    try {
      const content = await this.complete("deepseek", key, {
        model,
        stream: false,
        max_tokens: AI_LIMITS.agentMaxTokens,
        messages: [{ role: "system", content: PACKAGE_AGENT_PROMPT }, ...history],
      }, AI_LIMITS.agentCallMs);
      return { content, model };
    } catch (e) {
      const err = this.asUpstream(e, key);
      this.logger.warn(`package-agent ${model} — échec : ${err.status || "-"} ${err.message}`);
      throw this.failure("Assistant IA en erreur", "deepseek", err);
    }
  }

  /* ── Agent SEO (propositions de champs SEO, un appel) ─────────────────── */

  /** Clé DeepSeek effective présente (l'agent SEO enregistre sa recherche même sans). */
  async deepseekConfigured(): Promise<boolean> {
    return !!(await this.keyOf("deepseek"));
  }

  /** Contexte JSON construit par l'API (jamais par le navigateur) → réponse JSON du modèle, non validée. */
  async seoAgent(context: string): Promise<{ json: Json; model: string }> {
    const key = await this.requireKey("deepseek", "Agent SEO indisponible");
    if (typeof context !== "string" || !context.trim()) throw badRequest("Contexte SEO manquant.");
    if (context.length > AI_LIMITS.seoContextChars) {
      throw badRequest(`Contexte SEO trop long (${context.length} caractères, maximum ${AI_LIMITS.seoContextChars}).`);
    }
    const model = this.config.ai.agentModel || AGENT_MODEL;
    try {
      const reply = await this.complete("deepseek", key, {
        model,
        temperature: 0.3,
        max_tokens: AI_LIMITS.seoMaxTokens,
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: SEO_AGENT_PROMPT },
          { role: "user", content: context },
        ],
      }, AI_LIMITS.seoCallMs);
      let json: Json;
      try {
        json = parseModelJson(reply);
      } catch {
        throw new UpstreamError("réponse de l'agent SEO illisible (JSON invalide)", 200, false);
      }
      this.logger.log(`seo-agent ${model} OK (${context.length} car.)`);
      return { json, model };
    } catch (e) {
      const err = this.asUpstream(e, key);
      this.logger.warn(`seo-agent ${model} — échec : ${err.status || "-"} ${err.message}`);
      throw this.failure("Agent SEO en erreur", "deepseek", err);
    }
  }

  /* ── Import PDF → package (un appel, chaîne de modèles) ───────────────── */

  async pdfPackage(input: { text?: unknown; images?: unknown }): Promise<Json> {
    const key = await this.requireKey("openrouter", "Import PDF indisponible");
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

    const vision = images.length > 0;
    const { pdfModel, pdfVisionModel } = this.config.ai;
    const chain = vision ? uniq([pdfVisionModel, ...PDF_VISION_MODELS]) : uniq([pdfModel, ...PDF_TEXT_MODELS]);
    const userContent = vision
      ? [
          {
            type: "text",
            text: "Voici les pages du PDF sous forme d'images (brochure scannée)." + (text.trim() ? `\n\nTexte partiel extrait :\n${text}` : ""),
          },
          ...images.map((url: string) => ({ type: "image_url", image_url: { url } })),
        ]
      : text;

    const deadline = Date.now() + AI_LIMITS.pdfBudgetMs;
    let lastErr: UpstreamError | null = null;
    outer: for (const model of chain) {
      for (let attempt = 0; attempt < 2; attempt++) {
        const timeout = Math.min(AI_LIMITS.pdfCallMs, deadline - Date.now());
        if (timeout < 5_000) break outer;
        const started = Date.now();
        try {
          const reply = await this.complete("openrouter", key, {
            model,
            temperature: 0,
            // grandes grilles d'hôtels = longues sorties ; les modèles vision gratuits
            // raisonnent parfois des milliers de tokens avant le JSON
            max_tokens: vision ? AI_LIMITS.pdfVisionMaxTokens : AI_LIMITS.pdfTextMaxTokens,
            // plusieurs fournisseurs vision refusent response_format : parse tolérant à la place
            ...(vision ? {} : { response_format: { type: "json_object" } }),
            messages: [
              { role: "system", content: PDF_PACKAGE_PROMPT },
              { role: "user", content: userContent },
            ],
          }, timeout);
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
          this.logger.log(`pdf-package ${model} OK (${Date.now() - started} ms, ${text.length} car., ${images.length} page(s) image)`);
          return { basic: parsed.basic, data: parsed.data, _model: model };
        } catch (e) {
          lastErr = this.asUpstream(e, key);
          this.logger.warn(`pdf-package ${model} — tentative ${attempt + 1} : ${lastErr.status || "-"} ${lastErr.message}`);
          if (lastErr.retryAfter && attempt === 0) {
            await this.sleep(lastErr.retryAfter);
            continue;
          }
          break;
        }
      }
      if (!lastErr?.nextModel) break; // vraie erreur : inutile de solliciter les autres modèles
    }
    throw this.failure(
      lastErr?.nextModel ? "Analyse IA impossible — tous les modèles ont échoué" : "Analyse IA échouée",
      "openrouter",
      lastErr,
    );
  }

  /* ── Appel HTTP au fournisseur ────────────────────────────────────────── */

  /** Clé effective (lue à chaque appel : une clé changée dans le dashboard sert aussitôt). */
  private keyOf(provider: Provider): Promise<string> {
    return this.secrets.get(provider === "deepseek" ? "DEEPSEEK_API_KEY" : "OPENROUTER_API_KEY");
  }

  private async requireKey(provider: Provider, label: string): Promise<string> {
    const key = await this.keyOf(provider);
    if (key) return key;
    const [service, variable] = provider === "deepseek" ? ["DeepSeek", "DEEPSEEK_API_KEY"] : ["OpenRouter", "OPENROUTER_API_KEY"];
    throw new ApiError(
      503,
      "ai_unavailable",
      `${label} : aucune clé ${service} configurée (Paramètres → Intégrations, ou ${variable} dans l'API).`,
    );
  }

  /** Message d'erreur du fournisseur, sans clé et borné (il est journalisé et renvoyé au dashboard). */
  private scrub(message: string, key: string): string {
    let out = String(message);
    if (key) out = out.split(key).join("***");
    return out.replace(/sk-[A-Za-z0-9_-]{6,}/g, "sk-***").replace(/\s+/g, " ").trim().slice(0, 300);
  }

  private asUpstream(e: unknown, key: string): UpstreamError {
    if (e instanceof UpstreamError) return e;
    return new UpstreamError(this.scrub((e as Error)?.message || String(e), key), 0, false);
  }

  private failure(label: string, provider: Provider, err: UpstreamError | null): ApiError {
    if (err?.status === 401) {
      const [service, variable] = provider === "deepseek" ? ["DeepSeek", "DEEPSEEK_API_KEY"] : ["OpenRouter", "OPENROUTER_API_KEY"];
      return new ApiError(
        502,
        "ai_upstream_error",
        `${label} : clé refusée par le fournisseur — vérifiez la clé ${service} (Paramètres → Intégrations, ou ${variable}).`,
      );
    }
    return new ApiError(502, "ai_upstream_error", `${label}${err ? ` : ${err.message}` : " : délai dépassé."}`);
  }

  /** Une complétion (non streamée) → contenu texte de la réponse. */
  private async complete(
    provider: Provider,
    key: string,
    body: { model: string; messages: ChatMessage[] } & Json,
    timeoutMs: number,
  ): Promise<string> {
    const { model } = body;
    const seconds = Math.round(timeoutMs / 1000);
    let res: Response;
    try {
      res = await fetch(provider === "deepseek" ? DEEPSEEK_URL : OPENROUTER_URL, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${key}`,
          "Content-Type": "application/json",
          ...(provider === "openrouter" ? { "X-Title": "Follow Me Travel" } : {}),
        },
        body: JSON.stringify(body),
        // interrompt la requête ET un corps de réponse qui ne finit jamais (json() rejette)
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (e) {
      const name = (e as Error)?.name;
      const timedOut = name === "TimeoutError" || name === "AbortError";
      throw new UpstreamError(timedOut ? `délai dépassé (${seconds}s) pour ${model}` : `erreur réseau : ${this.scrub((e as Error)?.message, key)}`, 0, true);
    }
    let json: Json;
    try {
      json = (await res.json()) as Json;
    } catch (e) {
      const name = (e as Error)?.name;
      const timedOut = name === "TimeoutError" || name === "AbortError";
      throw new UpstreamError(timedOut ? `réponse interrompue après ${seconds}s (${model})` : `réponse illisible de ${model} (HTTP ${res.status})`, res.status, true);
    }
    // OpenRouter renvoie parfois l'erreur du fournisseur dans un 200 (error.code)
    const inner = json?.error?.code;
    if (!res.ok || inner) {
      const status = res.status !== 200 ? res.status : Number(inner) || 500;
      const message = this.scrub(json?.error?.message || `HTTP ${status}`, key);
      // modèle inconnu (400/404), crédits (402), modèle restreint (403), délai (408),
      // limite de débit (429), panne fournisseur (5xx) : modèle suivant ; 401 : arrêt.
      const nextModel = status >= 500 || [400, 402, 403, 404, 408, 429].includes(status) || /model|not found|invalid|rate.?limit|provider/i.test(message);
      throw new UpstreamError(message, status, status !== 401 && nextModel, status === 429 || status >= 500 ? 5000 : 0);
    }
    const content = json.choices?.[0]?.message?.content;
    if (typeof content !== "string" || !content.trim()) throw new UpstreamError(`réponse vide de ${model}`, res.status, true, 1000);
    return content;
  }
}

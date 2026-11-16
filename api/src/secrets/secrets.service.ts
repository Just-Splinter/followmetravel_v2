import { Inject, Injectable, Logger } from "@nestjs/common";
import { llmDispatcher } from "../common/network";
import { describeNetworkError, isTimeoutError } from "../common/net-error";
import { CONFIG, type Config } from "../config";
import { DbService } from "../db/db.service";
import { decryptSecret, deriveEncryptionKey, encryptSecret } from "./secrets.crypto";

/**
 * Clés des services externes (Paramètres → Intégrations).
 *
 * Priorité : clé saisie dans le dashboard (table app_secrets, chiffrée) >
 * variable d'environnement (Secret Kubernetes api-env) > vide. Les valeurs
 * déchiffrées restent en mémoire, jamais dans un log, une réponse ou le
 * journal d'audit (seuls les 4 derniers caractères en sortent).
 *
 * Cache mémoire de CACHE_TTL_MS : invalidé immédiatement sur le pod qui
 * écrit, et relu au plus tard après CACHE_TTL_MS sur les autres pods — une
 * modification prend effet sans redémarrage.
 */

export const SECRET_NAMES = ["DEEPSEEK_API_KEY", "OPENROUTER_API_KEY", "GOOGLE_PLACES_API_KEY", "KAPSO_API_KEY", "KAPSO_WEBHOOK_SECRET"] as const;
export type SecretName = (typeof SECRET_NAMES)[number];

export const INTEGRATIONS: Record<SecretName, { label: string; usedFor: string; env: (c: Config) => string }> = {
  DEEPSEEK_API_KEY: {
    label: "DeepSeek",
    usedFor: "Traduction automatique, agents de l'éditeur et SEO (par défaut)",
    env: (c) => c.ai.deepseekApiKey,
  },
  OPENROUTER_API_KEY: {
    label: "OpenRouter",
    usedFor: "Import de brochures PDF et repli des fonctions DeepSeek (par défaut)",
    env: (c) => c.ai.openrouterApiKey,
  },
  GOOGLE_PLACES_API_KEY: {
    label: "Google Places",
    usedFor: "Avis Google de la page d'accueil",
    env: (c) => c.googlePlaces.apiKey,
  },
  KAPSO_API_KEY: {
    label: "Kapso (WhatsApp)",
    usedFor: "Envoi et réception des messages WhatsApp (notifications, inbox, agent)",
    env: (c) => c.kapso?.apiKey ?? "",
  },
  KAPSO_WEBHOOK_SECRET: {
    label: "Kapso — secret du webhook",
    usedFor: "Vérification de la signature des webhooks WhatsApp reçus de Kapso",
    env: (c) => c.kapso?.webhookSecret ?? "",
  },
};

/**
 * Test d'une clé fourni par un autre module (Kapso : il faut aussi le numéro
 * configuré dans WhatsApp → Automatisations). Branché au démarrage.
 */
export type SecretTester = (key: string) => Promise<TestResult>;

export const isSecretName = (name: unknown): name is SecretName => SECRET_NAMES.includes(name as SecretName);

export const CACHE_TTL_MS = 30_000;
const TEST_TIMEOUT_MS = 10_000;

export type SecretSource = "dashboard" | "environment" | null;

export interface IntegrationView {
  name: SecretName;
  label: string;
  usedFor: string;
  configured: boolean;
  source: SecretSource;
  /** 4 derniers caractères de la clé du dashboard (rien pour une variable d'environnement). */
  last4: string | null;
  updatedAt: string | null;
  updatedBy: string | null;
  /** Une variable d'environnement prendrait le relais si la clé du dashboard était supprimée. */
  environmentFallback: boolean;
  /** Clé enregistrée mais indéchiffrable (SESSION_SECRET ou SECRETS_ENCRYPTION_KEY changé) : à ressaisir. */
  unreadable: boolean;
}

export interface TestResult {
  ok: boolean;
  /** Statut HTTP du fournisseur (0 : pas de réponse). */
  status: number;
  message: string;
}

interface StoredSecret {
  /** Vide si indéchiffrable. */
  value: string;
  unreadable: boolean;
  last4: string | null;
  updatedAt: Date;
  updatedBy: string | null;
}

interface Row {
  name: string;
  value_enc: string;
  last4: string | null;
  updated_at: Date;
  updated_by: string | null;
}

type Json = Record<string, any>;

@Injectable()
export class SecretsService {
  private readonly logger = new Logger(SecretsService.name);
  private readonly key: Buffer;
  private cache: { rows: Map<SecretName, StoredSecret>; until: number } | null = null;
  private loading: Promise<Map<SecretName, StoredSecret>> | null = null;
  /** Incrémenté à chaque écriture : une lecture lancée avant ne remplit pas le cache. */
  private generation = 0;
  /** Avertissements « indéchiffrable » déjà émis (un par version de clé). */
  private readonly warned = new Set<string>();
  now = () => Date.now();
  private readonly testers = new Map<SecretName, SecretTester>();

  /** Le module concerné fournit le test de sa clé (sinon : appel générique de probe()). */
  registerTester(name: SecretName, fn: SecretTester) {
    this.testers.set(name, fn);
  }

  constructor(
    @Inject(CONFIG) private readonly config: Config,
    private readonly db: DbService,
  ) {
    this.key = deriveEncryptionKey(config.secrets?.encryptionKey ?? "", config.cookie.secret);
  }

  /** Clé effective : dashboard, sinon environnement, sinon "". */
  async get(name: SecretName): Promise<string> {
    let rows: Map<SecretName, StoredSecret>;
    try {
      rows = await this.rows();
    } catch (e) {
      // Base indisponible : dernières valeurs connues, sinon l'environnement.
      this.logger.warn(`lecture des clés impossible, repli : ${(e as Error).message}`);
      rows = this.cache?.rows ?? new Map();
    }
    return rows.get(name)?.value || this.envValue(name);
  }

  async list(): Promise<IntegrationView[]> {
    const rows = await this.rows();
    return SECRET_NAMES.map((name) => this.view(name, rows));
  }

  async describe(name: SecretName): Promise<IntegrationView> {
    return this.view(name, await this.rows());
  }

  /** Enregistre (chiffrée) une clé déjà validée par checkSecretValue. */
  async set(name: SecretName, value: string, updatedBy: string): Promise<IntegrationView> {
    const last4 = value.slice(-4);
    await this.db.query(
      `INSERT INTO app_secrets (name, value_enc, last4, updated_at, updated_by)
       VALUES ($1, $2, $3, now(), $4)
       ON CONFLICT (name) DO UPDATE SET value_enc = EXCLUDED.value_enc, last4 = EXCLUDED.last4,
         updated_at = EXCLUDED.updated_at, updated_by = EXCLUDED.updated_by`,
      [name, encryptSecret(this.key, name, value), last4, updatedBy],
    );
    this.invalidate();
    return this.describe(name);
  }

  /** Supprime la clé du dashboard (retour à la variable d'environnement). false : il n'y en avait pas. */
  async remove(name: SecretName): Promise<boolean> {
    const res = await this.db.query("DELETE FROM app_secrets WHERE name = $1", [name]);
    this.invalidate();
    return (res.rowCount ?? 0) > 0;
  }

  invalidate() {
    this.generation++;
    this.cache = null;
    this.loading = null;
  }

  /**
   * Vérifie une clé par l'appel le moins coûteux du fournisseur. `candidate` :
   * clé pas encore enregistrée ; sinon la clé effective. Ni la clé ni la
   * réponse du fournisseur ne sont renvoyées : seulement un statut et un
   * message rédigé ici.
   */
  async test(name: SecretName, candidate?: string): Promise<TestResult> {
    const key = candidate ?? (await this.get(name));
    const { label } = INTEGRATIONS[name];
    if (!key) return { ok: false, status: 0, message: `Aucune clé ${label} configurée à tester.` };
    const tester = this.testers.get(name);
    if (tester) return tester(key);
    if (name === "KAPSO_API_KEY" || name === "KAPSO_WEBHOOK_SECRET") {
      return { ok: true, status: 0, message: `${label} enregistrée (test indisponible : module WhatsApp non chargé).` };
    }
    let res: Response;
    try {
      const [url, init] = this.probe(name, key);
      res = await fetch(url, { ...init, dispatcher: llmDispatcher() });
    } catch (e) {
      if (isTimeoutError(e)) return { ok: false, status: 0, message: `${label} n'a pas répondu à temps (${TEST_TIMEOUT_MS / 1000} s).` };
      // Cause undici (code, adresse et famille tentées), jamais la clé.
      const { detail } = describeNetworkError(e, [key]);
      this.logger.warn(`test de la clé ${name} : ${label} injoignable — ${detail}`);
      return { ok: false, status: 0, message: `${label} injoignable depuis l'API : ${detail}.` };
    }
    const body = (await res.json().catch(() => ({}))) as Json;
    return interpretProbe(name, res.status, body);
  }

  /* ── Interne ──────────────────────────────────────────────────────────── */

  private envValue(name: SecretName): string {
    return (INTEGRATIONS[name].env(this.config) || "").trim();
  }

  private view(name: SecretName, rows: Map<SecretName, StoredSecret>): IntegrationView {
    const { label, usedFor } = INTEGRATIONS[name];
    const stored = rows.get(name);
    const env = !!this.envValue(name);
    const source: SecretSource = stored?.value ? "dashboard" : env ? "environment" : null;
    return {
      name,
      label,
      usedFor,
      configured: source !== null,
      source,
      last4: source === "dashboard" ? stored!.last4 : null,
      updatedAt: stored?.updatedAt.toISOString() ?? null,
      updatedBy: stored?.updatedBy ?? null,
      environmentFallback: env,
      unreadable: !!stored?.unreadable,
    };
  }

  private async rows(): Promise<Map<SecretName, StoredSecret>> {
    if (this.cache && this.cache.until > this.now()) return this.cache.rows;
    if (this.loading) return this.loading;
    const generation = this.generation;
    const loading = this.load().then((rows) => {
      if (generation === this.generation) this.cache = { rows, until: this.now() + CACHE_TTL_MS };
      return rows;
    });
    this.loading = loading;
    loading.finally(() => {
      if (this.loading === loading) this.loading = null;
    }).catch(() => {});
    return loading;
  }

  private async load(): Promise<Map<SecretName, StoredSecret>> {
    const { rows } = await this.db.query<Row>("SELECT name, value_enc, last4, updated_at, updated_by FROM app_secrets");
    const out = new Map<SecretName, StoredSecret>();
    for (const row of rows) {
      if (!isSecretName(row.name)) continue;
      let value = "";
      try {
        value = decryptSecret(this.key, row.name, row.value_enc);
      } catch {
        const tag = `${row.name}@${row.updated_at?.toISOString?.()}`;
        if (!this.warned.has(tag)) {
          this.warned.add(tag);
          // Jamais la valeur : seulement le nom et la cause probable.
          this.logger.warn(
            `clé ${row.name} indéchiffrable (SESSION_SECRET ou SECRETS_ENCRYPTION_KEY changé ?) : ignorée, à ressaisir dans Paramètres → Intégrations`,
          );
        }
      }
      out.set(row.name, {
        value,
        unreadable: !value,
        last4: row.last4,
        updatedAt: row.updated_at,
        updatedBy: row.updated_by,
      });
    }
    return out;
  }

  /**
   * Appel de vérification, le moins coûteux possible et sans clé dans l'URL :
   * - DeepSeek : GET /models (liste des modèles, gratuit) ;
   * - OpenRouter : GET /api/v1/key (informations sur la clé, gratuit) ;
   * - Google Places : Place Details de la fiche configurée avec le seul champ
   *   `id` (SKU « Place Details Essentials (IDs Only) », sans frais), ou à
   *   défaut Text Search avec `places.id` (« Text Search Essentials (IDs
   *   Only) », sans frais) — même API et mêmes restrictions que les avis.
   */
  private probe(name: SecretName, key: string): [string, RequestInit] {
    const signal = AbortSignal.timeout(TEST_TIMEOUT_MS);
    if (name === "DEEPSEEK_API_KEY") {
      return ["https://api.deepseek.com/models", { method: "GET", headers: { Authorization: `Bearer ${key}` }, signal }];
    }
    if (name === "OPENROUTER_API_KEY") {
      return ["https://openrouter.ai/api/v1/key", { method: "GET", headers: { Authorization: `Bearer ${key}` }, signal }];
    }
    const { placeId, query } = this.config.googlePlaces;
    const headers = { "Content-Type": "application/json", "X-Goog-Api-Key": key };
    if (placeId) {
      return [
        `https://places.googleapis.com/v1/places/${encodeURIComponent(placeId)}`,
        { method: "GET", headers: { ...headers, "X-Goog-FieldMask": "id" }, signal },
      ];
    }
    return [
      "https://places.googleapis.com/v1/places:searchText",
      {
        method: "POST",
        headers: { ...headers, "X-Goog-FieldMask": "places.id" },
        body: JSON.stringify({ textQuery: query || "Follow Me Travel Casablanca", pageSize: 1 }),
        signal,
      },
    ];
  }
}

/** Statut HTTP (+ code d'erreur Google) → message rédigé ici, jamais le corps brut du fournisseur. */
export function interpretProbe(name: SecretName, status: number, body: Json): TestResult {
  const { label } = INTEGRATIONS[name];
  const google = name === "GOOGLE_PLACES_API_KEY";
  const reasons: string[] = (Array.isArray(body?.error?.details) ? body.error.details : []).map((d: Json) => String(d?.reason ?? ""));
  const result = (ok: boolean, message: string): TestResult => ({ ok, status, message });

  if (status >= 200 && status < 300) return result(true, `Clé acceptée par ${label}.`);
  if (status === 401 || (google && (reasons.includes("API_KEY_INVALID") || reasons.includes("API_KEY_EXPIRED")))) {
    return result(false, `Clé refusée par ${label} : invalide, expirée ou révoquée.`);
  }
  if (status === 402) return result(false, `Clé reconnue par ${label}, mais crédit insuffisant.`);
  if (status === 403) {
    return result(
      false,
      google
        ? "Accès refusé par Google : activez « Places API (New) » pour cette clé et vérifiez ses restrictions (API, adresse IP)."
        : `Accès refusé par ${label} pour cette clé.`,
    );
  }
  if (status === 429) return result(false, `Limite de requêtes atteinte chez ${label} : réessayez plus tard.`);
  if (google && (status === 400 || status === 404)) {
    return result(false, "Google a refusé la requête de test : vérifiez la clé et GOOGLE_PLACE_ID.");
  }
  if (status >= 500) return result(false, `${label} est indisponible pour le moment (HTTP ${status}).`);
  return result(false, `Réponse inattendue de ${label} (HTTP ${status}).`);
}

import dns from "node:dns";
import net from "node:net";
import { HttpException, Logger } from "@nestjs/common";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AuditService } from "../src/audit/audit.service";
import { AiSettingsController } from "../src/ai/ai-settings.controller";
import {
  AiSettingsService,
  KNOWN_MODELS,
  MODELS_ERROR_TTL_MS,
  MODELS_TTL_MS,
  SETTINGS_TTL_MS,
  parseModels,
} from "../src/ai/ai-settings.service";
import { AiService, RETRY_DELAYS_MS } from "../src/ai/ai.service";
import { describeNetworkError } from "../src/common/net-error";
import { configureNetwork, initLlmDispatcher, llmDispatcher, readNetworkOptions, resetLlmDispatcher } from "../src/common/network";
import type { Config } from "../src/config";
import type { DbService } from "../src/db/db.service";
import type { SecretName, SecretsService } from "../src/secrets/secrets.service";
import { SecretsService as RealSecrets } from "../src/secrets/secrets.service";

const DS_KEY = "sk-deepseek-test-0123456789abcdef";
const OR_KEY = "sk-or-v1-test-0123456789abcdef";
const DS_URL = "https://api.deepseek.com/chat/completions";
const OR_URL = "https://openrouter.ai/api/v1/chat/completions";

/* ── Doublures ───────────────────────────────────────────────────────────── */

const config = (ai: Partial<Config["ai"]> = {}) =>
  ({
    cookie: { secret: "a".repeat(64) },
    secrets: { encryptionKey: "" },
    googlePlaces: { apiKey: "", placeId: "", query: "", cid: "" },
    ai: { deepseekApiKey: DS_KEY, openrouterApiKey: OR_KEY, translateModel: "", agentModel: "", pdfModel: "", pdfVisionModel: "", ...ai },
  }) as unknown as Config;

const secretsOf = (keys: { deepseek?: string; openrouter?: string }) =>
  ({
    get: async (name: SecretName) => (name === "DEEPSEEK_API_KEY" ? keys.deepseek ?? "" : name === "OPENROUTER_API_KEY" ? keys.openrouter ?? "" : ""),
  }) as unknown as SecretsService;

/** Table ai_settings en mémoire (mêmes requêtes qu'AiSettingsService). */
function fakeDb() {
  const table = new Map<string, { feature: string; value: unknown; updated_at: Date; updated_by: string | null }>();
  const query = vi.fn(async (sql: string, params: unknown[] = []) => {
    const verb = sql.trim().split(/\s+/)[0];
    if (verb === "SELECT") return { rows: [...table.values()], rowCount: table.size };
    if (verb === "INSERT") {
      const [feature, value, updated_by] = params as string[];
      table.set(feature, { feature, value: JSON.parse(value), updated_at: new Date("2026-11-13T10:00:00Z"), updated_by });
      return { rows: [], rowCount: 1 };
    }
    if (verb === "DELETE") return { rows: [], rowCount: table.delete(params[0] as string) ? 1 : 0 };
    throw new Error(`requête inattendue : ${sql}`);
  });
  return { db: { query } as unknown as DbService, table, query };
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const reply = (content: string) => json({ choices: [{ message: { content } }] });
const providerError = (status: number, message: string) => json({ error: { message, code: status } }, status);

/** Erreur de fetch telle qu'undici la produit (message générique, cause détaillée). */
const fetchFailed = (cause: object) => Object.assign(new TypeError("fetch failed"), { cause });
const connectTimeout = () =>
  fetchFailed(Object.assign(new Error("Connect Timeout Error (attempted address: api.deepseek.com:443, timeout: 15000ms)"), { code: "UND_ERR_CONNECT_TIMEOUT" }));
const happyEyeballs = () => {
  const agg = new AggregateError(
    [
      Object.assign(new Error("connect ETIMEDOUT 2606:4700::6812:1:443"), { code: "ETIMEDOUT", address: "2606:4700::6812:1", port: 443 }),
      Object.assign(new Error("connect ECONNRESET 104.18.27.90:443"), { code: "ECONNRESET", address: "104.18.27.90", port: 443 }),
    ],
    "",
  );
  return fetchFailed(Object.assign(agg, { code: "ETIMEDOUT" }));
};

type Step = Response | Error | ((url: string, init?: RequestInit) => Response | Promise<Response>);

/** fetch simulé : une file par URL (la dernière réponse se répète) ; une Error est levée. */
function routeFetch(routes: Record<string, Step[]>) {
  const seen: Record<string, number> = {};
  const fetch = vi.fn(async (url: string, init?: RequestInit) => {
    const queue = routes[url];
    if (!queue) throw new Error(`URL inattendue : ${url}`);
    const i = seen[url] = (seen[url] ?? -1) + 1;
    const next = queue[Math.min(i, queue.length - 1)];
    if (next instanceof Error) throw next;
    return typeof next === "function" ? next(url, init) : next.clone();
  });
  vi.stubGlobal("fetch", fetch);
  return fetch;
}
const urls = (fetch: ReturnType<typeof vi.fn>) => fetch.mock.calls.map((c) => c[0]);
const bodyOf = (fetch: ReturnType<typeof vi.fn>, i: number) => JSON.parse(String((fetch.mock.calls[i] as any)[1].body));

function setup(keys: { deepseek?: string; openrouter?: string } = { deepseek: DS_KEY, openrouter: OR_KEY }, ai?: Partial<Config["ai"]>) {
  const c = config(ai);
  const { db, table, query } = fakeDb();
  const settings = new AiSettingsService(c, db);
  const secrets = secretsOf(keys);
  const svc = new AiService(secrets, settings);
  // horloge virtuelle : les attentes avancent le temps sans le consommer
  let clock = 1_000_000;
  const sleeps: number[] = [];
  svc.now = () => clock;
  svc.sleep = async (ms: number) => {
    sleeps.push(ms);
    clock += ms;
  };
  const record = vi.fn(async (_entry: Record<string, unknown>) => {});
  const ctrl = new AiSettingsController(settings, svc, secrets, { record } as unknown as AuditService);
  return { svc, settings, ctrl, table, query, sleeps, record, advance: (ms: number) => (clock += ms) };
}

async function rejection(p: Promise<unknown>) {
  try {
    await p;
  } catch (e) {
    expect(e).toBeInstanceOf(HttpException);
    const err = e as HttpException;
    return { status: err.getStatus(), body: err.getResponse() as { message: string; type: string } };
  }
  throw new Error("la promesse aurait dû échouer");
}

const statusOf = async (fn: () => unknown) => {
  try {
    await fn();
  } catch (e) {
    if (e instanceof HttpException) return e.getStatus();
    throw e;
  }
  return 200;
};

const admin = { user: { id: "u-admin", email: "a@b.c", name: "Admin FMT", labels: ["admin"] } } as any;
const as = (labels: string[] | null) => ({ user: labels ? { id: "u", email: "x@y.z", name: "X", labels } : null }) as any;

const OR_MODELS = {
  data: [
    {
      id: "deepseek/deepseek-chat",
      name: "DeepSeek: DeepSeek V3",
      context_length: 163840,
      pricing: { prompt: "0.00000038", completion: "0.00000089" },
      architecture: { input_modalities: ["text"] },
    },
    {
      id: "qwen/qwen2.5-vl-72b-instruct",
      name: "Qwen2.5 VL 72B",
      context_length: 32000,
      pricing: { prompt: "0.0000007", completion: "0.0000007" },
      architecture: { input_modalities: ["text", "image"] },
    },
    { id: "google/gemma-4-31b-it:free", name: "Gemma 4 31B (free)", pricing: { prompt: "0", completion: "0" }, architecture: { modality: "text+image->text" } },
    { id: "meta/text-only", name: "Text only", architecture: { input_modalities: ["text"] } },
    { id: "<script>", name: "invalide" },
  ],
};
const DS_MODELS = { object: "list", data: [{ id: "deepseek-chat" }, { id: "deepseek-reasoner" }, { id: "deepseek-v4-flash" }] };

let logs: string[] = [];
beforeEach(() => {
  logs = [];
  for (const level of ["log", "warn", "error", "debug"] as const) {
    vi.spyOn(Logger.prototype, level).mockImplementation((msg: unknown) => void logs.push(String(msg)));
  }
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  resetLlmDispatcher();
});

/* ── Causes réseau ───────────────────────────────────────────────────────── */

describe("causes réseau (undici)", () => {
  it("code, explication, adresses et familles tentées ; jamais la clé", () => {
    const t = describeNetworkError(connectTimeout());
    expect(t.code).toBe("UND_ERR_CONNECT_TIMEOUT");
    expect(t.detail).toContain("UND_ERR_CONNECT_TIMEOUT : connexion TCP/TLS impossible");
    expect(t.detail).toContain("attempted address: api.deepseek.com:443");
    expect(t.transient).toBe(true);

    const he = describeNetworkError(happyEyeballs());
    expect(he.detail).toContain("[2606:4700::6812:1]:443 IPv6");
    expect(he.detail).toContain("104.18.27.90:443 IPv4 (ECONNRESET)");

    const dnsErr = describeNetworkError(fetchFailed(Object.assign(new Error("getaddrinfo ENOTFOUND api.deepseek.com"), { code: "ENOTFOUND", hostname: "api.deepseek.com" })));
    expect(dnsErr).toMatchObject({ code: "ENOTFOUND", transient: false });
    expect(dnsErr.detail).toContain("getaddrinfo ENOTFOUND api.deepseek.com");

    const leaky = describeNetworkError(fetchFailed(Object.assign(new Error(`socket closed, Bearer ${DS_KEY}`), { code: "UND_ERR_SOCKET" })), [DS_KEY]);
    expect(leaky.detail).not.toContain(DS_KEY);
    expect(describeNetworkError(new Error("boom")).detail).toBe("boom");
  });

  it("complete() : la cause apparaît dans le 502 et dans les logs (incident « fetch failed »)", async () => {
    routeFetch({ [DS_URL]: [connectTimeout()], [OR_URL]: [connectTimeout()] });
    const { svc } = setup();
    const err = await rejection(svc.seoAgent('{"pages":[]}'));
    expect(err.status).toBe(502);
    expect(err.body.message).toMatch(/^Agent SEO en erreur : erreur réseau \(UND_ERR_CONNECT_TIMEOUT : /);
    expect(err.body.message).toContain("api.deepseek.com:443");
    expect(err.body.message).toContain("repli deepseek/deepseek-chat (OpenRouter)");
    expect(logs.some((l) => l.includes("seo-agent deepseek/deepseek-chat") && l.includes("UND_ERR_CONNECT_TIMEOUT"))).toBe(true);
  });

  it("test d'une clé (SecretsService) : cause détaillée, sans la clé", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(happyEyeballs()));
    const db = { query: async () => ({ rows: [], rowCount: 0 }) } as unknown as DbService;
    const out = await new RealSecrets(config(), db).test("DEEPSEEK_API_KEY", DS_KEY);
    expect(out).toMatchObject({ ok: false, status: 0 });
    expect(out.message).toMatch(/^DeepSeek injoignable depuis l'API : ETIMEDOUT : /);
    expect(out.message).toContain("IPv6");
    expect(JSON.stringify([out, logs])).not.toContain(DS_KEY);
  });
});

/* ── Nouveaux essais ─────────────────────────────────────────────────────── */

describe("nouveaux essais", () => {
  it("erreur réseau passagère : 2 nouveaux essais (2 s puis 6 s), puis succès", async () => {
    const fetch = routeFetch({ [DS_URL]: [connectTimeout(), connectTimeout(), reply('{"en":{},"ar":{}}')] });
    const { svc, sleeps } = setup();
    const out = await svc.translate({ title: "Bonjour" });
    expect(out).toMatchObject({ model: "deepseek-v4-flash", provider: "deepseek" });
    expect(fetch).toHaveBeenCalledTimes(3);
    expect(sleeps).toEqual([...RETRY_DELAYS_MS]);
    expect(RETRY_DELAYS_MS).toEqual([2000, 6000]);
  });

  it("429 et 5xx : nouveaux essais ; au plus 3 appels au même modèle", async () => {
    const fetch = routeFetch({ [DS_URL]: [providerError(429, "Rate limit"), providerError(503, "Service Unavailable"), reply("ok")] });
    const { svc, sleeps } = setup({ deepseek: DS_KEY });
    expect((await svc.packageAgent([{ role: "user", content: "x" }])).content).toBe("ok");
    expect(fetch).toHaveBeenCalledTimes(3);
    expect(sleeps).toEqual([2000, 6000]);

    const always = routeFetch({ [DS_URL]: [providerError(500, "Internal")] });
    const s2 = setup({ deepseek: DS_KEY });
    expect((await rejection(s2.svc.packageAgent([{ role: "user", content: "x" }]))).status).toBe(502);
    expect(always).toHaveBeenCalledTimes(3);
  });

  it("4xx (hors 429) : aucun nouvel essai", async () => {
    for (const status of [400, 401, 402, 403, 422]) {
      const fetch = routeFetch({ [DS_URL]: [providerError(status, "refusé")] });
      const { svc, sleeps } = setup({ deepseek: DS_KEY });
      await rejection(svc.packageAgent([{ role: "user", content: "x" }]));
      // 400 : modèle inconnu → le modèle par défaut est le même, pas d'autre appel
      expect(fetch).toHaveBeenCalledTimes(1);
      expect(sleeps).toEqual([]);
    }
  });

  it("DNS introuvable (ENOTFOUND) : pas de nouvel essai inutile", async () => {
    const err = fetchFailed(Object.assign(new Error("getaddrinfo ENOTFOUND api.deepseek.com"), { code: "ENOTFOUND" }));
    const fetch = routeFetch({ [DS_URL]: [err] });
    const { svc, sleeps } = setup({ deepseek: DS_KEY });
    await rejection(svc.packageAgent([{ role: "user", content: "x" }]));
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(sleeps).toEqual([]);
  });

  it("délai global : pas de nouvel essai qui le dépasserait", async () => {
    const ctx = setup({ deepseek: DS_KEY });
    // chaque appel « dure » 60 s ; budget de la traduction : 120 s
    const fetch = routeFetch({ [DS_URL]: [() => { ctx.advance(60_000); throw connectTimeout(); }] });
    await rejection(ctx.svc.translate({ title: "Bonjour" }));
    expect(urls(fetch)).toEqual([DS_URL, DS_URL]); // 60 s + 2 s + 60 s = 122 s : plus de place pour un 3e essai
    expect(ctx.sleeps).toEqual([2000]);
  });
});

/* ── Repli entre fournisseurs ────────────────────────────────────────────── */

describe("repli entre fournisseurs", () => {
  it("DeepSeek injoignable → deepseek/deepseek-chat via OpenRouter ; modèle indiqué dans le résultat et les logs", async () => {
    const fetch = routeFetch({ [DS_URL]: [connectTimeout()], [OR_URL]: [reply('{"proposals":[]}')] });
    const { svc } = setup();
    const out = await svc.seoAgent('{"pages":[]}');
    expect(out).toEqual({ json: { proposals: [] }, model: "deepseek/deepseek-chat", provider: "openrouter" });
    expect(urls(fetch)).toEqual([DS_URL, DS_URL, DS_URL, OR_URL]);
    expect(bodyOf(fetch, 3)).toMatchObject({ model: "deepseek/deepseek-chat", max_tokens: 8000, temperature: 0.3, response_format: { type: "json_object" } });
    expect((fetch.mock.calls[3] as any)[1].headers.Authorization).toBe(`Bearer ${OR_KEY}`);
    expect(logs.some((l) => l.includes("repli vers openrouter/deepseek/deepseek-chat"))).toBe(true);
    expect(logs.some((l) => l.includes("seo-agent openrouter/deepseek/deepseek-chat OK"))).toBe(true);
  });

  it("5xx persistant → repli ; 4xx → pas de repli", async () => {
    const down = routeFetch({ [DS_URL]: [providerError(502, "Bad gateway")], [OR_URL]: [reply('{"en":{"a":1},"ar":{"a":2}}')] });
    const out = await setup().svc.translate({ title: "Bonjour" });
    expect(out).toMatchObject({ provider: "openrouter", model: "deepseek/deepseek-chat" });
    expect(urls(down).filter((u) => u === DS_URL)).toHaveLength(3);

    const credits = routeFetch({ [DS_URL]: [providerError(402, "Insufficient Balance")], [OR_URL]: [reply("{}")] });
    const err = await rejection(setup().svc.translate({ title: "Bonjour" }));
    expect(err.body.message).toContain("Insufficient Balance");
    expect(urls(credits)).not.toContain(OR_URL);
  });

  it("OpenRouter non configuré : pas de repli, erreur du fournisseur principal", async () => {
    const fetch = routeFetch({ [DS_URL]: [connectTimeout()] });
    const err = await rejection(setup({ deepseek: DS_KEY }).svc.seoAgent("{}"));
    expect(err.body.message).toContain("UND_ERR_CONNECT_TIMEOUT");
    expect(urls(fetch).every((u) => u === DS_URL)).toBe(true);
    expect(logs.some((l) => l.includes("repli openrouter/deepseek/deepseek-chat ignoré"))).toBe(true);
  });

  it("repli configuré dans le dashboard (ou désactivé)", async () => {
    const ctx = setup();
    routeFetch({ [DS_URL]: [connectTimeout()], [OR_URL]: [reply("salut")], "https://openrouter.ai/api/v1/models": [json(OR_MODELS)], "https://api.deepseek.com/models": [json(DS_MODELS)] });
    await ctx.ctrl.set(admin, "packageAgent", { provider: "deepseek", model: "deepseek-chat", fallback: { provider: "openrouter", model: "qwen/qwen2.5-vl-72b-instruct" } });
    expect(await ctx.svc.packageAgent([{ role: "user", content: "x" }])).toMatchObject({ model: "qwen/qwen2.5-vl-72b-instruct", provider: "openrouter" });

    await ctx.ctrl.set(admin, "packageAgent", { provider: "deepseek", model: "deepseek-chat", fallback: null });
    expect((await rejection(ctx.svc.packageAgent([{ role: "user", content: "x" }]))).status).toBe(502);
  });
});

/* ── Réglages : lecture, écriture, cache ─────────────────────────────────── */

describe("AiSettingsService", () => {
  it("valeurs par défaut du code, AI_*_MODEL en repli, dashboard prioritaire, retour aux défauts", async () => {
    const { settings } = setup(undefined, { agentModel: "deepseek-reasoner" });
    expect(await settings.effective("translate")).toMatchObject({
      provider: "deepseek",
      model: "deepseek-v4-flash",
      fallback: { provider: "openrouter", model: "deepseek/deepseek-chat" },
      maxTokens: 8192,
      temperature: 0.2,
      source: "default",
    });
    expect(await settings.effective("seoAgent")).toMatchObject({ model: "deepseek-reasoner", source: "environment" });
    expect(await settings.effective("pdfVision")).toMatchObject({ provider: "openrouter", model: "google/gemini-3-flash-preview", fallback: null, maxTokens: 32000 });

    await settings.set("seoAgent", { provider: "openrouter", model: "deepseek/deepseek-chat", maxTokens: 4000 }, "Admin");
    expect(await settings.effective("seoAgent")).toMatchObject({ provider: "openrouter", model: "deepseek/deepseek-chat", maxTokens: 4000, temperature: 0.3, source: "dashboard" });
    expect(await settings.reset("seoAgent")).toBe(true);
    expect(await settings.reset("seoAgent")).toBe(false);
    expect(await settings.effective("seoAgent")).toMatchObject({ model: "deepseek-reasoner", source: "environment" });
  });

  it("cache court : une lecture par TTL, invalidé à l'écriture", async () => {
    const { settings, query } = setup();
    const selects = () => query.mock.calls.filter((c) => String(c[0]).trim().startsWith("SELECT")).length;
    let now = 0;
    settings.now = () => now;
    await settings.effective("translate");
    await settings.effective("pdfText");
    expect(selects()).toBe(1);
    await settings.set("translate", { provider: "deepseek", model: "deepseek-chat" }, "Admin");
    expect((await settings.effective("translate")).model).toBe("deepseek-chat");
    expect(selects()).toBe(2);
    now += SETTINGS_TTL_MS + 1;
    await settings.effective("translate");
    expect(selects()).toBe(3);
  });

  it("le réglage sert aussitôt aux appels ; ligne invalide ignorée ; base indisponible → défauts", async () => {
    const ctx = setup();
    const fetch = routeFetch({ [OR_URL]: [reply('{"en":{},"ar":{}}')] });
    await ctx.settings.set("translate", { provider: "openrouter", model: "deepseek/deepseek-chat", temperature: 0 }, "Admin");
    expect(await ctx.svc.translate({ title: "Bonjour" })).toMatchObject({ provider: "openrouter", model: "deepseek/deepseek-chat" });
    expect(bodyOf(fetch, 0)).toMatchObject({ model: "deepseek/deepseek-chat", temperature: 0, max_tokens: 8192 });

    ctx.table.set("pdfText", { feature: "pdfText", value: { provider: "evil", model: "x" }, updated_at: new Date(), updated_by: null });
    ctx.settings.invalidate();
    expect((await ctx.settings.effective("pdfText")).source).toBe("default");

    const broken = new AiSettingsService(config(), { query: async () => { throw new Error("ECONNREFUSED"); } } as unknown as DbService);
    expect(await broken.effective("translate")).toMatchObject({ model: "deepseek-v4-flash", source: "default" });
  });
});

/* ── Liste des modèles ───────────────────────────────────────────────────── */

describe("liste des modèles", () => {
  it("parseModels : prix par million de tokens, vision, ids invalides écartés", () => {
    const list = parseModels("openrouter", OR_MODELS);
    expect(list.map((m) => m.id)).toEqual(["deepseek/deepseek-chat", "google/gemma-4-31b-it:free", "meta/text-only", "qwen/qwen2.5-vl-72b-instruct"]);
    expect(list[0]).toEqual({ id: "deepseek/deepseek-chat", name: "DeepSeek: DeepSeek V3", contextLength: 163840, pricing: { prompt: 0.38, completion: 0.89 }, vision: false });
    expect(list[1]).toMatchObject({ vision: true, pricing: { prompt: 0, completion: 0 } });
    expect(list[3].vision).toBe(true);
    expect(parseModels("deepseek", DS_MODELS)).toEqual(DS_MODELS.data.map((m) => ({ id: m.id, name: m.id, vision: false })));
  });

  it("cache 1 h ; échec : liste connue + message lisible, réessayé après 1 min", async () => {
    const { settings } = setup();
    let now = 0;
    settings.now = () => now;
    const fetch = routeFetch({ "https://api.deepseek.com/models": [json(DS_MODELS)] });
    expect((await settings.models("deepseek", DS_KEY)).error).toBeNull();
    await settings.models("deepseek", DS_KEY);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect((fetch.mock.calls[0] as any)[1].headers.Authorization).toBe(`Bearer ${DS_KEY}`);
    now += MODELS_TTL_MS + 1;
    await settings.models("deepseek", DS_KEY);
    expect(fetch).toHaveBeenCalledTimes(2);

    const failing = routeFetch({ "https://openrouter.ai/api/v1/models": [connectTimeout(), json(OR_MODELS)] });
    const err = await settings.models("openrouter", OR_KEY);
    expect(err.models).toEqual(KNOWN_MODELS.openrouter);
    expect(err.error).toMatch(/^Liste des modèles OpenRouter indisponible \(erreur réseau \(UND_ERR_CONNECT_TIMEOUT/);
    expect((failing.mock.calls[0] as any)[1].headers.Authorization).toBeUndefined(); // liste publique : pas de clé
    await settings.models("openrouter", OR_KEY);
    expect(failing).toHaveBeenCalledTimes(1);
    now += MODELS_ERROR_TTL_MS + 1;
    expect((await settings.models("openrouter", OR_KEY)).error).toBeNull();

    const s2 = setup().settings;
    routeFetch({ "https://api.deepseek.com/models": [json({ error: { message: `bad key ${DS_KEY}` } }, 401)] });
    const refused = await s2.models("deepseek", DS_KEY);
    expect(refused.error).toContain("clé refusée (HTTP 401)");
    expect(JSON.stringify(refused)).not.toContain(DS_KEY);
  });
});

/* ── Contrôleur ──────────────────────────────────────────────────────────── */

describe("AiSettingsController", () => {
  const catalog = () => ({
    "https://openrouter.ai/api/v1/models": [json(OR_MODELS)],
    "https://api.deepseek.com/models": [json(DS_MODELS)],
  });

  it("401 sans session, 403 pour tout compte non admin, sur chaque route ; rien d'écrit", async () => {
    const fetch = routeFetch(catalog());
    const { ctrl, table, record } = setup();
    const calls = (r: any) => [
      () => ctrl.list(r),
      () => ctrl.set(r, "translate", { provider: "deepseek", model: "deepseek-chat" }),
      () => ctrl.reset(r, "translate"),
      () => ctrl.test(r, "translate", {}),
      () => ctrl.set(r, "inconnue", {}),
    ];
    for (const fn of calls(as(null))) expect(await statusOf(fn)).toBe(401);
    for (const labels of [[], ["agent"], ["accounting"]]) for (const fn of calls(as(labels))) expect(await statusOf(fn)).toBe(403);
    expect(table.size).toBe(0);
    expect(record).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("GET : fonctions (effectif, défauts, source) et fournisseurs (configuré, modèles), sans clé", async () => {
    routeFetch(catalog());
    const { ctrl } = setup({ deepseek: DS_KEY });
    const out = await ctrl.list(admin);
    expect(out.features.map((f) => f.key)).toEqual(["translate", "packageAgent", "seoAgent", "socialAgent", "whatsappAgent", "pdfText", "pdfVision"]);
    expect(out.features[0]).toMatchObject({
      key: "translate",
      label: "Traduction EN/AR",
      provider: "deepseek",
      model: "deepseek-v4-flash",
      fallback: { provider: "openrouter", model: "deepseek/deepseek-chat" },
      defaults: { provider: "deepseek", model: "deepseek-v4-flash" },
      source: "default",
    });
    expect(out.features.find((f) => f.key === "pdfVision")).toMatchObject({ vision: true });
    expect(out.features.find((f) => f.key === "socialAgent")).toMatchObject({
      label: "Agent Réseaux",
      provider: "deepseek",
      model: "deepseek-chat",
      fallback: { provider: "openrouter", model: "deepseek/deepseek-chat" },
      vision: false,
    });
    expect(out.providers).toEqual([
      expect.objectContaining({ name: "deepseek", configured: true, modelsError: null }),
      expect.objectContaining({ name: "openrouter", configured: false, modelsError: null }),
    ]);
    expect(out.providers[1].models.find((m) => m.id === "deepseek/deepseek-chat")?.pricing).toEqual({ prompt: 0.38, completion: 0.89 });
    expect(JSON.stringify(out)).not.toMatch(/sk-/);
  });

  it("PUT : validation (fournisseur configuré, modèle connu, vision, repli, bornes)", async () => {
    routeFetch(catalog());
    const { ctrl, table } = setup({ deepseek: DS_KEY, openrouter: OR_KEY });
    const put = (feature: string, body: any) => statusOf(() => ctrl.set(admin, feature, body));
    expect(await put("inconnue", { provider: "deepseek", model: "deepseek-chat" })).toBe(404);
    expect(await put("translate", { provider: "openai", model: "gpt" })).toBe(400);
    expect(await put("translate", { provider: "deepseek", model: "pas un id !" })).toBe(400);
    expect(await put("translate", { provider: "deepseek", model: "deepseek-inexistant" })).toBe(400);
    expect(await put("pdfVision", { provider: "openrouter", model: "meta/text-only" })).toBe(400);
    expect(await put("pdfVision", { provider: "deepseek", model: "deepseek-chat" })).toBe(400);
    expect(await put("translate", { provider: "deepseek", model: "deepseek-chat", fallback: { provider: "deepseek", model: "deepseek-chat" } })).toBe(400);
    expect(await put("translate", { provider: "deepseek", model: "deepseek-chat", maxTokens: 1_000_000 })).toBe(400);
    expect(await put("translate", { provider: "deepseek", model: "deepseek-chat", temperature: 3 })).toBe(400);
    expect(table.size).toBe(0);

    const ok = await ctrl.set(admin, "pdfVision", { provider: "openrouter", model: "qwen/qwen2.5-vl-72b-instruct", maxTokens: 20000 });
    expect(ok).toMatchObject({ key: "pdfVision", model: "qwen/qwen2.5-vl-72b-instruct", maxTokens: 20000, source: "dashboard", updatedBy: "Admin FMT", warnings: [] });

    const noKey = setup({ deepseek: DS_KEY });
    routeFetch(catalog());
    const e = await rejection(noKey.ctrl.set(admin, "pdfText", { provider: "openrouter", model: "deepseek/deepseek-chat" }));
    expect(e.status).toBe(400);
    expect(e.body.message).toMatch(/Aucune clé OpenRouter configurée/);
  });

  it("PUT : liste indisponible → saisie libre acceptée avec avertissement ; journal d'audit", async () => {
    routeFetch({ "https://api.deepseek.com/models": [connectTimeout()], "https://openrouter.ai/api/v1/models": [connectTimeout()] });
    const { ctrl, record } = setup();
    const out = await ctrl.set(admin, "pdfVision", { provider: "openrouter", model: "vendor/new-vl-model", fallback: null });
    expect(out.warnings.join(" ")).toMatch(/indisponible.*sans vérification/);
    expect(out.warnings.join(" ")).toMatch(/images non confirmée/);
    expect(record).toHaveBeenCalledTimes(1);
    expect(record.mock.calls[0][0]).toMatchObject({
      collection: "ai_settings",
      documentId: "pdfVision",
      action: "update",
      changes: { model: ["openrouter/google/gemini-3-flash-preview", "openrouter/vendor/new-vl-model"] },
    });

    const reset = await ctrl.reset(admin, "pdfVision");
    expect(reset).toMatchObject({ model: "google/gemini-3-flash-preview", source: "default" });
    expect(record).toHaveBeenCalledTimes(2);
    expect(record.mock.calls[1][0]).toMatchObject({ action: "delete" });
    await ctrl.reset(admin, "pdfVision"); // déjà par défaut : pas d'audit
    expect(record).toHaveBeenCalledTimes(2);
  });

  it("test : vrai POST de complétion minimal, sans repli ni nouvel essai ; résultat court", async () => {
    const fetch = routeFetch({ [DS_URL]: [json({ choices: [{ message: { content: "" }, finish_reason: "length" }] })] });
    const { ctrl } = setup();
    const ok = await ctrl.test(admin, "seoAgent", {});
    expect(ok).toMatchObject({ ok: true, provider: "deepseek", model: "deepseek-chat", latencyMs: expect.any(Number) });
    expect(fetch.mock.calls[0][0]).toBe(DS_URL);
    expect((fetch.mock.calls[0] as any)[1].method).toBe("POST");
    expect(bodyOf(fetch, 0)).toMatchObject({ model: "deepseek-chat", max_tokens: 16, temperature: 0 });

    const vision = routeFetch({ [OR_URL]: [reply("OK")] });
    await ctrl.test(admin, "pdfVision", { provider: "openrouter", model: "google/gemma-4-31b-it:free" });
    const content = bodyOf(vision, 0).messages[0].content;
    expect(bodyOf(vision, 0).model).toBe("google/gemma-4-31b-it:free");
    expect(content[1].type).toBe("image_url");

    const down = routeFetch({ [DS_URL]: [happyEyeballs()] });
    const ko = await ctrl.test(admin, "translate", {});
    expect(down).toHaveBeenCalledTimes(1);
    expect(ko).toMatchObject({ ok: false, provider: "deepseek", model: "deepseek-v4-flash" });
    expect(ko.message).toMatch(/erreur réseau \(ETIMEDOUT/);
    expect(ko.message).toContain("IPv4");

    routeFetch({ [DS_URL]: [providerError(400, `${"x".repeat(2000)} ${DS_KEY}`)] });
    const long = await ctrl.test(admin, "translate", {});
    expect(long.message.length).toBeLessThan(320);
    expect(long.message).not.toContain(DS_KEY);

    expect(await statusOf(() => ctrl.test(admin, "translate", { provider: "openai", model: "x" }))).toBe(400);
    const noKey = await setup({ deepseek: DS_KEY }).ctrl.test(admin, "pdfText", {});
    expect(noKey).toMatchObject({ ok: false, message: "Aucune clé OpenRouter configurée." });
  });

  it("aucune clé dans les réponses ni dans les logs", async () => {
    routeFetch({
      ...catalog(),
      [DS_URL]: [fetchFailed(Object.assign(new Error(`reset with Bearer ${DS_KEY}`), { code: "ECONNRESET" }))],
      [OR_URL]: [providerError(401, `Invalid key ${OR_KEY}`)],
    });
    const { ctrl, svc, record } = setup();
    const outputs: unknown[] = [];
    outputs.push(await ctrl.list(admin));
    outputs.push(await ctrl.set(admin, "translate", { provider: "deepseek", model: "deepseek-chat" }));
    outputs.push(await ctrl.test(admin, "translate", {}));
    outputs.push(await ctrl.test(admin, "pdfText", {}));
    outputs.push((await rejection(svc.translate({ title: "Bonjour" }))).body);
    outputs.push(record.mock.calls);
    const everything = JSON.stringify([outputs, logs]);
    for (const key of [DS_KEY, OR_KEY]) {
      expect(everything).not.toContain(key);
      expect(everything).not.toContain(key.slice(0, -4));
    }
  });
});

/* ── Réseau sortant ──────────────────────────────────────────────────────── */

describe("réseau sortant (main.ts)", () => {
  it("variables d'environnement et valeurs par défaut", () => {
    expect(readNetworkOptions({})).toEqual({
      dnsResultOrder: "ipv4first",
      autoSelectFamily: true,
      autoSelectFamilyAttemptTimeoutMs: 500,
      connectTimeoutMs: 15000,
      keepAliveMs: 4000,
    });
    expect(
      readNetworkOptions({ NET_DNS_RESULT_ORDER: "verbatim", NET_AUTO_SELECT_FAMILY: "false", NET_AUTO_SELECT_FAMILY_TIMEOUT_MS: "1000", AI_CONNECT_TIMEOUT_MS: "999999", AI_KEEPALIVE_MS: "abc" }),
    ).toEqual({ dnsResultOrder: "verbatim", autoSelectFamily: false, autoSelectFamilyAttemptTimeoutMs: 1000, connectTimeoutMs: 60000, keepAliveMs: 4000 });
  });

  it("configureNetwork : IPv4 d'abord et auto-sélection de famille ; dispatcher undici dédié, transmis à fetch", async () => {
    const before = { order: dns.getDefaultResultOrder(), auto: net.getDefaultAutoSelectFamily() };
    try {
      configureNetwork(readNetworkOptions({}));
      expect(dns.getDefaultResultOrder()).toBe("ipv4first");
      expect(net.getDefaultAutoSelectFamily()).toBe(true);
    } finally {
      dns.setDefaultResultOrder(before.order as "ipv4first");
      net.setDefaultAutoSelectFamily(before.auto);
    }

    const line = await initLlmDispatcher(readNetworkOptions({}));
    expect(line).toMatch(/connectTimeout 15000 ms/);
    const dispatcher = llmDispatcher() as unknown as { dispatch: unknown; constructor: { name: string } };
    expect(typeof dispatcher.dispatch).toBe("function");
    expect(dispatcher.constructor.name).toBe("Agent");

    const fetch = routeFetch({ [DS_URL]: [reply("ok")] });
    await setup({ deepseek: DS_KEY }).svc.packageAgent([{ role: "user", content: "x" }]);
    expect((fetch.mock.calls[0] as any)[1].dispatcher).toBe(dispatcher);
  });
});

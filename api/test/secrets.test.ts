import { HttpException, Logger } from "@nestjs/common";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AuditService } from "../src/audit/audit.service";
import { requireClientHeader } from "../src/auth/session.middleware";
import type { Config } from "../src/config";
import type { DbService } from "../src/db/db.service";
import { IntegrationsController } from "../src/secrets/integrations.controller";
import { checkSecretValue, decryptSecret, deriveEncryptionKey, encryptSecret } from "../src/secrets/secrets.crypto";
import { CACHE_TTL_MS, SecretsService, interpretProbe } from "../src/secrets/secrets.service";

const SESSION_SECRET = "a".repeat(64);
const ENV_DS = "sk-env-deepseek-0000000000000000";
const DASH_DS = "sk-dash-deepseek-1111111111abcd";
const OR_KEY = "sk-or-v1-candidate-22222222222wxyz";
const GOOGLE_KEY = "AIzaSyTest-google-places-key-0000gk12";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const config = (over: { encryptionKey?: string; sessionSecret?: string; envDs?: string; placeId?: string } = {}) =>
  ({
    cookie: { secret: over.sessionSecret ?? SESSION_SECRET },
    secrets: { encryptionKey: over.encryptionKey ?? "" },
    ai: { deepseekApiKey: over.envDs ?? ENV_DS, openrouterApiKey: "" },
    googlePlaces: { apiKey: "", placeId: over.placeId ?? "ChIJagency", query: "Follow Me Travel Casablanca", cid: "" },
  }) as unknown as Config;

interface FakeRow { name: string; value_enc: string; last4: string | null; updated_at: Date; updated_by: string | null }

/** Table app_secrets en mémoire (mêmes requêtes que SecretsService). */
function fakeDb(table = new Map<string, FakeRow>()) {
  const query = vi.fn(async (sql: string, params: unknown[] = []) => {
    const verb = sql.trim().split(/\s+/)[0];
    if (verb === "SELECT") return { rows: [...table.values()], rowCount: table.size };
    if (verb === "INSERT") {
      const [name, value_enc, last4, updated_by] = params as string[];
      table.set(name, { name, value_enc, last4, updated_at: new Date("2026-11-13T10:00:00Z"), updated_by });
      return { rows: [], rowCount: 1 };
    }
    if (verb === "DELETE") return { rows: [], rowCount: table.delete(params[0] as string) ? 1 : 0 };
    throw new Error(`requête inattendue : ${sql}`);
  });
  return { db: { query } as unknown as DbService, table, query };
}

const selects = (query: ReturnType<typeof vi.fn>) => query.mock.calls.filter((c) => String(c[0]).trim().startsWith("SELECT")).length;

/* ── Chiffrement ─────────────────────────────────────────────────────────── */

describe("chiffrement des secrets (AES-256-GCM)", () => {
  const key = deriveEncryptionKey("", SESSION_SECRET);

  it("aller-retour, IV aléatoire, rien en clair", () => {
    const a = encryptSecret(key, "DEEPSEEK_API_KEY", DASH_DS);
    const b = encryptSecret(key, "DEEPSEEK_API_KEY", DASH_DS);
    expect(a).not.toBe(b);
    expect(a).not.toContain(DASH_DS);
    expect(a.split(":")[0]).toBe("v1");
    expect(decryptSecret(key, "DEEPSEEK_API_KEY", a)).toBe(DASH_DS);
  });

  it("rejette un chiffré ou un tag altéré, un autre nom (AAD), une autre clé, un tag tronqué", () => {
    const payload = encryptSecret(key, "DEEPSEEK_API_KEY", DASH_DS);
    const [v, iv, tag, data] = payload.split(":");
    const flip = (b64: string) => {
      const buf = Buffer.from(b64, "base64");
      buf[0] ^= 1;
      return buf.toString("base64");
    };
    expect(() => decryptSecret(key, "DEEPSEEK_API_KEY", [v, iv, tag, flip(data)].join(":"))).toThrow();
    expect(() => decryptSecret(key, "DEEPSEEK_API_KEY", [v, iv, flip(tag), data].join(":"))).toThrow();
    expect(() => decryptSecret(key, "DEEPSEEK_API_KEY", [v, flip(iv), tag, data].join(":"))).toThrow();
    expect(() => decryptSecret(key, "OPENROUTER_API_KEY", payload)).toThrow();
    expect(() => decryptSecret(deriveEncryptionKey("", "autre-secret"), "DEEPSEEK_API_KEY", payload)).toThrow();
    const shortTag = Buffer.from(tag, "base64").subarray(0, 8).toString("base64");
    expect(() => decryptSecret(key, "DEEPSEEK_API_KEY", [v, iv, shortTag, data].join(":"))).toThrow();
    expect(() => decryptSecret(key, "DEEPSEEK_API_KEY", "n'importe quoi")).toThrow();
  });

  it("clé : SECRETS_ENCRYPTION_KEY (hex ou base64) sinon HKDF de SESSION_SECRET ; mal formée → erreur", () => {
    const hex = "0123456789abcdef".repeat(4);
    expect(deriveEncryptionKey(hex, SESSION_SECRET).toString("hex")).toBe(hex);
    expect(deriveEncryptionKey(Buffer.from(hex, "hex").toString("base64"), SESSION_SECRET).toString("hex")).toBe(hex);
    expect(() => deriveEncryptionKey("trop-courte", SESSION_SECRET)).toThrow(/SECRETS_ENCRYPTION_KEY/);

    const derived = deriveEncryptionKey("", SESSION_SECRET);
    expect(derived).toHaveLength(32);
    expect(deriveEncryptionKey("", SESSION_SECRET).equals(derived)).toBe(true);
    expect(deriveEncryptionKey("", "autre").equals(derived)).toBe(false);
    // libellé dédié : la clé dérivée n'est pas SESSION_SECRET lui-même
    expect(derived.toString("hex")).not.toBe(SESSION_SECRET);
  });

  it("validation de la saisie, sans jamais recopier la valeur", () => {
    expect(checkSecretValue(`  ${DASH_DS}\n`)).toEqual({ value: DASH_DS });
    for (const bad of [undefined, 42, "", "   ", "court", "x".repeat(257), "sk-abc def-0123456789012345", "sk-abc\ndef-0123456789012345", "sk-é-01234567890123456789"]) {
      const out = checkSecretValue(bad);
      expect(out).toHaveProperty("error");
      if (typeof bad === "string" && bad.trim()) expect(JSON.stringify(out)).not.toContain(bad.trim());
    }
  });
});

/* ── SecretsService ──────────────────────────────────────────────────────── */

describe("SecretsService", () => {
  it("priorité dashboard > environnement > vide, et retour à l'environnement après suppression", async () => {
    const { db, table } = fakeDb();
    const svc = new SecretsService(config(), db);

    expect(await svc.get("DEEPSEEK_API_KEY")).toBe(ENV_DS);
    expect(await svc.get("OPENROUTER_API_KEY")).toBe("");
    expect((await svc.describe("DEEPSEEK_API_KEY")).source).toBe("environment");
    expect((await svc.describe("OPENROUTER_API_KEY")).source).toBeNull();

    const view = await svc.set("DEEPSEEK_API_KEY", DASH_DS, "Admin");
    expect(view).toMatchObject({ source: "dashboard", configured: true, last4: "abcd", updatedBy: "Admin", environmentFallback: true });
    expect(await svc.get("DEEPSEEK_API_KEY")).toBe(DASH_DS);
    // stockée chiffrée, jamais en clair
    const row = table.get("DEEPSEEK_API_KEY")!;
    expect(row.value_enc).not.toContain(DASH_DS);
    expect(row.last4).toBe("abcd");

    expect(await svc.remove("DEEPSEEK_API_KEY")).toBe(true);
    expect(await svc.get("DEEPSEEK_API_KEY")).toBe(ENV_DS);
    expect(await svc.remove("DEEPSEEK_API_KEY")).toBe(false);
  });

  it("cache mémoire : une lecture par TTL, invalidé à chaque écriture", async () => {
    const { db, query } = fakeDb();
    const svc = new SecretsService(config(), db);
    let now = 1_000_000;
    svc.now = () => now;

    await svc.get("DEEPSEEK_API_KEY");
    await svc.get("OPENROUTER_API_KEY");
    await svc.list();
    expect(selects(query)).toBe(1);

    await svc.set("OPENROUTER_API_KEY", OR_KEY, "Admin");
    expect(await svc.get("OPENROUTER_API_KEY")).toBe(OR_KEY);
    expect(selects(query)).toBe(2);

    // écriture faite par un autre pod : visible après le TTL, sans redémarrage
    const other = new SecretsService(config(), db);
    await other.set("DEEPSEEK_API_KEY", DASH_DS, "Admin");
    expect(await svc.get("DEEPSEEK_API_KEY")).toBe(ENV_DS);
    now += CACHE_TTL_MS + 1;
    expect(await svc.get("DEEPSEEK_API_KEY")).toBe(DASH_DS);
  });

  it("lecture lancée avant une écriture : ne remet pas l'ancienne valeur en cache", async () => {
    const { db, query } = fakeDb();
    const svc = new SecretsService(config(), db);
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const original = query.getMockImplementation()!;
    query.mockImplementationOnce(async (sql: string, params?: unknown[]) => {
      await gate;
      return original(sql, params);
    });
    const slow = svc.get("DEEPSEEK_API_KEY"); // SELECT bloqué (table vide)
    await svc.set("DEEPSEEK_API_KEY", DASH_DS, "Admin");
    release();
    await slow;
    expect(await svc.get("DEEPSEEK_API_KEY")).toBe(DASH_DS);
  });

  it("valeur indéchiffrable (SESSION_SECRET changé) : absente, repli environnement, avertissement sans valeur", async () => {
    const { db, table } = fakeDb();
    await new SecretsService(config({ sessionSecret: "ancien-secret" }), db).set("DEEPSEEK_API_KEY", DASH_DS, "Admin");
    const warn = vi.spyOn(Logger.prototype, "warn").mockImplementation(() => {});

    const svc = new SecretsService(config(), db);
    expect(await svc.get("DEEPSEEK_API_KEY")).toBe(ENV_DS);
    expect(await svc.describe("DEEPSEEK_API_KEY")).toMatchObject({ source: "environment", unreadable: true, last4: null });
    expect(warn).toHaveBeenCalled();
    const logged = JSON.stringify(warn.mock.calls);
    expect(logged).toContain("DEEPSEEK_API_KEY");
    expect(logged).not.toContain(DASH_DS);
    expect(logged).not.toContain(table.get("DEEPSEEK_API_KEY")!.value_enc);
  });

  it("base indisponible : repli sur l'environnement pour les fonctions", async () => {
    const db = { query: vi.fn().mockRejectedValue(new Error("connexion refusée")) } as unknown as DbService;
    vi.spyOn(Logger.prototype, "warn").mockImplementation(() => {});
    expect(await new SecretsService(config(), db).get("DEEPSEEK_API_KEY")).toBe(ENV_DS);
  });

  it("SECRETS_ENCRYPTION_KEY mal formée : le démarrage échoue", () => {
    expect(() => new SecretsService(config({ encryptionKey: "pas-une-cle" }), fakeDb().db)).toThrow(/SECRETS_ENCRYPTION_KEY/);
  });
});

/* ── Test d'une clé (fetch simulé) ───────────────────────────────────────── */

describe("SecretsService.test", () => {
  const stub = (status: number, body: unknown) => {
    const fetch = vi.fn(async (_url: string, _init?: RequestInit) => new Response(JSON.stringify(body), { status }));
    vi.stubGlobal("fetch", fetch);
    return fetch;
  };
  const init = (fetch: ReturnType<typeof vi.fn>) => (fetch.mock.calls[0] as any)[1] as RequestInit & { headers: Record<string, string> };

  it("DeepSeek : GET /models avec la clé candidate, réponse sans clé ni corps du fournisseur", async () => {
    const fetch = stub(200, { data: [{ id: "deepseek-chat" }], raw: "CORPS-BRUT-FOURNISSEUR" });
    const out = await new SecretsService(config(), fakeDb().db).test("DEEPSEEK_API_KEY", DASH_DS);
    expect(out).toEqual({ ok: true, status: 200, message: expect.any(String) });
    expect(fetch.mock.calls[0][0]).toBe("https://api.deepseek.com/models");
    expect(init(fetch)).toMatchObject({ method: "GET", headers: { Authorization: `Bearer ${DASH_DS}` } });
    expect(JSON.stringify(out)).not.toMatch(/sk-|CORPS-BRUT|deepseek-chat/);
  });

  it("sans candidate : teste la clé effective ; 401 → refusée", async () => {
    const fetch = stub(401, { error: { message: `Authentication Fails, Your api key: ${ENV_DS} is invalid` } });
    const out = await new SecretsService(config(), fakeDb().db).test("DEEPSEEK_API_KEY");
    expect(init(fetch).headers.Authorization).toBe(`Bearer ${ENV_DS}`);
    expect(out).toMatchObject({ ok: false, status: 401 });
    expect(JSON.stringify(out)).not.toContain(ENV_DS);
  });

  it("OpenRouter : GET /api/v1/key", async () => {
    const fetch = stub(200, { data: { label: "sk-or-v1-abc...", usage: 1 } });
    const out = await new SecretsService(config(), fakeDb().db).test("OPENROUTER_API_KEY", OR_KEY);
    expect(fetch.mock.calls[0][0]).toBe("https://openrouter.ai/api/v1/key");
    expect(init(fetch).headers.Authorization).toBe(`Bearer ${OR_KEY}`);
    expect(out.ok).toBe(true);
    expect(JSON.stringify(out)).not.toContain("sk-or");
  });

  it("Google Places : Place Details de la fiche, champ id seul, clé en en-tête (jamais dans l'URL)", async () => {
    const fetch = stub(200, { id: "ChIJagency" });
    const out = await new SecretsService(config(), fakeDb().db).test("GOOGLE_PLACES_API_KEY", GOOGLE_KEY);
    expect(out.ok).toBe(true);
    const url = String(fetch.mock.calls[0][0]);
    expect(url).toBe("https://places.googleapis.com/v1/places/ChIJagency");
    expect(url).not.toContain(GOOGLE_KEY);
    expect(init(fetch).headers).toMatchObject({ "X-Goog-Api-Key": GOOGLE_KEY, "X-Goog-FieldMask": "id" });
  });

  it("Google Places sans GOOGLE_PLACE_ID : Text Search, champ places.id seul", async () => {
    const fetch = stub(200, { places: [{ id: "ChIJx" }] });
    await new SecretsService(config({ placeId: "" }), fakeDb().db).test("GOOGLE_PLACES_API_KEY", GOOGLE_KEY);
    expect(fetch.mock.calls[0][0]).toBe("https://places.googleapis.com/v1/places:searchText");
    expect(init(fetch)).toMatchObject({ method: "POST", headers: { "X-Goog-FieldMask": "places.id" } });
  });

  it("erreurs : clé Google invalide, réseau, aucune clé", async () => {
    stub(400, { error: { status: "INVALID_ARGUMENT", message: "API key not valid.", details: [{ reason: "API_KEY_INVALID" }] } });
    const google = await new SecretsService(config(), fakeDb().db).test("GOOGLE_PLACES_API_KEY", GOOGLE_KEY);
    expect(google).toMatchObject({ ok: false, status: 400 });
    expect(google.message).toMatch(/refusée/);
    expect(google.message).not.toContain("API key not valid");

    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError(`fetch failed ${DASH_DS}`)));
    const net = await new SecretsService(config(), fakeDb().db).test("DEEPSEEK_API_KEY", DASH_DS);
    expect(net).toMatchObject({ ok: false, status: 0 });
    expect(net.message).not.toContain(DASH_DS);

    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    expect(await new SecretsService(config(), fakeDb().db).test("OPENROUTER_API_KEY")).toMatchObject({ ok: false, status: 0 });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("interpretProbe : messages rédigés pour chaque statut", () => {
    expect(interpretProbe("OPENROUTER_API_KEY", 402, {}).ok).toBe(false);
    expect(interpretProbe("GOOGLE_PLACES_API_KEY", 403, {}).message).toMatch(/Places API \(New\)/);
    expect(interpretProbe("DEEPSEEK_API_KEY", 429, {}).message).toMatch(/Limite/);
    expect(interpretProbe("DEEPSEEK_API_KEY", 503, {}).message).toMatch(/indisponible/);
  });
});

/* ── Contrôleur ──────────────────────────────────────────────────────────── */

describe("IntegrationsController", () => {
  const user = (labels: string[]) => ({ id: `u-${labels.join("-") || "client"}`, email: "a@b.c", name: "Admin FMT", labels }) as any;
  const req = (labels: string[] | null) => ({ user: labels ? user(labels) : null }) as any;
  const setup = () => {
    const { db, table } = fakeDb();
    const secrets = new SecretsService(config(), db);
    const record = vi.fn(async (_entry: Record<string, unknown>) => {});
    const ctrl = new IntegrationsController(secrets, { record } as unknown as AuditService);
    return { ctrl, secrets, record, table };
  };
  const statusOf = async (fn: () => unknown) => {
    try {
      await fn();
    } catch (e) {
      expect(e).toBeInstanceOf(HttpException);
      return (e as HttpException).getStatus();
    }
    return 200;
  };

  it("401 sans session, 403 pour tout compte non admin, sur chaque route", async () => {
    const { ctrl, record, table } = setup();
    const calls = (r: any) => [
      () => ctrl.list(r),
      () => ctrl.set(r, "DEEPSEEK_API_KEY", { value: DASH_DS }),
      () => ctrl.remove(r, "DEEPSEEK_API_KEY"),
      () => ctrl.test(r, "DEEPSEEK_API_KEY", { value: DASH_DS }),
      () => ctrl.set(r, "INCONNUE", { value: DASH_DS }),
    ];
    for (const fn of calls(req(null))) expect(await statusOf(fn)).toBe(401);
    for (const labels of [[], ["agent"], ["accounting"], ["agent", "accounting"]]) {
      for (const fn of calls(req(labels))) expect(await statusOf(fn)).toBe(403);
    }
    expect(table.size).toBe(0);
    expect(record).not.toHaveBeenCalled();
  });

  it("admin : nom hors liste blanche → 404, valeur mal formée → 400", async () => {
    const { ctrl } = setup();
    expect(await statusOf(() => ctrl.set(req(["admin"]), "SESSION_SECRET", { value: DASH_DS }))).toBe(404);
    expect(await statusOf(() => ctrl.test(req(["admin"]), "SMTP_URL", {}))).toBe(404);
    expect(await statusOf(() => ctrl.set(req(["admin"]), "DEEPSEEK_API_KEY", { value: "sk-a b-0123456789012345678" }))).toBe(400);
    expect(await statusOf(() => ctrl.set(req(["admin"]), "DEEPSEEK_API_KEY", {}))).toBe(400);
  });

  it("aucune réponse ni entrée d'audit ne contient la valeur (au plus ses 4 derniers caractères)", async () => {
    const { ctrl, record } = setup();
    const admin = req(["admin"]);
    stubOk();

    const put = await ctrl.set(admin, "DEEPSEEK_API_KEY", { value: `  ${DASH_DS} ` });
    expect(put).toMatchObject({ name: "DEEPSEEK_API_KEY", source: "dashboard", last4: "abcd", updatedBy: "Admin FMT" });
    const list = await ctrl.list(admin);
    expect(list.integrations.map((i) => i.name)).toEqual(["DEEPSEEK_API_KEY", "OPENROUTER_API_KEY", "GOOGLE_PLACES_API_KEY", "KAPSO_API_KEY", "KAPSO_WEBHOOK_SECRET"]);
    const tested = await ctrl.test(admin, "OPENROUTER_API_KEY", { value: OR_KEY });
    const del = await ctrl.remove(admin, "DEEPSEEK_API_KEY");
    expect(del).toMatchObject({ source: "environment", last4: null });

    const everything = JSON.stringify([put, list, tested, del, record.mock.calls]);
    for (const secret of [DASH_DS, ENV_DS, OR_KEY]) {
      expect(everything).not.toContain(secret);
      expect(everything).not.toContain(secret.slice(0, -4));
    }

    expect(record).toHaveBeenCalledTimes(2);
    expect(record.mock.calls[0][0]).toMatchObject({ collection: "integrations", documentId: "DEEPSEEK_API_KEY", action: "update", message: "Clé DeepSeek modifiée (…abcd)" });
    expect(record.mock.calls[1][0]).toMatchObject({ action: "delete" });
    expect((record.mock.calls[1][0] as any).message).toMatch(/variable d'environnement/);
  });

  it("test avec { value } : la clé candidate n'est pas enregistrée", async () => {
    const { ctrl, table } = setup();
    const fetch = stubOk();
    expect(await ctrl.test(req(["admin"]), "OPENROUTER_API_KEY", { value: OR_KEY })).toMatchObject({ ok: true });
    expect((fetch.mock.calls[0] as any)[1].headers.Authorization).toBe(`Bearer ${OR_KEY}`);
    expect(table.size).toBe(0);
  });

  it("suppression sans clé du dashboard : pas d'entrée d'audit", async () => {
    const { ctrl, record } = setup();
    expect(await ctrl.remove(req(["admin"]), "GOOGLE_PLACES_API_KEY")).toMatchObject({ source: null, configured: false });
    expect(record).not.toHaveBeenCalled();
  });

  function stubOk() {
    const fetch = vi.fn(async () => new Response("{}", { status: 200 }));
    vi.stubGlobal("fetch", fetch);
    return fetch;
  }
});

describe("anti-CSRF des écritures", () => {
  it("PUT, DELETE et POST sans X-Fmt-Client → 403 ; GET passe", () => {
    for (const method of ["PUT", "DELETE", "POST"]) {
      const res = { status: vi.fn().mockReturnThis(), json: vi.fn() };
      const next = vi.fn();
      requireClientHeader({ method, get: () => undefined } as any, res as any, next);
      expect(res.status).toHaveBeenCalledWith(403);
      expect(next).not.toHaveBeenCalled();
    }
    const next = vi.fn();
    requireClientHeader({ method: "GET", get: () => undefined } as any, {} as any, next);
    expect(next).toHaveBeenCalled();
  });
});

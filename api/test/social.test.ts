import { HttpException } from "@nestjs/common";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Caller } from "../src/collections/policies";
import type { Config } from "../src/config";
import { decryptSecret, deriveEncryptionKey } from "../src/secrets/secrets.crypto";
import { GraphError, MetaGraphClient, toGraphError } from "../src/social/meta.graph";
import {
  MAX_ATTEMPTS, RETRY_DELAYS_MS, aggregateStatus, canTransition, captionWithLink, checkExternalUrl, deriveSocialKey, mediaIdOf,
  normalizeLinkUrl, retryDelay, sanitizePlan, scrub, shortCode, signState, verifyState, withUtm, defaultPlans, campaignCode,
} from "../src/social/social.core";
import { SocialController } from "../src/social/social.controller";
import { CLAIM_SQL, INTERRUPTED_MESSAGE, STALE_PUBLISHING_MS, SocialPublisher, schedulerEnabled } from "../src/social/social.publisher";
import { SocialService } from "../src/social/social.service";

const SESSION_SECRET = "s".repeat(64);
const SITE = "https://www.followmetravel.ma";
const S3 = "https://s3.test/followmetravel";
const APP_SECRET = "0123456789abcdef0123456789abcdef";
const USER_TOKEN = "EAAuserTOKEN1234567890abcdefghij";
const PAGE_TOKEN = "EAApageTOKEN1234567890abcdefghij";
const T0 = Date.parse("2026-11-13T10:00:00Z");
const MIN = 60_000;

const config = {
  cookie: { secret: SESSION_SECRET },
  secrets: { encryptionKey: "" },
  seo: { siteUrl: SITE, indexNow: false },
  apiPublicUrl: "https://api.test",
  frontOrigins: ["https://followmetravel.ma", "https://www.followmetravel.ma", "http://localhost:5173"],
  s3: { publicUrl: S3 },
} as unknown as Config;

const admin: Caller = { id: "admin1", name: "Admin", roles: ["admin"], isAdmin: true, isStaff: true };
const agent: Caller = { id: "agent1", name: "Agent", roles: ["agent"], isAdmin: false, isStaff: true };

afterEach(() => {
  vi.restoreAllMocks();
});

/* ── Base en mémoire (requêtes de social.sql.ts + verrou + stats) ───────── */

type Row = Record<string, any>;
const UNIQUE: Record<string, string[][]> = {
  social_settings: [["name"]],
  social_links: [["code"], ["post_id", "network"]],
  social_accounts: [["id"], ["network", "external_id"]],
  social_posts: [["id"], ["campaign"]],
  social_post_targets: [["id"], ["post_id", "network"]],
};
const DEFAULTS: Record<string, Row> = {
  social_posts: { approved_by: null, approved_at: null, rejection_reason: null },
  social_post_targets: { next_attempt_at: null, locked_at: null, external_post_id: null, external_url: null, published_at: null, last_error: null },
};
const norm = (v: unknown) => (v instanceof Date ? v.getTime() : v);
const copy = (r: Row) => ({ ...r, ...(Array.isArray(r.media) ? { media: [...r.media] } : {}) });

class FakeDb {
  tables = new Map<string, Row[]>();
  canned: Record<string, Row[]> = {};
  sql: string[] = [];
  seq = 0;

  t(name: string) {
    if (!this.tables.has(name)) this.tables.set(name, []);
    return this.tables.get(name)!;
  }

  async transaction<T>(fn: (client: FakeDb) => Promise<T>) {
    return fn(this);
  }

  async query(sql: string, params: any[] = []) {
    this.sql.push(sql);
    const rows = this.exec(sql.trim(), params);
    return { rows, rowCount: rows.length };
  }

  private value(token: string, params: any[]) {
    const m = /^\$(\d+)(::jsonb)?$/.exec(token.trim());
    if (!m) throw new Error(`valeur non simulée : ${token}`);
    const v = params[Number(m[1]) - 1];
    return m[2] ? JSON.parse(v) : v;
  }

  private where(clause: string | undefined, params: any[]): (r: Row) => boolean {
    if (!clause) return () => true;
    const tests = clause.split(" AND ").map((c) => {
      let m = /^(\w+) IS NULL$/.exec(c);
      if (m) {
        const col = m[1];
        return (r: Row) => r[col] === null || r[col] === undefined;
      }
      m = /^(\w+) = ANY\(\$(\d+)\)$/.exec(c);
      if (m) {
        const [col, list] = [m[1], params[Number(m[2]) - 1] as unknown[]];
        return (r: Row) => list.some((x) => norm(x) === norm(r[col]));
      }
      m = /^(\w+) (=|<>|<=|>=|<|>) (\$\d+(?:::jsonb)?)$/.exec(c);
      if (!m) throw new Error(`condition non simulée : ${c}`);
      const [col, op, token] = [m[1], m[2], m[3]];
      const v = norm(this.value(token, params));
      return (r: Row) => {
        const a = norm(r[col]);
        if (op === "=") return a === v;
        if (a === null || a === undefined) return false;
        if (op === "<>") return a !== v;
        if (op === "<") return (a as number) < (v as number);
        if (op === "<=") return (a as number) <= (v as number);
        if (op === ">") return (a as number) > (v as number);
        return (a as number) >= (v as number);
      };
    });
    return (r) => tests.every((t) => t(r));
  }

  private exec(sql: string, params: any[]): Row[] {
    const marker = /^\/\* social:([\w:]+) \*\//.exec(sql);
    if (marker) return marker[1] === "claim" ? this.claim(params) : (this.canned[marker[1]] ?? []).map(copy);

    let m = /^INSERT INTO (\w+) \((.+?)\) VALUES \((.+?)\)(?: ON CONFLICT \((.+?)\) DO UPDATE SET (.+?))? RETURNING \*$/s.exec(sql);
    if (m) {
      const [, table, colsRaw, valsRaw, conflictRaw, setRaw] = m;
      const cols = colsRaw.split(", ");
      const vals = valsRaw.split(", ").map((v) => this.value(v, params));
      const row: Row = { ...(DEFAULTS[table] ?? {}), ...Object.fromEntries(cols.map((c, i) => [c, vals[i]])) };
      if (table === "social_clicks" || table === "social_metrics") row.id = ++this.seq;
      const rows = this.t(table);
      if (conflictRaw) {
        const keys = conflictRaw.split(", ");
        const existing = rows.find((r) => keys.every((k) => norm(r[k]) === norm(row[k])));
        if (existing) {
          for (const s of setRaw!.split(", ")) {
            const col = /^(\w+) = EXCLUDED\.\1$/.exec(s)![1];
            existing[col] = row[col];
          }
          return [copy(existing)];
        }
      }
      for (const keys of UNIQUE[table] ?? []) {
        if (rows.some((r) => keys.every((k) => norm(r[k]) === norm(row[k])))) throw Object.assign(new Error(`doublon ${table}`), { code: "23505" });
      }
      rows.push(row);
      return [copy(row)];
    }
    m = /^SELECT \* FROM (\w+)(?: WHERE (.+?))?(?: ORDER BY (\w+)( DESC)?)?(?: LIMIT (\d+))?$/s.exec(sql);
    if (m) {
      const [, table, clause, order, desc, limit] = m;
      let rows = this.t(table).filter(this.where(clause, params));
      if (order) rows = [...rows].sort((a, b) => {
        const [x, y] = [norm(a[order]) as number, norm(b[order]) as number];
        return (x === y ? 0 : x > y ? 1 : -1) * (desc ? -1 : 1);
      });
      if (limit) rows = rows.slice(0, Number(limit));
      return rows.map(copy);
    }
    m = /^UPDATE (\w+) SET (.+?) WHERE (.+?) RETURNING \*$/s.exec(sql);
    if (m) {
      const [, table, setRaw, clause] = m;
      const sets = setRaw.split(", ").map((s) => {
        const x = /^(\w+) = (.+)$/.exec(s)!;
        return [x[1], this.value(x[2], params)] as const;
      });
      const rows = this.t(table).filter(this.where(clause, params));
      for (const r of rows) for (const [c, v] of sets) r[c] = v;
      return rows.map(copy);
    }
    m = /^DELETE FROM (\w+) WHERE (.+?) RETURNING \*$/s.exec(sql);
    if (m) {
      const [, table, clause] = m;
      const test = this.where(clause, params);
      const all = this.t(table);
      const gone = all.filter(test);
      this.tables.set(table, all.filter((r) => !test(r)));
      return gone.map(copy);
    }
    throw new Error(`requête non simulée : ${sql.slice(0, 120)}`);
  }

  /** Même sémantique que CLAIM_SQL : passage atomique scheduled → publishing. */
  private claim([now, limit]: any[]): Row[] {
    const posts = this.t("social_posts");
    const due = this.t("social_post_targets")
      .filter((t) => {
        const p = posts.find((x) => x.id === t.post_id);
        return t.status === "scheduled" && t.mode === "auto" && p && ["scheduled", "publishing"].includes(p.status)
          && p.scheduled_at && norm(p.scheduled_at)! <= norm(now)! && (!t.next_attempt_at || norm(t.next_attempt_at)! <= norm(now)!);
      })
      .slice(0, limit);
    for (const t of due) Object.assign(t, { status: "publishing", attempts: t.attempts + 1, locked_at: now, updated_at: now });
    return due.map(copy);
  }
}

/* ── Environnement de test ───────────────────────────────────────────── */

function setup() {
  const db = new FakeDb();
  db.t("users").push(
    { id: "admin1", email: "admin@x.ma", name: "Admin", labels: ["admin"], status: true },
    { id: "admin2", email: "admin2@x.ma", name: "Autre admin", labels: ["admin"], status: true },
    { id: "agent1", email: "agent@x.ma", name: "Agent", labels: ["agent"], status: true },
  );
  const audit = { record: vi.fn(async (_e: Record<string, unknown>) => {}) };
  const storage = {
    stat: vi.fn(async (id: string) => {
      if (id.startsWith("missing")) throw new Error("absent");
      return { metaData: { "content-type": id.endsWith(".png") ? "image/png" : id.endsWith(".mp4") ? "video/mp4" : "image/jpeg" } };
    }),
  };
  const graph = new MetaGraphClient();
  // Aucun appel réseau : tout fetch non bouchonné échoue.
  graph.fetchImpl = vi.fn(async () => {
    throw new Error("réseau interdit dans les tests");
  }) as never;
  graph.sleep = async () => {};
  const social = new SocialService(db as never, audit as never, storage as never, graph, config);
  let clock = T0;
  social.now = () => clock;
  const publisher = new SocialPublisher(db as never, social, graph, audit as never);
  publisher.now = () => clock;
  return { db, audit, storage, graph, social, publisher, advance: (ms: number) => (clock += ms), now: () => clock };
}

type Env = ReturnType<typeof setup>;

/** Connexion Meta complète (OAuth bouchonné) : Page 111 + Instagram 999. */
async function connectMeta(env: Env) {
  await env.social.saveSettings({ metaAppId: "1234567890", metaAppSecret: APP_SECRET }, admin);
  const { url } = await env.social.connectUrl(admin, "https://www.followmetravel.ma");
  const state = new URL(url).searchParams.get("state")!;
  vi.spyOn(env.graph, "exchangeCode").mockResolvedValue({ token: USER_TOKEN, expiresAt: new Date(T0 + 60 * 86_400_000) });
  vi.spyOn(env.graph, "pages").mockResolvedValue([
    { id: "111", name: "Follow Me Travel", accessToken: PAGE_TOKEN, picture: null, tasks: ["CREATE_CONTENT"], instagram: { id: "999", username: "followmetravel", picture: null } },
    { id: "222", name: "Autre Page", accessToken: "EAAother0000000000000000", picture: null, tasks: [], instagram: null },
  ]);
  vi.spyOn(env.graph, "debugToken").mockResolvedValue({ isValid: true, expiresAt: null, scopes: ["pages_manage_posts", "instagram_content_publish"] });
  const back = await env.social.handleCallback({ code: "code-ok", state }, "admin1");
  const { accounts } = await env.social.selectPage("111", admin);
  return { back, accounts };
}

const IMG = `${S3}/img-1.jpg`;
const IMG2 = `${S3}/img-2.jpg`;

async function draft(env: Env, over: Record<string, unknown> = {}, by: Caller = agent) {
  return env.social.createPost(
    {
      title: "Promo Bali",
      caption: "Partez à Bali cet hiver ! {lien}",
      networks: ["facebook", "instagram"],
      media: [IMG],
      linkUrl: "/voyages/pkg-bali/bali-evasion",
      scheduledAt: new Date(T0 + 60 * MIN).toISOString(),
      ...over,
    },
    by,
  );
}

/** Post validé, programmé dans `inMin` minutes. */
async function approved(env: Env, over: Record<string, unknown> = {}) {
  const post = await draft(env, over);
  await env.social.submit(post.id, agent);
  return env.social.approve(post.id, admin);
}

const auditText = (env: Env) => JSON.stringify(env.audit.record.mock.calls);

/* ── Règles pures ─────────────────────────────────────────────────────── */

describe("règles pures", () => {
  it("machine à états : actions permises par statut", () => {
    expect(canTransition("submit", "draft")).toBe(true);
    expect(canTransition("submit", "pending")).toBe(false);
    expect(canTransition("approve", "pending")).toBe(true);
    expect(canTransition("approve", "draft")).toBe(false);
    expect(canTransition("approve", "failed")).toBe(true);
    expect(canTransition("edit", "scheduled")).toBe(false);
    expect(canTransition("delete", "pending")).toBe(false);
    expect(canTransition("cancel", "publishing")).toBe(false);
    expect(canTransition("cancel", "published")).toBe(false);
  });

  it("statut agrégé : le plus urgent l'emporte, annulées ignorées", () => {
    expect(aggregateStatus(["published", "scheduled"], "approved")).toBe("scheduled");
    expect(aggregateStatus(["published", "publishing"], "scheduled")).toBe("publishing");
    expect(aggregateStatus(["published", "failed"], "scheduled")).toBe("failed");
    expect(aggregateStatus(["published", "approved"], "scheduled")).toBe("approved");
    expect(aggregateStatus(["published", "cancelled"], "scheduled")).toBe("published");
    expect(aggregateStatus(["cancelled", "cancelled"], "scheduled")).toBe("cancelled");
  });

  it("nouveaux essais : 1 min, 5 min, 15 min, 1 h, puis abandon (5 tentatives au total)", () => {
    expect(MAX_ATTEMPTS).toBe(5);
    expect([1, 2, 3, 4].map(retryDelay)).toEqual(RETRY_DELAYS_MS);
    expect(RETRY_DELAYS_MS).toEqual([MIN, 5 * MIN, 15 * MIN, 60 * MIN]);
    expect(retryDelay(5)).toBeNull();
    expect(retryDelay(0)).toBeNull();
  });

  it("liens : page du site uniquement, UTM réseau + campagne", () => {
    expect(normalizeLinkUrl("/voyages/pkg-bali/bali?x=1&utm_source=old", SITE)).toBe(`${SITE}/voyages/pkg-bali/bali?x=1`);
    expect(normalizeLinkUrl("https://followmetravel.ma/omra", SITE)).toBe(`${SITE}/omra`);
    expect(normalizeLinkUrl("https://evil.example/omra", SITE)).toMatchObject({ error: expect.stringContaining("www.followmetravel.ma") });
    expect(normalizeLinkUrl("//evil.example/x", SITE)).toHaveProperty("error");
    expect(normalizeLinkUrl("javascript:alert(1)", SITE)).toHaveProperty("error");
    expect(normalizeLinkUrl("/go/abcdefg", SITE)).toHaveProperty("error");
    expect(withUtm(`${SITE}/voyages/x?a=1#prix`, "instagram", "ab12cd34")).toBe(
      `${SITE}/voyages/x?a=1&utm_source=instagram&utm_medium=social&utm_campaign=ab12cd34#prix`,
    );
    expect(shortCode()).toMatch(/^[0-9A-Za-z]{7}$/);
    expect(campaignCode()).toMatch(/^[0-9a-z]{8}$/); // minuscules : acquisition.js met utm_* en minuscules
  });

  it("légende : {lien} remplacé, sinon ajouté ; Instagram « lien dans la bio » ; idempotent", () => {
    const link = `${SITE}/go/Ab3dE5f`;
    expect(captionWithLink("Bali {lien} !", "facebook", link)).toBe(`Bali ${link} !`);
    expect(captionWithLink("Bali", "facebook", link)).toBe(`Bali\n\n${link}`);
    expect(captionWithLink("Bali", "instagram", link)).toBe(`Bali\n\nLien dans la bio · ${link}`);
    const once = captionWithLink("Bali", "x", link);
    expect(captionWithLink(once, "x", link)).toBe(once);
    expect(captionWithLink("Bali {lien}", "facebook", null)).toBe("Bali");
  });

  it("médias : seulement le stockage public ; URL de post publié sur le bon réseau", () => {
    expect(mediaIdOf(`${S3}/abc.jpg`, S3)).toBe("abc.jpg");
    expect(mediaIdOf("https://autre.cdn/abc.jpg", S3)).toBeNull();
    expect(mediaIdOf(`${S3}/../secret`, S3)).toBeNull();
    expect(mediaIdOf(`${S3}/a/b.jpg`, S3)).toBeNull();
    expect(checkExternalUrl("https://www.instagram.com/p/xyz/", "instagram")).toBe("https://www.instagram.com/p/xyz/");
    expect(checkExternalUrl("https://www.facebook.com/p/1", "instagram")).toHaveProperty("error");
    expect(checkExternalUrl("http://www.facebook.com/p/1", "facebook")).toHaveProperty("error");
  });

  it("plans : créneaux HH:MM triés, jours 1-7, langues fr/ar", () => {
    const base = defaultPlans().facebook;
    expect(sanitizePlan({ slots: ["19:00", "9:05", "19:00"], days: [5, 1, 1], languages: ["ar", "fr"] }, base)).toMatchObject({
      slots: ["09:05", "19:00"], days: [1, 5], languages: ["fr", "ar"],
    });
    expect(sanitizePlan({ slots: ["25:00"] }, base)).toHaveProperty("error");
    expect(sanitizePlan({ days: [0] }, base)).toHaveProperty("error");
    expect(sanitizePlan({ languages: ["en"] }, base)).toHaveProperty("error");
  });

  it("nettoyage des messages : aucun jeton", () => {
    expect(scrub(`Invalid token EAAabcdefghijklmnop12345 access_token=EAAzzz&x=1 client_secret=${APP_SECRET}`)).not.toMatch(/EAAabc|EAAzzz|0123456789abcdef/);
  });
});

/* ── State OAuth ──────────────────────────────────────────────────────── */

describe("connexion Meta (OAuth)", () => {
  const key = deriveSocialKey(SESSION_SECRET, "oauth-state");
  const state = { uid: "admin1", nonce: "n1", origin: "https://www.followmetravel.ma", exp: T0 + 10 * MIN };

  it("state signé : altéré, autre clé ou expiré → refusé", () => {
    const signed = signState(key, state);
    expect(verifyState(key, signed, T0)).toEqual(state);
    const [payload, mac] = signed.split(".");
    const forged = Buffer.from(JSON.stringify({ ...state, uid: "pirate" })).toString("base64url");
    expect(verifyState(key, `${forged}.${mac}`, T0)).toBeNull();
    expect(verifyState(deriveSocialKey("autre".repeat(10), "oauth-state"), signed, T0)).toBeNull();
    expect(verifyState(key, signed, T0 + 11 * MIN)).toBeNull();
    expect(verifyState(key, `${payload}`, T0)).toBeNull();
    expect(verifyState(key, undefined, T0)).toBeNull();
  });

  it("URL d'autorisation : scopes du contrat, redirect_uri de l'API, state ≈ 10 min", async () => {
    const env = setup();
    await expect(env.social.connectUrl(admin)).rejects.toMatchObject({ status: 400 });
    await env.social.saveSettings({ metaAppId: "1234567890", metaAppSecret: APP_SECRET }, admin);
    const { url, expiresAt } = await env.social.connectUrl(admin, "https://evil.example");
    const u = new URL(url);
    expect(u.origin + u.pathname).toBe("https://www.facebook.com/v23.0/dialog/oauth");
    expect(u.searchParams.get("redirect_uri")).toBe("https://api.test/v1/social/meta/callback");
    expect(u.searchParams.get("scope")!.split(",")).toEqual([
      "pages_show_list", "pages_read_engagement", "pages_manage_posts", "instagram_basic", "instagram_content_publish", "read_insights", "business_management",
    ]);
    expect(url).not.toContain(APP_SECRET);
    expect(Date.parse(expiresAt) - T0).toBe(10 * MIN);
    // Origine non autorisée : retour sur le dashboard www.
    const st = verifyState(key, u.searchParams.get("state"), T0)!;
    expect(st).toMatchObject({ uid: "admin1", origin: "https://www.followmetravel.ma" });
  });

  it("parcours complet : Pages proposées sans jeton, choix → Facebook + Instagram, jetons chiffrés", async () => {
    const env = setup();
    const { back, accounts } = await connectMeta(env);
    expect(back).toBe("https://www.followmetravel.ma/dashboard/reseaux?tab=connexions&meta=choose");
    expect(accounts.map((a) => [a.network, a.externalId, a.status])).toEqual([["facebook", "111", "connected"], ["instagram", "999", "connected"]]);
    expect(JSON.stringify(accounts)).not.toContain(PAGE_TOKEN);

    const rows = env.db.t("social_accounts");
    const key = deriveEncryptionKey("", SESSION_SECRET);
    for (const r of rows) {
      expect(r.token_enc).not.toContain(PAGE_TOKEN);
      expect(r.token_enc).toMatch(/^v1:/);
      expect(decryptSecret(key, `social_accounts:${r.network}:${r.external_id}`, r.token_enc)).toBe(PAGE_TOKEN);
      // Recopié sous un autre compte : indéchiffrable (données authentifiées).
      expect(() => decryptSecret(key, "social_accounts:facebook:autre", r.token_enc)).toThrow();
    }
    // Aucune trace du jeton ni du secret dans les réglages en clair, les réponses ou l'audit.
    expect(JSON.stringify(env.db.t("social_settings"))).not.toMatch(new RegExp(`${PAGE_TOKEN}|${USER_TOKEN}|${APP_SECRET}`));
    expect(auditText(env)).not.toMatch(new RegExp(`${PAGE_TOKEN}|${USER_TOKEN}|${APP_SECRET}`));
    expect(JSON.stringify(await env.social.listAccounts())).not.toMatch(/EAA/);
    // Pages en attente consommées.
    expect((await env.social.pendingPages(admin)).pages).toEqual([]);
  });

  it("Pages en attente : sans jeton, réservées à l'admin qui a lancé la connexion", async () => {
    const env = setup();
    await env.social.saveSettings({ metaAppId: "1234567890", metaAppSecret: APP_SECRET }, admin);
    const { url } = await env.social.connectUrl(admin);
    vi.spyOn(env.graph, "exchangeCode").mockResolvedValue({ token: USER_TOKEN, expiresAt: null });
    vi.spyOn(env.graph, "pages").mockResolvedValue([{ id: "111", name: "FMT", accessToken: PAGE_TOKEN, picture: null, tasks: ["CREATE_CONTENT"], instagram: null }]);
    await env.social.handleCallback({ code: "c", state: new URL(url).searchParams.get("state")! }, null);
    const pages = await env.social.pendingPages(admin);
    expect(pages.pages).toEqual([{ id: "111", name: "FMT", picture: null, canPublish: true, instagram: null }]);
    expect(JSON.stringify(pages)).not.toContain(PAGE_TOKEN);
    const other = { ...admin, id: "admin2" };
    expect((await env.social.pendingPages(other)).pages).toEqual([]);
    await expect(env.social.selectPage("111", other)).rejects.toMatchObject({ status: 404 });
    await expect(env.social.selectPage("333", admin)).rejects.toMatchObject({ status: 400 });
  });

  it("state invalide, rejoué, d'un autre compte ou d'un non-admin : refusé, aucun échange de code", async () => {
    const env = setup();
    await env.social.saveSettings({ metaAppId: "1234567890", metaAppSecret: APP_SECRET }, admin);
    const exchange = vi.spyOn(env.graph, "exchangeCode").mockResolvedValue({ token: USER_TOKEN, expiresAt: null });
    vi.spyOn(env.graph, "pages").mockResolvedValue([{ id: "111", name: "FMT", accessToken: PAGE_TOKEN, picture: null, tasks: [], instagram: null }]);
    const err = (reason: string) => `https://www.followmetravel.ma/dashboard/reseaux?tab=connexions&meta=error&reason=${reason}`;

    expect(await env.social.handleCallback({ code: "c", state: "n'importe.quoi" }, "admin1")).toBe(err("state"));

    const fresh = async () => new URL((await env.social.connectUrl(admin, "https://www.followmetravel.ma")).url).searchParams.get("state")!;
    // Session d'un autre compte que celui qui a lancé la connexion.
    expect(await env.social.handleCallback({ code: "c", state: await fresh() }, "admin2")).toBe(err("state"));
    // Expiré.
    const late = await fresh();
    env.advance(11 * MIN);
    expect(await env.social.handleCallback({ code: "c", state: late }, "admin1")).toBe(err("state"));
    // Refus de l'utilisateur sur Facebook.
    expect(await env.social.handleCallback({ error: "access_denied", state: await fresh() }, "admin1")).toBe(err("denied"));
    expect(exchange).not.toHaveBeenCalled();
    // Valide, puis rejoué : la seconde fois, refusé (nonce à usage unique).
    const ok = await fresh();
    expect(await env.social.handleCallback({ code: "c", state: ok }, "admin1")).toContain("meta=choose");
    expect(await env.social.handleCallback({ code: "c", state: ok }, "admin1")).toBe(err("state"));
    expect(exchange).toHaveBeenCalledTimes(1);

    // Ancien admin redevenu agent : refusé.
    const s2 = await fresh();
    env.db.t("users")[0].labels = ["agent"];
    expect(await env.social.handleCallback({ code: "c", state: s2 }, null)).toBe(err("state"));
  });

  it("échec d'échange : redirection d'erreur, message journalisé sans jeton", async () => {
    const env = setup();
    await env.social.saveSettings({ metaAppId: "1234567890", metaAppSecret: APP_SECRET }, admin);
    const state = new URL((await env.social.connectUrl(admin)).url).searchParams.get("state")!;
    env.graph.fetchImpl = vi.fn(async () => new Response(JSON.stringify({ error: { code: 100, message: `bad code for client_secret=${APP_SECRET} EAAleaked0123456789` } }), { status: 400 })) as never;
    const warn = vi.spyOn((env.social as any).logger, "warn").mockImplementation(() => {});
    expect(await env.social.handleCallback({ code: "c", state }, "admin1")).toContain("reason=exchange");
    const logged = JSON.stringify(warn.mock.calls);
    expect(logged).not.toContain(APP_SECRET);
    expect(logged).not.toContain("EAAleaked");
  });
});

/* ── Réglages ─────────────────────────────────────────────────────────── */

describe("réglages", () => {
  it("le secret Meta n'est jamais renvoyé : seulement « défini » et ses 4 derniers caractères", async () => {
    const env = setup();
    const view = await env.social.saveSettings({ metaAppId: "1234567890", metaAppSecret: APP_SECRET, graphVersion: "v24.0", timezone: "Africa/Casablanca" }, admin);
    expect(view).toMatchObject({
      metaAppId: "1234567890", metaAppSecretSet: true, metaAppSecretLast4: "cdef", graphVersion: "v24.0", timezone: "Africa/Casablanca",
      redirectUri: "https://api.test/v1/social/meta/callback",
    });
    expect(JSON.stringify(view)).not.toContain(APP_SECRET);
    expect(JSON.stringify(env.db.t("social_settings"))).not.toContain(APP_SECRET);
    expect(auditText(env)).not.toContain(APP_SECRET);
    expect((await env.social.metaApp())?.appSecret).toBe(APP_SECRET);
    const cleared = await env.social.saveSettings({ metaAppSecret: null }, admin);
    expect(cleared).toMatchObject({ metaAppSecretSet: false, metaAppSecretLast4: null });
    await expect(env.social.saveSettings({ metaAppId: "abc" }, admin)).rejects.toMatchObject({ status: 400 });
    await expect(env.social.saveSettings({ graphVersion: "latest" }, admin)).rejects.toMatchObject({ status: 400 });
    await expect(env.social.saveSettings({ timezone: "Mars/Olympus" }, admin)).rejects.toMatchObject({ status: 400 });
  });

  it("plans par réseau ; réseau désactivé refusé à la création", async () => {
    const env = setup();
    const view = await env.social.saveSettings({ plans: { linkedin: { enabled: true, postsPerWeek: 1, slots: ["10:00"], days: [2] } } }, admin);
    expect(view.plans.linkedin).toEqual({ enabled: true, postsPerWeek: 1, slots: ["10:00"], days: [2], languages: ["fr"] });
    expect(view.networks.find((n) => n.network === "linkedin")).toMatchObject({ enabled: true, mode: "manual", autoAvailable: false });
    await expect(draft(env, { networks: ["tiktok"] })).rejects.toMatchObject({ status: 400 });
    await expect(env.social.saveSettings({ plans: { myspace: {} } }, admin)).rejects.toMatchObject({ status: 400 });
  });
});

/* ── Posts ────────────────────────────────────────────────────────────── */

describe("posts : création, liens courts, machine à états", () => {
  it("création : un lien court par réseau, inséré dans la légende, UTM réseau + campagne", async () => {
    const env = setup();
    const post = await draft(env);
    expect(post.status).toBe("draft");
    expect(post.linkUrl).toBe(`${SITE}/voyages/pkg-bali/bali-evasion`);
    const fb = post.targets.find((t) => t.network === "facebook")!;
    const ig = post.targets.find((t) => t.network === "instagram")!;
    expect(fb.shortUrl).toMatch(new RegExp(`^${SITE}/go/[0-9A-Za-z]{7}$`));
    expect(fb.caption).toBe(`Partez à Bali cet hiver ! ${fb.shortUrl}`);
    expect(ig.caption).toBe(`Partez à Bali cet hiver ! ${ig.shortUrl}`);
    expect(fb.mode).toBe("manual"); // aucun compte connecté
    const links = env.db.t("social_links");
    expect(links).toHaveLength(2);
    expect(links.find((l) => l.network === "instagram")!.target_url).toBe(
      `${SITE}/voyages/pkg-bali/bali-evasion?utm_source=instagram&utm_medium=social&utm_campaign=${post.campaign}`,
    );
    // Sans {lien} : Instagram reçoit « Lien dans la bio ».
    const p2 = await draft(env, { caption: "Bali !" });
    expect(p2.targets.find((t) => t.network === "instagram")!.caption).toMatch(/^Bali !\n\nLien dans la bio · https:\/\/www\.followmetravel\.ma\/go\//);
  });

  it("validation des entrées : médias hors stockage, Instagram sans image ou en PNG, légende trop longue", async () => {
    const env = setup();
    await expect(draft(env, { media: ["https://autre.cdn/x.jpg"] })).rejects.toMatchObject({ status: 400 });
    await expect(draft(env, { media: [`${S3}/missing.jpg`] })).rejects.toMatchObject({ status: 400 });
    await expect(draft(env, { media: [] })).rejects.toMatchObject({ status: 400 }); // Instagram
    await expect(draft(env, { media: [`${S3}/photo.png`] })).rejects.toMatchObject({ response: { message: expect.stringContaining("JPEG") } });
    await expect(draft(env, { networks: ["facebook"], media: [`${S3}/photo.png`] })).resolves.toBeTruthy();
    await expect(draft(env, { linkUrl: "https://evil.example/" })).rejects.toMatchObject({ status: 400 });
    await expect(draft(env, { networks: ["x"], caption: "a".repeat(280) })).rejects.toMatchObject({ status: 400 });
    await env.social.saveSettings({ plans: { x: { enabled: true } } }, admin);
    await expect(draft(env, { networks: ["x"], caption: "a".repeat(280) })).rejects.toMatchObject({ response: { message: expect.stringContaining("280") } });
    await expect(draft(env, { title: "" })).rejects.toMatchObject({ status: 400 });
  });

  it("soumettre → refuser (motif) → brouillon → soumettre → valider ; édition et suppression selon le statut", async () => {
    const env = setup();
    const post = await draft(env);
    const edited = await env.social.updatePost(post.id, { title: "Promo Bali (v2)", targets: [{ network: "facebook", caption: "Nouveau texte" }] }, agent);
    expect(edited.title).toBe("Promo Bali (v2)");
    expect(edited.networks).toEqual(["facebook"]);
    expect(edited.targets[0].caption).toBe(`Nouveau texte\n\n${edited.targets[0].shortUrl}`);
    expect(env.db.t("social_links")).toHaveLength(1); // lien Instagram retiré avec sa cible
    // Légende renvoyée telle quelle par le dashboard : pas de second lien.
    const again = await env.social.updatePost(post.id, { targets: [{ network: "facebook", caption: edited.targets[0].caption }] }, agent);
    expect(again.targets[0].caption).toBe(edited.targets[0].caption);

    expect((await env.social.submit(post.id, agent)).status).toBe("pending");
    await expect(env.social.submit(post.id, agent)).rejects.toMatchObject({ status: 409 });
    await expect(env.social.deletePost(post.id, agent)).rejects.toMatchObject({ status: 409 });
    await expect(env.social.reject(post.id, "", admin)).rejects.toMatchObject({ status: 400 });
    const rejected = await env.social.reject(post.id, "Photo floue", admin);
    expect(rejected).toMatchObject({ status: "draft", rejectionReason: "Photo floue" });
    expect(rejected.targets.every((t) => t.status === "draft")).toBe(true);
    await env.social.submit(post.id, agent);
    const ok = await env.social.approve(post.id, admin);
    expect(ok).toMatchObject({ status: "approved", approvedBy: "Admin" }); // manuel : à publier à la main
    expect(ok.targets[0]).toMatchObject({ status: "approved", mode: "manual" });
    await expect(env.social.updatePost(post.id, { title: "x" }, agent)).rejects.toMatchObject({ status: 409 });
    expect(env.audit.record.mock.calls.map((c) => c[0].action)).toEqual(["create", "update", "update", "submit", "reject", "submit", "approve"]);

    const d = await draft(env);
    await expect(env.social.deletePost(d.id, agent)).resolves.toEqual({ ok: true });
    await expect(env.social.getPost(d.id)).rejects.toMatchObject({ status: 404 });
  });

  it("validation : programmé si date future (auto), publication immédiate sinon ; annulation", async () => {
    const env = setup();
    await connectMeta(env);
    const future = await approved(env);
    expect(future.status).toBe("scheduled");
    expect(future.targets.map((t) => [t.network, t.mode, t.status])).toEqual([["facebook", "auto", "scheduled"], ["instagram", "auto", "scheduled"]]);

    const due = vi.fn();
    env.social.onDue = due;
    const now = await approved(env, { scheduledAt: new Date(T0 - MIN).toISOString() });
    expect(now.scheduledAt).toBe(new Date(T0).toISOString());
    expect(due).toHaveBeenCalledTimes(1);

    // Un agent ne peut annuler que son propre post en attente.
    await expect(env.social.cancel(future.id, agent)).rejects.toMatchObject({ status: 403 });
    const pending = await draft(env);
    await env.social.submit(pending.id, agent);
    expect((await env.social.cancel(pending.id, agent)).status).toBe("cancelled");
    const cancelled = await env.social.cancel(future.id, admin);
    expect(cancelled.status).toBe("cancelled");
    expect(cancelled.targets.every((t) => t.status === "cancelled")).toBe(true);
  });

  it("mode manuel : export, marquer publié (URL du réseau), refus si publication automatique prévue", async () => {
    const env = setup();
    const post = await approved(env, { networks: ["instagram"] });
    const t = post.targets[0];
    expect(await env.social.exportTarget(t.id)).toEqual({ network: "instagram", format: "portrait", caption: t.caption, mediaUrls: [IMG], mediaType: "images", videoUrl: null, link: t.shortUrl });
    await expect(env.social.markPublished(t.id, { externalUrl: "https://www.facebook.com/x" }, agent)).rejects.toMatchObject({ status: 400 });
    const done = await env.social.markPublished(t.id, { externalUrl: "https://www.instagram.com/p/ABC/" }, agent);
    expect(done.status).toBe("published");
    expect(done.targets[0]).toMatchObject({ status: "published", externalUrl: "https://www.instagram.com/p/ABC/" });
    await expect(env.social.markPublished(t.id, { externalUrl: "https://www.instagram.com/p/ABC/" }, agent)).rejects.toMatchObject({ status: 409 });

    // Brouillon non validé : refusé.
    const d = await draft(env, { networks: ["facebook"] });
    await expect(env.social.markPublished(d.targets[0].id, { externalUrl: "https://facebook.com/1" }, agent)).rejects.toMatchObject({ status: 409 });

    // Cible automatique programmée : marquer publié la publierait deux fois.
    const env2 = setup();
    await connectMeta(env2);
    const auto = await approved(env2, { networks: ["facebook"] });
    await expect(env2.social.markPublished(auto.targets[0].id, { externalUrl: "https://facebook.com/1" }, agent)).rejects.toMatchObject({ status: 409 });
  });
});

/* ── Planificateur ────────────────────────────────────────────────────── */

describe("planificateur", () => {
  it("ne démarre pas pendant les tests", () => {
    expect(schedulerEnabled({ VITEST: "true" })).toBe(false);
    expect(schedulerEnabled({ SOCIAL_SCHEDULER: "off" })).toBe(false);
    expect(schedulerEnabled({})).toBe(true);
    const env = setup();
    const spy = vi.spyOn(globalThis, "setInterval");
    env.publisher.onApplicationBootstrap();
    expect(spy).not.toHaveBeenCalled();
  });

  it("verrou SQL : la sélection et l'UPDATE revérifient status = 'scheduled', lignes verrouillées SKIP LOCKED", () => {
    expect(CLAIM_SQL).toMatch(/SET status = 'publishing', attempts = attempts \+ 1/);
    expect(CLAIM_SQL).toMatch(/FOR UPDATE OF t SKIP LOCKED/);
    expect(CLAIM_SQL).toMatch(/\) AND status = 'scheduled'\s+RETURNING \*/);
    expect(CLAIM_SQL).toMatch(/p\.scheduled_at <= \$1/);
  });

  it("rien avant l'heure ; à l'heure, Facebook et Instagram publiés une seule fois même avec deux planificateurs", async () => {
    const env = setup();
    await connectMeta(env);
    const fb = vi.spyOn(env.graph, "publishFacebook").mockImplementation(async () => {
      await new Promise((r) => setTimeout(r, 5));
      return { id: "111_42", url: "https://www.facebook.com/111_42" };
    });
    const ig = vi.spyOn(env.graph, "publishInstagram").mockResolvedValue({ id: "1789", url: "https://www.instagram.com/p/XYZ/" });
    vi.spyOn(env.graph, "facebookMetrics").mockResolvedValue({ impressions: 1, reach: 1, likes: 0, comments: 0, shares: 0, saves: null, clicks: 0 });
    vi.spyOn(env.graph, "instagramMetrics").mockResolvedValue({ impressions: 1, reach: 1, likes: 0, comments: 0, shares: 0, saves: 0, clicks: null });
    const post = await approved(env);

    await env.publisher.tick();
    expect(fb).not.toHaveBeenCalled();

    env.advance(61 * MIN);
    const second = new SocialPublisher(env.db as never, env.social, env.graph, env.audit as never);
    second.now = env.publisher.now;
    await Promise.all([env.publisher.tick(), second.tick(), env.publisher.tick(), second.tick()]);
    expect(fb).toHaveBeenCalledTimes(1);
    expect(ig).toHaveBeenCalledTimes(1);
    expect(fb.mock.calls[0]).toEqual(["v23.0", "111", PAGE_TOKEN, { message: post.targets[0].caption, imageUrls: [IMG], link: post.targets[0].shortUrl }]);
    expect(ig.mock.calls[0]).toEqual(["v23.0", "999", PAGE_TOKEN, { caption: post.targets[1].caption, imageUrls: [IMG] }]);

    const after = await env.social.getPost(post.id);
    expect(after.status).toBe("published");
    expect(after.targets.map((t) => [t.status, t.externalPostId, t.attempts])).toEqual([["published", "111_42", 1], ["published", "1789", 1]]);
    await env.publisher.tick();
    expect(fb).toHaveBeenCalledTimes(1);
    expect(auditText(env)).toContain("Publié sur Facebook");
    expect(auditText(env)).not.toMatch(/EAA/);
  });

  it("échec passager : nouveaux essais à 1, 5, 15, 60 min puis « failed » avec message lisible", async () => {
    const env = setup();
    await connectMeta(env);
    const fb = vi.spyOn(env.graph, "publishFacebook").mockRejectedValue(new GraphError("transient", "Meta indisponible pour le moment."));
    const post = await approved(env, { networks: ["facebook"], scheduledAt: null });
    const target = () => env.db.t("social_post_targets").find((t) => t.post_id === post.id)!;

    await env.publisher.tick();
    expect(target()).toMatchObject({ status: "scheduled", attempts: 1, last_error: "Meta indisponible pour le moment." });
    expect(target().next_attempt_at.getTime() - env.now()).toBe(MIN);
    for (const [i, delay] of RETRY_DELAYS_MS.entries()) {
      env.advance(delay - 1000);
      await env.publisher.tick();
      expect(fb).toHaveBeenCalledTimes(i + 1); // pas avant l'heure
      env.advance(1000);
      await env.publisher.tick();
      expect(fb).toHaveBeenCalledTimes(i + 2);
    }
    expect(target()).toMatchObject({ status: "failed", attempts: 5, next_attempt_at: null });
    expect((await env.social.getPost(post.id)).status).toBe("failed");
    expect(env.audit.record.mock.calls.filter((c) => c[0].action === "retry")).toHaveLength(4);
    expect(env.audit.record.mock.calls.filter((c) => c[0].action === "fail")).toHaveLength(1);

    // Relance après correction : seules les cibles en échec repartent.
    fb.mockResolvedValue({ id: "111_9", url: null });
    const relaunched = await env.social.approve(post.id, admin);
    expect(relaunched.targets[0]).toMatchObject({ status: "scheduled", attempts: 0 });
    await env.publisher.tick();
    expect((await env.social.getPost(post.id)).status).toBe("published");
  });

  it("jeton expiré : compte « expired », post « failed » sans nouvel essai, message clair", async () => {
    const env = setup();
    await connectMeta(env);
    vi.spyOn(env.graph, "publishFacebook").mockRejectedValue(toGraphError(400, { error: { code: 190, message: "Error validating access token EAAsecret0123456789" } }));
    const post = await approved(env, { networks: ["facebook"], scheduledAt: null });
    await env.publisher.tick();
    const t = env.db.t("social_post_targets").find((x) => x.post_id === post.id)!;
    expect(t).toMatchObject({ status: "failed", attempts: 1 });
    expect(t.last_error).toMatch(/Connexion Meta expirée.*reconnectez/);
    expect(t.last_error).not.toContain("EAAsecret");
    expect(env.db.t("social_accounts").find((a) => a.network === "facebook")!.status).toBe("expired");
    expect((await env.social.getPost(post.id)).status).toBe("failed");
    expect(auditText(env)).not.toContain("EAAsecret");
  });

  it("publication interrompue (processus arrêté) : « failed » à vérifier, jamais republiée d'office", async () => {
    const env = setup();
    await connectMeta(env);
    const fb = vi.spyOn(env.graph, "publishFacebook").mockResolvedValue({ id: "1", url: null });
    const post = await approved(env, { networks: ["facebook"], scheduledAt: null });
    const t = env.db.t("social_post_targets").find((x) => x.post_id === post.id)!;
    Object.assign(t, { status: "publishing", locked_at: new Date(env.now()) });
    env.advance(STALE_PUBLISHING_MS + MIN);
    await env.publisher.tick();
    expect(fb).not.toHaveBeenCalled();
    expect(t).toMatchObject({ status: "failed", last_error: INTERRUPTED_MESSAGE });
  });

  it("métriques : collecte des posts publiés depuis moins de 30 jours ; vérification quotidienne des jetons", async () => {
    const env = setup();
    await connectMeta(env);
    vi.spyOn(env.graph, "publishFacebook").mockResolvedValue({ id: "111_42", url: null });
    const metrics = vi.spyOn(env.graph, "facebookMetrics").mockResolvedValue({ impressions: 120, reach: 90, likes: 7, comments: 2, shares: 1, saves: null, clicks: 5 });
    await approved(env, { networks: ["facebook"], scheduledAt: null });
    await env.publisher.tick(); // publication + première collecte + vérification des jetons
    expect(metrics).toHaveBeenCalledWith("v23.0", "111_42", PAGE_TOKEN);
    expect(env.db.t("social_metrics")[0]).toMatchObject({ impressions: 120, reach: 90, likes: 7, clicks: 5 });
    expect(env.graph.debugToken).toHaveBeenCalled();
    env.advance(31 * 86_400_000);
    (env.graph.debugToken as any).mockResolvedValue({ isValid: false, expiresAt: null, scopes: [] });
    await env.publisher.tick();
    expect(metrics).toHaveBeenCalledTimes(1); // plus de 30 jours : plus collecté
    expect(env.db.t("social_accounts").every((a) => a.status === "expired")).toBe(true);
    const { accounts } = await env.social.listAccounts();
    expect(accounts[0].status).toBe("expired");
  });
});

/* ── Appels Graph (fetch bouchonné) ───────────────────────────────────── */

describe("construction des appels Graph", () => {
  function client(replies: unknown[]) {
    const g = new MetaGraphClient();
    g.sleep = async () => {};
    const calls: { url: URL; method: string; body: any; auth: string | undefined }[] = [];
    g.fetchImpl = vi.fn(async (url: string, init: RequestInit) => {
      const headers = init.headers as Record<string, string>;
      calls.push({ url: new URL(url), method: String(init.method), body: init.body ? JSON.parse(String(init.body)) : undefined, auth: headers.Authorization });
      const next = replies.shift();
      return next instanceof Response ? next : new Response(JSON.stringify(next ?? {}), { status: 200 });
    }) as never;
    return { g, calls, path: () => calls.map((c) => `${c.method} ${c.url.pathname}`) };
  }

  it("Facebook, une image : POST /{page}/photos { url, message, published } ; jeton en en-tête, jamais dans l'URL", async () => {
    const { g, calls, path } = client([{ id: "photo1", post_id: "111_1" }]);
    const res = await g.publishFacebook("v23.0", "111", PAGE_TOKEN, { message: "Bonjour", imageUrls: [IMG], link: "https://x/go/a" });
    expect(path()).toEqual(["POST /v23.0/111/photos"]);
    expect(calls[0].body).toEqual({ url: IMG, message: "Bonjour", published: true });
    expect(calls[0].auth).toBe(`Bearer ${PAGE_TOKEN}`);
    expect(calls[0].url.toString()).not.toContain(PAGE_TOKEN);
    expect(res).toEqual({ id: "111_1", url: "https://www.facebook.com/111_1" });
  });

  it("Facebook, sans image : POST /{page}/feed { message, link }", async () => {
    const { g, calls, path } = client([{ id: "111_2" }]);
    await g.publishFacebook("v23.0", "111", PAGE_TOKEN, { message: "Texte", imageUrls: [], link: "https://www.followmetravel.ma/go/abc1234" });
    expect(path()).toEqual(["POST /v23.0/111/feed"]);
    expect(calls[0].body).toEqual({ message: "Texte", link: "https://www.followmetravel.ma/go/abc1234" });
  });

  it("Facebook, plusieurs images : photos non publiées puis /feed avec attached_media", async () => {
    const { g, calls, path } = client([{ id: "p1" }, { id: "p2" }, { id: "111_3" }]);
    await g.publishFacebook("v23.0", "111", PAGE_TOKEN, { message: "Album", imageUrls: [IMG, IMG2], link: null });
    expect(path()).toEqual(["POST /v23.0/111/photos", "POST /v23.0/111/photos", "POST /v23.0/111/feed"]);
    expect(calls[0].body).toEqual({ url: IMG, published: false });
    expect(calls[2].body).toEqual({ message: "Album", attached_media: [{ media_fbid: "p1" }, { media_fbid: "p2" }] });
  });

  it("Instagram, une image : conteneur → attente FINISHED → media_publish → permalien", async () => {
    const { g, calls, path } = client([{ id: "c1" }, { status_code: "IN_PROGRESS" }, { status_code: "FINISHED" }, { id: "m1" }, { permalink: "https://www.instagram.com/p/AAA/" }]);
    const res = await g.publishInstagram("v23.0", "999", PAGE_TOKEN, { caption: "Légende", imageUrls: [IMG] });
    expect(path()).toEqual(["POST /v23.0/999/media", "GET /v23.0/c1", "GET /v23.0/c1", "POST /v23.0/999/media_publish", "GET /v23.0/m1"]);
    expect(calls[0].body).toEqual({ image_url: IMG, caption: "Légende" });
    expect(calls[1].url.searchParams.get("fields")).toBe("status_code,status");
    expect(calls[3].body).toEqual({ creation_id: "c1" });
    expect(res).toEqual({ id: "m1", url: "https://www.instagram.com/p/AAA/" });
  });

  it("Instagram, carrousel : un conteneur par image, puis CAROUSEL avec children, puis publication", async () => {
    const { g, calls, path } = client([{ id: "k1" }, { id: "k2" }, { status_code: "FINISHED" }, { status_code: "FINISHED" }, { id: "car" }, { status_code: "FINISHED" }, { id: "m2" }, { permalink: null }]);
    const res = await g.publishInstagram("v23.0", "999", PAGE_TOKEN, { caption: "Carrousel", imageUrls: [IMG, IMG2] });
    expect(path()).toEqual([
      "POST /v23.0/999/media", "POST /v23.0/999/media", "GET /v23.0/k1", "GET /v23.0/k2", "POST /v23.0/999/media", "GET /v23.0/car", "POST /v23.0/999/media_publish", "GET /v23.0/m2",
    ]);
    expect(calls[0].body).toEqual({ image_url: IMG, is_carousel_item: true });
    expect(calls[4].body).toEqual({ media_type: "CAROUSEL", children: "k1,k2", caption: "Carrousel" });
    expect(res).toEqual({ id: "m2", url: null });
  });

  it("Instagram : conteneur en erreur → erreur lisible ; publié mais permalien en échec → succès quand même", async () => {
    const a = client([{ id: "c1" }, { status_code: "ERROR", status: "Error: aspect ratio" }]);
    await expect(a.g.publishInstagram("v23.0", "999", PAGE_TOKEN, { caption: "x", imageUrls: [IMG] })).rejects.toMatchObject({ kind: "invalid", message: expect.stringContaining("Instagram") });
    const b = client([{ id: "c1" }, { status_code: "FINISHED" }, { id: "m1" }, new Response("{}", { status: 500 })]);
    await expect(b.g.publishInstagram("v23.0", "999", PAGE_TOKEN, { caption: "x", imageUrls: [IMG] })).resolves.toEqual({ id: "m1", url: null });
  });

  it("OAuth : échange code → jeton long ; Pages avec jeton et Instagram lié", async () => {
    const { g, calls, path } = client([
      { access_token: "EAAshort" },
      { access_token: USER_TOKEN, expires_in: 5_184_000 },
      { data: [{ id: "111", name: "FMT", access_token: PAGE_TOKEN, tasks: ["CREATE_CONTENT"], picture: { data: { url: "https://pic" } }, instagram_business_account: { id: "999", username: "fmt" } }] },
    ]);
    const long = await g.exchangeCode({ appId: "123456", appSecret: APP_SECRET, version: "v23.0" }, "CODE", "https://api.test/v1/social/meta/callback");
    expect(long.token).toBe(USER_TOKEN);
    expect(calls[1].url.searchParams.get("grant_type")).toBe("fb_exchange_token");
    const pages = await g.pages("v23.0", USER_TOKEN);
    expect(path()[2]).toBe("GET /v23.0/me/accounts");
    expect(calls[2].auth).toBe(`Bearer ${USER_TOKEN}`);
    expect(pages).toEqual([{ id: "111", name: "FMT", accessToken: PAGE_TOKEN, picture: "https://pic", tasks: ["CREATE_CONTENT"], instagram: { id: "999", username: "fmt", picture: null } }]);
  });

  it("erreurs Graph classées : jeton (190), permission (10/200), limite (4/613), passagère (5xx)", () => {
    expect(toGraphError(400, { error: { code: 190 } }).kind).toBe("auth");
    expect(toGraphError(400, { error: { code: 200 } }).kind).toBe("permission");
    expect(toGraphError(400, { error: { code: 10 } }).kind).toBe("permission");
    expect(toGraphError(400, { error: { code: 613 } }).kind).toBe("rate");
    expect(toGraphError(503, {}).kind).toBe("transient");
    expect(toGraphError(400, { error: { code: 100, message: "Invalid parameter" } })).toMatchObject({ kind: "invalid", message: expect.stringContaining("Invalid parameter") });
  });
});

/* ── Liens courts et clics ────────────────────────────────────────────── */

describe("liens courts", () => {
  it("clic compté (IP et navigateur hachés, référent réduit à l'origine), robots ignorés, code inconnu → null", async () => {
    const env = setup();
    const post = await draft(env, { networks: ["facebook"] });
    const code = post.targets[0].shortCode!;
    const visitor = { ip: "196.12.34.56", ua: "Mozilla/5.0 (iPhone)", referrer: "https://m.facebook.com/story.php?id=123&name=Sara" };
    const url = await env.social.resolveGo(code, visitor);
    expect(url).toBe(`${SITE}/voyages/pkg-bali/bali-evasion?utm_source=facebook&utm_medium=social&utm_campaign=${post.campaign}`);
    const [click] = env.db.t("social_clicks");
    expect(click).toMatchObject({ code, referrer: "https://m.facebook.com" });
    expect(click.ip_hash).toMatch(/^[0-9a-f]{32}$/);
    expect(JSON.stringify(click)).not.toMatch(/196\.12|iPhone|Sara/);
    await env.social.resolveGo(code, visitor);
    expect(env.db.t("social_clicks")).toHaveLength(2); // chaque clic compte
    await env.social.resolveGo(code, { ...visitor, ua: "facebookexternalhit/1.1" });
    expect(env.db.t("social_clicks")).toHaveLength(2);
    expect(await env.social.resolveGo("Zz9Zz9Z", visitor)).toBeNull();
    expect(await env.social.resolveGo("../etc", visitor)).toBeNull();
  });
});

/* ── Mesure ───────────────────────────────────────────────────────────── */

describe("mesure", () => {
  it("par réseau et par post : publiés, clics, visites (campagne du post), demandes, réservations, métriques Meta", async () => {
    const env = setup();
    const post = await approved(env);
    const fbTarget = env.db.t("social_post_targets").find((t) => t.network === "facebook")!;
    Object.assign(fbTarget, { status: "published", published_at: new Date(T0 - 86_400_000) });
    env.db.canned = {
      "stats:clicks": [{ post_id: post.id, network: "facebook", clicks: 5 }],
      "stats:visits": [
        { network: "facebook", campaign: post.campaign, visits: 3, leads: 1, reservations: 1 },
        { network: "instagram", campaign: "", visits: 2, leads: 0, reservations: 0 },
      ],
      "stats:metrics": [{ target_id: fbTarget.id, post_id: post.id, network: "facebook", impressions: 100, reach: 80, likes: 7, comments: 1, shares: 0, saves: null, clicks: 4 }],
      "stats:daily": [{ day: "2026-11-12", network: "facebook", clicks: 5 }],
    };
    const s = await env.social.stats("2026-11-01", "2026-11-14");
    expect(s.totals).toEqual({ posts: 1, clicks: 5, visits: 3, leads: 1, reservations: 1 });
    expect(s.networks.find((n) => n.network === "facebook")).toMatchObject({
      posts: 1, clicks: 5, visits: 3, leads: 1, reservations: 1, metrics: { impressions: 100, reach: 80, likes: 7, saves: null, clicks: 4 },
    });
    expect(s.networks.find((n) => n.network === "instagram")).toMatchObject({ visits: 0, visitsOther: 2 });
    expect(s.posts[0]).toMatchObject({ id: post.id, clicks: 5, visits: 3, leads: 1, reservations: 1, thumbnail: IMG });
    expect(s.posts[0].byNetwork.facebook).toMatchObject({ clicks: 5, status: "published" });
    expect(s.daily).toHaveLength(13);
    expect(s.daily.find((d) => d.day === "2026-11-12")).toEqual({ day: "2026-11-12", clicks: 5, byNetwork: { facebook: 5 } });
    // Requête de provenance : sessions dont source = réseau, équipe exclue, newsletter non comptée comme demande.
    const visitsSql = env.db.sql.find((q) => q.includes("social:stats:visits"))!;
    expect(visitsSql).toMatch(/lower\(COALESCE\(data->>'campaign', ''\)\)/);
    expect(visitsSql).toMatch(/NOT IN \(SELECT key FROM staff\)/);
    expect(visitsSql).toMatch(/<> 'newsletter'/);
    await expect(env.social.stats("2026-11-14", "2026-11-01")).rejects.toMatchObject({ status: 400 });
  });
});

/* ── Vidéos dans les posts ────────────────────────────────────────────── */

describe("posts vidéo (module Vidéos)", () => {
  const VIDEO = `${S3}/video-abc123.mp4`;
  const THUMB = `${S3}/video-abc123.jpg`;
  const rendered = (env: Env, over: Record<string, unknown> = {}) =>
    env.db.t("social_videos").push({ id: "abc123", status: "done", video_url: VIDEO, thumbnail_url: THUMB, duration: 21.5, ...over });

  it("une seule vidéo, jamais mêlée à des images, rendue par le module ; Reels 3 à 90 s", async () => {
    const env = setup();
    await expect(draft(env, { media: [VIDEO] })).rejects.toMatchObject({ response: { message: expect.stringContaining("Créer une vidéo") } });
    rendered(env);
    await expect(draft(env, { media: [VIDEO, IMG] })).rejects.toMatchObject({ response: { message: expect.stringContaining("une seule vidéo") } });
    const post = await draft(env, { media: [VIDEO] });
    expect(post).toMatchObject({ media: [VIDEO], mediaType: "video", videoThumbnailUrl: THUMB });
    const list = await env.social.listPosts({});
    expect(list.posts[0]).toMatchObject({ mediaType: "video", videoThumbnailUrl: THUMB });
    const exp = await env.social.exportTarget(post.targets[0].id);
    expect(exp).toMatchObject({ mediaType: "video", videoUrl: VIDEO, mediaUrls: [VIDEO] });

    const env2 = setup();
    rendered(env2, { duration: 120 });
    await expect(draft(env2, { media: [VIDEO] })).rejects.toMatchObject({ response: { message: expect.stringContaining("Reels") } });
    await expect(draft(env2, { networks: ["facebook"], media: [VIDEO] })).resolves.toBeTruthy();
  });

  it("planificateur : Reel Instagram et vidéo de Page Facebook, jamais l'envoi photo", async () => {
    const env = setup();
    await connectMeta(env);
    rendered(env);
    const fbVideo = vi.spyOn(env.graph, "publishFacebookVideo").mockResolvedValue({ id: "v1", url: "https://www.facebook.com/111/videos/v1" });
    const reel = vi.spyOn(env.graph, "publishInstagramReel").mockResolvedValue({ id: "r1", url: "https://www.instagram.com/reel/R1/" });
    const fbPhoto = vi.spyOn(env.graph, "publishFacebook");
    const igPhoto = vi.spyOn(env.graph, "publishInstagram");
    const post = await approved(env, { media: [VIDEO] });
    env.advance(61 * MIN);
    await env.publisher.tick();
    expect(fbPhoto).not.toHaveBeenCalled();
    expect(igPhoto).not.toHaveBeenCalled();
    expect(fbVideo.mock.calls[0]).toEqual(["v23.0", "111", PAGE_TOKEN, { description: post.targets[0].caption, videoUrl: VIDEO }]);
    expect(reel.mock.calls[0]).toEqual(["v23.0", "999", PAGE_TOKEN, { caption: post.targets[1].caption, videoUrl: VIDEO, thumbOffsetMs: 1500 }]);
    expect((await env.social.getPost(post.id)).status).toBe("published");
  });

  it("bibliothèque « Musiques » : fichiers audio du stockage, titre obligatoire, renvoyée par les réglages", async () => {
    const env = setup();
    env.storage.stat.mockImplementation(async (id: string) => ({ metaData: { "content-type": id.endsWith(".mp3") ? "audio/mpeg" : "image/jpeg" } }));
    await expect(env.social.saveSettings({ music: [{ url: "https://cdn.example/a.mp3", title: "A" }] }, admin)).rejects.toMatchObject({ status: 400 });
    await expect(env.social.saveSettings({ music: [{ url: IMG, title: "Image" }] }, admin)).rejects.toMatchObject({ status: 400 });
    await expect(env.social.saveSettings({ music: [{ url: `${S3}/a.mp3`, title: "" }] }, admin)).rejects.toMatchObject({ status: 400 });
    const view = await env.social.saveSettings({ music: [{ url: `${S3}/a.mp3`, title: " Oud ", credit: "Composé par l'équipe" }] }, admin);
    expect(view.music).toEqual([{ url: `${S3}/a.mp3`, title: "Oud", credit: "Composé par l'équipe" }]);
    expect((await env.social.settingsView()).music).toHaveLength(1);
    expect((await env.social.saveSettings({ music: [] }, admin)).music).toEqual([]);
  });
});

/* ── Droits des routes ────────────────────────────────────────────────── */

describe("droits des routes /v1/social", () => {
  const svc = new Proxy({}, { get: () => vi.fn(async () => ({})) });
  const ctrl = new SocialController(svc as never);
  const req = (labels: string[] | null) => ({ user: labels ? { id: "u", name: "U", email: "u@x", labels } : null, get: () => undefined }) as never;
  const status = (fn: () => unknown) => {
    try {
      fn();
    } catch (e) {
      return (e as HttpException).getStatus();
    }
    return 200;
  };

  const team: [string, (r: never) => unknown][] = [
    ["GET settings", (r) => ctrl.settings(r)],
    ["GET accounts", (r) => ctrl.accounts(r)],
    ["GET posts", (r) => ctrl.list(r)],
    ["GET posts/:id", (r) => ctrl.get(r, "p")],
    ["POST posts", (r) => ctrl.create(r, {})],
    ["PUT posts/:id", (r) => ctrl.update(r, "p", {})],
    ["DELETE posts/:id", (r) => ctrl.remove(r, "p")],
    ["POST submit", (r) => ctrl.submit(r, "p")],
    ["POST cancel", (r) => ctrl.cancel(r, "p")],
    ["POST mark-published", (r) => ctrl.markPublished(r, "t", {})],
    ["GET export", (r) => ctrl.exportTarget(r, "t")],
    ["GET stats", (r) => ctrl.stats(r)],
  ];
  const adminOnly: [string, (r: never) => unknown][] = [
    ["PUT settings", (r) => ctrl.saveSettings(r, {})],
    ["GET meta/connect", (r) => ctrl.connect(r)],
    ["GET meta/pages", (r) => ctrl.pages(r)],
    ["POST meta/select", (r) => ctrl.select(r, {})],
    ["POST accounts/:id/disconnect", (r) => ctrl.disconnect(r, "a")],
    ["POST approve", (r) => ctrl.approve(r, "p")],
    ["POST reject", (r) => ctrl.reject(r, "p", {})],
  ];

  it.each(team)("%s : 401 anonyme, 403 client et comptable, OK agent et admin", (_n, call) => {
    expect(status(() => call(req(null)))).toBe(401);
    expect(status(() => call(req([])))).toBe(403);
    expect(status(() => call(req(["accounting"])))).toBe(403);
    expect(status(() => call(req(["agent"])))).toBe(200);
    expect(status(() => call(req(["admin"])))).toBe(200);
  });

  it.each(adminOnly)("%s : administrateur seulement", (_n, call) => {
    expect(status(() => call(req(null)))).toBe(401);
    expect(status(() => call(req(["accounting"])))).toBe(403);
    expect(status(() => call(req(["agent"])))).toBe(403);
    expect(status(() => call(req(["admin"])))).toBe(200);
  });

  it("lien court public : { url }, 404 si inconnu, 302 avec redirect=1 ; en-têtes du proxy cPanel utilisés pour le hachage", async () => {
    const resolveGo = vi.fn(async (code: string) => (code === "Abc1234" ? `${SITE}/omra?utm_source=facebook` : null));
    const c = new SocialController({ resolveGo, siteUrl: SITE } as never);
    const res = () => {
      const r: any = { headers: {} as Record<string, string> };
      r.setHeader = (k: string, v: string) => (r.headers[k] = v);
      r.json = vi.fn((b: unknown) => ((r.body = b), r));
      r.status = vi.fn((s: number) => ((r.code = s), r));
      r.redirect = vi.fn((s: number, u: string) => ((r.code = s), (r.location = u)));
      return r;
    };
    const headers: Record<string, string> = { "x-go-ip": "196.1.2.3", "x-go-ua": "Mozilla/5.0\r\nX-Injected: 1", "x-go-referer": "https://l.facebook.com/" };
    const rq = { get: (h: string) => headers[h.toLowerCase()], ip: "10.0.0.1" } as never;
    const ok = res();
    await c.go(rq, ok, "Abc1234");
    expect(ok.body).toEqual({ url: `${SITE}/omra?utm_source=facebook` });
    expect(ok.headers["Cache-Control"]).toBe("no-store");
    expect(resolveGo).toHaveBeenCalledWith("Abc1234", { ip: "196.1.2.3", ua: "Mozilla/5.0X-Injected: 1", referrer: "https://l.facebook.com/" });
    const missing = res();
    await c.go(rq, missing, "Zzzzzzz");
    expect(missing.code).toBe(404);
    const redirect = res();
    await c.go(rq, redirect, "Zzzzzzz", "1");
    expect([redirect.code, redirect.location]).toEqual([302, `${SITE}/`]);
  });
});

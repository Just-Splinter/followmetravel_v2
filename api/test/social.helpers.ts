/**
 * Environnement commun des tests du module Réseaux (social*.test.ts) : base
 * en mémoire rejouant les requêtes de social.sql.ts, clients Meta / TikTok /
 * Postiz dont tout appel réseau non bouchonné échoue.
 */
import { afterEach, vi } from "vitest";
import type { Caller } from "../src/collections/policies";
import type { Config } from "../src/config";
import { MetaGraphClient } from "../src/social/meta.graph";
import { PostizClient } from "../src/social/postiz.client";
import { SocialPublisher } from "../src/social/social.publisher";
import { SocialService } from "../src/social/social.service";
import { TikTokClient } from "../src/social/tiktok.client";

export const SESSION_SECRET = "s".repeat(64);
export const SITE = "https://www.followmetravel.ma";
export const S3 = "https://s3.test/followmetravel";
export const APP_SECRET = "0123456789abcdef0123456789abcdef";
export const USER_TOKEN = "EAAuserTOKEN1234567890abcdefghij";
export const PAGE_TOKEN = "EAApageTOKEN1234567890abcdefghij";
export const T0 = Date.parse("2026-11-13T10:00:00Z");
export const MIN = 60_000;

export const config = {
  cookie: { secret: SESSION_SECRET },
  secrets: { encryptionKey: "" },
  seo: { siteUrl: SITE, indexNow: false },
  apiPublicUrl: "https://api.test",
  frontOrigins: ["https://followmetravel.ma", "https://www.followmetravel.ma", "http://localhost:5173"],
  s3: { publicUrl: S3 },
} as unknown as Config;

export const admin: Caller = { id: "admin1", name: "Admin", roles: ["admin"], isAdmin: true, isStaff: true };
export const agent: Caller = { id: "agent1", name: "Agent", roles: ["agent"], isAdmin: false, isStaff: true };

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
  social_agent_runs: [["id"], ["week_key"]],
};
const DEFAULTS: Record<string, Row> = {
  social_posts: { approved_by: null, approved_at: null, rejection_reason: null },
  social_post_targets: { next_attempt_at: null, locked_at: null, external_post_id: null, external_url: null, published_at: null, last_error: null, provider: null, options: {}, notice: null, publish_id: null, sent_at: null },
};
const norm = (v: unknown) => (v instanceof Date ? v.getTime() : v);
const copy = (r: Row) => ({ ...r, ...(Array.isArray(r.media) ? { media: [...r.media] } : {}) });

export class FakeDb {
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
        // Comme PostgreSQL : NULL ne viole jamais une contrainte UNIQUE.
        if (rows.some((r) => keys.every((k) => row[k] !== null && row[k] !== undefined && norm(r[k]) === norm(row[k])))) throw Object.assign(new Error(`doublon ${table}`), { code: "23505" });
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

export function setup() {
  const db = new FakeDb();
  db.t("users").push(
    { id: "admin1", email: "admin@x.ma", name: "Admin", labels: ["admin"], status: true },
    { id: "admin2", email: "admin2@x.ma", name: "Autre admin", labels: ["admin"], status: true },
    { id: "agent1", email: "agent@x.ma", name: "Agent", labels: ["agent"], status: true },
  );
  const audit = { record: vi.fn(async (_e: Record<string, unknown>) => {}) };
  const mime = (id: string) => (id.endsWith(".png") ? "image/png" : id.endsWith(".mp4") ? "video/mp4" : "image/jpeg");
  /** Contenu des fichiers du stockage (par défaut : quelques octets). */
  const files = new Map<string, Buffer>();
  const storage = {
    stat: vi.fn(async (id: string) => {
      if (id.startsWith("missing")) throw new Error("absent");
      return { metaData: { "content-type": mime(id) }, size: files.get(id)?.length ?? 16 };
    }),
    getBuffer: vi.fn(async (id: string) => ({ buffer: files.get(id) ?? Buffer.from(`fichier ${id}`), contentType: mime(id) })),
  };
  // Aucun appel réseau : tout fetch non bouchonné échoue.
  const forbidden = () => vi.fn(async () => {
    throw new Error("réseau interdit dans les tests");
  }) as never;
  const graph = new MetaGraphClient();
  graph.fetchImpl = forbidden();
  graph.sleep = async () => {};
  const tiktok = new TikTokClient();
  tiktok.fetchImpl = forbidden();
  tiktok.sleep = async () => {};
  const postiz = new PostizClient();
  postiz.fetchImpl = forbidden();
  const social = new SocialService(db as never, audit as never, storage as never, graph, config, tiktok, postiz);
  let clock = T0;
  social.now = () => clock;
  const publisher = new SocialPublisher(db as never, social, graph, audit as never, tiktok, postiz);
  publisher.now = () => clock;
  return { db, audit, storage, files, graph, tiktok, postiz, social, publisher, advance: (ms: number) => (clock += ms), now: () => clock };
}

export type Env = ReturnType<typeof setup>;

/** Connexion Meta complète (OAuth bouchonné) : Page 111 + Instagram 999. */
export async function connectMeta(env: Env) {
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

export const IMG = `${S3}/img-1.jpg`;
export const IMG2 = `${S3}/img-2.jpg`;

export async function draft(env: Env, over: Record<string, unknown> = {}, by: Caller = agent) {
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
export async function approved(env: Env, over: Record<string, unknown> = {}) {
  const post = await draft(env, over);
  await env.social.submit(post.id, agent);
  return env.social.approve(post.id, admin);
}

export const auditText = (env: Env) => JSON.stringify(env.audit.record.mock.calls);


// Outils des tests push (phase 1 et 2) : navigateur simulé (clés
// d'abonnement, déchiffrement RFC 8291), transport bouchonné (aucune vraie
// notification), base en mémoire avec les mêmes requêtes que PushService et
// PushCampaignService.
import type { HttpException } from "@nestjs/common";
import { createDecipheriv, createECDH, hkdfSync } from "node:crypto";
import { expect, vi } from "vitest";
import type { Caller } from "../src/collections/policies";
import type { Config } from "../src/config";
import type { DbService } from "../src/db/db.service";
import { b64url, fromB64url } from "../src/push/push.crypto";
import { PushSender, type PushTransport, type TransportResponse } from "../src/push/push.sender";
import { PushService } from "../src/push/push.service";

export const SESSION_SECRET = "s".repeat(64);

/* ── Navigateur simulé : clés d'abonnement et déchiffrement (RFC 8291) ── */

export function browserKeys() {
  const ecdh = createECDH("prime256v1");
  ecdh.generateKeys();
  const auth = Buffer.from(Array.from({ length: 16 }, (_, i) => i * 7 + 3));
  return { ecdh, p256dh: b64url(ecdh.getPublicKey()), auth: b64url(auth) };
}

/** Déchiffrement côté navigateur, écrit d'après la RFC (indépendant de encryptPayload). */
export function decryptAsBrowser(body: Buffer, uaPrivate: Buffer, authB64: string): string {
  const salt = body.subarray(0, 16);
  const rs = body.readUInt32BE(16);
  const idlen = body[20];
  const asPublic = body.subarray(21, 21 + idlen);
  const ciphertext = body.subarray(21 + idlen);
  expect(rs).toBe(4096);
  const ecdh = createECDH("prime256v1");
  ecdh.setPrivateKey(uaPrivate);
  const uaPublic = ecdh.getPublicKey();
  const secret = ecdh.computeSecret(asPublic);
  const prkKey = Buffer.from(hkdfSync("sha256", secret, fromB64url(authB64), Buffer.concat([Buffer.from("WebPush: info\0"), uaPublic, asPublic]), 32));
  const cek = Buffer.from(hkdfSync("sha256", prkKey, salt, Buffer.from("Content-Encoding: aes128gcm\0"), 16));
  const nonce = Buffer.from(hkdfSync("sha256", prkKey, salt, Buffer.from("Content-Encoding: nonce\0"), 12));
  const d = createDecipheriv("aes-128-gcm", cek, nonce);
  d.setAuthTag(ciphertext.subarray(ciphertext.length - 16));
  const plain = Buffer.concat([d.update(ciphertext.subarray(0, ciphertext.length - 16)), d.final()]);
  let end = plain.length - 1;
  while (end >= 0 && plain[end] === 0) end--;
  expect(plain[end]).toBe(2); // délimiteur du dernier enregistrement
  return plain.subarray(0, end).toString("utf8");
}

/* ── Envoi (transport bouchonné) ───────────────────────────────────────── */

export function fakeTransport(responses: Record<string, (TransportResponse | number)[]>) {
  const calls: { url: string; headers: Record<string, string>; body: Buffer }[] = [];
  const transport = {
    post: vi.fn(async (url: string, headers: Record<string, string>, body: Buffer): Promise<TransportResponse> => {
      calls.push({ url, headers, body });
      const queue = responses[url] ?? [201];
      const next = queue.length > 1 ? queue.shift()! : queue[0];
      return typeof next === "number" ? { status: next } : next;
    }),
  };
  return { transport: transport as unknown as PushTransport, calls };
}

/* ── PushService avec une base en mémoire ──────────────────────────────── */

export interface Sub {
  id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
  user_id: string | null;
  audience: string;
  lang: string;
  interests: unknown;
  user_agent: string | null;
  consent_at: Date | null;
  consent_text?: string | null;
  marketing: boolean;
  vapid_key: string | null;
  created_at: Date;
  updated_at: Date;
  last_success_at: Date | null;
  last_failure_at: Date | null;
  failure_count: number;
  last_error: string | null;
}

/** Tables push_* et users en mémoire : mêmes requêtes que PushService. */
export class FakeDb {
  settings = new Map<string, Record<string, unknown>>();
  subs: Sub[] = [];
  prefs: { user_id: string; event: string; enabled: boolean; scope: string }[] = [];
  messages: Record<string, any>[] = [];
  clicks: { message_id: string; subscription_id: string }[] = [];
  users = [
    { id: "admin", labels: ["admin"], status: true },
    { id: "agent", labels: ["agent"], status: true },
    { id: "agent2", labels: ["agent"], status: true },
    { id: "compta", labels: ["accounting"], status: true },
    { id: "client", labels: [], status: true },
  ];
  /** Réservations (documents) pour le segment « clients d'un départ ». */
  reservations: { userId: string; packageId: string; travelStart: string; status: string; packageTitle?: string }[] = [];
  tick = 0;
  sql: string[] = [];

  /** Évalue la condition générée par segmentWhere (mêmes morceaux de SQL, mêmes paramètres). */
  matchSegment(sql: string, params: any[]): (s: Sub) => boolean {
    const q = [...params];
    const tests: ((s: Sub) => boolean)[] = [(s) => s.audience === "public"];
    if (sql.includes("s.user_id IN (SELECT data->>'userId' FROM documents")) {
      const [packageId, travelStart, statuses] = q.splice(0, 3);
      const users = new Set(this.reservations.filter((r) => r.packageId === packageId && r.travelStart === travelStart && statuses.includes(r.status)).map((r) => r.userId));
      tests.push((s) => !!s.user_id && users.has(s.user_id));
    } else {
      tests.push((s) => s.marketing);
      if (sql.includes("(s.interests->>'omra')::boolean IS TRUE")) tests.push((s) => (s.interests as any)?.omra === true);
      if (sql.includes("s.interests->'destinations' ?|")) {
        const wanted: string[] = q.shift();
        tests.push((s) => ((s.interests as any)?.destinations ?? []).some((d: string) => wanted.includes(d)));
      }
    }
    if (sql.includes("s.lang = ANY")) {
      const langs: string[] = q.shift();
      tests.push((s) => langs.includes(s.lang));
    }
    return (s) => tests.every((t) => t(s));
  }

  query = vi.fn(async (text: string, p: any[] = []): Promise<{ rows: any[]; rowCount: number }> => {
    const sql = text.replace(/\s+/g, " ").trim();
    this.sql.push(sql);
    const res = (rows: any[] = [], rowCount = rows.length) => ({ rows, rowCount });
    const now = () => new Date(Date.UTC(2026, 10, 13, 10, 0, this.tick++));

    if (sql.startsWith("SELECT value FROM push_settings WHERE name = 'vapid'")) return res(this.settings.has("vapid") ? [{ value: this.settings.get("vapid") }] : []);
    if (sql.startsWith("SELECT value FROM push_settings WHERE name = 'config'")) return res(this.settings.has("config") ? [{ value: this.settings.get("config") }] : []);
    if (sql.startsWith("INSERT INTO push_settings") && sql.includes("'vapid'")) {
      if (sql.includes("DO NOTHING") && this.settings.has("vapid")) return res([], 0);
      this.settings.set("vapid", JSON.parse(p[0]));
      return res([], 1);
    }
    if (sql.startsWith("INSERT INTO push_settings") && sql.includes("'config'")) {
      this.settings.set("config", { ...(this.settings.get("config") ?? {}), ...JSON.parse(p[0]) });
      return res([], 1);
    }
    if (sql.startsWith("UPDATE push_settings SET value = value - 'subject'")) {
      const c = { ...(this.settings.get("config") ?? {}) };
      delete c.subject;
      this.settings.set("config", c);
      return res([], 1);
    }
    if (sql === "DELETE FROM push_subscriptions") {
      const n = this.subs.length;
      this.subs = [];
      return res([], n);
    }
    if (sql.startsWith("SELECT count(*) AS n FROM push_subscriptions")) return res([{ n: String(this.subs.length) }]);
    if (sql.startsWith("SELECT audience, count(*)")) {
      const groups = [...new Set(this.subs.map((s) => s.audience))];
      return res(groups.map((a) => ({ audience: a, n: String(this.subs.filter((s) => s.audience === a).length), failing: String(this.subs.filter((s) => s.audience === a && s.failure_count > 0).length) })));
    }
    if (sql.startsWith("SELECT count(*) AS n, coalesce(sum(sent_count)")) {
      return res([{ n: String(this.messages.length), sent: String(this.messages.reduce((s, m) => s + m.sent_count, 0)), clicked: String(this.messages.reduce((s, m) => s + m.clicked_count, 0)) }]);
    }
    if (sql.startsWith("SELECT id, user_id, audience, marketing, interests FROM push_subscriptions WHERE endpoint = $1")) {
      return res(this.subs.filter((s) => s.endpoint === p[0]).map((s) => ({ ...s })));
    }
    if (sql.startsWith("SELECT id, user_id, audience, marketing, interests, lang FROM push_subscriptions WHERE endpoint = $1")) {
      return res(this.subs.filter((s) => s.endpoint === p[0]).map((s) => ({ ...s })));
    }
    if (sql.startsWith("INSERT INTO push_subscriptions")) {
      const [id, endpoint, p256dh, auth, user_id, audience, lang, interests, user_agent, consent, vapid_key, marketing, consent_text] = p;
      let row = this.subs.find((s) => s.endpoint === endpoint);
      if (row) {
        Object.assign(row, { p256dh, auth, user_id, audience, lang, interests: JSON.parse(interests), user_agent, vapid_key, marketing, failure_count: 0, last_error: null, updated_at: now() });
        if (consent_text) row.consent_text = consent_text;
        if (consent) row.consent_at ??= now();
      } else {
        const t = now();
        row = { id, endpoint, p256dh, auth, user_id, audience, lang, interests: JSON.parse(interests), user_agent, consent_at: consent ? t : null, consent_text, marketing, vapid_key, created_at: t, updated_at: t, last_success_at: null, last_failure_at: null, failure_count: 0, last_error: null };
        this.subs.push(row);
      }
      return res([{ ...row }]);
    }
    if (sql.startsWith("DELETE FROM push_subscriptions WHERE user_id = $1 AND id NOT IN")) {
      const mine = this.subs.filter((s) => s.user_id === p[0]).sort((a, b) => b.updated_at.getTime() - a.updated_at.getTime());
      const keep = new Set(mine.slice(0, p[1]).map((s) => s.id));
      const before = this.subs.length;
      this.subs = this.subs.filter((s) => s.user_id !== p[0] || keep.has(s.id));
      return res([], before - this.subs.length);
    }
    if (sql.startsWith("SELECT id, auth FROM push_subscriptions WHERE endpoint = $1")) return res(this.subs.filter((s) => s.endpoint === p[0]).map((s) => ({ id: s.id, auth: s.auth })));
    if (sql.startsWith("DELETE FROM push_subscriptions WHERE endpoint = $1 AND id <> $2")) {
      this.subs = this.subs.filter((s) => !(s.endpoint === p[0] && s.id !== p[1]));
      return res();
    }
    if (sql.startsWith("UPDATE push_subscriptions SET endpoint = $2")) {
      const s = this.subs.find((x) => x.id === p[0])!;
      Object.assign(s, { endpoint: p[1], p256dh: p[2], auth: p[3] });
      return res([], 1);
    }
    if (sql.includes("FROM push_subscriptions WHERE user_id = $1 AND audience = 'staff'")) return res(this.subs.filter((s) => s.user_id === p[0] && s.audience === "staff"));
    if (sql.includes("FROM push_subscriptions WHERE user_id = $1 AND audience = 'public'")) return res(this.subs.filter((s) => s.user_id === p[0] && s.audience === "public"));
    if (sql.startsWith("UPDATE push_subscriptions SET marketing = $2, interests = $3::jsonb")) {
      const row = this.subs.find((x) => x.endpoint === p[0]);
      if (!row) return res([], 0);
      Object.assign(row, { marketing: p[1], interests: JSON.parse(p[2]), lang: p[3] ?? row.lang });
      return res([{ id: row.id, user_id: row.user_id, audience: row.audience }]);
    }
    if (sql.startsWith("UPDATE push_subscriptions SET marketing = false, interests = '{}'::jsonb")) {
      const row = this.subs.find((x) => x.id === p[0]);
      if (row) Object.assign(row, { marketing: false, interests: {} });
      return res([], row ? 1 : 0);
    }
    if (sql.startsWith("DELETE FROM push_subscriptions WHERE id = $1 AND user_id IS NULL AND audience = 'public'")) {
      this.subs = this.subs.filter((x) => !(x.id === p[0] && !x.user_id && x.audience === "public"));
      return res();
    }
    if (sql === "DELETE FROM push_subscriptions WHERE id = $1") {
      this.subs = this.subs.filter((x) => x.id !== p[0]);
      return res();
    }
    if (sql.startsWith("SELECT enabled FROM push_prefs WHERE user_id = $1 AND event = $2")) return res(this.prefs.filter((x) => x.user_id === p[0] && x.event === p[1]));
    // Campagnes : comptage et lots d'abonnés d'un segment.
    if (sql.startsWith("SELECT count(*)::int AS n FROM push_subscriptions s WHERE")) {
      const where = sql.slice(sql.indexOf("WHERE"));
      return res([{ n: this.subs.filter(this.matchSegment(where, p)).length }]);
    }
    if (sql.startsWith("SELECT s.id, s.endpoint, s.p256dh, s.auth, s.lang FROM push_subscriptions s WHERE s.id > $1")) {
      const [after, limit, ...seg] = p;
      const match = this.matchSegment(sql, seg);
      return res(this.subs.filter((x) => x.id > after && match(x)).sort((a, b) => (a.id < b.id ? -1 : 1)).slice(0, limit));
    }
    if (sql.startsWith("DELETE FROM push_subscriptions WHERE endpoint = $1")) {
      const before = this.subs.length;
      this.subs = this.subs.filter((s) => s.endpoint !== p[0]);
      return res([], before - this.subs.length);
    }
    if (sql.startsWith("DELETE FROM push_subscriptions WHERE id = $1 AND user_id = $2")) {
      const before = this.subs.length;
      this.subs = this.subs.filter((s) => !(s.id === p[0] && s.user_id === p[1]));
      return res([], before - this.subs.length);
    }
    if (sql.startsWith("SELECT event, enabled, scope FROM push_prefs WHERE user_id = $1")) return res(this.prefs.filter((x) => x.user_id === p[0]));
    if (sql.startsWith("INSERT INTO push_prefs")) {
      for (const x of JSON.parse(p[1])) {
        this.prefs = this.prefs.filter((y) => !(y.user_id === p[0] && y.event === x.event));
        this.prefs.push({ user_id: p[0], ...x });
      }
      return res();
    }
    if (sql.startsWith("SELECT DISTINCT u.id, u.labels FROM users u")) {
      return res(this.users.filter((u) => u.status && u.labels.some((l) => p[0].includes(l)) && this.subs.some((s) => s.user_id === u.id && s.audience === "staff")));
    }
    if (sql.startsWith("SELECT user_id, enabled, scope FROM push_prefs WHERE event = $1")) return res(this.prefs.filter((x) => x.event === p[0]));
    if (sql.startsWith("INSERT INTO push_messages (id, kind, title, body, image, url, link_url, campaign")) {
      const [id, title, body, image, url, link_url, campaign, segment, created_by, created_by_name] = p;
      const t = now();
      this.messages.push({ id, kind: "campaign", event: null, title, body, image, url, link_url, campaign, segment: JSON.parse(segment), status: "draft", dedupe_key: null, created_by, created_by_name, approved_by: null, approved_at: null, scheduled_at: null, sent_at: null, last_error: null, recipients: 0, sent_count: 0, failed_count: 0, clicked_count: 0, created_at: t, updated_at: t });
      return res([], 1);
    }
    if (sql.startsWith("INSERT INTO push_messages (id, kind, title, body, url, audience, segment, status, created_by)")) {
      const [id, title, body, url, segment, created_by] = p;
      this.messages.push({ id, kind: "test", title, body, url, segment: JSON.parse(segment), status: "sending", created_by, recipients: 0, sent_count: 0, failed_count: 0, clicked_count: 0 });
      return res([], 1);
    }
    if (sql.startsWith("SELECT id, title, body, image, url, link_url, campaign")) {
      const rows = this.messages.filter((m) => m.kind === "campaign" && (!sql.includes("WHERE id = $1") || m.id === p[0]));
      return res(rows.map((m) => ({ ...m })));
    }
    if (sql.startsWith("/* push:attribution */")) return res([]);
    if (sql.startsWith("UPDATE push_messages SET title = $2")) {
      const m = this.messages.find((x) => x.id === p[0])!;
      Object.assign(m, { title: p[1], body: p[2], image: p[3], url: p[4], link_url: p[5], segment: JSON.parse(p[6]) });
      if (m.status === "scheduled") Object.assign(m, { status: "draft", scheduled_at: null });
      return res([], 1);
    }
    if (sql.startsWith("DELETE FROM push_messages WHERE id = $1 AND kind = 'campaign'")) {
      this.messages = this.messages.filter((x) => x.id !== p[0]);
      return res([], 1);
    }
    if (sql.startsWith("UPDATE push_messages SET status = 'pending'")) {
      this.messages.find((x) => x.id === p[0])!.status = "pending";
      return res([], 1);
    }
    if (sql.startsWith("UPDATE push_messages SET status = 'scheduled'")) {
      Object.assign(this.messages.find((x) => x.id === p[0])!, { status: "scheduled", scheduled_at: p[1], approved_by: p[2], approved_at: now() });
      return res([], 1);
    }
    if (sql.startsWith("UPDATE push_messages SET status = 'cancelled'")) {
      const m = this.messages.find((x) => x.id === p[0] && p[1].includes(x.status));
      if (m) m.status = "cancelled";
      return res(m ? [{ id: m.id }] : []);
    }
    if (sql.startsWith("UPDATE push_messages SET status = 'failed', last_error = 'Envoi interrompu")) return res();
    if (sql.startsWith("UPDATE push_messages SET status = 'sending', updated_at = now() WHERE id = (SELECT")) {
      const due = this.messages
        .filter((m) => m.kind === "campaign" && m.status === "scheduled" && m.scheduled_at <= p[0])
        .sort((a, b) => a.scheduled_at - b.scheduled_at)[0];
      if (!due) return res([]);
      due.status = "sending";
      return res([{ ...due }]);
    }
    if (sql.startsWith("UPDATE push_messages SET updated_at = now() WHERE id = $1")) return res();
    if (sql.startsWith("UPDATE push_messages SET status = 'sent', sent_at = coalesce(sent_at, now())")) {
      Object.assign(this.messages.find((x) => x.id === p[0])!, { status: "sent", sent_at: now() });
      return res([], 1);
    }
    if (sql.startsWith("UPDATE push_messages SET status = 'failed', last_error = $2")) {
      Object.assign(this.messages.find((x) => x.id === p[0])!, { status: "failed", last_error: p[1] });
      return res([], 1);
    }
    if (sql.startsWith("SELECT count(*) FILTER (WHERE marketing)::int AS marketing")) {
      const pub = this.subs.filter((x) => x.audience === "public");
      const mk = pub.filter((x) => x.marketing);
      return res([{
        marketing: mk.length, service: pub.filter((x) => x.user_id).length, omra: mk.filter((x) => (x.interests as any)?.omra).length,
        fr: mk.filter((x) => x.lang === "fr").length, en: mk.filter((x) => x.lang === "en").length, ar: mk.filter((x) => x.lang === "ar").length,
      }]);
    }
    if (sql.startsWith("SELECT d AS id, count(*)::int AS n FROM push_subscriptions")) {
      const counts = new Map<string, number>();
      for (const x of this.subs.filter((y) => y.audience === "public" && y.marketing)) for (const d of (x.interests as any)?.destinations ?? []) counts.set(d, (counts.get(d) ?? 0) + 1);
      return res([...counts].map(([id, n]) => ({ id, n })));
    }
    if (sql.startsWith("SELECT r.data->>'packageId' AS package_id")) {
      const groups = new Map<string, any>();
      for (const r of this.reservations.filter((x) => p[0].includes(x.status))) {
        const k = `${r.packageId}|${r.travelStart}`;
        const g = groups.get(k) ?? { package_id: r.packageId, title: r.packageTitle ?? "", travel_start: r.travelStart, users: new Set<string>() };
        g.users.add(r.userId);
        groups.set(k, g);
      }
      return res([...groups.values()].map((g) => ({ ...g, clients: g.users.size, n: this.subs.filter((x) => x.audience === "public" && g.users.has(x.user_id)).length })));
    }
    if (sql.startsWith("INSERT INTO push_messages")) {
      const [id, kind, event, title, body, url, segment, dedupe_key, created_by, audience] = p;
      if (dedupe_key && this.messages.some((m) => m.dedupe_key === dedupe_key)) return res([], 0);
      this.messages.push({ id, kind, event, title, body, url, audience, segment: JSON.parse(segment), status: "sending", dedupe_key, created_by, recipients: 0, sent_count: 0, failed_count: 0, clicked_count: 0 });
      return res([{ id }]);
    }
    if (sql.startsWith("UPDATE push_messages SET status = 'sent'")) {
      for (const m of this.messages) if (p[0].includes(m.id)) m.status = "sent";
      return res();
    }
    if (sql.startsWith("SELECT id, endpoint, p256dh, auth, user_id FROM push_subscriptions WHERE audience = 'staff' AND user_id = ANY")) {
      return res(this.subs.filter((s) => s.audience === "staff" && p[0].includes(s.user_id)));
    }
    if (sql.startsWith("UPDATE push_messages SET recipients")) {
      const m = this.messages.find((x) => x.id === p[0])!;
      m.recipients += p[1];
      m.sent_count += p[2];
      m.failed_count += p[3];
      if (m.kind !== "campaign") m.status = p[2] > 0 || p[1] === 0 ? "sent" : "failed";
      return res([], 1);
    }
    if (sql.startsWith("UPDATE push_subscriptions SET last_success_at")) {
      for (const s of this.subs) if (p[0].includes(s.id)) Object.assign(s, { last_success_at: now(), failure_count: 0, last_error: null });
      return res();
    }
    if (sql.startsWith("DELETE FROM push_subscriptions WHERE id = ANY")) {
      this.subs = this.subs.filter((s) => !p[0].includes(s.id));
      return res();
    }
    if (sql.startsWith("UPDATE push_subscriptions SET last_failure_at")) {
      const s = this.subs.find((x) => x.id === p[0]);
      if (s) Object.assign(s, { last_failure_at: now(), failure_count: s.failure_count + 1, last_error: p[1] });
      return res();
    }
    if (sql.startsWith("DELETE FROM push_subscriptions WHERE failure_count >= $1")) {
      this.subs = this.subs.filter((s) => s.failure_count < p[0]);
      return res();
    }
    if (sql.startsWith("INSERT INTO push_clicks")) {
      if (!this.messages.some((m) => m.id === p[0]) || this.clicks.some((c) => c.message_id === p[0] && c.subscription_id === p[1])) return res([], 0);
      this.clicks.push({ message_id: p[0], subscription_id: p[1] });
      return res([{ id: this.clicks.length }]);
    }
    if (sql.startsWith("UPDATE push_messages SET clicked_count")) {
      this.messages.find((m) => m.id === p[0])!.clicked_count++;
      return res([], 1);
    }
    throw new Error(`requête inattendue : ${sql}`);
  });
}

export const config = {
  cookie: { secret: SESSION_SECRET },
  secrets: { encryptionKey: "" },
  apiPublicUrl: "https://api.followmetravel.ma",
  smtp: { from: "Follow Me Travel <noreply@followmetravel.ma>" },
  seo: { siteUrl: "https://www.followmetravel.ma" },
} as unknown as Config;

export const caller = (id: string, roles: Caller["roles"] = []): Caller => ({ id, name: id, roles, isAdmin: roles.includes("admin"), isStaff: roles.length > 0 });
export const ADMIN = caller("admin", ["admin"]);
export const AGENT = caller("agent", ["agent"]);
export const AGENT2 = caller("agent2", ["agent"]);
export const COMPTA = caller("compta", ["accounting"]);
export const CLIENT = caller("client");

export function setup(responses: Record<string, (TransportResponse | number)[]> = {}, agencyEmail = "contact@followmetravel.ma") {
  const db = new FakeDb();
  const { transport, calls } = fakeTransport(responses);
  const sender = new PushSender(transport);
  sender.sleep = async () => {};
  const audit = { record: vi.fn(async () => {}) };
  const agency = { get: vi.fn(async () => ({ email: agencyEmail })) };
  const svc = new PushService(config, db as unknown as DbService, sender, agency as never, audit as never);
  return { db, svc, calls, audit };
}

/** Abonne un appareil (navigateur simulé) pour ce compte. */
export async function device(svc: PushService, who: Caller | null, name: string, extra: Record<string, unknown> = {}) {
  const b = browserKeys();
  const view = await svc.subscribe(who, { subscription: { endpoint: `https://push.example.com/${name}`, keys: { p256dh: b.p256dh, auth: b.auth } }, ...extra }, "Mozilla/5.0 (Linux; Android 14) Chrome/131.0 Mobile");
  return { ...b, view, endpoint: `https://push.example.com/${name}` };
}

export const status = (e: unknown) => (e as HttpException).getStatus();

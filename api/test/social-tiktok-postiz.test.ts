import { HttpException } from "@nestjs/common";
import { describe, expect, it, vi } from "vitest";
import { decryptSecret, deriveEncryptionKey } from "../src/secrets/secrets.crypto";
import { GraphError } from "../src/social/meta.graph";
import { PostizClient, toPostizError } from "../src/social/postiz.client";
import {
  aggregateStatus, chunkPlan, contentRange, deriveSocialKey, followDelay, metricOfPostizLabel, networkOfPostiz, normalizePostizUrl,
  postizSettings, sanitizeTargetOptions, scrub, verifyState, POSTIZ_CLOUD_URL,
} from "../src/social/social.core";
import { SocialController } from "../src/social/social.controller";
import { INBOX_CAPTION_NOTE, STALE_PUBLISHING_MS, UNAUDITED_NOTICE } from "../src/social/social.publisher";
import { INBOX_NOTICE } from "../src/social/social.service";
import { TikTokClient, TikTokError, failReasonError, rawIdList, toTikTokError, type CreatorInfo } from "../src/social/tiktok.client";
import { MIN, S3, SESSION_SECRET, SITE, T0, admin, agent, approved, auditText, draft, setup, type Env } from "./social.helpers";

const TT_KEY = "awTESTclientKEY123";
const TT_SECRET = "TTsecret0123456789abcdefSECRETxyz";
const TT_ACCESS = "act.ACCESStoken0123456789abcdefghij!4321.va";
const TT_REFRESH = "rft.REFRESHtoken0123456789abcdefghij!4321.va";
const TT_ACCESS2 = "act.SECONDaccess0123456789abcdefghij!4321.va";
const TT_REFRESH2 = "rft.SECONDrefresh0123456789abcdefghij!4321.va";
const POSTIZ_KEY = "pzKEY0123456789abcdef0123456789abcdef";
const VIDEO = `${S3}/video-abc123.mp4`;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

const CREATOR: CreatorInfo = {
  avatarUrl: "https://p16.tiktokcdn.com/avatar.jpg",
  username: "followmetravel",
  nickname: "Follow Me Travel",
  privacyLevelOptions: ["PUBLIC_TO_EVERYONE", "MUTUAL_FOLLOW_FRIENDS", "SELF_ONLY"],
  commentDisabled: false,
  duetDisabled: false,
  stitchDisabled: true,
  maxVideoPostDurationSec: 600,
};

const SECRETS = new RegExp([TT_SECRET, TT_ACCESS, TT_REFRESH, TT_ACCESS2, TT_REFRESH2, POSTIZ_KEY].map((s) => s.replace(/[.!]/g, "\\$&")).join("|"));

const rendered = (env: Env, over: Record<string, unknown> = {}) =>
  env.db.t("social_videos").push({ id: "abc123", status: "done", video_url: VIDEO, thumbnail_url: `${S3}/video-abc123.jpg`, duration: 21.5, ...over });

async function configureTikTok(env: Env, over: Record<string, unknown> = {}) {
  return env.social.saveSettings({ tiktokClientKey: TT_KEY, tiktokClientSecret: TT_SECRET, plans: { tiktok: { enabled: true } }, ...over }, admin);
}

/** Connexion TikTok complète (client bouchonné) : compte open-1. */
async function connectTikTok(env: Env, opts: { scopes?: string[]; settings?: Record<string, unknown> } = {}) {
  await configureTikTok(env, opts.settings);
  const { url } = await env.social.tiktokConnectUrl(admin, SITE);
  const state = new URL(url).searchParams.get("state")!;
  const exchange = vi.spyOn(env.tiktok, "exchangeCode").mockResolvedValue({
    accessToken: TT_ACCESS,
    expiresAt: new Date(T0 + 2 * HOUR),
    refreshToken: TT_REFRESH,
    refreshExpiresAt: new Date(T0 + 180 * DAY),
    openId: "open-1",
    scopes: opts.scopes ?? ["user.info.basic", "video.upload", "video.publish"],
  });
  vi.spyOn(env.tiktok, "userInfo").mockResolvedValue({ openId: "open-1", displayName: "Follow Me Travel", avatarUrl: "https://p16.tiktokcdn.com/a.jpg" });
  vi.spyOn(env.tiktok, "creatorInfo").mockResolvedValue(CREATOR);
  const back = await env.social.handleTikTokCallback({ code: "code-ok", state }, "admin1");
  return { back, exchange, state };
}

function stubPublishing(env: Env, statuses: { status: string; failReason?: string | null; postIds?: string[] }[]) {
  const initInbox = vi.spyOn(env.tiktok, "initInbox").mockResolvedValue({ publishId: "v_inbox_1", uploadUrl: "https://open-upload.tiktokapis.com/video/?upload_id=1" });
  const initDirect = vi.spyOn(env.tiktok, "initDirect").mockResolvedValue({ publishId: "v_pub_1", uploadUrl: "https://open-upload.tiktokapis.com/video/?upload_id=2" });
  const upload = vi.spyOn(env.tiktok, "upload").mockResolvedValue();
  const status = vi.spyOn(env.tiktok, "status");
  for (const s of statuses.slice(0, -1)) status.mockResolvedValueOnce({ failReason: null, postIds: [], ...s });
  const last = statuses[statuses.length - 1];
  if (last) status.mockResolvedValue({ failReason: null, postIds: [], ...last });
  return { initInbox, initDirect, upload, status };
}

const tiktokTarget = (env: Env) => env.db.t("social_post_targets").find((t) => t.network === "tiktok")!;

/* ── Règles pures ─────────────────────────────────────────────────────── */

describe("règles pures TikTok / Postiz", () => {
  it("découpage FILE_UPLOAD : un envoi sous 5 Mo ou sous un morceau, sinon floor(taille / 10 Mo), le dernier absorbe le reste", () => {
    const MB = 1024 * 1024;
    expect(chunkPlan(3 * MB)).toMatchObject({ videoSize: 3 * MB, chunkSize: 3 * MB, totalChunkCount: 1, ranges: [[0, 3 * MB - 1]] });
    expect(chunkPlan(7 * MB)).toMatchObject({ chunkSize: 7 * MB, totalChunkCount: 1 });
    const p = chunkPlan(25 * MB);
    expect(p).toMatchObject({ chunkSize: 10 * MB, totalChunkCount: 2 });
    expect(p.ranges).toEqual([[0, 10 * MB - 1], [10 * MB, 25 * MB - 1]]); // dernier morceau : 15 Mo
    expect(chunkPlan(20 * MB).ranges).toEqual([[0, 10 * MB - 1], [10 * MB, 20 * MB - 1]]);
    expect(contentRange([0, 30567099], 30567100)).toBe("bytes 0-30567099/30567100");
    expect(() => chunkPlan(0)).toThrow();
  });

  it("réglages de cible TikTok : noms camelCase ou de l'API, défauts « interactions désactivées », pas de contenu de marque privé", () => {
    expect(sanitizeTargetOptions("tiktok", undefined)).toEqual({
      privacyLevel: null, disableComment: true, disableDuet: true, disableStitch: true,
      brandContentToggle: false, brandOrganicToggle: false, videoCoverTimestampMs: null, isAigc: false,
    });
    expect(sanitizeTargetOptions("tiktok", { privacy_level: "PUBLIC_TO_EVERYONE", disable_comment: false, brand_organic_toggle: true, video_cover_timestamp_ms: 1500 })).toMatchObject({
      privacyLevel: "PUBLIC_TO_EVERYONE", disableComment: false, brandOrganicToggle: true, videoCoverTimestampMs: 1500,
    });
    expect(sanitizeTargetOptions("tiktok", { allowDuet: true }, { privacyLevel: "SELF_ONLY" })).toMatchObject({ privacyLevel: "SELF_ONLY", disableDuet: false });
    expect(sanitizeTargetOptions("tiktok", { privacyLevel: "EVERYBODY" })).toHaveProperty("error");
    expect(sanitizeTargetOptions("tiktok", { brandContentToggle: true, privacyLevel: "SELF_ONLY" })).toMatchObject({ error: expect.stringContaining("contenu de marque") });
    expect(sanitizeTargetOptions("tiktok", { disableComment: "oui" })).toHaveProperty("error");
    expect(sanitizeTargetOptions("youtube", { title: "Bali", visibility: "unlisted" })).toEqual({ title: "Bali", visibility: "unlisted" });
    expect(sanitizeTargetOptions("youtube", { title: "x" })).toHaveProperty("error");
  });

  it("réglages Postiz par fournisseur (__type) ; TikTok : choix de l'éditeur traduits, UPLOAD en mode brouillon", () => {
    const ctx = { postTitle: "Promo Bali", options: {}, link: `${SITE}/go/Ab12Cd3`, hasMedia: false, tiktokMode: "direct" as const };
    expect(postizSettings("facebook", ctx)).toEqual({ __type: "facebook", url: `${SITE}/go/Ab12Cd3` });
    expect(postizSettings("facebook", { ...ctx, hasMedia: true })).toEqual({ __type: "facebook" });
    expect(postizSettings("instagram-standalone", ctx)).toEqual({ __type: "instagram-standalone", post_type: "post" });
    expect(postizSettings("x", ctx)).toEqual({ __type: "x", who_can_reply_post: "everyone" });
    expect(postizSettings("linkedin-page", ctx)).toEqual({ __type: "linkedin-page", post_as_images_carousel: false });
    expect(postizSettings("youtube", { ...ctx, options: { visibility: "unlisted" } })).toEqual({ __type: "youtube", title: "Promo Bali", type: "unlisted", selfDeclaredMadeForKids: "no", tags: [] });
    const options = { privacyLevel: "MUTUAL_FOLLOW_FRIENDS", disableComment: false, disableDuet: true, disableStitch: false, brandContentToggle: true, brandOrganicToggle: false, isAigc: false };
    expect(postizSettings("tiktok", { ...ctx, options })).toEqual({
      __type: "tiktok", privacy_level: "MUTUAL_FOLLOW_FRIENDS", duet: false, stitch: true, comment: true, autoAddMusic: "no",
      brand_content_toggle: true, brand_organic_toggle: false, video_made_with_ai: false, content_posting_method: "DIRECT_POST",
    });
    expect(postizSettings("tiktok", { ...ctx, tiktokMode: "inbox" })).toMatchObject({ content_posting_method: "UPLOAD", privacy_level: "SELF_ONLY" });
  });

  it("Postiz : URL https publique uniquement, réseaux reconnus, métriques par libellé ; suivi à délai croissant", () => {
    expect(normalizePostizUrl(undefined)).toBe(POSTIZ_CLOUD_URL);
    expect(normalizePostizUrl("https://postiz.example.com/api/public/v1/")).toBe("https://postiz.example.com/api/public/v1");
    for (const bad of ["http://postiz.example.com/api", "https://localhost/api", "https://10.0.0.5/api", "https://192.168.1.2/x", "https://user:pw@postiz.example.com", "https://postiz/api", "ftp://x.y"]) {
      expect(normalizePostizUrl(bad)).toHaveProperty("error");
    }
    expect(["instagram-standalone", "linkedin-page", "x", "tiktok", "youtube", "facebook", "reddit"].map(networkOfPostiz)).toEqual(["instagram", "linkedin", "x", "tiktok", "youtube", "facebook", null]);
    expect(["Impressions", "Likes", "Comments", "Shares", "Saves", "Followers"].map(metricOfPostizLabel)).toEqual(["impressions", "likes", "comments", "shares", "saves", null]);
    expect(followDelay(0)).toBe(30_000);
    expect(followDelay(10 * MIN)).toBe(200_000);
    expect(followDelay(10 * HOUR)).toBe(15 * MIN);
  });

  it("statut agrégé : « sent_to_inbox » (brouillon TikTok) passe après les actions en cours, avant « published »", () => {
    expect(aggregateStatus(["published", "sent_to_inbox"], "scheduled")).toBe("sent_to_inbox");
    expect(aggregateStatus(["scheduled", "sent_to_inbox"], "scheduled")).toBe("scheduled");
    expect(aggregateStatus(["approved", "sent_to_inbox"], "scheduled")).toBe("approved");
  });

  it("nettoyage : jetons TikTok (act. / rft.), secrets en corps JSON ou en paramètre, en-tête Authorization", () => {
    const text = scrub(`bad ${TT_ACCESS} and ${TT_REFRESH} "client_secret":"${TT_SECRET}" refresh_token=${TT_REFRESH} Authorization: ${POSTIZ_KEY}`);
    expect(text).not.toMatch(SECRETS);
  });
});

/* ── Client TikTok (fetch bouchonné) ──────────────────────────────────── */

describe("client TikTok : appels construits selon la doc", () => {
  function client(replies: (Record<string, unknown> | Response | string)[]) {
    const c = new TikTokClient();
    c.sleep = async () => {};
    const calls: { url: URL; method: string; headers: Record<string, string>; body: any }[] = [];
    c.fetchImpl = vi.fn(async (url: string, init: RequestInit) => {
      const headers = init.headers as Record<string, string>;
      calls.push({ url: new URL(url), method: String(init.method), headers, body: init.body });
      const next = replies.shift();
      if (next instanceof Response) return next;
      return new Response(typeof next === "string" ? next : JSON.stringify(next ?? {}), { status: 200 });
    }) as never;
    return { c, calls };
  }

  it("autorisation : client_key, scopes séparés par des virgules, response_type=code, redirect_uri, state", () => {
    const url = new URL(new TikTokClient().authorizeUrl(TT_KEY, "https://api.test/v1/social/tiktok/callback", "st.mac"));
    expect(url.origin + url.pathname).toBe("https://www.tiktok.com/v2/auth/authorize/");
    expect(Object.fromEntries(url.searchParams)).toEqual({
      client_key: TT_KEY, scope: "user.info.basic,video.upload,video.publish", response_type: "code", redirect_uri: "https://api.test/v1/social/tiktok/callback", state: "st.mac",
    });
  });

  it("jetons : POST /v2/oauth/token/ en form-urlencoded (code puis refresh_token), expirations calculées depuis expires_in", async () => {
    const reply = (access: string, refresh: string) => ({ access_token: access, expires_in: 7200, refresh_token: refresh, refresh_expires_in: 15_552_000, open_id: "open-1", scope: "user.info.basic,video.upload", token_type: "Bearer" });
    const { c, calls } = client([reply(TT_ACCESS, TT_REFRESH), reply(TT_ACCESS2, TT_REFRESH2)]);
    const app = { clientKey: TT_KEY, clientSecret: TT_SECRET };
    const t = await c.exchangeCode(app, "CODE", "https://api.test/v1/social/tiktok/callback", T0);
    expect(t).toMatchObject({ accessToken: TT_ACCESS, refreshToken: TT_REFRESH, openId: "open-1", scopes: ["user.info.basic", "video.upload"] });
    expect(t.expiresAt.getTime() - T0).toBe(2 * HOUR);
    expect(t.refreshExpiresAt.getTime() - T0).toBe(180 * DAY);
    expect(calls[0].url.toString()).toBe("https://open.tiktokapis.com/v2/oauth/token/");
    expect(calls[0].headers["Content-Type"]).toBe("application/x-www-form-urlencoded");
    expect(Object.fromEntries(new URLSearchParams(String(calls[0].body)))).toEqual({
      client_key: TT_KEY, client_secret: TT_SECRET, code: "CODE", grant_type: "authorization_code", redirect_uri: "https://api.test/v1/social/tiktok/callback",
    });
    const r = await c.refresh(app, TT_REFRESH, T0);
    expect(r.refreshToken).toBe(TT_REFRESH2); // rotation : nouveau refresh token
    expect(Object.fromEntries(new URLSearchParams(String(calls[1].body)))).toEqual({ client_key: TT_KEY, client_secret: TT_SECRET, grant_type: "refresh_token", refresh_token: TT_REFRESH });
    expect(calls.every((x) => !x.url.toString().includes(TT_SECRET))).toBe(true);
  });

  it("erreur OAuth (invalid_grant) : classée « auth », message sans secret", async () => {
    const { c } = client([new Response(JSON.stringify({ error: "invalid_grant", error_description: `bad refresh ${TT_REFRESH}`, log_id: "x" }), { status: 400 })]);
    const err = await c.refresh({ clientKey: TT_KEY, clientSecret: TT_SECRET }, TT_REFRESH).catch((e) => e);
    expect(err).toBeInstanceOf(TikTokError);
    expect(err).toMatchObject({ kind: "auth", apiCode: "invalid_grant" });
    expect(err.message).not.toMatch(SECRETS);
  });

  it("profil et creator_info : jeton en en-tête Bearer ; erreur renvoyée en HTTP 200 (spam_risk) reconnue", async () => {
    const { c, calls } = client([
      { data: { user: { open_id: "open-1", display_name: "FMT", avatar_url: "https://a" } }, error: { code: "ok", message: "" } },
      { data: {
        creator_avatar_url: "https://a", creator_username: "fmt", creator_nickname: "FMT", privacy_level_options: ["PUBLIC_TO_EVERYONE", "SELF_ONLY", "AUTRE"],
        comment_disabled: true, duet_disabled: false, stitch_disabled: false, max_video_post_duration_sec: 300,
      }, error: { code: "ok" } },
      { data: {}, error: { code: "spam_risk_too_many_posts", message: "daily cap" } },
    ]);
    expect(await c.userInfo(TT_ACCESS)).toEqual({ openId: "open-1", displayName: "FMT", avatarUrl: "https://a" });
    expect(calls[0].url.pathname).toBe("/v2/user/info/");
    expect(calls[0].url.searchParams.get("fields")).toBe("open_id,avatar_url,display_name");
    expect(calls[0].headers.Authorization).toBe(`Bearer ${TT_ACCESS}`);
    expect(calls[0].url.toString()).not.toContain(TT_ACCESS);
    const info = await c.creatorInfo(TT_ACCESS);
    expect(calls[1]).toMatchObject({ method: "POST" });
    expect(calls[1].url.pathname).toBe("/v2/post/publish/creator_info/query/");
    expect(calls[1].headers["Content-Type"]).toBe("application/json; charset=UTF-8");
    expect(info).toMatchObject({ username: "fmt", privacyLevelOptions: ["PUBLIC_TO_EVERYONE", "SELF_ONLY"], commentDisabled: true, maxVideoPostDurationSec: 300 });
    await expect(c.creatorInfo(TT_ACCESS)).rejects.toMatchObject({ kind: "rejected", apiCode: "spam_risk_too_many_posts", message: expect.stringContaining("limite quotidienne") });
  });

  it("init direct / brouillon : post_info et source_info FILE_UPLOAD (taille, morceau, nombre de morceaux)", async () => {
    const { c, calls } = client([
      { data: { publish_id: "v_pub_1", upload_url: "https://open-upload.tiktokapis.com/video/?upload_id=1" }, error: { code: "ok" } },
      { data: { publish_id: "v_inbox_1", upload_url: "https://open-upload.tiktokapis.com/video/?upload_id=2" }, error: { code: "ok" } },
    ]);
    const size = 25 * 1024 * 1024;
    const postInfo = { title: "Bali #voyage", privacy_level: "SELF_ONLY" as const, disable_comment: true, disable_duet: true, disable_stitch: true, brand_content_toggle: false, brand_organic_toggle: true, video_cover_timestamp_ms: 1500 };
    expect(await c.initDirect(TT_ACCESS, postInfo, size)).toEqual({ publishId: "v_pub_1", uploadUrl: "https://open-upload.tiktokapis.com/video/?upload_id=1" });
    expect(calls[0].url.pathname).toBe("/v2/post/publish/video/init/");
    expect(JSON.parse(calls[0].body)).toEqual({ post_info: postInfo, source_info: { source: "FILE_UPLOAD", video_size: size, chunk_size: 10 * 1024 * 1024, total_chunk_count: 2 } });
    await c.initInbox(TT_ACCESS, 1000);
    expect(calls[1].url.pathname).toBe("/v2/post/publish/inbox/video/init/");
    expect(JSON.parse(calls[1].body)).toEqual({ source_info: { source: "FILE_UPLOAD", video_size: 1000, chunk_size: 1000, total_chunk_count: 1 } });
  });

  it("envoi par morceaux : PUT dans l'ordre, Content-Type / Content-Length / Content-Range, sans jeton ; 403 → adresse expirée", async () => {
    const MB = 1024 * 1024;
    const video = Buffer.alloc(21 * MB, 7);
    const { c, calls } = client([new Response("", { status: 206 }), new Response("", { status: 201 })]);
    await c.upload("https://open-upload.tiktokapis.com/video/?upload_id=1", video);
    expect(calls.map((x) => x.method)).toEqual(["PUT", "PUT"]);
    expect(calls.map((x) => x.headers["Content-Range"])).toEqual([`bytes 0-${10 * MB - 1}/${21 * MB}`, `bytes ${10 * MB}-${21 * MB - 1}/${21 * MB}`]);
    expect(calls.map((x) => x.headers["Content-Length"])).toEqual([String(10 * MB), String(11 * MB)]);
    expect(calls.map((x) => (x.body as Uint8Array).length)).toEqual([10 * MB, 11 * MB]);
    expect(calls[0].headers["Content-Type"]).toBe("video/mp4");
    expect(calls[0].headers.Authorization).toBeUndefined();
    const expired = client([new Response("{}", { status: 403 })]);
    await expect(expired.c.upload("https://open-upload.tiktokapis.com/x", Buffer.alloc(10))).rejects.toMatchObject({ kind: "transient" });
  });

  it("statut : identifiants int64 relevés sans perte de précision ; raisons d'échec classées", async () => {
    const raw = '{"data":{"status":"PUBLISH_COMPLETE","publicaly_available_post_id":[7312345678901234567],"uploaded_bytes":10000},"error":{"code":"ok"}}';
    const { c, calls } = client([raw]);
    expect(await c.status(TT_ACCESS, "v_pub_1")).toEqual({ status: "PUBLISH_COMPLETE", failReason: null, postIds: ["7312345678901234567"] });
    expect(JSON.parse(calls[0].body)).toEqual({ publish_id: "v_pub_1" });
    expect(rawIdList('{"x":1}', "publicaly_available_post_id")).toEqual([]);
    expect(failReasonError("duration_check_failed")).toMatchObject({ kind: "rejected", message: expect.stringContaining("durée") });
    expect(failReasonError("internal").kind).toBe("transient");
    expect(failReasonError("spam_risk_text").kind).toBe("rejected");
  });

  it("erreurs API classées : jeton, scope, limite, refus définitifs, serveur", () => {
    expect(toTikTokError(401, { error: { code: "access_token_invalid" } }).kind).toBe("auth");
    expect(toTikTokError(401, { error: { code: "scope_not_authorized" } }).kind).toBe("permission");
    expect(toTikTokError(429, { error: { code: "rate_limit_exceeded" } }).kind).toBe("rate");
    expect(toTikTokError(403, { error: { code: "unaudited_client_can_only_post_to_private_accounts" } })).toMatchObject({ kind: "rejected", message: expect.stringContaining("compte TikTok privé") });
    expect(toTikTokError(403, { error: { code: "privacy_level_option_mismatch" } }).kind).toBe("rejected");
    expect(toTikTokError(403, { error: { code: "reached_active_user_cap" } }).kind).toBe("rejected");
    expect(toTikTokError(500, { error: { code: "internal_error" } }).kind).toBe("transient");
    expect(toTikTokError(502, {}).kind).toBe("transient");
  });

  it("mesure (video.list) : POST /v2/video/query/ avec fields et filters.video_ids", async () => {
    const { c, calls } = client([{ data: { videos: [{ id: "7312345678901234567", view_count: 1200, like_count: 80, comment_count: 4, share_count: 9 }] }, error: { code: "ok" } }]);
    const m = await c.videoMetrics(TT_ACCESS, ["7312345678901234567"]);
    expect(calls[0].url.pathname).toBe("/v2/video/query/");
    expect(calls[0].url.searchParams.get("fields")).toBe("id,view_count,like_count,comment_count,share_count");
    expect(JSON.parse(calls[0].body)).toEqual({ filters: { video_ids: ["7312345678901234567"] } });
    expect(m.get("7312345678901234567")).toEqual({ impressions: 1200, reach: null, likes: 80, comments: 4, shares: 9, saves: null, clicks: null });
  });
});

/* ── Réglages ─────────────────────────────────────────────────────────── */

describe("réglages TikTok et Postiz", () => {
  it("client secret TikTok et clé Postiz : chiffrés, jamais renvoyés (défini + 4 derniers caractères)", async () => {
    const env = setup();
    const view = await env.social.saveSettings({ tiktokClientKey: TT_KEY, tiktokClientSecret: TT_SECRET, tiktokMode: "direct", tiktokAudited: true, postizApiKey: POSTIZ_KEY }, admin);
    expect(view).toMatchObject({
      tiktokClientKey: TT_KEY, tiktokClientSecretSet: true, tiktokClientSecretLast4: "Txyz", tiktokClientSecretUnreadable: false,
      tiktokRedirectUri: "https://api.test/v1/social/tiktok/callback", tiktokMode: "direct", tiktokAudited: true, tiktokConfigured: true,
      postizApiKeySet: true, postizApiKeyLast4: "cdef", postizBaseUrl: POSTIZ_CLOUD_URL, postizAppUrl: "https://platform.postiz.com",
      appDomain: "api.test",
    });
    expect(JSON.stringify(view)).not.toMatch(SECRETS);
    expect(JSON.stringify(env.db.t("social_settings"))).not.toMatch(SECRETS);
    expect(auditText(env)).not.toMatch(SECRETS);
    expect((await env.social.tiktokApp())?.clientSecret).toBe(TT_SECRET);
    expect((await env.social.postizConfig())?.apiKey).toBe(POSTIZ_KEY);
    const cleared = await env.social.saveSettings({ tiktokClientSecret: null, postizApiKey: "" }, admin);
    expect(cleared).toMatchObject({ tiktokClientSecretSet: false, tiktokClientSecretLast4: null, postizApiKeySet: false, tiktokConfigured: false });
    await expect(env.social.saveSettings({ tiktokClientKey: "clé invalide !" }, admin)).rejects.toMatchObject({ status: 400 });
    await expect(env.social.saveSettings({ tiktokMode: "auto" }, admin)).rejects.toMatchObject({ status: 400 });
    await expect(env.social.saveSettings({ tiktokAudited: "oui" }, admin)).rejects.toMatchObject({ status: 400 });
    await expect(env.social.saveSettings({ postizBaseUrl: "http://127.0.0.1:5000" }, admin)).rejects.toMatchObject({ status: 400 });
    expect((await env.social.saveSettings({ postizBaseUrl: "https://postiz.example.com/api/public/v1" }, admin)).postizAppUrl).toBe("https://postiz.example.com");
  });

  it("secret indéchiffrable (clé du serveur changée) : signalé, jamais utilisé", async () => {
    const env = setup();
    await env.social.saveSettings({ tiktokClientKey: TT_KEY, tiktokClientSecret: TT_SECRET }, admin);
    const row = env.db.t("social_settings").find((r) => r.name === "tiktok_app")!;
    row.value = { ...row.value, secretEnc: row.value.secretEnc.replace(/.{4}$/, "AAAA") };
    vi.spyOn((env.social as any).logger, "warn").mockImplementation(() => {});
    expect((await env.social.settingsView()).tiktokClientSecretUnreadable).toBe(true);
    expect(await env.social.tiktokApp()).toBeNull();
  });

  it("fournisseur par réseau : direct seulement pour Meta et TikTok, compte Postiz obligatoire et du bon réseau", async () => {
    const env = setup();
    await expect(env.social.saveSettings({ providers: { linkedin: { provider: "direct" } } }, admin)).rejects.toMatchObject({ status: 400 });
    await expect(env.social.saveSettings({ providers: { linkedin: { provider: "postiz" } } }, admin)).rejects.toMatchObject({ response: { message: expect.stringContaining("compte Postiz") } });
    await expect(env.social.saveSettings({ providers: { linkedin: { provider: "buffer" } } }, admin)).rejects.toMatchObject({ status: 400 });
    vi.spyOn(env.postiz, "integrations").mockResolvedValue([
      { id: "li-1", name: "Follow Me Travel", identifier: "linkedin-page", picture: "https://p/li.png", disabled: false, refreshNeeded: false, profile: "fmt", customer: null },
      { id: "x-1", name: "@fmt", identifier: "x", picture: null, disabled: false, refreshNeeded: false, profile: "fmt", customer: null },
    ]);
    await expect(env.social.saveSettings({ postizApiKey: POSTIZ_KEY, providers: { linkedin: { provider: "postiz", postizIntegrationId: "x-1" } } }, admin))
      .rejects.toMatchObject({ response: { message: expect.stringContaining("pas LinkedIn") } });
    // Forme alternative : dans plans[réseau].
    const view = await env.social.saveSettings({ postizApiKey: POSTIZ_KEY, plans: { linkedin: { enabled: true, provider: "postiz", postizIntegrationId: "li-1" } } }, admin);
    expect(view.providers.linkedin).toEqual({ provider: "postiz", postizIntegrationId: "li-1", postizIdentifier: "linkedin-page", postizName: "Follow Me Travel", postizPicture: "https://p/li.png" });
    expect(view.networks.find((n) => n.network === "linkedin")).toMatchObject({ provider: "postiz", mode: "auto", autoAvailable: true, directAvailable: false, postizName: "Follow Me Travel" });
    expect(view.providers.facebook.provider).toBe("direct");
    expect(view.providers.youtube.provider).toBe("manual");
    // Sans clé Postiz : retour au mode manuel.
    expect((await env.social.saveSettings({ postizApiKey: null }, admin)).networks.find((n) => n.network === "linkedin")!.mode).toBe("manual");
  });
});

/* ── Connexion TikTok ─────────────────────────────────────────────────── */

describe("connexion TikTok (OAuth, state de Meta réutilisé)", () => {
  it("URL d'autorisation : app à configurer d'abord ; client_key, scopes, redirect_uri de l'API, state signé ≈ 10 min ; video.list si activé", async () => {
    const env = setup();
    await expect(env.social.tiktokConnectUrl(admin)).rejects.toMatchObject({ status: 400 });
    await configureTikTok(env);
    const { url, expiresAt } = await env.social.tiktokConnectUrl(admin, "https://evil.example");
    const u = new URL(url);
    expect(u.origin + u.pathname).toBe("https://www.tiktok.com/v2/auth/authorize/");
    expect(u.searchParams.get("client_key")).toBe(TT_KEY);
    expect(u.searchParams.get("redirect_uri")).toBe("https://api.test/v1/social/tiktok/callback");
    expect(u.searchParams.get("scope")).toBe("user.info.basic,video.upload,video.publish");
    expect(url).not.toContain(TT_SECRET);
    expect(Date.parse(expiresAt) - T0).toBe(10 * MIN);
    const st = verifyState(deriveSocialKey(SESSION_SECRET, "oauth-state"), u.searchParams.get("state"), T0)!;
    expect(st).toMatchObject({ uid: "admin1", origin: "https://www.followmetravel.ma" });
    await env.social.saveSettings({ tiktokVideoList: true }, admin);
    expect(new URL((await env.social.tiktokConnectUrl(admin)).url).searchParams.get("scope")).toBe("user.info.basic,video.upload,video.publish,video.list");
  });

  it("parcours complet : échange, profil, jetons d'accès et de rafraîchissement chiffrés, retour tiktok=connected", async () => {
    const env = setup();
    const { back, exchange } = await connectTikTok(env);
    expect(back).toBe("https://www.followmetravel.ma/dashboard/reseaux?tab=connexions&tiktok=connected");
    expect(exchange).toHaveBeenCalledWith({ clientKey: TT_KEY, clientSecret: TT_SECRET }, "code-ok", "https://api.test/v1/social/tiktok/callback", T0);
    const [row] = env.db.t("social_accounts");
    expect(row).toMatchObject({ network: "tiktok", external_id: "open-1", name: "Follow Me Travel", status: "connected", meta: { username: "followmetravel" } });
    const key = deriveEncryptionKey("", SESSION_SECRET);
    expect(decryptSecret(key, "social_accounts:tiktok:open-1", row.token_enc)).toBe(TT_ACCESS);
    expect(decryptSecret(key, "social_accounts:tiktok:open-1:refresh", row.refresh_token_enc)).toBe(TT_REFRESH);
    expect(() => decryptSecret(key, "social_accounts:tiktok:open-1", row.refresh_token_enc)).toThrow(); // usages séparés
    const { accounts } = await env.social.listAccounts();
    expect(accounts[0]).toMatchObject({ network: "tiktok", username: "followmetravel", expiresAt: new Date(T0 + 180 * DAY).toISOString(), accessTokenExpiresAt: new Date(T0 + 2 * HOUR).toISOString(), expiresSoon: false });
    expect(JSON.stringify(accounts)).not.toMatch(SECRETS);
    expect(auditText(env)).toContain("Compte TikTok connecté");
    expect(auditText(env)).not.toMatch(SECRETS);
    expect((await env.social.settingsView()).networks.find((n) => n.network === "tiktok")).toMatchObject({ mode: "auto", provider: "direct" });
  });

  it("state invalide, rejoué, d'un autre admin, state Meta ; refus TikTok ; autorisations décochées ; échange en échec (sans secret dans le journal)", async () => {
    const env = setup();
    const err = (reason: string) => `https://www.followmetravel.ma/dashboard/reseaux?tab=connexions&tiktok=error&reason=${reason}`;
    const { state } = await connectTikTok(env);
    expect(await env.social.handleTikTokCallback({ code: "c", state }, "admin1")).toBe(err("state")); // rejoué
    expect(await env.social.handleTikTokCallback({ code: "c", state: "x.y" }, "admin1")).toBe(err("state"));
    const fresh = async () => new URL((await env.social.tiktokConnectUrl(admin, SITE)).url).searchParams.get("state")!;
    expect(await env.social.handleTikTokCallback({ code: "c", state: await fresh() }, "admin2")).toBe(err("state"));
    // Un state Meta (autre nonce) n'ouvre pas la connexion TikTok.
    await env.social.saveSettings({ metaAppId: "1234567890", metaAppSecret: "0123456789abcdef0123456789abcdef" }, admin);
    const metaState = new URL((await env.social.connectUrl(admin, SITE)).url).searchParams.get("state")!;
    expect(await env.social.handleTikTokCallback({ code: "c", state: metaState }, "admin1")).toBe(err("state"));
    expect(await env.social.handleTikTokCallback({ error: "access_denied", state: await fresh() }, "admin1")).toBe(err("denied"));
    (env.tiktok.exchangeCode as any).mockResolvedValueOnce({ accessToken: TT_ACCESS2, expiresAt: new Date(T0 + HOUR), refreshToken: TT_REFRESH2, refreshExpiresAt: new Date(T0 + DAY), openId: "open-1", scopes: ["user.info.basic"] });
    expect(await env.social.handleTikTokCallback({ code: "c", state: await fresh() }, "admin1")).toBe(err("scope"));
    // Échange réel (fetch bouchonné) : TikTok recopie le secret et le code dans son message.
    (env.tiktok.exchangeCode as any).mockImplementationOnce((...args: unknown[]) => (TikTokClient.prototype.exchangeCode as any).apply(env.tiktok, args));
    env.tiktok.fetchImpl = vi.fn(async () => new Response(JSON.stringify({ error: "invalid_request", error_description: `bad ${TT_SECRET} for c0de-XYZ`, log_id: "1" }), { status: 400 })) as never;
    const warn = vi.spyOn((env.social as any).logger, "warn").mockImplementation(() => {});
    expect(await env.social.handleTikTokCallback({ code: "c0de-XYZ", state: await fresh() }, "admin1")).toBe(err("exchange"));
    expect(JSON.stringify(warn.mock.calls)).toContain("TikTok a refusé la requête");
    expect(JSON.stringify(warn.mock.calls)).not.toMatch(SECRETS);
    expect(JSON.stringify(warn.mock.calls)).not.toContain("c0de-XYZ");
    const s = await fresh();
    await env.social.saveSettings({ tiktokClientSecret: null }, admin);
    expect(await env.social.handleTikTokCallback({ code: "c", state: s }, "admin1")).toBe(err("config"));
  });

  it("déconnexion : jetons effacés, révocation tentée chez TikTok", async () => {
    const env = setup();
    await connectTikTok(env);
    const revoke = vi.spyOn(env.tiktok, "revoke").mockResolvedValue();
    const [row] = env.db.t("social_accounts");
    await env.social.disconnect(row.id, admin);
    expect(revoke).toHaveBeenCalledWith({ clientKey: TT_KEY, clientSecret: TT_SECRET }, TT_ACCESS);
    expect(env.db.t("social_accounts")[0]).toMatchObject({ status: "disconnected", token_enc: null, refresh_token_enc: null });
  });
});

/* ── Jetons TikTok ────────────────────────────────────────────────────── */

describe("jetons TikTok : rafraîchissement par le planificateur", () => {
  it("rafraîchi 30 min avant l'expiration, refresh token renouvelé ; un seul rafraîchissement même à deux", async () => {
    const env = setup();
    await connectTikTok(env);
    const refresh = vi.spyOn(env.tiktok, "refresh").mockImplementation(async () => {
      await new Promise((r) => setTimeout(r, 5));
      return { accessToken: TT_ACCESS2, expiresAt: new Date(env.now() + 2 * HOUR), refreshToken: TT_REFRESH2, refreshExpiresAt: new Date(env.now() + 180 * DAY), openId: "open-1", scopes: ["user.info.basic", "video.upload", "video.publish"] };
    });
    await env.publisher.tick();
    expect(refresh).not.toHaveBeenCalled(); // expire dans 2 h
    env.advance(91 * MIN);
    const [a] = env.db.t("social_accounts");
    await Promise.all([env.publisher.refreshTikTokTokens(), env.social.refreshTikTok({ ...a } as never)]);
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(refresh).toHaveBeenCalledWith({ clientKey: TT_KEY, clientSecret: TT_SECRET }, TT_REFRESH, env.now());
    const row = env.db.t("social_accounts")[0];
    const key = deriveEncryptionKey("", SESSION_SECRET);
    expect(decryptSecret(key, "social_accounts:tiktok:open-1", row.token_enc)).toBe(TT_ACCESS2);
    expect(decryptSecret(key, "social_accounts:tiktok:open-1:refresh", row.refresh_token_enc)).toBe(TT_REFRESH2);
    expect(row.token_expires_at.getTime()).toBe(env.now() + 2 * HOUR);
  });

  it("rafraîchissement refusé (invalid_grant) : compte « expired », audit sans jeton ; « expire bientôt » à moins de 10 jours", async () => {
    const env = setup();
    await connectTikTok(env);
    const a = env.db.t("social_accounts")[0];
    a.refresh_expires_at = new Date(T0 + 5 * DAY);
    expect((await env.social.listAccounts()).accounts[0].expiresSoon).toBe(true);
    vi.spyOn(env.tiktok, "refresh").mockRejectedValue(toTikTokError(400, { error: "invalid_grant", error_description: "refresh token expired" }));
    vi.spyOn((env.publisher as any).logger, "warn").mockImplementation(() => {});
    env.advance(2 * HOUR);
    await env.publisher.tick();
    expect(env.db.t("social_accounts")[0]).toMatchObject({ status: "expired", last_error: expect.stringContaining("reconnectez") });
    expect(auditText(env)).toContain("Compte TikTok expiré");
    expect(auditText(env)).not.toMatch(SECRETS);
  });
});

/* ── creator_info ─────────────────────────────────────────────────────── */

describe("GET /v1/social/tiktok/creator-info", () => {
  it("options de l'éditeur (cache court) ; app non auditée : seule la visibilité privée s'applique ; refus TikTok → canPost false", async () => {
    const env = setup();
    await expect(env.social.tiktokCreatorInfo()).rejects.toMatchObject({ status: 404 });
    await connectTikTok(env);
    const info = await env.social.tiktokCreatorInfo();
    expect(info).toMatchObject({
      mode: "inbox", audited: false, canPost: true, account: { name: "Follow Me Travel", username: "followmetravel" },
      creator: { nickname: "Follow Me Travel", username: "followmetravel" },
      privacyLevelOptions: CREATOR.privacyLevelOptions, effectivePrivacyLevelOptions: ["SELF_ONLY"],
      commentDisabled: false, stitchDisabled: true, maxVideoPostDurationSec: 600,
    });
    expect(JSON.stringify(info)).not.toMatch(SECRETS);
    const calls = (env.tiktok.creatorInfo as any).mock.calls.length;
    await env.social.tiktokCreatorInfo();
    expect((env.tiktok.creatorInfo as any).mock.calls.length).toBe(calls); // cache 30 s
    env.advance(31_000);
    (env.tiktok.creatorInfo as any).mockRejectedValueOnce(toTikTokError(200, { error: { code: "spam_risk_too_many_posts" } }));
    expect(await env.social.tiktokCreatorInfo()).toMatchObject({ canPost: false, reason: expect.stringContaining("limite quotidienne"), privacyLevelOptions: [] });
    await env.social.saveSettings({ tiktokAudited: true }, admin);
    env.advance(31_000);
    expect((await env.social.tiktokCreatorInfo()).effectivePrivacyLevelOptions).toEqual(CREATOR.privacyLevelOptions);
  });
});

/* ── Publication TikTok ───────────────────────────────────────────────── */

describe("publication TikTok", () => {
  it("vidéo obligatoire dès qu'un compte TikTok est connecté ; à la main, images acceptées", async () => {
    const env = setup();
    await configureTikTok(env);
    await expect(draft(env, { networks: ["tiktok"], media: [`${S3}/img-1.jpg`] })).resolves.toBeTruthy(); // manuel
    await connectTikTok(env);
    await expect(draft(env, { networks: ["tiktok"], media: [`${S3}/img-1.jpg`] })).rejects.toMatchObject({ response: { message: expect.stringContaining("Créer une vidéo") } });
    rendered(env);
    const post = await draft(env, { networks: ["tiktok"], media: [VIDEO], targets: [{ network: "tiktok", options: { privacy_level: "PUBLIC_TO_EVERYONE", disable_comment: false } }] });
    expect(post.targets[0]).toMatchObject({ mode: "auto", provider: "direct", tiktok: { privacyLevel: "PUBLIC_TO_EVERYONE", disableComment: false, disableDuet: true } });
    await expect(draft(env, { networks: ["tiktok"], media: [VIDEO], targets: [{ network: "tiktok", options: { privacyLevel: "SELF_ONLY", brandContentToggle: true } }] }))
      .rejects.toMatchObject({ status: 400 });
  });

  it("mode brouillon (inbox) : init inbox + envoi + SEND_TO_USER_INBOX → « sent_to_inbox » ; suivi jusqu'à la publication depuis l'app", async () => {
    const env = setup();
    await connectTikTok(env);
    rendered(env);
    env.files.set("video-abc123.mp4", Buffer.alloc(4096, 1));
    const s = stubPublishing(env, [{ status: "PROCESSING_UPLOAD" }, { status: "SEND_TO_USER_INBOX" }]);
    const post = await approved(env, { networks: ["tiktok"], media: [VIDEO], scheduledAt: null, caption: "Bali #voyage" });
    expect(post.targets[0]).toMatchObject({ status: "scheduled", mode: "auto", provider: "direct" });
    await env.publisher.tick();
    expect(s.initInbox).toHaveBeenCalledWith(TT_ACCESS, 4096);
    expect(s.upload).toHaveBeenCalledWith("https://open-upload.tiktokapis.com/video/?upload_id=1", env.files.get("video-abc123.mp4"));
    expect(s.initDirect).not.toHaveBeenCalled();
    let view = await env.social.getPost(post.id);
    expect(view.status).toBe("sent_to_inbox");
    expect(view.targets[0]).toMatchObject({ status: "sent_to_inbox", notice: `${INBOX_NOTICE} ${INBOX_CAPTION_NOTE}` });
    expect(tiktokTarget(env)).toMatchObject({ publish_id: "v_inbox_1", sent_at: new Date(T0) });
    expect(auditText(env)).toContain("brouillon envoyé dans l'app TikTok");

    // L'utilisateur publie depuis l'app : le suivi le voit (15 min plus tard).
    s.status.mockResolvedValue({ status: "PUBLISH_COMPLETE", failReason: null, postIds: ["7312345678901234567"] });
    env.advance(16 * MIN);
    await env.publisher.tick();
    view = await env.social.getPost(post.id);
    expect(view.status).toBe("published");
    expect(view.targets[0]).toMatchObject({ status: "published", externalPostId: "7312345678901234567", externalUrl: "https://www.tiktok.com/@followmetravel/video/7312345678901234567" });
    expect(auditText(env)).not.toMatch(SECRETS);
  });

  it("brouillon publié depuis l'app sans suivi : « marquer publié » accepté depuis « sent_to_inbox »", async () => {
    const env = setup();
    await connectTikTok(env);
    rendered(env);
    stubPublishing(env, [{ status: "SEND_TO_USER_INBOX" }]);
    const post = await approved(env, { networks: ["tiktok"], media: [VIDEO], scheduledAt: null });
    await env.publisher.tick();
    const done = await env.social.markPublished(post.targets[0].id, { externalUrl: "https://www.tiktok.com/@followmetravel/video/1" }, agent);
    expect(done).toMatchObject({ status: "published" });
    expect(done.targets[0]).toMatchObject({ status: "published", notice: null });
  });

  it("publication directe, app non auditée : SELF_ONLY forcé (avertissement), creator_info appliqué, couverture, PUBLISH_COMPLETE", async () => {
    const env = setup();
    await connectTikTok(env, { settings: { tiktokMode: "direct" } });
    rendered(env);
    const s = stubPublishing(env, [{ status: "PROCESSING_UPLOAD" }, { status: "PUBLISH_COMPLETE" }]);
    const post = await approved(env, {
      networks: ["tiktok"], media: [VIDEO], scheduledAt: null, caption: "Bali #voyage",
      targets: [{ network: "tiktok", options: { privacyLevel: "PUBLIC_TO_EVERYONE", allowComment: true, allowDuet: true, allowStitch: true, brandOrganicToggle: true, videoCoverTimestampMs: 1500 } }],
    });
    await env.publisher.tick();
    expect(s.initDirect).toHaveBeenCalledTimes(1);
    const [token, info] = s.initDirect.mock.calls[0];
    expect(token).toBe(TT_ACCESS);
    expect(info).toEqual({
      title: post.targets[0].caption, privacy_level: "SELF_ONLY", disable_comment: false, disable_duet: false,
      disable_stitch: true, // désactivé dans les réglages du créateur
      brand_content_toggle: false, brand_organic_toggle: true, video_cover_timestamp_ms: 1500,
    });
    const view = await env.social.getPost(post.id);
    expect(view.status).toBe("published");
    expect(view.targets[0]).toMatchObject({ status: "published", notice: UNAUDITED_NOTICE, externalPostId: null });
    expect(auditText(env)).toContain(UNAUDITED_NOTICE);
  });

  it("publication directe, app auditée : visibilité obligatoire (validation), doit figurer dans creator_info ; durée max vérifiée", async () => {
    const env = setup();
    await connectTikTok(env, { settings: { tiktokMode: "direct", tiktokAudited: true } });
    rendered(env);
    const s = stubPublishing(env, [{ status: "PUBLISH_COMPLETE", postIds: ["7312345678901234567"] }]);
    const p1 = await draft(env, { networks: ["tiktok"], media: [VIDEO], scheduledAt: null });
    await env.social.submit(p1.id, agent);
    await expect(env.social.approve(p1.id, admin)).rejects.toMatchObject({ response: { message: expect.stringContaining("visibilité") } });

    const ok = await approved(env, { networks: ["tiktok"], media: [VIDEO], scheduledAt: null, targets: [{ network: "tiktok", options: { privacyLevel: "MUTUAL_FOLLOW_FRIENDS" } }] });
    await env.publisher.tick();
    expect(s.initDirect.mock.calls[0][1]).toMatchObject({ privacy_level: "MUTUAL_FOLLOW_FRIENDS" });
    expect((await env.social.getPost(ok.id)).targets[0]).toMatchObject({ status: "published", externalPostId: "7312345678901234567", notice: null });

    // Visibilité absente des options du créateur (compte privé, par ex.) : échec définitif, rien d'envoyé.
    const bad = await approved(env, { networks: ["tiktok"], media: [VIDEO], scheduledAt: null, targets: [{ network: "tiktok", options: { privacyLevel: "FOLLOWER_OF_CREATOR" } }] });
    await env.publisher.tick();
    expect((await env.social.getPost(bad.id)).targets[0]).toMatchObject({ status: "failed", lastError: expect.stringContaining("n'est pas proposée") });
    expect(s.initDirect).toHaveBeenCalledTimes(1);

    (env.tiktok.creatorInfo as any).mockResolvedValue({ ...CREATOR, maxVideoPostDurationSec: 15 });
    const long = await approved(env, { networks: ["tiktok"], media: [VIDEO], scheduledAt: null, targets: [{ network: "tiktok", options: { privacyLevel: "PUBLIC_TO_EVERYONE" } }] });
    await env.publisher.tick();
    expect((await env.social.getPost(long.id)).targets[0]).toMatchObject({ status: "failed", lastError: expect.stringContaining("15 s au plus") });
  });

  it("app non auditée + contenu de marque : refusé à la validation (TikTok interdit le privé pour un contenu de marque)", async () => {
    const env = setup();
    await connectTikTok(env, { settings: { tiktokMode: "direct" } });
    rendered(env);
    const p = await draft(env, { networks: ["tiktok"], media: [VIDEO], scheduledAt: null, targets: [{ network: "tiktok", options: { privacyLevel: "PUBLIC_TO_EVERYONE", brandContentToggle: true } }] });
    await env.social.submit(p.id, agent);
    await expect(env.social.approve(p.id, admin)).rejects.toMatchObject({ response: { message: expect.stringContaining("contenu de marque") } });
  });

  it("traitement long : envoi accepté puis suivi par le planificateur (délai croissant), jamais renvoyé ; FAILED → échec lisible", async () => {
    const env = setup();
    await connectTikTok(env, { settings: { tiktokMode: "direct" } });
    rendered(env);
    const s = stubPublishing(env, [{ status: "PROCESSING_UPLOAD" }]);
    const post = await approved(env, { networks: ["tiktok"], media: [VIDEO], scheduledAt: null });
    await env.publisher.tick();
    expect(tiktokTarget(env)).toMatchObject({ status: "publishing", publish_id: "v_pub_1" });
    expect(tiktokTarget(env).next_attempt_at.getTime() - env.now()).toBe(30_000);
    // Toujours « publishing » après 10 min : suivi, pas « interrompue ».
    for (let i = 0; i < 6; i++) {
      env.advance(2 * MIN);
      await env.publisher.tick();
    }
    expect(STALE_PUBLISHING_MS).toBe(10 * MIN);
    expect(tiktokTarget(env).status).toBe("publishing");
    expect(s.initDirect).toHaveBeenCalledTimes(1);
    const checks = s.status.mock.calls.length;
    expect(checks).toBeGreaterThan(4);
    s.status.mockResolvedValue({ status: "FAILED", failReason: "frame_rate_check_failed", postIds: [] });
    env.advance(20 * MIN);
    await env.publisher.tick();
    expect((await env.social.getPost(post.id)).targets[0]).toMatchObject({ status: "failed", lastError: expect.stringContaining("fréquence d'images") });
    expect(tiktokTarget(env).publish_id).toBeNull();
  });

  it("toujours en traitement après 1 h : échec « à vérifier », sans nouvel envoi", async () => {
    const env = setup();
    await connectTikTok(env, { settings: { tiktokMode: "direct" } });
    rendered(env);
    const s = stubPublishing(env, [{ status: "PROCESSING_UPLOAD" }]);
    await approved(env, { networks: ["tiktok"], media: [VIDEO], scheduledAt: null });
    await env.publisher.tick();
    for (let i = 0; i < 8; i++) {
      env.advance(10 * MIN);
      await env.publisher.tick();
    }
    expect(tiktokTarget(env)).toMatchObject({ status: "failed", last_error: expect.stringContaining("aucun nouvel envoi") });
    expect(s.initDirect).toHaveBeenCalledTimes(1);
  });

  it("erreurs : limite quotidienne (spam_risk) sans nouvel essai ; limite de requêtes → nouvel essai ; jeton jamais dans l'audit", async () => {
    const env = setup();
    await connectTikTok(env);
    rendered(env);
    const s = stubPublishing(env, [{ status: "SEND_TO_USER_INBOX" }]);
    s.initInbox.mockRejectedValueOnce(toTikTokError(403, { error: { code: "spam_risk_too_many_pending_share", message: `pending ${TT_ACCESS}` } }));
    const p1 = await approved(env, { networks: ["tiktok"], media: [VIDEO], scheduledAt: null });
    await env.publisher.tick();
    expect((await env.social.getPost(p1.id)).targets[0]).toMatchObject({ status: "failed", attempts: 1, lastError: expect.stringContaining("5 brouillons") });

    s.initInbox.mockRejectedValueOnce(toTikTokError(429, { error: { code: "rate_limit_exceeded" } }));
    const p2 = await approved(env, { networks: ["tiktok"], media: [VIDEO], scheduledAt: null });
    await env.publisher.tick();
    const t2 = env.db.t("social_post_targets").find((t) => t.post_id === p2.id)!;
    expect(t2).toMatchObject({ status: "scheduled", attempts: 1 });
    env.advance(MIN);
    await env.publisher.tick();
    expect(t2.status).toBe("sent_to_inbox");
    expect(auditText(env)).not.toMatch(SECRETS);
    expect(JSON.stringify(env.db.t("social_post_targets"))).not.toMatch(SECRETS);
  });

  it("jeton refusé à la publication : compte « expired », pas de nouvel essai", async () => {
    const env = setup();
    await connectTikTok(env);
    rendered(env);
    const s = stubPublishing(env, [{ status: "SEND_TO_USER_INBOX" }]);
    s.initInbox.mockRejectedValue(toTikTokError(401, { error: { code: "access_token_invalid" } }));
    const p = await approved(env, { networks: ["tiktok"], media: [VIDEO], scheduledAt: null });
    await env.publisher.tick();
    expect((await env.social.getPost(p.id)).targets[0]).toMatchObject({ status: "failed", lastError: expect.stringContaining("reconnectez") });
    expect(env.db.t("social_accounts")[0].status).toBe("expired");
  });

  it("mesure : identifiant de la vidéo relu via le statut, métriques video.list si le scope est accordé", async () => {
    const env = setup();
    await connectTikTok(env, { scopes: ["user.info.basic", "video.upload", "video.publish", "video.list"], settings: { tiktokMode: "direct", tiktokAudited: true } });
    rendered(env);
    const s = stubPublishing(env, [{ status: "PUBLISH_COMPLETE" }]);
    await approved(env, { networks: ["tiktok"], media: [VIDEO], scheduledAt: null, targets: [{ network: "tiktok", options: { privacyLevel: "PUBLIC_TO_EVERYONE" } }] });
    vi.spyOn(env.tiktok, "refresh").mockImplementation(async () => ({ accessToken: TT_ACCESS2, expiresAt: new Date(env.now() + 2 * HOUR), refreshToken: TT_REFRESH2, refreshExpiresAt: new Date(env.now() + 180 * DAY), openId: "open-1", scopes: ["user.info.basic", "video.upload", "video.publish", "video.list"] }));
    const metrics = vi.spyOn(env.tiktok, "videoMetrics").mockResolvedValue(new Map([["7312345678901234567", { impressions: 500, reach: null, likes: 40, comments: 3, shares: 2, saves: null, clicks: null }]]));
    await env.publisher.tick(); // publication (sans id public encore) + première collecte
    s.status.mockResolvedValue({ status: "PUBLISH_COMPLETE", failReason: null, postIds: ["7312345678901234567"] });
    env.advance(7 * HOUR);
    await env.publisher.tick();
    expect(tiktokTarget(env)).toMatchObject({ external_post_id: "7312345678901234567", external_url: "https://www.tiktok.com/@followmetravel/video/7312345678901234567" });
    expect(metrics).toHaveBeenCalledWith(TT_ACCESS2, ["7312345678901234567"]); // jeton rafraîchi entre-temps
    expect(env.db.t("social_metrics").at(-1)).toMatchObject({ impressions: 500, likes: 40, comments: 3, shares: 2 });
  });
});

/* ── Postiz ───────────────────────────────────────────────────────────── */

describe("client Postiz (fetch bouchonné)", () => {
  function client(replies: unknown[]) {
    const c = new PostizClient();
    const calls: { url: URL; method: string; headers: Record<string, string>; body: any }[] = [];
    c.fetchImpl = vi.fn(async (url: string, init: RequestInit) => {
      calls.push({ url: new URL(url), method: String(init.method), headers: init.headers as Record<string, string>, body: init.body });
      const next = replies.shift();
      return next instanceof Response ? next : new Response(JSON.stringify(next ?? {}), { status: 200 });
    }) as never;
    return { c, calls };
  }
  const cfg = { baseUrl: POSTIZ_CLOUD_URL, apiKey: POSTIZ_KEY };

  it("clé dans l'en-tête Authorization (sans Bearer), jamais dans l'URL ; intégrations, upload multipart, création, liste, analytics", async () => {
    const { c, calls } = client([
      [{ id: "li-1", name: "FMT", identifier: "linkedin-page", picture: "https://p", disabled: false, profile: "fmt" }, { id: "tt-1", name: "fmt", identifier: "tiktok", disabled: true, refreshNeeded: true }],
      { id: "m1", path: "https://uploads.postiz.com/v.mp4", status: "ready" },
      [{ postId: "pz-1", integration: "li-1" }],
      { posts: [{ id: "pz-1", state: "PUBLISHED", releaseURL: "https://www.linkedin.com/feed/update/1", integration: { id: "li-1" } }] },
      [{ label: "Impressions", data: [{ total: "10", date: "2026-11-12" }, { total: "25", date: "2026-11-13" }] }, { label: "Likes", data: [{ total: "4" }] }],
      { connected: true },
    ]);
    const list = await c.integrations(cfg);
    expect(list[1]).toMatchObject({ id: "tt-1", identifier: "tiktok", disabled: true, refreshNeeded: true });
    expect(calls[0].url.toString()).toBe("https://api.postiz.com/public/v1/integrations");
    expect(calls[0].headers.Authorization).toBe(POSTIZ_KEY);
    expect(await c.upload(cfg, { buffer: Buffer.from("mp4"), filename: "video-abc.mp4", contentType: "video/mp4" })).toEqual({ id: "m1", path: "https://uploads.postiz.com/v.mp4" });
    expect(calls[1].url.pathname).toBe("/public/v1/upload");
    expect(calls[1].body).toBeInstanceOf(FormData);
    expect((calls[1].body as FormData).get("file")).toBeInstanceOf(Blob);
    await c.createPost(cfg, { type: "now", posts: [] });
    expect([calls[2].method, calls[2].url.pathname, calls[2].headers["Content-Type"]]).toEqual(["POST", "/public/v1/posts", "application/json"]);
    const posts = await c.listPosts(cfg, new Date(T0 - DAY), new Date(T0 + DAY));
    expect(calls[3].url.searchParams.get("startDate")).toBe(new Date(T0 - DAY).toISOString());
    expect(posts[0]).toMatchObject({ id: "pz-1", state: "PUBLISHED", releaseURL: "https://www.linkedin.com/feed/update/1", integrationId: "li-1" });
    expect(await c.postMetrics(cfg, "pz-1", 30)).toMatchObject({ impressions: 25, likes: 4, comments: null });
    expect(calls[4].url.pathname).toBe("/public/v1/analytics/post/pz-1");
    expect(calls[4].url.searchParams.get("date")).toBe("30");
    expect(await c.isConnected(cfg)).toBe(true);
    expect(calls.every((x) => !x.url.toString().includes(POSTIZ_KEY))).toBe(true);
  });

  it("erreurs Postiz classées : clé refusée, compte introuvable, trop volumineux, limite, serveur", () => {
    expect(toPostizError(401, {})).toMatchObject({ kind: "auth", message: expect.stringContaining("Clé API Postiz refusée") });
    expect(toPostizError(404, {}).kind).toBe("rejected");
    expect(toPostizError(413, {}).kind).toBe("rejected");
    expect(toPostizError(400, { message: ["settings.privacy_level must be one of …"] })).toMatchObject({ kind: "rejected", message: expect.stringContaining("privacy_level") });
    expect(toPostizError(429, {}).kind).toBe("rate");
    expect(toPostizError(503, {}).kind).toBe("transient");
  });
});

describe("publication via Postiz", () => {
  const LI = { id: "li-1", name: "Follow Me Travel", identifier: "linkedin-page", picture: null, disabled: false, refreshNeeded: false, profile: "fmt", customer: null };
  const TT = { id: "tt-1", name: "fmt", identifier: "tiktok", picture: "https://p/tt.jpg", disabled: false, refreshNeeded: true, profile: "fmt", customer: null };

  async function withPostiz(env: Env, providers: Record<string, unknown>, plans: Record<string, unknown> = {}) {
    vi.spyOn(env.postiz, "integrations").mockResolvedValue([LI, TT]);
    return env.social.saveSettings({ postizApiKey: POSTIZ_KEY, providers, plans }, admin);
  }

  it("GET /postiz/integrations : comptes rattachés aux réseaux, état « à reconnecter », cache court ; test de la clé", async () => {
    const env = setup();
    await expect(env.social.postizIntegrations()).rejects.toMatchObject({ status: 400 });
    await withPostiz(env, {});
    const res = await env.social.postizIntegrations();
    expect(res.integrations).toEqual([
      { id: "li-1", name: "Follow Me Travel", identifier: "linkedin-page", network: "linkedin", picture: null, profile: "fmt", disabled: false, refreshNeeded: false, state: "ok", customer: null },
      { id: "tt-1", name: "fmt", identifier: "tiktok", network: "tiktok", picture: "https://p/tt.jpg", profile: "fmt", disabled: false, refreshNeeded: true, state: "reconnect", customer: null },
    ]);
    const n = (env.postiz.integrations as any).mock.calls.length;
    await env.social.postizIntegrations();
    expect((env.postiz.integrations as any).mock.calls.length).toBe(n);
    await env.social.postizIntegrations(true);
    expect((env.postiz.integrations as any).mock.calls.length).toBe(n + 1);
    (env.postiz.integrations as any).mockRejectedValueOnce(toPostizError(401, {}));
    await expect(env.social.postizIntegrations(true)).rejects.toMatchObject({ status: 502 });

    const connected = vi.spyOn(env.postiz, "isConnected").mockResolvedValue(true);
    expect(await env.social.testPostiz({})).toMatchObject({ ok: true, connected: true, integrations: 2 });
    connected.mockRejectedValueOnce(toPostizError(401, {}));
    const bad = await env.social.testPostiz({ apiKey: "autreCLE0123456789abcdefgh" });
    expect(bad).toMatchObject({ ok: false, message: expect.stringContaining("Clé API Postiz refusée") });
    expect(connected.mock.calls.at(-1)![0]).toEqual({ baseUrl: POSTIZ_CLOUD_URL, apiKey: "autreCLE0123456789abcdefgh" });
    expect(JSON.stringify(bad)).not.toContain("autreCLE");
  });

  it("LinkedIn via Postiz : média envoyé par /upload, post « now » (__type, image), suivi → publié avec l'URL de Postiz", async () => {
    const env = setup();
    await withPostiz(env, { linkedin: { provider: "postiz", postizIntegrationId: "li-1" } }, { linkedin: { enabled: true } });
    const upload = vi.spyOn(env.postiz, "upload").mockResolvedValue({ id: "m1", path: "https://uploads.postiz.com/img-1.jpg" });
    const create = vi.spyOn(env.postiz, "createPost").mockResolvedValue([{ postId: "pz-1", integration: "li-1" }]);
    const list = vi.spyOn(env.postiz, "listPosts").mockResolvedValue([{ id: "pz-1", state: "QUEUE", releaseURL: null, error: null, integrationId: "li-1", publishDate: null }]);
    const post = await approved(env, { networks: ["linkedin"], scheduledAt: null, caption: "Partez à Bali ! {lien}" });
    expect(post.targets[0]).toMatchObject({ mode: "auto", provider: "postiz", postiz: { integrationId: "li-1", name: "Follow Me Travel" } });
    await env.publisher.tick();
    expect(upload).toHaveBeenCalledWith({ baseUrl: POSTIZ_CLOUD_URL, apiKey: POSTIZ_KEY }, { buffer: expect.any(Buffer), contentType: "image/jpeg", filename: "img-1.jpg" });
    const body = create.mock.calls[0][1];
    expect(body).toEqual({
      type: "now", date: new Date(T0).toISOString(), shortLink: false, tags: [],
      posts: [{ integration: { id: "li-1" }, value: [{ content: post.targets[0].caption, image: [{ id: "m1", path: "https://uploads.postiz.com/img-1.jpg" }] }], settings: { __type: "linkedin-page", post_as_images_carousel: false } }],
    });
    expect(env.db.t("social_post_targets")[0]).toMatchObject({ status: "publishing", publish_id: "pz-1", provider: "postiz" });
    env.advance(2 * MIN);
    await env.publisher.tick();
    expect(list).toHaveBeenCalledTimes(1);
    expect(env.db.t("social_post_targets")[0].status).toBe("publishing");
    list.mockResolvedValue([{ id: "pz-1", state: "PUBLISHED", releaseURL: "https://www.linkedin.com/feed/update/1", error: null, integrationId: "li-1", publishDate: null }]);
    env.advance(3 * MIN);
    await env.publisher.tick();
    const view = await env.social.getPost(post.id);
    expect(view.status).toBe("published");
    expect(view.targets[0]).toMatchObject({ status: "published", externalUrl: "https://www.linkedin.com/feed/update/1", externalPostId: "pz-1" });
    expect(auditText(env)).toContain("Publié sur LinkedIn via Postiz");
    expect(auditText(env)).not.toMatch(SECRETS);
  });

  it("refus de la plateforme (ERROR) : nouvel essai (nouveau post Postiz) ; clé refusée : échec sans nouvel essai", async () => {
    const env = setup();
    await withPostiz(env, { linkedin: { provider: "postiz", postizIntegrationId: "li-1" } }, { linkedin: { enabled: true } });
    vi.spyOn(env.postiz, "upload").mockResolvedValue({ id: "m1", path: "https://uploads.postiz.com/i.jpg" });
    const create = vi.spyOn(env.postiz, "createPost").mockResolvedValue([{ postId: "pz-1", integration: "li-1" }]);
    vi.spyOn(env.postiz, "listPosts").mockResolvedValue([{ id: "pz-1", state: "ERROR", releaseURL: null, error: "Token expired for LinkedIn", integrationId: "li-1", publishDate: null }]);
    const post = await approved(env, { networks: ["linkedin"], scheduledAt: null });
    await env.publisher.tick();
    env.advance(2 * MIN);
    await env.publisher.tick();
    const t = env.db.t("social_post_targets")[0];
    expect(t).toMatchObject({ status: "scheduled", attempts: 1, publish_id: null, last_error: expect.stringContaining("Token expired for LinkedIn") });
    create.mockRejectedValue(toPostizError(401, {}));
    env.advance(MIN);
    await env.publisher.tick();
    expect((await env.social.getPost(post.id)).targets[0]).toMatchObject({ status: "failed", lastError: expect.stringContaining("Clé API Postiz refusée") });
    expect(auditText(env)).not.toMatch(SECRETS);
  });

  it("TikTok via Postiz : choix de l'éditeur traduits ; mode brouillon (UPLOAD) → « sent_to_inbox » même si Postiz dit publié", async () => {
    const env = setup();
    await env.social.saveSettings({ plans: { tiktok: { enabled: true } } }, admin);
    await withPostiz(env, { tiktok: { provider: "postiz", postizIntegrationId: "tt-1" } });
    rendered(env);
    vi.spyOn(env.postiz, "upload").mockResolvedValue({ id: "v1", path: "https://uploads.postiz.com/v.mp4" });
    const create = vi.spyOn(env.postiz, "createPost").mockResolvedValue([{ postId: "pz-9", integration: "tt-1" }]);
    vi.spyOn(env.postiz, "listPosts").mockResolvedValue([{ id: "pz-9", state: "PUBLISHED", releaseURL: null, error: null, integrationId: "tt-1", publishDate: null }]);
    await expect(draft(env, { networks: ["tiktok"], media: [`${S3}/img-1.jpg`] })).rejects.toMatchObject({ status: 400 }); // vidéo obligatoire
    const post = await approved(env, { networks: ["tiktok"], media: [VIDEO], scheduledAt: null, targets: [{ network: "tiktok", options: { allowComment: true } }] });
    expect(post.targets[0]).toMatchObject({ provider: "postiz", mode: "auto" });
    await env.publisher.tick();
    expect(create.mock.calls[0][1].posts[0].settings).toEqual({
      __type: "tiktok", privacy_level: "SELF_ONLY", duet: false, stitch: false, comment: true, autoAddMusic: "no",
      brand_content_toggle: false, brand_organic_toggle: false, video_made_with_ai: false, content_posting_method: "UPLOAD",
    });
    expect(create.mock.calls[0][1].posts[0].value[0].image).toEqual([{ id: "v1", path: "https://uploads.postiz.com/v.mp4" }]);
    env.advance(2 * MIN);
    await env.publisher.tick();
    const view = await env.social.getPost(post.id);
    expect(view).toMatchObject({ status: "sent_to_inbox" });
    expect(view.targets[0].notice).toContain("24 h");

    // Publication directe via Postiz : visibilité obligatoire (l'audit de notre app ne compte pas), couverture transmise.
    await env.social.saveSettings({ tiktokMode: "direct" }, admin);
    const p2 = await draft(env, { networks: ["tiktok"], media: [VIDEO], scheduledAt: null });
    await env.social.submit(p2.id, agent);
    await expect(env.social.approve(p2.id, admin)).rejects.toMatchObject({ response: { message: expect.stringContaining("visibilité") } });
    const p3 = await approved(env, { networks: ["tiktok"], media: [VIDEO], scheduledAt: null, targets: [{ network: "tiktok", options: { privacyLevel: "PUBLIC_TO_EVERYONE", brandContentToggle: true, videoCoverTimestampMs: 2000 } }] });
    await env.publisher.tick();
    const last = create.mock.calls.at(-1)![1].posts[0];
    expect(last.settings).toMatchObject({ privacy_level: "PUBLIC_TO_EVERYONE", brand_content_toggle: true, content_posting_method: "DIRECT_POST" });
    expect(last.value[0].image[0]).toMatchObject({ thumbnailTimestamp: 2000 });
    expect(p3.targets[0].provider).toBe("postiz");
  });

  it("compte Postiz retiré des réglages ou devenu inconnu : échec clair sans nouvel essai", async () => {
    const env = setup();
    await withPostiz(env, { linkedin: { provider: "postiz", postizIntegrationId: "li-1" } }, { linkedin: { enabled: true } });
    const post = await approved(env, { networks: ["linkedin"], scheduledAt: null });
    // Clé supprimée après la validation.
    await env.social.saveSettings({ postizApiKey: null }, admin);
    await env.publisher.tick();
    expect((await env.social.getPost(post.id)).targets[0]).toMatchObject({ status: "failed", lastError: expect.stringContaining("Postiz : clé API manquante") });
  });
});

/* ── Planificateur ────────────────────────────────────────────────────── */

describe("planificateur : envois suivis", () => {
  it("une cible suivie (publish_id) n'est jamais déclarée « interrompue » ; sans publish_id, si", async () => {
    const env = setup();
    await connectTikTok(env, { settings: { tiktokMode: "direct" } });
    rendered(env);
    stubPublishing(env, [{ status: "PROCESSING_UPLOAD" }]);
    await approved(env, { networks: ["tiktok"], media: [VIDEO], scheduledAt: null });
    await env.publisher.tick();
    const t = tiktokTarget(env);
    t.next_attempt_at = new Date(env.now() + DAY); // pas de contrôle prévu avant longtemps
    env.advance(STALE_PUBLISHING_MS + MIN);
    await env.publisher.recoverInterrupted();
    expect(t.status).toBe("publishing");
    t.publish_id = null;
    await env.publisher.recoverInterrupted();
    expect(t.status).toBe("failed");
  });
});

/* ── Droits des nouvelles routes ──────────────────────────────────────── */

describe("droits des routes TikTok / Postiz", () => {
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

  it.each([
    ["GET tiktok/creator-info", (r: never) => ctrl.tiktokCreatorInfo(r)],
    ["GET postiz/integrations", (r: never) => ctrl.postizIntegrations(r)],
  ])("%s : équipe (agent et admin)", (_n, call) => {
    expect(status(() => call(req(null)))).toBe(401);
    expect(status(() => call(req(["accounting"])))).toBe(403);
    expect(status(() => call(req(["agent"])))).toBe(200);
    expect(status(() => call(req(["admin"])))).toBe(200);
  });

  it.each([
    ["GET tiktok/connect", (r: never) => ctrl.tiktokConnect(r)],
    ["POST postiz/test", (r: never) => ctrl.postizTest(r, {})],
  ])("%s : administrateur seulement", (_n, call) => {
    expect(status(() => call(req(null)))).toBe(401);
    expect(status(() => call(req(["agent"])))).toBe(403);
    expect(status(() => call(req(["admin"])))).toBe(200);
  });

  it("retour TikTok : redirection 302 sans référent, paramètres transmis au service", async () => {
    const handleTikTokCallback = vi.fn(async () => `${SITE}/dashboard/reseaux?tab=connexions&tiktok=connected`);
    const c = new SocialController({ handleTikTokCallback } as never);
    const res: any = { headers: {} as Record<string, string> };
    res.setHeader = (k: string, v: string) => (res.headers[k] = v);
    res.redirect = vi.fn((s: number, u: string) => ((res.code = s), (res.location = u)));
    await c.tiktokCallback({ user: { id: "admin1" } } as never, res, "CODE", "STATE", undefined, "user.info.basic,video.upload");
    expect(handleTikTokCallback).toHaveBeenCalledWith({ code: "CODE", state: "STATE", error: undefined, scopes: "user.info.basic,video.upload" }, "admin1");
    expect([res.code, res.location, res.headers["Referrer-Policy"]]).toEqual([302, `${SITE}/dashboard/reseaux?tab=connexions&tiktok=connected`, "no-referrer"]);
  });
});

void GraphError;

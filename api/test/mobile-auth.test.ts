import { HttpException, type ArgumentsHost } from "@nestjs/common";
import { describe, expect, it, vi } from "vitest";
import { MobileAuthController } from "../src/auth/mobile-auth.controller";
import { MOBILE_SESSION_DAYS, MobileSessionsService, REFRESH_GRACE_MS, SLIDE_EVERY_MS, bearerToken, parseDevice, sha256 } from "../src/auth/mobile-sessions";
import { SessionMiddleware } from "../src/auth/session.middleware";
import type { UserRow } from "../src/auth/users";
import { ApiError } from "../src/common/errors";
import { MobileErrorFilter, conflict, isMobileRequest, mobileErrorBody } from "../src/common/mobile-errors";

const DAY = 86_400_000;
const T0 = Date.parse("2026-11-17T09:00:00Z");

const user = (id: string, labels: string[], status = true): UserRow => ({
  id, email: `${id}@fmt.ma`, name: id, password_hash: "x", google_sub: null, labels, prefs: {}, email_verification: true, status,
  password_updated_at: null, accessed_at: null, created_at: new Date(T0 - 100 * DAY), updated_at: new Date(T0 - 100 * DAY),
});

/** Table sessions (+ users, push_devices) en mémoire : requêtes étiquetées de MobileSessionsService. */
class SessionsDb {
  sessions: Record<string, any>[] = [];
  users = new Map<string, UserRow>([["admin1", user("admin1", ["admin"])], ["agent1", user("agent1", ["agent"])], ["client1", user("client1", [])]]);
  devices: { user_id: string; device_id: string }[] = [];
  query = vi.fn(async (sql: string, p: any[] = []) => {
    const tag = /\/\* ([a-z:-]+) \*\//.exec(sql)?.[1];
    const res = (rows: any[] = [], rowCount = rows.length) => ({ rows, rowCount });
    switch (tag) {
      case "auth:revoke-device": {
        const hit = this.sessions.filter((s) => s.user_id === p[0] && s.device_id === p[1] && s.provider === "mobile" && !s.revoked_at);
        hit.forEach((s) => (s.revoked_at = p[2]));
        return res(hit.map((s) => ({ device_name: s.device_name })));
      }
      case "auth:insert": {
        const [token_hash, user_id, user_agent, ip, expires_at, device_id, device_name, platform, device_model, app_version, last_seen_at, family_id] = p;
        this.sessions.push({ token_hash, user_id, provider: "mobile", user_agent, ip, expires_at, device_id, device_name, platform, device_model, app_version, last_seen_at, family_id, revoked_at: null, replaced_at: null });
        return res([], 1);
      }
      case "auth:purge":
        this.sessions = this.sessions.filter((s) => !(s.user_id === p[0] && s.provider === "mobile" && ((s.revoked_at && s.revoked_at < p[1]) || s.expires_at < p[1])));
        return res();
      case "auth:accessed":
        return res();
      case "auth:lookup": {
        const s = this.sessions.find((x) => x.token_hash === p[0] && x.provider === "mobile");
        const u = s && this.users.get(s.user_id);
        return res(s && u ? [{ ...u, token_hash: s.token_hash, family_id: s.family_id, device_id: s.device_id, expires_at: s.expires_at, revoked_at: s.revoked_at, replaced_at: s.replaced_at, last_seen_at: s.last_seen_at }] : []);
      }
      case "auth:slide": {
        const s = this.sessions.find((x) => x.token_hash === p[0] && !x.replaced_at && !x.revoked_at);
        if (s) Object.assign(s, { last_seen_at: p[1], expires_at: p[2] });
        return res([], s ? 1 : 0);
      }
      case "auth:device-of":
        return res(this.sessions.filter((x) => x.token_hash === p[0]));
      case "auth:replace": {
        const s = this.sessions.find((x) => x.token_hash === p[0])!;
        s.replaced_at ??= p[1];
        s.expires_at = s.expires_at < p[2] ? s.expires_at : p[2];
        return res([], 1);
      }
      case "auth:revoke-family": {
        const hit = this.sessions.filter((x) => x.family_id === p[0] && !x.revoked_at);
        hit.forEach((x) => (x.revoked_at = p[1]));
        return res([], hit.length);
      }
      case "auth:revoke": {
        const s = this.sessions.find((x) => x.token_hash === p[0] && !x.revoked_at);
        if (s) s.revoked_at = p[1];
        return res([], s ? 1 : 0);
      }
      case "auth:devices":
        return res(this.sessions.filter((s) => s.user_id === p[0] && s.provider === "mobile" && !s.revoked_at && s.device_id).sort((a, b) => b.last_seen_at - a.last_seen_at));
      case "push:device-remove": {
        const before = this.devices.length;
        this.devices = this.devices.filter((d) => !(d.user_id === p[0] && d.device_id === p[1]));
        return res([], before - this.devices.length);
      }
    }
    if (sql.startsWith("SELECT name, email FROM users")) return res(this.users.has(p[0]) ? [{ name: p[0], email: `${p[0]}@fmt.ma` }] : []);
    throw new Error(`requête inattendue : ${sql}`);
  });
}

const DEVICE = { id: "a1b2c3d4-e5f6-4a7b-8c9d-000000000001", name: "iPhone de Saad", platform: "ios", model: "iPhone15,2", appVersion: "1.0.0" };

function env() {
  const db = new SessionsDb();
  const sessions = new MobileSessionsService(db as never);
  let now = T0;
  sessions.now = () => now;
  const advance = (ms: number) => (now += ms);
  return { db, sessions, advance };
}

describe("jeton porteur : cycle de vie (U-AUTH-01)", () => {
  it("émission : jeton opaque ≥ 32 octets, SHA-256 en base, appareil, expiration 30 jours", async () => {
    const { db, sessions } = env();
    const { token, expiresAt } = await sessions.create(db.users.get("agent1")!, parseDevice(DEVICE) as never, { ip: "1.2.3.4" });
    expect(Buffer.from(token, "base64url").length).toBeGreaterThanOrEqual(32);
    expect(db.sessions[0]).toMatchObject({ token_hash: sha256(token), provider: "mobile", device_id: DEVICE.id, device_name: "iPhone de Saad", platform: "ios", device_model: "iPhone15,2", app_version: "1.0.0" });
    expect(JSON.stringify(db.sessions)).not.toContain(token);
    expect(expiresAt.getTime()).toBe(T0 + MOBILE_SESSION_DAYS * DAY);
    const r = await sessions.resolve(token);
    expect(r).toMatchObject({ user: { id: "agent1" }, session: { deviceId: DEVICE.id } });
  });

  it("expiration glissante : chaque utilisation repousse à 30 jours (au plus une écriture / 5 min) ; 30 jours sans usage → session_expired", async () => {
    const { db, sessions, advance } = env();
    const { token } = await sessions.create(db.users.get("agent1")!, parseDevice(DEVICE) as never, {});
    advance(SLIDE_EVERY_MS - 1000);
    await sessions.resolve(token);
    expect(db.query.mock.calls.filter((c) => String(c[0]).includes("auth:slide"))).toHaveLength(0);
    advance(20 * DAY);
    const r = await sessions.resolve(token);
    expect("session" in r && r.session.expiresAt.getTime()).toBe(T0 + SLIDE_EVERY_MS - 1000 + 20 * DAY + 30 * DAY);
    advance(30 * DAY + 1);
    expect(await sessions.resolve(token)).toEqual({ error: "session_expired" });
  });

  it("rotation : nouveau jeton ; l'ancien reste valable 60 s puis expire", async () => {
    const { db, sessions, advance } = env();
    const { token: old } = await sessions.create(db.users.get("admin1")!, parseDevice(DEVICE) as never, {});
    const first = await sessions.resolve(old);
    if (!("session" in first)) throw new Error("session attendue");
    const { token: fresh } = await sessions.refresh(first.session, {});
    expect(fresh).not.toBe(old);
    expect(db.sessions.find((s) => s.token_hash === sha256(fresh))).toMatchObject({ device_id: DEVICE.id, device_name: "iPhone de Saad" });
    advance(REFRESH_GRACE_MS - 1000);
    expect("user" in (await sessions.resolve(old))).toBe(true);
    advance(2000);
    // Ancien jeton rejoué après la grâce : réutilisation → toute la famille est révoquée (même le nouveau jeton).
    expect(await sessions.resolve(old)).toEqual({ error: "session_revoked" });
    expect(await sessions.resolve(fresh)).toEqual({ error: "session_revoked" });
    expect(db.sessions.every((s) => s.revoked_at)).toBe(true);
  });

  it("refresh avec un jeton déjà remplacé, après la grâce → 401 session_revoked et famille révoquée ; une autre connexion n'est pas touchée", async () => {
    const { db, sessions, advance } = env();
    const { token: old } = await sessions.create(db.users.get("admin1")!, parseDevice(DEVICE) as never, {});
    const other = await sessions.create(db.users.get("admin1")!, parseDevice({ ...DEVICE, id: "android-0000000009", platform: "android" }) as never, {});
    const r = await sessions.resolve(old);
    if (!("session" in r)) throw new Error("session attendue");
    const { token: fresh } = await sessions.refresh(r.session, {});
    // Dans la grâce : nouvel essai toléré (requête rejouée par l'app).
    advance(10_000);
    await expect(sessions.refresh(r.session, {})).resolves.toHaveProperty("token");
    advance(REFRESH_GRACE_MS);
    await expect(sessions.refresh(r.session, {})).rejects.toMatchObject({ status: 401, response: { type: "session_revoked" } });
    expect(await sessions.resolve(fresh)).toEqual({ error: "session_revoked" });
    expect("user" in (await sessions.resolve(other.token))).toBe(true);
  });

  it("révocation (déconnexion, autre appareil, compte désactivé ou sans rôle) → session_revoked ; jeton inconnu aussi", async () => {
    const { db, sessions } = env();
    const { token } = await sessions.create(db.users.get("agent1")!, parseDevice(DEVICE) as never, {});
    db.devices.push({ user_id: "agent1", device_id: DEVICE.id });
    const r = await sessions.resolve(token);
    if (!("session" in r)) throw new Error("session attendue");
    await sessions.revoke(r.session);
    expect(await sessions.resolve(token)).toEqual({ error: "session_revoked" });
    expect(db.devices).toHaveLength(0);
    expect(await sessions.resolve("x".repeat(43))).toEqual({ error: "session_revoked" });
    expect(await sessions.resolve("court")).toEqual({ error: "session_revoked" });

    const { token: t2 } = await sessions.create(db.users.get("agent1")!, parseDevice(DEVICE) as never, {});
    db.users.get("agent1")!.labels = [];
    expect(await sessions.resolve(t2)).toEqual({ error: "session_revoked" });
    db.users.get("agent1")!.labels = ["agent"];
    db.users.get("agent1")!.status = false;
    expect(await sessions.resolve(t2)).toEqual({ error: "session_revoked" });
  });

  it("une nouvelle connexion sur le même appareil révoque la précédente", async () => {
    const { db, sessions } = env();
    const { token: a } = await sessions.create(db.users.get("agent1")!, parseDevice(DEVICE) as never, {});
    const { token: b } = await sessions.create(db.users.get("agent1")!, parseDevice(DEVICE) as never, {});
    expect(await sessions.resolve(a)).toEqual({ error: "session_revoked" });
    expect("user" in (await sessions.resolve(b))).toBe(true);
  });
});

describe("appareils connectés (E-02)", () => {
  it("liste (appareil courant marqué), révocation par le membre ou à distance par l'admin, journal", async () => {
    const { db, sessions, advance } = env();
    const phone = await sessions.create(db.users.get("agent1")!, parseDevice(DEVICE) as never, {});
    advance(1000);
    await sessions.create(db.users.get("agent1")!, parseDevice({ ...DEVICE, id: "android-0000000002", name: "Galaxy", platform: "android" }) as never, {});
    const current = await sessions.resolve(phone.token);
    if (!("session" in current)) throw new Error("session attendue");
    const list = await sessions.devices("agent1", current.session);
    expect(list.map((d) => [d.id, d.name, d.current])).toEqual([["android-0000000002", "Galaxy", false], [DEVICE.id, "iPhone de Saad", true]]);

    const audit = { record: vi.fn(async () => {}) };
    const ctrl = new MobileAuthController({} as never, sessions, audit as never, db as never);
    const adminReq = { user: db.users.get("admin1"), mobileSession: null } as never;
    await expect(ctrl.revokeMember(adminReq, "agent1", DEVICE.id)).resolves.toEqual({ revoked: true });
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({ documentId: "agent1", action: "session", message: "Appareil « iPhone de Saad » de agent1 déconnecté à distance" }));
    expect(await sessions.resolve(phone.token)).toEqual({ error: "session_revoked" });
    const agentReq = { user: db.users.get("agent1") } as never;
    await expect(ctrl.revokeMember(agentReq, "admin1", "x")).rejects.toMatchObject({ status: 403 });
    await expect(ctrl.revokeMine(agentReq, "inconnu-000")).rejects.toMatchObject({ status: 404 });
  });
});

describe("connexion de l'app", () => {
  const login = async (labels: string[]) => {
    const { db, sessions } = env();
    const u = user("u1", labels);
    const auth = { verifyPassword: vi.fn(async () => u) };
    const audit = { record: vi.fn(async () => {}) };
    db.users.set("u1", u);
    const ctrl = new MobileAuthController(auth as never, sessions, audit as never, db as never);
    return ctrl.login({ ip: "1.1.1.1" } as never, { email: "u1@fmt.ma", password: "secret123", device: DEVICE });
  };

  it("membre de l'équipe : jeton, expiration, compte et rôles", async () => {
    const out = await login(["accounting"]);
    expect(out).toMatchObject({ token: expect.any(String), expiresAt: expect.any(String), user: { id: "u1", email: "u1@fmt.ma", roles: ["accounting"] } });
  });

  it("compte client (sans rôle) : 403 forbidden — l'app est réservée à l'équipe", async () => {
    await expect(login([])).rejects.toMatchObject({ status: 403, response: { type: "forbidden" } });
  });

  it("appareil invalide : 400", async () => {
    expect(parseDevice({ id: "x", platform: "ios" })).toHaveProperty("error");
    expect(parseDevice({ id: DEVICE.id, platform: "windows" })).toHaveProperty("error");
    expect(parseDevice({ ...DEVICE, name: "" })).toMatchObject({ name: "iPhone" });
  });
});

describe("middleware et format d'erreur de l'app", () => {
  const run = async (headers: Record<string, string>, sessions: Partial<MobileSessionsService>, url = "/v1/mobile/today") => {
    const auth = { userForToken: vi.fn(async () => user("web", ["admin"])) };
    const mw = new SessionMiddleware(auth as never, sessions as never);
    const req: any = { headers, get: (h: string) => headers[h.toLowerCase()], cookies: { fmt_session: "cookie" }, originalUrl: url };
    const res: any = { status: vi.fn(() => res), json: vi.fn(() => res) };
    const next = vi.fn();
    await mw.use(req, res, next);
    return { req, res, next, auth };
  };

  it("Bearer invalide → 401 session_expired / session_revoked, sans passer au contrôleur", async () => {
    const out = await run({ authorization: "Bearer abc" }, { resolve: vi.fn(async () => ({ error: "session_expired" as const })) });
    expect(out.next).not.toHaveBeenCalled();
    expect(out.res.status).toHaveBeenCalledWith(401);
    expect(out.res.json).toHaveBeenCalledWith(expect.objectContaining({ statusCode: 401, type: "session_expired" }));
  });

  it("Bearer valide → req.user et req.mobileSession ; sans Bearer → cookie du site inchangé", async () => {
    const ok = await run({ authorization: "Bearer tok" }, { resolve: vi.fn(async () => ({ user: user("agent1", ["agent"]), session: { tokenHash: "h", userId: "agent1", deviceId: "d", expiresAt: new Date() } })) });
    expect(ok.req.user.id).toBe("agent1");
    expect(ok.req.mobileSession).toMatchObject({ deviceId: "d" });
    expect(ok.auth.userForToken).not.toHaveBeenCalled();
    const web = await run({}, { resolve: vi.fn() });
    expect(web.auth.userForToken).toHaveBeenCalledWith("cookie");
    expect(web.req.user.id).toBe("web");
    // Connexion de l'app : un ancien jeton envoyé avec n'est pas vérifié.
    const loginReq = await run({ authorization: "Bearer vieux" }, { resolve: vi.fn(async () => ({ error: "session_revoked" as const })) }, "/v1/account/sessions/token");
    expect(loginReq.next).toHaveBeenCalled();
  });

  it("erreurs : catégorie dans type, raison précise dans code, détails conservés ; le site garde son format", () => {
    expect(mobileErrorBody(409, conflict("overpay", "Trop", { remaining: 120 }).getResponse())).toEqual({ statusCode: 409, message: "Trop", type: "overpay", code: "overpay", remaining: 120 });
    expect(mobileErrorBody(409, { message: "x" })).toMatchObject({ type: "conflict" });
    expect(mobileErrorBody(400, new ApiError(400, "passport_expiry", "Passeport").getResponse())).toMatchObject({ type: "validation", code: "passport_expiry" });
    expect(mobileErrorBody(403, new ApiError(403, "user_unauthorized", "Non").getResponse())).toMatchObject({ type: "forbidden" });
    expect(mobileErrorBody(404, new ApiError(404, "document_not_found", "Introuvable").getResponse())).toMatchObject({ type: "not_found", code: "document_not_found" });
    expect(mobileErrorBody(401, { type: "session_revoked", message: "x" })).toMatchObject({ type: "session_revoked" });
    expect(mobileErrorBody(429, "ThrottlerException: Too Many Requests")).toMatchObject({ type: "rate_limited" });
    expect(mobileErrorBody(500, { message: "secret interne" }).message).toBe("Erreur du serveur, réessayez.");
    expect(isMobileRequest({ headers: { "x-fmt-client": "mobile" } })).toBe(true);
    expect(isMobileRequest({ headers: { authorization: "Bearer t" } })).toBe(true);
    expect(isMobileRequest({ headers: { "x-fmt-client": "web" } })).toBe(false);
    expect(bearerToken("Bearer abc.def")).toBe("abc.def");
    expect(bearerToken("Basic abc")).toBeNull();
  });

  it("filtre : réponse mobile pour l'app, comportement Nest par défaut pour le site", () => {
    const filter = new MobileErrorFilter();
    const res: any = { status: vi.fn(() => res), json: vi.fn() };
    const host = (headers: Record<string, string>) => ({ getType: () => "http", switchToHttp: () => ({ getRequest: () => ({ headers, method: "POST", originalUrl: "/x" }), getResponse: () => res }) }) as unknown as ArgumentsHost;
    filter.catch(new HttpException({ message: "Non", code: 403, type: "user_unauthorized" }, 403), host({ "x-fmt-client": "mobile" }));
    expect(res.json).toHaveBeenCalledWith({ statusCode: 403, message: "Non", type: "forbidden", code: "user_unauthorized" });
    const base = vi.spyOn(Object.getPrototypeOf(MobileErrorFilter.prototype), "catch").mockImplementation(() => undefined);
    filter.catch(new HttpException("x", 400), host({ "x-fmt-client": "web" }));
    expect(base).toHaveBeenCalled();
  });
});

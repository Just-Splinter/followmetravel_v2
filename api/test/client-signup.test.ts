import * as argon2 from "argon2";
import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { AuthController } from "../src/auth/auth.controller";
import { authLocale, recoveryEmail, verificationEmail } from "../src/auth/auth-emails";
import { AuthService, SESSION_COOKIE, SHORT_SESSION_MS } from "../src/auth/auth.service";
import { verifiedEmail, type UserRow } from "../src/auth/users";
import { InboxService } from "../src/mail/inbox.service";

const sha256 = (v: string) => createHash("sha256").update(v).digest("hex");
const SITE = "https://site.test";
const DAY = 86_400_000;

/** Tables users / sessions / email_verifications en mémoire, requêtes reconnues par leur texte. */
class FakeDb {
  users: UserRow[] = [];
  sessions: { token_hash: string; user_id: string; provider: string; expires_at: Date }[] = [];
  verifications: { secret_hash: string; user_id: string; expires_at: Date; used_at: Date | null }[] = [];
  recoveries: { secret_hash: string; user_id: string; expires_at: Date; used_at: Date | null }[] = [];

  query = vi.fn(async (sql: string, p: any[] = []) => this.run(sql, p));

  transaction = async <T>(fn: (client: { query: FakeDb["query"] }) => Promise<T>) => fn({ query: this.query });

  private run(sql: string, p: any[]) {
    const res = (rows: any[] = []) => ({ rows, rowCount: rows.length });
    const q = sql.replace(/\s+/g, " ").trim();
    if (q.includes("FROM users WHERE lower(email) = lower($1)")) {
      return res(this.users.filter((u) => u.email.toLowerCase() === String(p[0]).toLowerCase()));
    }
    if (q.includes("FROM users WHERE google_sub = $1")) return res(this.users.filter((u) => u.google_sub === p[0]));
    if (q.startsWith("INSERT INTO users")) {
      if (this.users.some((u) => u.email.toLowerCase() === String(p[1]).toLowerCase())) {
        throw Object.assign(new Error("duplicate"), { code: "23505" });
      }
      const now = new Date();
      const u: UserRow = {
        id: p[0], email: p[1], name: p[2], password_hash: p[3], google_sub: p[4], labels: p[5], prefs: {},
        email_verification: p[6], status: true, password_updated_at: p[3] ? now : null, accessed_at: null, created_at: now, updated_at: now,
      };
      this.users.push(u);
      return res([u]);
    }
    if (q.startsWith("INSERT INTO sessions")) {
      this.sessions.push({ token_hash: p[0], user_id: p[1], provider: p[2], expires_at: p[5] });
      return res();
    }
    if (q.startsWith("UPDATE users SET accessed_at")) return res();
    if (q.startsWith("DELETE FROM sessions WHERE token_hash")) {
      this.sessions = this.sessions.filter((s) => s.token_hash !== p[0]);
      return res();
    }
    if (q.startsWith("DELETE FROM sessions WHERE user_id")) {
      this.sessions = this.sessions.filter((s) => s.user_id !== p[0]);
      return res();
    }
    if (q.startsWith("INSERT INTO email_verifications")) {
      this.verifications.push({ secret_hash: p[0], user_id: p[1], expires_at: p[2], used_at: null });
      return res();
    }
    if (q.startsWith("UPDATE email_verifications SET used_at")) {
      const v = this.verifications.find((x) => x.secret_hash === p[0] && x.user_id === p[1] && !x.used_at && x.expires_at > new Date());
      if (!v) return res();
      v.used_at = new Date();
      return res([{ user_id: v.user_id }]);
    }
    if (q.startsWith("INSERT INTO password_recoveries")) {
      this.recoveries.push({ secret_hash: p[0], user_id: p[1], expires_at: p[2], used_at: null });
      return res();
    }
    if (q.startsWith("UPDATE password_recoveries SET used_at")) {
      const v = this.recoveries.find((x) => x.secret_hash === p[0] && x.user_id === p[1] && !x.used_at && x.expires_at > new Date());
      if (!v) return res();
      v.used_at = new Date();
      return res([{ user_id: v.user_id }]);
    }
    if (q.startsWith("UPDATE users SET password_hash")) {
      const u = this.users.find((x) => x.id === p[0]);
      if (u) u.password_hash = p[1];
      return res();
    }
    if (q.startsWith("UPDATE users SET email_verification = true")) {
      const u = this.users.find((x) => x.id === p[0]);
      if (u) u.email_verification = true;
      return res();
    }
    if (q.startsWith("UPDATE users SET google_sub")) {
      const u = this.users.find((x) => x.id === p[0])!;
      const untrusted = p[3] === true;
      Object.assign(u, {
        google_sub: p[1],
        email_verification: true,
        name: u.name === "" || untrusted ? p[2] : u.name,
        password_hash: untrusted ? null : u.password_hash,
      });
      return res([u]);
    }
    throw new Error(`requête inattendue : ${q}`);
  }
}

function setup() {
  const db = new FakeDb();
  const mailer = { send: vi.fn(async (_m: { to: string; subject: string; html: string }) => ({ messageId: "m1" })) };
  const config = {
    cookie: { secure: true, sameSite: "lax", sessionDays: 30 },
    frontOrigins: [SITE],
    apiPublicUrl: "https://api.test",
    google: { clientId: "", clientSecret: "" },
  } as any;
  const auth = new AuthService(db as any, mailer as any, config);
  const ctrl = new AuthController(auth, config);
  const req = (cookies: Record<string, string> = {}, user: UserRow | null = null) =>
    ({ cookies, user, ip: "1.2.3.4", get: () => "vitest" }) as any;
  const res = () => ({ cookie: vi.fn(), clearCookie: vi.fn() }) as any;
  return { db, mailer, auth, ctrl, req, res };
}

/** Secret du lien envoyé par email (paramètre `secret`). */
const secretOf = (html: string) => new URL(/href="([^"]+)"/.exec(html)![1].replace(/&amp;/g, "&")).searchParams;

describe("inscription d'un client (POST /v1/account)", () => {
  it("crée un compte sans rôle, non vérifié, ouvre la session et envoie le lien de confirmation", async () => {
    const { db, mailer, ctrl, req, res } = setup();
    const r = res();
    const out = await ctrl.register(req(), r, {
      email: " Sara@Example.ma ", password: "voyage2026", name: "Sara Bennani", remember: true, url: `${SITE}/auth/verification`, locale: "en",
    });
    expect(out).toMatchObject({ email: "Sara@Example.ma", name: "Sara Bennani", labels: [], emailVerification: false, verificationSent: true });
    expect(db.users[0].password_hash).not.toBe("voyage2026");
    expect(await argon2.verify(db.users[0].password_hash!, "voyage2026")).toBe(true);

    // Session longue : cookie daté (30 jours).
    const [name, token, opts] = r.cookie.mock.calls[0];
    expect(name).toBe(SESSION_COOKIE);
    expect(opts.expires).toBeInstanceOf(Date);
    expect(db.sessions[0]).toMatchObject({ token_hash: sha256(token), provider: "email" });
    expect(db.sessions[0].expires_at.getTime() - Date.now()).toBeGreaterThan(29 * DAY);

    // Email dans la langue du site, lien vers la page du site.
    const mail = mailer.send.mock.calls[0][0];
    expect(mail.to).toBe("Sara@Example.ma");
    expect(mail.subject).toMatch(/Confirm your email/);
    const params = secretOf(mail.html);
    expect(params.get("userId")).toBe(db.users[0].id);
    expect(db.verifications[0].secret_hash).toBe(sha256(params.get("secret")!));
  });

  it("sans « Se souvenir de moi » : cookie de session du navigateur, 24 h côté serveur", async () => {
    const { db, ctrl, req, res } = setup();
    const r = res();
    await ctrl.register(req(), r, { email: "a@b.ma", password: "12345678", name: "A", remember: false });
    expect(r.cookie.mock.calls[0][2].expires).toBeUndefined();
    const left = db.sessions[0].expires_at.getTime() - Date.now();
    expect(left).toBeLessThanOrEqual(SHORT_SESSION_MS);
    expect(left).toBeGreaterThan(SHORT_SESSION_MS - 60_000);
  });

  it("refuse un email déjà inscrit (409), un mot de passe court, un nom absent, une URL étrangère", async () => {
    const { ctrl, req, res } = setup();
    await ctrl.register(req(), res(), { email: "a@b.ma", password: "12345678", name: "A" });
    await expect(ctrl.register(req(), res(), { email: "A@B.MA", password: "12345678", name: "B" })).rejects.toMatchObject({
      status: 409, response: { type: "user_already_exists" },
    });
    await expect(ctrl.register(req(), res(), { email: "c@b.ma", password: "1234567", name: "C" })).rejects.toMatchObject({ status: 400 });
    await expect(ctrl.register(req(), res(), { email: "c@b.ma", password: "x".repeat(257), name: "C" })).rejects.toMatchObject({ status: 400 });
    await expect(ctrl.register(req(), res(), { email: "c@b.ma", password: "12345678", name: "  " })).rejects.toMatchObject({ status: 400 });
    await expect(ctrl.register(req(), res(), { email: "pas-un-email", password: "12345678", name: "C" })).rejects.toMatchObject({ status: 400 });
    await expect(
      ctrl.register(req(), res(), { email: "c@b.ma", password: "12345678", name: "C", url: "https://evil.test/v" }),
    ).rejects.toMatchObject({ status: 400 });
  });

  it("email non envoyé : le compte est créé quand même, verificationSent à false", async () => {
    const { db, mailer, ctrl, req, res } = setup();
    mailer.send.mockRejectedValueOnce(new Error("SMTP en panne"));
    const out = await ctrl.register(req(), res(), { email: "a@b.ma", password: "12345678", name: "A", url: `${SITE}/auth/verification` });
    expect(out.verificationSent).toBe(false);
    expect(db.users).toHaveLength(1);
  });
});

describe("connexion par email et mot de passe", () => {
  it("remember absent = session longue (dashboard) ; remember false = cookie sans date", async () => {
    const { ctrl, req, res } = setup();
    await ctrl.register(req(), res(), { email: "a@b.ma", password: "12345678", name: "A" });
    const long = res();
    await ctrl.login(req(), long, { email: "a@b.ma", password: "12345678" });
    expect(long.cookie.mock.calls[0][2].expires).toBeInstanceOf(Date);
    const short = res();
    await ctrl.login(req(), short, { email: "a@b.ma", password: "12345678", remember: false });
    expect(short.cookie.mock.calls[0][2].expires).toBeUndefined();
    await expect(ctrl.login(req(), res(), { email: "a@b.ma", password: "mauvais!" })).rejects.toMatchObject({ status: 401 });
  });
});

describe("confirmation de l'email", () => {
  it("le lien confirme le compte une seule fois, sans session", async () => {
    const { db, mailer, ctrl, req, res } = setup();
    await ctrl.register(req(), res(), { email: "a@b.ma", password: "12345678", name: "A", url: `${SITE}/auth/verification` });
    const p = secretOf(mailer.send.mock.calls[0][0].html);
    await ctrl.confirmVerification({ userId: p.get("userId"), secret: p.get("secret") });
    expect(db.users[0].email_verification).toBe(true);
    await expect(ctrl.confirmVerification({ userId: p.get("userId"), secret: p.get("secret") })).rejects.toMatchObject({ status: 401 });
    await expect(ctrl.confirmVerification({ userId: p.get("userId"), secret: "faux" })).rejects.toMatchObject({ status: 401 });
  });

  it("renvoi du lien : connecté seulement, rien à faire si déjà confirmé", async () => {
    const { db, mailer, ctrl, req, res } = setup();
    await ctrl.register(req(), res(), { email: "a@b.ma", password: "12345678", name: "A" });
    expect(mailer.send).not.toHaveBeenCalled();
    await expect(ctrl.verification(req(), { url: `${SITE}/auth/verification` })).rejects.toMatchObject({ status: 401 });
    expect(await ctrl.verification(req({}, db.users[0]), { url: `${SITE}/auth/verification` })).toEqual({ success: true });
    expect(mailer.send).toHaveBeenCalledTimes(1);
    db.users[0].email_verification = true;
    expect(await ctrl.verification(req({}, db.users[0]), { url: `${SITE}/auth/verification` })).toEqual({ success: true, alreadyVerified: true });
    expect(mailer.send).toHaveBeenCalledTimes(1);
  });
});

describe("mot de passe oublié", () => {
  it("lien dans la langue du site ; le nouveau mot de passe ferme les sessions et confirme l'email", async () => {
    const { db, mailer, ctrl, req, res } = setup();
    await ctrl.register(req(), res(), { email: "a@b.ma", password: "ancien123", name: "A" });
    expect(db.users[0].email_verification).toBe(false);
    await ctrl.recovery({ email: "A@B.ma", url: `${SITE}/auth/recovery?espace=client`, locale: "ar" });
    const mail = mailer.send.mock.calls[0][0];
    expect(mail.html).toContain('dir="rtl"');
    const p = secretOf(mail.html);
    expect(p.get("espace")).toBe("client");
    await ctrl.confirmRecovery({ userId: p.get("userId"), secret: p.get("secret"), password: "nouveau123" });
    expect(await argon2.verify(db.users[0].password_hash!, "nouveau123")).toBe(true);
    expect(db.sessions).toHaveLength(0);
    expect(db.users[0].email_verification).toBe(true);
  }, 20_000); // 3 hachages argon2 : lent quand toute la suite tourne en parallèle

  it("email inconnu : même réponse, aucun envoi", async () => {
    const { mailer, ctrl } = setup();
    expect(await ctrl.recovery({ email: "personne@b.ma", url: `${SITE}/auth/recovery` })).toEqual({ success: true });
    expect(mailer.send).not.toHaveBeenCalled();
  });
});

describe("Google sur un compte créé depuis le site", () => {
  it("compte non vérifié : Google le reprend, mot de passe et sessions retirés", async () => {
    const { db, auth, ctrl, req, res } = setup();
    await ctrl.register(req(), res(), { email: "victime@b.ma", password: "12345678", name: "Usurpateur" });
    expect(db.sessions).toHaveLength(1);
    const u = await auth.upsertGoogleUser({ sub: "g-1", email: "victime@b.ma", name: "Vraie Personne" });
    expect(u).toMatchObject({ google_sub: "g-1", email_verification: true, password_hash: null, name: "Vraie Personne" });
    expect(db.sessions).toHaveLength(0);
  });

  it("compte vérifié : Google s'y ajoute, mot de passe gardé", async () => {
    const { db, auth, ctrl, req, res } = setup();
    await ctrl.register(req(), res(), { email: "a@b.ma", password: "12345678", name: "A" });
    db.users[0].email_verification = true;
    const hash = db.users[0].password_hash;
    const u = await auth.upsertGoogleUser({ sub: "g-2", email: "a@b.ma", name: "Autre nom" });
    expect(u).toMatchObject({ password_hash: hash, name: "A" });
    expect(db.sessions).toHaveLength(1);
  });
});

describe("rattachement par email réservé aux adresses confirmées", () => {
  it("verifiedEmail", () => {
    expect(verifiedEmail({ email: " A@B.ma ", email_verification: true })).toBe("a@b.ma");
    expect(verifiedEmail({ email: "a@b.ma", email_verification: false })).toBeNull();
    expect(verifiedEmail({ email: "a@b.ma" })).toBeNull();
    expect(verifiedEmail(null)).toBeNull();
  });

  it("boîte de réception : email passé seulement s'il est confirmé", async () => {
    const db = { query: vi.fn(async (_sql: string, _params: unknown[]) => ({ rows: [] })) };
    const inbox = new InboxService(db as any, {} as any);
    await inbox.list({ id: "u1", email: "A@b.ma", email_verification: false });
    expect(db.query.mock.calls[0][1]).toEqual(["u1", null]);
    await inbox.list({ id: "u1", email: "A@b.ma", email_verification: true });
    expect(db.query.mock.calls[1][1]).toEqual(["u1", "a@b.ma"]);
  });
});

describe("emails du compte", () => {
  it("langue du site, arabe de droite à gauche, nom échappé", () => {
    expect(authLocale("ar")).toBe("ar");
    expect(authLocale("de")).toBe("fr");
    const ar = verificationEmail("ar", "سارة", "https://site.test/v?a=1&b=2");
    expect(ar.html).toContain('dir="rtl"');
    expect(ar.html).toContain("a=1&amp;b=2");
    expect(recoveryEmail("fr", "<b>x</b>", "https://site.test/r").html).toContain("&lt;b&gt;x&lt;/b&gt;");
  });
});

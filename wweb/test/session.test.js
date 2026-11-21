// Cycle de vie de la session et API HTTP du worker, avec un faux client
// whatsapp-web.js (aucun navigateur, aucun compte WhatsApp).
import { EventEmitter } from "node:events";
import { afterEach, describe, expect, it, vi } from "vitest";
import { HttpError, WaSession, backoffMs, typingMs, validateSend } from "../src/session.js";
import { startServer } from "../src/server.js";
import { signedHeaders } from "../src/signing.js";

vi.mock("whatsapp-web.js", () => ({ default: { Client: class {}, LocalAuth: class {} } }));

const SECRET = "0123456789abcdef0123456789abcdef";

class FakeClient extends EventEmitter {
  constructor() {
    super();
    this.info = { wid: { user: "212664586425" }, pushname: "Follow Me Travel" };
    this.sent = [];
    this.registered = true;
    this.failSend = false;
    this.initialize = vi.fn(async () => {});
    this.destroy = vi.fn(async () => {});
    this.logout = vi.fn(async () => {});
    this.isRegisteredUser = vi.fn(async () => this.registered);
    this.getChatById = vi.fn(async () => ({ sendStateTyping: vi.fn(async () => {}), clearState: vi.fn(async () => {}) }));
    this.getContactLidAndPhone = vi.fn(async () => [{ lid: "98765@lid", pn: "212612345678@c.us" }]);
    this.sendMessage = vi.fn(async (chatId, text) => {
      if (this.failSend) throw new Error("Evaluation failed");
      this.sent.push({ chatId, text });
      return { id: { _serialized: `true_${chatId}_${this.sent.length}` } };
    });
  }
}

function setup(extra = {}) {
  const clients = [];
  const events = [];
  const timers = [];
  const session = new WaSession({
    createClient: () => {
      const c = new FakeClient();
      clients.push(c);
      return c;
    },
    toDataUrl: async (qr) => `data:image/png;base64,${Buffer.from(qr).toString("base64")}`,
    forwarder: { push: (e) => events.push(e) },
    clearSession: vi.fn(async () => {}),
    sleep: async () => {},
    timers: { setTimeout: (fn, ms) => (timers.push({ fn, ms }), timers.length), clearTimeout: () => {} },
    ...extra,
  });
  const tick = () => new Promise((r) => setImmediate(r));
  return { session, clients, events, timers, tick, last: () => clients[clients.length - 1] };
}

describe("session : états, QR code, reconnexion", () => {
  it("QR code (data URL + expiration) → authentifié → prêt : numéro connecté, état transmis à l'API", async () => {
    const t = setup();
    await t.session.start();
    expect(t.session.status()).toMatchObject({ state: "disconnected", phase: "starting" });
    t.last().emit("qr", "2@abc");
    await t.tick();
    const s = t.session.status();
    expect(s.state).toBe("qr");
    expect(s.qr.dataUrl).toMatch(/^data:image\/png;base64,/);
    expect(Date.parse(s.qr.expiresAt)).toBeGreaterThan(Date.now());
    t.last().emit("authenticated");
    await t.tick();
    expect(t.session.status()).toMatchObject({ state: "authenticated", qr: null });
    t.last().emit("ready");
    await t.tick();
    expect(t.session.status()).toMatchObject({ state: "ready", me: { number: "212664586425", pushname: "Follow Me Travel" } });
    expect(t.events).toContainEqual(expect.objectContaining({ event: "state", state: "ready" }));
  });

  it("verrous Chromium du pod précédent retirés avant chaque démarrage ; échec du retrait non bloquant", async () => {
    const order = [];
    const clearLocks = vi.fn(async () => {
      order.push("locks");
      if (clearLocks.mock.calls.length === 2) throw new Error("EACCES");
    });
    const t = setup({ clearLocks });
    const create = t.session.createClient;
    t.session.createClient = () => (order.push("client"), create());
    await t.session.start();
    expect(order).toEqual(["locks", "client"]);
    await t.session.lifecycle(() => t.session.boot());
    expect(order).toEqual(["locks", "client", "locks", "client"]);
    expect(t.session.status().phase).toBe("starting");
  });

  it("premier QR valable 60 s, suivants 20 s ; QR plus renouvelé par WhatsApp → qr_timeout, navigateur fermé", async () => {
    let clock = 1_000_000;
    const t = setup({ now: () => clock });
    await t.session.start();
    t.last().emit("qr", "2@first");
    await t.tick();
    expect(Date.parse(t.session.status().qr.expiresAt)).toBe(clock + 60_000);
    clock += 59_000;
    expect(t.session.status().qr).not.toBeNull();
    t.last().emit("qr", "2@second");
    await t.tick();
    expect(Date.parse(t.session.status().qr.expiresAt)).toBe(clock + 20_000);
    clock += 40_000; // expiré depuis 20 s : encore dans le délai de grâce
    t.session.watchdog();
    expect(t.session.status()).toMatchObject({ state: "qr", phase: "waiting_scan", qr: null });
    clock += 15_000; // expiré depuis 35 s, WhatsApp ne renouvelle plus
    const client = t.last();
    t.session.watchdog();
    await t.tick();
    expect(t.session.status()).toMatchObject({ state: "disconnected", phase: "qr_timeout", qr: null });
    expect(t.session.status().lastError).toMatch(/Redémarrer/);
    expect(client.destroy).toHaveBeenCalled();
  });

  it("connexion perdue → reconnexion avec attente croissante ; déconnexion depuis le téléphone → pas de reconnexion, API prévenue", async () => {
    const t = setup();
    await t.session.start();
    t.last().emit("ready");
    await t.tick();
    t.last().emit("disconnected", "NAVIGATION");
    await vi.waitFor(() => expect(t.timers).toHaveLength(1));
    expect(t.session.status()).toMatchObject({ state: "disconnected", phase: "reconnecting" });
    expect(t.events).toContainEqual(expect.objectContaining({ event: "state", state: "disconnected", reason: "network" }));
    t.timers[0].fn();
    await vi.waitFor(() => expect(t.clients).toHaveLength(2));
    expect(t.clients[0].destroy).toHaveBeenCalled();

    t.last().emit("ready");
    await t.tick();
    t.last().emit("disconnected", "LOGOUT");
    await t.tick();
    await t.tick();
    expect(t.session.status()).toMatchObject({ state: "disconnected", phase: "logged_out" });
    expect(t.timers).toHaveLength(1); // aucune nouvelle reconnexion
    expect(t.events).toContainEqual(expect.objectContaining({ event: "state", reason: "logout" }));
  });

  it("numéro restreint par WhatsApp (TOS_BLOCK) : arrêt, raison « banned » transmise", async () => {
    const t = setup();
    await t.session.start();
    t.last().emit("ready");
    await t.tick();
    t.last().emit("disconnected", "TOS_BLOCK");
    await t.tick();
    expect(t.session.status().phase).toBe("banned");
    expect(t.events).toContainEqual(expect.objectContaining({ reason: "banned" }));
    expect(t.timers).toHaveLength(0);
  });

  it("événements d'un ancien client ignorés après redémarrage", async () => {
    const t = setup();
    await t.session.start();
    const old = t.last();
    await t.session.restart();
    old.emit("ready");
    await t.tick();
    expect(t.session.status().state).toBe("disconnected");
    expect(t.clients).toHaveLength(2);
  });

  it("attente de reconnexion : 5 s → 5 min au plus", () => {
    expect(backoffMs(0, () => 0.5)).toBe(5000);
    expect(backoffMs(3, () => 0.5)).toBe(40_000);
    expect(backoffMs(20, () => 0.5)).toBe(300_000);
    expect(typingMs(10)).toBe(1050);
    expect(typingMs(5000)).toBe(4000);
  });
});

describe("session : messages", () => {
  it("message reçu transmis (numéro résolu depuis un LID), groupes ignorés ; messages écrits sur le téléphone transmis, pas ceux de l'API", async () => {
    const t = setup();
    await t.session.start();
    const c = t.last();
    c.emit("ready");
    c.emit("message", { id: { _serialized: "m1" }, from: "212612345678@c.us", fromMe: false, type: "chat", body: "Bonjour", timestamp: 1, _data: { notifyName: "Sara" } });
    c.emit("message", { id: { _serialized: "m2" }, from: "1203@g.us", fromMe: false, type: "chat", body: "groupe", timestamp: 1 });
    c.emit("message", { id: { _serialized: "m3" }, from: "98765@lid", fromMe: false, type: "chat", body: "via lid", timestamp: 1 });
    await vi.waitFor(() => expect(t.events.filter((e) => e.event === "message")).toHaveLength(2));
    expect(t.events.filter((e) => e.event === "message").map((e) => [e.id, e.from, e.name])).toEqual([["m1", "212612345678", "Sara"], ["m3", "212612345678", null]]);

    const sent = await t.session.send({ to: "+212612345678", text: "Réponse de l'agence", idempotencyKey: "msg:abc12345" });
    c.emit("message_create", { id: { _serialized: sent.id }, fromMe: true, to: "212612345678@c.us", type: "chat", body: "Réponse de l'agence", timestamp: 2 });
    c.emit("message_create", { id: { _serialized: "phone1" }, fromMe: true, to: "212612345678@c.us", type: "chat", body: "Écrit sur le téléphone", timestamp: 3 });
    for (const x of t.timers) x.fn();
    await vi.waitFor(() => expect(t.events.filter((e) => e.event === "outgoing")).toHaveLength(1));
    expect(t.events.find((e) => e.event === "outgoing")).toMatchObject({ id: "phone1", to: "212612345678" });
    c.emit("message_ack", { id: { _serialized: sent.id }, fromMe: true, to: "212612345678@c.us" }, 3);
    await t.tick();
    expect(t.events).toContainEqual(expect.objectContaining({ event: "ack", id: sent.id, status: "read" }));
  });

  it("envoi : prêt obligatoire, numéro WhatsApp vérifié, frappe simulée, idempotent ; échecs comptés", async () => {
    const t = setup();
    await t.session.start();
    const c = t.last();
    await expect(t.session.send({ to: "212612345678", text: "x", idempotencyKey: "k-0000001" })).rejects.toMatchObject({ status: 409, code: "not_ready" });
    c.emit("ready");
    await t.tick();
    const a = await t.session.send({ to: "212612345678", text: "Bonjour", idempotencyKey: "k-0000001" });
    const b = await t.session.send({ to: "212612345678", text: "Bonjour", idempotencyKey: "k-0000001" });
    expect(b).toEqual({ ...a, duplicate: true });
    expect(c.sendMessage).toHaveBeenCalledTimes(1);
    expect(c.sendMessage).toHaveBeenCalledWith("212612345678@c.us", "Bonjour", { sendSeen: false });
    expect(c.getChatById).toHaveBeenCalled();

    c.registered = false;
    await expect(t.session.send({ to: "212600000000", text: "x", idempotencyKey: "k-0000002" })).rejects.toMatchObject({ status: 422, code: "not_registered" });
    c.registered = true;
    c.failSend = true;
    await expect(t.session.send({ to: "212600000000", text: "x", idempotencyKey: "k-0000003" })).rejects.toMatchObject({ status: 502 });
    expect(t.session.status().consecutiveFailures).toBe(1);
    // Destinataire LID : pas de vérification de numéro.
    c.failSend = false;
    await t.session.send({ to: "lid:98765432101", text: "x", idempotencyKey: "k-0000004" });
    expect(c.sendMessage).toHaveBeenLastCalledWith("98765432101@lid", "x", { sendSeen: false });
    expect(() => validateSend({ to: "abc", text: "x", idempotencyKey: "k-0000001" })).toThrow(HttpError);
    expect(() => validateSend({ to: "212612345678", text: "", idempotencyKey: "k-0000001" })).toThrow(/vide/);
  });

  it("pièce jointe : PDF envoyé en document (légende = texte), image en photo, types et tailles contrôlés", async () => {
    const t = setup({ makeMedia: (m) => ({ media: m }) });
    await t.session.start();
    const c = t.last();
    c.emit("ready");
    await t.tick();
    const pdf = Buffer.from("%PDF-1.7 test").toString("base64");
    await t.session.send({ to: "212612345678", text: "Votre programme", idempotencyKey: "k-media-01", media: { data: pdf, mimetype: "application/pdf", filename: "Programme Istanbul" } });
    expect(c.sendMessage).toHaveBeenLastCalledWith(
      "212612345678@c.us",
      { media: { data: pdf, mimetype: "application/pdf", filename: "Programme Istanbul.pdf" } },
      { sendSeen: false, caption: "Votre programme", sendMediaAsDocument: true },
    );
    // Image sans texte : photo sans légende.
    await t.session.send({ to: "212612345678", idempotencyKey: "k-media-02", media: { data: "aGVsbG8=", mimetype: "image/jpeg", filename: "flyer.jpg" } });
    expect(c.sendMessage).toHaveBeenLastCalledWith("212612345678@c.us", { media: { data: "aGVsbG8=", mimetype: "image/jpeg", filename: "flyer.jpg" } }, { sendSeen: false });

    const base = { to: "212612345678", idempotencyKey: "k-media-03" };
    expect(() => validateSend({ ...base, media: { data: "aGVsbG8=", mimetype: "text/html" } })).toThrow(/refusée/);
    expect(() => validateSend({ ...base, media: { data: "pas du base64 !", mimetype: "application/pdf" } })).toThrow(/base64/);
    expect(() => validateSend({ ...base, media: { data: "A".repeat(22 * 1024 * 1024), mimetype: "application/pdf" } })).toThrow(/16 Mo/);
    expect(validateSend({ ...base, media: { data: "aGVsbG8=", mimetype: "application/pdf", filename: "../../etc/pa:ss" } }).media.filename).toBe(".. .. etc pa ss.pdf");
    expect(validateSend({ ...base, media: { data: "aGVsbG8=", mimetype: "image/png" } }).media.filename).toBe("document.png");
  });

  it("déconnexion volontaire : logout WhatsApp, session effacée, API prévenue", async () => {
    const t = setup();
    await t.session.start();
    const c = t.last();
    c.emit("ready");
    await t.tick();
    await t.session.logout();
    expect(c.logout).toHaveBeenCalled();
    expect(t.session.clearSession).toHaveBeenCalled();
    expect(t.session.status()).toMatchObject({ state: "disconnected", phase: "logged_out", me: null });
    expect(t.events).toContainEqual(expect.objectContaining({ event: "state", reason: "logout" }));
  });
});

describe("API HTTP du worker", () => {
  let server;
  afterEach(() => server?.close());

  async function serve() {
    const t = setup();
    await t.session.start();
    server = await startServer({ port: 0, host: "127.0.0.1", session: t.session, secret: SECRET });
    const base = `http://127.0.0.1:${server.address().port}`;
    const call = (method, path, body, o = {}) => {
      const raw = body === undefined ? "" : JSON.stringify(body);
      const headers = o.unsigned ? {} : signedHeaders(o.secret ?? SECRET, method, path, raw);
      return fetch(`${base}${path}`, { method, headers: { ...headers, ...(o.headers ?? {}), ...(raw ? { "Content-Type": "application/json" } : {}) }, body: raw || undefined });
    };
    return { ...t, call, base };
  }

  it("/health sans signature ; le reste signé (mauvais secret, rejeu refusés)", async () => {
    const t = await serve();
    expect(await (await fetch(`${t.base}/health`)).json()).toMatchObject({ ok: true, state: "disconnected" });
    expect((await t.call("GET", "/status", undefined, { unsigned: true })).status).toBe(401);
    expect((await t.call("GET", "/status", undefined, { secret: "x".repeat(32) })).status).toBe(401);
    const headers = signedHeaders(SECRET, "GET", "/status", "");
    expect((await fetch(`${t.base}/status`, { headers })).status).toBe(200);
    expect((await fetch(`${t.base}/status`, { headers })).status).toBe(401); // rejeu
    expect((await t.call("GET", "/inconnu")).status).toBe(404);
  });

  it("/send : pas prêt → 409 ; prêt → id du message ; /restart → 202 ; /logout → 200", async () => {
    const t = await serve();
    const body = { to: "212612345678", text: "Bonjour", idempotencyKey: "outbox:job1" };
    const r1 = await t.call("POST", "/send", body);
    expect(r1.status).toBe(409);
    expect(await r1.json()).toMatchObject({ error: "not_ready" });
    t.last().emit("ready");
    await t.tick();
    const r2 = await t.call("POST", "/send", body);
    expect(r2.status).toBe(200);
    expect((await r2.json()).id).toMatch(/^true_212612345678@c\.us_/);
    const status = await (await t.call("GET", "/status")).json();
    expect(status).toMatchObject({ state: "ready", me: { number: "212664586425" } });
    expect((await t.call("POST", "/restart", {})).status).toBe(202);
    expect((await t.call("POST", "/logout", {})).status).toBe(200);
  });
});

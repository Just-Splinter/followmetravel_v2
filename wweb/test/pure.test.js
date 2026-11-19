import { describe, expect, it, vi } from "vitest";
import { sign, signedHeaders, verify } from "../src/signing.js";
import { createLogger, maskPhone, scrub } from "../src/log.js";
import { chatKind, isForwardable, jidToLid, jidToPhone, toAckEvent, toInboundEvent, toOutgoingEvent } from "../src/inbound.js";
import { Forwarder, retryDelayMs } from "../src/forwarder.js";
import { loadConfig } from "../src/config.js";

const SECRET = "0123456789abcdef0123456789abcdef";

describe("signature HMAC (même calcul que l'API)", () => {
  it("vecteur commun avec api/test/wweb.test.ts", () => {
    expect(sign(SECRET, "1763550000000", "POST", "/v1/whatsapp/wweb/inbound", '{"event":"ack","id":"x","status":"read"}')).toBe(
      "v1=698497dc8d1c0ec68138e70643a8c4e0b8c8d2e93626015c34422dd68fd7a588",
    );
  });
  it("accepte une requête signée ; refuse corps modifié, autre chemin, horloge décalée, secret court", () => {
    const now = 1_763_550_000_000;
    const h = signedHeaders(SECRET, "POST", "/send", '{"a":1}', now);
    expect(verify(SECRET, h, "POST", "/send", '{"a":1}', now + 1000)).toMatchObject({ ok: true });
    // En-têtes en minuscules (node:http).
    const lower = Object.fromEntries(Object.entries(h).map(([k, v]) => [k.toLowerCase(), v]));
    expect(verify(SECRET, lower, "POST", "/send", '{"a":1}', now).ok).toBe(true);
    expect(verify(SECRET, h, "POST", "/send", '{"a":2}', now)).toEqual({ ok: false, reason: "signature" });
    expect(verify(SECRET, h, "POST", "/logout", '{"a":1}', now).ok).toBe(false);
    expect(verify(SECRET, h, "POST", "/send", '{"a":1}', now + 6 * 60_000)).toEqual({ ok: false, reason: "clock" });
    expect(verify("court", h, "POST", "/send", '{"a":1}', now)).toEqual({ ok: false, reason: "secret" });
    expect(verify(SECRET, {}, "GET", "/status", "", now)).toEqual({ ok: false, reason: "headers" });
  });
});

describe("journaux sans numéro ni texte", () => {
  it("masque les numéros et les identifiants qui les contiennent ; ne journalise jamais le texte", () => {
    expect(maskPhone("212612345678")).toBe("2126••••••78");
    expect(scrub("true_212612345678@c.us_3EB0")).toBe("true_2126••••••78@c.us_3EB0");
    const lines = [];
    const log = createLogger({ write: (l) => lines.push(JSON.parse(l)), now: () => new Date("2026-11-19T10:00:00Z") });
    log.info("message reçu de 212612345678", { from: "212612345678", text: "Bonjour, mon passeport…", nested: { phone: "+212 612345678" } });
    log.debug("invisible");
    expect(lines).toHaveLength(1);
    expect(JSON.stringify(lines[0])).not.toMatch(/612345678|passeport/);
    expect(lines[0]).not.toHaveProperty("text");
  });
});

describe("messages whatsapp-web.js → événements", () => {
  const base = { id: { _serialized: "false_212612345678@c.us_ABC" }, from: "212612345678@c.us", to: "212664586425@c.us", fromMe: false, type: "chat", body: "Salam [ref:AB23CD]", timestamp: 1_763_550_000, hasMedia: false };

  it("conversations individuelles seulement (ni groupe, ni statut, ni diffusion, ni chaîne)", () => {
    expect(chatKind("123@g.us")).toBe("group");
    expect(chatKind("status@broadcast")).toBe("status");
    expect(chatKind("1@newsletter")).toBe("group");
    expect(isForwardable(base)).toBe(true);
    expect(isForwardable({ ...base, from: "120363@g.us" })).toBe(false);
    expect(isForwardable({ ...base, from: "status@broadcast", isStatus: true })).toBe(false);
    expect(isForwardable({ ...base, broadcast: true })).toBe(false);
    expect(isForwardable({ ...base, type: "e2e_notification" })).toBe(false);
    expect(isForwardable({ ...base, fromMe: true })).toBe(false);
    expect(isForwardable({ ...base, from: "123456789012345@lid" })).toBe(true);
  });

  it("événement « message » : numéro, type, texte (code [ref:…] gardé), horodatage en ms", () => {
    expect(toInboundEvent(base, { name: "Sara" })).toEqual({
      event: "message", id: "false_212612345678@c.us_ABC", from: "212612345678", lid: null, name: "Sara", timestamp: 1_763_550_000_000, type: "text", body: "Salam [ref:AB23CD]", hasMedia: false,
    });
    expect(toInboundEvent({ ...base, type: "ptt", body: "", hasMedia: true }).type).toBe("audio");
    expect(toInboundEvent({ ...base, from: "98765432101234@lid" }, { phone: "212612345678", lid: "lid:98765432101234" })).toMatchObject({ from: "212612345678", lid: "lid:98765432101234" });
    expect(jidToPhone("98765432101234@lid")).toBeNull();
    expect(jidToLid("98765432101234@lid")).toBe("lid:98765432101234");
  });

  it("accusés : envoyé, distribué, lu ; en attente ignoré ; message envoyé depuis le téléphone", () => {
    const out = { ...base, fromMe: true, from: "212664586425@c.us", to: "212612345678@c.us" };
    expect(toAckEvent(out, 1, 5)).toEqual({ event: "ack", id: base.id._serialized, status: "sent", timestamp: 5 });
    expect(toAckEvent(out, 2)?.status).toBe("delivered");
    expect(toAckEvent(out, 3)?.status).toBe("read");
    expect(toAckEvent(out, 4)?.status).toBe("read");
    expect(toAckEvent(out, -1)?.status).toBe("failed");
    expect(toAckEvent(out, 0)).toBeNull();
    expect(toAckEvent(base, 3)).toBeNull();
    expect(toOutgoingEvent(out)).toMatchObject({ event: "outgoing", to: "212612345678", body: base.body });
  });
});

describe("envoi des événements à l'API", () => {
  it("dans l'ordre, signé ; API injoignable → nouvel essai ; 4xx définitif → abandonné", async () => {
    const calls = [];
    let fail = 1;
    const fetchImpl = vi.fn(async (url, init) => {
      calls.push({ url: String(url), init });
      if (fail-- > 0) throw new Error("ECONNREFUSED");
      return { ok: true, status: 200 };
    });
    const timers = { setTimeout: (fn) => (setImmediate(fn), 1), clearTimeout: () => {} };
    const f = new Forwarder({ url: "http://api:3000/v1/whatsapp/wweb/inbound", secret: SECRET, fetchImpl, timers });
    f.push({ event: "message", id: "1" });
    f.push({ event: "ack", id: "1", status: "read" });
    await vi.waitFor(() => expect(f.size).toBe(0));
    expect(calls.map((c) => JSON.parse(c.init.body).event)).toEqual(["message", "message", "ack"]);
    const { headers, body } = calls[1].init;
    expect(verify(SECRET, headers, "POST", "/v1/whatsapp/wweb/inbound", body).ok).toBe(true);

    const refused = new Forwarder({ url: "http://api/x", secret: SECRET, fetchImpl: async () => ({ ok: false, status: 401 }), timers });
    refused.push({ event: "message", id: "2" });
    await vi.waitFor(() => expect(refused.size).toBe(0));
    expect(retryDelayMs(0)).toBe(1000);
    expect(retryDelayMs(10)).toBe(60_000);
  });

  it("file pleine : les accusés partent avant les messages", () => {
    const f = new Forwarder({ url: "http://api/x", secret: SECRET, maxQueue: 2, fetchImpl: async () => ({ ok: true, status: 200 }) });
    f.running = true; // pas d'envoi pendant le test
    f.push({ event: "message", id: "1" });
    f.push({ event: "ack", id: "1" });
    f.push({ event: "message", id: "2" });
    expect(f.queue.map((q) => q.event.id + q.event.event)).toEqual(["1message", "2message"]);
  });
});

describe("configuration", () => {
  it("secret partagé et URL de l'API obligatoires", () => {
    expect(() => loadConfig({ WWEB_SHARED_SECRET: "court", API_INBOUND_URL: "http://api" })).toThrow(/WWEB_SHARED_SECRET/);
    expect(() => loadConfig({ WWEB_SHARED_SECRET: SECRET })).toThrow(/API_INBOUND_URL/);
    expect(loadConfig({ WWEB_SHARED_SECRET: SECRET, API_INBOUND_URL: "http://api:3000/v1/whatsapp/wweb/inbound" })).toMatchObject({ port: 3100, sessionDir: "/data/session", clientId: "agence", authTimeoutMs: 120_000 });
    expect(loadConfig({ WWEB_SHARED_SECRET: SECRET, API_INBOUND_URL: "http://api", WWEB_AUTH_TIMEOUT_MS: "5000" }).authTimeoutMs).toBe(30_000);
  });
});

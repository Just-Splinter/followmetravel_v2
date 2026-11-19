// WhatsApp Web (worker wweb/) : transport, textes locaux, garde-fous
// anti-blocage, événements du worker — avec un faux worker (aucun navigateur,
// aucun compte WhatsApp).
import { describe, expect, it, vi } from "vitest";
import { DEFAULT_AGENCY } from "../src/agency/agency";
import { AgentTools } from "../src/chat/agent.tools";
import { ChatAgentService } from "../src/chat/agent.service";
import { ChatService } from "../src/chat/chat.service";
import type { Config } from "../src/config";
import { WA_TRIGGERS } from "../src/whatsapp/whatsapp.core";
import { WhatsappSender } from "../src/whatsapp/whatsapp.sender";
import { WWEB_INBOUND_PATH, WhatsappService } from "../src/whatsapp/whatsapp.service";
import type { WwebApi, WwebSendResult, WwebStatus } from "../src/whatsapp/wweb.client";
import { WwebAdminController } from "../src/whatsapp/wweb.controller";
import {
  DEFAULT_GUARDRAILS, DEFAULT_WWEB_TEXTS, capReached, parseGuardrails, parseWwebEvent, parseWwebSettings, randomDelayMs, recipientIssue, renderText,
  textFor, textVariables, wwebHeaders, wwebSign, wwebVerify,
} from "../src/whatsapp/wweb.core";
import { WwebTransport } from "../src/whatsapp/wweb.transport";
import { AGENT, MemStore, fakeAi, fakeKapso, reply } from "./chat.helpers";
import { moroccoClock } from "../src/chat/chat.core";
/** Heures calmes d'une heure de part et d'autre de l'heure réelle du Maroc (pas de minute oubliée à 23:59). */
function quietAroundNow() {
  const [h, m] = moroccoClock(new Date()).time.split(":").map(Number);
  const at = (delta: number) => { const t = (h * 60 + m + delta + 1440) % 1440; return `${String(Math.floor(t / 60)).padStart(2, "0")}:${String(t % 60).padStart(2, "0")}`; };
  return { enabled: true, from: at(-60), to: at(60) };
}


const SECRET = "0123456789abcdef0123456789abcdef";

const RES = {
  $id: "res1", $createdAt: "2026-11-01T10:00:00.000Z", ref: "FMT-20261101-AB12", packageId: "pkg1", packageTitle: "Istanbul & Cappadoce", status: "confirmed",
  dateFrom: "12/03", dateTo: "19/03", travelStart: "2027-03-12", travelEnd: "2027-03-19", totalPax: 2, totalEstimate: 20000, payments: "[]",
  participants: JSON.stringify([{ fullName: "Sara Bennani", phone: "0612345678" }]), userId: "u1", userName: "Sara Bennani",
};

/** Faux worker : réponses programmables, envois enregistrés. */
function fakeWorker() {
  const sent: { to: string; text: string; key: string }[] = [];
  const responses: WwebSendResult[] = [];
  let n = 0;
  const status: WwebStatus = { state: "ready", phase: "connected", qr: null, me: { number: "212664586425", pushname: "Follow Me Travel" }, lastError: null, lastActivityAt: null, since: null };
  const api: WwebApi & { status: ReturnType<typeof vi.fn> } = {
    status: vi.fn(async () => status),
    send: vi.fn(async (to: string, text: string, key: string): Promise<WwebSendResult> => {
      sent.push({ to, text, key });
      return responses.shift() ?? { ok: true, id: `true_${to}@c.us_${++n}` };
    }),
    logout: vi.fn(async () => ({ ok: true })),
    restart: vi.fn(async () => ({ ok: true })),
  };
  return { api, sent, responses, status };
}

function setup(o: { settings?: Record<string, unknown>; provider?: "kapso" | "wweb"; configured?: boolean; steps?: Parameters<typeof fakeAi>[0] } = {}) {
  const store = new MemStore();
  store.values = {
    connection: { provider: o.provider ?? "wweb", phoneNumberId: "1100", wabaId: "2200", enabled: true },
    quiet_hours: { enabled: false },
    agent: { enabled: true, web: { mode: "suggestion" }, debounceSeconds: { whatsapp: 0, web: 0 } },
    ...(o.settings ?? {}),
  };
  const { api: kapso, sent: kapsoSent } = fakeKapso();
  const worker = fakeWorker();
  const secrets = { get: vi.fn(async () => "kapso_key_123456"), describe: vi.fn(async () => ({ configured: true })), registerTester: vi.fn() };
  const push = { notifyStaff: vi.fn(async () => {}), notifyStaffMany: vi.fn(async () => {}) };
  const audit = { record: vi.fn(async () => {}) };
  const config = { wweb: { url: o.configured === false ? "" : "http://wweb:3100", sharedSecret: SECRET }, seo: { siteUrl: "https://www.followmetravel.ma", indexNow: false } } as unknown as Config;
  const transport = new WwebTransport(store, config, push as never, audit as never);
  transport.client = worker.api;
  const sender = new WhatsappSender(store, secrets as never, undefined, transport);
  sender.kapso = kapso;
  const docs = {
    allRows: vi.fn(async () => []),
    findRow: vi.fn(async () => { throw new Error("introuvable"); }),
    insert: vi.fn(async () => {}),
    patch: vi.fn(async () => ({})),
    onUpdated: vi.fn(),
  };
  const agency = { get: vi.fn(async () => ({ ...DEFAULT_AGENCY })) };
  const tools = new AgentTools(docs as never, { availability: vi.fn() } as never, agency as never, store, config, push as never);
  const { ai } = fakeAi(o.steps ?? [reply("Bonjour !", "info")]);
  const agent = new ChatAgentService(ai as never, tools, store, agency as never);
  const chat = new ChatService(store, agent, sender, docs as never, agency as never, tools, audit as never, push as never);
  const wa = new WhatsappService(store, sender, chat, secrets as never, docs as never, agency as never, { onTrigger: vi.fn() } as never, audit as never, push as never);
  wa.rand = () => 0.5;
  return { store, wa, chat, sender, transport, worker, kapso, kapsoSent, push, audit };
}

/** Événement signé du worker → POST /v1/whatsapp/wweb/inbound. */
async function fromWorker(wa: WhatsappService, body: unknown, o: { secret?: string; now?: number } = {}) {
  const raw = JSON.stringify(body);
  const headers = Object.fromEntries(Object.entries(wwebHeaders(o.secret ?? SECRET, "POST", WWEB_INBOUND_PATH, raw, o.now ?? Date.now())).map(([k, v]) => [k.toLowerCase(), v]));
  const res = await wa.receiveWweb(Buffer.from(raw), headers, body);
  await new Promise((r) => setTimeout(r, 30));
  return res;
}

const inbound = (id: string, text: string, from = "212612345678") => ({ event: "message", id, from, lid: null, name: "Sara", timestamp: Date.now(), type: "text", body: text, hasMedia: false });

/* ── Fonctions pures ───────────────────────────────────────────────── */

describe("signature des échanges avec le worker", () => {
  it("vecteur commun avec wweb/test/pure.test.js (même calcul des deux côtés)", () => {
    expect(wwebSign(SECRET, "1763550000000", "POST", "/v1/whatsapp/wweb/inbound", '{"event":"ack","id":"x","status":"read"}')).toBe(
      "v1=698497dc8d1c0ec68138e70643a8c4e0b8c8d2e93626015c34422dd68fd7a588",
    );
  });
  it("corps modifié, autre chemin, horloge décalée, secret court → refus", () => {
    const now = 1_763_550_000_000;
    const raw = '{"a":1}';
    const h = Object.fromEntries(Object.entries(wwebHeaders(SECRET, "POST", "/p", raw, now)).map(([k, v]) => [k.toLowerCase(), v]));
    expect(wwebVerify(SECRET, h, "POST", "/p", Buffer.from(raw), now)).toBe(true);
    expect(wwebVerify(SECRET, h, "POST", "/p", '{"a":2}', now)).toBe(false);
    expect(wwebVerify(SECRET, h, "POST", "/autre", raw, now)).toBe(false);
    expect(wwebVerify(SECRET, h, "POST", "/p", raw, now + 6 * 60_000)).toBe(false);
    expect(wwebVerify("court", h, "POST", "/p", raw, now)).toBe(false);
    expect(wwebVerify(SECRET, {}, "POST", "/p", raw, now)).toBe(false);
  });
});

describe("textes locaux et garde-fous", () => {
  it("un texte par déclencheur, avec les variables du catalogue seulement", () => {
    for (const t of WA_TRIGGERS) {
      expect(DEFAULT_WWEB_TEXTS[t.key]?.fr, t.key).toBeTruthy();
      expect(textVariables(DEFAULT_WWEB_TEXTS[t.key].fr).unknown, t.key).toEqual([]);
      expect(textVariables(DEFAULT_WWEB_TEXTS[t.key].ar).unknown, t.key).toEqual([]);
    }
    const s = parseWwebSettings({ texts: { offer_sent: { fr: "  Bonjour {{client_first_name}}  \r\n" } } });
    expect(s.texts.offer_sent.fr).toBe("Bonjour {{client_first_name}}");
    expect(s.texts.offer_sent.ar).toBe(DEFAULT_WWEB_TEXTS.offer_sent.ar);
    expect(textFor(s, "offer_sent", "ar")).toBe(DEFAULT_WWEB_TEXTS.offer_sent.ar);
    expect(textFor(s, "payment_recorded", "ar")).toBe(DEFAULT_WWEB_TEXTS.payment_recorded.fr); // pas de texte arabe → français
  });

  it("rendu : variables remplies ; variable sans valeur → envoi bloqué", () => {
    expect(renderText("Bonjour {{client_first_name}}, dossier {{ reservation_ref }}.", { client_first_name: "Sara", reservation_ref: "FMT-1" })).toEqual({ text: "Bonjour Sara, dossier FMT-1.", missing: [] });
    expect(renderText("Avis : {{review_url}}", {}).missing).toEqual(["review_url"]);
  });

  it("bornes des réglages, attente aléatoire, plafonds", () => {
    expect(parseGuardrails(undefined)).toEqual(DEFAULT_GUARDRAILS);
    expect(DEFAULT_GUARDRAILS).toMatchObject({ minDelaySeconds: 8, maxDelaySeconds: 20, maxPerHour: 25, maxPerDay: 120, allowMarketing: false });
    expect(parseGuardrails({ minDelaySeconds: 1, maxDelaySeconds: 2, maxPerHour: 1000, maxPerDay: 5, failureThreshold: 0 })).toMatchObject({ minDelaySeconds: 5, maxDelaySeconds: 5, maxPerHour: 60, maxPerDay: 60, failureThreshold: 2 });
    expect(parseGuardrails({ minDelaySeconds: 30, maxDelaySeconds: 10 })).toMatchObject({ minDelaySeconds: 30, maxDelaySeconds: 30 });
    expect(randomDelayMs(DEFAULT_GUARDRAILS, () => 0)).toBe(8000);
    expect(randomDelayMs(DEFAULT_GUARDRAILS, () => 1)).toBe(20_000);
    expect(capReached(DEFAULT_GUARDRAILS, 24, 100)).toBeNull();
    expect(capReached(DEFAULT_GUARDRAILS, 25, 100)).toBe("hour");
    expect(capReached(DEFAULT_GUARDRAILS, 3, 120)).toBe("day");
  });

  it("destinataires : jamais d'offre par défaut ; un numéro qui ne nous a pas écrit seulement pour son dossier", () => {
    const g = DEFAULT_GUARDRAILS;
    expect(recipientIssue(g, { category: "MARKETING", hasWrittenToUs: true, reservationId: null })).toBe("marketing_disabled_wweb");
    expect(recipientIssue({ ...g, allowMarketing: true }, { category: "MARKETING", hasWrittenToUs: true, reservationId: null })).toBeNull();
    expect(recipientIssue({ ...g, allowMarketing: true }, { category: "MARKETING", hasWrittenToUs: false, reservationId: null })).toBe("never_wrote");
    expect(recipientIssue(g, { category: "UTILITY", hasWrittenToUs: false, reservationId: "res1" })).toBeNull();
    expect(recipientIssue(g, { category: "UTILITY", hasWrittenToUs: false, reservationId: null })).toBe("never_wrote");
    expect(recipientIssue({ ...g, strictKnownContacts: true }, { category: "UTILITY", hasWrittenToUs: false, reservationId: "res1" })).toBe("never_wrote");
  });

  it("événements du worker → forme commune des webhooks", () => {
    const [m] = parseWwebEvent(inbound("false_212612345678@c.us_A", "Bonjour [ref:AB23CD]"));
    expect(m.message).toMatchObject({ wamid: "wweb:false_212612345678@c.us_A", direction: "in", phone: "212612345678", text: "Bonjour [ref:AB23CD]", contactName: "Sara", status: "received" });
    const [voice] = parseWwebEvent({ ...inbound("v1", ""), type: "audio", hasMedia: true });
    expect(voice.message).toMatchObject({ type: "audio", text: "[Message vocal]", mediaType: "audio" });
    const [lid] = parseWwebEvent({ ...inbound("l1", "x"), from: null, lid: "lid:98765432101" });
    expect(lid.message).toMatchObject({ phone: null, bsuid: "lid:98765432101" });
    expect(parseWwebEvent({ ...inbound("n1", "x"), from: null })).toEqual([]);
    const [ack] = parseWwebEvent({ event: "ack", id: "a1", status: "read" });
    expect(ack).toMatchObject({ event: "whatsapp.message.read", message: { wamid: "wweb:a1", direction: "out", status: "read" } });
    expect(parseWwebEvent({ event: "ack", id: "a1", status: "pending" })).toEqual([]);
    expect(parseWwebEvent("x")).toEqual([]);
  });
});

/* ── Événements du worker → conversations ────────────────────────────── */

describe("entrant WhatsApp Web : même parcours que Kapso", () => {
  it("signature exigée ; message → contact, conversation, agent programmé ; doublon ignoré", async () => {
    const t = setup();
    expect((await fromWorker(t.wa, inbound("m1", "Salam"), { secret: "x".repeat(32) })).status).toBe(401);
    expect((await fromWorker(t.wa, inbound("m1", "Salam"), { now: Date.now() - 10 * 60_000 })).status).toBe(401);
    expect(await fromWorker(t.wa, inbound("m1", "Salam"))).toEqual({ status: 200 });
    expect(await fromWorker(t.wa, inbound("m1", "Salam"))).toEqual({ status: 200, duplicate: true });
    expect(t.store.contacts).toHaveLength(1);
    expect(t.store.contacts[0]).toMatchObject({ phone_e164: "+212612345678", profile_name: "Sara" });
    expect(t.store.msgs.filter((m) => m.direction === "in")).toHaveLength(1);
    expect(t.store.msgs[0]).toMatchObject({ wamid: "wweb:m1", body: "Salam", origin: "contact" });
    expect(t.store.convs[0].agent_due_at).not.toBeNull();
    expect((await fromWorker(t.wa, { event: "inconnu", id: "z" })).status).toBe(400);
  });

  it("worker non configuré → 503", async () => {
    const t = setup({ configured: false });
    expect((await fromWorker(t.wa, inbound("m1", "Salam"))).status).toBe(503);
  });

  it("accusés : statut du message envoyé (sans recul) ; accusé arrivé trop tôt → repris plus tard", async () => {
    const t = setup();
    await fromWorker(t.wa, inbound("m1", "Bonjour"));
    await t.chat.reply(t.store.convs[0].id, AGENT, "Bonjour, ici Nadia.");
    const out = t.store.msgs.find((m) => m.direction === "out")!;
    expect(out.wamid).toMatch(/^wweb:true_212612345678@c\.us_/);
    const id = out.wamid!.slice(5);
    await fromWorker(t.wa, { event: "ack", id, status: "read" });
    await fromWorker(t.wa, { event: "ack", id, status: "delivered" });
    expect(t.store.msgs.find((m) => m.id === out.id)!.status).toBe("read");
    await fromWorker(t.wa, { event: "ack", id: "inconnu", status: "sent" });
    expect(t.store.hooks.get("wweb:ack:inconnu:sent")!.status).toBe("failed");
  });

  it("message écrit sur le téléphone de l'agence → réponse humaine, l'assistant se met en pause", async () => {
    const t = setup();
    await fromWorker(t.wa, inbound("m1", "Bonjour"));
    await fromWorker(t.wa, { event: "outgoing", id: "phone1", to: "212612345678", timestamp: Date.now(), type: "text", body: "Réponse depuis le téléphone" });
    expect(t.store.msgs.find((m) => m.wamid === "wweb:phone1")).toMatchObject({ origin: "human_kapso", direction: "out", body: "Réponse depuis le téléphone" });
    expect(new Date(t.store.convs[0].agent_paused_until!).getTime()).toBeGreaterThan(Date.now());
  });

  it("déconnexion de l'appareil → envois suspendus et gérant alerté ; nouveau scan → reprise automatique", async () => {
    const t = setup();
    await fromWorker(t.wa, { event: "state", state: "disconnected", reason: "logout" });
    expect(await t.transport.state()).toMatchObject({ paused: true, kind: "logout" });
    expect(t.push.notifyStaff).toHaveBeenCalledWith("wa_link_down", expect.objectContaining({ reason: expect.stringContaining("QR") }));
    expect((await t.sender.ready()).ok).toBe(false);
    await fromWorker(t.wa, { event: "state", state: "ready" });
    expect(await t.transport.state()).toMatchObject({ paused: false });
    // Numéro restreint : pas de reprise automatique.
    await fromWorker(t.wa, { event: "state", state: "disconnected", reason: "banned" });
    await fromWorker(t.wa, { event: "state", state: "ready" });
    expect(await t.transport.state()).toMatchObject({ paused: true, kind: "banned" });
  });
});

/* ── Transport : un fournisseur actif à la fois ───────────────────────── */

describe("fournisseur actif", () => {
  it("Kapso par défaut : rien ne change (fenêtre de 24 h, worker jamais appelé)", async () => {
    const t = setup({ provider: "kapso" });
    t.store.values.connection = { phoneNumberId: "1100", wabaId: "2200", enabled: true }; // réglage enregistré avant WhatsApp Web
    expect(await t.sender.provider()).toBe("kapso");
    const c = await t.store.upsertWaContact({ bsuid: null, phone: "212612345678" });
    const { conv } = await t.store.openConversation(c.id, "whatsapp");
    await t.store.updateConversation(conv.id, { csw_expires_at: new Date(Date.now() + 3_600_000) });
    await t.chat.reply(conv.id, AGENT, "Bonjour");
    expect(t.kapsoSent).toHaveLength(1);
    expect(t.worker.api.send).not.toHaveBeenCalled();
  });

  it("WhatsApp Web : réponse libre hors 24 h si le client a écrit ; jamais à un contact qui ne nous a pas écrit", async () => {
    const t = setup();
    await fromWorker(t.wa, inbound("m1", "Bonjour"));
    const conv = t.store.convs[0];
    await t.store.updateConversation(conv.id, { csw_expires_at: new Date(Date.now() - 1000) });
    await t.chat.reply(conv.id, AGENT, "Bonjour, toujours disponible !");
    expect(t.worker.sent).toEqual([expect.objectContaining({ to: "212612345678", text: "Bonjour, toujours disponible !" })]);
    expect(t.kapsoSent).toHaveLength(0);
    const detail = await t.chat.detail(conv.id, AGENT);
    expect(detail.conversation).toMatchObject({ provider: "wweb", windowOpen: true, freeReply: true });

    const stranger = await t.store.upsertPhoneContact("+212699999999");
    const { conv: c2 } = await t.store.openConversation(stranger.id, "whatsapp");
    await expect(t.chat.reply(c2.id, AGENT, "Bonjour")).rejects.toThrow(/jamais écrit/);
    await expect(t.wa.sendTemplateFromInbox(conv.id, AGENT, { name: "x", language: "fr" })).rejects.toThrow(/pas de modèle Meta/);
  });

  it("changement de fournisseur : admin, worker configuré, audité", async () => {
    const t = setup({ provider: "kapso", configured: false });
    const ctrl = new WwebAdminController(t.transport, t.store, t.audit as never);
    const req = (labels: string[]) => ({ user: { id: "u1", name: "Gérant", email: "g@x.ma", labels } }) as never;
    await expect(ctrl.provider(req(["agent"]), { provider: "wweb" })).rejects.toThrow(/administrateur/);
    await expect(ctrl.provider(req(["admin"]), { provider: "wweb" })).rejects.toThrow(/non configuré/);
    const ok = setup({ provider: "kapso" });
    const ctrl2 = new WwebAdminController(ok.transport, ok.store, ok.audit as never);
    expect((await ctrl2.provider(req(["admin"]), { provider: "wweb" })).connection.provider).toBe("wweb");
    expect(ok.audit.record).toHaveBeenCalledWith(expect.objectContaining({ message: expect.stringContaining("WhatsApp Web") }));
    const view = await ctrl2.status(req(["admin"]));
    expect(view).toMatchObject({ provider: "wweb", configured: true, worker: { state: "ready" }, guard: { paused: false } });
    expect(JSON.stringify(view)).not.toContain(SECRET);
    expect(JSON.stringify(view)).not.toContain("wweb:3100");
  });
});

/* ── Notifications : file d'envoi et garde-fous ───────────────────────── */

describe("notifications par WhatsApp Web", () => {
  const triggers = { reservation_confirmed: { enabled: true, template: "", language: "fr" }, payment_recorded: { enabled: true, template: "", language: "fr" }, booking_abandoned: { enabled: true, template: "", language: "fr" } };

  async function consented(t: ReturnType<typeof setup>, phone = "0612345678") {
    return (await t.store.recordConsent(phone, { utility: true }, "booking_form", { utility: "Recevoir le suivi de mon dossier sur WhatsApp" }, { userId: "u1" }))!;
  }

  it("texte local rempli avec les valeurs du dossier (pas de modèle Meta) ; accord « suivi de dossier » exigé", async () => {
    const t = setup({ settings: { triggers } });
    expect(await t.wa.enqueueTrigger("reservation_confirmed", RES, {}, "d0")).toEqual({ queued: false, reason: "no_contact" });
    await t.store.upsertPhoneContact("+212612345678");
    expect(await t.wa.enqueueTrigger("reservation_confirmed", RES, {}, "d0")).toEqual({ queued: false, reason: "no_utility_opt_in" });
    await consented(t);
    expect(await t.wa.enqueueTrigger("reservation_confirmed", RES, {}, "d1")).toEqual({ queued: true });
    expect(t.store.box[0]).toMatchObject({ template_name: "wweb_text", category: "UTILITY" });
    await t.wa.drainOutbox();
    expect(t.store.box[0].status).toBe("sent");
    expect(t.worker.sent[0].text).toMatch(/^Bonne nouvelle Sara : votre réservation FMT-20261101-AB12 est confirmée !/);
    expect(t.worker.sent[0].key).toBe(`outbox:${t.store.box[0].id}`);
    expect(t.store.msgs.find((m) => m.direction === "out")).toMatchObject({ origin: "system", type: "text", category: "UTILITY" });
    expect(t.audit.record).toHaveBeenCalledWith(expect.objectContaining({ message: expect.stringContaining("(WhatsApp Web)") }));
  });

  it("texte modifié au dashboard : utilisé à l'envoi ; variable sans valeur → non envoyé", async () => {
    const t = setup({ settings: { triggers, wweb: { texts: { reservation_confirmed: { fr: "Merci {{client_first_name}} — avis : {{review_url}}" } } } } });
    await consented(t);
    await t.wa.enqueueTrigger("reservation_confirmed", RES, {}, "d1");
    await t.wa.drainOutbox();
    expect(t.worker.sent).toHaveLength(0);
    expect(t.store.box[0]).toMatchObject({ status: "skipped", last_error: "variables sans valeur : review_url" });
  });

  it("garde-fou : numéro qui ne nous a jamais écrit → seulement une notification de son dossier", async () => {
    const t = setup({ settings: { triggers } });
    const c = await consented(t);
    // Notification sans dossier (relance d'échéance d'un contact inconnu) : refusée.
    await t.store.enqueue({ dedupe_key: "x1", trigger: "payment_recorded", contact_id: c.id, template_name: "wweb_text", language: "fr", category: "UTILITY", payload: { values: { client_first_name: "Sara", payment_amount: "1 000", reservation_ref: "R", paid: "1", remaining: "2", agency_name: "FMT" } } });
    await t.wa.drainOutbox();
    expect(t.store.box[0]).toMatchObject({ status: "skipped", last_error: expect.stringContaining("jamais écrit") });
    // Mode strict : même le dossier exige un premier message du client.
    const s = setup({ settings: { triggers, wweb: { guardrails: { strictKnownContacts: true } } } });
    await consented(s);
    await s.wa.enqueueTrigger("reservation_confirmed", RES, {}, "d1");
    await s.wa.drainOutbox();
    expect(s.worker.sent).toHaveLength(0);
  });

  it("offres (MARKETING) coupées par défaut sur WhatsApp Web", async () => {
    const t = setup({ settings: { triggers } });
    const c = await consented(t);
    await t.store.updateContact(c.id, { marketing_status: "opted_in" });
    await expect(t.wa.abandonFollowup("u1", "pkg1", AGENT)).rejects.toThrow(/désactivées sur WhatsApp Web/);
    expect(await t.wa.enqueueTrigger("booking_abandoned", RES, {}, "m1")).toEqual({ queued: false, reason: "marketing_disabled_wweb" });
  });

  it("heures calmes : envoi repoussé", async () => {
    const t = setup({ settings: { triggers, quiet_hours: quietAroundNow() } });
    await consented(t);
    await t.wa.enqueueTrigger("reservation_confirmed", RES, {}, "d1");
    t.store.box[0].scheduled_for = new Date();
    await t.wa.drainOutbox();
    expect(t.worker.sent).toHaveLength(0);
    expect(t.store.box[0].status).toBe("pending");
  });

  it("une notification à la fois, attente aléatoire de 8 à 20 s entre deux envois", async () => {
    const t = setup({ settings: { triggers } });
    await consented(t);
    for (const k of ["a", "b", "c"]) await t.wa.enqueueTrigger("reservation_confirmed", RES, {}, k);
    await t.wa.drainOutbox();
    expect(t.worker.sent).toHaveLength(1);
    await t.wa.drainOutbox(); // trop tôt
    expect(t.worker.sent).toHaveLength(1);
    expect(t.wa.wwebNextAt - Date.now()).toBeGreaterThan(13_000); // 8 + 12 × 0,5 = 14 s
    // Délai écoulé, mais le dernier envoi date de moins de 8 s (autre pod) : toujours rien.
    t.wa.wwebNextAt = 0;
    await t.wa.drainOutbox();
    expect(t.worker.sent).toHaveLength(1);
    const now = Date.now();
    t.wa.now = () => now + 30_000;
    await t.wa.drainOutbox();
    expect(t.worker.sent).toHaveLength(2);
  });

  it("plafond horaire atteint : la file attend, rien n'est pris", async () => {
    const t = setup({ settings: { triggers, wweb: { guardrails: { maxPerHour: 2 } } } });
    await consented(t);
    const conv = (await t.store.openConversation(t.store.contacts[0].id, "whatsapp")).conv;
    for (let i = 0; i < 2; i++) await t.store.insertMessage({ conversation_id: conv.id, channel: "whatsapp", direction: "out", origin: "system", wamid: `wweb:old${i}`, sent_at: new Date(Date.now() - 20 * 60_000) });
    await t.wa.enqueueTrigger("reservation_confirmed", RES, {}, "d1");
    await t.wa.drainOutbox();
    expect(t.worker.sent).toHaveLength(0);
    expect(t.store.box[0]).toMatchObject({ status: "pending", attempts: 0 });
    expect((await t.transport.usage())).toMatchObject({ sentLastHour: 2, cap: "hour" });
  });

  it("disjoncteur : 3 échecs d'affilée → envois suspendus, gérant alerté ; numéro sans WhatsApp ne compte pas ; reprise par l'admin", async () => {
    const t = setup({ settings: { triggers } });
    await fromWorker(t.wa, inbound("m1", "Bonjour"));
    const conv = t.store.convs[0];
    t.worker.responses.push({ ok: false, status: 422, code: "not_registered", message: "Ce numéro n'a pas de compte WhatsApp." });
    for (let i = 0; i < 3; i++) t.worker.responses.push({ ok: false, status: 502, code: "send_failed", message: "Envoi refusé par WhatsApp Web." });
    for (let i = 0; i < 4; i++) await expect(t.chat.reply(conv.id, AGENT, `Message ${i}`)).rejects.toThrow(/non envoyé/);
    expect(await t.transport.state()).toMatchObject({ paused: true, kind: "failures", consecutiveFailures: 3 });
    expect(t.push.notifyStaff).toHaveBeenCalledWith("wa_link_down", expect.anything());
    await expect(t.chat.reply(conv.id, AGENT, "Encore")).rejects.toThrow(/suspendus/);
    expect(t.worker.sent).toHaveLength(4);
    const ctrl = new WwebAdminController(t.transport, t.store, t.audit as never);
    await ctrl.resume({ user: { id: "a", name: "Gérant", email: "g@x.ma", labels: ["admin"] } } as never);
    await t.chat.reply(conv.id, AGENT, "Reprise");
    expect(t.worker.sent).toHaveLength(5);
  });
});

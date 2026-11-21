import { describe, expect, it, vi } from "vitest";
import { DEFAULT_AGENCY } from "../src/agency/agency";
import { AgentTools } from "../src/chat/agent.tools";
import { ChatAgentService } from "../src/chat/agent.service";
import { HANDOFF_NOTICE } from "../src/chat/agent.prompt";
import { ChatService } from "../src/chat/chat.service";
import type { Config } from "../src/config";
import {
  buildComponents, classifySendError, isVariable, normalizeTemplate, parseMapping, parseTriggers, parseWebhook, renderPreview, signBody, statusAdvances, templateSlots,
  verifySignature,
} from "../src/whatsapp/whatsapp.core";
import { WhatsappSender } from "../src/whatsapp/whatsapp.sender";
import { WhatsappService, templatesSyncError } from "../src/whatsapp/whatsapp.service";
import { KapsoHttpError } from "../src/whatsapp/kapso.client";
import { ADMIN, AGENT, MemStore, fakeAi, fakeKapso, reply } from "./chat.helpers";
import { moroccoClock } from "../src/chat/chat.core";
/** Heures calmes d'une heure de part et d'autre de l'heure réelle du Maroc (pas de minute oubliée à 23:59). */
function quietAroundNow() {
  const [h, m] = moroccoClock(new Date()).time.split(":").map(Number);
  const at = (delta: number) => { const t = (h * 60 + m + delta + 1440) % 1440; return `${String(Math.floor(t / 60)).padStart(2, "0")}:${String(t % 60).padStart(2, "0")}`; };
  return { enabled: true, from: at(-60), to: at(60) };
}


const SECRET = "whsec_test_0123456789abcdef";

/* ── Données : un voyage publié (prix par personne), une réservation ──── */

const PKG = {
  collection: "products", id: "pkg1", created_at: new Date("2026-01-01"), updated_at: new Date("2026-01-01"),
  data: { title: "Istanbul & Cappadoce", country: "Turquie", status: "published", basePrice: 10000, data: JSON.stringify({ basePrice: "10000", durationLabel: "8 jours", departureDates: [{ from: "12/03", to: "19/03" }] }) },
};
const RES = {
  $id: "res1", $createdAt: "2026-11-01T10:00:00.000Z", ref: "FMT-20261101-AB12", packageId: "pkg1", packageTitle: "Istanbul & Cappadoce", status: "confirmed",
  dateFrom: "12/03", dateTo: "19/03", travelStart: "2027-03-12", travelEnd: "2027-03-19", totalPax: 2, totalEstimate: 20000, payments: "[]",
  participants: JSON.stringify([{ fullName: "Sara Bennani", phone: "0612345678" }]), userId: "u1", userName: "Sara Bennani",
};

const TEMPLATE = {
  name: "reservation_confirmee", language: "fr", category: "UTILITY", status: "APPROVED", quality: "GREEN",
  components: [
    { type: "BODY", text: "Bonjour {{1}}, votre réservation {{2}} pour {{3}} est confirmée. Départ le {{4}}." },
    { type: "BUTTONS", buttons: [{ type: "URL", text: "Mon espace", url: "https://www.followmetravel.ma/{{1}}" }] },
  ],
};

function setup(o: { agent?: Record<string, unknown>; steps?: Parameters<typeof fakeAi>[0]; settings?: Record<string, unknown> } = {}) {
  const store = new MemStore();
  store.values = {
    connection: { phoneNumberId: "1100", wabaId: "2200", enabled: true },
    quiet_hours: { enabled: false },
    agent: { enabled: true, web: { mode: "suggestion" }, debounceSeconds: { whatsapp: 0, web: 0 }, ...(o.agent ?? {}) },
    ...(o.settings ?? {}),
  };
  const { api, sent } = fakeKapso();
  const secrets = {
    get: vi.fn(async (n: string) => (n === "KAPSO_WEBHOOK_SECRET" ? SECRET : "kapso_key_123456")),
    describe: vi.fn(async () => ({ configured: true })),
    registerTester: vi.fn(),
  };
  const sender = new WhatsappSender(store, secrets as never);
  sender.kapso = api;
  const clients: { id: string; data: Record<string, unknown> }[] = [];
  const docs = {
    allRows: vi.fn(async (collection: string) => (collection === "products" ? [PKG] : [])),
    findRow: vi.fn(async (collection: string, id: string) => {
      if (collection === "products" && id === "pkg1") return PKG;
      const c = clients.find((x) => x.id === id);
      if (c) return { collection, id, data: c.data, created_at: new Date(), updated_at: new Date() };
      throw new Error("introuvable");
    }),
    insert: vi.fn(async (_c: string, id: string, data: Record<string, unknown>) => clients.push({ id, data })),
    patch: vi.fn(async () => ({})),
    onUpdated: vi.fn(),
  };
  const finance = { availability: vi.fn(async () => ({ packageId: "pkg1", departures: [{ start: "2027-03-12", end: "2027-03-19", remaining: 6, closed: false, guaranteed: true, supplement: 0 }] })) };
  const agency = { get: vi.fn(async () => ({ ...DEFAULT_AGENCY })) };
  const push = { notifyStaff: vi.fn(async () => {}), notifyStaffMany: vi.fn(async () => {}) };
  const audit = { record: vi.fn(async () => {}) };
  const config = { seo: { siteUrl: "https://www.followmetravel.ma", indexNow: false } } as unknown as Config;
  const tools = new AgentTools(docs as never, finance as never, agency as never, store, config, push as never);
  const { ai, seen } = fakeAi(o.steps ?? [reply("Bonjour !", "info")]);
  const agent = new ChatAgentService(ai as never, tools, store, agency as never);
  const chat = new ChatService(store, agent, sender, docs as never, agency as never, tools, audit as never, push as never);
  const emails = { onTrigger: vi.fn() };
  const wa = new WhatsappService(store, sender, chat, secrets as never, docs as never, agency as never, emails as never, audit as never, push as never);
  return { store, api, sent, sender, chat, wa, agent, ai, seen, push, audit, docs, clients };
}

/** Webhook Kapso « message reçu » (forme v2). */
function inbound(o: { wamid: string; text: string; phone?: string | null; bsuid?: string | null; type?: string; transcript?: string }) {
  return {
    message: {
      id: o.wamid, timestamp: String(Math.floor(Date.now() / 1000)), type: o.type ?? "text", from: o.phone ?? undefined, from_user_id: o.bsuid ?? undefined,
      ...(o.type === "audio" ? { audio: { id: "media1" } } : { text: { body: o.text } }),
      kapso: { direction: "inbound", status: "received", origin: "cloud_api", ...(o.transcript ? { transcript: { text: o.transcript } } : {}) },
    },
    conversation: { id: "kconv1", phone_number: o.phone ?? null, business_scoped_user_id: o.bsuid ?? null, contact_name: "Sara" },
    is_new_conversation: true,
    phone_number_id: "1100",
  };
}

async function deliver(wa: WhatsappService, body: unknown, key: string, event = "whatsapp.message.received") {
  const raw = Buffer.from(JSON.stringify(body));
  const res = await wa.receive(raw, { "x-webhook-signature": signBody(SECRET, raw), "x-idempotency-key": key, "x-webhook-event": event }, body);
  await new Promise((r) => setTimeout(r, 30));
  return res;
}

/* ── Fonctions pures ───────────────────────────────────────────────── */

describe("webhook : signature", () => {
  const raw = Buffer.from('{"a":1}');
  it("HMAC-SHA256 hex du corps brut, comparaison à temps constant", () => {
    expect(verifySignature(SECRET, raw, signBody(SECRET, raw))).toBe(true);
    expect(verifySignature(SECRET, raw, `sha256=${signBody(SECRET, raw)}`)).toBe(true);
    expect(verifySignature(SECRET, Buffer.from('{"a":2}'), signBody(SECRET, raw))).toBe(false);
    expect(verifySignature("autre", raw, signBody(SECRET, raw))).toBe(false);
    expect(verifySignature(SECRET, raw, "abc")).toBe(false);
    expect(verifySignature(SECRET, undefined, signBody(SECRET, raw))).toBe(false);
    expect(verifySignature("", raw, signBody("", raw))).toBe(false);
  });
});

describe("webhook : lecture des événements Kapso", () => {
  it("message reçu (texte, BSUID sans numéro), note vocale avec transcription Kapso", () => {
    const [ev] = parseWebhook("whatsapp.message.received", inbound({ wamid: "wamid.1", text: "Salam", bsuid: "MA.111" }));
    expect(ev.message).toMatchObject({ wamid: "wamid.1", direction: "in", text: "Salam", phone: null, bsuid: "MA.111", kapsoConversationId: "kconv1" });
    const [voice] = parseWebhook("whatsapp.message.received", inbound({ wamid: "wamid.2", text: "", phone: "212612345678", type: "audio", transcript: "bghit nmchi l Istanbul" }));
    expect(voice.message).toMatchObject({ type: "audio", text: "bghit nmchi l Istanbul", transcript: "bghit nmchi l Istanbul" });
  });
  it("envoi groupé (batch) : un événement par message", () => {
    const evs = parseWebhook("whatsapp.message.received", { type: "whatsapp.message.received", batch: true, data: [inbound({ wamid: "a", text: "1" }), inbound({ wamid: "b", text: "2" })] });
    expect(evs.map((e) => e.message?.wamid)).toEqual(["a", "b"]);
  });
  it("échec d'envoi avec code d'erreur ; préférence offres ; statuts qui ne reculent pas", () => {
    const [f] = parseWebhook("whatsapp.message.failed", { message: { id: "w9", type: "text", to: "212600000000", kapso: { direction: "outbound", status: "failed", statuses: [{ status: "failed", errors: [{ code: 131047, title: "Re-engagement message" }] }] } } });
    expect(f.message).toMatchObject({ direction: "out", status: "failed", errors: [{ code: "131047", title: "Re-engagement message" }] });
    const [m] = parseWebhook("whatsapp.contact.marketing_preference_changed", { contact: { wa_id: "212612345678" }, marketing_preference: { status: "stopped", sequence: 4 } });
    expect(m.marketing).toEqual({ phone: "212612345678", bsuid: null, status: "stopped", sequence: 4 });
    expect(statusAdvances("delivered", "read")).toBe(true);
    expect(statusAdvances("read", "delivered")).toBe(false);
    expect(parseWebhook("x", "pas un objet")).toEqual([]);
  });
});

describe("modèles : variables et composants", () => {
  it("emplacements {{n}} du corps et des boutons URL ; composants dans l'ordre", () => {
    const slots = templateSlots(TEMPLATE.components);
    expect(slots).toEqual([
      { component: "body", key: "1" }, { component: "body", key: "2" }, { component: "body", key: "3" }, { component: "body", key: "4" },
      { component: "button", key: "1", index: 0, subType: "url" },
    ]);
    const mapping = parseMapping([
      { component: "body", key: "2", source: "reservation_ref" }, { component: "body", key: "1", source: "client_first_name" },
      { component: "body", key: "3", source: "package_title" }, { component: "body", key: "4", source: "travel_start" },
      { component: "button", key: "1", index: 0, source: "client_space_url" }, { component: "body", key: "9", source: "inconnue" },
    ]);
    expect(mapping).toHaveLength(5);
    const values = { client_first_name: "Sara", reservation_ref: "FMT-1", package_title: "Bali", travel_start: "12/03/2027", client_space_url: "profil" };
    const { components, missing } = buildComponents(slots, mapping, values);
    expect(missing).toEqual([]);
    expect(components[0]).toEqual({ type: "body", parameters: ["Sara", "FMT-1", "Bali", "12/03/2027"].map((text) => ({ type: "text", text })) });
    expect(components[1]).toEqual({ type: "button", sub_type: "url", index: "0", parameters: [{ type: "text", text: "profil" }] });
    expect(renderPreview(TEMPLATE.components, mapping, values)).toBe("Bonjour Sara, votre réservation FMT-1 pour Bali est confirmée. Départ le 12/03/2027.");
  });
  it("variable sans valeur ou sans correspondance → envoi bloqué ; paramètres nommés", () => {
    const slots = templateSlots([{ type: "BODY", text: "Bonjour {{prenom}}, solde {{reste}} DH" }]);
    const { missing, components } = buildComponents(slots, [{ component: "body", key: "prenom", source: "client_first_name" }], { client_first_name: "Ali" });
    expect(missing).toEqual(["body {{reste}}"]);
    expect(components[0].parameters[0]).toEqual({ type: "text", text: "Ali", parameter_name: "prenom" });
  });
  it("déclencheurs désactivés par défaut ; erreurs d'envoi classées", () => {
    expect(Object.values(parseTriggers(undefined)).every((t) => !t.enabled)).toBe(true);
    expect(parseTriggers({ reservation_confirmed: { enabled: true, template: "x", language: "ar" } }).reservation_confirmed).toEqual({ enabled: true, template: "x", language: "ar" });
    expect(classifySendError(422, "marketing_preference_stopped")).toBe("stopped");
    expect(classifySendError(429, "x")).toBe("retry");
    expect(classifySendError(0, "network")).toBe("retry");
    expect(classifySendError(400, "131047")).toBe("fail");
    expect(normalizeTemplate({ name: "a", language: "fr", status: "approved", quality_score: { score: "red" } })).toMatchObject({ status: "APPROVED", quality: "RED" });
  });
});

/* ── Parcours ─────────────────────────────────────────────────────── */

describe("webhook → contact, conversation, message", () => {
  it("signature invalide refusée, secret absent → 503, doublon d'X-Idempotency-Key ignoré", async () => {
    const { wa, store } = setup();
    const body = inbound({ wamid: "wamid.A", text: "Bonjour", phone: "212612345678" });
    const raw = Buffer.from(JSON.stringify(body));
    expect((await wa.receive(raw, { "x-webhook-signature": "0".repeat(64), "x-idempotency-key": "k0" }, body)).status).toBe(401);
    expect(await deliver(wa, body, "k1")).toEqual({ status: 200 });
    expect(await deliver(wa, body, "k1")).toEqual({ status: 200, duplicate: true });
    // Même message renvoyé sous une autre clé (réconciliation) : wamid unique, un seul message.
    await deliver(wa, body, "k2");
    expect(store.msgs.filter((m) => m.direction === "in")).toHaveLength(1);
    const conv = store.convs[0];
    expect(conv).toMatchObject({ channel: "whatsapp", kapso_id: "kconv1", unread: 1 });
    expect(new Date(conv.csw_expires_at!).getTime()).toBeGreaterThan(Date.now() + 23 * 3_600_000);
    expect(conv.agent_due_at).not.toBeNull();
  });

  it("identité : contact connu par son numéro (consentement du site) → reçoit le BSUID ; message suivant sans numéro → même contact", async () => {
    const { wa, store } = setup();
    const known = await store.recordConsent("06 12 34 56 78", { utility: true }, "booking_form", { utility: "Recevoir le suivi de mon dossier sur WhatsApp" });
    await deliver(wa, inbound({ wamid: "w1", text: "Bonjour", phone: "212612345678", bsuid: "MA.42" }), "i1");
    await deliver(wa, inbound({ wamid: "w2", text: "Toujours là ?", phone: null, bsuid: "MA.42" }), "i2");
    expect(store.contacts).toHaveLength(1);
    expect(store.contacts[0]).toMatchObject({ id: known!.id, bsuid: "MA.42", phone_e164: "+212612345678", utility_opt_in_source: "booking_form" });
    expect(store.msgs.filter((m) => m.direction === "in")).toHaveLength(2);
  });

  it("code [ref:…] du bouton du site : la conversation sait quel voyage le client regardait", async () => {
    const { wa, store } = setup();
    await store.insertRef({ code: "AB23CD", packageId: "pkg1", sessionId: "s1", page: "/voyages/pkg1", departure: null, pax: 2 });
    await deliver(wa, inbound({ wamid: "w1", text: "Bonjour, intéressé par Istanbul [ref:AB23CD]", phone: "212612345678" }), "r1");
    expect(store.convs[0]).toMatchObject({ ref_code: "AB23CD", package_id: "pkg1", web_session_id: "s1", source: "site_button" });
  });

  it("message sortant inconnu (inbox Kapso) : enregistré comme réponse humaine, l'agent se met en pause ; statuts appliqués", async () => {
    const { wa, store } = setup();
    await deliver(wa, inbound({ wamid: "w1", text: "Bonjour", phone: "212612345678" }), "o1");
    await deliver(wa, { message: { id: "wamid.kapso", type: "text", to: "212612345678", text: { body: "Bonjour, ici Nadia" }, kapso: { direction: "outbound", status: "sent", origin: "cloud_api" } }, conversation: { id: "kconv1", phone_number: "212612345678" } }, "o2", "whatsapp.message.sent");
    const out = store.msgs.find((m) => m.wamid === "wamid.kapso")!;
    expect(out).toMatchObject({ origin: "human_kapso", direction: "out" });
    expect(new Date(store.convs[0].agent_paused_until!).getTime()).toBeGreaterThan(Date.now());
    await deliver(wa, { message: { id: "wamid.kapso", kapso: { direction: "outbound", status: "read" } } }, "o3", "whatsapp.message.read");
    await deliver(wa, { message: { id: "wamid.kapso", kapso: { direction: "outbound", status: "delivered" } } }, "o4", "whatsapp.message.delivered");
    expect(store.msgs.find((m) => m.wamid === "wamid.kapso")!.status).toBe("read");
  });

  it("arrêt des offres dans WhatsApp, appliqué dans l'ordre des séquences", async () => {
    const { wa, store } = setup();
    await store.recordConsent("0612345678", { marketing: true }, "contact_form", { marketing: "Recevoir nos offres sur WhatsApp" });
    await deliver(wa, { contact: { wa_id: "212612345678" }, marketing_preference: { status: "stopped", sequence: 5 } }, "m1", "whatsapp.contact.marketing_preference_changed");
    await deliver(wa, { contact: { wa_id: "212612345678" }, marketing_preference: { status: "resumed", sequence: 3 } }, "m2", "whatsapp.contact.marketing_preference_changed");
    expect(store.contacts[0].marketing_status).toBe("stopped");
  });
});

describe("notifications (phase 1) : déclencheur → modèle → file d'envoi", () => {
  const triggers = { reservation_confirmed: { enabled: true, template: "reservation_confirmee", language: "fr" } };
  const mapping = [
    { component: "body", key: "1", source: "client_first_name" }, { component: "body", key: "2", source: "reservation_ref" },
    { component: "body", key: "3", source: "package_title" }, { component: "body", key: "4", source: "travel_start" },
    { component: "button", key: "1", index: 0, source: "client_space_url" },
  ];
  const withTemplate = async (store: MemStore) => {
    await store.upsertTemplate({ metaId: "t1", rejectedReason: null, ...TEMPLATE });
    await store.setTemplateMapping("reservation_confirmee", "fr", mapping);
  };

  it("déclencheur désactivé ou contact sans accord « suivi de dossier » : rien en file", async () => {
    const { wa, store } = setup();
    expect(await wa.onEmailTrigger("reservation_confirmed", RES, {})).toEqual({ queued: false, reason: "trigger_disabled" });
    store.values.triggers = triggers;
    expect(await wa.enqueueTrigger("reservation_confirmed", RES, {}, "d0")).toEqual({ queued: false, reason: "no_contact" });
    await store.upsertPhoneContact("+212612345678");
    expect(await wa.enqueueTrigger("reservation_confirmed", RES, {}, "d0")).toEqual({ queued: false, reason: "no_utility_opt_in" });
    expect(store.box).toHaveLength(0);
  });

  it("avec accord : un seul envoi par événement (clé de dédoublonnage), modèle rempli, audit en français", async () => {
    const { wa, store, sent, audit } = setup({ settings: { triggers } });
    await withTemplate(store);
    await store.recordConsent("0612345678", { utility: true }, "booking_form", { utility: "Recevoir le suivi de mon dossier sur WhatsApp" });
    expect(await wa.onEmailTrigger("reservation_confirmed", RES, {})).toEqual({ queued: true });
    expect(await wa.onEmailTrigger("reservation_confirmed", RES, {})).toEqual({ queued: false });
    expect(store.box).toHaveLength(1);
    await wa.drainOutbox();
    expect(store.box[0].status).toBe("sent");
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ kind: "template", to: { to: "212612345678" }, marketing: false });
    const tpl = sent[0].template as { name: string; components: { parameters: { text: string }[] }[] };
    expect(tpl.name).toBe("reservation_confirmee");
    expect(tpl.components[0].parameters.map((p) => p.text)).toEqual(["Sara", "FMT-20261101-AB12", "Istanbul & Cappadoce", "12/03/2027"]);
    const msg = store.msgs.find((m) => m.type === "template")!;
    expect(msg.body).toBe("Bonjour Sara, votre réservation FMT-20261101-AB12 pour Istanbul & Cappadoce est confirmée. Départ le 12/03/2027.");
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({ action: "whatsapp", message: expect.stringContaining("Réservation confirmée") }));
  });

  it("relance de paiement : une clé par échéance ; modèle non approuvé ou variable manquante → ignoré", async () => {
    const { wa, store } = setup({ settings: { triggers: { payment_overdue: { enabled: true, template: "relance", language: "fr" } } } });
    await store.recordConsent("0612345678", { utility: true }, "booking_form", {});
    await store.upsertTemplate({ metaId: "t2", name: "relance", language: "fr", category: "UTILITY", status: "PENDING", quality: null, rejectedReason: null, components: [{ type: "BODY", text: "Bonjour {{1}}" }] });
    const extra = { installment_days_late: "3", reminder_key: "balance:2027-02-10:overdue-1" };
    expect(await wa.onEmailTrigger("payment_reminder", RES, extra)).toEqual({ queued: true });
    expect(await wa.onEmailTrigger("payment_reminder", RES, extra)).toEqual({ queued: false });
    expect(await wa.onEmailTrigger("payment_reminder", RES, { ...extra, reminder_key: "balance:2027-02-10:overdue-2" })).toEqual({ queued: true });
    await wa.drainOutbox();
    expect(store.box.map((b) => [b.status, b.last_error])).toEqual([["skipped", "modèle PENDING"], ["skipped", "modèle PENDING"]]);
  });

  it("heures calmes : envoi repoussé, pas perdu", async () => {
    const { wa, store, sent } = setup({ settings: { triggers, quiet_hours: quietAroundNow() } });
    await withTemplate(store);
    await store.recordConsent("0612345678", { utility: true }, "booking_form", {});
    await wa.onEmailTrigger("reservation_confirmed", RES, {});
    expect(store.box[0].scheduled_for.getTime()).toBeGreaterThan(Date.now());
    store.box[0].scheduled_for = new Date();
    await wa.drainOutbox();
    expect(sent).toHaveLength(0);
    expect(store.box[0].status).toBe("pending");
  });

  it("modèle MARKETING : accord « offres » obligatoire, arrêt dans WhatsApp respecté", async () => {
    const { wa, store } = setup({ settings: { triggers: { booking_abandoned: { enabled: true, template: "relance_offre", language: "fr" } } } });
    const c = await store.recordConsent("0612345678", { utility: true }, "booking_form", {}, { userId: "u1" });
    await expect(wa.abandonFollowup("u1", "pkg1", AGENT)).rejects.toThrow(/offres/);
    await store.updateContact(c!.id, { marketing_status: "stopped" });
    await expect(wa.abandonFollowup("u1", "pkg1", AGENT)).rejects.toThrow(/arrêté/);
    await store.updateContact(c!.id, { marketing_status: "opted_in" });
    expect(await wa.abandonFollowup("u1", "pkg1", AGENT)).toEqual({ queued: true });
    await expect(wa.abandonFollowup("u1", "pkg1", AGENT)).rejects.toThrow(/déjà/);
    expect(store.box[0]).toMatchObject({ category: "MARKETING", trigger: "booking_abandoned" });
  });

  it("paiement enregistré par l'équipe → notification « paiement reçu » avec le montant", async () => {
    const { wa, store, docs } = setup({ settings: { triggers: { payment_recorded: { enabled: true, template: "paiement", language: "fr" } } } });
    await store.recordConsent("0612345678", { utility: true }, "booking_form", {});
    docs.findRow.mockImplementation(async () => ({ collection: "reservations", id: "res1", data: { ...RES, payments: JSON.stringify([{ id: "p1", amount: 6000 }]) }, created_at: new Date("2026-11-01"), updated_at: new Date() }) as never);
    await wa.onReservationUpdate("reservations", "res1", { ...RES }, { payments: JSON.stringify([{ id: "p1", amount: 6000 }]) }, AGENT);
    expect(store.box).toHaveLength(1);
    expect((store.box[0].payload.values as Record<string, string>).payment_amount).toBe("6 000");
    // Client (pas l'équipe) ou aucune nouvelle ligne : rien.
    await wa.onReservationUpdate("reservations", "res1", { ...RES }, { payments: "[]" }, AGENT);
    expect(store.box).toHaveLength(1);
  });
});

describe("agent (phase 2) : boucle d'outils, validateur, suggestion, transfert", () => {
  async function conversation(t: ReturnType<typeof setup>, text: string) {
    await deliver(t.wa, inbound({ wamid: `w${Math.random()}`, text, phone: "212612345678" }), `k${Math.random()}`);
    return t.store.convs[0];
  }

  it("prix venu de quote_price → suggestion en attente ; envoi par un conseiller (fenêtre ouverte), présentation de l'assistant", async () => {
    const t = setup({
      steps: [
        { calls: [{ name: "quote_price", args: { package_id: "pkg1", adults: 2 } }] },
        reply("Pour 2 personnes, le voyage Istanbul & Cappadoce revient à 20 000 DH au total (10 000 DH par personne).", "pricing"),
      ],
    });
    const conv = await conversation(t, "Bonjour, combien pour Istanbul à 2 ?");
    const outcome = await t.chat.processTurn(conv);
    expect(outcome!.tools[0]).toMatchObject({ name: "quote_price", result: expect.objectContaining({ total_dh: 20000, per_person_dh: 10000 }) });
    expect(outcome!.validation.ok).toBe(true);
    const run = t.store.runRows[0];
    expect(run).toMatchObject({ decision: "pending", intent: "pricing", model: "deepseek-chat", tokens_in: 2000, tokens_out: 400 });
    expect(run.proposed_reply).toMatch(/^Je suis l'assistant virtuel/);
    // Les résultats d'outils arrivent au modèle comme des données balisées.
    const toolMsg = (t.seen[1] as { role: string; content: string }[]).find((m) => m.role === "tool")!;
    expect(JSON.parse(toolMsg.content).data.total_dh).toBe(20000);
    expect(t.sent).toHaveLength(0); // rien n'est parti tout seul
    const res = await t.chat.approve(run.id, AGENT);
    expect(res.decision).toBe("sent");
    expect(t.sent[0]).toMatchObject({ kind: "text", body: run.proposed_reply });
    await expect(t.chat.approve(run.id, AGENT)).rejects.toThrow(/déjà/);
  });

  it("prix inventé (aucun outil) → refusé par le validateur, transfert ; envoi seulement après modification", async () => {
    const t = setup({ steps: [reply("C'est 15 000 DH par personne, une affaire !", "pricing")] });
    const conv = await conversation(t, "C'est combien Istanbul ?");
    await t.chat.processTurn(conv);
    const run = t.store.runRows[0];
    expect(run.decision).toBe("blocked");
    expect(t.store.convs[0]).toMatchObject({ owner: "human" });
    expect(t.store.convs[0].handoff_reason).toMatch(/validateur/);
    expect(t.push.notifyStaff).toHaveBeenCalledWith("wa_handoff", expect.objectContaining({ conversationId: conv.id }));
    await expect(t.chat.approve(run.id, AGENT)).rejects.toThrow(/modifiez/);
    const ok = await t.chat.approve(run.id, AGENT, "Je vérifie le prix avec un conseiller et je reviens vers vous.");
    expect(ok.decision).toBe("edited");
    expect(t.store.msgs.find((m) => m.direction === "out")!.origin).toBe("human_dashboard");
  });

  it("l'agent passe la main (handoff_to_human) : résumé gardé, pas de réponse proposée", async () => {
    const t = setup({ steps: [{ calls: [{ name: "handoff_to_human", args: { reason: "demande de remise", summary: "Client veut -20 % sur Istanbul" } }] }] });
    const conv = await conversation(t, "Vous pouvez me faire une remise ?");
    await t.chat.processTurn(conv);
    expect(t.store.runRows[0].decision).toBe("handoff");
    expect(t.store.convs[0]).toMatchObject({ owner: "human", summary: "Client veut -20 % sur Istanbul", handoff_reason: "demande de remise" });
  });

  it("mot-clé d'escalade : transfert sans appeler le modèle ; plafond par contact", async () => {
    const t = setup();
    const conv = await conversation(t, "Je veux faire une réclamation");
    await t.chat.processTurn(conv);
    expect(t.ai.toolTurn).not.toHaveBeenCalled();
    expect(t.store.convs[0].owner).toBe("human");

    const t2 = setup({ agent: { rateCapPerHour: 1 } });
    const c2 = await conversation(t2, "Bonjour");
    await t2.store.insertRun({ conversation_id: c2.id, channel: "whatsapp", mode: "suggestion" });
    await t2.chat.processTurn(c2);
    expect(t2.ai.toolTurn).not.toHaveBeenCalled();
    expect(t2.store.convs[0].handoff_reason).toMatch(/plafond/);
  });

  it("interrupteurs : agent coupé → aucun tour programmé ; un conseiller répond → pause, pas de tour", async () => {
    const off = setup({ agent: { enabled: false } });
    await conversation(off, "Bonjour");
    expect(off.store.convs[0].agent_due_at).toBeNull();

    const t = setup();
    const conv = await conversation(t, "Bonjour");
    await t.chat.reply(conv.id, AGENT, "Bonjour, je suis Nadia, je m'occupe de votre demande.");
    expect(t.store.convs[0]).toMatchObject({ assigned_to: AGENT.id, agent_due_at: null });
    expect(new Date(t.store.convs[0].agent_paused_until!).getTime()).toBeGreaterThan(Date.now() + 60 * 60_000);
    await deliver(t.wa, inbound({ wamid: "w-next", text: "Merci", phone: "212612345678" }), "k-next");
    expect(t.store.convs[0].agent_due_at).toBeNull();
    expect(await t.chat.processTurn(t.store.convs[0])).toBeNull();
  });

  it("fenêtre de 24 h fermée : réponse libre impossible (modèle obligatoire)", async () => {
    const t = setup();
    const conv = await conversation(t, "Bonjour");
    await t.store.updateConversation(conv.id, { csw_expires_at: new Date(Date.now() - 1000) });
    await expect(t.chat.reply(conv.id, AGENT, "Bonjour")).rejects.toThrow(/24 h/);
  });

  it("intention réservée aux conseillers (mode off) → transfert", async () => {
    const t = setup({ agent: { whatsapp: { intents: { after_sales: "off" } } }, steps: [reply("Je regarde votre dossier.", "after_sales")] });
    const conv = await conversation(t, "Où en est mon dossier ?");
    await t.chat.processTurn(conv);
    expect(t.store.runRows[0].decision).toBe("handoff");
    expect(t.store.convs[0].handoff_reason).toMatch(/after_sales/);
  });

  it("chat du site en mode auto : réponse envoyée seule si elle passe le validateur ; lien de réservation attribué", async () => {
    const t = setup({
      agent: { web: { mode: "auto" } },
      settings: { webchat: { enabled: true } },
      steps: [
        { calls: [{ name: "send_booking_link", args: { package_id: "pkg1", adults: 2 } }] },
        { calls: [{ name: "reply", args: { text: "Voici le lien pour réserver : LINK", intent: "booking", lang: "fr" } }] },
      ],
    });
    const { conv } = await t.chat.webSession("visitor-abc12345", { lang: "fr", page: "/", sessionId: "s1" });
    // Le modèle recopie le lien renvoyé par l'outil.
    t.ai.toolTurn.mockImplementationOnce(async () => ({ content: "", toolCalls: [{ id: "c1", name: "send_booking_link", arguments: JSON.stringify({ package_id: "pkg1", adults: 2 }) }], usage: { prompt: 10, completion: 5 }, provider: "deepseek", model: "deepseek-chat", fallback: false }));
    t.ai.toolTurn.mockImplementationOnce(async (_f: string, messages: unknown[]) => {
      const tool = (messages as { role: string; content: string }[]).find((m) => m.role === "tool")!;
      const url = JSON.parse(tool.content).data.url as string;
      return { content: "", toolCalls: [{ id: "c2", name: "reply", arguments: JSON.stringify({ text: `Voici le lien pour réserver : ${url}`, intent: "booking", lang: "fr" }) }], usage: { prompt: 10, completion: 5 }, provider: "deepseek", model: "deepseek-chat", fallback: false };
    });
    await t.chat.webPost("visitor-abc12345", "Je veux réserver Istanbul pour 2", "cm-000001");
    await t.chat.processTurn(t.store.convs.find((c) => c.id === conv.id)!);
    const poll = await t.chat.webPoll("visitor-abc12345", null);
    const last = poll.messages[poll.messages.length - 1];
    expect(last.from).toBe("agent");
    expect(last.text).toContain(`conv=${conv.id}`);
    expect(last.text).toContain("utm_source=chat");
    expect(t.store.runRows[0].decision).toBe("auto_sent");
    expect(t.store.convs.find((c) => c.id === conv.id)!.booking_links).toBe(1);
    // Accueil (divulgation de l'assistant virtuel) inséré à l'ouverture.
    expect(poll.messages[0]).toMatchObject({ from: "system", text: expect.stringContaining("assistant virtuel") });
  });

  it("chat du site, visiteur : double envoi (même clientMsgId) ignoré ; coordonnées → prospect et consentement", async () => {
    const t = setup({ settings: { webchat: { enabled: true } } });
    await t.chat.webSession("visitor-xyz12345", { lang: "fr", page: "/", sessionId: null });
    await t.chat.webPost("visitor-xyz12345", "Bonjour", "cm-000002");
    await t.chat.webPost("visitor-xyz12345", "Bonjour", "cm-000002");
    expect(t.store.msgs.filter((m) => m.direction === "in")).toHaveLength(1);
    await t.chat.webProfile("visitor-xyz12345", { name: "Karim", phone: "0661234567", consent: { utility: true, marketing: false, textUtility: "Recevoir le suivi de mon dossier sur WhatsApp" } });
    expect(t.clients).toHaveLength(1);
    expect(t.clients[0].data).toMatchObject({ name: "Karim", phone: "+212661234567", source: "chat" });
    const consented = t.store.contacts.find((c) => c.phone_e164 === "+212661234567" && c.utility_opt_in_at);
    expect(consented).toMatchObject({ utility_opt_in_source: "web_chat", marketing_status: "unknown" });
  });

  it("simulateur : jamais d'envoi ni de prospect, décision indiquée ; trace complète pour l'admin seulement", async () => {
    const t = setup({ steps: [{ calls: [{ name: "create_lead", args: { name: "Test", phone: "0600000000" } }] }, reply("C'est noté, un conseiller vous rappelle.", "info")] });
    const out = await t.chat.simulate(ADMIN, { channel: "whatsapp", messages: [{ role: "user", text: "Rappelez-moi" }] });
    expect(out.decision).toMatch(/suggestion/);
    expect(t.clients).toHaveLength(0);
    expect(t.sent).toHaveLength(0);
    expect(t.store.runRows[0]).toMatchObject({ decision: "simulated", conversation_id: null });
    await expect(t.chat.simulate(AGENT, { messages: [{ role: "user", text: "x" }] })).rejects.toThrow(/administrateur/);
    const full = t.chat.viewRun(t.store.runRows[0], ADMIN, true);
    const partial = t.chat.viewRun(t.store.runRows[0], AGENT, true);
    expect(full).toHaveProperty("toolCalls");
    expect(full).toHaveProperty("costUsd");
    expect(partial).not.toHaveProperty("toolCalls");
    expect(partial).not.toHaveProperty("costUsd");
  });

  it("prix repris de l'historique sans outil → une relance avec consigne ; l'agent rappelle quote_price et sa réponse passe", async () => {
    const t = setup({
      steps: [
        reply("Comme indiqué, c'est 10 000 DH par personne.", "pricing"),
        { calls: [{ name: "quote_price", args: { package_id: "pkg1", adults: 2 } }] },
        reply("Pour 2 personnes : 20 000 DH au total (10 000 DH par personne).", "pricing"),
      ],
    });
    const conv = await conversation(t, "Et le prix pour 2 déjà ?");
    const outcome = await t.chat.processTurn(conv);
    expect(outcome!.validation.ok).toBe(true);
    expect(outcome!.tools.map((x) => x.name)).toEqual(["quote_price"]);
    const notice = (t.seen[1] as { role: string; content: string }[]).filter((m) => m.role === "system").pop()!;
    expect(notice.content).toMatch(/CONTRÔLE AUTOMATIQUE/);
    expect(notice.content).toMatch(/montant 10000/);
    expect(t.store.runRows[0]).toMatchObject({ decision: "pending" });
    expect(t.store.runRows[0].proposed_reply).toContain("20 000 DH");
  });

  it("relance unique : le même prix non vérifié reste refusé (deux appels au modèle, pas plus)", async () => {
    const t = setup({ steps: [reply("C'est 15 000 DH par personne.", "pricing")] });
    const conv = await conversation(t, "Combien ?");
    await t.chat.processTurn(conv);
    expect(t.ai.toolTurn).toHaveBeenCalledTimes(2);
    expect(t.store.runRows[0].decision).toBe("blocked");
  });

  it("site : conversation suivie par un conseiller → « un conseiller vous répond » au plus une fois par demi-heure", async () => {
    const t = setup({ agent: { web: { mode: "auto" } }, settings: { webchat: { enabled: true } } });
    const { conv } = await t.chat.webSession("visitor-hum12345", { lang: "fr", page: "/", sessionId: null });
    Object.assign(t.store.convs.find((c) => c.id === conv.id)!, { owner: "human", handoff_at: new Date(Date.now() - 2 * 86_400_000), handoff_reason: "client qui demande un humain" });
    for (const m of t.store.msgs) m.created_at = new Date(Date.now() - 2 * 86_400_000); // accueil d'il y a deux jours
    const notices = () => t.store.msgs.filter((m) => m.conversation_id === conv.id && m.origin === "system" && m.body === HANDOFF_NOTICE.fr);
    await t.chat.webPost("visitor-hum12345", "VOYAGE ISTANBUL", "cm-hum001");
    expect(notices()).toHaveLength(1);
    await t.chat.webPost("visitor-hum12345", "BONJOUR", "cm-hum002");
    expect(notices()).toHaveLength(1);
    notices()[0].created_at = new Date(Date.now() - 31 * 60_000);
    await t.chat.webPost("visitor-hum12345", "ALLO ?", "cm-hum003");
    expect(notices()).toHaveLength(2);
    const c = t.store.convs.find((x) => x.id === conv.id)!;
    expect(c).toMatchObject({ owner: "human", handoff_reason: "client qui demande un humain", agent_due_at: null });
    expect(c.last_outbound_at).toBeNull(); // l'alerte SLA attend une vraie réponse
  });

  it("site : agent en pause après une réponse humaine → message d'attente, sans transfert ni faux motif", async () => {
    const t = setup({ agent: { web: { mode: "auto" } }, settings: { webchat: { enabled: true } } });
    const { conv } = await t.chat.webSession("visitor-pau12345", { lang: "fr", page: "/", sessionId: null });
    Object.assign(t.store.convs.find((c) => c.id === conv.id)!, { agent_paused_until: new Date(Date.now() + 3_600_000) });
    for (const m of t.store.msgs) m.created_at = new Date(Date.now() - 3_600_000);
    await t.chat.webPost("visitor-pau12345", "Toujours là ?", "cm-pau001");
    const c = t.store.convs.find((x) => x.id === conv.id)!;
    expect(c).toMatchObject({ owner: "agent", handoff_at: null, handoff_reason: null });
    expect(t.store.msgs.filter((m) => m.conversation_id === conv.id && m.body === HANDOFF_NOTICE.fr)).toHaveLength(1);
  });

  it("dossiers : seulement si le numéro du contact correspond au dossier", async () => {
    const t = setup();
    t.docs.allRows.mockImplementation(async (collection: string) => (collection === "reservations" ? [{ collection, id: "res1", data: RES, created_at: new Date("2026-11-01"), updated_at: new Date() }] : [PKG]) as never);
    const tools = (t.agent as unknown as { tools: AgentTools }).tools;
    const own = { channel: "whatsapp" as const, conversation: null, contact: { phone_e164: "+212612345678", user_id: null } as never, dryRun: true };
    const other = { ...own, contact: { phone_e164: "+212699999999", user_id: null } as never };
    expect((await tools.run("get_my_bookings", "{}", own)).data.bookings).toHaveLength(1);
    expect((await tools.run("get_my_bookings", "{}", other)).data.bookings).toHaveLength(0);
    expect((await tools.run("get_balance", JSON.stringify({ ref: "FMT-20261101-AB12" }), own)).data).toMatchObject({ total_dh: 20000, remaining_dh: 20000 });
    expect((await tools.run("get_balance", JSON.stringify({ ref: "FMT-20261101-AB12" }), other)).data).toMatchObject({ error: expect.any(String) });
    // Arguments invalides : erreur renvoyée au modèle, pas d'exception.
    expect((await tools.run("quote_price", "{pas du json", own)).data).toEqual({ error: "arguments JSON invalides" });
  });
});

describe("synchronisation des modèles refusée par Kapso", () => {
  it("numéro sandbox (constaté en prod) : message clair (400), pas d'erreur 500 ; la tâche automatique ne plante pas", async () => {
    const { wa, api } = setup();
    (api.listTemplates as ReturnType<typeof vi.fn>).mockRejectedValue(new KapsoHttpError("Sandbox WhatsApp configurations only support messaging endpoints", 400, "sandbox"));
    await expect(wa.syncTemplates(ADMIN)).rejects.toMatchObject({ status: 400, response: { type: "whatsapp_templates_unavailable", message: expect.stringContaining("Numéro sandbox Kapso") } });
    await expect(wa.syncTemplates(null)).resolves.toEqual({ synced: 0, rejected: [] });
  });
  it("messages selon la cause", () => {
    expect(templatesSyncError("Unauthorized", 401)).toContain("clé Kapso");
    expect(templatesSyncError("Not found", 404)).toContain("WABA ID");
    expect(templatesSyncError("boom", 502)).toContain("erreur 502");
  });
});

describe("variables des modèles", () => {
  it("demande d'avis : le lien Google (review_url) arrive dans le modèle", async () => {
    const { wa } = setup();
    const v = await wa.reservationValues({ ref: "FMT-1", userName: "Sara Bennani", packageTitle: "Istanbul", totalEstimate: 1000 }, { review_url: "https://g.page/r/abc/review" });
    expect(v).toMatchObject({ client_first_name: "Sara", reservation_ref: "FMT-1", review_url: "https://g.page/r/abc/review" });
    expect(isVariable("review_url")).toBe(true);
  });
});

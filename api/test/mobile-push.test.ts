import { describe, expect, it, vi } from "vitest";
import { EXPO_BATCH, EXPO_RECEIPTS_URL, EXPO_SEND_URL, chunk, classifyExpo, deepLinkFor, expoMessage, isExpoToken } from "../src/push/expo";
import { ExpoPushService, type ExpoResponse } from "../src/push/expo.service";
import { PushService } from "../src/push/push.service";
import { buildStaffNotification } from "../src/push/push.core";
import { AGENT, ADMIN, config as pushConfig, setup as pushSetup } from "./push.helpers";

const T0 = Date.parse("2026-11-17T09:00:00Z");
const token = (i: number) => `ExponentPushToken[tok${String(i).padStart(8, "0")}]`;

/** Tables push_devices, push_expo_tickets, push_inbox en mémoire (requêtes étiquetées d'ExpoPushService). */
class ExpoDb {
  devices: { id: string; user_id: string; device_id: string; expo_token: string; platform: string | null; locale: string; last_error: string | null; last_success_at: Date | null }[] = [];
  tickets: { ticket_id: string; device_id: string; message_id: string; created_at: Date; checked_at: Date | null }[] = [];
  inbox: { id: number; user_id: string; message_id: string; type: string; title: string; body: string; url: string; created_at: Date; read_at: Date | null }[] = [];
  seq = 0;
  query = vi.fn(async (sql: string, p: any[] = []) => {
    const tag = /\/\* ([a-z:-]+) \*\//.exec(sql)?.[1];
    const res = (rows: any[] = [], rowCount = rows.length) => ({ rows, rowCount });
    switch (tag) {
      case "push:device-takeover": {
        const before = this.devices.length;
        this.devices = this.devices.filter((d) => !(d.expo_token === p[0] && !(d.user_id === p[1] && d.device_id === p[2])));
        return res([], before - this.devices.length);
      }
      case "push:device-upsert": {
        const [id, user_id, device_id, expo_token, platform, locale] = p;
        const found = this.devices.find((d) => d.user_id === user_id && d.device_id === device_id);
        if (found) Object.assign(found, { expo_token, locale, last_error: null });
        else this.devices.push({ id, user_id, device_id, expo_token, platform, locale, last_error: null, last_success_at: null });
        return res([], 1);
      }
      case "push:device-remove": {
        const before = this.devices.length;
        this.devices = this.devices.filter((d) => !(d.user_id === p[0] && d.device_id === p[1]));
        return res([], before - this.devices.length);
      }
      case "push:inbox-insert":
        for (const r of JSON.parse(p[0])) {
          if (this.inbox.some((x) => x.user_id === r.user_id && x.message_id === r.message_id)) continue;
          this.inbox.push({ id: ++this.seq, ...r, created_at: new Date(T0), read_at: null });
        }
        return res();
      case "push:devices-of":
        return res(this.devices.filter((d) => p[0].includes(d.user_id)));
      case "push:tickets-insert":
        for (const t of JSON.parse(p[0])) this.tickets.push({ ...t, created_at: new Date(T0), checked_at: null });
        return res();
      case "push:devices-ok":
        for (const d of this.devices) if (p[0].includes(d.id)) d.last_success_at = new Date(T0);
        return res();
      case "push:devices-gone":
        this.devices = this.devices.filter((d) => !p[0].includes(d.id));
        return res();
      case "push:devices-failed":
        for (const d of this.devices) if (p[0].includes(d.id)) d.last_error = p[1];
        return res();
      case "push:tickets-claim": {
        const due = this.tickets.filter((t) => !t.checked_at && t.created_at < p[1]).slice(0, p[2]);
        due.forEach((t) => (t.checked_at = p[0]));
        return res(due.map((t) => ({ ticket_id: t.ticket_id, device_id: t.device_id })));
      }
      case "push:tickets-purge":
      case "push:inbox-purge":
        return res();
      case "push:inbox-list": {
        const rows = this.inbox.filter((i) => i.user_id === p[0] && i.created_at > p[1] && (p[2] === null || i.id < Number(p[2]))).sort((a, b) => b.id - a.id).slice(0, p[3]);
        return res(rows);
      }
      case "push:inbox-read-all": {
        const rows = this.inbox.filter((i) => i.user_id === p[0] && !i.read_at);
        rows.forEach((i) => (i.read_at = p[1]));
        return res([], rows.length);
      }
      case "push:inbox-read": {
        const rows = this.inbox.filter((i) => i.user_id === p[0] && p[1].includes(String(i.id)) && !i.read_at);
        rows.forEach((i) => (i.read_at = p[2]));
        return res([], rows.length);
      }
    }
    throw new Error(`requête inattendue : ${sql}`);
  });
}

function setup(responder?: (url: string, body: any) => ExpoResponse) {
  const db = new ExpoDb();
  const calls: { url: string; body: any; token?: string }[] = [];
  const transport = {
    post: vi.fn(async (url: string, body: any, accessToken?: string) => {
      calls.push({ url, body, token: accessToken });
      if (responder) return responder(url, body);
      return { status: 200, json: { data: Array.isArray(body) ? body.map((_: unknown, i: number) => ({ status: "ok", id: `ticket-${calls.length}-${i}` })) : {} } };
    }),
  };
  const svc = new ExpoPushService(db as never, transport as never, { expo: { accessToken: "expo-secret" } } as never);
  svc.now = () => T0;
  return { db, svc, calls, transport };
}

const delivery = (userIds: string[], over = {}) => ({ messageId: "m1", type: "reservation_new", title: "Nouvelle réservation", body: "Istanbul · 2 voyageurs", webUrl: "/dashboard/reservations?open=r42", userIds, urgency: "high", ttl: 86_400, ...over });

describe("U-NOTIF-01 · lien profond par type", () => {
  it.each([
    ["reservation_new", "/dashboard/reservations?open=r42", "fmtagence://dossier/r42"],
    ["payment_recorded", "/dashboard/reservations?open=r1", "fmtagence://dossier/r1"],
    ["lead_new", "/dashboard/clients?open=c9", "fmtagence://prospect/c9"],
    ["lead_new", "/dashboard/clients", "fmtagence://today"],
    ["wa_message_new", "/dashboard/whatsapp?c=conv7", "fmtagence://messages/conv7"],
    ["social_post_pending", "/dashboard/reseaux", "fmtagence://approvals"],
    ["approval_requested", "/dashboard/reservations?open=r1", "fmtagence://approvals"],
    ["installment_overdue", "/dashboard/echeancier", "fmtagence://today"],
    ["wa_template_rejected", "/dashboard/whatsapp?tab=templates", "fmtagence://today"],
  ])("%s %s → %s", (type, url, link) => {
    expect(deepLinkFor(type, url)).toBe(link);
  });

  it("chaque événement de l'équipe a un lien profond de l'app", () => {
    const n = buildStaffNotification("lead_new", { leadKind: "quote", clientId: "c1" });
    expect(n.url).toBe("/dashboard/clients?open=c1");
    expect(deepLinkFor("lead_new", n.url)).toBe("fmtagence://prospect/c1");
    const a = buildStaffNotification("approval_requested", { reservationId: "r1", requestKind: "discount", ref: "FMT-1", packageTitle: "Bali" });
    expect(a).toMatchObject({ title: "Remise à valider", body: "Bali · dossier FMT-1" });
  });
});

describe("jetons Expo", () => {
  it("enregistrement : jeton et appareil validés, appareil de la session imposé, jeton repris d'un autre compte", async () => {
    const { db, svc } = setup();
    await expect(svc.register(AGENT, null, { deviceId: "device-0001", expoPushToken: "nope" })).rejects.toMatchObject({ status: 400 });
    await expect(svc.register(AGENT, { deviceId: "device-0002" } as never, { deviceId: "device-0001", expoPushToken: token(1) })).rejects.toMatchObject({ status: 400 });
    await svc.register(ADMIN, null, { deviceId: "device-0001", expoPushToken: token(1), locale: "ar" });
    await svc.register(AGENT, null, { deviceId: "device-0001", expoPushToken: token(1) });
    expect(db.devices).toEqual([expect.objectContaining({ user_id: "agent", device_id: "device-0001", expo_token: token(1), locale: "fr" })]);
    await svc.unregister(AGENT, "device-0001");
    expect(db.devices).toHaveLength(0);
    await expect(svc.unregister(AGENT, "device-0001")).rejects.toMatchObject({ status: 404 });
    expect(isExpoToken("ExpoPushToken[abcdefghij12]")).toBe(true);
  });
});

describe("envoi Expo : lots, tickets, reçus", () => {
  it("150 appareils → 2 lots (100 + 50), données { type, url }, jeton d'accès, historique par membre", async () => {
    const { db, svc, calls } = setup();
    const users = Array.from({ length: 150 }, (_, i) => `u${i}`);
    users.forEach((u, i) => db.devices.push({ id: `d${i}`, user_id: u, device_id: `dev-${i}`, expo_token: token(i), platform: "ios", locale: "fr", last_error: null, last_success_at: null }));
    const stats = await svc.deliver([delivery(users)]);
    expect(stats).toEqual({ sent: 150, failed: 0, removed: 0 });
    expect(calls.map((c) => [c.url, c.body.length])).toEqual([[EXPO_SEND_URL, EXPO_BATCH], [EXPO_SEND_URL, 50]]);
    expect(calls[0].token).toBe("expo-secret");
    expect(calls[0].body[0]).toEqual(expoMessage(token(0), { type: "reservation_new", title: "Nouvelle réservation", body: "Istanbul · 2 voyageurs", url: "fmtagence://dossier/r42", messageId: "m1", urgency: "high", ttl: 86_400 }));
    expect(calls[0].body[0]).toMatchObject({ priority: "high", data: { type: "reservation_new", url: "fmtagence://dossier/r42" } });
    expect(db.tickets).toHaveLength(150);
    expect(db.inbox).toHaveLength(150);
    expect(chunk([1, 2, 3], 2)).toEqual([[1, 2], [3]]);
  });

  it("ticket DeviceNotRegistered → jeton supprimé ; erreur → noté ; HTTP en échec → aucun jeton supprimé", async () => {
    const { db, svc } = setup((url, body) => ({ status: 200, json: { data: body.map((m: { to: string }) => (m.to === token(1) ? { status: "error", details: { error: "DeviceNotRegistered" } } : m.to === token(2) ? { status: "error", details: { error: "MessageRateExceeded" } } : { status: "ok", id: `t-${m.to}` })) } }));
    for (const i of [0, 1, 2]) db.devices.push({ id: `d${i}`, user_id: "agent", device_id: `dev-${i}`, expo_token: token(i), platform: "android", locale: "fr", last_error: null, last_success_at: null });
    expect(await svc.deliver([delivery(["agent"])])).toEqual({ sent: 1, failed: 1, removed: 1 });
    expect(db.devices.map((d) => d.id)).toEqual(["d0", "d2"]);
    expect(db.devices[1].last_error).toBe("envoi refusé par Expo");
    // Le membre a une seule ligne d'historique pour ce message, quel que soit le nombre d'appareils.
    expect(db.inbox).toHaveLength(1);
    const down = setup(() => ({ status: 503, json: null }));
    down.db.devices.push({ id: "d9", user_id: "agent", device_id: "dev-9", expo_token: token(9), platform: "ios", locale: "fr", last_error: null, last_success_at: null });
    expect(await down.svc.deliver([delivery(["agent"])])).toEqual({ sent: 0, failed: 1, removed: 0 });
    expect(down.db.devices).toHaveLength(1);
  });

  it("reçus vérifiés après 15 minutes : DeviceNotRegistered → jeton supprimé", async () => {
    const { db, svc, calls } = setup((url, body) =>
      url === EXPO_RECEIPTS_URL
        ? { status: 200, json: { data: { "t-a": { status: "ok" }, "t-b": { status: "error", details: { error: "DeviceNotRegistered" } } } } }
        : { status: 200, json: { data: [] } });
    db.devices.push({ id: "da", user_id: "agent", device_id: "a", expo_token: token(1), platform: "ios", locale: "fr", last_error: null, last_success_at: null });
    db.devices.push({ id: "db", user_id: "agent", device_id: "b", expo_token: token(2), platform: "ios", locale: "fr", last_error: null, last_success_at: null });
    db.tickets.push({ ticket_id: "t-a", device_id: "da", message_id: "m", created_at: new Date(T0 - 20 * 60_000), checked_at: null });
    db.tickets.push({ ticket_id: "t-b", device_id: "db", message_id: "m", created_at: new Date(T0 - 20 * 60_000), checked_at: null });
    db.tickets.push({ ticket_id: "t-c", device_id: "db", message_id: "m", created_at: new Date(T0 - 60_000), checked_at: null });
    expect(await svc.checkReceipts()).toEqual({ checked: 2, removed: 1 });
    expect(calls[0]).toMatchObject({ url: EXPO_RECEIPTS_URL, body: { ids: ["t-a", "t-b"] } });
    expect(db.devices.map((d) => d.id)).toEqual(["da"]);
    expect(classifyExpo(undefined)).toBe("fail");
  });
});

describe("centre de notifications", () => {
  it("historique paginé, non lus, marquer lu (liste ou tout)", async () => {
    const { db, svc } = setup();
    for (let i = 0; i < 35; i++) await svc.deliver([delivery(["agent"], { messageId: `m${i}` })]);
    const p1 = await svc.inbox("agent");
    expect(p1.items).toHaveLength(30);
    expect(p1.items[0]).toMatchObject({ type: "reservation_new", title: "Nouvelle réservation", url: "fmtagence://dossier/r42", readAt: null });
    const p2 = await svc.inbox("agent", p1.nextCursor!);
    expect(p2.items).toHaveLength(5);
    expect(p2.nextCursor).toBeNull();
    expect(await svc.markRead("agent", [p1.items[0].id])).toEqual({ updated: 1 });
    expect(await svc.markRead("agent", "all")).toEqual({ updated: 34 });
    await expect(svc.markRead("agent", ["abc"])).rejects.toMatchObject({ status: 400 });
    expect(db.inbox.every((i) => i.read_at)).toBe(true);
  });
});

describe("PushService → notifications natives (mêmes événements, mêmes préférences)", () => {
  it("chaque livraison de l'équipe part aussi vers Expo avec son type ; sans module Expo, rien ne change", async () => {
    const { db, svc: web } = pushSetup();
    db.messages.push({ id: "m1", kind: "event", recipients: 0, sent_count: 0, failed_count: 0, clicked_count: 0, status: "sending" });
    const expo = { deliver: vi.fn(async () => ({ sent: 1, failed: 0, removed: 0 })) };
    const svc = new PushService(pushConfig, db as never, (web as any).sender, { get: async () => ({}) } as never, undefined, expo as never);
    await svc.deliver([{ messageId: "m1", content: { title: "T", body: "B", url: "/dashboard/reservations?open=r1", tag: "x" }, userIds: ["agent"], opts: { ttl: 60, urgency: "high" }, event: "payment_recorded" }]);
    expect(expo.deliver).toHaveBeenCalledWith([{ messageId: "m1", type: "payment_recorded", title: "T", body: "B", webUrl: "/dashboard/reservations?open=r1", userIds: ["agent"], urgency: "high", ttl: 60 }]);
  });
});

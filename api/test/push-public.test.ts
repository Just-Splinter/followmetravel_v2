import { Logger } from "@nestjs/common";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AuditService } from "../src/audit/audit.service";
import type { DbService } from "../src/db/db.service";
import { PushCampaignService } from "../src/push/push.campaigns";
import {
  CLIENT_EVENTS,
  buildClientNotification,
  campaignCode,
  campaignUrl,
  canCampaign,
  clientChangeEvents,
  mergeInterests,
  moroccoToUtc,
  parseCampaign,
  parseInterests,
  parseSegment,
  segmentWhere,
  sitePath,
  utcToMorocco,
} from "../src/push/push.public";
import { ADMIN, AGENT, AGENT2, CLIENT, browserKeys, decryptAsBrowser, device, setup, status, type FakeDb } from "./push.helpers";

afterEach(() => vi.restoreAllMocks());
beforeEach(() => {
  vi.spyOn(Logger.prototype, "log").mockImplementation(() => {});
  vi.spyOn(Logger.prototype, "warn").mockImplementation(() => {});
});

const SENSITIVE = /@|\+212|0661223344|\d[\d\s]{2,}\s?(DH|MAD)|passeport/i;

/* ── Fonctions pures ───────────────────────────────────────────────────── */

describe("centres d'intérêt", () => {
  it("validés, dédoublonnés, fusionnés (un encart n'efface pas les autres)", () => {
    expect(parseInterests({ destinations: ["turquie", "turquie", "x y", "<script>", 3], omra: "oui" })).toEqual({ destinations: ["turquie", "3"], omra: false });
    expect(mergeInterests({ destinations: ["turquie"] }, { omra: true, destinations: ["egypte"] })).toEqual({ destinations: ["turquie", "egypte"], omra: true });
    expect(parseInterests(null)).toEqual({ destinations: [], omra: false });
  });
});

describe("notifications de service aux clients", () => {
  it("FR / EN / AR, lien vers l'espace client, sans donnée sensible", () => {
    const p = { reservationId: "r1", packageTitle: "Turquie — Istanbul & Cappadoce", travelStart: "2027-04-03", dueDate: "2027-02-01" };
    expect(buildClientNotification("client_reservation_confirmed", p, "fr")).toMatchObject({ title: "Votre réservation est confirmée", body: "Turquie — Istanbul & Cappadoce · départ le 03/04", url: "/profil" });
    expect(buildClientNotification("client_payment_reminder", p, "en")).toMatchObject({ title: "Payment reminder", body: "Turquie — Istanbul & Cappadoce · due 01/02" });
    expect(buildClientNotification("client_agency_message", p, "ar")).toMatchObject({ title: "رسالة جديدة من الوكالة", url: "/profil#inbox" });
    const hostile = { packageTitle: "Omra karim@mail.ma +212 661 22 33 44 — 12 500 DH" };
    for (const e of CLIENT_EVENTS) {
      for (const lang of ["fr", "en", "ar"] as const) {
        const n = buildClientNotification(e.key, hostile, lang);
        expect(`${n.title} ${n.body}`, `${e.key}/${lang}`).not.toMatch(SENSITIVE);
      }
    }
  });

  it("confirmation : seulement quand l'équipe passe le dossier à « confirmé »", () => {
    const before = { status: "pending", userId: "u1", packageTitle: "Égypte", travelStart: "2027-01-10" };
    expect(clientChangeEvents("r", before, { status: "confirmed" }, { isStaff: true })).toEqual([
      { userId: "u1", event: "client_reservation_confirmed", payload: { reservationId: "r", packageTitle: "Égypte", travelStart: "2027-01-10", dedupeKey: "client-confirmed:r" } },
    ]);
    expect(clientChangeEvents("r", before, { status: "confirmed" }, { isStaff: false })).toEqual([]);
    expect(clientChangeEvents("r", { ...before, status: "confirmed" }, { status: "confirmed" }, { isStaff: true })).toEqual([]);
    expect(clientChangeEvents("r", { ...before, userId: "" }, { status: "confirmed" }, { isStaff: true })).toEqual([]);
  });
});

describe("campagnes : validation, lien mesuré, segments, heure du Maroc", () => {
  it("lien : une page du site seulement, paramètres utm remplacés par ceux de la campagne", () => {
    expect(sitePath("/omra?utm_source=fb&x=1#dates")).toBe("/omra?x=1#dates");
    for (const bad of ["https://autre.example/x", "//autre.example", "omra", "/a b", ""]) expect(sitePath(bad), bad).toBeNull();
    const code = campaignCode("6AF7abc123");
    expect(code).toBe("push-6af7abc123");
    expect(campaignUrl("/voyages-organises/turquie?x=1", code)).toBe("/voyages-organises/turquie?x=1&utm_source=push&utm_medium=push&utm_campaign=push-6af7abc123");
  });

  it("composition : titre, texte, image https, segment", () => {
    const ok = parseCampaign({ title: " Omra de Ramadan ", body: "Inscriptions ouvertes", image: "https://media.followmetravel.ma/x.jpg", linkPath: "/omra", segment: { kind: "omra", langs: ["fr", "ar"] } });
    expect(ok).toEqual({ title: "Omra de Ramadan", body: "Inscriptions ouvertes", image: "https://media.followmetravel.ma/x.jpg", linkPath: "/omra", segment: { kind: "omra", langs: ["fr", "ar"] } });
    expect(parseCampaign({ title: "", linkPath: "/" })).toHaveProperty("error");
    expect(parseCampaign({ title: "x".repeat(61), linkPath: "/" })).toHaveProperty("error");
    expect(parseCampaign({ title: "T", linkPath: "/", image: "http://x/y.jpg" })).toHaveProperty("error");
    expect(parseCampaign({ title: "T", linkPath: "https://evil.example" })).toHaveProperty("error");
    expect(parseSegment({ kind: "destination", destinations: [] })).toHaveProperty("error");
    expect(parseSegment({ kind: "all", langs: ["fr", "en", "ar"] })).toEqual({ kind: "all" });
    expect(parseSegment({ kind: "departure", packageId: "p1", travelStart: "2027-03-12" })).toEqual({ kind: "departure", packageId: "p1", travelStart: "2027-03-12" });
  });

  it("segments : offres acceptées seulement, sauf « clients d'un départ » (service)", () => {
    const dest = segmentWhere({ kind: "destination", destinations: ["turquie"], langs: ["fr"] });
    expect(dest.sql).toContain("s.marketing = true");
    expect(dest.sql).toContain("s.interests->'destinations' ?| $1::text[]");
    expect(dest.params).toEqual([["turquie"], ["fr"]]);
    const dep = segmentWhere({ kind: "departure", packageId: "p1", travelStart: "2027-03-12" }, 3);
    expect(dep.sql).not.toContain("marketing");
    expect(dep.sql).toContain("data->>'packageId' = $3");
    expect(dep.params.slice(0, 2)).toEqual(["p1", "2027-03-12"]);
  });

  it("programmation à l'heure du Maroc (UTC+1, UTC+0 pendant le Ramadan)", () => {
    expect(moroccoToUtc("2026-12-01T10:00")!.toISOString()).toBe("2026-12-01T09:00:00.000Z");
    expect(utcToMorocco("2026-12-01T09:00:00.000Z")).toBe("2026-12-01T10:00");
    // Ramadan 2027 (heure légale UTC+0 selon la base IANA du système).
    const ramadan = moroccoToUtc("2027-02-20T20:30")!;
    expect(utcToMorocco(ramadan)).toBe("2027-02-20T20:30");
    expect(moroccoToUtc("demain")).toBeNull();
  });

  it("transitions", () => {
    expect(canCampaign("submit", "draft")).toBe(true);
    expect(canCampaign("approve", "pending")).toBe(true);
    expect(canCampaign("approve", "sent")).toBe(false);
    expect(canCampaign("edit", "sending")).toBe(false);
    expect(canCampaign("cancel", "scheduled")).toBe(true);
    expect(canCampaign("delete", "sent")).toBe(false);
  });
});

/* ── Abonnements des visiteurs et clients ──────────────────────────────── */

const ANDROID_UA = "Mozilla/5.0 (Linux; Android 14) Chrome/131.0 Mobile";

async function visitor(svc: ReturnType<typeof setup>["svc"], name: string, body: Record<string, unknown>, who = null as typeof CLIENT | null) {
  const b = browserKeys();
  const endpoint = `https://push.example.com/${name}`;
  await svc.subscribe(who, { audience: "public", consent: true, consentText: "J'accepte…", subscription: { endpoint, keys: { p256dh: b.p256dh, auth: b.auth } }, ...body }, ANDROID_UA);
  return { ...b, endpoint };
}

describe("abonnements du site (visiteurs, clients)", () => {
  it("consentement obligatoire, centres d'intérêt fusionnés, texte de consentement conservé", async () => {
    const { db, svc } = setup();
    const b = browserKeys();
    const sub = { endpoint: "https://push.example.com/v1", keys: { p256dh: b.p256dh, auth: b.auth } };
    await expect(svc.subscribe(null, { audience: "public", subscription: sub, interests: { omra: true } }, "")).rejects.toSatisfy((e) => status(e) === 400);
    await expect(svc.subscribe(null, { audience: "public", consent: true, subscription: sub }, "")).rejects.toSatisfy((e) => status(e) === 400);
    await svc.subscribe(null, { audience: "public", consent: true, consentText: "J'accepte de recevoir…", subscription: sub, interests: { destinations: ["turquie"] }, lang: "ar" }, "");
    await svc.subscribe(null, { audience: "public", consent: true, subscription: sub, interests: { omra: true } }, "");
    expect(db.subs).toHaveLength(1);
    expect(db.subs[0]).toMatchObject({ audience: "public", user_id: null, marketing: true, interests: { destinations: ["turquie"], omra: true }, consent_text: "J'accepte de recevoir…" });
    expect(await svc.lookup(sub.endpoint)).toMatchObject({ subscribed: true, marketing: true, interests: { destinations: ["turquie"], omra: true }, linked: false });
  });

  it("le navigateur d'un membre de l'équipe reste « staff » s'il s'abonne aussi aux offres", async () => {
    const { db, svc } = setup();
    const b = browserKeys();
    const subscription = { endpoint: "https://push.example.com/agent", keys: { p256dh: b.p256dh, auth: b.auth } };
    await svc.subscribe(AGENT, { subscription }, "");
    await svc.subscribe(AGENT, { audience: "public", consent: true, subscription, interests: { omra: true } }, "");
    expect(db.subs[0]).toMatchObject({ audience: "staff", user_id: "agent", marketing: true });
  });

  it("gestion par endpoint et désinscription en un clic (jeton signé)", async () => {
    const { db, svc } = setup();
    const v = await visitor(svc, "anon", { interests: { omra: true } });
    const c = await visitor(svc, "client", { interests: { destinations: ["egypte"] } }, CLIENT);
    // Client connecté : plus d'offres, mais l'abonnement reste pour le service.
    expect(await svc.updateMarketing({ endpoint: c.endpoint, marketing: false })).toEqual({ subscribed: true, marketing: false });
    expect(db.subs.find((s) => s.endpoint === c.endpoint)).toMatchObject({ marketing: false, interests: { destinations: [], omra: false } });
    // Visiteur : désinscription en un clic → abonnement supprimé.
    const id = db.subs.find((s) => s.endpoint === v.endpoint)!.id;
    expect(await svc.unsubscribeOneClick({ s: id, t: "faux" })).toEqual({ unsubscribed: false });
    expect(await svc.unsubscribeOneClick({ s: id, t: svc.unsubToken(id) })).toEqual({ unsubscribed: true });
    expect(db.subs.map((s) => s.endpoint)).toEqual([c.endpoint]);
    await expect(svc.updateMarketing({ endpoint: "https://push.example.com/inconnu", marketing: true })).rejects.toSatisfy((e) => status(e) === 404);
  });

  it("client : ses appareils et ses préférences de service (activées par défaut)", async () => {
    const { svc } = setup();
    await visitor(svc, "client", { marketing: false }, CLIENT);
    expect(await svc.devices("client", "public")).toHaveLength(1);
    const prefs = await svc.prefs(CLIENT, "en");
    expect(prefs.events.map((e) => [e.event, e.enabled])).toEqual(CLIENT_EVENTS.map((e) => [e.key, true]));
    expect(prefs.events[0].label).toBe("Booking confirmed");
    const saved = await svc.savePrefs(CLIENT, { prefs: [{ event: "client_payment_reminder", enabled: false }, { event: "reservation_new", enabled: true }] });
    expect(saved.events.find((e) => e.event === "client_payment_reminder")!.enabled).toBe(false);
  });
});

describe("notifications de service (envoi)", () => {
  it("sur les appareils du client, dans leur langue, sauf type désactivé ; dédoublonnées", async () => {
    const { svc, calls, db } = setup();
    const fr = await visitor(svc, "fr", { marketing: false, lang: "fr" }, CLIENT);
    const ar = await visitor(svc, "ar", { marketing: false, lang: "ar" }, CLIENT);
    await visitor(svc, "autre", { interests: { omra: true } });
    const payload = { reservationId: "r1", packageTitle: "Égypte", travelStart: "2027-01-10", dedupeKey: "client-confirmed:r1" };
    await svc.notifyClient("client", "client_reservation_confirmed", payload);
    await svc.notifyClient("client", "client_reservation_confirmed", payload);
    expect(calls.map((c) => c.url).sort()).toEqual([ar.endpoint, fr.endpoint].sort());
    const got = (d: typeof fr) => JSON.parse(decryptAsBrowser(calls.find((c) => c.url === d.endpoint)!.body, d.ecdh.getPrivateKey(), d.auth));
    expect(got(fr)).toMatchObject({ title: "Votre réservation est confirmée", url: "/profil", lang: "fr" });
    expect(got(ar)).toMatchObject({ title: "تم تأكيد حجزك", lang: "ar" });
    expect(got(fr)).not.toHaveProperty("actions"); // pas de « se désabonner » sur le service
    expect(db.messages.find((m) => m.kind === "service")).toMatchObject({ audience: "public", sent_count: 2 });

    calls.length = 0;
    await svc.savePrefs(CLIENT, { prefs: [{ event: "client_agency_message", enabled: false }] });
    await svc.notifyClient("client", "client_agency_message", { reservationId: "r1" });
    expect(calls).toHaveLength(0);
    await svc.notifyClient(null, "client_documents", {});
    expect(calls).toHaveLength(0);
  });
});

/* ── Campagnes ─────────────────────────────────────────────────────────── */

function campaigns(env: ReturnType<typeof setup>, at = Date.UTC(2026, 10, 14, 9, 0)) {
  const audit = { record: vi.fn(async () => {}) };
  const c = new PushCampaignService(env.db as unknown as DbService, env.svc, audit as unknown as AuditService);
  c.now = () => at;
  return { c, audit };
}

async function audienceFixture(env: ReturnType<typeof setup>) {
  const omraFr = await visitor(env.svc, "omra-fr", { interests: { omra: true }, lang: "fr" });
  const omraAr = await visitor(env.svc, "omra-ar", { interests: { omra: true }, lang: "ar" });
  const turquie = await visitor(env.svc, "turquie", { interests: { destinations: ["turquie"] } });
  const client = await visitor(env.svc, "client", { marketing: false }, CLIENT);
  const staff = await device(env.svc, ADMIN, "admin-phone");
  (env.db as FakeDb).reservations.push({ userId: "client", packageId: "p1", travelStart: "2027-03-12", status: "confirmed", packageTitle: "Thaïlande" });
  return { omraFr, omraAr, turquie, client, staff };
}

describe("campagnes push", () => {
  const body = { title: "Omra de Ramadan", body: "Les inscriptions sont ouvertes", image: "https://media.followmetravel.ma/omra.jpg", linkPath: "/omra", segment: { kind: "omra" } };

  it("préparée par un conseiller, validée et programmée par l'admin (heure du Maroc), envoyée une fois", async () => {
    const env = setup();
    const f = await audienceFixture(env);
    const { c, audit } = campaigns(env);
    const draft = await c.create(body, AGENT);
    expect(draft).toMatchObject({ status: "draft", linkPath: "/omra", campaign: expect.stringMatching(/^push-/) });
    expect(draft.url).toBe(`/omra?utm_source=push&utm_medium=push&utm_campaign=${draft.campaign}`);
    await expect(c.submit(draft.id, AGENT2)).rejects.toSatisfy((e) => status(e) === 403);
    expect((await c.submit(draft.id, AGENT)).status).toBe("pending");
    await expect(c.approve(draft.id, {}, AGENT)).rejects.toSatisfy((e) => status(e) === 403);
    await expect(c.approve(draft.id, { scheduledLocal: "2026-11-14T08:00" }, ADMIN)).rejects.toSatisfy((e) => status(e) === 400); // passé
    const scheduled = await c.approve(draft.id, { scheduledLocal: "2026-11-14T19:30" }, ADMIN);
    expect(scheduled).toMatchObject({ status: "scheduled", scheduledAt: "2026-11-14T18:30:00.000Z", scheduledLocal: "2026-11-14T19:30" });
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({ message: expect.stringContaining("2 abonné(s)") }));

    expect(await c.tick()).toBe(0); // pas encore l'heure
    expect(env.calls).toHaveLength(0);
    c.now = () => Date.UTC(2026, 10, 14, 18, 31);
    expect(await c.tick()).toBe(1);
    expect(await c.tick()).toBe(0);
    expect(env.calls.map((x) => x.url).sort()).toEqual([f.omraAr.endpoint, f.omraFr.endpoint].sort());

    const payload = JSON.parse(decryptAsBrowser(env.calls.find((x) => x.url === f.omraFr.endpoint)!.body, f.omraFr.ecdh.getPrivateKey(), f.omraFr.auth));
    const subId = env.db.subs.find((s) => s.endpoint === f.omraFr.endpoint)!.id;
    expect(payload).toMatchObject({ title: "Omra de Ramadan", image: "https://media.followmetravel.ma/omra.jpg", url: draft.url });
    expect(payload.actions).toEqual([{ action: "unsub", title: "Se désabonner", url: `/notifications?unsub=${subId}.${env.svc.unsubToken(subId)}` }]);
    const payloadAr = JSON.parse(decryptAsBrowser(env.calls.find((x) => x.url === f.omraAr.endpoint)!.body, f.omraAr.ecdh.getPrivateKey(), f.omraAr.auth));
    expect(payloadAr.actions[0].title).toBe("إلغاء الاشتراك");
    expect(await c.get(draft.id)).toMatchObject({ status: "sent", stats: { recipients: 2, sent: 2, failed: 0, clicked: 0, visits: 0 } });
  });

  it("segments : destination, langue, clients d'un départ ; nombres d'abonnés", async () => {
    const env = setup();
    const f = await audienceFixture(env);
    const { c } = campaigns(env);
    expect(await c.count({ kind: "all" })).toEqual({ subscribers: 3 });
    expect(await c.count({ kind: "omra", langs: ["ar"] })).toEqual({ subscribers: 1 });
    expect(await c.count({ kind: "destination", destinations: ["turquie"] })).toEqual({ subscribers: 1 });
    expect(await c.count({ kind: "departure", packageId: "p1", travelStart: "2027-03-12" })).toEqual({ subscribers: 1 });
    expect(await c.audience()).toMatchObject({
      marketing: 3, service: 1, omra: 2, langs: { fr: 2, ar: 1 },
      destinations: [{ id: "turquie", subscribers: 1 }],
      departures: [{ packageId: "p1", travelStart: "2027-03-12", subscribers: 1, clients: 1 }],
    });

    const dep = await c.create({ ...body, title: "Rendez-vous à l'aéroport", segment: { kind: "departure", packageId: "p1", travelStart: "2027-03-12" } }, ADMIN);
    await c.approve(dep.id, {}, ADMIN); // immédiat
    await c.tick();
    expect(env.calls.map((x) => x.url)).toEqual([f.client.endpoint]);
    const payload = JSON.parse(decryptAsBrowser(env.calls[0].body, f.client.ecdh.getPrivateKey(), f.client.auth));
    expect(payload).not.toHaveProperty("actions"); // service : pas de lien d'offres
  });

  it("aucun abonné : refus ; modifiée après validation : repasse en brouillon ; annulation", async () => {
    const env = setup();
    await audienceFixture(env);
    const { c } = campaigns(env);
    const empty = await c.create({ ...body, segment: { kind: "destination", destinations: ["japon"] } }, ADMIN);
    await expect(c.approve(empty.id, {}, ADMIN)).rejects.toSatisfy((e) => status(e) === 400);
    const x = await c.create(body, ADMIN);
    await c.approve(x.id, { scheduledLocal: "2026-11-20T10:00" }, ADMIN);
    expect((await c.update(x.id, { ...body, title: "Omra : derniers jours" }, ADMIN)).status).toBe("draft");
    await c.approve(x.id, { scheduledLocal: "2026-11-20T10:00" }, ADMIN);
    expect((await c.cancel(x.id, ADMIN)).status).toBe("cancelled");
    await expect(c.cancel(x.id, ADMIN)).rejects.toSatisfy((e) => status(e) === 409);
    expect(await c.remove(x.id, ADMIN)).toEqual({ deleted: true });
  });

  it("aperçu : envoyé seulement aux appareils de l'équipe de l'auteur", async () => {
    const env = setup();
    const f = await audienceFixture(env);
    const { c } = campaigns(env);
    const x = await c.create(body, ADMIN);
    expect(await c.test(x.id, ADMIN)).toEqual({ devices: 1, sent: 1 });
    expect(env.calls.map((y) => y.url)).toEqual([f.staff.endpoint]);
    await expect(c.test(x.id, AGENT)).rejects.toSatisfy((e) => status(e) === 400);
  });
});

/* ── Alertes Réseaux branchées dans api/src/social ─────────────────────── */

describe("module Réseaux → alertes push de l'équipe", () => {
  it("post soumis pour validation : notifyStaff(social_post_pending) sans bloquer", async () => {
    const { SocialService } = await import("../src/social/social.service");
    const push = { notifyStaff: vi.fn(async () => {}) };
    const svc = Object.create(SocialService.prototype) as InstanceType<typeof SocialService> & Record<string, unknown>;
    Object.assign(svc, {
      push,
      postRow: vi.fn(async () => ({ id: "p1", title: "Promo Omra", status: "draft" })),
      move: vi.fn(async () => ({ id: "p1", status: "pending" })),
    });
    expect(await svc.submit("p1", AGENT)).toEqual({ id: "p1", status: "pending" });
    expect(push.notifyStaff).toHaveBeenCalledWith("social_post_pending", { postId: "p1", postTitle: "Promo Omra", actorId: "agent" });
  }, 30_000); // import dynamique du module Réseaux : lent quand toute la suite tourne en parallèle
});

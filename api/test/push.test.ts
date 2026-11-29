import { Logger } from "@nestjs/common";
import type { createECDH } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Config } from "../src/config";
import type { DbService } from "../src/db/db.service";
import {
  STAFF_EVENTS,
  buildDigest,
  buildStaffNotification,
  classifyStatus,
  effectivePref,
  eventDef,
  isPrivateHost,
  mapLimit,
  normalizeSubject,
  parsePrefs,
  parseSubscription,
  reservationChangeEvents,
  retryDelayMs,
  scrub,
  selectRecipients,
  shortUserAgent,
  topicOf,
  type Member,
  type StaffEvent,
} from "../src/push/push.core";
import { b64url, encryptPayload, fromB64url, generateVapidKeys, vapidAuthorization, vapidKeysMatch, verifyVapidAuthorization } from "../src/push/push.crypto";
import { PushSender, type PushTransport, type TransportResponse } from "../src/push/push.sender";
import { MAX_CONSECUTIVE_FAILURES, PushService } from "../src/push/push.service";
import { decryptSecret, deriveEncryptionKey } from "../src/secrets/secrets.crypto";

import { ADMIN, AGENT, AGENT2, CLIENT, COMPTA, SESSION_SECRET, browserKeys, config, decryptAsBrowser, device, fakeTransport, setup, status } from "./push.helpers";

afterEach(() => vi.restoreAllMocks());
beforeEach(() => {
  vi.spyOn(Logger.prototype, "log").mockImplementation(() => {});
  vi.spyOn(Logger.prototype, "warn").mockImplementation(() => {});
});


/* ── Cryptographie ─────────────────────────────────────────────────────── */

describe("chiffrement Web Push (RFC 8291)", () => {
  it("reproduit le vecteur de test de la RFC 8291 (annexe A)", () => {
    const body = encryptPayload(
      "When I grow up, I want to be a watermelon",
      "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4",
      "BTBZMqHH6r4Tts7J_aSIgg",
      { salt: fromB64url("DGv6ra1nlYgDCS1FRnbzlw"), localPrivateKey: fromB64url("yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw") },
    );
    expect(b64url(body)).toBe(
      "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN",
    );
  });

  it("un navigateur déchiffre le message ; sel et clé éphémère changent à chaque envoi", () => {
    const b = browserKeys();
    const a = encryptPayload('{"title":"Nouvelle réservation"}', b.p256dh, b.auth);
    const c = encryptPayload('{"title":"Nouvelle réservation"}', b.p256dh, b.auth);
    expect(a.equals(c)).toBe(false);
    expect(decryptAsBrowser(a, b.ecdh.getPrivateKey(), b.auth)).toBe('{"title":"Nouvelle réservation"}');
  });

  it("refuse une clé p256dh invalide et un message trop long", () => {
    const b = browserKeys();
    expect(() => encryptPayload("x", b64url(Buffer.alloc(65, 1)), b.auth)).toThrow(/p256dh/);
    expect(() => encryptPayload("x".repeat(5000), b.p256dh, b.auth)).toThrow(/trop long/);
  });
});

describe("VAPID (RFC 8292)", () => {
  it("génère des clés P-256 cohérentes", () => {
    const keys = generateVapidKeys();
    expect(fromB64url(keys.publicKey)).toHaveLength(65);
    expect(fromB64url(keys.privateKey)).toHaveLength(32);
    expect(vapidKeysMatch(keys)).toBe(true);
    expect(vapidKeysMatch({ ...keys, publicKey: generateVapidKeys().publicKey })).toBe(false);
  });

  it("signe un JWT ES256 vérifiable : audience = origine du service push, expiration < 24 h", () => {
    const keys = generateVapidKeys();
    const header = vapidAuthorization("https://fcm.googleapis.com/fcm/send/abc", "mailto:contact@followmetravel.ma", keys, 1_800_000_000);
    expect(header).toMatch(/^vapid t=[\w-]+\.[\w-]+\.[\w-]+, k=[\w-]+$/);
    const claims = verifyVapidAuthorization(header, keys.publicKey);
    expect(claims).toEqual({ aud: "https://fcm.googleapis.com", exp: 1_800_000_000 + 12 * 3600, sub: "mailto:contact@followmetravel.ma" });
    expect(verifyVapidAuthorization(header, generateVapidKeys().publicKey)).toBeNull();
  });
});

/* ── Contenu, ciblage, abonnements (fonctions pures) ───────────────────── */

const SENSITIVE = /AB123456|passeport|@|\+212|0661|DH|MAD|€|Karim|Bennani|\d{4,}\s?(DH|MAD)/i;

describe("contenu des notifications", () => {
  const reservation = {
    reservationId: "r1",
    ref: "FMT-20261113-AB12",
    packageTitle: "Thaïlande — Bangkok & Phuket",
    pax: 2,
    travelStart: "2027-03-12",
  };

  it("nouvelle réservation : destination, voyageurs, départ, lien vers le dossier", () => {
    const n = buildStaffNotification("reservation_new", { ...reservation, source: "site" });
    expect(n.title).toBe("Nouvelle réservation");
    expect(n.body).toBe("Thaïlande — Bangkok & Phuket · 2 voyageurs · départ le 12/03");
    expect(n.url).toBe("/dashboard/reservations?open=r1");
    expect(buildStaffNotification("reservation_new", { ...reservation, source: "dashboard" }).title).toContain("dashboard");
  });

  it("aucune donnée sensible, même si l'appelant en passe dans des champs libres", () => {
    const hostile = {
      ...reservation,
      packageTitle: "Omra — Karim Bennani karim@mail.ma +212 661 22 33 44 passeport AB123456 12 500 DH",
      destination: "Turquie, budget 30000 MAD, tél 0661223344",
      travelers: "2",
      postTitle: "contact@agence.ma",
      installmentLabel: "Solde",
      daysLate: 3,
      settled: true,
    } as Record<string, unknown>;
    for (const def of STAFF_EVENTS) {
      const n = buildStaffNotification(def.key, hostile);
      const text = `${n.title} ${n.body}`;
      expect(text, def.key).not.toMatch(/@|\+212|0661223344|12 500 DH|30000 MAD/);
      expect(n.url.startsWith("/dashboard/"), def.key).toBe(true);
    }
    // Les champs non prévus (nom, email, montant) ne sont jamais lus.
    const lead = buildStaffNotification("lead_new", { leadKind: "contact", destination: "Égypte" });
    expect(lead.body).toBe("Depuis le formulaire de contact du site");
    expect(scrub("Appelez le +212 661 22 33 44 ou a@b.ma, 1 500 DH")).not.toMatch(SENSITIVE);
  });

  it("paiement : pas de montant, mention « soldé » ; retard : nombre de jours", () => {
    const paid = buildStaffNotification("payment_recorded", { ...reservation, settled: true });
    expect(paid.title).toBe("Paiement enregistré — dossier soldé");
    expect(paid.body).toBe("Thaïlande — Bangkok & Phuket · dossier FMT-20261113-AB12");
    const late = buildStaffNotification("installment_overdue", { ...reservation, installmentLabel: "Solde", daysLate: 3 });
    expect(late.body).toContain("Solde en retard de 3 jours");
  });

  it("récapitulatif : une seule notification pour plusieurs échéances", () => {
    const d = buildDigest("installment_overdue", [{ reservationId: "a" }, { reservationId: "b" }, { reservationId: "c" }]);
    expect(d).toMatchObject({ title: "3 échéances en retard", url: "/dashboard/echeancier" });
    expect(buildDigest("installment_overdue", [{ reservationId: "a", daysLate: 1 }]).url).toBe("/dashboard/reservations?open=a");
  });
});

describe("préférences et ciblage", () => {
  const admin: Member = { id: "admin", roles: ["admin"] };
  const agent: Member = { id: "agent", roles: ["agent"] };
  const agent2: Member = { id: "agent2", roles: ["agent"] };
  const compta: Member = { id: "compta", roles: ["accounting"] };
  const team = [admin, agent, agent2, compta];

  it("valeurs par défaut selon le rôle", () => {
    expect(effectivePref(eventDef("reservation_new"), compta, null)).toEqual({ enabled: true, scope: "all" });
    expect(effectivePref(eventDef("payment_recorded"), agent, null).enabled).toBe(false);
    expect(effectivePref(eventDef("lead_new"), compta, null).enabled).toBe(false);
    // « seulement mes dossiers » n'a pas de sens pour une demande de devis.
    expect(effectivePref(eventDef("lead_new"), agent, { enabled: true, scope: "mine" }).scope).toBe("all");
  });

  it("tous ceux qui ont activé l'événement, jamais l'auteur de l'action", () => {
    const prefs = new Map([["agent2", { enabled: false }]]);
    expect(selectRecipients("reservation_new", { reservationId: "r" }, team, prefs)).toEqual(["admin", "agent", "compta"]);
    expect(selectRecipients("reservation_new", { reservationId: "r", actorId: "admin" }, team, prefs)).toEqual(["agent", "compta"]);
  });

  it("« seulement mes dossiers » : le conseiller assigné seulement ; dossier non attribué : tout le monde", () => {
    const prefs = new Map([
      ["agent", { enabled: true, scope: "mine" as const }],
      ["agent2", { enabled: true, scope: "mine" as const }],
    ]);
    expect(selectRecipients("reservation_cancelled", { reservationId: "r", assignedTo: "agent2" }, team, prefs)).toEqual(["admin", "agent2", "compta"]);
    expect(selectRecipients("reservation_cancelled", { reservationId: "r", assignedTo: null }, team, prefs)).toEqual(["admin", "agent", "agent2", "compta"]);
    // Un événement sans dossier ignore l'option.
    expect(selectRecipients("lead_new", { leadKind: "quote" }, team, prefs)).toEqual(["admin", "agent", "agent2"]);
  });

  it("PUT /prefs : événements inconnus ignorés, scope limité aux événements de dossier", () => {
    expect(
      parsePrefs({
        prefs: [
          { event: "reservation_new", enabled: false, scope: "mine" },
          { event: "lead_new", enabled: true, scope: "mine" },
          { event: "drop_table", enabled: true },
          { event: "payment_recorded", enabled: "oui" },
        ],
      }),
    ).toEqual([
      { event: "reservation_new", enabled: false, scope: "mine" },
      { event: "lead_new", enabled: true, scope: "all" },
    ]);
    expect(parsePrefs(null)).toEqual([]);
  });
});

describe("événements déduits d'une mise à jour de réservation", () => {
  const client = { id: "u-client", isStaff: false };
  const staff = { id: "u-agent", isStaff: true };
  const before = { status: "confirmed", packageTitle: "Turquie", totalPax: 2, totalEstimate: 10000, assignedTo: "u-agent2", payments: JSON.stringify([{ id: "p1", amount: 3000 }]) };

  it("annulation par le client (pas par l'équipe)", () => {
    expect(reservationChangeEvents("r", before, { status: "cancelled" }, client).map((e) => e.event)).toEqual(["reservation_cancelled"]);
    expect(reservationChangeEvents("r", before, { status: "cancelled" }, staff)).toEqual([]);
    expect(reservationChangeEvents("r", { ...before, status: "cancelled" }, { status: "cancelled" }, client)).toEqual([]);
  });

  it("paiement ajouté par l'équipe, avec conseiller assigné et auteur", () => {
    const [e] = reservationChangeEvents("r", before, { payments: JSON.stringify([{ id: "p1", amount: 3000 }, { id: "p2", amount: 7000 }]) }, staff);
    expect(e.event).toBe("payment_recorded");
    expect(e.payload).toMatchObject({ assignedTo: "u-agent2", actorId: "u-agent", settled: true, dedupeKey: "payment:r:p2" });
    // Modification ou suppression d'un paiement existant : rien.
    expect(reservationChangeEvents("r", before, { payments: JSON.stringify([{ id: "p1", amount: 3500 }]) }, staff)).toEqual([]);
    expect(reservationChangeEvents("r", before, { payments: "[]" }, staff)).toEqual([]);
  });
});

describe("validation des abonnements", () => {
  const b = browserKeys();
  const ok = { endpoint: "https://fcm.googleapis.com/fcm/send/abc:def", keys: { p256dh: b.p256dh, auth: b.auth } };

  it("accepte un abonnement de navigateur", () => {
    expect(parseSubscription(ok)).toEqual({ endpoint: ok.endpoint, p256dh: b.p256dh, auth: b.auth });
  });

  it("refuse http, réseau interne, clés invalides", () => {
    for (const endpoint of ["http://fcm.googleapis.com/x", "https://localhost/x", "https://10.0.0.5/x", "https://api.svc/x", "https://[::1]/x", "https://user:pw@push.example.com/x", "pas une url"]) {
      expect(parseSubscription({ ...ok, endpoint }), endpoint).toHaveProperty("error");
    }
    expect(parseSubscription({ ...ok, keys: { ...ok.keys, p256dh: b64url(Buffer.alloc(65, 4)) } })).toHaveProperty("error");
    expect(parseSubscription({ ...ok, keys: { ...ok.keys, auth: "court" } })).toHaveProperty("error");
    expect(isPrivateHost("updates.push.services.mozilla.com")).toBe(false);
    expect(isPrivateHost("web.push.apple.com")).toBe(false);
    expect(isPrivateHost("192.168.1.10")).toBe(true);
  });

  it("libellé d'appareil, contact VAPID, topic", () => {
    expect(shortUserAgent("Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 Version/17.4 Mobile/15E148 Safari/604.1")).toBe("Safari · iPhone");
    expect(shortUserAgent("Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36")).toBe("Chrome · Android");
    expect(normalizeSubject("contact@followmetravel.ma")).toBe("mailto:contact@followmetravel.ma");
    expect(normalizeSubject("mailto:contact@followmetravel.ma")).toBe("mailto:contact@followmetravel.ma");
    expect(normalizeSubject("https://www.followmetravel.ma")).toBe("https://www.followmetravel.ma/");
    expect(normalizeSubject("http://x.ma")).toBeNull();
    expect(normalizeSubject("mailto:pas-un-email")).toBeNull();
    expect(topicOf("installment_overdue-digest")).toBe("installment_overdue-digest");
    expect(topicOf("a".repeat(40))).toHaveLength(32);
  });
});

describe("réponses des services push", () => {
  it("classement et délais", () => {
    expect([201, 404, 410, 429, 500, 503, 0, 400, 403, 413].map(classifyStatus)).toEqual(["ok", "gone", "gone", "retry", "retry", "retry", "retry", "fail", "fail", "fail"]);
    expect(retryDelayMs(1)).toBe(1000);
    expect(retryDelayMs(2)).toBe(4000);
    expect(retryDelayMs(1, "7")).toBe(7000);
    expect(retryDelayMs(1, "3600")).toBe(30_000);
  });

  it("concurrence limitée, résultats dans l'ordre", async () => {
    let running = 0;
    let peak = 0;
    const out = await mapLimit([5, 1, 4, 2, 3, 6, 7], 3, async (n) => {
      running++;
      peak = Math.max(peak, running);
      await new Promise((r) => setTimeout(r, n));
      running--;
      return n * 10;
    });
    expect(out).toEqual([50, 10, 40, 20, 30, 60, 70]);
    expect(peak).toBe(3);
  });
});


describe("PushSender", () => {
  const vapid = generateVapidKeys();
  const b = browserKeys();
  const target = (id: string) => ({ id, endpoint: `https://push.example.com/${id}`, p256dh: b.p256dh, auth: b.auth });
  const opts = { ttl: 86400, urgency: "high" as const, topic: "reservation_new" };

  function sender(responses: Record<string, (TransportResponse | number)[]>) {
    const { transport, calls } = fakeTransport(responses);
    const s = new PushSender(transport);
    const sleeps: number[] = [];
    s.sleep = async (ms) => void sleeps.push(ms);
    return { s, calls, sleeps };
  }

  it("en-têtes Web Push et corps déchiffrable", async () => {
    const { s, calls } = sender({});
    const out = await s.send(target("a"), '{"title":"T"}', opts, vapid, "mailto:contact@followmetravel.ma");
    expect(out).toMatchObject({ result: "ok", status: 201, attempts: 1 });
    const { headers, body } = calls[0];
    expect(headers).toMatchObject({ TTL: "86400", Urgency: "high", Topic: "reservation_new", "Content-Encoding": "aes128gcm" });
    expect(verifyVapidAuthorization(headers.Authorization, vapid.publicKey)).toMatchObject({ aud: "https://push.example.com" });
    expect(decryptAsBrowser(body, b.ecdh.getPrivateKey(), b.auth)).toBe('{"title":"T"}');
  });

  it("nouveaux essais sur 429 (Retry-After) et 5xx, puis succès", async () => {
    const { s, calls, sleeps } = sender({ "https://push.example.com/a": [{ status: 429, retryAfter: "2" }, 503, 201] });
    const out = await s.send(target("a"), "{}", opts, vapid, "mailto:a@b.ma");
    expect(out).toMatchObject({ result: "ok", attempts: 3 });
    expect(calls).toHaveLength(3);
    expect(sleeps).toEqual([2000, 4000]);
  });

  it("abandon après 3 essais ; 404 / 410 : abonnement expiré ; 400 : échec sans nouvel essai", async () => {
    const { s, calls } = sender({
      "https://push.example.com/down": [500],
      "https://push.example.com/gone": [410],
      "https://push.example.com/bad": [400],
    });
    expect(await s.send(target("down"), "{}", opts, vapid, "mailto:a@b.ma")).toMatchObject({ result: "fail", attempts: 3 });
    expect(await s.send(target("gone"), "{}", opts, vapid, "mailto:a@b.ma")).toMatchObject({ result: "gone", status: 410, attempts: 1 });
    expect(await s.send(target("bad"), "{}", opts, vapid, "mailto:a@b.ma")).toMatchObject({ result: "fail", status: 400, attempts: 1 });
    expect(calls).toHaveLength(5);
  });
});


describe("PushService — clés VAPID", () => {
  it("générées à la première utilisation, clé privée chiffrée au repos, puis réutilisées", async () => {
    const { db, svc } = setup();
    const pk = await svc.publicKey();
    expect(fromB64url(pk)).toHaveLength(65);
    const stored = db.settings.get("vapid") as { publicKey: string; privateKeyEnc: string };
    expect(stored.publicKey).toBe(pk);
    const key = deriveEncryptionKey("", SESSION_SECRET);
    const privateKey = decryptSecret(key, `push_vapid:${pk}`, stored.privateKeyEnc);
    expect(JSON.stringify(stored)).not.toContain(privateKey);
    expect(vapidKeysMatch({ publicKey: pk, privateKey })).toBe(true);
    // Un autre pod (nouvelle instance) relit les mêmes clés.
    const other = new PushService(config, db as unknown as DbService, new PushSender({} as PushTransport));
    expect(await other.publicKey()).toBe(pk);
  });

  it("régénération (admin) : nouvelles clés, tous les abonnements supprimés, journal d'audit", async () => {
    const { db, svc, audit } = setup();
    const before = await svc.publicKey();
    await device(svc, AGENT, "a");
    await device(svc, ADMIN, "b");
    const out = await svc.regenerateKeys(ADMIN);
    expect(out.removed).toBe(2);
    expect(out.publicKey).not.toBe(before);
    expect(await svc.publicKey()).toBe(out.publicKey);
    expect(db.subs).toHaveLength(0);
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({ collection: "push", message: expect.stringContaining("2 abonnements à refaire") }));
  });

  it("clé illisible (secret du serveur changé) : nouvelles clés au lieu d'une erreur", async () => {
    const { db, svc } = setup();
    const first = await svc.publicKey();
    await device(svc, AGENT, "a");
    const otherConfig = { ...config, cookie: { secret: "autre".repeat(10) } } as Config;
    const fresh = new PushService(otherConfig, db as unknown as DbService, new PushSender({} as PushTransport));
    const second = await fresh.publicKey();
    expect(second).not.toBe(first);
    expect(db.subs).toHaveLength(0);
  });

  it("contact (subject) : email de l'agence par défaut, modifiable, validé", async () => {
    const { svc } = setup();
    expect(await svc.subject()).toBe("mailto:contact@followmetravel.ma");
    await expect(svc.setSubject("pas valide", ADMIN)).rejects.toSatisfy((e) => status(e) === 400);
    await svc.setSubject("https://www.followmetravel.ma/contact", ADMIN);
    expect(await svc.subject()).toBe("https://www.followmetravel.ma/contact");
    const settings = await svc.setSubject("", ADMIN);
    expect(settings).toMatchObject({ subject: "mailto:contact@followmetravel.ma", subjectIsDefault: true });
    const { svc: noAgency } = setup({}, "");
    expect(await noAgency.subject()).toBe("mailto:noreply@followmetravel.ma");
  });
});

describe("PushService — abonnements", () => {
  it("audience staff réservée à l'équipe connectée ; public avec consentement", async () => {
    const { svc } = setup();
    await expect(device(svc, null, "x")).rejects.toSatisfy((e) => status(e) === 403);
    await expect(device(svc, CLIENT, "x")).rejects.toSatisfy((e) => status(e) === 403);
    await expect(device(svc, CLIENT, "x", { audience: "public" })).rejects.toSatisfy((e) => status(e) === 400);
    const pub = await device(svc, null, "visiteur", { audience: "public", consent: true, interests: { omra: true } });
    expect(pub.view.label).toBe("Chrome · Android");
    const staff = await device(svc, AGENT, "agent-phone");
    expect(staff.view).not.toHaveProperty("endpoint");
    expect(staff.view.endpointHash).toMatch(/^[0-9a-f]{16}$/);
  });

  it("dédoublonnage par endpoint : le même navigateur ne crée qu'une ligne, reprise par le dernier compte", async () => {
    const { db, svc } = setup();
    const b = browserKeys();
    const body = { subscription: { endpoint: "https://push.example.com/same", keys: { p256dh: b.p256dh, auth: b.auth } } };
    const first = await svc.subscribe(AGENT, body, "");
    const again = await svc.subscribe(AGENT, body, "");
    expect(again.id).toBe(first.id);
    await svc.subscribe(AGENT2, body, "");
    expect(db.subs).toHaveLength(1);
    expect(db.subs[0].user_id).toBe("agent2");
    expect(await svc.devices("agent")).toHaveLength(0);
  });

  it("au plus 10 appareils par membre ; suppression de l'un d'eux ou par endpoint", async () => {
    const { db, svc } = setup();
    for (let i = 0; i < 12; i++) await device(svc, AGENT, `d${i}`);
    expect(await svc.devices("agent")).toHaveLength(10);
    const [one] = await svc.devices("agent");
    await expect(svc.removeDevice("agent2", one.id)).rejects.toSatisfy((e) => status(e) === 404);
    await svc.removeDevice("agent", one.id);
    expect(await svc.unsubscribeEndpoint("https://push.example.com/d11")).toEqual({ removed: true });
    expect(db.subs).toHaveLength(8);
  });

  it("renouvellement par le service worker : prouvé par l'ancien secret auth", async () => {
    const { db, svc } = setup();
    const old = await device(svc, AGENT, "old");
    const b = browserKeys();
    const subscription = { endpoint: "https://push.example.com/new", keys: { p256dh: b.p256dh, auth: b.auth } };
    expect(await svc.renew({ oldEndpoint: old.endpoint, oldAuth: "AAAAAAAAAAAAAAAAAAAAAA", subscription })).toEqual({ renewed: false });
    expect(await svc.renew({ oldEndpoint: old.endpoint, oldAuth: old.auth, subscription })).toEqual({ renewed: true });
    expect(db.subs.map((s) => [s.endpoint, s.user_id])).toEqual([["https://push.example.com/new", "agent"]]);
  });
});

describe("PushService — préférences", () => {
  it("catalogue avec valeurs par défaut du rôle, enregistrement, événements « bientôt »", async () => {
    const { svc } = setup();
    const before = await svc.prefs(COMPTA);
    const pay = before.events.find((e) => e.event === "payment_recorded")!;
    expect(pay).toMatchObject({ enabled: true, scope: "all", isDefault: true, status: "live" });
    expect(before.events.find((e) => e.event === "social_post_pending")).toMatchObject({ status: "live", enabled: false });
    expect(before.events.find((e) => e.event === "client_message")).toMatchObject({ status: "live" });
    expect(before.events.find((e) => e.event === "wa_handoff")).toMatchObject({ status: "live", enabled: false });
    const after = await svc.savePrefs(COMPTA, { prefs: [{ event: "payment_recorded", enabled: true, scope: "mine" }, { event: "reservation_new", enabled: false }] });
    expect(after.events.find((e) => e.event === "payment_recorded")).toMatchObject({ scope: "mine", isDefault: false });
    expect(after.events.find((e) => e.event === "reservation_new")).toMatchObject({ enabled: false });
    await expect(svc.savePrefs(COMPTA, { prefs: [{ event: "inconnu", enabled: true }] })).rejects.toSatisfy((e) => status(e) === 400);
  });
});

describe("PushService — notifications de l'équipe", () => {
  /** Payload reçu par un appareil (déchiffré comme le ferait le navigateur). */
  const received = (calls: { url: string; body: Buffer }[], dev: { endpoint: string; ecdh: ReturnType<typeof createECDH>; auth: string }) =>
    calls.filter((c) => c.url === dev.endpoint).map((c) => JSON.parse(decryptAsBrowser(c.body, dev.ecdh.getPrivateKey(), dev.auth)));

  it("ciblage par événement, préférences et « seulement mes dossiers »", async () => {
    const { db, svc, calls } = setup();
    const admin = await device(svc, ADMIN, "admin");
    const agent = await device(svc, AGENT, "agent");
    const agent2 = await device(svc, AGENT2, "agent2");
    const compta = await device(svc, COMPTA, "compta");
    await svc.savePrefs(AGENT, { prefs: [{ event: "reservation_cancelled", enabled: true, scope: "mine" }] });
    await svc.savePrefs(ADMIN, { prefs: [{ event: "reservation_cancelled", enabled: false }] });

    await svc.notifyStaff("reservation_cancelled", { reservationId: "r1", assignedTo: "agent2", packageTitle: "Égypte", pax: 3, ref: "FMT-1", actorId: "client" });
    expect(calls.map((c) => c.url).sort()).toEqual([agent2.endpoint, compta.endpoint].sort());
    const [msg] = received(calls, agent2);
    expect(msg).toMatchObject({ title: "Réservation annulée par le client", body: "Égypte · 3 voyageurs · dossier FMT-1", url: "/dashboard/reservations?open=r1", icon: "/pwa/icon-192.png" });
    expect(msg.ping).toMatchObject({ u: "https://api.followmetravel.ma/v1/push/clicks", m: db.messages[0].id });
    expect(db.messages[0]).toMatchObject({ kind: "event", event: "reservation_cancelled", recipients: 2, sent_count: 2, status: "sent" });

    // Dossier assigné à l'agent : il le reçoit malgré « mes dossiers ».
    calls.length = 0;
    await svc.notifyStaff("reservation_cancelled", { reservationId: "r2", assignedTo: "agent" });
    expect(calls.map((c) => c.url).sort()).toEqual([agent.endpoint, agent2.endpoint, compta.endpoint].sort());

    // Paiement (défaut : admin et comptable), sans l'auteur.
    calls.length = 0;
    await svc.notifyStaff("payment_recorded", { reservationId: "r3", actorId: "compta" });
    expect(calls.map((c) => c.url)).toEqual([admin.endpoint]);
  });

  it("dédoublonnage : un même événement n'est notifié qu'une fois", async () => {
    const { svc, calls } = setup();
    await device(svc, ADMIN, "admin");
    await svc.notifyStaff("reservation_new", { reservationId: "r1", dedupeKey: "reservation:r1" });
    await svc.notifyStaff("reservation_new", { reservationId: "r1", dedupeKey: "reservation:r1" });
    expect(calls).toHaveLength(1);
  });

  it("récapitulatif : plusieurs échéances en retard → une notification par membre", async () => {
    const { db, svc, calls } = setup();
    const admin = await device(svc, ADMIN, "admin");
    await svc.notifyStaffMany("installment_overdue", [
      { reservationId: "a", daysLate: 2, dedupeKey: "o:a" },
      { reservationId: "b", daysLate: 5, dedupeKey: "o:b" },
    ]);
    expect(calls).toHaveLength(1);
    expect(received(calls, admin)[0]).toMatchObject({ title: "2 échéances en retard", url: "/dashboard/echeancier" });
    expect(db.messages.filter((m) => m.status === "sent")).toHaveLength(3);
  });

  it("404 et 410 : abonnement supprimé ; échecs répétés : retiré au-delà du seuil", async () => {
    const { db, svc } = setup({
      "https://push.example.com/expired": [410],
      "https://push.example.com/unknown": [404],
      "https://push.example.com/broken": [400],
    });
    await device(svc, ADMIN, "expired");
    await device(svc, AGENT, "unknown");
    await device(svc, COMPTA, "broken");
    await device(svc, AGENT2, "fine");
    await svc.notifyStaff("reservation_new", { reservationId: "r1" });
    expect(db.subs.map((s) => s.endpoint).sort()).toEqual(["https://push.example.com/broken", "https://push.example.com/fine"]);
    expect(db.subs.find((s) => s.endpoint.endsWith("broken"))).toMatchObject({ failure_count: 1, last_error: expect.stringContaining("400") });
    expect(db.subs.find((s) => s.endpoint.endsWith("fine"))!.last_success_at).not.toBeNull();
    for (let i = 1; i < MAX_CONSECUTIVE_FAILURES; i++) await svc.notifyStaff("reservation_new", { reservationId: `r${i + 1}` });
    expect(db.subs.map((s) => s.endpoint)).toEqual(["https://push.example.com/fine"]);
  });

  it("nouveaux essais sur 429 / 5xx avant de compter un échec", async () => {
    const { db, svc, calls } = setup({ "https://push.example.com/admin": [429, 502, 201] });
    await device(svc, ADMIN, "admin");
    await svc.notifyStaff("reservation_new", { reservationId: "r1" });
    expect(calls).toHaveLength(3);
    expect(db.subs[0].failure_count).toBe(0);
    expect(db.messages[0]).toMatchObject({ sent_count: 1, failed_count: 0 });
  });

  it("ne lève jamais : base en panne → journalisé, l'appelant continue", async () => {
    const { db, svc } = setup();
    db.query.mockRejectedValue(new Error("connexion perdue"));
    await expect(svc.notifyStaff("reservation_new", { reservationId: "r1" })).resolves.toBeUndefined();
  });

  it("test à soi-même, et clic compté une fois avec un jeton valide", async () => {
    const { db, svc, calls } = setup();
    await expect(svc.sendTest(AGENT)).rejects.toSatisfy((e) => status(e) === 400);
    const dev = await device(svc, AGENT, "phone");
    expect(await svc.sendTest(AGENT)).toEqual({ devices: 1, sent: 1, failed: 0, removed: 0 });
    const { ping } = received(calls, dev)[0];
    await svc.recordClick({ m: ping.m, s: ping.s, t: "faux-jeton-0000000000" });
    expect(db.messages[0].clicked_count).toBe(0);
    await svc.recordClick({ m: ping.m, s: ping.s, t: ping.t });
    await svc.recordClick({ m: ping.m, s: ping.s, t: ping.t });
    expect(db.messages[0].clicked_count).toBe(1);
  });

  it("événements Réseaux (branchés dans api/src/social) : publication en échec", async () => {
    const { svc, calls } = setup();
    const admin = await device(svc, ADMIN, "admin");
    await svc.notifyStaff("social_publish_failed", { postId: "p1", postTitle: "Promo Omra", network: "instagram" });
    expect(received(calls, admin)[0]).toMatchObject({ title: "Publication en échec", body: "Promo Omra · instagram", url: "/dashboard/reseaux" });
  });

  it("chaque type d'événement a un texte et un lien vers le dashboard", () => {
    for (const def of STAFF_EVENTS) {
      const n = buildStaffNotification(def.key as StaffEvent, {});
      expect(n.title.length).toBeGreaterThan(3);
      expect(n.url).toMatch(/^\/dashboard\//);
    }
  });
});

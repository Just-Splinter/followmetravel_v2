// Service worker public/sw.js, exécuté tel quel dans un bac à sable node:vm
// (self, clients, registration et fetch simulés).
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { describe, expect, it, vi } from "vitest";

const SOURCE = readFileSync(fileURLToPath(new URL("../../public/sw.js", import.meta.url)), "utf8");
const ORIGIN = "https://www.followmetravel.ma";

function loadWorker({ clientsList = [], api = "https://api.followmetravel.ma" } = {}) {
  const listeners = {};
  const fetch = vi.fn(async (url) => ({ json: async () => ({ publicKey: "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4" }), url }));
  const fresh = { toJSON: () => ({ endpoint: "https://push.example.com/new", keys: { p256dh: "p", auth: "a" } }) };
  const self = {
    location: { href: `${ORIGIN}/sw.js?api=${encodeURIComponent(api)}`, origin: ORIGIN },
    addEventListener: (type, fn) => (listeners[type] = fn),
    skipWaiting: vi.fn(),
    registration: {
      showNotification: vi.fn(async () => {}),
      pushManager: { subscribe: vi.fn(async () => fresh) },
    },
    clients: {
      claim: vi.fn(async () => {}),
      matchAll: vi.fn(async () => clientsList),
      openWindow: vi.fn(async () => null),
    },
  };
  vm.runInNewContext(SOURCE, { self, URL, fetch, atob, Uint8Array, Promise, JSON, Date, Array, String, console });
  /** Déclenche un événement et attend ses promesses (waitUntil). */
  const fire = async (type, event) => {
    const waits = [];
    listeners[type]({ ...event, waitUntil: (p) => waits.push(p) });
    await Promise.all(waits);
  };
  return { self, fetch, fire, lib: self.fmtPush };
}

describe("fonctions du service worker", () => {
  const { lib } = loadWorker();

  it("contenu push → notification (icône, badge, lien du site, regroupement)", () => {
    const n = lib.parsePush({ title: "Nouvelle réservation", body: "Thaïlande · 2 voyageurs", url: "/dashboard/reservations?open=r1", tag: "reservation_new:r1", ts: 5 }, ORIGIN);
    expect(n.title).toBe("Nouvelle réservation");
    expect(n.options).toMatchObject({
      body: "Thaïlande · 2 voyageurs",
      icon: "/logo-256.png",
      badge: "/pwa/badge-96.png",
      tag: "reservation_new:r1",
      renotify: true,
      timestamp: 5,
      data: { url: `${ORIGIN}/dashboard/reservations?open=r1`, ping: null },
    });
    expect(lib.parsePush("texte brut", ORIGIN)).toMatchObject({ title: "Follow Me Travel", options: { body: "texte brut" } });
    expect(lib.parsePush(null, ORIGIN).title).toBe("Follow Me Travel");
  });

  it("jamais de lien vers un autre site", () => {
    expect(lib.safeUrl("https://pirate.example/x", ORIGIN)).toBe(`${ORIGIN}/`);
    expect(lib.safeUrl("javascript:alert(1)", ORIGIN)).toBe(`${ORIGIN}/`);
    expect(lib.safeUrl("/dashboard", ORIGIN)).toBe(`${ORIGIN}/dashboard`);
    const n = lib.parsePush({ actions: [{ action: "open", title: "Ouvrir", url: "https://pirate.example" }] }, ORIGIN);
    expect(n.options.data.actions.open).toBe(`${ORIGIN}/`);
  });

  it("onglet à réutiliser : même URL, sinon le dashboard, sinon le site", () => {
    const url = `${ORIGIN}/dashboard/reservations?open=r1`;
    const site = { url: `${ORIGIN}/omra` };
    const dash = { url: `${ORIGIN}/dashboard/home` };
    const same = { url };
    const other = { url: "https://autre.example/dashboard" };
    expect(lib.pickClient([other, site, dash, same], url, ORIGIN)).toBe(same);
    expect(lib.pickClient([other, site, dash], url, ORIGIN)).toBe(dash);
    expect(lib.pickClient([other, site], url, ORIGIN)).toBe(site);
    expect(lib.pickClient([other], url, ORIGIN)).toBeNull();
  });

  it("ping de clic : API en https uniquement, sans cookie", () => {
    const r = lib.clickRequest({ u: "https://api.followmetravel.ma/v1/push/clicks", m: "m1", s: "s1", t: "tok" }, "");
    expect(r.init).toMatchObject({ method: "POST", credentials: "omit", keepalive: true });
    expect(JSON.parse(r.init.body)).toEqual({ m: "m1", s: "s1", t: "tok", a: "" });
    expect(r.init.headers["X-Fmt-Client"]).toBe("sw");
    expect(lib.clickRequest({ u: "http://evil.example/x" })).toBeNull();
    expect(lib.clickRequest(null)).toBeNull();
    expect(lib.apiBase({ href: `${ORIGIN}/sw.js?api=https%3A%2F%2Fapi.followmetravel.ma%2F` })).toBe("https://api.followmetravel.ma");
    expect(lib.apiBase({ href: `${ORIGIN}/sw.js` })).toBe("");
  });
});

describe("événements du service worker", () => {
  it("push : affiche toujours une notification", async () => {
    const { self, fire } = loadWorker();
    await fire("push", { data: { json: () => ({ title: "Paiement enregistré", body: "Turquie", url: "/dashboard/reservations?open=r2" }) } });
    expect(self.registration.showNotification).toHaveBeenCalledWith("Paiement enregistré", expect.objectContaining({ body: "Turquie" }));
    await fire("push", { data: null });
    expect(self.registration.showNotification).toHaveBeenLastCalledWith("Follow Me Travel", expect.any(Object));
  });

  it("clic : ping vers l'API, onglet du dashboard réutilisé et dirigé vers le dossier", async () => {
    const navigate = vi.fn(async () => null);
    const tab = { url: `${ORIGIN}/dashboard/home`, focus: vi.fn(async () => tab), navigate };
    const { self, fetch, fire } = loadWorker({ clientsList: [tab] });
    const close = vi.fn();
    const data = { url: `${ORIGIN}/dashboard/reservations?open=r1`, ping: { u: "https://api.followmetravel.ma/v1/push/clicks", m: "m1", s: "s1", t: "t" } };
    await fire("notificationclick", { notification: { data, close }, action: "" });
    expect(close).toHaveBeenCalled();
    expect(fetch).toHaveBeenCalledWith("https://api.followmetravel.ma/v1/push/clicks", expect.objectContaining({ method: "POST" }));
    expect(tab.focus).toHaveBeenCalled();
    expect(navigate).toHaveBeenCalledWith(`${ORIGIN}/dashboard/reservations?open=r1`);
    expect(self.clients.openWindow).not.toHaveBeenCalled();
  });

  it("clic sans onglet ouvert : nouvelle fenêtre", async () => {
    const { self, fire } = loadWorker();
    await fire("notificationclick", { notification: { data: { url: `${ORIGIN}/dashboard/clients` }, close: () => {} } });
    expect(self.clients.openWindow).toHaveBeenCalledWith(`${ORIGIN}/dashboard/clients`);
  });

  it("abonnement renouvelé : réabonnement avec la même clé, puis l'API est prévenue", async () => {
    const { self, fetch, fire } = loadWorker();
    const key = new Uint8Array([4, 1, 2]);
    const oldSubscription = { options: { applicationServerKey: key }, toJSON: () => ({ endpoint: "https://push.example.com/old", keys: { auth: "secret-auth", p256dh: "p" } }) };
    await fire("pushsubscriptionchange", { oldSubscription, newSubscription: null });
    expect(self.registration.pushManager.subscribe).toHaveBeenCalledWith({ userVisibleOnly: true, applicationServerKey: key });
    const [url, init] = fetch.mock.calls.at(-1);
    expect(url).toBe("https://api.followmetravel.ma/v1/push/subscriptions/renew");
    expect(JSON.parse(init.body)).toEqual({ oldEndpoint: "https://push.example.com/old", oldAuth: "secret-auth", subscription: { endpoint: "https://push.example.com/new", keys: { p256dh: "p", auth: "a" } } });
  });

  it("bouton « Se désabonner » d'une notification d'offres : ouvre la page de désinscription", async () => {
    const { self, fetch, fire } = loadWorker();
    const n = self.fmtPush.parsePush({ title: "Omra", url: "/omra?utm_source=push", actions: [{ action: "unsub", title: "Se désabonner", url: "/notifications?unsub=s1.tok" }], ping: { u: "https://api.followmetravel.ma/v1/push/clicks", m: "m", s: "s1", t: "t" } }, ORIGIN);
    expect(n.options.actions).toEqual([{ action: "unsub", title: "Se désabonner" }]);
    await fire("notificationclick", { notification: { data: n.options.data, close: () => {} }, action: "unsub" });
    expect(self.clients.openWindow).toHaveBeenCalledWith(`${ORIGIN}/notifications?unsub=s1.tok`);
    expect(JSON.parse(fetch.mock.calls.at(-1)[1].body).a).toBe("unsub");
  });

  it("pas de gestionnaire fetch : aucune mise en cache du site", () => {
    expect(SOURCE).not.toMatch(/addEventListener\(\s*["']fetch["']/);
    expect(SOURCE).not.toMatch(/caches\./);
  });
});

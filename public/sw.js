/* Service worker de Asfari Voyage : notifications push uniquement.
 *
 * Aucune mise en cache : pas de gestionnaire « fetch », le site est toujours
 * servi par le réseau (et public/stale-asset.js garde son rôle pour les
 * onglets restés sur une ancienne version). L'installation de l'application
 * (PWA, écran d'accueil) ne demande que le manifeste et ce service worker.
 *
 * Servi par public/.htaccess avec « Cache-Control: no-cache » : une nouvelle
 * version est prise au prochain chargement. URL d'enregistrement :
 * /sw.js?api=<URL de l'API> (src/services/push.js).
 *
 * Fonctions pures exposées sur self.fmtPush pour les tests
 * (src/services/sw.test.js, exécuté dans un bac à sable node:vm).
 */
"use strict";

var DEFAULT_ICON = "/pwa/icon-192.png"; // carré (le logo Asfari est large)
var DEFAULT_BADGE = "/pwa/badge-96.png";

/** URL de l'API, passée à l'enregistrement (?api=…). */
function apiBase(location) {
  try {
    var api = new URL(location.href).searchParams.get("api") || "";
    return /^https?:\/\//.test(api) ? api.replace(/\/+$/, "") : "";
  } catch {
    return "";
  }
}

/** Contenu du message push → titre et options de showNotification. */
function parsePush(raw, origin) {
  var data = null;
  if (raw && typeof raw === "object") data = raw;
  else if (typeof raw === "string" && raw) {
    try {
      data = JSON.parse(raw);
    } catch {
      data = { body: raw };
    }
  }
  data = data || {};
  var title = typeof data.title === "string" && data.title ? data.title.slice(0, 120) : "Asfari Voyage";
  var options = {
    body: typeof data.body === "string" ? data.body.slice(0, 300) : "",
    icon: data.icon || DEFAULT_ICON,
    badge: data.badge || DEFAULT_BADGE,
    lang: data.lang || "fr",
    dir: data.lang === "ar" ? "rtl" : "auto",
    timestamp: typeof data.ts === "number" ? data.ts : Date.now(),
    data: { url: safeUrl(data.url, origin), ping: data.ping || null },
  };
  if (data.image) options.image = data.image;
  if (data.tag) {
    options.tag = String(data.tag).slice(0, 64);
    options.renotify = true;
  }
  if (data.requireInteraction) options.requireInteraction = true;
  if (Array.isArray(data.actions)) {
    options.actions = data.actions.slice(0, 2).map(function (a) {
      return { action: String(a.action || "").slice(0, 32), title: String(a.title || "").slice(0, 40) };
    });
    options.data.actions = {};
    data.actions.slice(0, 2).forEach(function (a) {
      options.data.actions[String(a.action || "").slice(0, 32)] = safeUrl(a.url, origin);
    });
  }
  return { title: title, options: options };
}

/** Lien de la notification : chemin du site seulement (jamais un autre domaine). */
function safeUrl(url, origin) {
  if (typeof url !== "string" || !url) return origin + "/";
  try {
    var u = new URL(url, origin);
    return u.origin === origin ? u.href : origin + "/";
  } catch {
    return origin + "/";
  }
}

/** Onglet à réutiliser : même URL, sinon un onglet du dashboard, sinon un onglet du site. */
function pickClient(list, url, origin) {
  var same = null;
  var dashboard = null;
  var any = null;
  for (var i = 0; i < list.length; i++) {
    var c = list[i];
    if (!c || typeof c.url !== "string" || c.url.indexOf(origin) !== 0) continue;
    if (c.url === url) same = same || c;
    else if (c.url.indexOf(origin + "/dashboard") === 0) dashboard = dashboard || c;
    else any = any || c;
  }
  return same || dashboard || any;
}

/** Ping de clic vers l'API (compté une fois par appareil, jeton signé par l'API). */
function clickRequest(ping, action) {
  if (!ping || typeof ping.u !== "string" || !/^https:\/\/|^http:\/\/localhost/.test(ping.u)) return null;
  return {
    url: ping.u,
    init: {
      method: "POST",
      mode: "cors",
      credentials: "omit",
      keepalive: true,
      headers: { "Content-Type": "application/json", "X-Fmt-Client": "sw" },
      body: JSON.stringify({ m: ping.m, s: ping.s, t: ping.t, a: action || "" }),
    },
  };
}

/** Clé publique VAPID (base64url) → octets, pour pushManager.subscribe. */
function keyBytes(base64url) {
  var b64 = String(base64url).replace(/-/g, "+").replace(/_/g, "/");
  while (b64.length % 4) b64 += "=";
  var raw = atob(b64);
  var out = new Uint8Array(raw.length);
  for (var i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

self.fmtPush = { apiBase: apiBase, parsePush: parsePush, safeUrl: safeUrl, pickClient: pickClient, clickRequest: clickRequest, keyBytes: keyBytes };

self.addEventListener("install", function () {
  self.skipWaiting();
});

self.addEventListener("activate", function (event) {
  event.waitUntil(self.clients.claim());
});

self.addEventListener("push", function (event) {
  var raw = null;
  if (event.data) {
    try {
      raw = event.data.json();
    } catch {
      raw = event.data.text();
    }
  }
  var n = parsePush(raw, self.location.origin);
  // Toujours une notification visible (exigé par Safari et Chrome).
  event.waitUntil(self.registration.showNotification(n.title, n.options));
});

self.addEventListener("notificationclick", function (event) {
  var data = (event.notification && event.notification.data) || {};
  var origin = self.location.origin;
  var url = (event.action && data.actions && data.actions[event.action]) || data.url || origin + "/";
  event.notification.close();
  var ping = clickRequest(data.ping, event.action);
  event.waitUntil(
    Promise.all([
      ping ? fetch(ping.url, ping.init).catch(function () {}) : null,
      self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(function (list) {
        var client = pickClient(list, url, origin);
        if (client) {
          var focused = client.focus ? client.focus() : Promise.resolve(client);
          if (client.url === url || !client.navigate) return focused;
          return Promise.resolve(focused).then(function (c) {
            return (c || client).navigate(url).catch(function () {
              return self.clients.openWindow(url);
            });
          });
        }
        return self.clients.openWindow(url);
      }),
    ]),
  );
});

/* Abonnement renouvelé par le navigateur : on se réabonne avec la même clé
 * et on prévient l'API (l'ancien secret « auth » prouve que c'est bien nous). */
self.addEventListener("pushsubscriptionchange", function (event) {
  var api = apiBase(self.location);
  var old = event.oldSubscription || null;
  var oldJson = old && old.toJSON ? old.toJSON() : null;
  event.waitUntil(
    Promise.resolve(event.newSubscription || null)
      .then(function (fresh) {
        if (fresh) return fresh;
        var key = old && old.options && old.options.applicationServerKey;
        var getKey = key
          ? Promise.resolve(key)
          : api
            ? fetch(api + "/v1/push/public-key", { credentials: "omit" })
                .then(function (r) { return r.json(); })
                .then(function (j) { return keyBytes(j.publicKey); })
            : Promise.reject(new Error("api inconnue"));
        return getKey.then(function (applicationServerKey) {
          return self.registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: applicationServerKey });
        });
      })
      .then(function (fresh) {
        if (!api || !oldJson || !oldJson.keys) return null;
        return fetch(api + "/v1/push/subscriptions/renew", {
          method: "POST",
          mode: "cors",
          credentials: "omit",
          headers: { "Content-Type": "application/json", "X-Fmt-Client": "sw" },
          body: JSON.stringify({ oldEndpoint: oldJson.endpoint, oldAuth: oldJson.keys.auth, subscription: fresh.toJSON() }),
        });
      })
      .catch(function () {
        // Le dashboard réenregistre l'abonnement à la prochaine ouverture.
      }),
  );
});

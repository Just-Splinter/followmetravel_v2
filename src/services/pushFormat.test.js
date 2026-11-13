import { describe, expect, it } from "vitest";
import { browserOf, groupPrefs, iosVersion, isIOS, keyToBytes, prefPatch, pushEnvironment, pushErrorText, relativeTime, sameKey, unblockSteps } from "./pushFormat";
import { pushSetupItems } from "./pushSetup";

const IPHONE_17 = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1";
const IPHONE_15 = "Mozilla/5.0 (iPhone; CPU iPhone OS 15_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/15.7 Mobile/15E148 Safari/604.1";
const IPAD_MAC = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Safari/605.1.15";
const ANDROID = "Mozilla/5.0 (Linux; Android 14; SM-S918B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36";
const full = { secure: true, hasServiceWorker: true, hasPushManager: true, hasNotification: true };

describe("état des notifications sur l'appareil", () => {
  it("Android / ordinateur : selon l'autorisation du navigateur", () => {
    expect(pushEnvironment({ ...full, ua: ANDROID, permission: "default" })).toBe("default");
    expect(pushEnvironment({ ...full, ua: ANDROID, permission: "granted" })).toBe("granted");
    expect(pushEnvironment({ ...full, ua: ANDROID, permission: "denied" })).toBe("denied");
    expect(pushEnvironment({ ...full, hasPushManager: false, ua: ANDROID })).toBe("unsupported");
    expect(pushEnvironment({ ...full, secure: false, ua: ANDROID })).toBe("unsupported");
  });

  it("iPhone : ajout à l'écran d'accueil d'abord (iOS 16.4+), puis comme ailleurs", () => {
    expect(iosVersion(IPHONE_17)).toBeCloseTo(17.04);
    expect(pushEnvironment({ ua: IPHONE_17, standalone: false })).toBe("ios-install");
    expect(pushEnvironment({ ...full, ua: IPHONE_17, standalone: true, permission: "default" })).toBe("default");
    expect(pushEnvironment({ ...full, ua: IPHONE_15, standalone: true })).toBe("ios-old");
    expect(isIOS(IPAD_MAC, 5)).toBe(true);
    expect(isIOS(IPAD_MAC, 0)).toBe(false);
    expect(pushEnvironment({ ...full, ua: IPAD_MAC, maxTouchPoints: 5, standalone: false })).toBe("ios-install");
  });

  it("aide « bloqué » adaptée au navigateur", () => {
    expect(browserOf(ANDROID)).toBe("chrome-android");
    expect(browserOf(IPHONE_17)).toBe("ios");
    expect(unblockSteps("chrome-android").join(" ")).toContain("Autorisations");
    expect(unblockSteps("ios").join(" ")).toContain("Réglages → Notifications");
    expect(unblockSteps("inconnu").length).toBeGreaterThan(1);
  });
});

describe("clés et préférences", () => {
  it("clé VAPID base64url → octets, comparaison avec la clé d'un abonnement", () => {
    const key = "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4";
    const bytes = keyToBytes(key);
    expect(bytes).toHaveLength(65);
    expect(bytes[0]).toBe(4);
    expect(sameKey(bytes.buffer, key)).toBe(true);
    expect(sameKey(new Uint8Array(65).buffer, key)).toBe(false);
    expect(sameKey(null, key)).toBe(false);
  });

  it("groupes dans l'ordre, corps de PUT /prefs", () => {
    const events = [
      { event: "social_post_pending", group: "Réseaux" },
      { event: "payment_recorded", group: "Paiements", enabled: true, scope: "all" },
      { event: "reservation_new", group: "Réservations" },
      { event: "lead_new", group: "Clients" },
    ];
    expect(groupPrefs(events).map((g) => g.label)).toEqual(["Réservations", "Clients", "Paiements", "Réseaux"]);
    expect(prefPatch(events[1], { scope: "mine" })).toEqual({ prefs: [{ event: "payment_recorded", enabled: true, scope: "mine" }] });
    expect(prefPatch(events[1], { enabled: false })).toEqual({ prefs: [{ event: "payment_recorded", enabled: false, scope: "all" }] });
  });

  it("dates relatives et messages d'erreur", () => {
    const now = Date.parse("2026-11-13T12:00:00Z");
    expect(relativeTime("2026-11-13T11:59:30Z", now)).toBe("à l'instant");
    expect(relativeTime("2026-11-13T11:15:00Z", now)).toBe("il y a 45 min");
    expect(relativeTime("2026-11-12T10:00:00Z", now)).toBe("hier");
    expect(relativeTime("", now)).toBe("");
    expect(pushErrorText({ code: 404 })).toBe("Disponible après la mise à jour de l'API.");
    expect(pushErrorText({ name: "NotAllowedError" })).toContain("refusé");
  });
});

describe("carte « Mise en route »", () => {
  it("à faire sans appareil, à corriger si injoignable ou bloqué, rien sinon", () => {
    expect(pushSetupItems({ devices: null })).toEqual([]);
    expect(pushSetupItems({ devices: [] })[0]).toMatchObject({ key: "push", label: "Activer les notifications sur votre téléphone", to: "/dashboard/notifications", tone: "todo" });
    expect(pushSetupItems({ devices: [{ failing: true }] })[0].tone).toBe("warn");
    expect(pushSetupItems({ devices: [{ failing: false }], environment: "denied" })[0].tone).toBe("warn");
    expect(pushSetupItems({ devices: [{ failing: false }], environment: "granted" })).toEqual([]);
  });
});

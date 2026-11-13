// Notifications push du dashboard — fonctions pures (testées dans
// pushFormat.test.js) : état du navigateur, aide à l'activation, regroupement
// des préférences, libellés. Les appels réseau et navigateur sont dans push.js.

/** Version d'iOS / iPadOS (Safari et navigateurs iOS), ou null. */
export function iosVersion(ua = "") {
  const m = /(?:iPhone|iPad|iPod).*? OS (\d+)[_.](\d+)/.exec(ua);
  return m ? Number(m[1]) + Number(m[2]) / 100 : null;
}

/** iPhone / iPad (un iPad récent se présente comme un Mac tactile). */
export function isIOS(ua = "", maxTouchPoints = 0) {
  return /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && maxTouchPoints > 1);
}

/**
 * État des notifications sur cet appareil :
 *  - unsupported   : navigateur sans Web Push (ou page non sécurisée) ;
 *  - ios-old       : iOS < 16.4, pas de Web Push ;
 *  - ios-install   : iPhone / iPad dans Safari : il faut d'abord ajouter le site à l'écran d'accueil ;
 *  - denied        : bloqué par le navigateur (à réautoriser dans ses réglages) ;
 *  - default       : jamais demandé — « Activer sur cet appareil » ;
 *  - granted       : autorisé (abonné ou non : voir `subscribed`).
 * @param {{ secure?: boolean, hasServiceWorker?: boolean, hasPushManager?: boolean, hasNotification?: boolean, permission?: string, ua?: string, maxTouchPoints?: number, standalone?: boolean }} env
 */
export function pushEnvironment(env = {}) {
  const ua = env.ua || "";
  const ios = isIOS(ua, env.maxTouchPoints || 0);
  if (ios) {
    const v = iosVersion(ua);
    if (v !== null && v < 16.04) return "ios-old";
    if (!env.standalone) return "ios-install";
  }
  if (env.secure === false || !env.hasServiceWorker || !env.hasPushManager || !env.hasNotification) return "unsupported";
  if (env.permission === "denied") return "denied";
  if (env.permission === "granted") return "granted";
  return "default";
}

/** Navigateur pour l'aide « réautoriser » (bloqué). */
export function browserOf(ua = "") {
  if (/iPhone|iPad|iPod/.test(ua)) return "ios";
  if (/Edg\//.test(ua)) return "edge";
  if (/SamsungBrowser/.test(ua)) return "samsung";
  if (/Firefox\//.test(ua)) return "firefox";
  if (/Android/.test(ua) && /Chrome\//.test(ua)) return "chrome-android";
  if (/Chrome\//.test(ua)) return "chrome";
  if (/Safari\//.test(ua)) return "safari";
  return "other";
}

/** Étapes pour réautoriser les notifications, selon le navigateur. */
export function unblockSteps(browser) {
  switch (browser) {
    case "chrome-android":
      return [
        "Touchez l'icône à gauche de l'adresse du site (ou ⋮ → Infos sur le site).",
        "Ouvrez « Autorisations » puis « Notifications » et choisissez « Autoriser ».",
        "Revenez sur cette page et touchez « Activer sur cet appareil ».",
      ];
    case "chrome":
    case "edge":
      return [
        "Cliquez sur l'icône à gauche de l'adresse du site (réglages du site).",
        "Passez « Notifications » sur « Autoriser ».",
        "Rechargez la page puis cliquez sur « Activer sur cet appareil ».",
      ];
    case "samsung":
      return [
        "Menu ≡ → Paramètres → Sites et téléchargements → Notifications.",
        "Autorisez le site Follow Me Travel.",
        "Revenez sur cette page et touchez « Activer sur cet appareil ».",
      ];
    case "firefox":
      return [
        "Cliquez sur le cadenas à gauche de l'adresse.",
        "Retirez le blocage « Recevoir des notifications ».",
        "Rechargez la page puis cliquez sur « Activer sur cet appareil ».",
      ];
    case "ios":
      return [
        "Ouvrez Réglages → Notifications.",
        "Choisissez l'application Follow Me Travel (ajoutée à l'écran d'accueil) et activez « Autoriser les notifications ».",
        "Rouvrez l'application depuis l'écran d'accueil.",
      ];
    case "safari":
      return [
        "Safari → Réglages → Sites web → Notifications.",
        "Choisissez « Autoriser » pour le site Follow Me Travel.",
        "Rechargez la page puis cliquez sur « Activer sur cet appareil ».",
      ];
    default:
      return [
        "Ouvrez les réglages du site dans votre navigateur.",
        "Autorisez les notifications pour Follow Me Travel.",
        "Rechargez la page puis réessayez.",
      ];
  }
}

/** Étapes iPhone / iPad : ajouter le site à l'écran d'accueil (iOS 16.4 et plus). */
export const IOS_INSTALL_STEPS = [
  "Ouvrez ce site dans Safari.",
  "Touchez le bouton Partager (carré avec une flèche vers le haut).",
  "Choisissez « Sur l'écran d'accueil », puis « Ajouter ».",
  "Ouvrez Follow Me Travel depuis l'icône de l'écran d'accueil et connectez-vous.",
  "Revenez dans « Mes notifications » et touchez « Activer sur cet appareil ».",
];

/** Clé publique VAPID base64url → Uint8Array (applicationServerKey). */
export function keyToBytes(base64url) {
  const b64 = String(base64url || "").replace(/-/g, "+").replace(/_/g, "/");
  const padded = b64 + "=".repeat((4 - (b64.length % 4)) % 4);
  const raw = atob(padded);
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

/** La clé d'un abonnement existant (ArrayBuffer) est-elle la clé publique actuelle de l'API ? */
export function sameKey(buffer, base64url) {
  if (!buffer || !base64url) return false;
  const a = new Uint8Array(buffer);
  const b = keyToBytes(base64url);
  return a.length === b.length && a.every((v, i) => v === b[i]);
}

const GROUP_ORDER = ["Réservations", "Clients", "Paiements", "Réseaux"];

/** Préférences de l'API → groupes affichés, dans l'ordre. */
export function groupPrefs(events = []) {
  const groups = new Map();
  for (const e of events) {
    if (!groups.has(e.group)) groups.set(e.group, []);
    groups.get(e.group).push(e);
  }
  return [...groups.entries()]
    .sort(([a], [b]) => (GROUP_ORDER.indexOf(a) + 1 || 99) - (GROUP_ORDER.indexOf(b) + 1 || 99))
    .map(([label, items]) => ({ label, items }));
}

/** Préférence modifiée (interrupteur ou « seulement mes dossiers ») → corps de PUT /v1/push/prefs. */
export function prefPatch(event, change) {
  return { prefs: [{ event: event.event, enabled: change.enabled ?? event.enabled, scope: change.scope ?? event.scope }] };
}

/** « il y a 3 min », « hier », « le 12 nov. ». */
export function relativeTime(iso, now = Date.now()) {
  if (!iso) return "";
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return "";
  const s = Math.round((now - t) / 1000);
  if (s < 60) return "à l'instant";
  if (s < 3600) return `il y a ${Math.floor(s / 60)} min`;
  if (s < 86_400) return `il y a ${Math.floor(s / 3600)} h`;
  if (s < 2 * 86_400) return "hier";
  if (s < 7 * 86_400) return `il y a ${Math.floor(s / 86_400)} jours`;
  return `le ${new Date(t).toLocaleDateString("fr-FR", { day: "numeric", month: "short", year: "numeric" })}`;
}

/** Message d'erreur lisible pour une action push. */
export function pushErrorText(e, fallback = "Action impossible.") {
  if (e?.code === 404) return "Disponible après la mise à jour de l'API.";
  if (e?.code === 429) return "Trop de tentatives : patientez une minute.";
  if (e?.code === 403) return e?.message || "Action non autorisée.";
  if (e?.name === "NotAllowedError") return "Le navigateur a refusé l'autorisation.";
  if (e?.name === "AbortError") return "Le service de notifications du navigateur n'a pas répondu. Réessayez.";
  return e?.message || fallback;
}

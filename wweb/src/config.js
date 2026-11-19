// Configuration du worker (variables d'environnement). Le secret partagé est
// obligatoire : sans lui, le worker refuse de démarrer.
import { MIN_SECRET_LENGTH } from "./signing.js";

export const CHROME_ARGS = [
  // Conteneur sans privilèges : pas de bac à sable Chromium (utilisateur non root, racine en lecture seule).
  "--no-sandbox",
  "--disable-setuid-sandbox",
  "--no-zygote",
  // /dev/shm limité à 64 Mo dans un pod : mémoire partagée dans /tmp.
  "--disable-dev-shm-usage",
  "--disable-gpu",
  "--no-first-run",
  "--no-default-browser-check",
  "--disable-extensions",
  "--disable-default-apps",
  "--disable-sync",
  "--disable-background-networking",
  "--disable-component-update",
  "--disable-crash-reporter",
  "--disable-breakpad",
  "--mute-audio",
  "--renderer-process-limit=2",
  // Profil sur le volume de session : cache disque borné (32 Mo).
  "--disk-cache-size=33554432",
  "--js-flags=--max-old-space-size=384",
];

export function loadConfig(env = process.env) {
  const secret = String(env.WWEB_SHARED_SECRET ?? "").trim();
  if (secret.length < MIN_SECRET_LENGTH) throw new Error(`WWEB_SHARED_SECRET manquant ou trop court (${MIN_SECRET_LENGTH} caractères au moins).`);
  const inbound = String(env.API_INBOUND_URL ?? "").trim();
  if (!/^https?:\/\//.test(inbound)) throw new Error("API_INBOUND_URL manquant (ex. http://api:3000/v1/whatsapp/wweb/inbound).");
  return {
    port: Number(env.PORT || 3100),
    secret,
    inboundUrl: inbound,
    sessionDir: env.SESSION_DIR || "/data/session",
    clientId: (env.WWEB_CLIENT_ID || "agence").replace(/[^\w-]/g, "").slice(0, 40) || "agence",
    chromiumPath: env.CHROMIUM_PATH || "/usr/bin/chromium-browser",
    logLevel: env.LOG_LEVEL || "info",
    // Version de WhatsApp Web imposée (dépannage) ; vide : la version servie par WhatsApp.
    webVersion: String(env.WWEB_WEB_VERSION ?? "").trim(),
    qrMaxRetries: Number(env.WWEB_QR_MAX_RETRIES || 8),
    // Chargement de WhatsApp Web (page puis connexion) : 30 s par défaut dans whatsapp-web.js, trop court sur un nœud chargé.
    authTimeoutMs: Math.max(30_000, Number(env.WWEB_AUTH_TIMEOUT_MS || 120_000)),
  };
}

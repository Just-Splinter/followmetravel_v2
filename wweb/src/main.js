// Worker WhatsApp Web de followmetravel — point d'entrée.
//
// Un seul client whatsapp-web.js (numéro de l'agence, session LocalAuth sur
// le volume persistant), une API HTTP interne signée pour l'API NestJS, et
// les messages reçus / accusés renvoyés à l'API (POST signé).
// Voir docs/whatsapp-web.md.
import { rm } from "node:fs/promises";
import { join } from "node:path";
import QRCode from "qrcode";
import wweb from "whatsapp-web.js";
import { CHROME_ARGS, loadConfig } from "./config.js";
import { Forwarder } from "./forwarder.js";
import { createLogger } from "./log.js";
import { startServer } from "./server.js";
import { WaSession } from "./session.js";

const { Client, LocalAuth, MessageMedia } = wweb;
const cfg = loadConfig();
const log = createLogger({ level: cfg.logLevel });

const createClient = () =>
  new Client({
    authStrategy: new LocalAuth({ clientId: cfg.clientId, dataPath: cfg.sessionDir }),
    puppeteer: { headless: true, executablePath: cfg.chromiumPath, args: CHROME_ARGS, timeout: 120_000 },
    webVersionCache: cfg.webVersion
      ? { type: "remote", remotePath: "https://raw.githubusercontent.com/wppconnect-team/wa-version/main/html/{version}.html" }
      : { type: "none" },
    ...(cfg.webVersion ? { webVersion: cfg.webVersion } : {}),
    // QR code renouvelé quelques fois puis abandonné (navigateur fermé) : bouton « Redémarrer » du dashboard.
    qrMaxRetries: cfg.qrMaxRetries,
    authTimeoutMs: cfg.authTimeoutMs,
    takeoverOnConflict: false,
    deviceName: "Follow Me Travel",
    browserName: "Chrome",
  });

const forwarder = new Forwarder({ url: cfg.inboundUrl, secret: cfg.secret, log });
const session = new WaSession({
  createClient,
  toDataUrl: (qr) => QRCode.toDataURL(qr, { margin: 1, width: 288, errorCorrectionLevel: "M" }),
  forwarder,
  log,
  makeMedia: ({ mimetype, data, filename }) => new MessageMedia(mimetype, data, filename),
  clearSession: () => rm(join(cfg.sessionDir, `session-${cfg.clientId}`), { recursive: true, force: true }).catch(() => {}),
  clearLocks: () =>
    Promise.all(
      ["SingletonLock", "SingletonSocket", "SingletonCookie"].map((f) => rm(join(cfg.sessionDir, `session-${cfg.clientId}`, f), { force: true })),
    ),
});

const server = await startServer({ port: cfg.port, session, secret: cfg.secret, log });
log.info("worker WhatsApp Web démarré", { port: cfg.port });
void session.start();
const watchdog = setInterval(() => session.watchdog(), 30_000);
watchdog.unref();

let closing = false;
async function shutdown(signal) {
  if (closing) return;
  closing = true;
  log.info("arrêt demandé", { signal });
  clearInterval(watchdog);
  server.close();
  const hard = setTimeout(() => process.exit(1), 25_000);
  hard.unref();
  try {
    await session.stop();
  } finally {
    forwarder.stop();
    process.exit(0);
  }
}
process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("unhandledRejection", (e) => log.error("promesse rejetée non gérée", { error: e }));

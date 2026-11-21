// API HTTP interne du worker (Service ClusterIP, jamais exposée par un
// Ingress). Chaque requête, sauf /health, est signée (signing.js) ; une
// signature déjà vue dans les 5 dernières minutes est refusée (rejeu).
//
//   GET  /health   sonde Kubernetes (sans signature, sans donnée)
//   GET  /status   état, QR code (data URL + expiration), numéro connecté, dernière erreur
//   POST /send     { to, text, idempotencyKey, media? } → { id, timestamp }
//                  media = { data (base64), mimetype, filename } : PDF en document, image en photo
//   POST /logout   déconnecte l'appareil et efface la session
//   POST /restart  relance le navigateur (QR code si aucune session)
import { createServer } from "node:http";
import { HttpError } from "./session.js";
import { MAX_SKEW_MS, verify } from "./signing.js";

const MAX_BODY = 64 * 1024;
/** /send peut porter une pièce jointe (16 Mo en base64 ≈ 21,4 Mo). */
const MAX_SEND_BODY = 23 * 1024 * 1024;

function readBody(req, max = MAX_BODY) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", (c) => {
      size += c.length;
      if (size > max) {
        reject(new HttpError(413, "too_large", "Corps trop volumineux."));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

function send(res, status, body) {
  const json = JSON.stringify(body);
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "Content-Length": Buffer.byteLength(json) });
  res.end(json);
}

/** Signatures déjà utilisées (rejeu) : gardées le temps de la tolérance d'horloge. */
export class ReplayGuard {
  constructor(now = () => Date.now()) {
    this.now = now;
    this.seen = new Map();
  }
  fresh(sig) {
    const t = this.now();
    for (const [k, exp] of this.seen) if (exp < t) this.seen.delete(k);
    if (this.seen.has(sig)) return false;
    this.seen.set(sig, t + 2 * MAX_SKEW_MS);
    return true;
  }
}

export function createHandler({ session, secret, log, now = () => Date.now() }) {
  const replay = new ReplayGuard(now);
  return async (req, res) => {
    const url = new URL(req.url ?? "/", "http://worker");
    const path = url.pathname;
    const method = req.method ?? "GET";
    try {
      if (method === "GET" && path === "/health") {
        const s = session.status();
        return send(res, 200, { ok: true, state: s.state, phase: s.phase });
      }
      const routes = { "GET /status": true, "POST /send": true, "POST /logout": true, "POST /restart": true };
      if (!routes[`${method} ${path}`]) throw new HttpError(404, "not_found", "Route inconnue.");
      const body = method === "POST" ? await readBody(req, path === "/send" ? MAX_SEND_BODY : MAX_BODY) : "";
      const v = verify(secret, req.headers, method, path, body, now());
      if (!v.ok) {
        log?.warn("requête refusée (signature)", { reason: v.reason, path });
        throw new HttpError(401, "unauthorized", "Signature invalide.");
      }
      if (!replay.fresh(v.signature)) throw new HttpError(401, "replay", "Requête déjà reçue.");

      if (path === "/status") return send(res, 200, session.status());
      if (path === "/send") {
        let json;
        try {
          json = JSON.parse(body || "{}");
        } catch {
          throw new HttpError(400, "bad_json", "JSON invalide.");
        }
        const out = await session.send(json);
        log?.info("message envoyé", { id: out.id, duplicate: !!out.duplicate });
        return send(res, 200, out);
      }
      if (path === "/logout") {
        await session.logout();
        log?.info("déconnexion demandée par l'API");
        return send(res, 200, { ok: true });
      }
      // /restart : réponse immédiate, le navigateur démarre en arrière-plan.
      void session.restart();
      log?.info("redémarrage demandé par l'API");
      return send(res, 202, { ok: true });
    } catch (e) {
      const status = e instanceof HttpError ? e.status : 500;
      if (status >= 500) log?.error("erreur interne", { error: e, path });
      return send(res, status, { error: e instanceof HttpError ? e.code : "internal", message: e instanceof HttpError ? e.message : "Erreur interne du worker." });
    }
  };
}

export function startServer({ port, host = "0.0.0.0", ...deps }) {
  const server = createServer(createHandler(deps));
  server.requestTimeout = 90_000;
  server.headersTimeout = 10_000;
  return new Promise((resolve) => server.listen(port, host, () => resolve(server)));
}

// Session WhatsApp Web unique (numéro de l'agence) : cycle de vie du client
// whatsapp-web.js, QR code, reconnexion avec attente croissante, envois
// idempotents, événements transmis à l'API.
//
// Le client est fabriqué par `createClient()` (main.js : vrai Client ;
// tests : faux client), ce qui garde cette logique testable sans navigateur.
import { isForwardable, jidToLid, jidToPhone, chatKind, toAckEvent, toInboundEvent, toOutgoingEvent } from "./inbound.js";

export class HttpError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

/** Attente avant la reconnexion n° `attempt` : 5 s, 10 s, 20 s… 5 min au plus, ±20 %. */
export function backoffMs(attempt, rand = Math.random) {
  const base = Math.min(300_000, 5_000 * 2 ** Math.max(0, attempt));
  return Math.round(base * (0.8 + 0.4 * rand()));
}

/** Frappe simulée avant un envoi (comportement humain) : 0,8 s + 25 ms par caractère, 4 s au plus. */
export const typingMs = (len) => Math.min(4000, 800 + 25 * Math.max(0, len));

const TO = /^(\d{8,15}|lid:\d{5,25})$/;

/** Fichiers acceptés en pièce jointe : PDF (envoyé comme document) et images (envoyées comme photo). */
export const MEDIA_TYPES = new Set(["application/pdf", "image/jpeg", "image/png", "image/webp"]);
/** Taille maximale d'une pièce jointe (octets, avant base64) : limite des photos WhatsApp. */
export const MAX_MEDIA_BYTES = 16 * 1024 * 1024;

export function validateSend(body) {
  const to = String(body?.to ?? "").replace(/^\+/, "");
  const text = typeof body?.text === "string" ? body.text.trim() : "";
  const key = typeof body?.idempotencyKey === "string" ? body.idempotencyKey.trim() : "";
  if (!TO.test(to)) throw new HttpError(400, "bad_recipient", "Destinataire invalide (numéro international, chiffres seuls).");
  const media = body?.media == null ? null : validateMedia(body.media);
  if ((!text && !media) || text.length > 4096) throw new HttpError(400, "bad_text", "Texte vide ou trop long (4 096 caractères au plus).");
  if (!/^[\w:.-]{8,200}$/.test(key)) throw new HttpError(400, "bad_key", "Clé d'idempotence invalide.");
  return { to, text, key, media };
}

/** Pièce jointe { data (base64), mimetype, filename } : type autorisé, taille bornée, nom de fichier nettoyé. */
export function validateMedia(m) {
  const mimetype = String(m?.mimetype ?? "").toLowerCase();
  const data = typeof m?.data === "string" ? m.data.replace(/\s+/g, "") : "";
  if (!MEDIA_TYPES.has(mimetype)) throw new HttpError(400, "bad_media", "Pièce jointe refusée (PDF, JPEG, PNG ou WebP).");
  if (!data || !/^[A-Za-z0-9+/]+={0,2}$/.test(data)) throw new HttpError(400, "bad_media", "Pièce jointe vide ou mal encodée (base64).");
  if (Math.floor((data.length * 3) / 4) > MAX_MEDIA_BYTES) throw new HttpError(413, "media_too_large", "Pièce jointe trop lourde (16 Mo au plus).");
  const ext = mimetype === "application/pdf" ? "pdf" : mimetype.slice(6).replace("jpeg", "jpg");
  const base = String(m?.filename ?? "").replace(/[\\/:*?"<>|\u0000-\u001f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 120);
  const filename = base ? (base.toLowerCase().endsWith(`.${ext}`) ? base : `${base}.${ext}`) : `document.${ext}`;
  return { mimetype, data, filename };
}

/** Résultats d'envoi gardés 24 h par clé d'idempotence (un renvoi de l'API ne double pas le message). */
export class IdempotencyCache {
  constructor({ ttlMs = 24 * 3_600_000, max = 5000, now = () => Date.now() } = {}) {
    Object.assign(this, { ttlMs, max, now, done: new Map(), pending: new Map() });
  }
  get(key) {
    const hit = this.done.get(key);
    if (!hit) return null;
    if (this.now() - hit.at > this.ttlMs) {
      this.done.delete(key);
      return null;
    }
    return hit.value;
  }
  set(key, value) {
    this.done.set(key, { value, at: this.now() });
    while (this.done.size > this.max) this.done.delete(this.done.keys().next().value);
  }
  inflight(key) {
    return this.pending.get(key) ?? null;
  }
  track(key, promise) {
    this.pending.set(key, promise);
    promise.finally(() => this.pending.delete(key)).catch(() => {});
  }
}

class BoundedSet {
  constructor(max) {
    this.max = max;
    this.set = new Set();
  }
  add(v) {
    this.set.add(v);
    while (this.set.size > this.max) this.set.delete(this.set.values().next().value);
  }
  has(v) {
    return this.set.has(v);
  }
}

const LOGOUT_REASONS = new Set(["LOGOUT", "UNPAIRED", "UNPAIRED_IDLE"]);
const BANNED_REASONS = new Set(["TOS_BLOCK", "SMB_TOS_BLOCK"]);
const STUCK_MS = 4 * 60_000;
/** WhatsApp Web affiche le premier QR code 60 s, les suivants 20 s. */
const FIRST_QR_MS = 60_000;
/** QR expiré sans renouvellement (WhatsApp affiche alors « Recharger le QR code ») : délai de grâce. */
const QR_STALE_MS = 30_000;

export class WaSession {
  constructor({
    createClient, toDataUrl, forwarder, log, clearSession = async () => {}, clearLocks = async () => {}, now = () => Date.now(), timers = { setTimeout, clearTimeout },
    sleep = (ms) => new Promise((r) => setTimeout(r, ms)), qrTtlMs = 20_000, outgoingDelayMs = 3000, typing = typingMs,
    makeMedia = (m) => ({ ...m }),
  }) {
    Object.assign(this, { createClient, toDataUrl, forwarder, log, clearSession, clearLocks, now, timers, sleep, qrTtlMs, outgoingDelayMs, typing, makeMedia });
    this.client = null;
    this.generation = 0;
    this.reconnectAttempt = 0;
    this.reconnectTimer = null;
    this.stopping = false;
    this.chain = Promise.resolve();
    this.idem = new IdempotencyCache({ now });
    this.sentIds = new BoundedSet(2000);
    this.st = { state: "disconnected", phase: "starting", qr: null, me: null, lastError: null, lastActivityAt: null, since: now(), nextRetryAt: null, failures: 0 };
  }

  /** État public (GET /status) : QR code seulement tant qu'il est valable. */
  status() {
    const s = this.st;
    const qr = s.state === "qr" && s.qr && s.qr.expiresAt > this.now() ? { dataUrl: s.qr.dataUrl, expiresAt: new Date(s.qr.expiresAt).toISOString() } : null;
    return {
      state: s.state,
      phase: s.phase,
      qr,
      me: s.me,
      lastError: s.lastError,
      lastActivityAt: s.lastActivityAt ? new Date(s.lastActivityAt).toISOString() : null,
      since: new Date(s.since).toISOString(),
      nextRetryAt: s.nextRetryAt ? new Date(s.nextRetryAt).toISOString() : null,
      consecutiveFailures: s.failures,
    };
  }

  set(patch) {
    const changed = patch.state && patch.state !== this.st.state;
    Object.assign(this.st, patch, changed ? { since: this.now() } : {});
    if (changed || patch.phase) this.log?.info("état WhatsApp Web", { state: this.st.state, phase: this.st.phase });
  }

  notify(state, reason = null) {
    this.forwarder?.push({ event: "state", state, reason, timestamp: this.now() });
  }

  /** Une opération de cycle de vie à la fois (démarrage, redémarrage, déconnexion). */
  lifecycle(fn) {
    const run = this.chain.then(fn);
    this.chain = run.catch((e) => this.log?.error("opération de session en échec", { error: e }));
    return run;
  }

  start() {
    return this.lifecycle(() => this.boot());
  }

  /** Nouveau client ; initialize() n'est pas attendu (il peut durer le temps du scan du QR code). */
  async boot() {
    if (this.stopping) return;
    this.cancelReconnect();
    // Verrous Chromium (SingletonLock…) laissés sur le volume par le pod précédent : un seul pod (Recreate), on les retire.
    await Promise.resolve().then(() => this.clearLocks()).catch((e) => this.log?.warn("verrous Chromium non retirés", { error: e }));
    if (this.stopping) return;
    const gen = ++this.generation;
    this.qrCount = 0;
    this.set({ state: "disconnected", phase: "starting", qr: null, nextRetryAt: null });
    const client = this.createClient();
    this.client = client;
    this.bind(client, gen);
    Promise.resolve()
      .then(() => client.initialize())
      .catch(async (e) => {
        if (gen !== this.generation) return;
        this.log?.error("démarrage de WhatsApp Web impossible", { error: e });
        this.set({ state: "disconnected", phase: "reconnecting", lastError: `Démarrage de WhatsApp Web impossible : ${String(e?.message ?? e).slice(0, 200)}` });
        await this.lifecycle(() => this.teardown());
        this.scheduleReconnect();
      });
  }

  async teardown() {
    const c = this.client;
    this.client = null;
    this.generation++;
    if (!c) return;
    c.removeAllListeners?.();
    await Promise.race([Promise.resolve().then(() => c.destroy()).catch(() => {}), this.sleep(15_000)]);
  }

  cancelReconnect() {
    if (this.reconnectTimer) this.timers.clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
  }

  scheduleReconnect() {
    if (this.stopping || this.reconnectTimer) return;
    const wait = backoffMs(this.reconnectAttempt++);
    this.set({ phase: "reconnecting", nextRetryAt: this.now() + wait });
    this.log?.warn("reconnexion programmée", { inSeconds: Math.round(wait / 1000), attempt: this.reconnectAttempt });
    this.reconnectTimer = this.timers.setTimeout(() => {
      this.reconnectTimer = null;
      void this.lifecycle(() => this.boot());
    }, wait);
    this.reconnectTimer?.unref?.();
  }

  bind(client, gen) {
    const on = (event, fn) =>
      client.on(event, (...args) => {
        if (gen !== this.generation) return;
        Promise.resolve(fn(...args)).catch((e) => this.log?.warn(`événement ${event} non traité`, { error: e }));
      });

    on("qr", async (qr) => {
      const dataUrl = await this.toDataUrl(qr);
      if (gen !== this.generation) return;
      const ttl = this.qrCount++ === 0 ? Math.max(this.qrTtlMs, FIRST_QR_MS) : this.qrTtlMs;
      this.set({ state: "qr", phase: "waiting_scan", qr: { dataUrl, expiresAt: this.now() + ttl }, lastError: null });
    });
    on("authenticated", () => this.set({ state: "authenticated", phase: "syncing", qr: null }));
    on("auth_failure", async () => {
      this.set({ state: "disconnected", phase: "auth_failure", qr: null, me: null, lastError: "Session refusée par WhatsApp : scannez à nouveau le QR code (bouton Redémarrer)." });
      this.notify("disconnected", "auth_failure");
      await this.lifecycle(async () => {
        await this.teardown();
        await this.clearSession();
      });
    });
    on("ready", () => {
      const info = client.info ?? {};
      this.reconnectAttempt = 0;
      this.set({ state: "ready", phase: "connected", qr: null, lastError: null, failures: 0, me: { number: String(info.wid?.user ?? ""), pushname: String(info.pushname ?? "").slice(0, 80) }, lastActivityAt: this.now() });
      this.notify("ready");
    });
    on("disconnected", async (reason) => {
      const r = String(reason ?? "");
      if (LOGOUT_REASONS.has(r)) {
        this.set({ state: "disconnected", phase: "logged_out", qr: null, me: null, lastError: "Appareil déconnecté depuis le téléphone (ou session expirée) : scannez à nouveau le QR code." });
        this.notify("disconnected", "logout");
        await this.lifecycle(() => this.teardown());
        return;
      }
      if (BANNED_REASONS.has(r)) {
        this.set({ state: "disconnected", phase: "banned", qr: null, lastError: "WhatsApp a restreint ce numéro (conditions d'utilisation). Ne relancez pas les envois : voir docs/whatsapp-web.md." });
        this.notify("disconnected", "banned");
        await this.lifecycle(() => this.teardown());
        return;
      }
      if (/max qrcode retries/i.test(r)) {
        this.set({ state: "disconnected", phase: "qr_timeout", qr: null, lastError: "QR code non scanné à temps : cliquez sur Redémarrer pour en afficher un nouveau." });
        await this.lifecycle(() => this.teardown());
        return;
      }
      const wasReady = this.st.state === "ready";
      this.set({ state: "disconnected", phase: "reconnecting", qr: null, lastError: r === "CONFLICT" ? "WhatsApp Web est ouvert sur un autre ordinateur : fermez-le." : `Connexion perdue (${r.slice(0, 60) || "inconnue"}).` });
      if (wasReady) this.notify("disconnected", r === "CONFLICT" ? "conflict" : "network");
      await this.lifecycle(() => this.teardown());
      this.scheduleReconnect();
    });

    on("message", async (msg) => {
      if (!isForwardable(msg)) return;
      this.st.lastActivityAt = this.now();
      const who = await this.resolve(client, msg.from, msg);
      this.forwarder?.push(toInboundEvent(msg, who));
    });
    on("message_create", (msg) => {
      if (!msg?.fromMe || !isForwardable(msg, { fromMe: true })) return;
      const id = String(msg.id?._serialized ?? "");
      // Laisse le temps à send() de noter l'identifiant : seuls les messages écrits sur le téléphone passent.
      const t = this.timers.setTimeout(async () => {
        if (gen !== this.generation || this.sentIds.has(id)) return;
        this.st.lastActivityAt = this.now();
        const who = await this.resolve(client, msg.to, null).catch(() => ({}));
        this.forwarder?.push(toOutgoingEvent(msg, who));
      }, this.outgoingDelayMs);
      t?.unref?.();
    });
    on("message_ack", (msg, ack) => {
      const ev = toAckEvent(msg, ack, this.now());
      if (ev) this.forwarder?.push(ev);
    });
    on("change_state", (s) => this.log?.info("état de la connexion WhatsApp", { waState: String(s) }));
  }

  /** Numéro (et nom) de l'interlocuteur ; identifiant LID → numéro quand WhatsApp le donne. */
  async resolve(client, jid, msg) {
    const name = msg?._data?.notifyName || null;
    if (chatKind(jid) !== "lid") return { phone: jidToPhone(jid), lid: null, name };
    const lid = jidToLid(jid);
    try {
      const [r] = (await client.getContactLidAndPhone?.([jid])) ?? [];
      return { phone: jidToPhone(r?.pn), lid, name };
    } catch {
      return { phone: null, lid, name };
    }
  }

  /**
   * Surveillance (toutes les 30 s) : démarrage bloqué plus de 4 minutes → redémarrage ; QR code expiré
   * et plus renouvelé par WhatsApp → « QR non scanné à temps » (bouton Redémarrer), navigateur fermé.
   */
  watchdog() {
    if (this.stopping || this.reconnectTimer) return;
    if (this.st.state === "qr" && this.client && (!this.st.qr || this.now() - this.st.qr.expiresAt > QR_STALE_MS)) {
      this.log?.warn("QR code plus renouvelé : session arrêtée");
      this.set({ state: "disconnected", phase: "qr_timeout", qr: null, lastError: "QR code non scanné à temps : cliquez sur Redémarrer pour en afficher un nouveau." });
      void this.lifecycle(() => this.teardown());
      return;
    }
    if (this.st.phase === "starting" && this.now() - this.st.since > STUCK_MS && this.client) {
      this.log?.warn("démarrage bloqué : redémarrage");
      void this.restart();
    }
  }

  /* ── Commandes de l'API ────────────────────────────────────────────── */

  async send(body) {
    const { to, text, key, media } = validateSend(body);
    const cached = this.idem.get(key);
    if (cached) return { ...cached, duplicate: true };
    const pending = this.idem.inflight(key);
    if (pending) return { ...(await pending), duplicate: true };
    if (this.st.state !== "ready" || !this.client) throw new HttpError(409, "not_ready", "WhatsApp Web n'est pas connecté.");
    const p = this.deliver(this.client, to, text, media).then((r) => {
      this.idem.set(key, r);
      return r;
    });
    this.idem.track(key, p);
    return p;
  }

  async deliver(client, to, text, media = null) {
    let chatId;
    if (to.startsWith("lid:")) chatId = `${to.slice(4)}@lid`;
    else {
      chatId = `${to}@c.us`;
      let registered;
      try {
        registered = await client.isRegisteredUser(chatId);
      } catch (e) {
        this.failed(e);
        throw new HttpError(503, "wa_unavailable", "WhatsApp Web ne répond pas.");
      }
      if (!registered) throw new HttpError(422, "not_registered", "Ce numéro n'a pas de compte WhatsApp.");
    }
    try {
      const chat = await client.getChatById(chatId);
      await chat.sendStateTyping();
      await this.sleep(this.typing(text.length));
      await chat.clearState?.();
    } catch {
      /* frappe simulée : facultative */
    }
    let msg;
    try {
      // sendSeen: false — contourne une erreur connue de WhatsApp Web (markedUnread) et ne marque rien comme lu.
      if (media) {
        // PDF → document (nom de fichier gardé) ; image → photo. Le texte devient la légende.
        const opts = { sendSeen: false, ...(text ? { caption: text } : {}), ...(media.mimetype === "application/pdf" ? { sendMediaAsDocument: true } : {}) };
        msg = await client.sendMessage(chatId, this.makeMedia(media), opts);
      } else msg = await client.sendMessage(chatId, text, { sendSeen: false });
    } catch (e) {
      this.failed(e);
      throw new HttpError(502, "send_failed", "Envoi refusé par WhatsApp Web.");
    }
    const id = String(msg?.id?._serialized ?? "");
    if (!id) {
      this.failed(new Error("message sans identifiant"));
      throw new HttpError(502, "no_id", "WhatsApp Web n'a pas confirmé l'envoi.");
    }
    this.sentIds.add(id);
    this.set({ lastActivityAt: this.now(), failures: 0 });
    return { id, timestamp: new Date(this.now()).toISOString() };
  }

  failed(e) {
    this.st.failures++;
    this.st.lastError = `Dernier envoi en échec : ${String(e?.message ?? e).slice(0, 160)}`;
    this.log?.warn("envoi en échec", { error: e, consecutiveFailures: this.st.failures });
  }

  /** Déconnexion volontaire : l'appareil disparaît de « Appareils connectés », la session est effacée. */
  logout() {
    return this.lifecycle(async () => {
      this.cancelReconnect();
      const c = this.client;
      if (c && (this.st.state === "ready" || this.st.state === "authenticated")) {
        try {
          await Promise.race([c.logout(), this.sleep(20_000)]);
        } catch (e) {
          this.log?.warn("déconnexion WhatsApp incomplète", { error: e });
        }
      }
      await this.teardown();
      await this.clearSession();
      this.set({ state: "disconnected", phase: "logged_out", qr: null, me: null, lastError: null, nextRetryAt: null });
      this.notify("disconnected", "logout");
    });
  }

  /** Redémarrage (nouveau navigateur ; QR code si aucune session). */
  restart() {
    return this.lifecycle(async () => {
      this.cancelReconnect();
      this.reconnectAttempt = 0;
      await this.teardown();
      await this.boot();
    });
  }

  /** Arrêt propre (SIGTERM) : le navigateur est fermé, la session reste sur le volume. */
  async stop() {
    this.stopping = true;
    this.cancelReconnect();
    await this.lifecycle(() => this.teardown());
  }
}

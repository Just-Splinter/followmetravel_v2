// Envoi des événements (messages reçus, accusés, état de la connexion) à
// l'API, dans l'ordre, requêtes signées. API indisponible : nouvel essai avec
// attente croissante (1 s → 60 s) ; file bornée en mémoire (au-delà, les plus
// anciens accusés sont abandonnés avant les messages). Un message ne se perd
// qu'après 24 h d'API injoignable ou un redémarrage du worker.
import { signedHeaders } from "./signing.js";

const MAX_AGE_MS = 24 * 3_600_000;

export function retryDelayMs(attempt) {
  return Math.min(60_000, 1000 * 2 ** Math.max(0, attempt));
}

export class Forwarder {
  constructor({ url, secret, log, fetchImpl = fetch, maxQueue = 500, now = () => Date.now(), timers = { setTimeout, clearTimeout } }) {
    this.url = new URL(url);
    this.secret = secret;
    this.log = log;
    this.fetch = fetchImpl;
    this.maxQueue = maxQueue;
    this.now = now;
    this.timers = timers;
    this.queue = [];
    this.running = false;
    this.attempt = 0;
    this.timer = null;
    this.stopped = false;
  }

  get size() {
    return this.queue.length;
  }

  push(event) {
    if (this.stopped) return;
    this.queue.push({ event, at: this.now() });
    if (this.queue.length > this.maxQueue) {
      // Les accusés comptent moins que les messages : abandonnés d'abord.
      const i = this.queue.findIndex((q) => q.event.event === "ack");
      const dropped = this.queue.splice(i >= 0 ? i : 0, 1)[0];
      this.log?.warn("file d'envoi vers l'API pleine : événement abandonné", { event: dropped.event.event });
    }
    this.kick();
  }

  kick() {
    if (this.running || this.timer || this.stopped) return;
    void this.drain();
  }

  async post(event) {
    const body = JSON.stringify(event);
    const res = await this.fetch(this.url, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...signedHeaders(this.secret, "POST", this.url.pathname, body, this.now()) },
      body,
      signal: AbortSignal.timeout(10_000),
    });
    // 4xx (hors 408/429) : l'API refuse l'événement, inutile d'insister.
    if (res.status >= 400 && res.status < 500 && res.status !== 408 && res.status !== 429) {
      this.log?.warn("événement refusé par l'API", { event: event.event, status: res.status });
      return true;
    }
    return res.ok;
  }

  async drain() {
    this.running = true;
    try {
      while (this.queue.length && !this.stopped) {
        const head = this.queue[0];
        if (this.now() - head.at > MAX_AGE_MS) {
          this.queue.shift();
          this.log?.warn("événement trop ancien abandonné", { event: head.event.event });
          continue;
        }
        let ok = false;
        try {
          ok = await this.post(head.event);
        } catch (e) {
          this.log?.warn("API injoignable", { error: e?.name === "TimeoutError" ? "délai dépassé" : e?.message, pending: this.queue.length });
        }
        if (!ok) {
          const wait = retryDelayMs(this.attempt++);
          this.timer = this.timers.setTimeout(() => {
            this.timer = null;
            this.kick();
          }, wait);
          this.timer?.unref?.();
          return;
        }
        this.attempt = 0;
        this.queue.shift();
      }
    } finally {
      this.running = false;
    }
  }

  stop() {
    this.stopped = true;
    if (this.timer) this.timers.clearTimeout(this.timer);
    this.timer = null;
  }
}

import { Injectable, Logger } from "@nestjs/common";
import { classifyStatus, retryDelayMs, topicOf, type Urgency } from "./push.core";
import { encryptPayload, vapidAuthorization, type VapidKeys } from "./push.crypto";

/** Réponse brute d'un service push. status 0 : pas de réponse (réseau, délai). */
export interface TransportResponse {
  status: number;
  retryAfter?: string | null;
  /** Début du corps de la réponse en cas d'erreur (diagnostic, jamais renvoyé au dashboard). */
  detail?: string;
}

const REQUEST_TIMEOUT_MS = 10_000;

/**
 * Accès réseau aux services push (FCM, Mozilla autopush, Apple, Windows…).
 * Classe à part pour être remplacée dans les tests : aucun test n'envoie de
 * vraie notification.
 */
@Injectable()
export class PushTransport {
  async post(url: string, headers: Record<string, string>, body: Buffer): Promise<TransportResponse> {
    try {
      const res = await fetch(url, { method: "POST", headers, body, redirect: "error", signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
      const detail = res.ok ? "" : (await res.text().catch(() => "")).slice(0, 200);
      return { status: res.status, retryAfter: res.headers.get("retry-after"), detail };
    } catch (e) {
      return { status: 0, detail: (e as Error).name === "TimeoutError" ? "délai dépassé" : (e as Error).message.slice(0, 200) };
    }
  }
}

export interface PushTarget {
  id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
}

export interface SendOptions {
  /** Secondes de conservation par le service push si l'appareil est hors ligne. */
  ttl: number;
  urgency: Urgency;
  /** Regroupement côté service push : un message non distribué est remplacé par le suivant du même topic. */
  topic?: string;
}

export type SendOutcome =
  | { id: string; result: "ok"; status: number; attempts: number }
  | { id: string; result: "gone" | "fail"; status: number; attempts: number; error: string };

export const MAX_ATTEMPTS = 3;

/**
 * Envoi d'un message à un abonnement : chiffrement RFC 8291, VAPID, puis
 * nouveaux essais sur 429 / 5xx / pas de réponse (Retry-After respecté,
 * plafonné). Ne lève jamais : le résultat dit quoi faire de l'abonnement.
 */
@Injectable()
export class PushSender {
  private readonly logger = new Logger(PushSender.name);
  /** Remplaçable dans les tests (pas d'attente réelle). */
  sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

  constructor(private readonly transport: PushTransport) {}

  async send(target: PushTarget, payload: string, opts: SendOptions, vapid: VapidKeys, subject: string): Promise<SendOutcome> {
    let body: Buffer;
    let authorization: string;
    try {
      body = encryptPayload(payload, target.p256dh, target.auth);
      authorization = vapidAuthorization(target.endpoint, subject, vapid);
    } catch (e) {
      return { id: target.id, result: "fail", status: 0, attempts: 0, error: (e as Error).message };
    }
    const headers: Record<string, string> = {
      Authorization: authorization,
      TTL: String(Math.max(0, Math.floor(opts.ttl))),
      Urgency: opts.urgency,
      "Content-Encoding": "aes128gcm",
      "Content-Type": "application/octet-stream",
    };
    if (opts.topic) headers.Topic = topicOf(opts.topic);

    let last: TransportResponse = { status: 0 };
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
      last = await this.transport.post(target.endpoint, headers, body);
      const kind = classifyStatus(last.status);
      if (kind === "ok") return { id: target.id, result: "ok", status: last.status, attempts: attempt };
      if (kind === "gone" || kind === "fail") {
        return { id: target.id, result: kind, status: last.status, attempts: attempt, error: describe(last) };
      }
      if (attempt < MAX_ATTEMPTS) await this.sleep(retryDelayMs(attempt, last.retryAfter));
    }
    this.logger.warn(`push : ${hostOf(target.endpoint)} indisponible après ${MAX_ATTEMPTS} essais (${describe(last)})`);
    return { id: target.id, result: "fail", status: last.status, attempts: MAX_ATTEMPTS, error: describe(last) };
  }
}

const hostOf = (endpoint: string) => {
  try {
    return new URL(endpoint).host;
  } catch {
    return "?";
  }
};

function describe(r: TransportResponse): string {
  return `HTTP ${r.status || "—"}${r.detail ? ` ${r.detail.replace(/\s+/g, " ").slice(0, 120)}` : ""}`;
}

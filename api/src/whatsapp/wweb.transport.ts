import { Inject, Injectable, Logger, Optional } from "@nestjs/common";
import { AuditService } from "../audit/audit.service";
import type { Caller } from "../collections/policies";
import { CONFIG, type Config } from "../config";
import { PushService } from "../push/push.service";
import { ChatStore } from "../chat/chat.store";
import { WwebClient, type WwebApi, type WwebMedia, type WwebSendResult, type WwebStatus } from "./wweb.client";
import {
  WWEB_MIN_SECRET, capReached, parseWwebSettings, parseWwebState, recipientError, type WwebSettings, type WwebState, type WwebWorkerState,
} from "./wweb.core";

/**
 * Transport WhatsApp Web : envoi par le worker, état de la connexion,
 * disjoncteur anti-blocage. Après `failureThreshold` échecs d'affilée, une
 * déconnexion de l'appareil ou une restriction du numéro, les envois sont
 * suspendus et le gérant est alerté (notification « wa_link_down ») :
 *  - déconnexion (logout) : reprise automatique quand le worker est de nouveau prêt (nouveau scan) ;
 *  - échecs répétés, numéro restreint : reprise par l'administrateur (dashboard).
 */

const STATE_KEY = "wweb_state";

@Injectable()
export class WwebTransport {
  private readonly logger = new Logger(WwebTransport.name);
  readonly url: string;
  readonly secret: string;
  client: WwebApi;
  now = () => Date.now();

  constructor(
    private readonly store: ChatStore,
    @Optional() @Inject(CONFIG) config?: Config,
    @Optional() private readonly push?: PushService,
    @Optional() private readonly audit?: AuditService,
  ) {
    this.url = String(config?.wweb?.url ?? "").trim();
    this.secret = String(config?.wweb?.sharedSecret ?? "").trim();
    this.client = new WwebClient({ url: this.url, secret: this.secret });
  }

  /** WWEB_URL et WWEB_SHARED_SECRET (32 caractères au moins) présents. */
  configured(): boolean {
    return /^https?:\/\//.test(this.url) && this.secret.length >= WWEB_MIN_SECRET;
  }

  async settings(): Promise<WwebSettings> {
    return parseWwebSettings((await this.store.settings()).wweb);
  }

  async state(): Promise<WwebState> {
    return parseWwebState((await this.store.settings())[STATE_KEY]);
  }

  private async saveState(s: WwebState) {
    await this.store.setSetting(STATE_KEY, s, "système");
  }

  async pause(kind: NonNullable<WwebState["kind"]>, reason: string, caller: Caller | null = null) {
    const cur = await this.state();
    if (cur.paused && cur.kind === kind) return cur;
    const next: WwebState = { ...cur, paused: true, kind, reason: reason.slice(0, 300), since: new Date(this.now()).toISOString() };
    await this.saveState(next);
    this.logger.warn(`envois WhatsApp Web suspendus (${kind}) : ${reason}`);
    void this.push?.notifyStaff("wa_link_down", { reason: reason.slice(0, 80), dedupeKey: `wweb-down:${kind}:${next.since}` });
    await this.audit?.record({ caller, collection: "chat_settings", documentId: STATE_KEY, action: "update", message: `WhatsApp Web : envois suspendus — ${reason}` });
    return next;
  }

  async resume(caller: Caller | null) {
    const next: WwebState = { paused: false, kind: null, reason: null, since: null, consecutiveFailures: 0 };
    await this.saveState(next);
    await this.audit?.record({ caller, collection: "chat_settings", documentId: STATE_KEY, action: "update", message: caller ? "WhatsApp Web : envois repris par l'administrateur" : "WhatsApp Web : envois repris (appareil reconnecté)" });
    return next;
  }

  /** Envoi par le worker ; le résultat alimente le disjoncteur. */
  async send(to: string, text: string, idempotencyKey: string, media: WwebMedia | null = null): Promise<WwebSendResult> {
    if (!this.configured()) return { ok: false, status: 0, code: "config", message: "WhatsApp Web non configuré (WWEB_URL, WWEB_SHARED_SECRET)." };
    const result = await this.client.send(to, text, idempotencyKey, media);
    await this.recordResult(result).catch((e) => this.logger.warn(`état WhatsApp Web non enregistré : ${(e as Error).message}`));
    return result;
  }

  async recordResult(result: WwebSendResult) {
    const s = await this.state();
    if (result.ok) {
      if (s.consecutiveFailures) await this.saveState({ ...s, consecutiveFailures: 0 });
      return;
    }
    if (recipientError(result.code)) return;
    const failures = s.consecutiveFailures + 1;
    const { guardrails } = await this.settings();
    await this.saveState({ ...s, consecutiveFailures: failures });
    if (failures >= guardrails.failureThreshold && !s.paused) {
      await this.pause("failures", result.code === "not_ready" ? "WhatsApp Web n'est plus connecté" : `${failures} échecs d'envoi d'affilée (${result.message.slice(0, 120)})`);
    }
  }

  /** État de la connexion signalé par le worker. */
  async onWorkerState(w: WwebWorkerState) {
    const s = await this.state();
    if (w.state === "disconnected" && w.reason === "logout") return this.pause("logout", "appareil déconnecté de WhatsApp : scannez à nouveau le QR code");
    if (w.state === "disconnected" && w.reason === "banned") return this.pause("banned", "WhatsApp a restreint le numéro de l'agence");
    if (w.state === "disconnected" && w.reason === "auth_failure") return this.pause("logout", "session WhatsApp refusée : scannez à nouveau le QR code");
    if (w.state === "ready" && s.paused && s.kind === "logout") return this.resume(null);
    return s;
  }

  /** Notifications automatiques envoyées (heure, 24 h) et plafond atteint. */
  async usage() {
    const { guardrails } = await this.settings();
    const t = this.now();
    const [hour, day] = await Promise.all([this.store.wwebSentSince(new Date(t - 3_600_000)), this.store.wwebSentSince(new Date(t - 86_400_000))]);
    return { sentLastHour: hour, sentLastDay: day, cap: capReached(guardrails, hour, day) };
  }

  /** Vue du dashboard : état du worker (QR compris), suspension, compteurs. Jamais l'adresse ni le secret. */
  async view() {
    const configured = this.configured();
    let worker: WwebStatus | null = null;
    let workerError: string | null = null;
    if (configured) {
      try {
        worker = await this.client.status();
      } catch (e) {
        workerError = (e as Error).message.slice(0, 200);
      }
    }
    return { configured, worker, workerError, guard: await this.state(), usage: await this.usage() };
  }
}

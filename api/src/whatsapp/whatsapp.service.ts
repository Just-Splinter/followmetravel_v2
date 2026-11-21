import { BeforeApplicationShutdown, Injectable, Logger, OnApplicationBootstrap, OnModuleInit, Optional } from "@nestjs/common";
import { AgencyService, type Agency } from "../agency/agency";
import { AuditService } from "../audit/audit.service";
import { DocumentsService, toDocument, type Row } from "../collections/documents.service";
import type { Caller } from "../collections/policies";
import { badRequest, notFound } from "../common/errors";
import { packagePath } from "../common/slug";
import { financeOf, reservationTravel } from "../finance/schedule";
import { EmailsService } from "../mail/emails.service";
import { PdfService } from "../pdf/pdf.service";
import { PushService } from "../push/push.service";
import { parseJSON } from "../reservations/pricing";
import { daysBetween, todayIso } from "../reservations/travel-dates";
import { SecretsService } from "../secrets/secrets.service";
import { ChatService, chatSchedulerEnabled } from "../chat/chat.service";
import { firstName, inQuietHours, nextSendTime, normalizePhone, parseQuietHours, parseRef } from "../chat/chat.core";
import { ChatStore, type ContactRow, type OutboxRow, type TemplateRow } from "../chat/chat.store";
import {
  WA_TRIGGERS, WA_TRIGGER_DOCUMENTS, buildComponents, classifySendError, fmtAmount, fmtDate, normalizeTemplate, parseMapping, parseTriggers, parseWebhook,
  renderPreview, statusAdvances, templateSlots, triggerDef, verifySignature, type WaEvent, type WaMessage,
} from "./whatsapp.core";
import { WhatsappSender, parseConnection } from "./whatsapp.sender";
import type { WwebMedia } from "./wweb.client";
import {
  WWEB_SKIP_LABELS, parseWorkerState, parseWwebEvent, randomDelayMs, recipientError, recipientIssue, renderText, textFor, wwebEventKey, wwebVerify,
} from "./wweb.core";

/** Chemin de l'endpoint des événements du worker (signature calculée dessus). */
export const WWEB_INBOUND_PATH = "/v1/whatsapp/wweb/inbound";
/** Modèle « texte local » des envois en file par WhatsApp Web (pas de modèle Meta). */
const WWEB_TEXT = "wweb_text";

/**
 * WhatsApp (Kapso) :
 *  - webhooks : signature vérifiée, X-Idempotency-Key dédoublonné en base
 *    (deux pods, deux renvois Kapso au plus), réponse immédiate puis
 *    traitement ; un webhook resté en route est repris au passage suivant ;
 *  - réconciliation : toutes les 10 minutes, les messages récents sont relus
 *    chez Kapso (un webhook perdu après ses deux renvois est rattrapé) ;
 *  - notifications (phase 1) : déclencheurs du dossier → modèle choisi dans
 *    le dashboard → file wa_outbox (clé de dédoublonnage, heures calmes),
 *    seulement pour un contact qui a accepté le suivi de dossier ;
 *  - modèles : synchronisation depuis Meta, correspondance des variables.
 */

const TICK_MS = 5_000;
const RECONCILE_EVERY_MS = 10 * 60_000;
const DAILY_EVERY_MS = 60 * 60_000;
const MAX_ATTEMPTS = 5;

type Json = Record<string, any>;

@Injectable()
export class WhatsappService implements OnModuleInit, OnApplicationBootstrap, BeforeApplicationShutdown {
  private readonly logger = new Logger(WhatsappService.name);
  private timer: NodeJS.Timeout | null = null;
  private busy = false;
  private lastReconcile = 0;
  private lastDaily = 0;
  /** WhatsApp Web : pas de notification avant cette heure (attente aléatoire entre deux envois). */
  wwebNextAt = 0;
  private wwebCapLogged: string | null = null;
  now = () => Date.now();
  rand = () => Math.random();

  constructor(
    private readonly store: ChatStore,
    private readonly sender: WhatsappSender,
    private readonly chat: ChatService,
    private readonly secrets: SecretsService,
    private readonly docs: DocumentsService,
    private readonly agency: AgencyService,
    @Optional() private readonly emails?: EmailsService,
    @Optional() private readonly audit?: AuditService,
    @Optional() private readonly push?: PushService,
    @Optional() private readonly pdf?: PdfService,
  ) {}

  onModuleInit() {
    // Déclencheurs email → notification WhatsApp (si activée pour ce déclencheur).
    this.emails?.onTrigger("whatsapp", (key, reservation, extra) => this.onEmailTrigger(key, reservation, extra));
    // Paiement enregistré par l'équipe (nouvelle ligne dans `payments`).
    this.docs.onUpdated?.("whatsapp", (collection, id, before, patch, caller) => this.onReservationUpdate(collection, id, before, patch, caller));
  }

  onApplicationBootstrap() {
    if (!chatSchedulerEnabled()) return;
    this.timer = setInterval(() => void this.tick(), TICK_MS);
    this.timer.unref?.();
  }

  beforeApplicationShutdown() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  async tick() {
    if (this.busy) return;
    this.busy = true;
    try {
      for (const key of await this.store.staleWebhooks(10)) await this.processWebhook(key);
      await this.drainOutbox();
      if (this.now() - this.lastReconcile > RECONCILE_EVERY_MS) {
        this.lastReconcile = this.now();
        await this.store.tryLock("wa:reconcile", () => this.reconcile());
      }
      if (this.now() - this.lastDaily > DAILY_EVERY_MS) {
        this.lastDaily = this.now();
        await this.store.tryLock("wa:daily", async () => {
          await this.passportReminders();
          await this.syncTemplates(null).catch(() => null);
          await this.store.purgeWebhooks();
        });
      }
    } catch (e) {
      this.logger.warn(`passage WhatsApp en échec : ${(e as Error).message}`);
    } finally {
      this.busy = false;
    }
  }

  /* ── Webhooks ─────────────────────────────────────────────────────── */

  /**
   * Réception : signature, puis dédoublonnage (clé enregistrée en base avant
   * toute réponse). Le traitement suit sans faire attendre Kapso (10 s au plus).
   */
  async receive(raw: Buffer | undefined, headers: Record<string, unknown>, body: unknown): Promise<{ status: number; duplicate?: boolean }> {
    const secret = await this.secrets.get("KAPSO_WEBHOOK_SECRET");
    if (!secret) return { status: 503 };
    if (!verifySignature(secret, raw, headers["x-webhook-signature"])) return { status: 401 };
    const event = String(headers["x-webhook-event"] ?? (body as Json)?.type ?? "").slice(0, 80) || "unknown";
    const key = String(headers["x-idempotency-key"] ?? "").slice(0, 200) || `${event}:${(body as Json)?.message?.id ?? this.now()}`;
    const fresh = await this.store.recordWebhook(key, event, body);
    if (!fresh) return { status: 200, duplicate: true };
    setImmediate(() => void this.processWebhook(key));
    return { status: 200 };
  }

  /**
   * Événement du worker WhatsApp Web (POST /v1/whatsapp/wweb/inbound) :
   * signature HMAC (WWEB_SHARED_SECRET), puis même chemin qu'un webhook Kapso
   * (dédoublonnage en base, traitement, reprise). Un changement d'état de la
   * connexion est appliqué tout de suite (suspension, reprise).
   */
  async receiveWweb(raw: Buffer | undefined, headers: Record<string, unknown>, body: unknown): Promise<{ status: number; duplicate?: boolean }> {
    const wweb = this.sender.wweb;
    if (!wweb?.configured()) return { status: 503 };
    if (!wwebVerify(wweb.secret, headers, "POST", WWEB_INBOUND_PATH, raw, this.now())) return { status: 401 };
    const state = parseWorkerState(body);
    if (state) {
      await wweb.onWorkerState(state);
      return { status: 200 };
    }
    const key = wwebEventKey(body);
    if (!key) return { status: 400 };
    const fresh = await this.store.recordWebhook(key, `wweb.${(body as Json).event}`, body);
    if (!fresh) return { status: 200, duplicate: true };
    setImmediate(() => void this.processWebhook(key));
    return { status: 200 };
  }

  async processWebhook(key: string) {
    const claimed = await this.store.claimWebhook(key);
    if (!claimed) return;
    try {
      const events = claimed.event.startsWith("wweb.") ? parseWwebEvent(claimed.payload) : parseWebhook(claimed.event, claimed.payload);
      for (const ev of events) await this.handleEvent(ev);
      await this.store.finishWebhook(key, true);
    } catch (e) {
      this.logger.warn(`webhook ${claimed.event} non traité : ${(e as Error).message}`);
      await this.store.finishWebhook(key, false, (e as Error).message.slice(0, 300));
    }
  }

  async handleEvent(ev: WaEvent) {
    if (ev.message?.direction === "in") return this.onInbound(ev.message);
    if (ev.message) return this.onOutbound(ev.message);
    if (ev.marketing) return this.onMarketingPreference(ev.marketing);
    if (ev.identity) return this.onIdentityChanged(ev.identity);
    if (ev.event === "whatsapp.conversation.ended" && ev.conversation?.id) {
      const { rows } = await this.store.query<{ id: string }>("SELECT id FROM chat_conversations WHERE kapso_id = $1", [ev.conversation.id]);
      if (rows[0]) await this.store.updateConversation(rows[0].id, { status: "closed" });
    }
  }

  /** Message du client : contact (BSUID d'abord), conversation, message (wamid unique), code [ref:…], puis tour de l'agent. */
  async onInbound(m: WaMessage) {
    if (await this.store.messageByWamid(m.wamid)) return;
    const contact = await this.store.upsertWaContact({ bsuid: m.bsuid, parentBsuid: m.parentBsuid, phone: m.phone, username: m.username, name: m.contactName, waId: m.phone });
    const { conv, created } = await this.store.openConversation(contact.id, "whatsapp", { kapso_id: m.kapsoConversationId, source: "whatsapp" });
    const { message, inserted } = await this.store.insertMessage({
      conversation_id: conv.id, channel: "whatsapp", wamid: m.wamid, direction: "in", origin: "contact", status: "received", type: m.type,
      body: m.text, transcript: m.transcript, media_url: m.mediaUrl, media_type: m.mediaType, created_at: m.timestamp,
    });
    if (!inserted) return;
    let current = conv;
    const code = parseRef(m.text);
    if (code && !conv.ref_code) {
      const ref = await this.store.ref(code);
      if (ref) current = await this.store.updateConversation(conv.id, { ref_code: code, source: "site_button", package_id: ref.package_id, web_session_id: ref.session_id, page: ref.page });
    }
    // Contact relié à un dossier par son numéro : la conversation le montre.
    if (!current.reservation_id && contact.phone_e164) {
      const rid = await this.reservationForPhone(contact.phone_e164);
      if (rid) current = await this.store.updateConversation(conv.id, { reservation_id: rid });
    }
    await this.chat.afterInbound(current, contact, message, { isNew: created });
  }

  /**
   * Statut d'un message sortant. Inconnu de nous (wamid absent) = envoyé
   * depuis l'inbox Kapso ou l'application : on l'enregistre (human_kapso) et
   * l'agent se met en pause.
   */
  async onOutbound(m: WaMessage) {
    const known = await this.store.messageByWamid(m.wamid);
    if (known) {
      if (!statusAdvances(known.status, m.status)) return;
      const at = new Date(this.now());
      await this.store.updateMessage(known.id, {
        status: m.status,
        ...(m.status === "delivered" ? { delivered_at: at } : {}),
        ...(m.status === "read" ? { read_at: at } : {}),
        ...(m.status === "failed" ? { error_code: m.errors[0]?.code ?? null, error_title: m.errors[0]?.title ?? null } : {}),
      });
      return;
    }
    // Accusé WhatsApp Web arrivé avant son message (envoi en cours d'enregistrement, ou message
    // écrit sur le téléphone transmis quelques secondes plus tard) : nouvel essai au passage suivant.
    if (m.origin === "wweb_ack") throw new Error("accusé d'un message pas encore enregistré");
    if (m.status !== "sent" && m.status !== "delivered" && m.status !== "read") return;
    const contact = await this.store.upsertWaContact({ bsuid: m.bsuid, parentBsuid: m.parentBsuid, phone: m.phone, username: m.username, name: m.contactName });
    const { conv } = await this.store.openConversation(contact.id, "whatsapp", { kapso_id: m.kapsoConversationId, source: "whatsapp" });
    const { inserted } = await this.store.insertMessage({
      conversation_id: conv.id, channel: "whatsapp", wamid: m.wamid, direction: "out", origin: "human_kapso", status: m.status, type: m.type,
      body: m.text, template_name: m.templateName, created_at: m.timestamp, sent_at: m.timestamp,
    });
    if (inserted) {
      await this.store.updateConversation(conv.id, { last_outbound_at: m.timestamp, last_message_at: m.timestamp, ...(conv.first_response_at ? {} : { first_response_at: m.timestamp }), ...(conv.first_human_response_at ? {} : { first_human_response_at: m.timestamp }) });
      await this.chat.humanRepliedElsewhere(conv);
    }
  }

  /** Arrêt / reprise des offres dans WhatsApp : appliqué dans l'ordre de `sequence` (renvois et désordre tolérés). */
  async onMarketingPreference(p: NonNullable<WaEvent["marketing"]>) {
    const contact = await this.findContact(p.bsuid, p.phone);
    if (!contact) return;
    if (p.sequence !== null && contact.marketing_pref_seq !== null && Number(contact.marketing_pref_seq) >= p.sequence) return;
    const status = p.status === "stopped" ? "stopped" : p.status === "resumed" ? (contact.marketing_opt_in_at ? "opted_in" : "unknown") : contact.marketing_status;
    await this.store.updateContact(contact.id, { marketing_status: status, marketing_pref_seq: p.sequence });
    await this.audit?.record({ caller: null, collection: "chat_contacts", documentId: contact.id, action: "consent", message: `Offres WhatsApp ${p.status === "stopped" ? "arrêtées" : "reprises"} par le client (WhatsApp)` });
  }

  async onIdentityChanged(i: NonNullable<WaEvent["identity"]>) {
    const contact = (i.previousBsuid && (await this.findContact(i.previousBsuid, null))) || (await this.findContact(null, i.phone));
    if (!contact || !i.bsuid || contact.bsuid === i.bsuid) return;
    await this.store.updateContact(contact.id, { bsuid: i.bsuid, parent_bsuid: i.parentBsuid ?? contact.parent_bsuid });
  }

  private async findContact(bsuid: string | null, phone: string | null): Promise<ContactRow | null> {
    if (bsuid) {
      const { rows } = await this.store.query<ContactRow>("SELECT * FROM chat_contacts WHERE bsuid = $1", [bsuid]);
      if (rows[0]) return rows[0];
    }
    const e164 = phone ? normalizePhone(phone.startsWith("+") ? phone : `+${phone}`) : null;
    return e164 ? this.store.contactByPhone(e164) : null;
  }

  private async reservationForPhone(phone: string): Promise<string | null> {
    const rows = await this.docs.allRows("reservations", `data->>'participants' LIKE $2 AND data->>'status' <> 'cancelled'`, [`%${phone.slice(-9)}%`]);
    const match = rows.reverse().find((r) => parseJSON<{ phone?: string }[]>(r.data.participants, []).some?.((p) => normalizePhone(p?.phone) === phone));
    return match?.id ?? null;
  }

  /* ── Réconciliation ───────────────────────────────────────────────── */

  /** Relit les messages des 2 dernières heures chez Kapso et rejoue ceux qui nous manquent (même traitement qu'un webhook). */
  async reconcile(): Promise<{ checked: number; recovered: number }> {
    // WhatsApp Web : pas d'historique à relire chez Kapso (le worker retransmet lui-même).
    if ((await this.sender.provider()) === "wweb") return { checked: 0, recovered: 0 };
    const ready = await this.sender.ready();
    if (!ready.ok) return { checked: 0, recovered: 0 };
    const cfg = await this.sender.config();
    const since = new Date(this.now() - 2 * 3_600_000).toISOString();
    let after: string | null = null;
    let checked = 0;
    let recovered = 0;
    for (let page = 0; page < 10; page++) {
      const res = await this.sender.kapso.listMessages(cfg, { since, after });
      for (const item of res.data) {
        checked++;
        if (!item?.id || (await this.store.messageByWamid(String(item.id)))) continue;
        const inbound = item.kapso?.direction === "inbound";
        const event = inbound ? "whatsapp.message.received" : `whatsapp.message.${["delivered", "read", "failed"].includes(item.kapso?.status) ? item.kapso.status : "sent"}`;
        const body = { message: item, conversation: { id: item.kapso?.whatsapp_conversation_id, phone_number: item.kapso?.phone_number, contact_name: item.kapso?.contact_name } };
        for (const ev of parseWebhook(event, body)) {
          await this.handleEvent(ev);
          recovered++;
        }
      }
      if (!res.after || !res.data.length) break;
      after = res.after;
    }
    if (recovered) this.logger.log(`réconciliation WhatsApp : ${recovered} message(s) rattrapé(s) sur ${checked}`);
    return { checked, recovered };
  }

  /* ── Modèles ──────────────────────────────────────────────────────── */

  async syncTemplates(caller: Caller | null): Promise<{ synced: number; rejected: string[] }> {
    const cfg = await this.sender.config();
    if (!cfg.apiKey || !cfg.wabaId) {
      if (caller) throw badRequest("Clé Kapso et identifiant du compte WhatsApp Business (WABA ID) requis pour synchroniser les modèles.");
      return { synced: 0, rejected: [] };
    }
    let after: string | null = null;
    let synced = 0;
    const rejected: string[] = [];
    for (let page = 0; page < 20; page++) {
      let res: Awaited<ReturnType<typeof this.sender.kapso.listTemplates>>;
      try {
        res = await this.sender.kapso.listTemplates(cfg, after);
      } catch (e) {
        // Refus de Kapso (numéro sandbox, clé ou WABA invalide) : message clair au lieu d'une erreur 500.
        const err = e as Error & { status?: number };
        const why = templatesSyncError(err.message, err.status);
        this.logger.warn(`synchronisation des modèles refusée par Kapso : ${err.message}`);
        if (caller) throw badRequest(why, "whatsapp_templates_unavailable");
        return { synced, rejected };
      }
      for (const raw of res.data) {
        const t = normalizeTemplate(raw);
        if (!t) continue;
        const before = await this.store.upsertTemplate(t);
        synced++;
        const label = `${t.name} (${t.language})`;
        if ((t.status === "REJECTED" || t.status === "DISABLED" || t.status === "PAUSED") && before?.status !== t.status) {
          rejected.push(label);
          void this.push?.notifyStaff("wa_template_rejected", { templateName: label, dedupeKey: `wa-tpl:${label}:${t.status}` });
        }
        if (t.quality === "RED" && before?.quality !== "RED") void this.push?.notifyStaff("wa_quality_drop", { templateName: label, dedupeKey: `wa-quality:${label}:${todayIso()}` });
      }
      if (!res.after || !res.data.length) break;
      after = res.after;
    }
    if (caller) await this.audit?.record({ caller, collection: "wa_templates", documentId: "sync", action: "update", message: `Modèles WhatsApp synchronisés (${synced})` });
    return { synced, rejected };
  }

  async setMapping(name: string, language: string, mapping: unknown, caller: Caller) {
    const t = await this.store.template(name, language);
    if (!t) throw notFound("template_not_found", "Modèle introuvable (synchronisez les modèles).");
    const clean = parseMapping(mapping);
    const updated = await this.store.setTemplateMapping(name, language, clean);
    await this.audit?.record({ caller, collection: "wa_templates", documentId: `${name}:${language}`, action: "update", message: `Variables du modèle WhatsApp « ${name} » (${language}) : ${clean.length} correspondance(s)` });
    return updated;
  }

  /* ── Valeurs des variables ────────────────────────────────────────── */

  async reservationValues(r: Record<string, any>, extra: Record<string, string> = {}): Promise<Record<string, string>> {
    const agency = await this.agency.get();
    const created = new Date(String(r.$createdAt ?? new Date().toISOString()));
    const travel = reservationTravel(r, created);
    const f = financeOf(r, created, agency, todayIso());
    const participants = parseJSON<{ fullName?: string }[]>(r.participants, []);
    const name = String(r.userName || participants?.[0]?.fullName || "");
    return {
      ...this.agencyValues(agency),
      client_first_name: firstName(name),
      client_name: name,
      reservation_ref: String(r.ref ?? ""),
      package_title: String(r.packageTitle ?? ""),
      travel_start: fmtDate(travel?.travelStart),
      travel_end: fmtDate(travel?.travelEnd),
      pax: r.totalPax ? String(r.totalPax) : "",
      total: f.total ? fmtAmount(f.total) : "",
      paid: f.paid ? fmtAmount(f.paid) : "",
      remaining: fmtAmount(f.remaining),
      package_url: r.packageId ? `${this.site(agency)}${packagePath(String(r.packageId), String(r.packageTitle ?? ""))}` : "",
      installment_label: extra.installment_label ?? "",
      installment_amount: extra.installment_amount ? fmtAmount(extra.installment_amount) : "",
      installment_due_date: extra.installment_due_date ?? "",
      days_late: extra.installment_days_late ?? "",
      payment_amount: extra.payment_amount ? fmtAmount(extra.payment_amount) : "",
      dossier_url: extra.dossier_url ?? "",
      deadline_at: extra.deadline_at ?? "",
      deposit_amount: extra.deposit_amount ?? "",
      // Demande d'avis (tâche du matin) : lien Google « écrire un avis ».
      review_url: extra.review_url ?? "",
    };
  }

  private site(a: Agency) {
    const w = a.website ? (a.website.startsWith("http") ? a.website : `https://${a.website}`) : "https://www.followmetravel.ma";
    return w.replace(/\/$/, "");
  }

  private agencyValues(a: Agency) {
    return { agency_name: a.tradeName, agency_phone: (a.phones || [])[0] ?? "", client_space_url: PdfService.clientSpaceUrl(a) };
  }

  /* ── Déclencheurs → file d'envoi ──────────────────────────────────── */

  /** Contact WhatsApp du dossier : numéro du voyageur principal (sinon contact relié au compte). */
  private async reservationContact(r: Record<string, any>): Promise<ContactRow | null> {
    const participants = parseJSON<{ phone?: string }[]>(r.participants, []);
    for (const p of Array.isArray(participants) ? participants : []) {
      const phone = normalizePhone(p?.phone);
      if (phone) {
        const c = await this.store.contactByPhone(phone);
        if (c) return c;
      }
    }
    return r.userId ? this.store.contactByUser(String(r.userId)) : null;
  }

  /** Déclencheur email atteint → notification WhatsApp équivalente. */
  async onEmailTrigger(emailKey: string, r: Record<string, unknown>, extra: Record<string, string>): Promise<{ queued: boolean }> {
    let key: string | null = null;
    if (emailKey === "payment_reminder") key = Number(extra.installment_days_late) > 0 ? "payment_overdue" : "payment_upcoming";
    else key = WA_TRIGGERS.find((t) => t.email === emailKey && !t.manual)?.key ?? null;
    if (!key) return { queued: false };
    const id = String(r.$id ?? "");
    // `message_key` : envois répétés d'un même déclencheur (rappels du parcours, « Renvoyer le message »).
    const dedupe = emailKey === "payment_reminder" ? `${key}:${id}:${extra.reminder_key ?? extra.installment_due_date ?? ""}` : extra.message_key ? `${key}:${id}:${extra.message_key}` : `${key}:${id}`;
    return this.enqueueTrigger(key, r, extra, dedupe);
  }

  /** Paiement enregistré par l'équipe (nouvelle ligne dans `payments`). */
  async onReservationUpdate(collection: string, id: string, before: Record<string, unknown>, patch: Record<string, unknown>, caller: Caller | null) {
    if (collection !== "reservations" || !caller?.isStaff || patch.payments === undefined) return;
    const list = (raw: unknown) => {
      const v = parseJSON<Record<string, unknown>[]>(raw, []);
      return Array.isArray(v) ? v : [];
    };
    const k = (p: Record<string, unknown>) => String(p.id ?? p.$id ?? `${p.date ?? ""}:${p.amount ?? ""}:${p.method ?? ""}:${p.reference ?? ""}`);
    const known = new Set(list(before.payments).map(k));
    const added = list(patch.payments).filter((p) => !known.has(k(p)) && Number(p.amount) > 0);
    if (!added.length) return;
    const row = await this.docs.findRow("reservations", id);
    const amount = added.reduce((s, p) => s + Number(p.amount || 0), 0);
    await this.enqueueTrigger("payment_recorded", toDocument(row), { payment_amount: String(amount) }, `payment_recorded:${id}:${added.map(k).join(",").slice(0, 200)}`, caller);
  }

  /** Dossiers confirmés partant dans 45 jours avec des passeports manquants : lien vers l'espace client (une fois par semaine). */
  async passportReminders() {
    const rows = await this.docs.allRows("reservations", `data->>'status' = ANY($2::text[])`, [["confirmed", "paid"]]);
    const today = todayIso();
    const week = Math.floor(this.now() / (7 * 86_400_000));
    for (const row of rows) {
      const travel = reservationTravel(row.data, row.created_at);
      if (!travel?.travelStart) continue;
      const days = daysBetween(today, travel.travelStart);
      if (days < 3 || days > 45) continue;
      const participants = parseJSON<{ passportNumber?: string; passportExpiry?: string }[]>(row.data.participants, []);
      const missing = Array.isArray(participants) && participants.some((p) => !p?.passportNumber || !p?.passportExpiry);
      if (missing) await this.enqueueTrigger("passport_missing", toDocument(row), {}, `passport_missing:${row.id}:${week}`);
    }
  }

  /**
   * Met en file la notification d'un déclencheur, si : déclencheur activé
   * avec un modèle, contact avec l'accord « suivi de dossier » (ou offres pour
   * un modèle MARKETING), non bloqué. Heures calmes : envoi repoussé.
   */
  async enqueueTrigger(key: string, r: Record<string, unknown>, extra: Record<string, string>, dedupe: string, caller: Caller | null = null): Promise<{ queued: boolean; reason?: string }> {
    const raw = await this.store.settings();
    const cfg = parseTriggers(raw.triggers)[key];
    const def = triggerDef(key);
    const wweb = parseConnection(raw.connection).provider === "wweb";
    // WhatsApp Web : texte local (pas de modèle Meta à choisir).
    if (!def || !cfg?.enabled || (!wweb && !cfg.template)) return { queued: false, reason: "trigger_disabled" };
    if (wweb && def.category === "MARKETING" && !(await this.sender.wweb?.settings())?.guardrails.allowMarketing) return { queued: false, reason: "marketing_disabled_wweb" };
    const contact = await this.reservationContact(r as Record<string, any>);
    if (!contact) return { queued: false, reason: "no_contact" };
    const consent = this.consentIssue(contact, def.category);
    if (consent) return { queued: false, reason: consent };
    const values = await this.reservationValues(r as Record<string, any>, extra);
    const quiet = parseQuietHours(raw.quiet_hours);
    const row = await this.store.enqueue({
      dedupe_key: dedupe,
      trigger: key,
      contact_id: contact.id,
      reservation_id: String(r.$id ?? "") || null,
      template_name: wweb ? WWEB_TEXT : cfg.template,
      language: cfg.language,
      category: def.category,
      payload: { values },
      scheduled_for: nextSendTime(quiet, new Date(this.now())),
      created_by: caller?.id ?? null,
    });
    return { queued: !!row };
  }

  /** Accord requis : suivi de dossier (UTILITY) ; offres (MARKETING) et pas d'arrêt dans WhatsApp. */
  consentIssue(c: ContactRow, category: string): string | null {
    if (c.blocked) return "contact_blocked";
    if (category === "MARKETING") {
      if (c.marketing_status !== "opted_in") return c.marketing_status === "stopped" ? "marketing_stopped" : "no_marketing_opt_in";
      return null;
    }
    if (!c.utility_opt_in_at || c.utility_opt_out_at) return "no_utility_opt_in";
    return null;
  }

  /** Envoie les notifications dues (ce pod seulement, FOR UPDATE SKIP LOCKED). */
  async drainOutbox() {
    const ready = await this.sender.ready();
    if (!ready.ok) return;
    const quiet = parseQuietHours((await this.store.settings()).quiet_hours);
    if ((await this.sender.provider()) === "wweb") {
      await this.store.tryLock("wa:wweb-send", () => this.drainWweb(quiet));
      return;
    }
    for (const job of await this.store.claimOutbox(10)) await this.sendJob(job, quiet);
  }

  /**
   * WhatsApp Web, garde-fous anti-blocage : une notification à la fois (un
   * seul pod), attente aléatoire entre deux envois, plafonds par heure et par
   * 24 h. Plafond atteint : rien n'est pris dans la file (les envois attendent).
   */
  async drainWweb(quiet: ReturnType<typeof parseQuietHours>) {
    const wweb = this.sender.wweb!;
    const { guardrails: g } = await wweb.settings();
    const now = this.now();
    if (now < this.wwebNextAt) return;
    const last = await this.store.wwebLastSentAt();
    if (last && now - last.getTime() < g.minDelaySeconds * 1000) return;
    const usage = await wweb.usage();
    if (usage.cap) {
      const mark = `${usage.cap}:${Math.floor(now / 3_600_000)}`;
      if (this.wwebCapLogged !== mark) this.logger.warn(`WhatsApp Web : plafond ${usage.cap === "hour" ? "horaire" : "des 24 h"} atteint, notifications en attente`);
      this.wwebCapLogged = mark;
      return;
    }
    for (let i = 0; i < 5; i++) {
      const [job] = await this.store.claimOutbox(1);
      if (!job) return;
      // Ignorés (accord, garde-fou) sans envoi : on passe au suivant tout de suite.
      if (await this.sendJob(job, quiet)) {
        this.wwebNextAt = this.now() + randomDelayMs(g, this.rand);
        return;
      }
    }
  }

  /** Envoie une notification de la file. true : un envoi a été tenté (WhatsApp Web : compte pour l'attente entre envois). */
  async sendJob(job: OutboxRow, quietHours?: ReturnType<typeof parseQuietHours>): Promise<boolean> {
    const quiet = quietHours ?? parseQuietHours((await this.store.settings()).quiet_hours);
    const now = new Date(this.now());
    if (inQuietHours(quiet, now)) {
      await this.store.finishOutbox(job.id, { status: "pending", scheduled_for: nextSendTime(quiet, now) });
      return false;
    }
    if ((await this.sender.provider()) === "wweb") return this.sendJobWweb(job);
    await this.sendJobKapso(job);
    return true;
  }

  private async sendJobKapso(job: OutboxRow) {
    const contact = job.contact_id ? await this.store.contact(job.contact_id) : null;
    if (!contact) return this.store.finishOutbox(job.id, { status: "skipped", last_error: "contact supprimé" });
    const consent = this.consentIssue(contact, job.category ?? "UTILITY");
    if (consent) return this.skip(job, consent);
    const tpl = await this.store.template(job.template_name ?? "", job.language ?? "fr");
    if (!tpl || tpl.status !== "APPROVED") return this.skip(job, tpl ? `modèle ${tpl.status}` : "modèle introuvable");
    const values = (job.payload?.values ?? {}) as Record<string, string>;
    const built = this.buildFor(tpl, values);
    if (built.missing.length) return this.skip(job, `variables sans valeur : ${built.missing.join(", ")}`);
    const { conv } = await this.store.openConversation(contact.id, "whatsapp", { source: "notification" });
    const { message, result } = await this.sender.sendTemplate(conv, contact, { name: tpl.name, language: tpl.language, category: tpl.category, components: built.components, preview: built.preview }, { origin: job.category === "MARKETING" ? "campaign" : "system" });
    if (result.ok) {
      await this.store.finishOutbox(job.id, { status: "sent", wamid: result.wamid, message_id: message?.id ?? null });
      if (job.reservation_id) await this.store.updateConversation(conv.id, { reservation_id: conv.reservation_id ?? job.reservation_id });
      const label = triggerDef(job.trigger ?? "")?.label ?? job.trigger;
      await this.audit?.record({ caller: null, collection: job.reservation_id ? "reservations" : "chat_contacts", documentId: job.reservation_id ?? contact.id, action: "whatsapp", message: `WhatsApp « ${label} » envoyé (modèle ${tpl.name}, ${tpl.language})` });
      return;
    }
    const kind = classifySendError(result.status, result.code);
    if (kind === "stopped") {
      await this.store.updateContact(contact.id, { marketing_status: "stopped" });
      return this.skip(job, "le client a arrêté les offres dans WhatsApp");
    }
    if (kind === "retry" && job.attempts < MAX_ATTEMPTS) {
      const wait = Math.max((result.retryAfter ?? 0) * 1000, 60_000 * 2 ** job.attempts);
      return this.store.finishOutbox(job.id, { status: "pending", last_error: result.message, scheduled_for: new Date(this.now() + wait) });
    }
    await this.store.finishOutbox(job.id, { status: "failed", last_error: result.message });
    await this.audit?.record({ caller: null, collection: job.reservation_id ? "reservations" : "chat_contacts", documentId: job.reservation_id ?? contact.id, action: "whatsapp", message: `WhatsApp « ${job.trigger} » en échec : ${result.message.slice(0, 200)}` });
  }

  /**
   * Notification par WhatsApp Web : mêmes accords que Kapso (suivi de dossier,
   * offres), plus les garde-fous (offres coupées par défaut, jamais un numéro
   * qui ne nous a pas écrit sauf pour son dossier), texte local rempli au
   * moment de l'envoi (une correction du texte vaut pour la file).
   */
  private async sendJobWweb(job: OutboxRow): Promise<boolean> {
    const contact = job.contact_id ? await this.store.contact(job.contact_id) : null;
    if (!contact) {
      await this.store.finishOutbox(job.id, { status: "skipped", last_error: "contact supprimé" });
      return false;
    }
    const category = job.category ?? "UTILITY";
    const consent = this.consentIssue(contact, category);
    if (consent) return this.skip(job, consent).then(() => false);
    const settings = await this.sender.wweb!.settings();
    const issue = recipientIssue(settings.guardrails, { category, hasWrittenToUs: !!contact.last_inbound_at, reservationId: job.reservation_id });
    if (issue) return this.skip(job, WWEB_SKIP_LABELS[issue] ?? issue).then(() => false);
    const text = textFor(settings, job.trigger ?? "", job.language);
    if (!text) return this.skip(job, "texte WhatsApp Web vide pour ce déclencheur").then(() => false);
    const values = { ...((job.payload?.values ?? {}) as Record<string, string>) };
    // Rien encore réglé : « Déjà réglé : 0 DH » plutôt qu'une notification bloquée.
    if (!values.paid) values.paid = "0";
    const rendered = renderText(text, values);
    if (rendered.missing.length) return this.skip(job, `variables sans valeur : ${rendered.missing.join(", ")}`).then(() => false);
    const { conv } = await this.store.openConversation(contact.id, "whatsapp", { source: "notification" });
    const media = await this.notificationDocument(job);
    const { message, result } = await this.sender.sendWweb(conv, contact, rendered.text, { origin: category === "MARKETING" ? "campaign" : "system" }, `outbox:${job.id}`, { category, media });
    const label = triggerDef(job.trigger ?? "")?.label ?? job.trigger;
    if (result.ok) {
      await this.store.finishOutbox(job.id, { status: "sent", wamid: result.wamid, message_id: message?.id ?? null });
      if (job.reservation_id) await this.store.updateConversation(conv.id, { reservation_id: conv.reservation_id ?? job.reservation_id });
      await this.audit?.record({ caller: null, collection: job.reservation_id ? "reservations" : "chat_contacts", documentId: job.reservation_id ?? contact.id, action: "whatsapp", message: `WhatsApp « ${label} » envoyé (WhatsApp Web)` });
      return true;
    }
    if (recipientError(result.code)) {
      await this.skip(job, result.code === "not_registered" ? "numéro sans compte WhatsApp" : result.message);
      return true;
    }
    // Worker injoignable ou pas connecté : nouvel essai plus tard (le disjoncteur suspend la file au besoin).
    if (job.attempts < MAX_ATTEMPTS) {
      await this.store.finishOutbox(job.id, { status: "pending", last_error: result.message, scheduled_for: new Date(this.now() + 120_000 * 2 ** job.attempts) });
      return true;
    }
    await this.store.finishOutbox(job.id, { status: "failed", last_error: result.message });
    await this.audit?.record({ caller: null, collection: job.reservation_id ? "reservations" : "chat_contacts", documentId: job.reservation_id ?? contact.id, action: "whatsapp", message: `WhatsApp « ${label} » en échec (WhatsApp Web) : ${result.message.slice(0, 200)}` });
    return true;
  }

  /** PDF du dossier joint à la notification (WA_TRIGGER_DOCUMENTS) ; un échec de génération n'empêche pas l'envoi du texte. */
  private async notificationDocument(job: OutboxRow): Promise<WwebMedia | null> {
    const type = WA_TRIGGER_DOCUMENTS[job.trigger ?? ""];
    if (!type || !job.reservation_id || !this.pdf) return null;
    try {
      const doc = await this.pdf.render(type, job.reservation_id);
      return { buffer: doc.buffer, mimetype: "application/pdf", filename: doc.filename };
    } catch (e) {
      this.logger.warn(`document ${type} non joint à la notification ${job.id} : ${(e as Error).message}`);
      return null;
    }
  }

  private async skip(job: OutboxRow, reason: string) {
    await this.store.finishOutbox(job.id, { status: "skipped", last_error: reason });
  }

  buildFor(tpl: TemplateRow, values: Record<string, string>) {
    const mapping = parseMapping(tpl.mapping);
    const { components, missing } = buildComponents(templateSlots(tpl.components), mapping, values);
    return { components, missing, preview: renderPreview(tpl.components, mapping, values) };
  }

  /* ── Envois à la main (inbox, relances) ───────────────────────────── */

  /** Modèle envoyé depuis l'inbox (fenêtre de 24 h fermée) : valeurs du dossier relié + valeurs saisies. */
  async sendTemplateFromInbox(conversationId: string, caller: Caller, body: Record<string, unknown>) {
    const conv = await this.store.conversation(conversationId);
    if (!conv || conv.channel !== "whatsapp") throw notFound("conversation_not_found", "Conversation WhatsApp introuvable.");
    if ((await this.sender.provider()) === "wweb") throw badRequest("WhatsApp Web : pas de modèle Meta. Écrivez directement votre message dans la conversation.", "wa_no_templates");
    const contact = await this.store.contact(conv.contact_id);
    if (!contact) throw notFound("contact_not_found", "Contact introuvable.");
    const tpl = await this.store.template(String(body.name ?? ""), String(body.language ?? "fr"));
    if (!tpl || tpl.status !== "APPROVED") throw badRequest("Modèle introuvable ou non approuvé par Meta.");
    const consent = this.consentIssue(contact, tpl.category);
    if (consent) throw badRequest(consent === "no_marketing_opt_in" || consent === "marketing_stopped" ? "Modèle MARKETING : le client n'a pas accepté les offres (ou les a arrêtées)." : "Le client n'a pas accepté le suivi de dossier sur WhatsApp.");
    const ready = await this.sender.ready();
    if (!ready.ok) throw badRequest(`WhatsApp indisponible : ${ready.reason}.`);
    let values: Record<string, string> = { ...this.agencyValues(await this.agency.get()), client_first_name: firstName(contact.profile_name), client_name: contact.profile_name ?? "" };
    if (conv.reservation_id) {
      const row = await this.docs.findRow("reservations", conv.reservation_id).catch(() => null);
      if (row) values = { ...values, ...(await this.reservationValues(toDocument(row))) };
    }
    const manual = body.values && typeof body.values === "object" ? (body.values as Record<string, unknown>) : {};
    for (const [k, v] of Object.entries(manual)) if (typeof v === "string" && v.trim()) values[k] = v.trim().slice(0, 500);
    const built = this.buildFor(tpl, values);
    if (built.missing.length) throw badRequest(`Variables sans valeur : ${built.missing.join(", ")}.`);
    const { message, result } = await this.sender.sendTemplate(conv, contact, { name: tpl.name, language: tpl.language, category: tpl.category, components: built.components, preview: built.preview }, { origin: "human_dashboard", authorId: caller.id, authorName: caller.name });
    if (!result.ok) throw badRequest(`Modèle non envoyé : ${result.message}`);
    await this.chat.humanRepliedElsewhere(conv);
    await this.audit?.record({ caller, collection: "chat_conversations", documentId: conv.id, action: "whatsapp", message: `Modèle WhatsApp « ${tpl.name} » envoyé depuis l'inbox` });
    return { message: { id: message.id, status: message.status } };
  }

  /** Relance « réservation abandonnée » sur WhatsApp (Suivi → Relances) : modèle MARKETING, accord « offres » obligatoire. */
  async abandonFollowup(userId: string, packageId: string, caller: Caller) {
    const raw = await this.store.settings();
    const cfg = parseTriggers(raw.triggers).booking_abandoned;
    const wweb = parseConnection(raw.connection).provider === "wweb";
    if (wweb && !(await this.sender.wweb?.settings())?.guardrails.allowMarketing) {
      throw badRequest("Relances commerciales désactivées sur WhatsApp Web (garde-fou anti-blocage) : WhatsApp → Automatisations → Garde-fous.", "marketing_disabled_wweb");
    }
    if (!wweb && !cfg.template) throw badRequest("Choisissez un modèle pour « Réservation abandonnée » dans WhatsApp → Automatisations.");
    const contact = await this.store.contactByUser(userId);
    if (!contact) throw badRequest("Ce client n'a pas de contact WhatsApp (aucun numéro avec accord).");
    const consent = this.consentIssue(contact, "MARKETING");
    if (consent) throw badRequest(consent === "marketing_stopped" ? "Le client a arrêté les offres dans WhatsApp." : "Le client n'a pas accepté de recevoir des offres sur WhatsApp.");
    const pkg = await this.docs.findRow("products", packageId).catch(() => null) as Row | null;
    const agency = await this.agency.get();
    const title = String(pkg?.data.title ?? "");
    const values = { ...this.agencyValues(agency), client_first_name: firstName(contact.profile_name), client_name: contact.profile_name ?? "", package_title: title, package_url: `${this.site(agency)}${packagePath(packageId, title)}` };
    const row = await this.store.enqueue({
      dedupe_key: `booking_abandoned:${userId}:${packageId}:${todayIso()}`, trigger: "booking_abandoned", contact_id: contact.id, template_name: wweb ? WWEB_TEXT : cfg.template, language: cfg.language,
      category: "MARKETING", payload: { values }, scheduled_for: nextSendTime(parseQuietHours((await this.store.settings()).quiet_hours), new Date(this.now())), created_by: caller.id,
    });
    if (!row) throw badRequest("Relance WhatsApp déjà envoyée aujourd'hui pour ce voyage.");
    await this.audit?.record({ caller, collection: "users", documentId: userId, action: "whatsapp", message: `Relance WhatsApp « réservation abandonnée » mise en file (${title || packageId})` });
    return { queued: true };
  }

  /* ── Réglages ─────────────────────────────────────────────────────── */

  async connectionView() {
    const conn = parseConnection((await this.store.settings()).connection);
    const key = await this.secrets.describe("KAPSO_API_KEY");
    const secret = await this.secrets.describe("KAPSO_WEBHOOK_SECRET");
    const last = await this.store.query<{ received_at: Date }>("SELECT received_at FROM wa_webhook_events ORDER BY received_at DESC LIMIT 1");
    return {
      ...conn, apiKeyConfigured: key.configured, webhookSecretConfigured: secret.configured, lastWebhookAt: last.rows[0]?.received_at?.toISOString?.() ?? null,
      wwebConfigured: !!this.sender.wweb?.configured(),
      // Mise en route : appareil connecté ? (seulement si WhatsApp Web est le fournisseur actif)
      wwebState: conn.provider === "wweb" && this.sender.wweb?.configured() ? await this.sender.wweb.client.status().then((s) => s.state, () => null) : null,
    };
  }
}

/** Message affiché au dashboard quand Kapso refuse la lecture des modèles. */
export function templatesSyncError(message: string, status?: number): string {
  if (/sandbox/i.test(message)) {
    return "Numéro sandbox Kapso : les modèles de message ne sont pas disponibles. Connectez le numéro de l'agence (Kapso › WhatsApp › Phone numbers), puis renseignez son identifiant et le WABA ID dans la connexion WhatsApp.";
  }
  if (status === 401 || status === 403) return "Kapso refuse l'accès aux modèles : vérifiez la clé Kapso et le WABA ID de la connexion WhatsApp.";
  if (status === 404) return "Compte WhatsApp Business introuvable chez Kapso : vérifiez le WABA ID de la connexion WhatsApp.";
  return `Kapso n'a pas pu lister les modèles${status ? ` (erreur ${status})` : ""} : réessayez dans quelques minutes.`;
}

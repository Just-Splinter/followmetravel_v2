// Outils des tests WhatsApp / chat : ChatStore en mémoire (mêmes méthodes
// que la version SQL, avec les mêmes règles de dédoublonnage), faux client
// Kapso, faux LLM (AiService.toolTurn), services assemblés sans Nest.
import { vi } from "vitest";
import type { Caller } from "../src/collections/policies";
import type { DbService } from "../src/db/db.service";
import { uniqueId } from "../src/common/ids";
import { normalizePhone, type Channel } from "../src/chat/chat.core";
import {
  ChatStore, type ContactRow, type ConversationRow, type KnowledgeRow, type MessageRow, type NewMessage, type OutboxRow, type RunRow, type TemplateRow,
} from "../src/chat/chat.store";
import type { KapsoApi, SendResult } from "../src/whatsapp/kapso.client";

export const ADMIN: Caller = { id: "admin1", name: "Admin", roles: ["admin"], isAdmin: true, isStaff: true };
export const AGENT: Caller = { id: "agent1", name: "Nadia Conseillère", roles: ["agent"], isAdmin: false, isStaff: true };

const contactDefaults = (id: string): ContactRow => ({
  id, bsuid: null, parent_bsuid: null, username: null, wa_id: null, phone_e164: null, web_visitor_id: null, profile_name: null, email: null, user_id: null,
  client_id: null, lang: null, interests: [], last_inbound_at: null, utility_opt_in_at: null, utility_opt_in_source: null, utility_opt_in_proof: null,
  utility_opt_out_at: null, marketing_opt_in_at: null, marketing_opt_in_source: null, marketing_opt_in_proof: null, marketing_status: "unknown",
  marketing_pref_seq: null, blocked: false, tags: [], created_at: new Date(), updated_at: new Date(),
});

const convDefaults = (id: string, contactId: string, channel: Channel): ConversationRow => ({
  id, channel, kapso_id: null, contact_id: contactId, status: "open", owner: "agent", assigned_to: null, agent_paused_until: null, agent_disabled: false,
  agent_due_at: null, agent_running_since: null, csw_expires_at: null, source: channel, ref_code: null, package_id: null, web_session_id: null, page: null,
  reservation_id: null, intent: null, summary: null, handoff_reason: null, handoff_at: null, callback_at: null, lead_client_id: null, booking_links: 0, unread: 0,
  last_message_at: null, last_inbound_at: null, last_outbound_at: null, first_response_at: null, first_agent_response_at: null, first_human_response_at: null,
  sla_notified_for: null, created_at: new Date(), updated_at: new Date(),
});

let seq = 0;
const nextId = () => `${uniqueId().slice(0, 12)}${String(++seq).padStart(8, "0")}`;

export class MemStore extends ChatStore {
  values: Record<string, unknown> = {};
  contacts: ContactRow[] = [];
  convs: ConversationRow[] = [];
  msgs: MessageRow[] = [];
  runRows: RunRow[] = [];
  kb: KnowledgeRow[] = [];
  refs: { code: string; package_id: string | null; session_id: string | null; page: string | null; departure: string | null; pax: number | null }[] = [];
  tpls: TemplateRow[] = [];
  box: OutboxRow[] = [];
  hooks = new Map<string, { event: string; payload: unknown; status: string; attempts: number }>();

  constructor() {
    super(null as unknown as DbService);
  }

  override async settings() {
    return this.values;
  }
  override async setSetting(key: string, value: unknown) {
    this.values = { ...this.values, [key]: value };
  }

  override async contact(id: string) {
    return this.contacts.find((c) => c.id === id) ?? null;
  }
  override async contactByPhone(phone: string) {
    return this.contacts.find((c) => c.phone_e164 === phone) ?? null;
  }
  override async contactByUser(userId: string) {
    return this.contacts.find((c) => c.user_id === userId) ?? null;
  }
  override async upsertWaContact(i: { bsuid: string | null; parentBsuid?: string | null; phone: string | null; username?: string | null; name?: string | null }) {
    const phone = normalizePhone(i.phone ? (String(i.phone).startsWith("+") ? i.phone : `+${i.phone}`) : null);
    let found = i.bsuid ? this.contacts.find((c) => c.bsuid === i.bsuid) : undefined;
    if (!found && phone) found = this.contacts.find((c) => c.phone_e164 === phone && (!c.bsuid || !i.bsuid));
    if (found) {
      if (i.bsuid && !found.bsuid) found.bsuid = i.bsuid;
      if (phone && !found.phone_e164) found.phone_e164 = phone;
      if (i.name && !found.profile_name) found.profile_name = i.name;
      return found;
    }
    const c = { ...contactDefaults(nextId()), bsuid: i.bsuid, phone_e164: phone, profile_name: i.name ?? null, username: i.username ?? null };
    this.contacts.push(c);
    return c;
  }
  override async upsertWebContact(visitorId: string) {
    const found = this.contacts.find((c) => c.web_visitor_id === visitorId);
    if (found) return found;
    const c = { ...contactDefaults(nextId()), web_visitor_id: visitorId };
    this.contacts.push(c);
    return c;
  }
  override async upsertPhoneContact(phone: string, extra: { name?: string | null; email?: string | null; userId?: string | null } = {}) {
    const found = this.contacts.find((c) => c.phone_e164 === phone);
    if (found) {
      if (extra.userId && !found.user_id) found.user_id = extra.userId;
      return found;
    }
    const c = { ...contactDefaults(nextId()), phone_e164: phone, profile_name: extra.name ?? null, email: extra.email ?? null, user_id: extra.userId ?? null };
    this.contacts.push(c);
    return c;
  }
  override async updateContact(id: string, patch: Record<string, unknown>) {
    const c = this.contacts.find((x) => x.id === id)!;
    Object.assign(c, patch, { updated_at: new Date() });
    return c;
  }

  override async conversation(id: string) {
    return this.convs.find((c) => c.id === id) ?? null;
  }
  override async openConversation(contactId: string, channel: Channel, extra: Partial<ConversationRow> = {}) {
    const open = this.convs.find((c) => c.contact_id === contactId && c.channel === channel && c.status === "open");
    if (open) return { conv: open, created: false };
    const conv = { ...convDefaults(nextId(), contactId, channel), kapso_id: extra.kapso_id ?? null, source: extra.source ?? channel, page: extra.page ?? null };
    this.convs.push(conv);
    return { conv, created: true };
  }
  override async updateConversation(id: string, patch: Record<string, unknown>) {
    const c = this.convs.find((x) => x.id === id)!;
    Object.assign(c, patch, { updated_at: new Date() });
    return { ...c };
  }
  override async claimDueTurns() {
    const due = this.convs.filter((c) => c.agent_due_at && new Date(c.agent_due_at).getTime() <= Date.now() + 60_000);
    for (const c of due) Object.assign(c, { agent_due_at: null, agent_running_since: new Date() });
    return due.map((c) => ({ ...c }));
  }

  override async insertMessage(m: NewMessage) {
    const dup = (m.wamid && this.msgs.find((x) => x.wamid === m.wamid)) || (m.client_msg_id && this.msgs.find((x) => x.conversation_id === m.conversation_id && x.client_msg_id === m.client_msg_id));
    if (dup) return { message: dup, inserted: false };
    const row: MessageRow = {
      id: nextId(), wamid: null, client_msg_id: null, type: "text", body: "", media_url: null, media_key: null, media_type: null, transcript: null, template_name: null,
      category: null, status: "received", error_code: null, error_title: null, author_id: null, author_name: null, agent_run_id: null, sent_at: null, delivered_at: null,
      read_at: null, ...m, created_at: m.created_at ? new Date(m.created_at) : new Date(Date.now() + this.msgs.length),
    } as MessageRow;
    this.msgs.push(row);
    return { message: row, inserted: true };
  }
  override async messageByWamid(wamid: string) {
    return this.msgs.find((m) => m.wamid === wamid) ?? null;
  }
  override async updateMessage(id: string, patch: Partial<MessageRow>) {
    Object.assign(this.msgs.find((m) => m.id === id)!, patch);
  }
  override async messages(conversationId: string, o: { includeNotes?: boolean } = {}) {
    return this.msgs.filter((m) => m.conversation_id === conversationId && (o.includeNotes || m.direction !== "note")).sort((a, b) => a.created_at.getTime() - b.created_at.getTime());
  }
  override async inboundCountSince(contactId: string) {
    const ids = new Set(this.convs.filter((c) => c.contact_id === contactId).map((c) => c.id));
    return this.runRows.filter((r) => r.conversation_id && ids.has(r.conversation_id) && r.mode !== "simulation").length;
  }

  override async insertRun(r: Partial<RunRow> & Pick<RunRow, "channel" | "mode">) {
    const row: RunRow = {
      id: nextId(), conversation_id: null, input: {}, tool_calls: [], proposed_reply: null, final_reply: null, intent: null, lang: null, decision: "pending",
      decided_by: null, decided_at: null, validator: {}, handoff_reason: null, provider: null, model: null, tokens_in: 0, tokens_out: 0, cost_usd: null,
      latency_ms: null, error: null, created_at: new Date(), ...r,
    } as RunRow;
    this.runRows.push(row);
    return row;
  }
  override async updateRun(id: string, patch: Partial<RunRow>) {
    const r = this.runRows.find((x) => x.id === id)!;
    Object.assign(r, patch);
    return r;
  }
  override async decideRun(id: string, patch: Partial<RunRow>) {
    const r = this.runRows.find((x) => x.id === id && x.decision === "pending");
    if (!r) return null;
    Object.assign(r, patch);
    return r;
  }
  override async run(id: string) {
    return this.runRows.find((r) => r.id === id) ?? null;
  }
  override async runs(o: { conversationId?: string; decision?: string }) {
    return this.runRows.filter((r) => (!o.conversationId || r.conversation_id === o.conversationId) && (!o.decision || r.decision === o.decision)).reverse();
  }
  override async supersedePending(conversationId: string, exceptId: string) {
    for (const r of this.runRows) if (r.conversation_id === conversationId && r.decision === "pending" && r.id !== exceptId) r.decision = "superseded";
  }

  override async knowledge(validatedOnly = false) {
    return this.kb.filter((k) => !validatedOnly || k.validated);
  }
  override async insertRef(r: { code: string; packageId: string | null; sessionId: string | null; page: string | null; departure: string | null; pax: number | null }) {
    if (this.refs.some((x) => x.code === r.code)) return false;
    this.refs.push({ code: r.code, package_id: r.packageId, session_id: r.sessionId, page: r.page, departure: r.departure, pax: r.pax });
    return true;
  }
  override async ref(code: string) {
    return this.refs.find((r) => r.code === code) ?? null;
  }

  override async templates() {
    return this.tpls;
  }
  override async template(name: string, language: string) {
    return this.tpls.find((t) => t.name === name && t.language === language) ?? null;
  }
  override async upsertTemplate(t: { metaId: string | null; name: string; language: string; category: string; status: string; quality: string | null; rejectedReason: string | null; components: unknown }) {
    const before = await this.template(t.name, t.language);
    const snapshot = before ? { ...before } : null;
    if (before) Object.assign(before, { status: t.status, quality: t.quality, components: t.components, category: t.category });
    else this.tpls.push({ id: nextId(), meta_id: t.metaId, name: t.name, language: t.language, category: t.category, status: t.status, quality: t.quality, rejected_reason: t.rejectedReason, components: t.components, mapping: [], synced_at: new Date(), updated_at: new Date() });
    return snapshot;
  }
  override async setTemplateMapping(name: string, language: string, mapping: unknown) {
    const t = await this.template(name, language);
    if (t) t.mapping = mapping;
    return t;
  }

  override async enqueue(o: Omit<Partial<OutboxRow>, "payload"> & { dedupe_key: string; payload: Record<string, unknown> }) {
    if (this.box.some((b) => b.dedupe_key === o.dedupe_key)) return null;
    const row = {
      id: nextId(), trigger: null, contact_id: null, reservation_id: null, template_name: null, language: null, category: null, status: "pending", attempts: 0,
      last_error: null, message_id: null, wamid: null, locked_at: null, created_by: null, created_at: new Date(), sent_at: null, ...o, scheduled_for: o.scheduled_for ?? new Date(),
    } as OutboxRow;
    this.box.push(row);
    return row;
  }
  override async claimOutbox(limit = 10) {
    const due = this.box.filter((b) => b.status === "pending" && b.scheduled_for.getTime() <= Date.now() + 1000).slice(0, limit);
    for (const b of due) Object.assign(b, { status: "sending", attempts: b.attempts + 1 });
    return due;
  }
  override async finishOutbox(id: string, patch: { status: string; last_error?: string | null; wamid?: string | null; scheduled_for?: Date }) {
    const b = this.box.find((x) => x.id === id)!;
    Object.assign(b, { status: patch.status, last_error: patch.last_error ?? null, ...(patch.wamid ? { wamid: patch.wamid } : {}), ...(patch.scheduled_for ? { scheduled_for: patch.scheduled_for } : {}) });
  }

  private wwebSent() {
    return this.msgs.filter((m) => m.wamid?.startsWith("wweb:") && m.direction === "out" && (m.origin === "system" || m.origin === "campaign") && m.sent_at);
  }
  override async wwebSentSince(since: Date) {
    return this.wwebSent().filter((m) => m.sent_at!.getTime() >= since.getTime()).length;
  }
  override async wwebLastSentAt() {
    const t = Math.max(0, ...this.wwebSent().map((m) => m.sent_at!.getTime()));
    return t ? new Date(t) : null;
  }

  override async recordWebhook(key: string, event: string, payload: unknown) {
    if (this.hooks.has(key)) return false;
    this.hooks.set(key, { event, payload, status: "received", attempts: 0 });
    return true;
  }
  override async claimWebhook(key: string) {
    const h = this.hooks.get(key);
    if (!h || h.status === "done" || h.status === "processing") return null;
    h.status = "processing";
    h.attempts++;
    return { event: h.event, payload: h.payload };
  }
  override async finishWebhook(key: string, ok: boolean) {
    this.hooks.get(key)!.status = ok ? "done" : "failed";
  }
  override async staleWebhooks() {
    return [];
  }
  override async purgeWebhooks() {}
  override async tryLock<T>(_name: string, fn: () => Promise<T>) {
    return fn();
  }
  override query<T extends Record<string, any> = Record<string, any>>(): any {
    return Promise.resolve({ rows: [] as T[] });
  }
}

/* ── Faux Kapso ───────────────────────────────────────────────────────── */

export function fakeKapso(responses: SendResult[] = []) {
  const sent: { kind: string; to: unknown; body?: string; template?: unknown; marketing?: boolean }[] = [];
  let n = 0;
  const next = (): SendResult => responses.shift() ?? { ok: true, wamid: `wamid.out${++n}`, status: "accepted" };
  const api: KapsoApi = {
    sendText: vi.fn(async (_cfg, to, body) => {
      sent.push({ kind: "text", to, body });
      return next();
    }),
    sendTemplate: vi.fn(async (_cfg, to, template, marketing) => {
      sent.push({ kind: "template", to, template, marketing });
      return next();
    }),
    listTemplates: vi.fn(async () => ({ data: [], after: null })),
    listMessages: vi.fn(async () => ({ data: [], after: null })),
    ping: vi.fn(async () => ({ ok: true, status: 200, message: "ok" })),
  };
  return { api, sent };
}

/* ── Faux LLM ─────────────────────────────────────────────────────────── */

type Step = { content?: string; calls?: { name: string; args: Record<string, unknown> }[] };

/** AiService dont toolTurn rejoue un scénario (un pas par appel). */
export function fakeAi(steps: Step[]) {
  const seen: unknown[][] = [];
  let i = 0;
  return {
    seen,
    ai: {
      toolTurn: vi.fn(async (_feature: string, messages: unknown[]) => {
        seen.push(JSON.parse(JSON.stringify(messages)));
        const s = steps[Math.min(i++, steps.length - 1)];
        return {
          content: s.content ?? "",
          toolCalls: (s.calls ?? []).map((c, k) => ({ id: `call_${i}_${k}`, name: c.name, arguments: JSON.stringify(c.args) })),
          usage: { prompt: 1000, completion: 200 },
          provider: "deepseek",
          model: "deepseek-chat",
          fallback: false,
        };
      }),
    },
  };
}

export const reply = (text: string, intent = "pricing", lang = "fr"): Step => ({ calls: [{ name: "reply", args: { text, intent, lang } }] });

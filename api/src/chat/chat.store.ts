import { Injectable } from "@nestjs/common";
import { uniqueId } from "../common/ids";
import { DbService } from "../db/db.service";
import { normalizePhone, type Channel } from "./chat.core";

/**
 * Accès SQL des conversations (tables chat_* et wa_* de la migration
 * 013_whatsapp.sql). Aucune règle métier ici : seulement des lectures et
 * écritures, avec les verrous qui comptent quand deux pods tournent
 * (clés uniques, FOR UPDATE SKIP LOCKED). Les tests remplacent ce service
 * par une version en mémoire (api/test/chat.helpers.ts).
 */

export interface ContactRow {
  id: string;
  bsuid: string | null;
  parent_bsuid: string | null;
  username: string | null;
  wa_id: string | null;
  phone_e164: string | null;
  web_visitor_id: string | null;
  profile_name: string | null;
  email: string | null;
  user_id: string | null;
  client_id: string | null;
  lang: string | null;
  interests: unknown;
  last_inbound_at: Date | null;
  utility_opt_in_at: Date | null;
  utility_opt_in_source: string | null;
  utility_opt_in_proof: string | null;
  utility_opt_out_at: Date | null;
  marketing_opt_in_at: Date | null;
  marketing_opt_in_source: string | null;
  marketing_opt_in_proof: string | null;
  marketing_status: string;
  marketing_pref_seq: number | null;
  blocked: boolean;
  tags: unknown;
  created_at: Date;
  updated_at: Date;
}

export interface ConversationRow {
  id: string;
  channel: Channel;
  kapso_id: string | null;
  contact_id: string;
  status: string;
  owner: string;
  assigned_to: string | null;
  agent_paused_until: Date | null;
  agent_disabled: boolean;
  agent_due_at: Date | null;
  agent_running_since: Date | null;
  csw_expires_at: Date | null;
  source: string | null;
  ref_code: string | null;
  package_id: string | null;
  web_session_id: string | null;
  page: string | null;
  reservation_id: string | null;
  intent: string | null;
  summary: string | null;
  handoff_reason: string | null;
  handoff_at: Date | null;
  callback_at: Date | null;
  lead_client_id: string | null;
  booking_links: number;
  unread: number;
  last_message_at: Date | null;
  last_inbound_at: Date | null;
  last_outbound_at: Date | null;
  first_response_at: Date | null;
  first_agent_response_at: Date | null;
  first_human_response_at: Date | null;
  sla_notified_for: Date | null;
  /** Concierge du site : envie, période, voyageurs, budget, cartes montrées, pages vues (migration 017). */
  brief?: unknown;
  created_at: Date;
  updated_at: Date;
}

export interface MessageRow {
  id: string;
  conversation_id: string;
  channel: Channel;
  wamid: string | null;
  client_msg_id: string | null;
  direction: "in" | "out" | "note";
  type: string;
  body: string;
  media_url: string | null;
  media_key: string | null;
  media_type: string | null;
  /** Nom du fichier envoyé (programme, document du dossier). */
  media_name: string | null;
  transcript: string | null;
  template_name: string | null;
  category: string | null;
  status: string;
  error_code: string | null;
  error_title: string | null;
  origin: string;
  author_id: string | null;
  author_name: string | null;
  agent_run_id: string | null;
  /** Cartes d'offres construites par le serveur (jamais par l'IA) et question à puces (migration 017). */
  cards?: unknown;
  ask?: unknown;
  created_at: Date;
  sent_at: Date | null;
  delivered_at: Date | null;
  read_at: Date | null;
}

export interface RunRow {
  id: string;
  conversation_id: string | null;
  channel: Channel;
  mode: string;
  input: unknown;
  tool_calls: unknown;
  proposed_reply: string | null;
  final_reply: string | null;
  intent: string | null;
  lang: string | null;
  decision: string;
  decided_by: string | null;
  decided_at: Date | null;
  validator: unknown;
  handoff_reason: string | null;
  provider: string | null;
  model: string | null;
  tokens_in: number;
  tokens_out: number;
  cost_usd: string | number | null;
  latency_ms: number | null;
  error: string | null;
  created_at: Date;
}

export interface TemplateRow {
  id: string;
  meta_id: string | null;
  name: string;
  language: string;
  category: string;
  status: string;
  quality: string | null;
  rejected_reason: string | null;
  components: unknown;
  mapping: unknown;
  synced_at: Date | null;
  updated_at: Date;
}

export interface OutboxRow {
  id: string;
  dedupe_key: string;
  trigger: string | null;
  contact_id: string | null;
  reservation_id: string | null;
  template_name: string | null;
  language: string | null;
  category: string | null;
  payload: Record<string, unknown>;
  scheduled_for: Date;
  status: string;
  attempts: number;
  last_error: string | null;
  message_id: string | null;
  wamid: string | null;
  locked_at: Date | null;
  created_by: string | null;
  created_at: Date;
  sent_at: Date | null;
}

export interface KnowledgeRow {
  id: string;
  topic: string;
  question: string;
  answer_fr: string;
  answer_ar: string;
  answer_darija: string;
  tags: unknown;
  validated: boolean;
  updated_at: Date;
  updated_by: string | null;
}

export interface RefRow {
  code: string;
  package_id: string | null;
  session_id: string | null;
  page: string | null;
  departure: string | null;
  pax: number | null;
}

export type NewMessage = Partial<MessageRow> & Pick<MessageRow, "conversation_id" | "channel" | "direction" | "origin">;

const SETTINGS_TTL_MS = 15_000;
const json = (v: unknown) => JSON.stringify(v ?? null);

/** Colonnes modifiables (liste blanche : un patch ne peut pas écrire autre chose). */
const CONTACT_COLS = new Set([
  "bsuid", "parent_bsuid", "username", "wa_id", "phone_e164", "web_visitor_id", "profile_name", "email", "user_id", "client_id", "lang",
  "interests", "last_inbound_at", "utility_opt_in_at", "utility_opt_in_source", "utility_opt_in_proof", "utility_opt_out_at",
  "marketing_opt_in_at", "marketing_opt_in_source", "marketing_opt_in_proof", "marketing_status", "marketing_pref_seq", "blocked", "tags",
]);
const CONV_COLS = new Set([
  "kapso_id", "status", "owner", "assigned_to", "agent_paused_until", "agent_disabled", "agent_due_at", "agent_running_since", "csw_expires_at",
  "source", "ref_code", "package_id", "web_session_id", "page", "reservation_id", "intent", "summary", "handoff_reason", "handoff_at", "callback_at",
  "lead_client_id", "booking_links", "unread", "last_message_at", "last_inbound_at", "last_outbound_at", "first_response_at",
  "first_agent_response_at", "first_human_response_at", "sla_notified_for", "contact_id", "brief",
]);
const RUN_COLS = new Set([
  "tool_calls", "proposed_reply", "final_reply", "intent", "lang", "decision", "decided_by", "decided_at", "validator", "handoff_reason",
  "provider", "model", "tokens_in", "tokens_out", "cost_usd", "latency_ms", "error", "input",
]);
const JSONB = new Set(["interests", "tags", "tool_calls", "validator", "input", "payload", "components", "mapping", "brief"]);

function setClause(patch: Record<string, unknown>, allowed: Set<string>, start = 2) {
  const keys = Object.keys(patch).filter((k) => allowed.has(k));
  const params = keys.map((k) => (JSONB.has(k) ? json(patch[k]) : patch[k]));
  const sql = keys.map((k, i) => `${k} = $${i + start}${JSONB.has(k) ? "::jsonb" : ""}`).join(", ");
  return { keys, params, sql };
}

export interface ConversationFilter {
  channel?: Channel;
  /** mine | unassigned | awaiting | outside | handoff | all */
  view?: string;
  userId?: string;
  q?: string;
  status?: string;
  limit?: number;
  before?: string | null;
}

@Injectable()
export class ChatStore {
  private settingsCache: { at: number; values: Record<string, unknown> } | null = null;
  now = () => Date.now();

  constructor(private readonly db: DbService) {}

  /* ── Réglages ─────────────────────────────────────────────────────── */

  async settings(): Promise<Record<string, unknown>> {
    if (this.settingsCache && this.now() - this.settingsCache.at < SETTINGS_TTL_MS) return this.settingsCache.values;
    const { rows } = await this.db.query<{ key: string; value: unknown }>("SELECT key, value FROM chat_settings");
    const values = Object.fromEntries(rows.map((r) => [r.key, r.value]));
    this.settingsCache = { at: this.now(), values };
    return values;
  }

  async setSetting(key: string, value: unknown, by: string | null) {
    await this.db.query(
      `INSERT INTO chat_settings (key, value, updated_at, updated_by) VALUES ($1, $2::jsonb, now(), $3)
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now(), updated_by = EXCLUDED.updated_by`,
      [key, json(value), by],
    );
    this.settingsCache = null;
  }

  /* ── Contacts ─────────────────────────────────────────────────────── */

  async contact(id: string): Promise<ContactRow | null> {
    const { rows } = await this.db.query<ContactRow>("SELECT * FROM chat_contacts WHERE id = $1", [id]);
    return rows[0] ?? null;
  }

  async contactByPhone(phone: string): Promise<ContactRow | null> {
    const { rows } = await this.db.query<ContactRow>("SELECT * FROM chat_contacts WHERE phone_e164 = $1 ORDER BY (bsuid IS NOT NULL) DESC, created_at LIMIT 1", [phone]);
    return rows[0] ?? null;
  }

  async contactByUser(userId: string): Promise<ContactRow | null> {
    const { rows } = await this.db.query<ContactRow>("SELECT * FROM chat_contacts WHERE user_id = $1 ORDER BY updated_at DESC LIMIT 1", [userId]);
    return rows[0] ?? null;
  }

  /**
   * Contact WhatsApp : BSUID d'abord, numéro ensuite. Un contact connu par
   * son seul numéro (consentement saisi sur le site) reçoit le BSUID à son
   * premier message. Deux pods : la clé unique sur bsuid départage.
   */
  async upsertWaContact(i: { bsuid: string | null; parentBsuid?: string | null; phone: string | null; username?: string | null; name?: string | null; waId?: string | null }): Promise<ContactRow> {
    const phone = normalizePhone(i.phone ? (String(i.phone).startsWith("+") ? i.phone : `+${i.phone}`) : null);
    let found: ContactRow | null = null;
    if (i.bsuid) found = (await this.db.query<ContactRow>("SELECT * FROM chat_contacts WHERE bsuid = $1", [i.bsuid])).rows[0] ?? null;
    if (!found && phone) {
      found = (await this.db.query<ContactRow>("SELECT * FROM chat_contacts WHERE phone_e164 = $1 AND (bsuid IS NULL OR $2::text IS NULL) ORDER BY created_at LIMIT 1", [phone, i.bsuid])).rows[0] ?? null;
    }
    if (found) {
      const patch: Record<string, unknown> = {};
      if (i.bsuid && !found.bsuid) patch.bsuid = i.bsuid;
      if (i.parentBsuid && found.parent_bsuid !== i.parentBsuid) patch.parent_bsuid = i.parentBsuid;
      if (phone && !found.phone_e164) patch.phone_e164 = phone;
      if (i.username && found.username !== i.username) patch.username = i.username;
      if (i.name && !found.profile_name) patch.profile_name = i.name;
      if (i.waId && !found.wa_id) patch.wa_id = i.waId;
      return Object.keys(patch).length ? this.updateContact(found.id, patch) : found;
    }
    const { rows } = await this.db.query<ContactRow>(
      `INSERT INTO chat_contacts (id, bsuid, parent_bsuid, username, wa_id, phone_e164, profile_name)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT (bsuid) DO UPDATE SET updated_at = now()
       RETURNING *`,
      [uniqueId(), i.bsuid, i.parentBsuid ?? null, i.username ?? null, i.waId ?? null, phone, i.name ?? null],
    );
    return rows[0];
  }

  async upsertWebContact(visitorId: string): Promise<ContactRow> {
    const { rows } = await this.db.query<ContactRow>(
      `INSERT INTO chat_contacts (id, web_visitor_id) VALUES ($1, $2)
       ON CONFLICT (web_visitor_id) DO UPDATE SET updated_at = chat_contacts.updated_at
       RETURNING *`,
      [uniqueId(), visitorId],
    );
    return rows[0];
  }

  /** Contact par numéro (créé s'il n'existe pas) — formulaires du site, espace client. */
  async upsertPhoneContact(phone: string, extra: { name?: string | null; email?: string | null; userId?: string | null } = {}): Promise<ContactRow> {
    const found = await this.contactByPhone(phone);
    if (found) {
      const patch: Record<string, unknown> = {};
      if (extra.name && !found.profile_name) patch.profile_name = extra.name;
      if (extra.email && !found.email) patch.email = extra.email;
      if (extra.userId && !found.user_id) patch.user_id = extra.userId;
      return Object.keys(patch).length ? this.updateContact(found.id, patch) : found;
    }
    const { rows } = await this.db.query<ContactRow>(
      "INSERT INTO chat_contacts (id, phone_e164, profile_name, email, user_id) VALUES ($1, $2, $3, $4, $5) RETURNING *",
      [uniqueId(), phone, extra.name ?? null, extra.email ?? null, extra.userId ?? null],
    );
    return rows[0];
  }

  /**
   * Consentements WhatsApp saisis sur le site (réservation, contact, espace
   * client) : une case cochée enregistre l'accord (date, source, texte
   * accepté) ; `revoke` (espace client) retire un accord décoché. Une case
   * non cochée sur un formulaire ne retire rien.
   */
  async recordConsent(
    phoneRaw: unknown,
    c: { utility?: boolean; marketing?: boolean; revoke?: boolean },
    source: string,
    proof: { utility?: string; marketing?: string },
    extra: { name?: string | null; email?: string | null; userId?: string | null } = {},
  ): Promise<ContactRow | null> {
    const phone = normalizePhone(phoneRaw);
    if (!phone || (!c.utility && !c.marketing && !c.revoke)) return null;
    const contact = await this.upsertPhoneContact(phone, extra);
    const now = new Date();
    const patch: Record<string, unknown> = {};
    if (c.utility) Object.assign(patch, { utility_opt_in_at: now, utility_opt_in_source: source, utility_opt_in_proof: String(proof.utility ?? "").slice(0, 500), utility_opt_out_at: null });
    else if (c.revoke && contact.utility_opt_in_at) patch.utility_opt_out_at = now;
    if (c.marketing) Object.assign(patch, { marketing_opt_in_at: now, marketing_opt_in_source: source, marketing_opt_in_proof: String(proof.marketing ?? "").slice(0, 500), marketing_status: "opted_in" });
    else if (c.revoke && contact.marketing_status === "opted_in") patch.marketing_status = "opted_out";
    return Object.keys(patch).length ? this.updateContact(contact.id, patch) : contact;
  }

  async updateContact(id: string, patch: Record<string, unknown>): Promise<ContactRow> {
    const { keys, params, sql } = setClause(patch, CONTACT_COLS);
    if (!keys.length) return (await this.contact(id))!;
    const { rows } = await this.db.query<ContactRow>(`UPDATE chat_contacts SET ${sql}, updated_at = now() WHERE id = $1 RETURNING *`, [id, ...params]);
    return rows[0];
  }

  async listContacts(q: { search?: string; consent?: string; limit?: number; offset?: number }) {
    const where: string[] = [];
    const params: unknown[] = [];
    if (q.search) {
      params.push(`%${q.search.toLowerCase()}%`);
      where.push(`(lower(coalesce(profile_name, '')) LIKE $${params.length} OR coalesce(phone_e164, '') LIKE $${params.length} OR lower(coalesce(email, '')) LIKE $${params.length})`);
    }
    if (q.consent === "utility") where.push("utility_opt_in_at IS NOT NULL AND utility_opt_out_at IS NULL");
    if (q.consent === "marketing") where.push("marketing_status = 'opted_in'");
    if (q.consent === "stopped") where.push("marketing_status IN ('stopped', 'opted_out')");
    const w = where.length ? `WHERE ${where.join(" AND ")}` : "";
    params.push(Math.min(200, q.limit ?? 50), q.offset ?? 0);
    const [rows, count] = await Promise.all([
      this.db.query<ContactRow>(`SELECT * FROM chat_contacts ${w} ORDER BY updated_at DESC LIMIT $${params.length - 1} OFFSET $${params.length}`, params),
      this.db.query<{ n: string }>(`SELECT count(*) AS n FROM chat_contacts ${w}`, params.slice(0, -2)),
    ]);
    return { total: Number(count.rows[0]?.n ?? 0), contacts: rows.rows };
  }

  /* ── Conversations ────────────────────────────────────────────────── */

  async conversation(id: string): Promise<ConversationRow | null> {
    const { rows } = await this.db.query<ConversationRow>("SELECT * FROM chat_conversations WHERE id = $1", [id]);
    return rows[0] ?? null;
  }

  /** Conversation ouverte du contact sur ce canal, ou une nouvelle. */
  async openConversation(contactId: string, channel: Channel, extra: Partial<ConversationRow> = {}): Promise<{ conv: ConversationRow; created: boolean }> {
    const { rows } = await this.db.query<ConversationRow>(
      "SELECT * FROM chat_conversations WHERE contact_id = $1 AND channel = $2 AND status = 'open' ORDER BY created_at DESC LIMIT 1",
      [contactId, channel],
    );
    if (rows[0]) {
      const patch: Record<string, unknown> = {};
      if (extra.kapso_id && rows[0].kapso_id !== extra.kapso_id) patch.kapso_id = extra.kapso_id;
      return { conv: Object.keys(patch).length ? await this.updateConversation(rows[0].id, patch) : rows[0], created: false };
    }
    const id = uniqueId();
    const ins = await this.db.query<ConversationRow>(
      `INSERT INTO chat_conversations (id, channel, contact_id, kapso_id, source, page, web_session_id, package_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       ON CONFLICT (kapso_id) DO UPDATE SET updated_at = now()
       RETURNING *`,
      [id, channel, contactId, extra.kapso_id ?? null, extra.source ?? channel, extra.page ?? null, extra.web_session_id ?? null, extra.package_id ?? null],
    );
    return { conv: ins.rows[0], created: ins.rows[0].id === id };
  }

  async updateConversation(id: string, patch: Record<string, unknown>): Promise<ConversationRow> {
    const { keys, params, sql } = setClause(patch, CONV_COLS);
    if (!keys.length) return (await this.conversation(id))!;
    const { rows } = await this.db.query<ConversationRow>(`UPDATE chat_conversations SET ${sql}, updated_at = now() WHERE id = $1 RETURNING *`, [id, ...params]);
    return rows[0];
  }

  /** Tours de l'agent arrivés à échéance, pris par CE pod seulement. */
  async claimDueTurns(limit = 5): Promise<ConversationRow[]> {
    const { rows } = await this.db.query<ConversationRow>(
      `UPDATE chat_conversations SET agent_due_at = NULL, agent_running_since = now(), updated_at = now()
       WHERE id IN (
         SELECT id FROM chat_conversations
         WHERE agent_due_at IS NOT NULL AND agent_due_at <= now()
           AND (agent_running_since IS NULL OR agent_running_since < now() - interval '3 minutes')
         ORDER BY agent_due_at LIMIT $1 FOR UPDATE SKIP LOCKED)
       RETURNING *`,
      [limit],
    );
    return rows;
  }

  async listConversations(f: ConversationFilter) {
    const where: string[] = [];
    const params: unknown[] = [];
    const p = (v: unknown) => {
      params.push(v);
      return `$${params.length}`;
    };
    if (f.channel) where.push(`c.channel = ${p(f.channel)}`);
    if (f.status) where.push(`c.status = ${p(f.status)}`);
    if (f.view === "mine" && f.userId) where.push(`c.assigned_to = ${p(f.userId)}`);
    if (f.view === "unassigned") where.push("c.assigned_to IS NULL AND c.status = 'open'");
    if (f.view === "awaiting") where.push("EXISTS (SELECT 1 FROM chat_agent_runs r WHERE r.conversation_id = c.id AND r.decision = 'pending')");
    if (f.view === "outside") where.push("c.channel = 'whatsapp' AND (c.csw_expires_at IS NULL OR c.csw_expires_at < now())");
    if (f.view === "handoff") where.push("c.handoff_at IS NOT NULL AND c.owner <> 'agent' AND c.status = 'open'");
    if (f.q) {
      const like = p(`%${f.q.toLowerCase()}%`);
      where.push(`(lower(coalesce(k.profile_name, '')) LIKE ${like} OR coalesce(k.phone_e164, '') LIKE ${like} OR lower(coalesce(c.summary, '')) LIKE ${like})`);
    }
    if (f.before) where.push(`c.last_message_at < ${p(f.before)}::timestamptz`);
    const w = where.length ? `WHERE ${where.join(" AND ")}` : "";
    const limit = p(Math.min(100, f.limit ?? 40));
    const { rows } = await this.db.query(
      `SELECT c.*, k.profile_name, k.phone_e164, k.username, k.bsuid, k.email AS contact_email, k.lang AS contact_lang,
              k.utility_opt_in_at, k.marketing_status, k.blocked,
              (SELECT body FROM chat_messages m WHERE m.conversation_id = c.id AND m.direction <> 'note' ORDER BY m.created_at DESC LIMIT 1) AS last_body,
              (SELECT count(*)::int FROM chat_agent_runs r WHERE r.conversation_id = c.id AND r.decision = 'pending') AS pending_suggestions
       FROM chat_conversations c JOIN chat_contacts k ON k.id = c.contact_id
       ${w} ORDER BY c.last_message_at DESC NULLS LAST LIMIT ${limit}`,
      params,
    );
    return rows;
  }

  /* ── Messages ─────────────────────────────────────────────────────── */

  /** Insère un message ; un wamid ou un client_msg_id déjà connu → rien (doublon de webhook, double envoi). */
  async insertMessage(m: NewMessage): Promise<{ message: MessageRow; inserted: boolean }> {
    const id = m.id ?? uniqueId();
    const { rows } = await this.db.query<MessageRow>(
      `INSERT INTO chat_messages (id, conversation_id, channel, wamid, client_msg_id, direction, type, body, media_url, media_key, media_type, transcript,
         template_name, category, status, error_code, error_title, origin, author_id, author_name, agent_run_id, created_at, sent_at, cards, ask, media_name)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, coalesce($22, now()), $23, $24::jsonb, $25::jsonb, $26)
       ON CONFLICT DO NOTHING RETURNING *`,
      [
        id, m.conversation_id, m.channel, m.wamid ?? null, m.client_msg_id ?? null, m.direction, m.type ?? "text", m.body ?? "", m.media_url ?? null,
        m.media_key ?? null, m.media_type ?? null, m.transcript ?? null, m.template_name ?? null, m.category ?? null, m.status ?? "received",
        m.error_code ?? null, m.error_title ?? null, m.origin, m.author_id ?? null, m.author_name ?? null, m.agent_run_id ?? null, m.created_at ?? null, m.sent_at ?? null,
        m.cards ? json(m.cards) : null, m.ask ? json(m.ask) : null, m.media_name ?? null,
      ],
    );
    if (rows[0]) return { message: rows[0], inserted: true };
    const existing = m.wamid
      ? await this.messageByWamid(m.wamid)
      : (await this.db.query<MessageRow>("SELECT * FROM chat_messages WHERE conversation_id = $1 AND client_msg_id = $2", [m.conversation_id, m.client_msg_id])).rows[0];
    return { message: existing!, inserted: false };
  }

  async messageByWamid(wamid: string): Promise<MessageRow | null> {
    const { rows } = await this.db.query<MessageRow>("SELECT * FROM chat_messages WHERE wamid = $1", [wamid]);
    return rows[0] ?? null;
  }

  async updateMessage(id: string, patch: Partial<MessageRow>): Promise<void> {
    const allowed = new Set(["wamid", "status", "error_code", "error_title", "sent_at", "delivered_at", "read_at", "transcript", "media_url"]);
    const { keys, params, sql } = setClause(patch as Record<string, unknown>, allowed);
    if (keys.length) await this.db.query(`UPDATE chat_messages SET ${sql} WHERE id = $1`, [id, ...params]);
  }

  async messages(conversationId: string, o: { after?: string | null; limit?: number; includeNotes?: boolean } = {}): Promise<MessageRow[]> {
    const params: unknown[] = [conversationId];
    let where = "conversation_id = $1";
    if (!o.includeNotes) where += " AND direction <> 'note'";
    if (o.after) {
      params.push(o.after);
      where += ` AND created_at > (SELECT created_at FROM chat_messages WHERE id = $${params.length})`;
    }
    params.push(Math.min(500, o.limit ?? 200));
    const { rows } = await this.db.query<MessageRow>(
      `SELECT * FROM (SELECT * FROM chat_messages WHERE ${where} ORDER BY created_at DESC LIMIT $${params.length}) t ORDER BY created_at`,
      params,
    );
    return rows;
  }

  /** Messages du contact (tous canaux) sur la dernière heure — plafond de l'agent. */
  async inboundCountSince(contactId: string, since: Date): Promise<number> {
    const { rows } = await this.db.query<{ n: string }>(
      `SELECT count(*) AS n FROM chat_agent_runs r JOIN chat_conversations c ON c.id = r.conversation_id
       WHERE c.contact_id = $1 AND r.created_at >= $2 AND r.mode <> 'simulation'`,
      [contactId, since],
    );
    return Number(rows[0]?.n ?? 0);
  }

  /* ── Exécutions de l'agent ────────────────────────────────────────── */

  async insertRun(r: Partial<RunRow> & Pick<RunRow, "channel" | "mode">): Promise<RunRow> {
    const { rows } = await this.db.query<RunRow>(
      `INSERT INTO chat_agent_runs (id, conversation_id, channel, mode, input, decision) VALUES ($1, $2, $3, $4, $5::jsonb, $6) RETURNING *`,
      [r.id ?? uniqueId(), r.conversation_id ?? null, r.channel, r.mode, json(r.input ?? {}), r.decision ?? "pending"],
    );
    return rows[0];
  }

  async updateRun(id: string, patch: Partial<RunRow>): Promise<RunRow> {
    const { keys, params, sql } = setClause(patch as Record<string, unknown>, RUN_COLS);
    if (!keys.length) return (await this.run(id))!;
    const { rows } = await this.db.query<RunRow>(`UPDATE chat_agent_runs SET ${sql} WHERE id = $1 RETURNING *`, [id, ...params]);
    return rows[0];
  }

  /** Décision sur une suggestion encore en attente : un seul membre l'emporte (deux clics, deux pods). */
  async decideRun(id: string, patch: Partial<RunRow>): Promise<RunRow | null> {
    const { keys, params, sql } = setClause(patch as Record<string, unknown>, RUN_COLS);
    if (!keys.length) return null;
    const { rows } = await this.db.query<RunRow>(`UPDATE chat_agent_runs SET ${sql} WHERE id = $1 AND decision = 'pending' RETURNING *`, [id, ...params]);
    return rows[0] ?? null;
  }

  async run(id: string): Promise<RunRow | null> {
    const { rows } = await this.db.query<RunRow>("SELECT * FROM chat_agent_runs WHERE id = $1", [id]);
    return rows[0] ?? null;
  }

  async runs(o: { conversationId?: string; decision?: string; limit?: number; before?: string | null }): Promise<RunRow[]> {
    const where: string[] = [];
    const params: unknown[] = [];
    if (o.conversationId) {
      params.push(o.conversationId);
      where.push(`conversation_id = $${params.length}`);
    }
    if (o.decision) {
      params.push(o.decision);
      where.push(`decision = $${params.length}`);
    }
    if (o.before) {
      params.push(o.before);
      where.push(`created_at < $${params.length}::timestamptz`);
    }
    params.push(Math.min(200, o.limit ?? 50));
    const { rows } = await this.db.query<RunRow>(
      `SELECT * FROM chat_agent_runs ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY created_at DESC LIMIT $${params.length}`,
      params,
    );
    return rows;
  }

  /** Les suggestions en attente d'une conversation sont remplacées par la nouvelle (une réponse par tour). */
  async supersedePending(conversationId: string, exceptId: string) {
    await this.db.query("UPDATE chat_agent_runs SET decision = 'superseded', decided_at = now() WHERE conversation_id = $1 AND decision = 'pending' AND id <> $2", [conversationId, exceptId]);
  }

  /* ── Base de connaissances ────────────────────────────────────────── */

  async knowledge(validatedOnly = false): Promise<KnowledgeRow[]> {
    const { rows } = await this.db.query<KnowledgeRow>(`SELECT * FROM chat_knowledge ${validatedOnly ? "WHERE validated" : ""} ORDER BY topic, question`);
    return rows;
  }

  async saveKnowledge(k: Partial<KnowledgeRow>, by: string): Promise<KnowledgeRow> {
    const { rows } = await this.db.query<KnowledgeRow>(
      `INSERT INTO chat_knowledge (id, topic, question, answer_fr, answer_ar, answer_darija, tags, validated, updated_at, updated_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, now(), $9)
       ON CONFLICT (id) DO UPDATE SET topic = EXCLUDED.topic, question = EXCLUDED.question, answer_fr = EXCLUDED.answer_fr,
         answer_ar = EXCLUDED.answer_ar, answer_darija = EXCLUDED.answer_darija, tags = EXCLUDED.tags, validated = EXCLUDED.validated,
         updated_at = now(), updated_by = EXCLUDED.updated_by
       RETURNING *`,
      [k.id ?? uniqueId(), k.topic, k.question, k.answer_fr ?? "", k.answer_ar ?? "", k.answer_darija ?? "", json(k.tags ?? []), !!k.validated, by],
    );
    return rows[0];
  }

  /**
   * Supprime des conversations ; leurs messages et les traces de l'assistant partent en cascade
   * (clés étrangères ON DELETE CASCADE). Le contact (numéro, consentements) est gardé.
   * Renvoie les ids réellement supprimés.
   */
  async deleteConversations(ids: string[]): Promise<string[]> {
    if (!ids.length) return [];
    const { rows } = await this.db.query<{ id: string }>("DELETE FROM chat_conversations WHERE id = ANY($1::text[]) RETURNING id", [ids]);
    return rows.map((r) => r.id);
  }

  async deleteKnowledge(id: string): Promise<boolean> {
    const res = await this.db.query("DELETE FROM chat_knowledge WHERE id = $1", [id]);
    return (res.rowCount ?? 0) > 0;
  }

  /* ── Codes [ref:…] ────────────────────────────────────────────────── */

  async insertRef(r: { code: string; packageId: string | null; sessionId: string | null; page: string | null; departure: string | null; pax: number | null }): Promise<boolean> {
    const res = await this.db.query(
      "INSERT INTO chat_refs (code, package_id, session_id, page, departure, pax) VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT (code) DO NOTHING",
      [r.code, r.packageId, r.sessionId, r.page, r.departure, r.pax],
    );
    return (res.rowCount ?? 0) > 0;
  }

  async ref(code: string): Promise<RefRow | null> {
    const { rows } = await this.db.query<RefRow>(
      "SELECT * FROM chat_refs WHERE code = $1 AND created_at > now() - interval '30 days'",
      [code],
    );
    return rows[0] ?? null;
  }

  /* ── Modèles WhatsApp ─────────────────────────────────────────────── */

  async templates(): Promise<TemplateRow[]> {
    const { rows } = await this.db.query<TemplateRow>("SELECT * FROM wa_templates ORDER BY name, language");
    return rows;
  }

  async template(name: string, language: string): Promise<TemplateRow | null> {
    const { rows } = await this.db.query<TemplateRow>("SELECT * FROM wa_templates WHERE name = $1 AND language = $2", [name, language]);
    return rows[0] ?? null;
  }

  /** Modèle synchronisé : statut, qualité et composants remplacés ; la correspondance des variables reste. Renvoie l'ancien statut. */
  async upsertTemplate(t: { metaId: string | null; name: string; language: string; category: string; status: string; quality: string | null; rejectedReason: string | null; components: unknown }) {
    const before = await this.template(t.name, t.language);
    await this.db.query(
      `INSERT INTO wa_templates (id, meta_id, name, language, category, status, quality, rejected_reason, components, synced_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, now(), now())
       ON CONFLICT (name, language) DO UPDATE SET meta_id = EXCLUDED.meta_id, category = EXCLUDED.category, status = EXCLUDED.status,
         quality = EXCLUDED.quality, rejected_reason = EXCLUDED.rejected_reason, components = EXCLUDED.components, synced_at = now(), updated_at = now()`,
      [uniqueId(), t.metaId, t.name, t.language, t.category, t.status, t.quality, t.rejectedReason, json(t.components)],
    );
    return before;
  }

  async setTemplateMapping(name: string, language: string, mapping: unknown): Promise<TemplateRow | null> {
    const { rows } = await this.db.query<TemplateRow>("UPDATE wa_templates SET mapping = $3::jsonb, updated_at = now() WHERE name = $1 AND language = $2 RETURNING *", [name, language, json(mapping)]);
    return rows[0] ?? null;
  }

  /* ── File d'envoi ─────────────────────────────────────────────────── */

  /** Ajoute un envoi ; la même clé de dédoublonnage → rien (null). */
  async enqueue(o: Omit<Partial<OutboxRow>, "payload"> & { dedupe_key: string; payload: Record<string, unknown> }): Promise<OutboxRow | null> {
    const { rows } = await this.db.query<OutboxRow>(
      `INSERT INTO wa_outbox (id, dedupe_key, trigger, contact_id, reservation_id, template_name, language, category, payload, scheduled_for, status, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, coalesce($10, now()), coalesce($11, 'pending'), $12)
       ON CONFLICT (dedupe_key) DO NOTHING RETURNING *`,
      [uniqueId(), o.dedupe_key, o.trigger ?? null, o.contact_id ?? null, o.reservation_id ?? null, o.template_name ?? null, o.language ?? null, o.category ?? null, json(o.payload), o.scheduled_for ?? null, o.status ?? null, o.created_by ?? null],
    );
    return rows[0] ?? null;
  }

  /** Envois dus, pris par CE pod (verrou de 5 minutes : un pod tombé en route ne bloque pas la file). */
  async claimOutbox(limit = 10): Promise<OutboxRow[]> {
    const { rows } = await this.db.query<OutboxRow>(
      `UPDATE wa_outbox SET status = 'sending', locked_at = now(), attempts = attempts + 1
       WHERE id IN (
         SELECT id FROM wa_outbox
         WHERE (status = 'pending' AND scheduled_for <= now()) OR (status = 'sending' AND locked_at < now() - interval '5 minutes')
         ORDER BY scheduled_for LIMIT $1 FOR UPDATE SKIP LOCKED)
       RETURNING *`,
      [limit],
    );
    return rows;
  }

  async finishOutbox(id: string, patch: { status: string; last_error?: string | null; wamid?: string | null; message_id?: string | null; scheduled_for?: Date }) {
    await this.db.query(
      `UPDATE wa_outbox SET status = $2, last_error = $3, wamid = coalesce($4, wamid), message_id = coalesce($5, message_id),
         scheduled_for = coalesce($6, scheduled_for), locked_at = NULL, sent_at = CASE WHEN $2 = 'sent' THEN now() ELSE sent_at END
       WHERE id = $1`,
      [id, patch.status, patch.last_error ?? null, patch.wamid ?? null, patch.message_id ?? null, patch.scheduled_for ?? null],
    );
  }

  /** Notifications automatiques parties par WhatsApp Web depuis `since` (plafonds anti-blocage, tous pods). */
  async wwebSentSince(since: Date): Promise<number> {
    const { rows } = await this.db.query<{ n: string }>(
      `SELECT count(*) AS n FROM chat_messages
       WHERE wamid LIKE 'wweb:%' AND direction = 'out' AND origin IN ('system', 'campaign') AND sent_at >= $1`,
      [since],
    );
    return Number(rows[0]?.n ?? 0);
  }

  /** Dernière notification automatique partie par WhatsApp Web (délai minimal entre deux envois). */
  async wwebLastSentAt(): Promise<Date | null> {
    const { rows } = await this.db.query<{ at: Date | null }>(
      "SELECT max(sent_at) AS at FROM chat_messages WHERE wamid LIKE 'wweb:%' AND direction = 'out' AND origin IN ('system', 'campaign') AND sent_at > now() - interval '1 day'",
    );
    return rows[0]?.at ?? null;
  }

  async outbox(o: { status?: string; limit?: number }) {
    const params: unknown[] = [];
    let where = "";
    if (o.status) {
      params.push(o.status);
      where = "WHERE o.status = $1";
    }
    params.push(Math.min(200, o.limit ?? 50));
    const { rows } = await this.db.query(
      `SELECT o.*, k.profile_name, k.phone_e164 FROM wa_outbox o LEFT JOIN chat_contacts k ON k.id = o.contact_id ${where} ORDER BY o.created_at DESC LIMIT $${params.length}`,
      params,
    );
    return rows;
  }

  /* ── Webhooks reçus ───────────────────────────────────────────────── */

  /** true : première réception de cette clé (à traiter) ; false : doublon. */
  async recordWebhook(key: string, event: string, payload: unknown): Promise<boolean> {
    const res = await this.db.query(
      "INSERT INTO wa_webhook_events (idempotency_key, event, payload) VALUES ($1, $2, $3::jsonb) ON CONFLICT (idempotency_key) DO NOTHING",
      [key, event, json(payload)],
    );
    return (res.rowCount ?? 0) > 0;
  }

  /** Prend un webhook à traiter (reçu, ou resté « processing » après la chute d'un pod). */
  async claimWebhook(key: string): Promise<{ event: string; payload: unknown } | null> {
    const { rows } = await this.db.query<{ event: string; payload: unknown }>(
      `UPDATE wa_webhook_events SET status = 'processing', attempts = attempts + 1
       WHERE idempotency_key = $1 AND (status = 'received' OR (status = 'processing' AND received_at < now() - interval '2 minutes') OR (status = 'failed' AND attempts < 5))
       RETURNING event, payload`,
      [key],
    );
    return rows[0] ?? null;
  }

  async finishWebhook(key: string, ok: boolean, error?: string) {
    await this.db.query("UPDATE wa_webhook_events SET status = $2, error = $3, processed_at = now() WHERE idempotency_key = $1", [key, ok ? "done" : "failed", error ?? null]);
  }

  async staleWebhooks(limit = 20): Promise<string[]> {
    const { rows } = await this.db.query<{ idempotency_key: string }>(
      `SELECT idempotency_key FROM wa_webhook_events
       WHERE (status IN ('received', 'processing') AND received_at < now() - interval '2 minutes') OR (status = 'failed' AND attempts < 5)
       ORDER BY received_at LIMIT $1`,
      [limit],
    );
    return rows.map((r) => r.idempotency_key);
  }

  /** Purge : webhooks traités de plus de 30 jours (le message, lui, reste dans chat_messages). */
  async purgeWebhooks() {
    await this.db.query("DELETE FROM wa_webhook_events WHERE status = 'done' AND received_at < now() - interval '30 days'");
  }

  /** Verrou consultatif non bloquant (une tâche à la fois sur l'ensemble des pods). */
  async tryLock<T>(name: string, fn: () => Promise<T>): Promise<T | null> {
    const client = await this.db.pool.connect();
    try {
      const { rows } = await client.query<{ ok: boolean }>("SELECT pg_try_advisory_lock(hashtext($1)) AS ok", [name]);
      if (!rows[0]?.ok) return null;
      try {
        return await fn();
      } finally {
        await client.query("SELECT pg_advisory_unlock(hashtext($1))", [name]).catch(() => {});
      }
    } finally {
      client.release();
    }
  }

  /** Requête libre (statistiques) — lecture seule, appelée par ChatStatsService. */
  query<T extends Record<string, any> = Record<string, any>>(sql: string, params: unknown[] = []) {
    return this.db.query<T>(sql, params);
  }
}

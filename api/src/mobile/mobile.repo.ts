import { Injectable } from "@nestjs/common";
import type { PoolClient } from "pg";
import { DocumentsService, type Row } from "../collections/documents.service";
import { ApiError, notFound } from "../common/errors";
import { DbService } from "../db/db.service";

/**
 * Accès SQL des écrans de l'app mobile (aucune règle métier ici). Chaque
 * requête porte un commentaire `/* mobile:… *\/` ; les tests remplacent ce
 * service par une version en mémoire (api/test/mobile.helpers.ts) et les
 * requêtes elles-mêmes sont rejouées sur un vrai PostgreSQL par
 * api/test/mobile.pg.test.ts (si TEST_DATABASE_URL est défini).
 */

export interface PaymentRef {
  client_ref: string;
  reservation_id: string;
  payment_id: string;
  amount: string | number;
  method: string;
  paid_on: string | Date;
  receipt_file_id: string | null;
  created_by: string | null;
  created_at: Date;
}

export interface QuoteRow {
  id: string;
  prospect_id: string | null;
  package_id: string;
  departure_from: string | null;
  total: string | number;
  data: Record<string, any>;
  booking_url: string | null;
  created_by: string | null;
  created_by_name: string | null;
  created_at: Date;
  sent_at: Date | null;
  sent_channel: string | null;
}

export interface ApprovalRow {
  id: string;
  kind: "discount" | "cancel";
  reservation_id: string;
  status: string;
  payload: Record<string, any>;
  requested_by: string | null;
  requested_by_name: string | null;
  created_at: Date;
  decided_by: string | null;
  decided_by_name: string | null;
  decided_at: Date | null;
  decision_note: string | null;
}

export interface PendingReply {
  id: string;
  conversation_id: string;
  channel: string;
  decision: string;
  proposed_reply: string | null;
  intent: string | null;
  validator: unknown;
  created_at: Date;
  contact_name: string | null;
  phone: string | null;
  csw_expires_at: Date | null;
  assigned_to: string | null;
  reservation_id: string | null;
  /** Dernier message du client avant la suggestion (texte, ou transcription d'un audio). */
  incoming_text: string | null;
  incoming_at: Date | null;
}

/** Transaction verrouillée sur un dossier (encaissement idempotent). */
export interface PaymentTx {
  reservation: Row;
  paymentByRef(ref: string): Promise<PaymentRef | null>;
  /** false : la clé existe déjà (autre pod plus rapide). */
  insertRef(r: Omit<PaymentRef, "created_at">): Promise<boolean>;
  patchReservation(patch: Record<string, unknown>): Promise<void>;
}

/**
 * Champs des réservations lus par les écrans de l'app (liste, compteurs, Aujourd'hui, catalogue) :
 * résumé, finances (échéancier, solde J-x) et parcours de réservation (file « À étudier »,
 * échéances, reçus). Un champ lu par ces calculs et absent d'ici est invisible pour l'app : les
 * tests passent leurs dossiers par `compactReservation` pour le prouver.
 */
export const RES_COMPACT_FIELDS = [
  "status", "ref", "userName", "userEmail", "userId", "packageId", "packageTitle", "dateFrom", "dateTo",
  "travelStart", "travelEnd", "totalPax", "totalEstimate", "payments", "schedule", "participants", "assignedTo",
  "openedAt", "source", "quoteId", "category", "kind",
  // Demandes d'avis après le retour (une seule par client).
  "reviewRequestedAt",
  // Parcours de réservation (docs/parcours-reservation.md).
  "bookingFlow", "bookingStep", "reviewDueAt", "paymentDueAt", "balanceDaysBeforeDeparture", "depositPercent", "offer", "paymentProofs", "cancellation",
] as const;

/** Même forme que la projection SQL : chaque champ présent, `null` quand le dossier ne l'a pas. */
export const compactReservation = (data: Record<string, unknown>): Record<string, unknown> =>
  Object.fromEntries(RES_COMPACT_FIELDS.map((k) => [k, data[k] ?? null]));

const RES_COMPACT = `jsonb_build_object(${RES_COMPACT_FIELDS.map((k) => `'${k}', data->'${k}'`).join(", ")})`;

@Injectable()
export class MobileRepo {
  constructor(
    private readonly db: DbService,
    private readonly docs: DocumentsService,
  ) {}

  /* ── Documents ────────────────────────────────────────────────────── */

  /** Toutes les réservations, réduites aux champs des écrans (liste, compteurs, Aujourd'hui). */
  async reservations(): Promise<Row[]> {
    const { rows } = await this.db.query<Row>(`/* mobile:reservations */ SELECT 'reservations' AS collection, id, ${RES_COMPACT} AS data, created_at, updated_at FROM documents WHERE collection = 'reservations'`);
    return rows;
  }

  /** Réservations d'un départ (package + date de départ figée, ou JJ/MM du package). */
  async reservationsOfPackage(packageId: string): Promise<Row[]> {
    const { rows } = await this.db.query<Row>(
      `/* mobile:reservations-of-package */ SELECT collection, id, data, created_at, updated_at FROM documents WHERE collection = 'reservations' AND data->>'packageId' = $1`,
      [packageId],
    );
    return rows;
  }

  /** Fiches clients (prospects et clients). */
  async clients(): Promise<Row[]> {
    const { rows } = await this.db.query<Row>(`/* mobile:clients */ SELECT collection, id, data, created_at, updated_at FROM documents WHERE collection = 'clients'`);
    return rows;
  }

  /** Packages et singletons du catalogue. */
  async products(): Promise<Row[]> {
    const { rows } = await this.db.query<Row>(`/* mobile:products */ SELECT collection, id, data, created_at, updated_at FROM documents WHERE collection = 'products'`);
    return rows;
  }

  findRow(collection: string, id: string): Promise<Row> {
    return this.docs.findRow(collection, id);
  }

  async findRowOrNull(collection: string, id: string): Promise<Row | null> {
    return this.docs.findRow(collection, id).catch(() => null);
  }

  async patch(collection: string, id: string, patch: Record<string, unknown>) {
    await this.docs.patch(collection, id, patch);
  }

  /** Lecture-modification-écriture sous verrou de ligne (voir DocumentsService.mutateLocked). */
  mutateLocked<T>(collection: string, id: string, fn: (row: Row) => Promise<{ patch: Record<string, unknown> | null; result: T }> | { patch: Record<string, unknown> | null; result: T }): Promise<T> {
    return this.docs.mutateLocked(collection, id, fn);
  }

  /** Retire des attributs d'un document (ex. lost d'un prospect relancé). */
  async unset(collection: string, id: string, keys: string[]) {
    await this.db.query(`/* mobile:unset */ UPDATE documents SET data = data - $3::text[], updated_at = now() WHERE collection = $1 AND id = $2`, [collection, id, keys]);
  }

  async insert(collection: string, id: string, data: Record<string, unknown>) {
    await this.docs.insert(collection, id, data);
  }

  /** Première ouverture d'une fiche par l'équipe (une seule fois, sans toucher à updated_at). */
  async markOpened(collection: string, id: string, at: string, by: string): Promise<boolean> {
    const { rows } = await this.db.query(
      `/* mobile:opened */ UPDATE documents SET data = data || jsonb_build_object('openedAt', $3::text, 'openedBy', $4::text)
       WHERE collection = $1 AND id = $2 AND NOT (data ? 'openedAt') RETURNING id`,
      [collection, id, at, by],
    );
    return rows.length > 0;
  }

  /** Changements de statut d'un dossier (journal), pour la frise des étapes. */
  async auditOf(collection: string, id: string, limit = 50) {
    const { rows } = await this.db.query<{ at: Date; user_name: string | null; action: string; changes: Record<string, unknown> | null; message: string | null }>(
      `/* mobile:audit-of */ SELECT at, user_name, action, changes, message FROM audit_log WHERE collection = $1 AND document_id = $2 ORDER BY at DESC, id DESC LIMIT $3`,
      [collection, id, limit],
    );
    return rows;
  }

  /** Fiche client d'un dossier : même email, sinon même téléphone (9 derniers chiffres). */
  async clientIdFor(email: string | null, phoneKey: string | null): Promise<string | null> {
    if (!email && !phoneKey) return null;
    const { rows } = await this.db.query<{ id: string }>(
      `/* mobile:client-of */ SELECT id FROM documents WHERE collection = 'clients'
         AND (($1::text IS NOT NULL AND lower(data->>'email') = $1) OR ($2::text IS NOT NULL AND right(regexp_replace(coalesce(data->>'phone', ''), '[^0-9]', '', 'g'), 9) = $2))
       ORDER BY (lower(data->>'email') = $1) DESC NULLS LAST, created_at LIMIT 1`,
      [email, phoneKey],
    );
    return rows[0]?.id ?? null;
  }

  async userNames(ids: string[]): Promise<Map<string, string>> {
    if (!ids.length) return new Map();
    const { rows } = await this.db.query<{ id: string; name: string; email: string }>(`/* mobile:user-names */ SELECT id, name, email FROM users WHERE id = ANY($1::text[])`, [ids]);
    return new Map(rows.map((r) => [r.id, r.name || r.email]));
  }

  async staffIds(): Promise<string[]> {
    const { rows } = await this.db.query<{ id: string }>(`/* mobile:staff-ids */ SELECT id FROM users WHERE status AND labels && ARRAY['admin','agent','accounting']::text[]`);
    return rows.map((r) => r.id);
  }

  /* ── Encaissements ────────────────────────────────────────────────── */

  async paymentByRef(ref: string): Promise<PaymentRef | null> {
    const { rows } = await this.db.query<PaymentRef>(`/* mobile:payment-ref */ SELECT * FROM reservation_payments WHERE client_ref = $1`, [ref]);
    return rows[0] ?? null;
  }

  /**
   * Transaction sur le dossier verrouillé (SELECT … FOR UPDATE) : deux
   * encaissements du même dossier (même clé ou non) passent l'un après
   * l'autre, sur un ou plusieurs pods ; la clé unique tranche en dernier.
   */
  async withReservationLock<T>(id: string, fn: (tx: PaymentTx) => Promise<T>): Promise<T> {
    return this.db.transaction(async (client: PoolClient) => {
      const { rows } = await client.query<Row>(
        `/* mobile:lock-reservation */ SELECT collection, id, data, created_at, updated_at FROM documents WHERE collection = 'reservations' AND id = $1 FOR UPDATE`,
        [id],
      );
      if (!rows[0]) throw notFound("document_not_found", "Dossier introuvable.");
      const tx: PaymentTx = {
        reservation: rows[0],
        paymentByRef: async (ref) => (await client.query<PaymentRef>(`/* mobile:payment-ref */ SELECT * FROM reservation_payments WHERE client_ref = $1`, [ref])).rows[0] ?? null,
        insertRef: async (r) => {
          const res = await client.query(
            `/* mobile:payment-insert */ INSERT INTO reservation_payments (client_ref, reservation_id, payment_id, amount, method, paid_on, receipt_file_id, created_by)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8) ON CONFLICT (client_ref) DO NOTHING RETURNING client_ref`,
            [r.client_ref, r.reservation_id, r.payment_id, r.amount, r.method, r.paid_on, r.receipt_file_id, r.created_by],
          );
          return (res.rowCount ?? 0) > 0;
        },
        patchReservation: async (patch) => {
          await client.query(`/* mobile:patch-locked */ UPDATE documents SET data = data || $2::jsonb, updated_at = now() WHERE collection = 'reservations' AND id = $1`, [id, JSON.stringify(patch)]);
        },
      };
      return fn(tx);
    });
  }

  /* ── Validations ──────────────────────────────────────────────────── */

  async pendingCounts(): Promise<{ replies: number; posts: number; campaigns: number; requests: number }> {
    const { rows } = await this.db.query<{ replies: number; posts: number; campaigns: number; requests: number }>(
      `/* mobile:pending-counts */ SELECT
        (SELECT count(*)::int FROM chat_agent_runs WHERE decision IN ('pending', 'blocked') AND conversation_id IS NOT NULL AND mode <> 'simulation') AS replies,
        (SELECT count(*)::int FROM social_posts WHERE status = 'pending') AS posts,
        (SELECT count(*)::int FROM push_messages WHERE kind = 'campaign' AND status = 'pending') AS campaigns,
        (SELECT count(*)::int FROM approval_requests WHERE status = 'pending') AS requests`,
    );
    return rows[0] ?? { replies: 0, posts: 0, campaigns: 0, requests: 0 };
  }

  async pendingReplies(limit = 50): Promise<PendingReply[]> {
    const { rows } = await this.db.query<PendingReply>(
      `/* mobile:pending-replies */ SELECT r.id, r.conversation_id, r.channel, r.decision, r.proposed_reply, r.intent, r.validator, r.created_at,
              k.profile_name AS contact_name, k.phone_e164 AS phone, c.csw_expires_at, c.assigned_to, c.reservation_id,
              m.incoming_text, m.incoming_at
       FROM chat_agent_runs r JOIN chat_conversations c ON c.id = r.conversation_id JOIN chat_contacts k ON k.id = c.contact_id
       LEFT JOIN LATERAL (
         SELECT coalesce(nullif(x.body, ''), x.transcript) AS incoming_text, x.created_at AS incoming_at FROM chat_messages x
         WHERE x.conversation_id = r.conversation_id AND x.direction = 'in' AND x.created_at <= r.created_at
         ORDER BY x.created_at DESC LIMIT 1) m ON true
       WHERE r.decision IN ('pending', 'blocked') AND r.mode <> 'simulation'
       ORDER BY r.created_at DESC LIMIT $1`,
      [limit],
    );
    return rows;
  }

  async pendingPosts(limit = 50) {
    const { rows } = await this.db.query<{ id: string; title: string; scheduled_at: Date | null; created_by_name: string | null; created_at: Date; media: string[] | null; networks: string[] | null }>(
      `/* mobile:pending-posts */ SELECT p.id, p.title, p.scheduled_at, p.created_by_name, p.created_at, p.media,
              (SELECT array_agg(t.network ORDER BY t.network) FROM social_post_targets t WHERE t.post_id = p.id) AS networks
       FROM social_posts p WHERE p.status = 'pending' ORDER BY p.created_at DESC LIMIT $1`,
      [limit],
    );
    return rows;
  }

  async pendingCampaigns(limit = 50) {
    const { rows } = await this.db.query<{ id: string; title: string; body: string; segment: unknown; scheduled_at: Date | null; created_by_name: string | null; created_at: Date }>(
      `/* mobile:pending-campaigns */ SELECT id, title, body, segment, scheduled_at, created_by_name, created_at FROM push_messages
       WHERE kind = 'campaign' AND status = 'pending' ORDER BY created_at DESC LIMIT $1`,
      [limit],
    );
    return rows;
  }

  async approvals(status: string | null, limit = 100): Promise<ApprovalRow[]> {
    const { rows } = await this.db.query<ApprovalRow>(
      `/* mobile:approvals */ SELECT * FROM approval_requests WHERE ($1::text IS NULL OR status = $1) ORDER BY created_at DESC LIMIT $2`,
      [status, limit],
    );
    return rows;
  }

  async approval(id: string): Promise<ApprovalRow | null> {
    const { rows } = await this.db.query<ApprovalRow>(`/* mobile:approval */ SELECT * FROM approval_requests WHERE id = $1`, [id]);
    return rows[0] ?? null;
  }

  async approvalsOf(reservationId: string): Promise<ApprovalRow[]> {
    const { rows } = await this.db.query<ApprovalRow>(`/* mobile:approvals-of */ SELECT * FROM approval_requests WHERE reservation_id = $1 ORDER BY created_at DESC`, [reservationId]);
    return rows;
  }

  /** Nouvelle demande ; une demande du même type déjà en attente sur ce dossier → 409. */
  async insertApproval(a: Pick<ApprovalRow, "id" | "kind" | "reservation_id" | "payload" | "requested_by" | "requested_by_name">): Promise<ApprovalRow> {
    try {
      const { rows } = await this.db.query<ApprovalRow>(
        `/* mobile:approval-insert */ INSERT INTO approval_requests (id, kind, reservation_id, payload, requested_by, requested_by_name)
         VALUES ($1, $2, $3, $4::jsonb, $5, $6) RETURNING *`,
        [a.id, a.kind, a.reservation_id, JSON.stringify(a.payload), a.requested_by, a.requested_by_name],
      );
      return rows[0];
    } catch (e) {
      if ((e as { code?: string }).code === "23505") throw new ApiError(409, "request_pending", "Une demande de ce type attend déjà la validation du gérant pour ce dossier.");
      throw e;
    }
  }

  /** Décision : une seule fois (le premier qui décide l'emporte). */
  async decideApproval(id: string, d: { status: "approved" | "rejected"; by: string; byName: string; note: string | null }): Promise<ApprovalRow | null> {
    const { rows } = await this.db.query<ApprovalRow>(
      `/* mobile:approval-decide */ UPDATE approval_requests SET status = $2, decided_by = $3, decided_by_name = $4, decided_at = now(), decision_note = $5
       WHERE id = $1 AND status = 'pending' RETURNING *`,
      [id, d.status, d.by, d.byName, d.note],
    );
    return rows[0] ?? null;
  }

  async reopenApproval(id: string) {
    await this.db.query(`/* mobile:approval-reopen */ UPDATE approval_requests SET status = 'pending', decided_by = NULL, decided_by_name = NULL, decided_at = NULL WHERE id = $1`, [id]);
  }

  /* ── Devis ────────────────────────────────────────────────────────── */

  async insertQuote(q: Omit<QuoteRow, "created_at" | "sent_at" | "sent_channel">): Promise<QuoteRow> {
    const { rows } = await this.db.query<QuoteRow>(
      `/* mobile:quote-insert */ INSERT INTO quotes (id, prospect_id, package_id, departure_from, total, data, booking_url, created_by, created_by_name)
       VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8, $9) RETURNING *`,
      [q.id, q.prospect_id, q.package_id, q.departure_from, q.total, JSON.stringify(q.data), q.booking_url, q.created_by, q.created_by_name],
    );
    return rows[0];
  }

  async quote(id: string): Promise<QuoteRow | null> {
    const { rows } = await this.db.query<QuoteRow>(`/* mobile:quote */ SELECT * FROM quotes WHERE id = $1`, [id]);
    return rows[0] ?? null;
  }

  async quotesOf(prospectId: string): Promise<QuoteRow[]> {
    const { rows } = await this.db.query<QuoteRow>(`/* mobile:quotes-of */ SELECT * FROM quotes WHERE prospect_id = $1 ORDER BY created_at DESC LIMIT 20`, [prospectId]);
    return rows;
  }

  async markQuoteSent(id: string, channel: string) {
    await this.db.query(`/* mobile:quote-sent */ UPDATE quotes SET sent_at = now(), sent_channel = $2 WHERE id = $1`, [id, channel]);
  }

  /** Prospects à qui un devis a été envoyé : id → date du dernier envoi. */
  async quotesSent(): Promise<Map<string, string>> {
    const { rows } = await this.db.query<{ prospect_id: string; sent_at: Date }>(
      `/* mobile:quotes-sent */ SELECT prospect_id, max(sent_at) AS sent_at FROM quotes WHERE prospect_id IS NOT NULL AND sent_at IS NOT NULL GROUP BY prospect_id`,
    );
    return new Map(rows.map((r) => [r.prospect_id, new Date(r.sent_at).toISOString()]));
  }

  /* ── Clients : conversations ──────────────────────────────────────── */

  async conversationsOf(o: { phone: string | null; email: string | null; userId: string | null; reservationIds: string[] }) {
    const { rows } = await this.db.query<{ id: string; channel: string; status: string; last_message_at: Date | null; unread: number; contact_id: string; summary: string | null }>(
      `/* mobile:conversations-of */ SELECT c.id, c.channel, c.status, c.last_message_at, c.unread, c.contact_id, c.summary
       FROM chat_conversations c JOIN chat_contacts k ON k.id = c.contact_id
       WHERE (k.phone_e164 IS NOT NULL AND k.phone_e164 = $1) OR (k.email IS NOT NULL AND lower(k.email) = lower($2)) OR (k.user_id IS NOT NULL AND k.user_id = $3)
          OR c.reservation_id = ANY($4::text[])
       ORDER BY c.last_message_at DESC NULLS LAST LIMIT 20`,
      [o.phone, o.email, o.userId, o.reservationIds],
    );
    return rows;
  }
}

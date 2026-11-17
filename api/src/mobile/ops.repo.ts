import { Injectable } from "@nestjs/common";
import { ApiError } from "../common/errors";
import { DbService } from "../db/db.service";
import type { Rooming } from "./ops.core";

/**
 * Accès SQL des lots 3 et 4 (départs, voyage, partage, caisse, avoirs,
 * équipe). Requêtes étiquetées `/* ops:… *\/` ; remplacé par une version en
 * mémoire dans les tests (api/test/mobile-ops.helpers.ts) et rejoué sur
 * PostgreSQL par api/test/mobile-ops.pg.test.ts.
 */

export interface RollCallRow { id: string; package_id: string; start: string | Date; at: Date; present: number; absent: { travelerId: string; dossierId: string; name: string }[]; created_by: string | null; created_by_name: string | null }
export interface IncidentRow { id: string; package_id: string; start: string | Date; kind: string; title: string; detail: string; traveler_ids: string[]; status: string; note: string | null; created_by: string | null; created_by_name: string | null; created_at: Date; updated_at: Date }
export interface ExpenseRow { id: string; client_ref: string | null; day: string | Date; kind: "expense" | "refund"; label: string; amount: string | number; method: string; receipt_file_id: string | null; reservation_id: string | null; created_by: string; created_by_name: string | null; created_at: Date }
export interface ClosingRow { day: string | Date; user_id: string; expected_cash: string | number; counted_cash: string | number; gap: string | number; totals: Record<string, number>; note: string | null; closed_at: Date; closed_by: string; reopened_at: Date | null; reopened_by: string | null; reopen_note: string | null }
export interface CreditRow { id: string; number: string; reservation_id: string; client_name: string | null; client_email: string | null; amount: string | number; used_amount?: string | number; expires_at: string | Date; status: string; used_at: Date | null; used_reservation_id: string | null; created_by: string | null; created_at: Date }
export interface CreditUseRow { client_ref: string; credit_id: string; reservation_id: string; amount: string | number; created_by: string | null; created_at: Date }

/**
 * Colonne DATE → AAAA-MM-JJ. node-postgres lit un DATE comme minuit heure
 * locale : on reprend les composantes locales (toISOString décalerait d'un
 * jour à Casablanca, UTC+1).
 */
export const isoDay = (d: string | Date) =>
  d instanceof Date ? `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}` : String(d).slice(0, 10);

@Injectable()
export class OpsRepo {
  constructor(private readonly db: DbService) {}

  /* ── Départ : accompagnateur, chambres ────────────────────────────── */

  async departureOps(packageId: string, start: string): Promise<{ guide: { name: string; phone: string } | null; rooming: Rooming | null } | null> {
    const { rows } = await this.db.query(`/* ops:departure */ SELECT guide, rooming FROM departure_ops WHERE package_id = $1 AND start = $2`, [packageId, start]);
    return (rows[0] as { guide: { name: string; phone: string } | null; rooming: Rooming | null }) ?? null;
  }

  async saveDepartureOps(packageId: string, start: string, field: "guide" | "rooming", value: unknown, by: string) {
    await this.db.query(
      `/* ops:departure-save */ INSERT INTO departure_ops (package_id, start, ${field}, updated_by) VALUES ($1, $2, $3::jsonb, $4)
       ON CONFLICT (package_id, start) DO UPDATE SET ${field} = EXCLUDED.${field}, updated_at = now(), updated_by = EXCLUDED.updated_by`,
      [packageId, start, JSON.stringify(value), by],
    );
  }

  async rollCalls(packageId: string, start: string, limit = 10): Promise<RollCallRow[]> {
    const { rows } = await this.db.query<RollCallRow>(`/* ops:roll-calls */ SELECT * FROM trip_roll_calls WHERE package_id = $1 AND start = $2 ORDER BY at DESC LIMIT $3`, [packageId, start, limit]);
    return rows;
  }

  async insertRollCall(r: Omit<RollCallRow, "at">): Promise<RollCallRow> {
    const { rows } = await this.db.query<RollCallRow>(
      `/* ops:roll-call-insert */ INSERT INTO trip_roll_calls (id, package_id, start, present, absent, created_by, created_by_name) VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7) RETURNING *`,
      [r.id, r.package_id, r.start, r.present, JSON.stringify(r.absent), r.created_by, r.created_by_name],
    );
    return rows[0];
  }

  async incidents(packageId: string, start: string): Promise<IncidentRow[]> {
    const { rows } = await this.db.query<IncidentRow>(`/* ops:incidents */ SELECT * FROM trip_incidents WHERE package_id = $1 AND start = $2 ORDER BY created_at DESC LIMIT 100`, [packageId, start]);
    return rows;
  }

  async incident(id: string): Promise<IncidentRow | null> {
    const { rows } = await this.db.query<IncidentRow>(`/* ops:incident */ SELECT * FROM trip_incidents WHERE id = $1`, [id]);
    return rows[0] ?? null;
  }

  async insertIncident(i: Pick<IncidentRow, "id" | "package_id" | "start" | "kind" | "title" | "detail" | "traveler_ids" | "created_by" | "created_by_name">): Promise<IncidentRow> {
    const { rows } = await this.db.query<IncidentRow>(
      `/* ops:incident-insert */ INSERT INTO trip_incidents (id, package_id, start, kind, title, detail, traveler_ids, created_by, created_by_name)
       VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9) RETURNING *`,
      [i.id, i.package_id, i.start, i.kind, i.title, i.detail, JSON.stringify(i.traveler_ids), i.created_by, i.created_by_name],
    );
    return rows[0];
  }

  async updateIncident(id: string, status: string, note: string | null): Promise<IncidentRow | null> {
    const { rows } = await this.db.query<IncidentRow>(`/* ops:incident-update */ UPDATE trip_incidents SET status = $2, note = coalesce($3, note), updated_at = now() WHERE id = $1 RETURNING *`, [id, status, note]);
    return rows[0] ?? null;
  }

  /** Incidents ouverts par départ (« package|AAAA-MM-JJ »). */
  async openIncidents(): Promise<Map<string, number>> {
    const { rows } = await this.db.query<{ package_id: string; start: string | Date; n: number }>(`/* ops:open-incidents */ SELECT package_id, start, count(*)::int AS n FROM trip_incidents WHERE status = 'open' GROUP BY package_id, start`);
    return new Map(rows.map((r) => [`${r.package_id}|${isoDay(r.start)}`, r.n]));
  }

  /* ── Partage : liens courts /go/<code> (table des liens des Réseaux) ── */

  async insertShareLink(l: { code: string; packageId: string; channel: string; targetUrl: string; by: string }): Promise<boolean> {
    const res = await this.db.query(
      `/* ops:share-insert */ INSERT INTO social_links (code, post_id, network, target_url, package_id, channel, created_by) VALUES ($1, NULL, $2, $3, $4, $5, $6) ON CONFLICT (code) DO NOTHING`,
      [l.code, `share-${l.channel}`, l.targetUrl, l.packageId, l.channel, l.by],
    );
    return (res.rowCount ?? 0) > 0;
  }

  async shareClicks(code: string): Promise<number> {
    const { rows } = await this.db.query<{ n: number }>(`/* ops:share-clicks */ SELECT count(*)::int AS n FROM social_clicks WHERE code = $1`, [code]);
    return rows[0]?.n ?? 0;
  }

  /** Vues des fiches voyage sur 30 jours (événements analytics « view »). */
  async packageViews(since: string): Promise<Map<string, number>> {
    const { rows } = await this.db.query<{ id: string; n: number }>(
      `/* ops:package-views */ SELECT data->>'targetId' AS id, count(*)::int AS n FROM documents
       WHERE collection = 'events' AND data->>'event' = 'view' AND data->>'category' = 'package' AND coalesce(data->>'createdAt', '') >= $1
       GROUP BY 1`,
      [since],
    );
    return new Map(rows.map((r) => [r.id, r.n]));
  }

  /* ── Caisse ───────────────────────────────────────────────────────── */

  async expenses(fromDay: string, toDay: string, userId: string | null): Promise<ExpenseRow[]> {
    const { rows } = await this.db.query<ExpenseRow>(
      `/* ops:expenses */ SELECT * FROM cash_expenses WHERE day BETWEEN $1 AND $2 AND ($3::text IS NULL OR created_by = $3) ORDER BY created_at`,
      [fromDay, toDay, userId],
    );
    return rows;
  }

  async expenseByRef(ref: string): Promise<ExpenseRow | null> {
    const { rows } = await this.db.query<ExpenseRow>(`/* ops:expense-ref */ SELECT * FROM cash_expenses WHERE client_ref = $1`, [ref]);
    return rows[0] ?? null;
  }

  /** Dépense (clé d'idempotence unique) : false si la clé existe déjà (autre pod plus rapide). */
  async insertExpense(e: Omit<ExpenseRow, "created_at">): Promise<boolean> {
    const res = await this.db.query(
      `/* ops:expense-insert */ INSERT INTO cash_expenses (id, client_ref, day, kind, label, amount, method, receipt_file_id, reservation_id, created_by, created_by_name)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) ON CONFLICT (client_ref) DO NOTHING`,
      [e.id, e.client_ref, e.day, e.kind, e.label, e.amount, e.method, e.receipt_file_id, e.reservation_id, e.created_by, e.created_by_name],
    );
    return (res.rowCount ?? 0) > 0;
  }

  async closings(day: string): Promise<ClosingRow[]> {
    const { rows } = await this.db.query<ClosingRow>(`/* ops:closings */ SELECT * FROM cash_closings WHERE day = $1`, [day]);
    return rows;
  }

  /** Clôture : nouvelle, ou après une réouverture ; 409 si la journée est déjà close. */
  async close(c: Pick<ClosingRow, "user_id" | "expected_cash" | "counted_cash" | "gap" | "totals" | "note" | "closed_by"> & { day: string }): Promise<ClosingRow> {
    const { rows } = await this.db.query<ClosingRow>(
      `/* ops:close */ INSERT INTO cash_closings (day, user_id, expected_cash, counted_cash, gap, totals, note, closed_by)
       VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8)
       ON CONFLICT (day, user_id) DO UPDATE SET expected_cash = EXCLUDED.expected_cash, counted_cash = EXCLUDED.counted_cash, gap = EXCLUDED.gap,
         totals = EXCLUDED.totals, note = EXCLUDED.note, closed_at = now(), closed_by = EXCLUDED.closed_by, reopened_at = NULL, reopened_by = NULL
         WHERE cash_closings.reopened_at IS NOT NULL
       RETURNING *`,
      [c.day, c.user_id, c.expected_cash, c.counted_cash, c.gap, JSON.stringify(c.totals), c.note, c.closed_by],
    );
    if (!rows[0]) throw new ApiError(409, "cash_closed", "Cette caisse est déjà clôturée pour ce jour.");
    return rows[0];
  }

  async reopen(day: string, userId: string, by: string, note: string | null): Promise<ClosingRow | null> {
    const { rows } = await this.db.query<ClosingRow>(
      `/* ops:reopen */ UPDATE cash_closings SET reopened_at = now(), reopened_by = $3, reopen_note = $4 WHERE day = $1 AND user_id = $2 AND reopened_at IS NULL RETURNING *`,
      [day, userId, by, note],
    );
    return rows[0] ?? null;
  }

  /* ── Avoirs ───────────────────────────────────────────────────────── */

  /** Avoir numéroté AV-AAAA-NNNN (compteur continu par année, même transaction). */
  async insertCredit(c: Omit<CreditRow, "number" | "status" | "used_at" | "used_reservation_id" | "created_at">, year: number): Promise<CreditRow> {
    return this.db.transaction(async (client) => {
      const counter = await client.query<{ value: number }>(
        `/* ops:credit-counter */ INSERT INTO counters (name, year, value) VALUES ('credit', $1, 1) ON CONFLICT (name, year) DO UPDATE SET value = counters.value + 1 RETURNING value`,
        [year],
      );
      const number = `AV-${year}-${String(counter.rows[0].value).padStart(4, "0")}`;
      const { rows } = await client.query<CreditRow>(
        `/* ops:credit-insert */ INSERT INTO credits (id, number, reservation_id, client_name, client_email, amount, expires_at, created_by) VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING *`,
        [c.id, number, c.reservation_id, c.client_name, c.client_email, c.amount, c.expires_at, c.created_by],
      );
      return rows[0];
    });
  }

  async credit(id: string): Promise<CreditRow | null> {
    const { rows } = await this.db.query<CreditRow>(`/* ops:credit */ SELECT * FROM credits WHERE id = $1 OR number = $1`, [id]);
    return rows[0] ?? null;
  }

  /**
   * Utilisation d'un avoir (avoir verrouillé) : montant = min(reste de l'avoir,
   * plafond) ; la même clé renvoie l'utilisation déjà faite. Avoir épuisé → « used ».
   */
  async useCredit(creditId: string, ref: string, reservationId: string, maxAmount: number, by: string): Promise<{ use: CreditUseRow; created: boolean; credit: CreditRow } | { error: "credit_used" | "nothing_due" }> {
    return this.db.transaction(async (client) => {
      const { rows } = await client.query<CreditRow>(`/* ops:credit-lock */ SELECT * FROM credits WHERE id = $1 FOR UPDATE`, [creditId]);
      const credit = rows[0];
      const existing = (await client.query<CreditUseRow>(`/* ops:credit-use */ SELECT * FROM credit_uses WHERE client_ref = $1`, [ref])).rows[0];
      if (existing) return { use: existing, created: false, credit };
      const remaining = Math.round((Number(credit.amount) - Number(credit.used_amount ?? 0)) * 100) / 100;
      if (remaining <= 0) return { error: "credit_used" as const };
      const amount = Math.round(Math.min(remaining, maxAmount) * 100) / 100;
      if (amount <= 0) return { error: "nothing_due" as const };
      const use = (await client.query<CreditUseRow>(
        `/* ops:credit-use-insert */ INSERT INTO credit_uses (client_ref, credit_id, reservation_id, amount, created_by) VALUES ($1, $2, $3, $4, $5) RETURNING *`,
        [ref, creditId, reservationId, amount, by],
      )).rows[0];
      const updated = (await client.query<CreditRow>(
        `/* ops:credit-consume */ UPDATE credits SET used_amount = used_amount + $2,
           status = CASE WHEN used_amount + $2 >= amount - 0.005 THEN 'used' ELSE 'open' END,
           used_at = now(), used_reservation_id = $3 WHERE id = $1 RETURNING *`,
        [creditId, amount, reservationId],
      )).rows[0];
      return { use, created: true, credit: updated };
    });
  }

  /** Annule une utilisation (paiement refusé ensuite) : l'avoir retrouve son reste. */
  async revertCreditUse(ref: string) {
    await this.db.transaction(async (client) => {
      const use = (await client.query<CreditUseRow>(`/* ops:credit-use-delete */ DELETE FROM credit_uses WHERE client_ref = $1 RETURNING *`, [ref])).rows[0];
      if (use) await client.query(`/* ops:credit-restore */ UPDATE credits SET used_amount = greatest(0, used_amount - $2), status = 'open' WHERE id = $1`, [use.credit_id, use.amount]);
    });
  }

  async credits(): Promise<CreditRow[]> {
    const { rows } = await this.db.query<CreditRow>(`/* ops:credits */ SELECT * FROM credits ORDER BY created_at DESC LIMIT 500`);
    return rows;
  }

  async creditsCreated(fromDay: string, toDay: string): Promise<CreditRow[]> {
    const { rows } = await this.db.query<CreditRow>(`/* ops:credits-month */ SELECT * FROM credits WHERE created_at::date BETWEEN $1 AND $2 ORDER BY number`, [fromDay, toDay]);
    return rows;
  }

  /* ── Équipe ───────────────────────────────────────────────────────── */

  async staff(): Promise<{ id: string; name: string; email: string; labels: string[] }[]> {
    const { rows } = await this.db.query<{ id: string; name: string; email: string; labels: string[] }>(`/* ops:staff */ SELECT id, name, email, labels FROM users WHERE status AND labels && ARRAY['admin','agent','accounting']::text[] ORDER BY name`);
    return rows;
  }

  /** Conversations de la période : délais de première réponse (humaine, assistant), réponses humaines. */
  async conversationStats(from: Date, to: Date) {
    const { rows } = await this.db.query<{ id: string; assigned_to: string | null; created_at: Date; first_human_response_at: Date | null; first_agent_response_at: Date | null; human_messages: number; reservation_id: string | null }>(
      `/* ops:conversation-stats */ SELECT c.id, c.assigned_to, c.created_at, c.first_human_response_at, c.first_agent_response_at, c.reservation_id,
              (SELECT count(*)::int FROM chat_messages m WHERE m.conversation_id = c.id AND m.origin IN ('human_dashboard', 'human_kapso')) AS human_messages
       FROM chat_conversations c WHERE c.created_at >= $1 AND c.created_at < $2`,
      [from, to],
    );
    return rows;
  }

  /** Conversations qui attendent une réponse (dernier message du client). */
  async waiting(limit = 20) {
    const { rows } = await this.db.query<{ id: string; client: string | null; last_inbound_at: Date; assigned_to: string | null }>(
      `/* ops:waiting */ SELECT c.id, coalesce(k.profile_name, k.phone_e164) AS client, c.last_inbound_at, c.assigned_to
       FROM chat_conversations c JOIN chat_contacts k ON k.id = c.contact_id
       WHERE c.status = 'open' AND c.last_inbound_at IS NOT NULL AND (c.last_outbound_at IS NULL OR c.last_outbound_at < c.last_inbound_at)
       ORDER BY c.last_inbound_at LIMIT $1`,
      [limit],
    );
    return rows;
  }

  async recentActions(limit = 20) {
    const { rows } = await this.db.query<{ at: Date; user_name: string | null; message: string | null; action: string; collection: string }>(
      `/* ops:recent-actions */ SELECT at, user_name, message, action, collection FROM audit_log WHERE user_id IS NOT NULL ORDER BY at DESC LIMIT $1`,
      [limit],
    );
    return rows;
  }

  async conversation(id: string): Promise<{ id: string; assigned_to: string | null; reservation_id: string | null } | null> {
    const { rows } = await this.db.query<{ id: string; assigned_to: string | null; reservation_id: string | null }>(`/* ops:conversation */ SELECT id, assigned_to, reservation_id FROM chat_conversations WHERE id = $1`, [id]);
    return rows[0] ?? null;
  }

  async assignConversation(id: string, userId: string) {
    await this.db.query(`/* ops:assign-conversation */ UPDATE chat_conversations SET assigned_to = $2, updated_at = now() WHERE id = $1`, [id, userId]);
  }
}

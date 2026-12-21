import { Injectable } from "@nestjs/common";
import type { PoolClient } from "pg";
import { SYNC_STATUSES } from "../reservations/status-sync";
import type { Row } from "../collections/documents.service";
import { DbService } from "../db/db.service";
import { ACTIVE_STATUSES } from "../finance/finance.service";
import { BOOKING_FLOW } from "./lifecycle";
import type { Send } from "./dossier";
import { hotelMediaOf, type HotelMedia } from "./hotel-media";

const COLUMNS = "collection, id, data, created_at, updated_at";

/**
 * Condition d'une transition : le dossier n'est modifié que s'il est encore
 * dans l'état attendu (UPDATE … WHERE … RETURNING) ; deux passages de la
 * tâche, ou un clic du client pendant l'expiration, ne la font qu'une fois.
 */
export interface Expect {
  status: string;
  /** Sous-étapes admises (null : aucune). */
  steps?: (string | null)[];
  /** Clé absente d'un objet du dossier (ex. rappel déjà envoyé). */
  absent?: { field: string; key: string };
  /** Champ inchangé depuis la lecture (texte, null : absent). */
  same?: { field: string; value: string | null };
}

export interface LockedTx {
  activeRows(): Promise<Row[]>;
  insert(id: string, data: Record<string, unknown>): Promise<Row>;
  transition(id: string, expect: Expect, patch: Record<string, unknown>): Promise<Row | null>;
}

export function expectSql(expect: Expect, first: number): { sql: string; params: unknown[] } {
  const params: unknown[] = [expect.status];
  const where = [`coalesce(data->>'status', 'pending') = $${first}`];
  if (expect.steps) {
    params.push(expect.steps.map((s) => s ?? ""));
    where.push(`coalesce(data->>'bookingStep', '') = ANY($${first + params.length - 1}::text[])`);
  }
  if (expect.absent) {
    params.push(expect.absent.field, expect.absent.key);
    where.push(`NOT coalesce((data->$${first + params.length - 2}) ? $${first + params.length - 1}, false)`);
  }
  if (expect.same) {
    params.push(expect.same.field, expect.same.value);
    where.push(`data->>$${first + params.length - 2} IS NOT DISTINCT FROM $${first + params.length - 1}::text`);
  }
  return { sql: where.join(" AND "), params };
}

async function transitionWith(q: Pick<PoolClient, "query"> | DbService, id: string, expect: Expect, patch: Record<string, unknown>): Promise<Row | null> {
  const cond = expectSql(expect, 3);
  const { rows } = await (q as DbService).query<Row>(
    `UPDATE documents SET data = data || $2::jsonb, updated_at = now()
     WHERE collection = 'reservations' AND id = $1 AND ${cond.sql} RETURNING ${COLUMNS}`,
    [id, JSON.stringify(patch), ...cond.params],
  );
  return rows[0] ?? null;
}

/** Accès en base du parcours de réservation (dossiers dans `documents`, collection reservations). */
@Injectable()
export class BookingRepo {
  constructor(private readonly db: DbService) {}

  async findRow(collection: string, id: string): Promise<Row | null> {
    const { rows } = await this.db.query<Row>(`SELECT ${COLUMNS} FROM documents WHERE collection = $1 AND id = $2`, [collection, id]);
    return rows[0] ?? null;
  }

  /** Dossiers actifs d'un voyage (stock et places vendues). */
  async activeRows(packageId: string): Promise<Row[]> {
    const { rows } = await this.db.query<Row>(
      `SELECT ${COLUMNS} FROM documents WHERE collection = 'reservations' AND data->>'packageId' = $1 AND data->>'status' = ANY($2::text[])`,
      [packageId, ACTIVE_STATUSES],
    );
    return rows;
  }

  /**
   * Dossier relu sous verrou de ligne (SELECT … FOR UPDATE) le temps d'une mise à jour qui
   * complète une liste (pièces jointes, reçus) : deux dépôts simultanés du client ne
   * s'écrasent plus, le second voit le premier.
   */
  withDossierRow<T>(id: string, fn: (row: Row | null, transition: (expect: Expect, patch: Record<string, unknown>) => Promise<Row | null>) => Promise<T>): Promise<T> {
    return this.db.transaction(async (client) => {
      const { rows } = await client.query<Row>(`SELECT ${COLUMNS} FROM documents WHERE collection = 'reservations' AND id = $1 FOR UPDATE`, [id]);
      return fn(rows[0] ?? null, (expect, patch) => transitionWith(client, id, expect, patch));
    });
  }

  /** Verrou voyage + départ, même clé que POST /v1/reservations : stock et places contrôlés ensemble. */
  withDepartureLock<T>(packageId: string, travelStart: string, fn: (tx: LockedTx) => Promise<T>): Promise<T> {
    return this.db.transaction(async (client) => {
      await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`${packageId}|${travelStart}`]);
      return fn({
        activeRows: async () =>
          (await client.query<Row>(`SELECT ${COLUMNS} FROM documents WHERE collection = 'reservations' AND data->>'packageId' = $1 AND data->>'status' = ANY($2::text[])`, [packageId, ACTIVE_STATUSES])).rows,
        insert: async (id, data) =>
          (await client.query<Row>(`INSERT INTO documents (collection, id, data) VALUES ('reservations', $1, $2::jsonb) RETURNING ${COLUMNS}`, [id, JSON.stringify(data)])).rows[0],
        transition: (id, expect, patch) => transitionWith(client, id, expect, patch),
      });
    });
  }

  transition(id: string, expect: Expect, patch: Record<string, unknown>): Promise<Row | null> {
    return transitionWith(this.db, id, expect, patch);
  }

  /** Dossiers confirmés ou payés (tous, anciens compris) : statuts « Payée » et « Terminée » automatiques. */
  async syncRows(): Promise<Row[]> {
    const { rows } = await this.db.query<Row>(
      `SELECT ${COLUMNS} FROM documents WHERE collection = 'reservations' AND data->>'status' = ANY($1::text[]) ORDER BY created_at`,
      [SYNC_STATUSES],
    );
    return rows;
  }

  /** Dossiers du parcours que la tâche de fond peut faire avancer. */
  async flowRows(): Promise<Row[]> {
    const { rows } = await this.db.query<Row>(
      `SELECT ${COLUMNS} FROM documents WHERE collection = 'reservations' AND data->>'bookingFlow' = $1 AND data->>'status' = ANY($2::text[]) ORDER BY created_at`,
      [BOOKING_FLOW, ["pending", "confirmed", "paid"]],
    );
    return rows;
  }

  /* ── Brouillons d'abandon (collection booking_drafts) ───────────────── */

  /** Enregistre ou met à jour un brouillon de pré-réservation (relance d'abandon). */
  async upsertDraft(id: string, data: Record<string, unknown>): Promise<Row> {
    const { rows } = await this.db.query<Row>(
      `INSERT INTO documents (collection, id, data) VALUES ('booking_drafts', $1, $2::jsonb)
       ON CONFLICT (collection, id) DO UPDATE SET data = documents.data || $2::jsonb, updated_at = now()
       RETURNING ${COLUMNS}`,
      [id, JSON.stringify(data)],
    );
    return rows[0];
  }

  /** Brouillons en attente dont l'heure de relance est atteinte (un e-mail au plus par brouillon). */
  async recoverableDrafts(nowIso: string, limit = 50): Promise<Row[]> {
    const { rows } = await this.db.query<Row>(
      `SELECT ${COLUMNS} FROM documents WHERE collection = 'booking_drafts'
         AND coalesce(data->>'status', 'pending') = 'pending' AND data->>'recoverAt' <= $1
       ORDER BY created_at LIMIT $2`,
      [nowIso, limit],
    );
    return rows;
  }

  /** Change l'état d'un brouillon seulement s'il est encore `expectStatus` (relance ou conversion une seule fois). */
  async markDraft(id: string, expectStatus: string, patch: Record<string, unknown>): Promise<Row | null> {
    const { rows } = await this.db.query<Row>(
      `UPDATE documents SET data = data || $3::jsonb, updated_at = now()
         WHERE collection = 'booking_drafts' AND id = $1 AND coalesce(data->>'status', 'pending') = $2
       RETURNING ${COLUMNS}`,
      [id, expectStatus, JSON.stringify(patch)],
    );
    return rows[0] ?? null;
  }

  /** Purge des vieux brouillons (relancés, convertis ou restés en attente). */
  async pruneDrafts(beforeIso: string): Promise<void> {
    await this.db.query(`DELETE FROM documents WHERE collection = 'booking_drafts' AND created_at < $1`, [beforeIso]);
  }

  /** Photos des hôtels du catalogue (collection hotels : galerie, ancien champ image, photos de chambre). */
  async hotelMedia(ids: string[]): Promise<Map<string, HotelMedia>> {
    if (!ids.length) return new Map();
    const { rows } = await this.db.query<{ id: string; gallery: unknown; image: string | null; room_media: unknown }>(
      "SELECT id, data->'gallery' AS gallery, data->>'image' AS image, data->'roomMedia' AS room_media FROM documents WHERE collection = 'hotels' AND id = ANY($1::text[])",
      [ids],
    );
    return new Map(rows.map((r) => [r.id, hotelMediaOf({ gallery: r.gallery, image: r.image, roomMedia: r.room_media })]));
  }

  /** Historique des envois au client : e-mails (boîte de réception) et WhatsApp (file d'envoi). */
  async sends(reservationId: string): Promise<Send[]> {
    const { rows } = await this.db.query<{ at: Date; channel: "email" | "whatsapp"; kind: string; status: string }>(
      `SELECT created_at AS at, 'email' AS channel, coalesce(data->>'kind', '') AS kind, coalesce(data->>'status', 'sent') AS status
         FROM documents WHERE collection = 'messages' AND data->>'reservationId' = $1
       UNION ALL
       SELECT coalesce(sent_at, created_at) AS at, 'whatsapp' AS channel, coalesce(trigger, '') AS kind, status
         FROM wa_outbox WHERE reservation_id = $1
       ORDER BY at DESC LIMIT 100`,
      [reservationId],
    );
    return rows.map((r) => ({ at: new Date(r.at).toISOString(), channel: r.channel, kind: r.kind, status: r.status }));
  }

  /** Verrou consultatif non bloquant : une tâche à la fois sur l'ensemble des pods. */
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
}

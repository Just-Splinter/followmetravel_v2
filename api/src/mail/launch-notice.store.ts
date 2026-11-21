import { Injectable } from "@nestjs/common";
import { DbService } from "../db/db.service";
import type { LaunchClientRow } from "./launch-notice.core";

/**
 * Accès base de « Prévenir les inscrits » : champs posés sur les fiches `clients` (documents
 * JSON, sans migration) —
 *   launchNoticeQueuedAt  en file pour l'envoi en cours (reprise après redémarrage) ;
 *   launchNotifiedAt      prévenu, écrit seulement après un envoi réussi ;
 *   launchNoticeError     dernier échec { at, message }, effacé par un nouvel envoi.
 */
@Injectable()
export class LaunchNoticeStore {
  constructor(private readonly db: DbService) {}

  async clients(): Promise<LaunchClientRow[]> {
    const { rows } = await this.db.query<{ id: string; email: string; name: string | null; newsletter: boolean | null; opt_out: boolean; notified_at: string | null; queued_at: string | null; error: string | null }>(
      `SELECT id, data->>'email' AS email, data->>'name' AS name,
              (data->'newsletter') = 'true'::jsonb AS newsletter, data ? 'emailOptOutAt' AS opt_out,
              data->>'launchNotifiedAt' AS notified_at, data->>'launchNoticeQueuedAt' AS queued_at,
              data->'launchNoticeError'->>'message' AS error
         FROM documents
        WHERE collection = 'clients' AND coalesce(data->>'email', '') <> ''
        ORDER BY created_at, id`,
    );
    return rows.map((r) => ({ id: r.id, email: r.email, name: r.name ?? "", newsletter: r.newsletter === true, optOut: r.opt_out, notifiedAt: r.notified_at, queuedAt: r.queued_at, error: r.error }));
  }

  async markQueued(ids: string[], at: string) {
    if (!ids.length) return;
    await this.db.query(
      `UPDATE documents SET data = (data - 'launchNoticeError') || jsonb_build_object('launchNoticeQueuedAt', $2::text), updated_at = now()
        WHERE collection = 'clients' AND id = ANY($1::text[])`,
      [ids, at],
    );
  }

  /** Toutes les fiches de l'adresse : une autre fiche du même email n'est jamais prévenue deux fois. */
  async markSent(email: string, at: string) {
    await this.db.query(
      `UPDATE documents SET data = (data - 'launchNoticeQueuedAt' - 'launchNoticeError') || jsonb_build_object('launchNotifiedAt', $2::text), updated_at = now()
        WHERE collection = 'clients' AND lower(data->>'email') = $1`,
      [email, at],
    );
  }

  async markFailed(email: string, at: string, message: string) {
    await this.db.query(
      `UPDATE documents SET data = (data - 'launchNoticeQueuedAt') || jsonb_build_object('launchNoticeError', jsonb_build_object('at', $2::text, 'message', $3::text)), updated_at = now()
        WHERE collection = 'clients' AND lower(data->>'email') = $1`,
      [email, at, message.slice(0, 300)],
    );
  }

  /** Désinscription : newsletter: false sur toutes les fiches de l'adresse, retirée de la file. */
  async unsubscribe(email: string, at: string, note: string): Promise<number> {
    const { rowCount } = await this.db.query(
      `UPDATE documents
          SET data = (data - 'launchNoticeQueuedAt') || jsonb_build_object('newsletter', false, 'unsubscribedAt', $2::text,
                     'notes', right(concat_ws(E'\\n', nullif(data->>'notes', ''), $3::text), 4000)),
              updated_at = now()
        WHERE collection = 'clients' AND lower(data->>'email') = $1`,
      [email, at, note],
    );
    return rowCount ?? 0;
  }

  /** Verrou consultatif non bloquant : un seul envoi à la fois, même à plusieurs pods. */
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

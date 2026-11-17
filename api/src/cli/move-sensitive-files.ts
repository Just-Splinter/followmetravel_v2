// Déplace les pièces sensibles déjà envoyées (passeports, reçus de paiement,
// certificats, justificatifs de dépense) du bucket public vers le bucket privé.
//
//   node dist/cli/move-sensitive-files.js --dry-run     # liste seulement (par défaut)
//   node dist/cli/move-sensitive-files.js --apply       # déplace
//
// Prérequis : bucket privé créé (Job minio-bucket-init, S3_PRIVATE_BUCKET),
// API déployée avec la version qui range les nouvelles pièces dans ce bucket.
// Idempotent : un fichier déjà privé est ignoré, un fichier absent est signalé.
import { Pool } from "pg";
import { loadConfig } from "../config";
import { sensitiveFileIds } from "../storage/private-files";
import { StorageService } from "../storage/storage.service";

export interface MovePlan {
  ids: string[];
  results: Record<string, "moved" | "already_private" | "missing" | "would_move" | "error">;
}

/** Plan (et application si `apply`) sur une liste d'ids : testé avec un stockage simulé. */
export async function moveSensitive(storage: Pick<StorageService, "locate" | "moveToPrivate">, ids: string[], apply: boolean, log: (s: string) => void = () => {}): Promise<MovePlan> {
  const results: MovePlan["results"] = {};
  for (const id of ids) {
    try {
      const where = await storage.locate(id);
      if (where === "private") results[id] = "already_private";
      else if (!where) results[id] = "missing";
      else results[id] = apply ? await storage.moveToPrivate(id) : "would_move";
    } catch (e) {
      results[id] = "error";
      log(`${id} : ${(e as Error).message}`);
    }
  }
  return { ids, results };
}

async function main() {
  const apply = process.argv.includes("--apply");
  if (apply && process.argv.includes("--dry-run")) throw new Error("--apply et --dry-run sont incompatibles");
  const config = loadConfig();
  const pool = new Pool({ connectionString: config.databaseUrl });
  try {
    const res = await pool.query<{ data: Record<string, unknown> }>("SELECT data FROM documents WHERE collection = 'reservations'");
    const expenses = await pool.query<{ receipt_file_id: string | null }>("SELECT receipt_file_id FROM cash_expenses WHERE receipt_file_id IS NOT NULL").catch(() => ({ rows: [] as { receipt_file_id: string | null }[] }));
    const ids = sensitiveFileIds(res.rows, expenses.rows.map((r) => r.receipt_file_id));
    const storage = new StorageService(config);
    const plan = await moveSensitive(storage, ids, apply, (s) => console.error(s));
    const count = (k: string) => Object.values(plan.results).filter((v) => v === k).length;
    console.log(`${ids.length} pièce(s) sensible(s) référencée(s) : ${apply ? `${count("moved")} déplacée(s)` : `${count("would_move")} à déplacer (--apply pour déplacer)`}, ${count("already_private")} déjà privée(s), ${count("missing")} introuvable(s), ${count("error")} erreur(s)`);
    for (const [id, r] of Object.entries(plan.results)) if (r !== "already_private") console.log(`  ${r.padEnd(16)} ${id}`);
  } finally {
    await pool.end();
  }
}

if (require.main === module) {
  main().catch((err) => {
    console.error((err as Error).message);
    process.exit(1);
  });
}

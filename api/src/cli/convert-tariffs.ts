// Passage des voyages aux tarifs par période (docs/tarifs-par-periode.md), sans changer un prix.
//
//   node dist/cli/convert-tariffs.js            → à blanc : périodes créées et contrôle des prix, rien n'est écrit
//   node dist/cli/convert-tariffs.js --apply    → écrit les voyages dont TOUS les prix sont identiques
//
// En production (après la sauvegarde de la base) :
//   kubectl -n followmetravel exec deploy/api -- node dist/cli/convert-tariffs.js
//   kubectl -n followmetravel exec deploy/api -- node dist/cli/convert-tariffs.js --apply
//
// Un voyage n'est écrit que si le prix serveur de chaque réservation possible (chaque départ, package,
// hôtel ou circuit, type de chambre) est le même avant et après. L'Omra et les documents du site ne
// sont pas concernés ; un voyage déjà à périodes est laissé tel quel.
import { Pool } from "pg";
import { convertToTariffs, verifyConversion } from "../reservations/tariff-convert";
import type { PackageData } from "../reservations/pricing";

async function main() {
  const apply = process.argv.includes("--apply");
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  try {
    const { rows } = await pool.query<{ id: string; data: Record<string, unknown> }>(`SELECT id, data FROM documents WHERE collection = 'products'`);
    let written = 0;
    let blocked = 0;
    for (const row of rows) {
      let blob: (PackageData & Record<string, unknown>) | null = null;
      try {
        blob = JSON.parse(String(row.data.data ?? ""));
      } catch {
        continue;
      }
      if (!blob || typeof blob !== "object" || blob.kind || !Array.isArray(blob.departureDates)) continue;
      const before = { ...blob, basePrice: blob.basePrice ?? row.data.basePrice };
      const converted = convertToTariffs(before);
      const title = String(row.data.title ?? row.id);
      if (!converted) {
        console.log(`= ${title} : déjà à périodes, rien à faire`);
        continue;
      }
      const check = verifyConversion(before, converted.data);
      console.log(`${check.mismatches.length ? "✗" : "✓"} ${title} (${row.id}) : ${check.checked} prix contrôlés, ${check.mismatches.length} écart(s)`);
      for (const p of converted.periods) {
        console.log(`    ${p.name} ${p.from} → ${p.to}${p.supplement ? ` · supplément ${p.supplement} DH/pers.` : ""} : ${p.departures.length} départ(s)`);
      }
      for (const m of check.mismatches.slice(0, 10)) console.log(`    ÉCART ${m.departure} · ${m.formule} · ${m.hotel} · ${m.room} : ${m.before} → ${m.after}`);
      for (const f of check.fromPrice.slice(0, 5)) console.log(`    (affichage) prix « dès » du ${f.departure} : ${f.before} → ${f.after}`);
      if (check.mismatches.length) {
        blocked += 1;
        continue;
      }
      if (apply) {
        // Même écriture que l'API : texte JSON compact dans data.data (voir mémoire « blobs JSON compacts »).
        const { data: blobOut } = converted;
        delete (blobOut as Record<string, unknown>).basePrice;
        if (blob.basePrice !== undefined) (blobOut as Record<string, unknown>).basePrice = blob.basePrice;
        await pool.query(
          `UPDATE documents SET data = data || jsonb_build_object('data', $1::text), updated_at = now() WHERE collection = 'products' AND id = $2`,
          [JSON.stringify(blobOut), row.id],
        );
        written += 1;
      }
    }
    console.log(apply ? `\n${written} voyage(s) converti(s), ${blocked} bloqué(s) par un écart de prix.` : `\nÀ blanc : rien n'est écrit (${blocked} voyage(s) seraient bloqués). Relancer avec --apply.`);
    if (blocked) process.exitCode = 2;
  } finally {
    await pool.end();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

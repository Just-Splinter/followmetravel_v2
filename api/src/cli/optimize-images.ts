// Génère les copies WebP (640/1280/1920 px) des images déjà présentes dans le
// stockage — celles envoyées avant que l'API ne le fasse à chaque envoi
// (storage/image-variants.ts). Sans elles, le site affiche les originaux
// (jusqu'à ~2 Mo pour une image hero).
//
//   node dist/cli/optimize-images.js --dry-run      liste seulement, n'écrit rien
//   node dist/cli/optimize-images.js                génère les copies manquantes
//   node dist/cli/optimize-images.js --force        régénère toutes les copies
//   node dist/cli/optimize-images.js --only <id>    une seule image
//   node dist/cli/optimize-images.js --limit 20     au plus 20 images
//
// Les originaux ne sont jamais modifiés ni supprimés : seules des clés
// `_v/<id>/w<largeur>.webp` sont ajoutées. Idempotent (relançable).
//
// En production (variables S3_* du pod) :
//   kubectl -n followmetravel exec deploy/api -- node dist/cli/optimize-images.js --dry-run
//   kubectl -n followmetravel exec deploy/api -- node dist/cli/optimize-images.js
import { Client } from "minio";
import { isOptimizableImage, pendingOriginals, renderVariants } from "../storage/image-variants";

const MAX_BYTES = 40 * 1024 * 1024;

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

const kb = (n: number) => `${Math.round(n / 1024)} Ko`;

async function readObject(client: Client, bucket: string, key: string): Promise<Buffer> {
  const stream = await client.getObject(bucket, key);
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of stream as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > MAX_BYTES) throw new Error(`plus de ${kb(MAX_BYTES)}`);
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function main() {
  const dryRun = process.argv.includes("--dry-run");
  const force = process.argv.includes("--force");
  const only = arg("only");
  const limit = Number(arg("limit") ?? 0) || Infinity;

  const endpoint = new URL(process.env.S3_ENDPOINT ?? "http://localhost:9000");
  const bucket = process.env.S3_BUCKET ?? "followmetravel";
  const client = new Client({
    endPoint: endpoint.hostname,
    port: Number(endpoint.port || (endpoint.protocol === "https:" ? 443 : 80)),
    useSSL: endpoint.protocol === "https:",
    accessKey: process.env.S3_ACCESS_KEY ?? "",
    secretKey: process.env.S3_SECRET_KEY ?? "",
  });

  const keys: string[] = [];
  for await (const obj of client.listObjectsV2(bucket, "", true) as AsyncIterable<{ name?: string }>) {
    if (obj.name) keys.push(obj.name);
  }
  let todo = pendingOriginals(keys, force);
  if (only) todo = todo.filter((k) => k === only);
  console.log(`${keys.length} objets dans « ${bucket} », ${todo.length} original(aux) sans copies${dryRun ? " (simulation)" : ""}.`);

  let done = 0;
  let saved = 0;
  for (const key of todo) {
    if (done >= limit) break;
    const stat = await client.statObject(bucket, key);
    const mime = String(stat.metaData?.["content-type"] ?? "");
    if (!isOptimizableImage(mime)) continue;
    if (dryRun) {
      console.log(`  ${key} (${mime}, ${kb(stat.size)})`);
      done++;
      continue;
    }
    try {
      const variants = await renderVariants(key, await readObject(client, bucket, key));
      for (const v of variants) {
        await client.putObject(bucket, v.key, v.buffer, v.buffer.length, {
          "Content-Type": "image/webp",
          "Cache-Control": "public, max-age=31536000, immutable",
        });
      }
      const largest = variants[variants.length - 1].buffer.length;
      saved += Math.max(0, stat.size - largest);
      console.log(`✓ ${key} ${kb(stat.size)} → ${variants.map((v) => `w${v.width} ${kb(v.buffer.length)}`).join(", ")}`);
      done++;
    } catch (err) {
      console.error(`✗ ${key} : ${(err as Error).message}`);
    }
  }
  console.log(dryRun ? `${done} image(s) à optimiser.` : `${done} image(s) optimisée(s) — ${kb(saved)} de moins par affichage en 1920 px.`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

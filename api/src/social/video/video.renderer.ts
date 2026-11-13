import { Injectable } from "@nestjs/common";
import { spawn, type ChildProcess } from "node:child_process";
import { stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import sharp from "sharp";
import {
  BG_SCALE, BRAND, DIMENSIONS, FPS, buildConcatArgs, buildSegmentArgs, concatList, parseProgress, planScenes, safeBox, sceneOverlay, scrimSvg, segmentFrames,
  thumbnailArgs,
  type ScenePlan, type VideoParams,
} from "./video.core";

const ASSETS = join(__dirname, "..", "..", "..", "assets");
export const LOGO_PATH = join(ASSETS, "logo-followme.png");
export const FONTS_DIR = join(ASSETS, "fonts");

// Polices du conteneur (latin + arabe) : fontconfig (pango, via librsvg dans
// sharp) lit api/assets/fonts/fonts.conf. Le Dockerfile pose aussi la variable.
if (process.platform === "linux" && !process.env.FONTCONFIG_FILE) process.env.FONTCONFIG_FILE = join(FONTS_DIR, "fonts.conf");

// Mémoire : un rendu à la fois, pas de cache libvips (voir pdf.service.ts).
sharp.cache(false);
sharp.concurrency(1);

/** Photo source : 60 Mpx au plus au décodage. */
const MAX_INPUT_PIXELS = 60_000_000;

export interface RenderJob {
  /** Dossier temporaire du rendu (créé et supprimé par l'appelant). */
  dir: string;
  params: VideoParams;
  /** Contenu des photos, dans l'ordre de params.images. */
  images: Buffer[];
  music: { buffer: Buffer; ext: string } | null;
  signal: AbortSignal;
  /** Avancement de l'encodage, de 0 à 1. */
  onProgress?: (fraction: number) => void;
}

export interface RenderResult {
  video: string;
  thumbnail: string;
  plan: ScenePlan;
  duration: number;
  width: number;
  height: number;
  size: number;
}

const even = (n: number) => Math.round(n / 2) * 2;

/**
 * Rendu d'un diaporama : photos recadrées (sharp, recadrage « attention »),
 * voiles et textes (SVG → PNG), puis un passage ffmpeg (voir buildFfmpegArgs)
 * et une vignette. Tous les fichiers vont dans job.dir (sous /tmp).
 * ffmpeg est tué (SIGKILL) dès que job.signal est interrompu (délai dépassé,
 * vidéo supprimée, arrêt de l'API).
 */
@Injectable()
export class VideoRenderer {
  ffmpegPath = process.env.FFMPEG_PATH || "ffmpeg";
  /** Fils x264 : le pod a 1 Gi (voir infra/k8s/api.yaml). */
  threads = 2;
  /** Remplacé dans les tests. */
  spawnImpl: (cmd: string, args: string[]) => ChildProcess = (cmd, args) => spawn(cmd, args, { stdio: ["ignore", "pipe", "pipe"], windowsHide: true });

  async render(job: RenderJob): Promise<RenderResult> {
    const { params, dir, signal } = job;
    const { width, height } = DIMENSIONS[params.format];
    const bw = even(width * BG_SCALE);
    const bh = even(height * BG_SCALE);
    const plan = planScenes(params);

    // Photos recadrées une fois (réutilisées par les scènes prix / dates).
    const covers = new Map<number, Buffer>();
    const cover = async (index: number) => {
      if (!covers.has(index)) {
        const buf = await sharp(job.images[index], { limitInputPixels: MAX_INPUT_PIXELS, failOn: "none" })
          .rotate()
          .resize(bw, bh, { fit: "cover", position: sharp.strategy.attention })
          .jpeg({ quality: 90 })
          .toBuffer();
        covers.set(index, buf);
      }
      return covers.get(index)!;
    };

    const backgrounds: string[] = [];
    const overlays: ({ path: string; x: number; y: number } | null)[] = [];
    for (const [i, scene] of plan.scenes.entries()) {
      throwIfAborted(signal);
      const overlay = sceneOverlay(scene, params);
      const bgPath = join(dir, `bg-${i}.jpg`);
      if (scene.image === null) {
        await this.finalBackground(bgPath, params, bw, bh, overlay?.y ?? safeBox(params.format).bottom);
      } else {
        let img = sharp(await cover(scene.image));
        if (scene.blurred) img = sharp(await img.blur(24).modulate({ brightness: 0.85, saturation: 0.9 }).toBuffer());
        const scrim = scrimSvg(scene, bw, bh);
        if (scrim) img = img.composite([{ input: Buffer.from(scrim), top: 0, left: 0 }]);
        await img.jpeg({ quality: 88 }).toFile(bgPath);
      }
      backgrounds.push(bgPath);
      if (overlay) {
        const ovPath = join(dir, `text-${i}.png`);
        await sharp(Buffer.from(overlay.svg)).png().toFile(ovPath);
        overlays.push({ path: ovPath, x: overlay.x, y: overlay.y });
      } else {
        overlays.push(null);
      }
    }
    covers.clear();

    let music: string | null = null;
    if (job.music) {
      music = join(dir, `music.${job.music.ext}`);
      await writeFile(music, job.music.buffer);
    }

    // Un processus ffmpeg par scène (2 à 4 images ouvertes : mémoire bornée), puis assemblage sans réencodage.
    const lengths = segmentFrames(plan);
    const segments: string[] = [];
    let doneFrames = 0;
    for (let i = 0; i < plan.scenes.length; i++) {
      throwIfAborted(signal);
      const out = join(dir, `part-${String(i).padStart(2, "0")}.mp4`);
      const args = buildSegmentArgs(plan, i, params.format, { backgrounds, overlays, threads: this.threads }, out);
      const before = doneFrames;
      await this.exec(args, signal, (seconds) => job.onProgress?.(Math.min(0.97, (before + seconds * FPS) / plan.totalFrames)));
      doneFrames += lengths[i];
      segments.push(out);
    }
    const list = join(dir, "parts.txt");
    await writeFile(list, concatList(segments));
    const video = join(dir, "video.mp4");
    await this.exec(buildConcatArgs(plan, list, music, video), signal);
    job.onProgress?.(1);
    const thumbnail = join(dir, "thumbnail.jpg");
    await this.exec(thumbnailArgs(video, thumbnail, Math.min(1.8, plan.duration / 2)), signal);
    const size = (await stat(video)).size;
    return { video, thumbnail, plan, duration: plan.duration, width, height, size };
  }

  /** Scène finale : fond crème, logo Follow Me Travel au-dessus du texte (zone de sécurité respectée). */
  private async finalBackground(path: string, params: VideoParams, bw: number, bh: number, textTop: number) {
    const box = safeBox(params.format);
    const k = bw / DIMENSIONS[params.format].width;
    const gap = 40;
    const availH = Math.max(80, textTop - box.top - 2 * gap);
    const meta = await sharp(LOGO_PATH).metadata();
    const ratio = (meta.width ?? 473) / (meta.height ?? 323);
    const logoW = Math.round(Math.min(box.width * 0.7, 560, availH * ratio));
    const logoH = Math.round(logoW / ratio);
    const left = Math.round((DIMENSIONS[params.format].width - logoW) / 2);
    const top = Math.round(box.top + gap + (availH - logoH) / 2);
    const logo = await sharp(LOGO_PATH).resize(Math.round(logoW * k), Math.round(logoH * k)).png().toBuffer();
    const accent = params.template === "omra" ? BRAND.gold : BRAND.orange;
    const bar = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${bw}" height="${Math.round(14 * k)}"><rect width="100%" height="100%" fill="${accent}"/></svg>`);
    await sharp({ create: { width: bw, height: bh, channels: 3, background: BRAND.cream } })
      .composite([
        { input: logo, left: Math.round(left * k), top: Math.round(top * k) },
        { input: bar, left: 0, top: bh - Math.round(14 * k) },
      ])
      .jpeg({ quality: 90 })
      .toFile(path);
  }

  /** Lance ffmpeg ; rejette avec un message lisible (fin du journal d'erreurs, jamais de chemin complet). */
  exec(args: string[], signal: AbortSignal, onTime?: (seconds: number) => void): Promise<void> {
    return new Promise((resolve, reject) => {
      if (signal.aborted) return reject(abortError(signal));
      let child: ChildProcess;
      try {
        child = this.spawnImpl(this.ffmpegPath, args);
      } catch (e) {
        return reject(e);
      }
      let stderr = "";
      let pending = "";
      const kill = () => child.kill("SIGKILL");
      signal.addEventListener("abort", kill, { once: true });
      child.stdout?.setEncoding("utf8");
      child.stdout?.on("data", (chunk: string) => {
        pending += chunk;
        const cut = pending.lastIndexOf("\n");
        if (cut < 0) return;
        const t = parseProgress(pending.slice(0, cut));
        pending = pending.slice(cut + 1);
        if (t !== null) onTime?.(t);
      });
      child.stderr?.setEncoding("utf8");
      child.stderr?.on("data", (chunk: string) => {
        stderr = (stderr + chunk).slice(-4000);
      });
      child.on("error", (e: NodeJS.ErrnoException) => {
        signal.removeEventListener("abort", kill);
        reject(e.code === "ENOENT" ? new Error("ffmpeg introuvable dans l'image de l'API.") : e);
      });
      child.on("close", (code) => {
        signal.removeEventListener("abort", kill);
        if (signal.aborted) return reject(abortError(signal));
        if (code === 0) return resolve();
        const tail = stderr.replace(/\/[^\s'"]*\/(fmt-video-[^\s/'"]*\/)?/g, "").trim().split("\n").slice(-3).join(" ").slice(0, 300);
        reject(new Error(`ffmpeg a échoué (code ${code})${tail ? ` : ${tail}` : ""}`));
      });
    });
  }
}

export class RenderAbortedError extends Error {
  constructor(readonly reason: "timeout" | "cancelled", message: string) {
    super(message);
    this.name = "RenderAbortedError";
  }
}

export function abortError(signal: AbortSignal): RenderAbortedError {
  const r = signal.reason as { name?: string } | undefined;
  return r?.name === "TimeoutError"
    ? new RenderAbortedError("timeout", "Rendu trop long (plus de 5 minutes) : réduisez le nombre d'images ou la durée par image.")
    : new RenderAbortedError("cancelled", "Rendu annulé.");
}

export function throwIfAborted(signal: AbortSignal) {
  if (signal.aborted) throw abortError(signal);
}

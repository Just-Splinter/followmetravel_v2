import { HttpException } from "@nestjs/common";
import { existsSync, readdirSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Caller } from "../src/collections/policies";
import type { Config } from "../src/config";
import { buildModel, type Doc } from "../src/seo/seo.core";
import { GRAPH_VIDEO_HOST, MetaGraphClient } from "../src/social/meta.graph";
import { isVideoUrl } from "../src/social/social.core";
import { VideoController } from "../src/social/video/video.controller";
import {
  DIMENSIONS, FPS, MAX_TOTAL_S, MIN_TOTAL_S, SAFE_ZONES, TRANSITION_FRAMES, VIDEO_FORMATS, blockSvg, buildConcatArgs, buildSegmentArgs, cleanText, concatList, escapeXml,
  formatDates, formatPrice, parseProgress, planScenes, prefillFromModel, safeBox, sceneOffsets, sceneOverlay, splitDates, splitPrice,
  segmentFrames, validateVideoInput, wrapText, type VideoFormat, type VideoParams,
} from "../src/social/video/video.core";
import { abortError } from "../src/social/video/video.renderer";
import { INTERRUPTED_VIDEO, MAX_QUEUE, VideoService } from "../src/social/video/video.service";
import { AUDIO_MIME, checkUpload } from "../src/storage/storage.controller";

const S3 = "https://s3.test/followmetravel";
const SITE = "https://www.followmetravel.ma";
const IMG = (n: number) => `${S3}/img-${n}.jpg`;
const T0 = Date.parse("2026-11-13T10:00:00Z");

const agent: Caller = { id: "agent1", name: "Agent", roles: ["agent"], isAdmin: false, isStaff: true };

function params(over: Partial<VideoParams> = {}, texts: Partial<VideoParams["texts"]> = {}): VideoParams {
  return {
    postId: null,
    engine: "slideshow",
    format: "vertical",
    language: "fr",
    template: "depart",
    images: [IMG(1), IMG(2), IMG(3)],
    texts: { title: "Bali Évasion", subtitle: "9 jours · Indonésie", price: "À partir de 14 900 DH", dates: "Départs : 19 déc., 10 janv.", cta: "Réservez sur followmetravel.ma", perImage: [], ...texts },
    durationPerImage: 3,
    musicUrl: null,
    ...over,
  };
}

/* ── Validation ───────────────────────────────────────────────────────── */

describe("validation des paramètres", () => {
  const ok = { format: "vertical", engine: "slideshow", language: "fr", template: "depart", images: [IMG(1), IMG(2)], texts: { title: "Bali" }, durationPerImage: 3 };

  it("corps complet accepté, valeurs par défaut", () => {
    const p = validateVideoInput(ok, S3);
    expect(p).toMatchObject({ format: "vertical", engine: "slideshow", language: "fr", template: "depart", durationPerImage: 3, musicUrl: null, postId: null });
    expect(validateVideoInput({ images: [IMG(1), IMG(2)], texts: { title: "x" } }, S3)).toMatchObject({ format: "vertical", template: "libre", durationPerImage: 3 });
  });

  it("nombre d'images : 2 à 10", () => {
    expect(validateVideoInput({ ...ok, images: [IMG(1)] }, S3)).toHaveProperty("error");
    expect(validateVideoInput({ ...ok, images: Array.from({ length: 11 }, (_, i) => IMG(i)) }, S3)).toHaveProperty("error");
    expect(validateVideoInput({ ...ok, images: Array.from({ length: 10 }, (_, i) => IMG(i)) }, S3)).not.toHaveProperty("error");
    expect(validateVideoInput({ ...ok, images: "x" }, S3)).toHaveProperty("error");
  });

  it("origine des URLs : stockage du site uniquement (images et musique)", () => {
    expect(validateVideoInput({ ...ok, images: [IMG(1), "https://evil.example/a.jpg"] }, S3)).toMatchObject({ error: expect.stringContaining("stockage") });
    expect(validateVideoInput({ ...ok, images: [IMG(1), `${S3}/../secret`] }, S3)).toHaveProperty("error");
    expect(validateVideoInput({ ...ok, images: [IMG(1), "http://169.254.169.254/latest"] }, S3)).toHaveProperty("error");
    expect(validateVideoInput({ ...ok, musicUrl: "https://cdn.example/song.mp3" }, S3)).toHaveProperty("error");
    expect(validateVideoInput({ ...ok, musicUrl: `${S3}/song.mp3` }, S3)).toMatchObject({ musicUrl: `${S3}/song.mp3` });
  });

  it("durée par image 2 à 5 s ; format, moteur, langue, modèle connus ; titre obligatoire ; longueurs", () => {
    expect(validateVideoInput({ ...ok, durationPerImage: 1.5 }, S3)).toHaveProperty("error");
    expect(validateVideoInput({ ...ok, durationPerImage: 6 }, S3)).toHaveProperty("error");
    expect(validateVideoInput({ ...ok, durationPerImage: "abc" }, S3)).toHaveProperty("error");
    expect(validateVideoInput({ ...ok, durationPerImage: 5 }, S3)).not.toHaveProperty("error");
    expect(validateVideoInput({ ...ok, format: "portrait" }, S3)).toHaveProperty("error");
    expect(validateVideoInput({ ...ok, engine: "veo" }, S3)).toMatchObject({ error: expect.stringContaining("slideshow") });
    expect(validateVideoInput({ ...ok, language: "en" }, S3)).toHaveProperty("error");
    expect(validateVideoInput({ ...ok, template: "noel" }, S3)).toHaveProperty("error");
    expect(validateVideoInput({ ...ok, texts: { title: "  " } }, S3)).toMatchObject({ error: expect.stringContaining("Titre") });
    expect(validateVideoInput({ ...ok, texts: { title: "x".repeat(71) } }, S3)).toHaveProperty("error");
    expect(validateVideoInput({ ...ok, texts: { title: "x", perImage: ["a", "b", "c"] } }, S3)).toHaveProperty("error");
    expect(validateVideoInput({ ...ok, postId: "../x" }, S3)).toHaveProperty("error");
  });

  it("textes nettoyés : caractères de contrôle retirés, espaces réduits", () => {
    const p = validateVideoInput({ ...ok, texts: { title: " Bali\u0000\u0007 \n  Évasion ", perImage: ["a\tb"] } }, S3) as VideoParams;
    expect(p.texts.title).toBe("Bali Évasion");
    expect(p.texts.perImage).toEqual(["a b"]);
    expect(cleanText("a​b﻿")).toBe("a b");
  });
});

/* ── Scènes et durées ─────────────────────────────────────────────────── */

describe("plan des scènes", () => {
  it("ouverture, une scène par photo, dates puis prix (modèle départ), fin ; fondus déduits", () => {
    const plan = planScenes(params());
    expect(plan.scenes.map((s) => s.kind)).toEqual(["opening", "photo", "photo", "dates", "price", "final"]);
    expect(plan.scenes.map((s) => s.image)).toEqual([0, 1, 2, 1, 0, null]);
    const sum = plan.scenes.reduce((s, x) => s + x.frames, 0);
    expect(plan.totalFrames).toBe(sum - TRANSITION_FRAMES * (plan.scenes.length - 1));
    expect(plan.duration).toBe(plan.totalFrames / FPS);
    expect(planScenes(params({ template: "destination" })).scenes.map((s) => s.kind)).toEqual(["opening", "photo", "photo", "price", "dates", "final"]);
  });

  it("sans prix ni dates : pas de scène correspondante", () => {
    expect(planScenes(params({}, { price: "", dates: "" })).scenes.map((s) => s.kind)).toEqual(["opening", "photo", "photo", "final"]);
  });

  it("toujours entre 10 et 45 s, quel que soit le nombre d'images et la durée par image", () => {
    for (const n of [2, 3, 5, 10]) {
      for (const d of [2, 3.5, 5]) {
        for (const texts of [{}, { price: "", dates: "" }]) {
          const plan = planScenes(params({ images: Array.from({ length: n }, (_, i) => IMG(i)), durationPerImage: d }, texts));
          expect(plan.duration).toBeGreaterThanOrEqual(MIN_TOTAL_S);
          expect(plan.duration).toBeLessThanOrEqual(MAX_TOTAL_S);
          for (const s of plan.scenes) expect(s.frames).toBeGreaterThan(TRANSITION_FRAMES * 2);
        }
      }
    }
    // 10 images × 5 s : trop long, ramené à 45 s exactement.
    expect(planScenes(params({ images: Array.from({ length: 10 }, (_, i) => IMG(i)), durationPerImage: 5 })).duration).toBe(MAX_TOTAL_S);
    // 2 images × 2 s sans prix ni dates : allongé à 10 s.
    expect(planScenes(params({ images: [IMG(1), IMG(2)], durationPerImage: 2 }, { price: "", dates: "" })).duration).toBe(MIN_TOTAL_S);
  });

  it("décalages des fondus : chaque scène commence avant la fin de la précédente", () => {
    const plan = planScenes(params());
    const off = sceneOffsets(plan);
    expect(off[0]).toBe(0);
    expect(off[1]).toBeCloseTo((plan.scenes[0].frames - TRANSITION_FRAMES) / FPS, 5);
    const last = plan.scenes.length - 1;
    expect(off[last] + plan.scenes[last].frames / FPS).toBeCloseTo(plan.duration, 5);
  });
});

/* ── Commande ffmpeg ──────────────────────────────────────────────────── */

describe("commande ffmpeg", () => {
  const inputs = (plan: ReturnType<typeof planScenes>) => ({
    backgrounds: plan.scenes.map((_, i) => `/tmp/x/bg-${i}.jpg`),
    overlays: plan.scenes.map((_, i) => (i % 2 === 0 ? { path: `/tmp/x/text-${i}.png`, x: 108, y: 900 } : null)),
    threads: 2,
  });
  const fcOf = (args: string[]) => args[args.indexOf("-filter_complex") + 1];

  it("morceaux : longueurs exactes (fondus partagés), somme = durée totale", () => {
    const plan = planScenes(params());
    const lengths = segmentFrames(plan);
    expect(lengths[0]).toBe(plan.scenes[0].frames);
    for (let i = 1; i < lengths.length; i++) expect(lengths[i]).toBe(plan.scenes[i].frames - TRANSITION_FRAMES);
    expect(lengths.reduce((x, y) => x + y, 0)).toBe(plan.totalFrames);
  });

  it("H.264 high yuv420p 30 i/s, veryfast, fils limités, sans audio, durée exacte ; 2 à 4 images ouvertes par processus", () => {
    const plan = planScenes(params());
    const lengths = segmentFrames(plan);
    for (let i = 0; i < plan.scenes.length; i++) {
      const args = buildSegmentArgs(plan, i, "vertical", inputs(plan), `/tmp/x/part-${i}.mp4`);
      const opt = (k: string) => args[args.indexOf(k) + 1];
      expect(opt("-c:v")).toBe("libx264");
      expect(opt("-profile:v")).toBe("high");
      expect(opt("-pix_fmt")).toBe("yuv420p");
      expect(opt("-preset")).toBe("veryfast");
      expect(opt("-r")).toBe("30");
      expect(opt("-threads")).toBe("2");
      expect(opt("-frames:v")).toBe(String(lengths[i]));
      expect(args).toContain("-an");
      expect(args).not.toContain("-loop"); // chaque image décodée une fois
      const nInputs = args.filter((x) => x === "-i").length;
      expect(nInputs).toBeGreaterThanOrEqual(1);
      expect(nInputs).toBeLessThanOrEqual(4);
      expect(args.at(-1)).toBe(`/tmp/x/part-${i}.mp4`);
    }
  });

  it("filtres : zoompan à la taille du format, fondu enchaîné vers la scène suivante, textes en fondu, fondus au noir début / fin", () => {
    for (const format of VIDEO_FORMATS) {
      const plan = planScenes(params({ format }));
      const { width, height } = DIMENSIONS[format];
      const last = plan.scenes.length - 1;
      const lengths = segmentFrames(plan);
      const fcs = plan.scenes.map((_, i) => fcOf(buildSegmentArgs(plan, i, format, inputs(plan), "/tmp/o.mp4")));
      fcs.forEach((fc, i) => {
        expect(fc).toContain(`s=${width}x${height}:fps=30`);
        expect(fc).toContain(`d=${plan.scenes[i].frames}:`);
        expect(fc).toMatch(/\[vout\]$/);
        if (i < last) {
          expect(fc).toContain(`xfade=transition=fade:duration=0.5:offset=${Math.round(((lengths[i] - TRANSITION_FRAMES) / FPS) * 1000) / 1000}`);
          expect(fc).toContain(`trim=end_frame=${TRANSITION_FRAMES}`);
        } else expect(fc).not.toContain("xfade");
        if (i > 0) expect(fc).toContain(`trim=start_frame=${TRANSITION_FRAMES}`);
      });
      expect(fcs[0]).toContain("fade=t=in:st=0:d=0.3");
      expect(fcs[0]).toContain("overlay=x=108:y=900");
      expect(fcs[0]).toContain("fade=t=in:st=0.2:d=0.5:alpha=1");
      expect(fcs[last]).toContain("fade=t=out:st=");
    }
  });

  it("assemblage : concat sans réencodage, +faststart, sans audio par défaut", () => {
    const plan = planScenes(params());
    const args = buildConcatArgs(plan, "/tmp/x/parts.txt", null, "/tmp/x/video.mp4");
    expect(args.join(" ")).toContain("-f concat -safe 0 -i /tmp/x/parts.txt");
    expect(args[args.indexOf("-c:v") + 1]).toBe("copy");
    expect(args[args.indexOf("-movflags") + 1]).toBe("+faststart");
    expect(args).toContain("-an");
    expect(concatList(["/tmp/a b/p'1.mp4"])).toBe("file '/tmp/a b/p'\\''1.mp4'\n");
  });

  it("musique : en boucle, coupée à la durée, fondus d'entrée et de sortie, AAC 48 kHz", () => {
    const plan = planScenes(params());
    const args = buildConcatArgs(plan, "/tmp/x/parts.txt", "/tmp/x/music.mp3", "/tmp/x/video.mp4");
    const fc = fcOf(args);
    expect(args.join(" ")).toContain("-stream_loop -1 -i /tmp/x/music.mp3");
    expect(fc).toContain(`atrim=0:${Math.round(plan.duration * 1000) / 1000}`);
    expect(fc).toContain("afade=t=in:st=0:d=1");
    expect(fc).toContain(`afade=t=out:st=${Math.round((plan.duration - 2) * 1000) / 1000}:d=2`);
    expect(args[args.indexOf("-c:a") + 1]).toBe("aac");
    expect(args[args.indexOf("-ar") + 1]).toBe("48000");
    expect(args).not.toContain("-an");
  });

  it("progression : out_time_us lu dans la sortie -progress", () => {
    expect(parseProgress("frame=10\nout_time_us=1500000\nprogress=continue\n")).toBe(1.5);
    expect(parseProgress("frame=10\nout_time_ms=2000000\nout_time_us=2500000\n")).toBe(2.5);
    expect(parseProgress("progress=end\n")).toBeNull();
  });
});

/* ── Textes : SVG, zones de sécurité, arabe ───────────────────────────── */

describe("textes superposés (SVG)", () => {
  it("échappement XML : aucune balise ni entité injectée", () => {
    expect(escapeXml(`<script>alert("x")</script> & 'y'`)).toBe("&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; &amp; &apos;y&apos;");
    const ov = sceneOverlay(planScenes(params({}, { title: `Bali <b>&</b> "Lombok"` })).scenes[0], params({}, { title: `Bali <b>&</b> "Lombok"` }))!;
    expect(ov.svg).not.toContain("<b>");
    expect(ov.svg).toContain("&lt;b&gt;&amp;&lt;/b&gt;");
    expect(ov.svg).toContain("&quot;Lombok&quot;");
    expect(ov.svg.match(/<text /g)!.length).toBe(ov.svg.match(/<\/text>/g)!.length);
  });

  it("arabe : direction rtl, langue ar, police Noto Sans Arabic ; français : pas de rtl", () => {
    const ar = params({ language: "ar" }, { title: "رحلة إلى بالي", price: "ابتداءً من 14 900 درهم" });
    const plan = planScenes(ar);
    const svg = sceneOverlay(plan.scenes[0], ar)!.svg;
    expect(svg).toContain('direction="rtl"');
    expect(svg).toContain('xml:lang="ar"');
    expect(svg).toContain("Noto Sans Arabic");
    expect(svg).toContain("رحلة إلى بالي");
    const fr = sceneOverlay(planScenes(params()).scenes[0], params())!.svg;
    expect(fr).not.toContain('direction="rtl"');
    expect(fr).toContain('xml:lang="fr"');
  });

  it("aucun texte hors des zones de sécurité (vertical : 15 % haut, 20 % bas), dans tous les formats", () => {
    const long = { title: "Grand tour de Thaïlande, du nord au sud avec plages", subtitle: "12 jours · Thaïlande · vols et hôtels inclus, guide francophone", perImage: ["", "Temple d'or de Chiang Mai", "Plages de Krabi et îles Phi Phi"] };
    for (const format of VIDEO_FORMATS as readonly VideoFormat[]) {
      for (const language of ["fr", "ar"] as const) {
        const p = params({ format, language }, long);
        const box = safeBox(format);
        const { height } = DIMENSIONS[format];
        for (const scene of planScenes(p).scenes) {
          const ov = sceneOverlay(scene, p);
          if (!ov) continue;
          expect(ov.y).toBeGreaterThanOrEqual(box.top);
          expect(ov.y + ov.height).toBeLessThanOrEqual(box.bottom);
          expect(ov.x).toBeGreaterThanOrEqual(box.left);
          expect(ov.x + ov.width).toBeLessThanOrEqual(box.right);
          if (format === "vertical") {
            expect(ov.y).toBeGreaterThanOrEqual(height * SAFE_ZONES.vertical.top);
            expect(ov.y + ov.height).toBeLessThanOrEqual(height * (1 - SAFE_ZONES.vertical.bottom));
          }
        }
      }
    }
  });

  it("lignes coupées sur les mots, police réduite si besoin, « … » en dernier recours", () => {
    const w = wrapText("un deux trois quatre cinq six sept huit neuf dix", 300, 60, { bold: true, maxLines: 2, minSize: 36 });
    expect(w.lines.length).toBeLessThanOrEqual(2);
    expect(w.size).toBeLessThan(60);
    const cut = wrapText("x".repeat(200), 300, 60, { bold: false, maxLines: 1, minSize: 40 });
    expect(cut.lines[0].endsWith("…")).toBe(true);
  });

  it("scène finale : site ajouté sous l'appel à l'action, sans doublon", () => {
    const fin = (cta: string) => {
      const p = params({}, { cta });
      return sceneOverlay(planScenes(p).scenes.at(-1)!, p)!.svg.match(/followmetravel\.ma/g)?.length ?? 0;
    };
    expect(fin("Réservez sur followmetravel.ma")).toBe(1);
    expect(fin("Appelez-nous au 05 22 00 00 00")).toBe(1);
  });

  it("prix et dates découpés en libellé + valeur", () => {
    expect(splitPrice("À partir de 14 900 DH")).toEqual({ label: "À partir de", amount: "14 900 DH" });
    expect(splitPrice("ابتداءً من 14 900 درهم")).toEqual({ label: "ابتداءً من", amount: "14 900 درهم" });
    expect(splitPrice("Prix sur demande")).toEqual({ label: "", amount: "Prix sur demande" });
    expect(splitDates("Départs : 19 déc., 10 oct.")).toEqual({ label: "Départs", dates: "19 déc., 10 oct." });
  });

  it("SVG valide, rendu en PNG transparent par sharp (FR et AR)", async () => {
    for (const language of ["fr", "ar"] as const) {
      const p = params({ language }, language === "ar" ? { title: "عمرة 2027 & <رمضان>", subtitle: "مكة المكرمة والمدينة المنورة" } : {});
      const ov = sceneOverlay(planScenes(p).scenes[0], p)!;
      const png = await sharp(Buffer.from(ov.svg)).png().toBuffer();
      const meta = await sharp(png).metadata();
      expect(meta.hasAlpha).toBe(true);
      expect(meta.width).toBe(ov.width);
      expect(meta.height).toBe(ov.height);
      const { svg } = blockSvg([{ text: "<x>", size: 40, bold: false, color: "#fff" }], 400, language, { shadow: true });
      await expect(sharp(Buffer.from(svg)).png().toBuffer()).resolves.toBeInstanceOf(Buffer);
    }
  });
});

/* ── Pré-remplissage depuis le catalogue ──────────────────────────────── */

describe("pré-remplissage (catalogue simulé)", () => {
  const today = "2026-11-13";
  const pkg = (id: string, over: Record<string, unknown> = {}, data: Record<string, unknown> = {}): Doc => ({
    $id: id,
    title: "Bali Évasion",
    status: "active",
    country: "Indonésie",
    basePrice: 14900,
    destinations: ["dest-indo"],
    $updatedAt: "2026-10-01T00:00:00Z",
    data: JSON.stringify({ durationLabel: "9 jours", heroBg: `${S3}/bali-hero.jpg`, gallery: [{ url: `${S3}/bali-1.jpg` }, { url: "https://unsplash.example/x.jpg" }], ...data }),
    ...over,
  });
  const model = buildModel({
    products: [
      pkg("pkg-bali"),
      pkg("pkg-noprice", { title: "Lombok", basePrice: 0 }),
      { $id: "omra-1", title: "Omra Ramadan", status: "active", basePrice: 0, data: JSON.stringify({ kind: "omra", year: 2027, duration: "15 jours", pricing: [{ price: 21500 }, { price: 18900 }], dates: [{ from: "2026-10-01" }, { from: "2027-02-20" }, { from: "2027-03-05" }] }) },
    ],
    destinations: [{ $id: "dest-indo", name: "Indonésie", status: "active", image: `${S3}/indo.jpg` }],
    departures: [
      { packageId: "pkg-bali", title: "Bali", start: "2026-10-10", end: "2026-10-19", price: 14900, closed: false, remaining: 4 }, // passé
      { packageId: "pkg-bali", title: "Bali", start: "2026-12-19", end: "2026-12-28", price: 15900, closed: false, remaining: 6 },
      { packageId: "pkg-bali", title: "Bali", start: "2027-01-10", end: "2027-01-19", price: 14900, closed: true, remaining: 0 }, // complet
      { packageId: "pkg-bali", title: "Bali", start: "2027-02-05", end: "2027-02-14", price: 14900, closed: false, remaining: 10 },
    ],
    agency: {},
    overrides: new Map(),
    today,
  });

  it("fiche voyage : titre, prix réel, prochains départs ouverts uniquement, photos du stockage", () => {
    const p = prefillFromModel(model, "/voyages/pkg-bali/bali-evasion", "fr", S3)!;
    expect(p.template).toBe("depart");
    expect(p.page).toMatchObject({ type: "package", label: "Bali Évasion" });
    expect(p.texts.title).toBe("Bali Évasion");
    expect(p.texts.subtitle).toBe("9 jours · Indonésie");
    expect(p.texts.price).toBe("À partir de 14 900 DH");
    expect(p.texts.dates).toBe("Départs : 19 déc., 5 févr.");
    expect(p.images).toEqual([`${S3}/bali-hero.jpg`, `${S3}/bali-1.jpg`]);
  });

  it("aucun chiffre inventé : sans prix ni départ, champs vides", () => {
    const p = prefillFromModel(model, "/voyages/pkg-noprice/lombok", "fr", S3)!;
    expect(p.texts.price).toBe("");
    expect(p.texts.dates).toBe("");
    expect(JSON.stringify(p.texts)).not.toMatch(/\d{3}/);
  });

  it("arabe : prix en dirhams, mois en arabe, traductions du package si présentes", () => {
    const p = prefillFromModel(model, "/voyages/pkg-bali/bali-evasion", "ar", S3, { title: "بالي", subtitle: "9 أيام · إندونيسيا" })!;
    expect(p.texts.title).toBe("بالي");
    expect(p.texts.price).toBe("ابتداءً من 14 900 درهم");
    expect(p.texts.dates.startsWith("مواعيد الانطلاق:")).toBe(true);
    expect(p.texts.dates).toContain("19");
    expect(p.texts.cta).toContain("followmetravel.ma");
  });

  it("destination et Omra : prix minimal et dates à venir du catalogue", () => {
    const d = prefillFromModel(model, "/voyages-organises/indonesie", "fr", S3)!;
    expect(d.template).toBe("destination");
    expect(d.texts.price).toBe("À partir de 14 900 DH");
    expect(d.texts.subtitle).toBe("2 circuits au départ de Casablanca");
    expect(d.images[0]).toBe(`${S3}/indo.jpg`);
    const o = prefillFromModel(model, "/omra", "fr", S3)!;
    expect(o.template).toBe("omra");
    expect(o.texts.title).toBe("Omra 2027");
    expect(o.texts.price).toBe("À partir de 18 900 DH");
    expect(o.texts.dates).toBe("Départs : 20 févr., 5 mars");
  });

  it("page inconnue ou package absent : null", () => {
    expect(prefillFromModel(model, "/contact", "fr", S3)).toBeNull();
    expect(prefillFromModel(model, "/voyages/inconnu/x", "fr", S3)).toBeNull();
    expect(formatPrice(0, "fr")).toBe("");
    expect(formatDates([], "fr")).toBe("");
  });
});

/* ── File de rendus ───────────────────────────────────────────────────── */

type Row = Record<string, any>;
const norm = (v: unknown) => (v instanceof Date ? v.getTime() : v);

/** Base en mémoire : requêtes de social.sql.ts (insert / select / update / delete) + marqueurs. */
class FakeDb {
  tables = new Map<string, Row[]>();
  usage: Row[] = [];
  t(name: string) {
    if (!this.tables.has(name)) this.tables.set(name, []);
    return this.tables.get(name)!;
  }
  async query(sql: string, params: any[] = []) {
    const rows = this.exec(sql.trim(), params);
    return { rows, rowCount: rows.length };
  }
  private val(token: string, params: any[]) {
    const m = /^\$(\d+)(::jsonb)?$/.exec(token.trim())!;
    const v = params[Number(m[1]) - 1];
    return m[2] ? JSON.parse(v) : v;
  }
  private where(clause: string | undefined, params: any[]) {
    if (!clause) return () => true;
    const tests = clause.split(" AND ").map((c) => {
      let m = /^(\w+) = ANY\(\$(\d+)\)$/.exec(c);
      if (m) {
        const [col, list] = [m[1], params[Number(m[2]) - 1] as unknown[]];
        return (r: Row) => list.some((x) => norm(x) === norm(r[col]));
      }
      m = /^(\w+) = (\$\d+)$/.exec(c);
      if (!m) throw new Error(`condition non simulée : ${c}`);
      const [col, v] = [m[1], norm(this.val(m[2], params))];
      return (r: Row) => norm(r[col]) === v;
    });
    return (r: Row) => tests.every((t) => t(r));
  }
  private exec(sql: string, params: any[]): Row[] {
    if (sql.startsWith("/* social:video:usage */")) return this.usage.filter((p) => p.media.includes(params[0]));
    let m = /^INSERT INTO (\w+) \((.+?)\) VALUES \((.+?)\) RETURNING \*$/s.exec(sql);
    if (m) {
      const cols = m[2].split(", ");
      const vals = m[3].split(", ").map((v) => this.val(v, params));
      const row = Object.fromEntries(cols.map((c, i) => [c, vals[i]]));
      this.t(m[1]).push(row);
      return [{ ...row }];
    }
    m = /^SELECT \* FROM (\w+)(?: WHERE (.+?))?(?: ORDER BY (\w+)( DESC)?)?(?: LIMIT (\d+))?$/s.exec(sql);
    if (m) {
      let rows = this.t(m[1]).filter(this.where(m[2], params));
      if (m[3]) rows = [...rows].sort((a, b) => ((norm(a[m![3]]) as number) - (norm(b[m![3]]) as number)) * (m![4] ? -1 : 1));
      if (m[5]) rows = rows.slice(0, Number(m[5]));
      return rows.map((r) => ({ ...r }));
    }
    m = /^UPDATE (\w+) SET (.+?) WHERE (.+?) RETURNING \*$/s.exec(sql);
    if (m) {
      const sets = m[2].split(", ").map((s) => {
        const x = /^(\w+) = (.+)$/.exec(s)!;
        return [x[1], this.val(x[2], params)] as const;
      });
      const rows = this.t(m[1]).filter(this.where(m[3], params));
      for (const r of rows) for (const [c, v] of sets) r[c] = v;
      return rows.map((r) => ({ ...r }));
    }
    m = /^DELETE FROM (\w+) WHERE (.+?) RETURNING \*$/s.exec(sql);
    if (m) {
      const test = this.where(m[2], params);
      const all = this.t(m[1]);
      this.tables.set(m[1], all.filter((r) => !test(r)));
      return all.filter(test);
    }
    throw new Error(`requête non simulée : ${sql.slice(0, 80)}`);
  }
}

describe("file de rendus", () => {
  let tmpRoot: string;
  beforeAll(async () => {
    tmpRoot = await mkdtemp(join(tmpdir(), "fmt-video-test-"));
  });
  afterAll(async () => {
    await rm(tmpRoot, { recursive: true, force: true });
  });

  function setup(opts: { fail?: boolean; hang?: boolean } = {}) {
    const db = new FakeDb();
    db.t("social_posts").push({ id: "post1", title: "Promo Bali", status: "draft", media: [] });
    const audit = { record: vi.fn(async () => {}) };
    const objects = new Map<string, string>([["img-1.jpg", "image/jpeg"], ["img-2.jpg", "image/png"], ["img-3.jpg", "image/jpeg"], ["song.mp3", "audio/mpeg"], ["doc.pdf", "application/pdf"]]);
    const storage = {
      stat: vi.fn(async (id: string) => {
        if (!objects.has(id)) throw new Error("absent");
        return { size: 1000, metaData: { "content-type": objects.get(id) } };
      }),
      getBuffer: vi.fn(async (id: string) => ({ buffer: Buffer.from(id), contentType: objects.get(id)! })),
      putFile: vi.fn(async (id: string, _path: string, mime: string) => void objects.set(id, mime)),
      remove: vi.fn(async (id: string) => void objects.delete(id)),
      publicUrl: (id: string) => `${S3}/${id}`,
    };
    let active = 0;
    const renderer = {
      maxActive: 0,
      dirs: [] as string[],
      calls: 0,
      render: vi.fn(async (job: { dir: string; signal: AbortSignal; onProgress?: (f: number) => void }) => {
        renderer.calls++;
        active++;
        renderer.maxActive = Math.max(renderer.maxActive, active);
        renderer.dirs.push(job.dir);
        try {
          await writeFile(join(job.dir, "video.mp4"), "mp4");
          await writeFile(join(job.dir, "thumbnail.jpg"), "jpg");
          job.onProgress?.(0.5);
          if (opts.hang) {
            await new Promise((_, reject) => {
              if (job.signal.aborted) return reject(abortError(job.signal));
              job.signal.addEventListener("abort", () => reject(abortError(job.signal)), { once: true });
            });
          }
          await new Promise((r) => setTimeout(r, 5));
          if (opts.fail) throw new Error("ffmpeg a échoué (code 1) : Invalid data");
          return { video: join(job.dir, "video.mp4"), thumbnail: join(job.dir, "thumbnail.jpg"), duration: 21.5, width: 1080, height: 1920, size: 3, plan: null };
        } finally {
          active--;
        }
      }),
    };
    const config = { s3: { publicUrl: S3 }, seo: { siteUrl: SITE } } as unknown as Config;
    const svc = new VideoService(db as never, storage as never, renderer as never, {} as never, {} as never, audit as never, config);
    svc.tmpRoot = tmpRoot;
    svc.now = () => T0;
    return { db, storage, renderer, svc, objects, audit };
  }

  const body = (over: Record<string, unknown> = {}) => ({ format: "vertical", language: "fr", template: "depart", images: [IMG(1), IMG(2), IMG(3)], texts: { title: "Bali" }, durationPerImage: 3, ...over });

  it("création → 202 « queued » ; rendu → « done », MP4 + vignette dans le stockage, fichiers temporaires supprimés", async () => {
    const env = setup();
    const v = await env.svc.create(body({ postId: "post1" }), agent);
    expect(v).toMatchObject({ status: "queued", postId: "post1", format: "vertical", width: 1080, height: 1920 });
    await env.svc.idle();
    const done = await env.svc.get(v.id);
    expect(done).toMatchObject({ status: "done", progress: 100, duration: 21.5, size: 3, videoUrl: `${S3}/video-${v.id}.mp4`, thumbnailUrl: `${S3}/video-${v.id}.jpg`, error: null });
    expect(isVideoUrl(done.videoUrl)).toBe(true);
    expect(env.storage.putFile).toHaveBeenCalledWith(`video-${v.id}.mp4`, expect.any(String), "video/mp4", expect.any(String));
    expect(env.renderer.dirs[0].startsWith(join(tmpRoot, "fmt-video-"))).toBe(true);
    expect(existsSync(env.renderer.dirs[0])).toBe(false);
    expect(readdirSync(tmpRoot)).toEqual([]);
    expect((await env.svc.list("post1")).videos.map((x) => x.id)).toEqual([v.id]);
  });

  it("un seul rendu à la fois ; file limitée", async () => {
    const env = setup();
    const ids = [];
    for (let i = 0; i < 3; i++) ids.push((await env.svc.create(body(), agent)).id);
    await env.svc.idle();
    expect(env.renderer.calls).toBe(3);
    expect(env.renderer.maxActive).toBe(1);
    for (const id of ids) expect((await env.svc.get(id)).status).toBe("done");

    const busy = setup({ hang: true });
    for (let i = 0; i < MAX_QUEUE; i++) await busy.svc.create(body(), agent);
    await expect(busy.svc.create(body(), agent)).rejects.toMatchObject({ status: 429 });
    busy.svc.beforeApplicationShutdown();
    await busy.svc.idle();
    expect(readdirSync(tmpRoot)).toEqual([]);
  });

  it("échec de ffmpeg : « failed » avec message, rien dans le stockage, dossier temporaire supprimé", async () => {
    const env = setup({ fail: true });
    const v = await env.svc.create(body(), agent);
    await env.svc.idle();
    const failed = await env.svc.get(v.id);
    expect(failed.status).toBe("failed");
    expect(failed.error).toContain("ffmpeg a échoué");
    expect(env.storage.putFile).not.toHaveBeenCalled();
    expect(readdirSync(tmpRoot)).toEqual([]);
  });

  it("délai dépassé : ffmpeg interrompu, « failed » (rendu trop long), dossier supprimé", async () => {
    const env = setup({ hang: true });
    env.svc.timeoutMs = 30;
    const v = await env.svc.create(body(), agent);
    await env.svc.idle();
    expect(await env.svc.get(v.id)).toMatchObject({ status: "failed", error: expect.stringContaining("trop long") });
    expect(readdirSync(tmpRoot)).toEqual([]);
  });

  it("suppression pendant le rendu : rendu annulé, ligne et fichiers supprimés ; refus si un post l'utilise", async () => {
    const env = setup({ hang: true });
    const v = await env.svc.create(body(), agent);
    await new Promise((r) => setTimeout(r, 20));
    expect((await env.svc.get(v.id)).status).toBe("rendering");
    await env.svc.remove(v.id, agent);
    await env.svc.idle();
    await expect(env.svc.get(v.id)).rejects.toMatchObject({ status: 404 });
    expect(readdirSync(tmpRoot)).toEqual([]);

    const ok = setup();
    const w = await ok.svc.create(body(), agent);
    await ok.svc.idle();
    const url = (await ok.svc.get(w.id)).videoUrl!;
    ok.db.usage.push({ id: "post1", title: "Promo Bali", status: "scheduled", media: [url] });
    await expect(ok.svc.remove(w.id, agent)).rejects.toMatchObject({ status: 409 });
    ok.db.usage = [];
    await ok.svc.remove(w.id, agent);
    expect(ok.objects.has(`video-${w.id}.mp4`)).toBe(false);
    expect(ok.objects.has(`video-${w.id}.jpg`)).toBe(false);
  });

  it("contrôles à la création : images du stockage (types image), musique audio, post existant", async () => {
    const env = setup();
    await expect(env.svc.create(body({ images: [IMG(1), `${S3}/missing.jpg`] }), agent)).rejects.toMatchObject({ status: 400 });
    await expect(env.svc.create(body({ images: [IMG(1), `${S3}/doc.pdf`] }), agent)).rejects.toMatchObject({ status: 400 });
    await expect(env.svc.create(body({ musicUrl: IMG(1) }), agent)).rejects.toMatchObject({ status: 400 });
    await expect(env.svc.create(body({ postId: "nope" }), agent)).rejects.toMatchObject({ status: 404 });
    const v = await env.svc.create(body({ musicUrl: `${S3}/song.mp3` }), agent);
    await env.svc.idle();
    expect(env.storage.getBuffer).toHaveBeenCalledWith("song.mp3", expect.any(Number));
    expect((await env.svc.get(v.id)).params.musicUrl).toBe(`${S3}/song.mp3`);
  });

  it("redémarrage : rendus en attente ou en cours passés en échec (jamais relancés d'office)", async () => {
    const env = setup();
    env.db.t("social_videos").push({ id: "a", status: "rendering" }, { id: "b", status: "queued" }, { id: "c", status: "done" });
    await env.svc.onApplicationBootstrap();
    expect(env.db.t("social_videos").map((r) => [r.id, r.status])).toEqual([["a", "failed"], ["b", "failed"], ["c", "done"]]);
    expect(env.db.t("social_videos")[0].error).toBe(INTERRUPTED_VIDEO);
  });
});

/* ── Publication : Reels et vidéo Facebook ────────────────────────────── */

describe("publication vidéo (client Graph bouchonné)", () => {
  const TOKEN = "EAApageTOKEN1234567890abcdefghij";
  const VIDEO = `${S3}/video-abc.mp4`;
  function client(replies: unknown[]) {
    const g = new MetaGraphClient();
    const sleeps: number[] = [];
    g.sleep = async (ms: number) => void sleeps.push(ms);
    const calls: { url: URL; method: string; body: any; auth?: string }[] = [];
    g.fetchImpl = vi.fn(async (url: string, init: RequestInit) => {
      calls.push({ url: new URL(url), method: String(init.method), body: init.body ? JSON.parse(String(init.body)) : undefined, auth: (init.headers as Record<string, string>).Authorization });
      return new Response(JSON.stringify(replies.shift() ?? {}), { status: 200 });
    }) as never;
    return { g, calls, sleeps, path: () => calls.map((c) => `${c.method} ${c.url.pathname}`) };
  }

  it("Reel : conteneur REELS → attente FINISHED (délais croissants) → media_publish → permalien", async () => {
    const { g, calls, sleeps, path } = client([{ id: "c1" }, { status_code: "IN_PROGRESS" }, { status_code: "IN_PROGRESS" }, { status_code: "FINISHED" }, { id: "m1" }, { permalink: "https://www.instagram.com/reel/AAA/" }]);
    const res = await g.publishInstagramReel("v23.0", "999", TOKEN, { caption: "Légende", videoUrl: VIDEO, thumbOffsetMs: 1500 });
    expect(path()).toEqual(["POST /v23.0/999/media", "GET /v23.0/c1", "GET /v23.0/c1", "GET /v23.0/c1", "POST /v23.0/999/media_publish", "GET /v23.0/m1"]);
    expect(calls[0].body).toEqual({ media_type: "REELS", video_url: VIDEO, caption: "Légende", share_to_feed: true, thumb_offset: 1500 });
    expect(calls[0].auth).toBe(`Bearer ${TOKEN}`);
    expect(calls[4].body).toEqual({ creation_id: "c1" });
    expect(sleeps).toEqual([5_000, 5_000]);
    expect(res).toEqual({ id: "m1", url: "https://www.instagram.com/reel/AAA/" });
    expect(g.videoPollDelaysMs.reduce((a, b) => a + b, 0)).toBe(300_000);
  });

  it("Reel : traitement trop long → erreur passagère (nouvel essai) ; erreur Instagram → message vidéo", async () => {
    const { g } = client([{ id: "c1" }, ...Array.from({ length: 20 }, () => ({ status_code: "IN_PROGRESS" }))]);
    await expect(g.publishInstagramReel("v23.0", "999", TOKEN, { caption: "x", videoUrl: VIDEO })).rejects.toMatchObject({ kind: "transient", message: expect.stringContaining("vidéo") });
    const bad = client([{ id: "c1" }, { status_code: "ERROR", status: "Error: unsupported codec" }]);
    await expect(bad.g.publishInstagramReel("v23.0", "999", TOKEN, { caption: "x", videoUrl: VIDEO })).rejects.toMatchObject({ kind: "invalid", message: expect.stringContaining("MP4") });
  });

  it("Facebook : POST graph-video /{page}/videos { file_url, description }", async () => {
    const { g, calls } = client([{ id: "v77" }]);
    const res = await g.publishFacebookVideo("v23.0", "111", TOKEN, { description: "Texte https://www.followmetravel.ma/go/abc1234", videoUrl: VIDEO });
    expect(calls[0].url.origin).toBe(GRAPH_VIDEO_HOST);
    expect(calls[0].url.pathname).toBe("/v23.0/111/videos");
    expect(calls[0].body).toEqual({ file_url: VIDEO, description: "Texte https://www.followmetravel.ma/go/abc1234" });
    expect(calls[0].url.toString()).not.toContain(TOKEN);
    expect(res).toEqual({ id: "v77", url: "https://www.facebook.com/111/videos/v77" });
  });
});

/* ── Stockage : musique ───────────────────────────────────────────────── */

describe("envoi de fichiers audio", () => {
  it("MP3, M4A, AAC, WAV acceptés (alias normalisés), 15 Mo au plus ; vidéo et SVG refusés", () => {
    expect(checkUpload("audio/mpeg", 1000)).toEqual({ mime: "audio/mpeg" });
    expect(checkUpload("audio/x-m4a", 1000)).toEqual({ mime: "audio/mp4" });
    expect(checkUpload("audio/x-wav", 1000)).toEqual({ mime: "audio/wav" });
    expect(checkUpload("audio/aac", 1000)).toEqual({ mime: "audio/aac" });
    expect(checkUpload("audio/mpeg", 16 * 1024 * 1024)).toHaveProperty("error");
    expect(checkUpload("video/mp4", 1000)).toHaveProperty("error");
    expect(checkUpload("image/svg+xml", 1000)).toHaveProperty("error");
    expect(checkUpload("image/jpeg", 1000)).toEqual({ mime: "image/jpeg" });
    expect(Object.values(AUDIO_MIME).every((m) => ["audio/mpeg", "audio/mp4", "audio/aac", "audio/wav"].includes(m))).toBe(true);
  });
});

/* ── Droits des routes ────────────────────────────────────────────────── */

describe("droits des routes /v1/social/videos", () => {
  const svc = new Proxy({}, { get: () => vi.fn(async () => ({})) });
  const ctrl = new VideoController(svc as never);
  const req = (labels: string[] | null) => ({ user: labels ? { id: "u", name: "U", email: "u@x", labels } : null, get: () => undefined }) as never;
  const status = (fn: () => unknown) => {
    try {
      fn();
    } catch (e) {
      return (e as HttpException).getStatus();
    }
    return 200;
  };
  it.each([
    ["POST /", (r: never) => ctrl.create(r, {})],
    ["POST prefill", (r: never) => ctrl.prefill(r, {})],
    ["GET /", (r: never) => ctrl.list(r)],
    ["GET :id", (r: never) => ctrl.get(r, "v")],
    ["DELETE :id", (r: never) => ctrl.remove(r, "v")],
  ])("%s : 401 anonyme, 403 client et comptable, OK agent et admin", (_n, call) => {
    expect(status(() => call(req(null)))).toBe(401);
    expect(status(() => call(req([])))).toBe(403);
    expect(status(() => call(req(["accounting"])))).toBe(403);
    expect(status(() => call(req(["agent"])))).toBe(200);
    expect(status(() => call(req(["admin"])))).toBe(200);
  });
});

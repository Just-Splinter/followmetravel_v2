import sharp from "sharp";
import { describe, expect, it } from "vitest";
import {
  VARIANT_WIDTHS, isOptimizableImage, isVariantKey, pendingOriginals, renderVariants, variantKey,
} from "../src/storage/image-variants";

async function jpeg(width: number, height: number) {
  return sharp({ create: { width, height, channels: 3, background: { r: 200, g: 120, b: 40 } } }).jpeg().toBuffer();
}

describe("copies optimisées des images", () => {
  it("clés _v/<id>/w<largeur>.webp, jamais confondues avec un id de fichier", () => {
    expect(variantKey("abc123", 640)).toBe("_v/abc123/w640.webp");
    expect(isVariantKey("_v/abc123/w640.webp")).toBe(true);
    expect(isVariantKey("abc123")).toBe(false);
    expect(VARIANT_WIDTHS).toEqual([640, 1280, 1920]);
  });

  it("images seulement (ni GIF, ni PDF, ni audio)", () => {
    for (const m of ["image/jpeg", "image/png", "image/webp", "image/avif", "IMAGE/JPEG"]) expect(isOptimizableImage(m)).toBe(true);
    for (const m of ["image/gif", "application/pdf", "audio/mpeg", "", undefined, null]) expect(isOptimizableImage(m)).toBe(false);
  });

  it("une copie WebP par largeur, sans agrandissement", async () => {
    const variants = await renderVariants("img1", await jpeg(1500, 1000));
    expect(variants.map((v) => v.key)).toEqual(["_v/img1/w640.webp", "_v/img1/w1280.webp", "_v/img1/w1920.webp"]);
    const metas = await Promise.all(variants.map((v) => sharp(v.buffer).metadata()));
    expect(metas.map((m) => m.format)).toEqual(["webp", "webp", "webp"]);
    expect(metas.map((m) => m.width)).toEqual([640, 1280, 1500]);
    expect(metas[0].height).toBe(427);
  });

  it("originaux à traiter : ceux à qui il manque une copie (ou tous avec force)", () => {
    const keys = [
      "a", "_v/a/w640.webp", "_v/a/w1280.webp", "_v/a/w1920.webp",
      "b", "_v/b/w640.webp",
      "c",
      "videos/x.mp4",
    ];
    expect(pendingOriginals(keys)).toEqual(["b", "c"]);
    expect(pendingOriginals(keys, true)).toEqual(["a", "b", "c"]);
  });
});

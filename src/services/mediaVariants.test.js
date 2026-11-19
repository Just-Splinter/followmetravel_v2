import { describe, expect, it } from "vitest";
import { VARIANT_WIDTHS, markVariantMissing, mediaId, mediaSrcSet, mediaVariant, pickWidth } from "./mediaVariants";
import { publicPageFor, PackagePage, SearchPage, LegalPage, NotFoundPage, BookingPage, OmraBookingPage, DestinationPage, DossierPage } from "../styles/publicPages";

const BASE = "https://s3.test/followmetravel";

describe("copies optimisées des images du stockage", () => {
  it("reconnaît une image du stockage, pas les autres", () => {
    expect(mediaId(`${BASE}/seed-img-hero-kerala`, BASE)).toBe("seed-img-hero-kerala");
    expect(mediaId("/hero/kerala.avif", BASE)).toBe(null);
    expect(mediaId("https://example.com/x.jpg", BASE)).toBe(null);
    expect(mediaId(`${BASE}/_v/abc/w640.webp`, BASE)).toBe(null);
    expect(mediaId(`${BASE}/abc?x=1`, BASE)).toBe(null);
    expect(mediaId(`${BASE}/abc`, "")).toBe(null);
  });

  it("URLs des copies (mêmes clés que l'API)", () => {
    expect(mediaVariant(`${BASE}/abc123`, 1280, BASE)).toBe(`${BASE}/_v/abc123/w1280.webp`);
    expect(mediaVariant(`${BASE}/abc123`, 1000, BASE)).toBe(null);
    expect(mediaSrcSet(`${BASE}/abc123`, BASE)).toBe(
      `${BASE}/_v/abc123/w640.webp 640w, ${BASE}/_v/abc123/w1280.webp 1280w, ${BASE}/_v/abc123/w1920.webp 1920w`,
    );
  });

  it("copie absente : l'original", () => {
    markVariantMissing(`${BASE}/old`);
    expect(mediaVariant(`${BASE}/old`, 640, BASE)).toBe(null);
    expect(mediaSrcSet(`${BASE}/old`, BASE)).toBe(null);
  });

  it("largeur selon la densité de l'écran (2 au plus)", () => {
    expect(VARIANT_WIDTHS).toEqual([640, 1280, 1920]);
    expect(pickWidth(400, 1)).toBe(640);
    expect(pickWidth(412, 1.75)).toBe(1280);
    expect(pickWidth(1234, 3)).toBe(1920);
    expect(pickWidth(3000, 1)).toBe(1920);
  });
});

describe("pages publiques chargées à la demande", () => {
  it("page à précharger selon le chemin", () => {
    expect(publicPageFor("/")).toBe(null);
    expect(publicPageFor("/omra")).toBe(null);
    expect(publicPageFor("/dashboard/home")).toBe(null);
    expect(publicPageFor("/login")).toBe(null);
    expect(publicPageFor("/voyages/abc/bali-10-jours")).toBe(PackagePage);
    expect(publicPageFor("/packages/view")).toBe(PackagePage);
    expect(publicPageFor("/voyages-organises/turquie")).toBe(DestinationPage);
    expect(publicPageFor("/reserver/abc")).toBe(BookingPage);
    expect(publicPageFor("/omra/reserver/abc")).toBe(OmraBookingPage);
    expect(publicPageFor("/dossier/abc")).toBe(DossierPage);
    expect(publicPageFor("/search/")).toBe(SearchPage);
    expect(publicPageFor("/legal/cgv")).toBe(LegalPage);
    expect(publicPageFor("/nimporte-quoi")).toBe(NotFoundPage);
  });
});

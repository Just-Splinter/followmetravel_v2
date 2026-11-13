import { afterEach, describe, expect, it, vi } from "vitest";
import type { Config } from "../src/config";
import { GoogleReviewsService, normalizePlace } from "../src/reviews/google-reviews.service";
import type { SecretsService } from "../src/secrets/secrets.service";

const review = (rating: number, text: string, time: string, extra = {}) => ({
  name: `places/X/reviews/${time}`,
  rating,
  text: { text: `fr:${text}`, languageCode: "fr" },
  originalText: { text, languageCode: "en" },
  authorAttribution: { displayName: "Sara B.", uri: "https://maps.google.com/u", photoUri: "https://lh3/p.jpg" },
  publishTime: time,
  relativePublishTimeDescription: "il y a 2 mois",
  ...extra,
});

describe("normalizePlace", () => {
  it("garde les avis rédigés notés ≥ 4, texte d'origine, meilleurs et plus récents d'abord", () => {
    const out = normalizePlace({
      id: "ChIJabc",
      rating: 4.8,
      userRatingCount: 127,
      googleMapsLinks: { reviewsUri: "https://g/reviews", writeAReviewUri: "https://g/write" },
      reviews: [
        review(4, "Bien", "2026-01-01T00:00:00Z"),
        review(5, "Parfait", "2025-06-01T00:00:00Z"),
        review(5, "Super", "2026-03-01T00:00:00Z"),
        review(2, "Bof", "2026-04-01T00:00:00Z"),
        review(5, "", "2026-05-01T00:00:00Z", { originalText: undefined, text: undefined }),
      ],
    }, new Date("2026-11-12T00:00:00Z"));

    expect(out).toMatchObject({ enabled: true, rating: 4.8, count: 127, url: "https://g/reviews", writeUrl: "https://g/write", fetchedAt: "2026-11-12T00:00:00.000Z" });
    expect(out.reviews!.map((r) => r.text)).toEqual(["Super", "Parfait", "Bien"]);
    expect(out.reviews![0]).toMatchObject({ author: "Sara B.", lang: "en", photo: "https://lh3/p.jpg", relative: "il y a 2 mois" });
  });

  it("liens construits depuis l'identifiant quand Google n'en fournit pas", () => {
    const out = normalizePlace({ id: "ChIJabc" });
    expect(out.url).toBe("https://www.google.com/maps/place/?q=place_id:ChIJabc");
    expect(out.writeUrl).toBe("https://search.google.com/local/writereview?placeid=ChIJabc");
    expect(out.reviews).toEqual([]);
  });
});

const config = (googlePlaces: Partial<Config["googlePlaces"]>) =>
  ({ googlePlaces: { apiKey: "k", placeId: "", query: "Follow Me Travel", cid: "", ...googlePlaces } }) as Config;

/** Clé effective modifiable pendant le test (comme une saisie dans le dashboard). */
const keyBox = (initial: string) => {
  const box = { key: initial, secrets: { get: async () => box.key } as unknown as SecretsService };
  return box;
};

const reviewsService = (googlePlaces: Partial<Config["googlePlaces"]>) => {
  const c = config(googlePlaces);
  return new GoogleReviewsService(c, keyBox(c.googlePlaces.apiKey).secrets);
};

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

describe("GoogleReviewsService", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("sans clé : désactivé, aucun appel", async () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    expect(await reviewsService({ apiKey: "" }).get()).toEqual({ enabled: false });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("trouve la fiche par CID, puis sert le cache", async () => {
    const fetch = vi.fn()
      .mockResolvedValueOnce(json({ places: [
        { id: "other", googleMapsUri: "https://maps.google.com/?cid=1" },
        { id: "ChIJgood", googleMapsUri: "https://maps.google.com/?cid=42" },
      ] }))
      .mockResolvedValueOnce(json({ id: "ChIJgood", rating: 5, userRatingCount: 3, reviews: [] }));
    vi.stubGlobal("fetch", fetch);
    const svc = reviewsService({ cid: "42" });

    expect(await svc.get()).toMatchObject({ enabled: true, rating: 5, count: 3 });
    await svc.get();
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(fetch.mock.calls[1][0]).toContain("/places/ChIJgood?");
    expect(fetch.mock.calls[1][1].headers["X-Goog-Api-Key"]).toBe("k");
  });

  it("clé changée dans le dashboard : cache vidé, nouvel appel avec la nouvelle clé", async () => {
    const fetch = vi.fn().mockImplementation(async () => json({ id: "ChIJx", rating: 4.5, userRatingCount: 9, reviews: [] }));
    vi.stubGlobal("fetch", fetch);
    const box = keyBox("old-key");
    const svc = new GoogleReviewsService(config({ placeId: "ChIJx" }), box.secrets);

    await svc.get();
    await svc.get();
    expect(fetch).toHaveBeenCalledTimes(1);

    box.key = "new-key";
    expect(await svc.get()).toMatchObject({ enabled: true, rating: 4.5 });
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(fetch.mock.calls[1][1].headers["X-Goog-Api-Key"]).toBe("new-key");

    box.key = "";
    expect(await svc.get()).toEqual({ enabled: false });
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("erreur Google : désactivé (pas d'exception vers le site)", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(json({ error: { status: "PERMISSION_DENIED", message: "no" } }, 403)));
    expect(await reviewsService({ placeId: "ChIJx" }).get()).toEqual({ enabled: false });
  });
});

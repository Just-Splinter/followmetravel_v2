import { afterEach, describe, expect, it, vi } from "vitest";
import { AiSettingsService } from "../src/ai/ai-settings.service";
import { AiService } from "../src/ai/ai.service";
import type { Config } from "../src/config";
import type { DbService } from "../src/db/db.service";
import { isOmraData, omraServerPrice } from "../src/reservations/omra";
import type { SecretName, SecretsService } from "../src/secrets/secrets.service";
import { omraInfo } from "../src/seo/seo.core";

// Programme v2 du flyer « عمرة نوفمبر 1448 » (src/services/omra.js).
const NOV = {
  kind: "omra", v: 2, lang: "ar", year: 2026, childPrice: 9000,
  text: { ar: { title: "عمرة نوفمبر" }, fr: { title: "Omra Novembre" } },
  departures: [{ id: "d1", from: "2026-11-25", to: "2026-12-09" }, { id: "d2", from: "2026-11-28", to: "2026-12-08" }],
  formulas: [
    { id: "f1", makkah: { name: "اعمار الديوان" }, madinah: { name: "اعمار طيبة", nameLatin: "Emaar Taiba" }, prices: { quad: 14700, triple: 15500, double: 17200, single: 0 } },
    { id: "f2", makkah: { name: "فيرمونت", nameLatin: "Fairmont" }, madinah: { name: "" }, prices: { quad: 26800, triple: 28500, double: 31900, single: 48200 } },
  ],
};
const hotels = (hotelId: string, rooms: { type: string; qty: number }[]) => JSON.stringify([{ hotelId, rooms }]);

describe("omraServerPrice", () => {
  it("prix par personne × voyageurs selon la chambre, enfants au tarif enfant ; hébergement réécrit en clair", () => {
    const out = omraServerPrice(NOV, { dateFrom: "2026-11-25", hotels: hotels("f1", [{ type: "quad", qty: 4 }, { type: "double", qty: 2 }, { type: "child", qty: 1 }]) });
    expect(out).toMatchObject({ verified: true, total: 14700 * 4 + 17200 * 2 + 9000, pax: 7 });
    const stored = JSON.parse(out.hotels!);
    expect(stored).toEqual([{
      hotelId: "f1", name: "Makkah — اعمار الديوان · Madinah — Emaar Taiba",
      rooms: [{ type: "Chambre quadruple", qty: 4 }, { type: "Chambre double", qty: 2 }, { type: "Enfant", qty: 1 }],
      subtotal: 14700 * 4 + 17200 * 2 + 9000, pax: 7,
      // Départ sans séjours saisis : un hôtel par ville, nuits inconnues (vouchers « — »).
      stays: [
        { city: "Makkah", name: "اعمار الديوان", stars: null, nights: 0, checkIn: "2026-11-25", checkOut: null, board: "" },
        { city: "Madinah", name: "Emaar Taiba", stars: null, nights: 0, checkIn: null, checkOut: null, board: "" },
      ],
    }]);
    expect(JSON.parse(omraServerPrice(NOV, { dateFrom: "2026-11-28", hotels: hotels("f2", [{ type: "single", qty: 1 }]) }).hotels!)[0].name).toBe("Makkah — Fairmont");
  });

  it("refuse ce que le programme ne propose pas (verified:false, jamais d'exception)", () => {
    const check = (body: Record<string, unknown>) => omraServerPrice(NOV, body);
    expect(check({ dateFrom: "2026-11-25", hotels: hotels("f1", [{ type: "single", qty: 1 }]) })).toMatchObject({ verified: false, reason: expect.stringContaining("non proposée") });
    expect(check({ dateFrom: "2026-11-25", hotels: hotels("zz", [{ type: "quad", qty: 1 }]) }).verified).toBe(false);
    expect(check({ dateFrom: "2026-12-01", hotels: hotels("f1", [{ type: "quad", qty: 1 }]) }).reason).toContain("départ");
    expect(check({ dateFrom: "2026-11-25", hotels: hotels("f1", [{ type: "suite", qty: 1 }]) }).verified).toBe(false);
    expect(check({ dateFrom: "2026-11-25", hotels: hotels("f1", []) }).reason).toContain("aucun voyageur");
    expect(check({ dateFrom: "2026-11-25", hotels: "{" }).verified).toBe(false);
    expect(omraServerPrice({ ...NOV, childPrice: 0 }, { dateFrom: "2026-11-25", hotels: hotels("f1", [{ type: "child", qty: 1 }]) }).verified).toBe(false);
  });

  it("programme v1 (ancien formulaire) : une formule « v1 », dates JJ/MM", () => {
    const v1 = { kind: "omra", year: 2027, dates: [{ from: "10/03", to: "22/03" }], pricing: [{ key: "quad", price: "18500" }], makkahHotel: { name: "Swissôtel" }, childPrice: "12500" };
    expect(isOmraData(v1)).toBe(true);
    expect(isOmraData({ hotelCategories: [] })).toBe(false);
    expect(omraServerPrice(v1, { dateFrom: "10/03", hotels: hotels("v1", [{ type: "quad", qty: 2 }, { type: "child", qty: 1 }]) })).toMatchObject({ verified: true, total: 18500 * 2 + 12500 });
  });
});

describe("omraInfo (SEO, réseaux, vidéos)", () => {
  it("v2 : prix mini des formules, départs ISO, titre français", () => {
    const info = omraInfo([{ $id: "o1", title: "عمرة نوفمبر", status: "published", basePrice: 14700, data: JSON.stringify(NOV) } as any], "2026-11-14");
    expect(info).toMatchObject({ year: 2026, minPrice: 14700, titles: ["Omra Novembre"], starts: ["2026-11-25", "2026-11-28"] });
    expect(info!.dates[0]).toEqual({ from: "2026-11-25", to: "2026-12-09", label: "" });
  });

  it("v1 : dates JJ/MM complétées par l'année", () => {
    const info = omraInfo([{ $id: "o", title: "Omra", status: "published", data: JSON.stringify({ kind: "omra", year: 2027, pricing: [{ price: 18500 }], dates: [{ from: "10/03", to: "22/03" }] }) } as any], "2026-11-14");
    expect(info).toMatchObject({ minPrice: 18500, starts: ["2027-03-10"], dates: [{ from: "2027-03-10", to: "2027-03-22", label: "" }] });
  });
});

/* ── IA : flyer → programme, traduction ─────────────────────────────────── */

const DS_KEY = "sk-deepseek-test-0123456789abcdef";
const OR_KEY = "sk-or-v1-test-0123456789abcdef";
const service = () => {
  const c = { ai: { deepseekApiKey: DS_KEY, openrouterApiKey: OR_KEY, translateModel: "", agentModel: "", pdfModel: "", pdfVisionModel: "" } } as Config;
  const secrets = { get: async (n: SecretName) => (n === "DEEPSEEK_API_KEY" ? DS_KEY : n === "OPENROUTER_API_KEY" ? OR_KEY : "") } as unknown as SecretsService;
  const db = { query: async () => ({ rows: [], rowCount: 0 }) } as unknown as DbService;
  const svc = new AiService(secrets, new AiSettingsService(c, db));
  svc.sleep = async () => {};
  return svc;
};
const reply = (content: string) => new Response(JSON.stringify({ choices: [{ message: { content } }] }), { status: 200 });
function stubFetch(...queue: Response[]) {
  let i = 0;
  const fetch = vi.fn(async () => queue[Math.min(i++, queue.length - 1)].clone());
  vi.stubGlobal("fetch", fetch);
  return fetch;
}
const body = (fetch: ReturnType<typeof vi.fn>, call = 0) => JSON.parse(String((fetch.mock.calls[call] as any)[1].body));
const IMG = "data:image/jpeg;base64,/9j/4AAQSkZJRg==";

afterEach(() => vi.unstubAllGlobals());

describe("AiService.pdfOmra", () => {
  it("images → modèle vision avec le prompt Omra ; formules lues", async () => {
    const fetch = stubFetch(reply("```json\n" + JSON.stringify({ year: 2026, formulas: [{ prices: { quad: 14700 } }] }) + "\n```"));
    const out = await service().pdfOmra({ images: [IMG] });
    expect(out.omra).toMatchObject({ year: 2026, formulas: [{ prices: { quad: 14700 } }] });
    const sent = body(fetch);
    expect(sent.messages[0].content).toContain("Umrah (Omra) program flyer");
    expect(sent.messages[1].content[1]).toEqual({ type: "image_url", image_url: { url: IMG } });
    expect(sent.response_format).toBeUndefined();
  });

  it("aucune formule lue → nouvel essai puis modèle suivant", async () => {
    const fetch = stubFetch(reply(JSON.stringify({ formulas: [] })), reply(JSON.stringify({ formulas: [] })), reply(JSON.stringify({ formulas: [{ id: "x" }] })));
    expect((await service().pdfOmra({ images: [IMG] })).omra).toMatchObject({ formulas: [{ id: "x" }] });
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  it("entrée invalide refusée sans appel", async () => {
    const fetch = stubFetch(reply("{}"));
    await expect(service().pdfOmra({ images: ["http://x/y.jpg"] })).rejects.toMatchObject({ status: 400 });
    await expect(service().pdfOmra({})).rejects.toMatchObject({ status: 400 });
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe("AiService.omraTranslate", () => {
  it("textes arabes → fr/en bornés, gammes et noms latins", async () => {
    const fetch = stubFetch(reply(JSON.stringify({
      fr: { title: "Omra Novembre", includes: ["Billet d'avion"], notes: [] },
      en: { title: "Umrah November", includes: ["Flight ticket"] },
      tiers: { fr: ["Économique"], en: ["Economy"] },
      hotels: ["Emaar Al Diwan", "Fairmont"],
    })));
    const out = await service().omraTranslate({ from: "ar", text: { title: "عمرة نوفمبر", includes: ["تذكرة الطائرة"] }, tiers: ["برنامج اقتصادي"], hotels: ["اعمار الديوان", "فيرمونت"] });
    expect(out).toMatchObject({
      fr: { title: "Omra Novembre", subtitle: "", includes: ["Billet d'avion"], notes: [] },
      en: { title: "Umrah November", subtitle: "", includes: ["Flight ticket"], notes: [] },
      tiers: { fr: ["Économique"], en: ["Economy"] },
      hotels: ["Emaar Al Diwan", "Fairmont"],
    });
    const sent = body(fetch);
    expect(sent.response_format).toEqual({ type: "json_object" });
    expect(JSON.parse(sent.messages[1].content)).toMatchObject({ from: "ar", hotels: ["اعمار الديوان", "فيرمونت"] });
  });

  it("textes manquants : 400", async () => {
    await expect(service().omraTranslate({ hotels: [] })).rejects.toMatchObject({ status: 400 });
  });
});

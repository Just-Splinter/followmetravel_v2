/**
 * IA pour créer les posts (module Réseaux) : règles pures (social.ai.ts),
 * « Créer avec l'IA » et Agent Réseaux (social.agent.ts) avec la base en
 * mémoire de social.helpers.ts. Aucun appel réseau : le modèle (AiService)
 * est bouchonné, sauf le test d'AiService.socialAgent (fetch bouchonné).
 */
import { HttpException } from "@nestjs/common";
import { describe, expect, it, vi } from "vitest";
import { AiSettingsService } from "../src/ai/ai-settings.service";
import { AiService } from "../src/ai/ai.service";
import { SOCIAL_AGENT_PROMPT } from "../src/ai/prompts";
import type { Caller } from "../src/collections/policies";
import type { Config } from "../src/config";
import type { DbService } from "../src/db/db.service";
import { buildStaffNotification, STAFF_EVENTS } from "../src/push/push.core";
import type { SecretName, SecretsService } from "../src/secrets/secrets.service";
import { VISA_SENTENCE, buildModel, type Doc } from "../src/seo/seo.core";
import { SocialAgentController } from "../src/social/social.agent.controller";
import { AGENT_CALLER, NO_AI_MESSAGE, SocialAgentService } from "../src/social/social.agent";
import {
  LAST_SEATS_MAX, allowedNumbers, assembleFinal, cleanCaption, cleanHashtags, linkLength, nextFreeSlot, parseComposeInput, planSlots,
  sanitizeAgentSetting, selectTopics, spreadSlots, subjectOf, textIssues, weekPosts, weeklyDue, westernDigits,
} from "../src/social/social.ai";
import { CAPTION_LIMITS, VISA_SENTENCE_AR, captionWithLink, defaultPlans } from "../src/social/social.core";
import { prefillFromModel } from "../src/social/video/video.core";
import { MIN, S3, SITE, T0, admin, agent, config, setup } from "./social.helpers";

const DAY = 86_400_000;
const TODAY = "2026-11-13"; // vendredi (T0 = 10:00 UTC = 11:00 au Maroc)

/* ── Catalogue de test ────────────────────────────────────────────────── */

const pkg = (id: string, over: Partial<Doc> = {}, data: Record<string, unknown> = {}): Doc => ({
  $id: id,
  title: "Bali Évasion",
  status: "active",
  country: "Indonésie",
  basePrice: 14900,
  destinations: ["dest-indo"],
  $createdAt: "2026-06-01T00:00:00Z",
  $updatedAt: "2026-10-01T00:00:00Z",
  data: JSON.stringify({
    durationLabel: "9 jours / 8 nuits",
    tagline: "Rizières, temples et plages",
    heroBg: `${S3}/${id}-hero.jpg`,
    gallery: [{ url: `${S3}/${id}-1.jpg` }, { url: `${S3}/${id}-2.png` }, { url: "https://unsplash.example/x.jpg" }],
    sections: [{ title: "Le prix comprend", items: [{ text: "Vols aller-retour" }, { text: "Hôtels 4 étoiles" }] }],
    days: [{ title: "Casablanca → Denpasar" }, { title: "Ubud" }, { title: "Uluwatu" }],
    ...data,
  }),
  ...over,
});

function catalog() {
  return buildModel({
    products: [
      pkg("pkg-bali"),
      pkg("pkg-ist", { title: "Istanbul & Cappadoce", country: "Turquie", basePrice: 9900, destinations: ["dest-tr"] }, { durationLabel: "8 jours" }),
      pkg("pkg-new", { title: "Antalya Plage", country: "Turquie", basePrice: 7500, destinations: ["dest-tr"], $createdAt: "2026-11-01T00:00:00Z" }),
      pkg("pkg-far", { title: "Bodrum Été", country: "Turquie", basePrice: 8800, destinations: ["dest-tr"] }),
      { $id: "omra-1", title: "Omra Ramadan", status: "active", basePrice: 0, data: JSON.stringify({ kind: "omra", year: 2027, duration: "15 jours", pricing: [{ price: 21500 }, { price: 18900 }], dates: [{ from: "2026-12-20" }, { from: "2027-02-20" }] }) },
    ],
    destinations: [
      { $id: "dest-indo", name: "Indonésie", status: "active", image: `${S3}/indo.jpg` },
      { $id: "dest-tr", name: "Turquie", status: "active", image: `${S3}/turquie.jpg` },
    ],
    departures: [
      { packageId: "pkg-bali", title: "Bali", start: "2026-12-19", end: "2026-12-27", price: 15900, closed: false, remaining: 4, guaranteed: true },
      { packageId: "pkg-bali", title: "Bali", start: "2027-02-05", end: "2027-02-13", price: 14900, closed: false, remaining: 10 },
      { packageId: "pkg-ist", title: "Istanbul", start: "2026-12-01", end: "2026-12-08", price: 9900, closed: false, remaining: 20 },
      { packageId: "pkg-ist", title: "Istanbul", start: "2026-11-15", end: "2026-11-22", price: 9900, closed: false, remaining: 2 }, // dans 2 jours : hors fenêtre
      { packageId: "pkg-far", title: "Bodrum", start: "2027-06-01", end: "2027-06-08", price: 8800, closed: false, remaining: 3 },
    ],
    agency: {},
    overrides: new Map(),
    today: TODAY,
  });
}

/* ── Doublures : modèle IA, SEO, vidéo, push ──────────────────────────── */

type Ctx = Record<string, any>;

/** Réponse « correcte » du modèle : uniquement des nombres des faits. */
function goodReply(ctx: Ctx) {
  const price = ctx.facts.find((f: Ctx) => /Prix/.test(f.label))?.value ?? "";
  const captions: Ctx = {};
  const hashtags: Ctx = {};
  for (const n of ctx.networks) {
    captions[n.network] = {
      fr: `${ctx.subject.label} : partez avec Follow Me Travel 🌴${price ? ` À partir de ${price}.` : ""} Réservez votre place.`,
      ar: `${ctx.subject.label} : سافروا مع Follow Me Travel. احجزوا الآن.`,
    };
    hashtags[n.network] = ["#voyage", "followmetravel", "#casablanca", "#bali2027", "#promo99"];
  }
  return { captions, hashtags };
}

function env(opts: { ai?: boolean; reply?: (ctx: Ctx, call: number) => unknown } = {}) {
  const e = setup();
  const model = catalog();
  const contexts: Ctx[] = [];
  const ai = {
    available: vi.fn(async () => opts.ai !== false),
    socialAgent: vi.fn(async (context: string) => {
      const ctx = JSON.parse(context);
      contexts.push(ctx);
      return { json: (opts.reply ?? goodReply)(ctx, contexts.length) as Ctx, model: "deepseek-chat", provider: "deepseek" };
    }),
  };
  const seo = { model: vi.fn(async () => model) };
  const video = {
    prefill: vi.fn(async (b: { linkUrl: string; language: "fr" | "ar" }) => {
      const out = prefillFromModel(model, new URL(b.linkUrl).pathname, b.language, S3);
      if (!out) throw new Error("page inconnue");
      return out;
    }),
  };
  const push = { notifyStaff: vi.fn(async () => {}) };
  const svc = new SocialAgentService(e.db as never, e.social, seo as never, ai as never, video as never, e.audit as never, config, push as never);
  svc.now = e.now;
  return { ...e, model, ai, seo, video, push, svc, contexts };
}

async function rejection(p: Promise<unknown>) {
  try {
    await p;
  } catch (err) {
    expect(err).toBeInstanceOf(HttpException);
    const h = err as HttpException;
    return { status: h.getStatus(), body: h.getResponse() as { message: string; type: string } };
  }
  throw new Error("aucune erreur levée");
}

const compose = (over: Record<string, unknown> = {}) => ({
  source: { type: "package", id: "pkg-bali" },
  goal: "nouveau_depart",
  tone: "chaleureux",
  languages: ["fr"],
  networks: ["instagram", "facebook"],
  ...over,
});

/* ── Entrée ───────────────────────────────────────────────────────────── */

describe("entrée de « Créer avec l'IA »", () => {
  it("valeurs par défaut, langues remises dans l'ordre FR puis AR, réseaux sans doublon", () => {
    const out = parseComposeInput({ source: { type: "omra" }, languages: ["ar", "fr"], networks: ["facebook", "facebook", "x"] });
    expect(out).toMatchObject({ goal: "omra", tone: "chaleureux", languages: ["fr", "ar"], networks: ["facebook", "x"], departureDate: null });
  });

  it("refus lisibles : source, package manquant, réseau, langue, date, brief", () => {
    const err = (b: unknown) => (parseComposeInput(b) as { error: string }).error;
    expect(err({ source: { type: "hotel" }, networks: ["x"] })).toMatch(/Source/);
    expect(err({ source: { type: "package" }, networks: ["x"] })).toMatch(/package/);
    expect(err({ source: { type: "free" }, networks: ["x"] })).toMatch(/libre/);
    expect(err({ source: { type: "omra" }, networks: [] })).toMatch(/réseau/);
    expect(err({ source: { type: "omra" }, networks: ["myspace"] })).toMatch(/inconnu/);
    expect(err({ source: { type: "omra" }, networks: ["x"], languages: ["en"] })).toMatch(/Langues/);
    expect(err({ source: { type: "omra" }, networks: ["x"], departureDate: "19/12/2026" })).toMatch(/AAAA-MM-JJ/);
    expect(err({ source: { type: "free", brief: "x".repeat(1001) }, networks: ["x"] })).toMatch(/1000/);
    expect(err({ source: { type: "omra" }, networks: ["x"], goal: "buzz" })).toMatch(/Objectif/);
  });
});

/* ── Faits et validation des chiffres ─────────────────────────────────── */

describe("faits du catalogue et validation des légendes", () => {
  const model = catalog();
  const bali = subjectOf(model, { type: "package", id: "pkg-bali", linkUrl: null, brief: "" }, { departureDate: null, mediaPublicUrl: S3 });

  it("package : prix, prochains départs ouverts, places restantes, départ garanti, inclusions, photos du stockage", () => {
    const facts = Object.fromEntries(bali.facts.map((f) => [f.label, f.value]));
    expect(facts["Prix « à partir de »"]).toBe("14 900 DH");
    expect(facts["Prochains départs"]).toBe("19/12/2026, 05/02/2027");
    expect(facts["Places restantes (départ du 19/12/2026)"]).toBe("4");
    expect(facts["Départ garanti"]).toBe("Oui (départ du 19/12/2026)");
    expect(facts.Inclus).toBe("Vols aller-retour ; Hôtels 4 étoiles");
    expect(bali.facts.every((f) => f.source)).toBe(true);
    expect(bali.media).toEqual([`${S3}/pkg-bali-hero.jpg`, `${S3}/pkg-bali-1.jpg`, `${S3}/pkg-bali-2.png`]);
    expect(bali.path).toBe("/voyages/pkg-bali/bali-evasion");
  });

  it("départ précis : prix de ce départ ; date inconnue ou passée refusée ; sujet absent : 404", () => {
    const s = subjectOf(model, { type: "package", id: "pkg-bali", linkUrl: null, brief: "" }, { departureDate: "2027-02-05", mediaPublicUrl: S3 });
    expect(s.facts.find((f) => f.label.startsWith("Prix"))?.value).toBe("14 900 DH");
    expect(s.facts.find((f) => f.label === "Date de départ")?.value).toBe("05/02/2027 → 13/02/2027");
    expect(s.lastSeats).toBe(false); // 10 places restantes
    expect(() => subjectOf(model, { type: "package", id: "pkg-bali", linkUrl: null, brief: "" }, { departureDate: "2027-03-01", mediaPublicUrl: S3 })).toThrow(/inconnue/);
    expect(() => subjectOf(model, { type: "package", id: "inconnu", linkUrl: null, brief: "" }, { departureDate: null, mediaPublicUrl: S3 })).toThrow(/introuvable/);
  });

  it("tout nombre doit figurer dans les faits (ou année en cours / suivante), y compris en chiffres arabes", () => {
    const ctx = { allowed: allowedNumbers(bali.facts, 2026), lastSeats: bali.lastSeats };
    expect(textIssues("Bali dès 14 900 DH, départ le 19/12 — 9 jours, plus que 4 places ! Omra 2027.", ctx)).toEqual([]);
    expect(textIssues("Bali dès 14900 DH", ctx)).toEqual([]);
    expect(textIssues("Bali dès 12 900 DH", ctx)).toEqual(["nombre absent des faits : 12900"]);
    expect(textIssues("-30 % sur Bali", ctx)[0]).toMatch(/30/);
    expect(westernDigits("١٤٩٠٠")).toBe("14900");
    expect(textIssues("رحلة بالي ابتداء من ١٢٩٠٠ درهم", ctx)).toEqual(["nombre absent des faits : 12900"]);
    expect(textIssues("Appelez le 06 61 22 33 44", { allowed: new Set(["6", "61", "22", "33", "44"]), lastSeats: false })).toContain("numéro de téléphone interdit");
  });

  it("aucune promesse de visa : seule la phrase autorisée (FR ou AR) passe", () => {
    const ctx = { allowed: allowedNumbers(bali.facts, 2026), lastSeats: true };
    expect(textIssues("Bali sans visa pour les Marocains !", ctx)[0]).toMatch(/visas/);
    expect(textIssues("التأشيرة سهلة", ctx)[0]).toMatch(/visas/);
    expect(textIssues(`Bali en famille. ${VISA_SENTENCE}`, ctx)).toEqual([]);
    expect(textIssues(`بالي. ${VISA_SENTENCE_AR}`, ctx)).toEqual([]);
  });

  it(`« dernières places » : seulement si le départ a au plus ${LAST_SEATS_MAX} places restantes`, () => {
    expect(bali.lastSeats).toBe(true); // 4 places
    const ist = subjectOf(model, { type: "package", id: "pkg-ist", linkUrl: null, brief: "" }, { departureDate: "2026-12-01", mediaPublicUrl: S3 });
    expect(ist.lastSeats).toBe(false); // 20 places
    const ctx = { allowed: allowedNumbers(ist.facts, 2026), lastSeats: ist.lastSeats };
    expect(textIssues("Istanbul : dernières places !", ctx)[0]).toMatch(/dernières places/);
    expect(textIssues("إسطنبول : آخر المقاعد", ctx)[0]).toMatch(/dernières places/);
    expect(textIssues("Istanbul : dernières places !", { ...ctx, lastSeats: true })).toEqual([]);
  });

  it("texte libre : le brief de l'équipe est un fait (ses nombres sont autorisés) ; page du site reconnue", () => {
    const free = subjectOf(model, { type: "free", id: null, linkUrl: null, brief: "Soirée d'information le 28 novembre à 18h" }, { departureDate: null, mediaPublicUrl: S3 });
    expect(free.facts).toEqual([{ label: "Brief de l'équipe", value: "Soirée d'information le 28 novembre à 18h", source: "Saisie de l'équipe" }]);
    expect(allowedNumbers(free.facts, 2026).has("28")).toBe(true);
    const viaLink = subjectOf(model, { type: "free", id: null, linkUrl: null, brief: "" }, { departureDate: null, mediaPublicUrl: S3, linkPath: "/voyages-organises/turquie" });
    expect(viaLink).toMatchObject({ type: "destination", key: "destination:dest-tr" });
  });

  it("hashtags : sans espace, nombres autorisés seulement, sans doublon, plafond du réseau", () => {
    const allowed = allowedNumbers(bali.facts, 2026);
    expect(cleanHashtags(["#Voyage", "voyage", "#Bali 2027", "#promo99", "#a", "#عمرة"], "instagram", allowed)).toEqual(["#Voyage", "#Bali2027", "#عمرة"]);
    expect(cleanHashtags(["#x1", "#promo-50"], "x", allowed)).toEqual([]);
    expect(cleanHashtags(["#un", "#deux", "#trois"], "x", allowed)).toEqual(["#un", "#deux"]);
  });

  it("légende nettoyée : ni lien, ni « {lien} », ni hashtags collés à la fin", () => {
    expect(cleanCaption("Partez ! https://evil.example/x {lien}\n\n#bali #voyage")).toBe("Partez !");
  });
});

/* ── Légende finale ───────────────────────────────────────────────────── */

describe("légende finale par réseau", () => {
  it("bilingue = FR puis AR, puis le lien, puis les hashtags ; Instagram : « Lien dans la bio »", () => {
    const { final } = assembleFinal("instagram", ["fr", "ar"], { fr: "Bonjour Bali", ar: "مرحبا بالي" }, ["#bali", "#voyage"], { hasLink: true, siteUrl: SITE });
    expect(final).toBe("Bonjour Bali\n\nمرحبا بالي\n\nLien dans la bio · {lien}\n\n#bali #voyage");
    const link = `${SITE}/go/AbC1234`;
    expect(captionWithLink(final, "instagram", link)).toContain(`Lien dans la bio · ${link}`);
    expect(assembleFinal("facebook", ["ar"], { ar: "مرحبا" }, [], { hasLink: true, siteUrl: SITE }).final).toBe("مرحبا\n\n{lien}");
    expect(assembleFinal("facebook", ["fr"], { fr: "Sans lien" }, ["#a"], { hasLink: false, siteUrl: SITE }).final).toBe("Sans lien\n\n#a");
  });

  it("X : 280 caractères lien compris (hashtags retirés d'abord, puis texte raccourci)", () => {
    const long = "Partez à Bali avec nous ".repeat(20).trim();
    const out = assembleFinal("x", ["fr"], { fr: long }, ["#bali", "#voyage"], { hasLink: true, siteUrl: SITE });
    expect(out.clamped).toBe(true);
    expect(out.hashtags).toEqual([]);
    const published = captionWithLink(out.final, "x", `${SITE}/go/AbC1234`);
    expect(published.length).toBeLessThanOrEqual(CAPTION_LIMITS.x);
    expect(published.endsWith(`${SITE}/go/AbC1234`)).toBe(true);
    expect(linkLength(SITE)).toBe(`${SITE}/go/AbC1234`.length);
  });
});

/* ── Créneaux et plan de la semaine ───────────────────────────────────── */

describe("créneaux du plan (heure du Maroc) et posts de la semaine", () => {
  const plan = defaultPlans().facebook; // lun., mer., ven. à 12:30 et 19:00

  it("prochain créneau libre : vendredi 12:30 au Maroc (11:30 UTC), sinon le suivant", () => {
    expect(new Date(nextFreeSlot(plan, T0, [])!).toISOString()).toBe("2026-11-13T11:30:00.000Z");
    const taken = [Date.parse("2026-11-13T11:45:00Z")];
    expect(new Date(nextFreeSlot(plan, T0, taken)!).toISOString()).toBe("2026-11-13T18:00:00.000Z");
    expect(nextFreeSlot({ days: [], slots: ["12:30"] }, T0, [])).toBeNull();
  });

  it("répartition sur la semaine : créneaux espacés, null quand il en manque", () => {
    const free = planSlots(plan, T0 + 30 * MIN, T0 + 7 * DAY);
    expect(free.map((t) => new Date(t).toISOString())).toEqual([
      "2026-11-13T11:30:00.000Z", "2026-11-13T18:00:00.000Z",
      "2026-11-16T11:30:00.000Z", "2026-11-16T18:00:00.000Z",
      "2026-11-18T11:30:00.000Z", "2026-11-18T18:00:00.000Z",
    ]);
    expect(spreadSlots(free, 3).map((t) => new Date(t!).toISOString())).toEqual(["2026-11-13T11:30:00.000Z", "2026-11-16T11:30:00.000Z", "2026-11-18T11:30:00.000Z"]);
    expect(spreadSlots(free.slice(0, 1), 2)).toEqual([free[0], null]);
  });

  it("nombre de posts = plan (posts/semaine × réseaux activés, regroupés en posts multi-réseaux)", () => {
    const plans = defaultPlans();
    plans.tiktok = { ...plans.tiktok, enabled: true, postsPerWeek: 1, days: [5], slots: ["20:00"] };
    plans.linkedin = { ...plans.linkedin, enabled: false, postsPerWeek: 5 };
    expect(weekPosts(plans)).toEqual([{ networks: ["facebook", "instagram", "tiktok"] }, { networks: ["facebook", "instagram"] }, { networks: ["facebook", "instagram"] }]);
  });
});

/* ── Sujets ───────────────────────────────────────────────────────────── */

describe("sélection des sujets de la semaine", () => {
  const model = catalog();

  it("priorités : peu de places + départ garanti, puis départ proche, Omra ; une destination par semaine", () => {
    const topics = selectTopics(model, [], T0, 3);
    expect(topics.map((t) => t.key)).toEqual(["package:pkg-bali", "package:pkg-ist", "omra"]);
    expect(topics[0]).toMatchObject({ goal: "dernieres_places", departureDate: "2026-12-19" });
    expect(topics[0].rationale).toContain("4 places restantes, départ garanti");
    expect(topics[1]).toMatchObject({ goal: "nouveau_depart", departureDate: "2026-12-01" }); // le départ dans 2 jours est hors fenêtre
    expect(topics[2]).toMatchObject({ goal: "omra" });
  });

  it("non-répétition : un sujet publié ou programmé depuis moins de 14 jours est écarté ; nouveautés ensuite", () => {
    const history = [
      { linkUrl: `${SITE}/voyages/pkg-bali/bali-evasion?utm_source=x`, at: T0 - 5 * DAY },
      { linkUrl: `${SITE}/omra`, at: T0 + 3 * DAY }, // déjà programmé
      { linkUrl: `${SITE}/voyages/pkg-ist/istanbul-cappadoce`, at: T0 - 20 * DAY }, // ancien : pas d'exclusion
    ];
    const topics = selectTopics(model, history, T0, 4);
    expect(topics.map((t) => t.key)).toEqual(["package:pkg-ist", "package:pkg-new", "destination:dest-tr"]);
    expect(topics[1]).toMatchObject({ goal: "inspiration" });
    expect(topics[1].rationale).toMatch(/nouveauté du catalogue/);
    expect(topics.some((t) => t.key === "destination:dest-indo")).toBe(false); // son package Bali vient d'être publié
  });
});

/* ── Lancement hebdomadaire ───────────────────────────────────────────── */

describe("réglage et échéance du lancement automatique", () => {
  it("réglage : valeurs par défaut, contrôles", () => {
    expect(sanitizeAgentSetting({ autoWeekly: true, day: "1", hour: "9:05" })).toEqual({ autoWeekly: true, day: 1, hour: "09:05" });
    expect(sanitizeAgentSetting({ day: 8 })).toHaveProperty("error");
    expect(sanitizeAgentSetting({ hour: "25:00" })).toHaveProperty("error");
    expect(sanitizeAgentSetting({ autoWeekly: "oui" })).toHaveProperty("error");
  });

  it("dimanche 18:00 au Maroc : dû dans les 24 h, clé = lundi de la semaine ; rattrapage le lundi", () => {
    const s = { autoWeekly: true, day: 7, hour: "18:00" };
    expect(weeklyDue(s, Date.parse("2026-11-15T16:59:00Z"))).toBeNull();
    expect(weeklyDue(s, Date.parse("2026-11-15T17:00:00Z"))).toEqual({ weekKey: "2026-11-09", at: Date.parse("2026-11-15T17:00:00Z") });
    expect(weeklyDue(s, Date.parse("2026-11-16T09:00:00Z"))?.weekKey).toBe("2026-11-09");
    expect(weeklyDue(s, Date.parse("2026-11-16T17:00:00Z"))).toBeNull();
    expect(weeklyDue({ ...s, autoWeekly: false }, Date.parse("2026-11-15T17:00:00Z"))).toBeNull();
  });
});

/* ── « Créer avec l'IA » ──────────────────────────────────────────────── */

describe("POST /v1/social/ai/compose", () => {
  it("forme de la réponse : légendes par réseau, hashtags, médias acceptés, créneau, vidéo, faits", async () => {
    const e = env();
    const out = await e.svc.compose(compose({ networks: ["instagram", "facebook", "tiktok"] }));
    expect(out.title).toBe("Bali Évasion · Nouveau départ");
    expect(out.linkUrl).toBe(`${SITE}/voyages/pkg-bali/bali-evasion`);
    expect(Object.keys(out.captions)).toEqual(["instagram", "facebook", "tiktok"]);
    expect(out.captions.instagram!.fr).toBe("Bali Évasion : partez avec Follow Me Travel 🌴 À partir de 14 900 DH. Réservez votre place.");
    expect(out.captions.instagram!.ar).toBeUndefined();
    expect(out.captions.instagram!.final).toBe(`${out.captions.instagram!.fr}\n\nLien dans la bio · {lien}\n\n#voyage #followmetravel #casablanca #bali2027`);
    expect(out.captions.facebook!.final).toBe(`${out.captions.facebook!.fr}\n\n{lien}\n\n#voyage #followmetravel #casablanca`);
    expect(out.hashtags.instagram).toEqual(["#voyage", "#followmetravel", "#casablanca", "#bali2027"]); // #promo99 : 99 absent des faits
    // PNG écarté : Instagram n'accepte que le JPEG.
    expect(out.media).toEqual([`${S3}/pkg-bali-hero.jpg`, `${S3}/pkg-bali-1.jpg`]);
    expect(out.warnings).toContain("1 photo du catalogue écartée (format non accepté — Instagram : JPEG uniquement).");
    expect(out.suggestedScheduledAt).toBe("2026-11-13T11:30:00.000Z");
    expect(out.video.suggested).toBe(true);
    expect(out.video.prefill).toMatchObject({ template: "depart", texts: { price: "À partir de 14 900 DH" } });
    expect(out.facts.find((f) => f.label === "Prix « à partir de »")).toEqual({ label: "Prix « à partir de »", value: "14 900 DH", source: "Catalogue — fiche voyage" });
    expect(out.ai).toEqual({ provider: "deepseek", model: "deepseek-chat", attempts: 1 });
    expect(e.ai.socialAgent).toHaveBeenCalledTimes(1);
    // Contexte du modèle : faits, réseaux et longueurs fixés par l'API.
    expect(e.contexts[0]).toMatchObject({ subject: { type: "package", label: "Bali Évasion" }, languages: ["fr"], lastSeatsAllowed: true });
    expect(e.contexts[0].networks.map((n: Ctx) => n.network)).toEqual(["instagram", "facebook", "tiktok"]);
    expect(JSON.stringify(e.db.tables.get("social_posts") ?? [])).toBe("[]"); // rien n'est enregistré
  });

  it("créneau suggéré : le prochain créneau libre du réseau principal", async () => {
    const e = env();
    await e.social.createPost({ title: "Déjà prévu", caption: "x", networks: ["instagram"], media: [`${S3}/a.jpg`], scheduledAt: "2026-11-13T11:30:00.000Z" }, agent);
    expect((await e.svc.compose(compose())).suggestedScheduledAt).toBe("2026-11-13T18:00:00.000Z");
  });

  it("chiffre inventé : légende rejetée, régénérée une fois avec la liste des problèmes", async () => {
    const e = env({
      reply: (ctx, call) => {
        const r = goodReply(ctx);
        if (call === 1) r.captions.facebook.fr = "Bali dès 12 900 DH seulement !";
        return r;
      },
    });
    const out = await e.svc.compose(compose());
    expect(e.ai.socialAgent).toHaveBeenCalledTimes(2);
    expect(e.contexts[1].previousIssues).toEqual(["Facebook (fr) : nombre absent des faits : 12900"]);
    expect(out.captions.facebook!.fr).not.toContain("12 900");
    expect(out.warnings.some((w) => /nombre absent/.test(w))).toBe(false);
    expect(out.ai.attempts).toBe(2);
  });

  it("toujours invalide après la seconde rédaction : renvoyée avec avertissement", async () => {
    const e = env({
      reply: (ctx) => {
        const r = goodReply(ctx);
        r.captions.facebook.fr = "Bali dès 12 900 DH, sans visa !";
        return r;
      },
    });
    const out = await e.svc.compose(compose());
    expect(e.ai.socialAgent).toHaveBeenCalledTimes(2);
    expect(out.captions.facebook!.fr).toBe("Bali dès 12 900 DH, sans visa !");
    expect(out.warnings).toContain("Facebook (fr) : nombre absent des faits : 12900 — à corriger avant de publier.");
    expect(out.warnings.some((w) => /visas/.test(w))).toBe(true);
    expect(out.captions.instagram!.final).toContain("14 900 DH"); // l'autre réseau reste valide
  });

  it("« dernières places » non justifié : objectif ramené à « nouveau départ », avec avertissement", async () => {
    const e = env();
    const out = await e.svc.compose(compose({ source: { type: "package", id: "pkg-ist" }, goal: "dernieres_places", departureDate: "2026-12-01" }));
    expect(out.warnings).toContain(`« Dernières places » non retenu : 20 places restantes (seuil : ${LAST_SEATS_MAX} au plus).`);
    expect(e.contexts[0]).toMatchObject({ lastSeatsAllowed: false, goal: { key: "nouveau_depart" } });
    expect(out.title).toBe("Istanbul & Cappadoce · Nouveau départ");
  });

  it("bilingue : FR puis AR dans « final »", async () => {
    const e = env();
    const out = await e.svc.compose(compose({ source: { type: "omra" }, goal: "omra", languages: ["ar", "fr"], networks: ["facebook"] }));
    const c = out.captions.facebook!;
    expect(c.final.indexOf(c.fr!)).toBe(0);
    expect(c.final.indexOf(c.ar!)).toBeGreaterThan(c.fr!.length);
    expect(out.linkUrl).toBe(`${SITE}/omra`);
    expect(out.facts.find((f) => f.label === "Prix « à partir de »")?.value).toBe("18 900 DH");
  });

  it("sans modèle IA configuré : 503 « configurez un modèle dans Intégrations », aucun appel", async () => {
    const e = env({ ai: false });
    const err = await rejection(e.svc.compose(compose()));
    expect(err.status).toBe(503);
    expect(err.body.message).toBe(NO_AI_MESSAGE);
    expect(err.body.message).toMatch(/configurez un modèle dans Paramètres → Intégrations/);
    expect(e.ai.socialAgent).not.toHaveBeenCalled();
  });

  it("erreurs : entrée invalide (400), package inconnu (404), lien hors du site (400)", async () => {
    const e = env();
    expect((await rejection(e.svc.compose({ source: { type: "package" }, networks: ["x"] }))).status).toBe(400);
    expect((await rejection(e.svc.compose(compose({ source: { type: "package", id: "nope" } })))).status).toBe(404);
    expect((await rejection(e.svc.compose(compose({ source: { type: "free", linkUrl: "https://evil.example/x", brief: "x" } })))).status).toBe(400);
  });
});

/* ── Agent Réseaux ────────────────────────────────────────────────────── */

async function runAgent(e: ReturnType<typeof env>, caller: Caller | null = agent) {
  const started = await e.svc.startRun(caller);
  await e.svc.running;
  return { started, run: await e.svc.getRun(started.id) };
}

describe("Agent Réseaux : exécutions et brouillons", () => {
  it("propose les posts de la semaine en brouillons (source, justification, créneaux répartis), jamais soumis", async () => {
    const e = env();
    const { started, run } = await runAgent(e);
    expect(started).toMatchObject({ status: "running", step: "topics", kind: "manual", createdBy: "agent1" });
    expect(run).toMatchObject({ status: "done", step: "done", progress: { done: 3, total: 3 }, summary: { created: 3, model: "deepseek-chat" } });
    expect(run.summary.topics.map((t: Ctx) => t.key)).toEqual(["package:pkg-bali", "package:pkg-ist", "omra"]);
    // Omra : aucune photo du catalogue → Instagram écarté, Facebook gardé.
    expect(run.errors).toContain("Omra 2027 — Instagram : au moins une image (ou une vidéo) est obligatoire.");

    const { posts } = await e.social.listPosts({ source: "agent" });
    expect(posts).toHaveLength(3);
    for (const p of posts) {
      expect(p.status).toBe("draft");
      expect(p.source).toBe(`agent:${started.id}`);
      expect(p.rationale).toMatch(/Aucun post sur ce sujet ces 14 derniers jours\./);
      expect(p.createdByName).toBe(AGENT_CALLER.name);
      expect(p.targets.every((t) => t.status === "draft")).toBe(true);
    }
    const byTitle = Object.fromEntries(posts.map((p) => [p.title, p]));
    const bali = byTitle["Bali Évasion · Dernières places"];
    expect(bali.rationale).toContain("départ du 19/12/2026 dans 36 jours, 4 places restantes, départ garanti");
    expect(bali.networks).toEqual(["facebook", "instagram"]);
    expect(bali.media).toEqual([`${S3}/pkg-bali-hero.jpg`, `${S3}/pkg-bali-1.jpg`]);
    expect(bali.linkUrl).toBe(`${SITE}/voyages/pkg-bali/bali-evasion`);
    // Lien court inséré à la place de « {lien} ».
    const ig = bali.targets.find((t) => t.network === "instagram")!;
    expect(ig.caption).toContain(`Lien dans la bio · ${ig.shortUrl}`);
    expect(ig.caption).not.toContain("{lien}");
    expect(byTitle["Omra 2027 · Omra"].networks).toEqual(["facebook"]);
    expect(posts.map((p) => p.scheduledAt).sort()).toEqual(["2026-11-13T11:30:00.000Z", "2026-11-16T11:30:00.000Z", "2026-11-18T11:30:00.000Z"]);
    // Les brouillons de l'IA ne figurent pas dans le filtre « manual ».
    expect((await e.social.listPosts({ source: "manual" })).total).toBe(0);
    expect(e.push.notifyStaff).not.toHaveBeenCalled(); // lancement à la main : pas de notification
    // Rien n'est publié ni soumis : aucune notification « post à valider », aucune cible programmée.
    expect((await e.social.listPosts({ status: "pending,approved,scheduled" })).total).toBe(0);
  });

  it("une exécution à la fois (409), liste des exécutions", async () => {
    const e = env();
    const first = await e.svc.startRun(admin);
    expect((await rejection(e.svc.startRun(agent))).status).toBe(409);
    await e.svc.running;
    const list = await e.svc.listRuns();
    expect(list.total).toBe(1);
    expect(list.runs[0]).toMatchObject({ id: first.id, status: "done" });
    expect((await rejection(e.svc.getRun("inconnu"))).status).toBe(404);
  });

  it("non-répétition : une seconde exécution ne repropose pas les sujets déjà en brouillon", async () => {
    const e = env();
    await runAgent(e);
    e.advance(MIN);
    const { run } = await runAgent(e);
    // Bali, Istanbul et l'Omra sont déjà en brouillon (et leurs destinations récemment mises en avant).
    expect(run.summary.topics.map((t: Ctx) => t.key)).toEqual(["package:pkg-new"]);
    expect(run.errors).toContain("1 sujet disponible pour 3 posts prévus par le plan.");
    const { posts } = await e.social.listPosts({ source: "agent" });
    expect(posts.find((p) => p.title.startsWith("Antalya"))!.scheduledAt).toBe("2026-11-13T18:00:00.000Z"); // créneau libre suivant
  });

  it("chiffre inventé deux fois : réseau écarté du brouillon, avec la raison", async () => {
    const e = env({
      reply: (ctx) => {
        const r = goodReply(ctx);
        if (r.captions.instagram) r.captions.instagram.fr = "Bali dès 9 999 DH !";
        return r;
      },
    });
    const { run } = await runAgent(e);
    expect(run.errors.some((m: string) => /Instagram écarté : Instagram \(fr\) : nombre absent des faits : 9999/.test(m))).toBe(true);
    const { posts } = await e.social.listPosts({ source: "agent" });
    expect(posts.every((p) => !p.networks.includes("instagram"))).toBe(true);
  });

  it("sans modèle IA : 503 au lancement, aucune exécution créée", async () => {
    const e = env({ ai: false });
    expect((await rejection(e.svc.startRun(agent))).body.message).toBe(NO_AI_MESSAGE);
    expect((await e.svc.listRuns()).total).toBe(0);
  });

  it("exécution laissée en cours par un processus arrêté : échec au démarrage", async () => {
    const e = env();
    e.db.t("social_agent_runs").push({ id: "old", status: "running", step: "writing", kind: "manual", week_key: null, done: 1, total: 3, summary: {}, errors: [], started_at: new Date(T0 - DAY), finished_at: null });
    await e.svc.onApplicationBootstrap();
    expect(await e.svc.getRun("old")).toMatchObject({ status: "failed", errors: ["Proposition interrompue (redémarrage de l'API) : relancez-la."] });
  });
});

describe("Agent Réseaux : lancement automatique hebdomadaire", () => {
  const SUNDAY_18H = Date.parse("2026-11-15T17:00:00Z");

  async function weekly(e: ReturnType<typeof env>) {
    await e.social.saveSettings({ socialAgent: { autoWeekly: true, day: 7, hour: "18:00" } }, admin);
    e.advance(SUNDAY_18H + 2 * MIN - e.now());
  }

  it("réglage dans les réglages du module (dashboard), admin", async () => {
    const e = env();
    expect((await e.social.settingsView()).socialAgent).toEqual({ autoWeekly: false, day: 7, hour: "18:00" });
    const view = await e.social.saveSettings({ socialAgent: { autoWeekly: true, day: 1, hour: "08:30" } }, admin);
    expect(view.socialAgent).toEqual({ autoWeekly: true, day: 1, hour: "08:30" });
    expect((await rejection(e.social.saveSettings({ socialAgent: { day: 9 } }, admin))).status).toBe(400);
  });

  it("à l'heure dite : une exécution (verrou par semaine), puis notification « Posts proposés à valider »", async () => {
    const e = env();
    await weekly(e);
    const id = await e.svc.weeklyTick();
    expect(id).toBeTruthy();
    await e.svc.running;
    const run = await e.svc.getRun(id!);
    expect(run).toMatchObject({ kind: "weekly", weekKey: "2026-11-09", status: "done", createdByName: "Lancement automatique" });
    expect(e.push.notifyStaff).toHaveBeenCalledWith("social_drafts_ready", { count: 3, dedupeKey: `social-drafts:${id}` });
    // Minute suivante, ou second pod : rien de plus cette semaine.
    e.advance(MIN);
    expect(await e.svc.weeklyTick()).toBeNull();
    const svc2 = new SocialAgentService(e.db as never, e.social, e.seo as never, e.ai as never, e.video as never, e.audit as never, config, e.push as never);
    svc2.now = e.now;
    expect(await svc2.weeklyTick()).toBeNull();
    expect((await e.svc.listRuns()).total).toBe(1);
  });

  it("verrou SQL : deux pods au même instant, une seule exécution (index unique sur la semaine)", async () => {
    const e = env();
    await weekly(e);
    const svc2 = new SocialAgentService(e.db as never, e.social, e.seo as never, e.ai as never, e.video as never, e.audit as never, config, e.push as never);
    svc2.now = e.now;
    e.db.t("social_agent_runs").push({ id: "autre-pod", status: "done", step: "done", kind: "weekly", week_key: "2026-11-09", done: 0, total: 0, summary: {}, errors: [], started_at: new Date(e.now()), finished_at: new Date(e.now()) });
    // Le contrôle préalable voit la semaine faite ; un INSERT concurrent serait refusé par l'index unique.
    expect(await svc2.weeklyTick()).toBeNull();
    expect((await rejection(e.svc.startRun(null, { kind: "weekly", weekKey: "2026-11-09" }))).status).toBe(409);
  });

  it("avant l'heure, ou option désactivée : rien", async () => {
    const e = env();
    e.advance(SUNDAY_18H - MIN - e.now());
    await e.social.saveSettings({ socialAgent: { autoWeekly: true, day: 7, hour: "18:00" } }, admin);
    expect(await e.svc.weeklyTick()).toBeNull();
    await e.social.saveSettings({ socialAgent: { autoWeekly: false } }, admin);
    e.advance(5 * MIN);
    expect(await e.svc.weeklyTick()).toBeNull();
    expect((await e.svc.listRuns()).total).toBe(0);
  });

  it("sans modèle IA : semaine marquée en échec avec le message, sans nouvel essai chaque minute", async () => {
    const e = env({ ai: false });
    await weekly(e);
    expect(await e.svc.weeklyTick()).toBeNull();
    const { runs } = await e.svc.listRuns();
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({ status: "failed", kind: "weekly", errors: [NO_AI_MESSAGE] });
    e.advance(MIN);
    await e.svc.weeklyTick();
    expect((await e.svc.listRuns()).total).toBe(1);
  });

  it("le planificateur Réseaux appelle le lancement hebdomadaire à chaque passage", async () => {
    const e = env();
    const svc = new SocialAgentService(e.db as never, e.social, e.seo as never, e.ai as never, e.video as never, e.audit as never, config, e.push as never, e.publisher);
    const weeklyTick = vi.spyOn(svc, "weeklyTick").mockResolvedValue(null);
    await e.publisher.tick();
    expect(weeklyTick).toHaveBeenCalledTimes(1);
  });
});

/* ── Notification push ────────────────────────────────────────────────── */

describe("événement push « Posts proposés à valider »", () => {
  it("live, activé par défaut pour admin et agent, texte sans donnée sensible", () => {
    const def = STAFF_EVENTS.find((d) => d.key === "social_drafts_ready")!;
    expect(def).toMatchObject({ label: "Posts proposés à valider", status: "live", group: "Réseaux", defaultRoles: ["admin", "agent"] });
    expect(buildStaffNotification("social_drafts_ready", { count: 3 })).toMatchObject({
      title: "Posts proposés à valider",
      body: "3 brouillons proposés par l'Agent Réseaux",
      url: "/dashboard/reseaux",
    });
    expect(buildStaffNotification("social_drafts_ready", { count: 1 }).body).toBe("1 brouillon proposé par l'Agent Réseaux");
  });
});

/* ── Droits ───────────────────────────────────────────────────────────── */

describe("droits", () => {
  const req = (labels: string[] | null) => ({ user: labels ? { id: "u1", name: "U", labels, status: true } : undefined }) as never;

  it("équipe (admin + agent) ; comptabilité et anonymes refusés", async () => {
    const e = env();
    const ctrl = new SocialAgentController(e.svc);
    const status = async (fn: () => Promise<unknown>) => {
      try {
        await fn();
        return 200;
      } catch (err) {
        return (err as HttpException).getStatus();
      }
    };
    for (const [labels, expected] of [[null, 401], [[], 403], [["accounting"], 403]] as const) {
      expect(await status(() => ctrl.compose(req(labels as string[] | null), compose()))).toBe(expected);
      expect(await status(() => ctrl.startRun(req(labels as string[] | null)))).toBe(expected);
      expect(await status(() => ctrl.runs(req(labels as string[] | null)))).toBe(expected);
    }
    expect(await status(() => ctrl.compose(req(["agent"]), compose()))).toBe(200);
    expect(await status(() => ctrl.runs(req(["admin"])))).toBe(200);
    expect(e.ai.socialAgent).toHaveBeenCalledTimes(1);
    // Le lancement automatique se règle dans PUT /v1/social/settings : réservé à l'administrateur (SocialController).
  });
});

/* ── Modèle IA : fonction « Agent Réseaux » ───────────────────────────── */

describe("AiService.socialAgent", () => {
  const KEY = "sk-deepseek-test-0123456789abcdef";
  const aiConfig = {
    cookie: { secret: "a".repeat(64) },
    secrets: { encryptionKey: "" },
    ai: { deepseekApiKey: KEY, openrouterApiKey: "", translateModel: "", agentModel: "", pdfModel: "", pdfVisionModel: "" },
  } as unknown as Config;
  const db = { query: async () => ({ rows: [], rowCount: 0 }) } as unknown as DbService;
  const make = (key: string) => {
    const secrets = { get: async (name: SecretName) => (name === "DEEPSEEK_API_KEY" ? key : "") } as unknown as SecretsService;
    const svc = new AiService(secrets, new AiSettingsService(aiConfig, db));
    svc.sleep = async () => {};
    return svc;
  };

  it("prompt fixé côté serveur, JSON demandé, réglages par défaut DeepSeek ; aucune clé dans la réponse", async () => {
    const fetch = vi.fn(async () => new Response(JSON.stringify({ choices: [{ message: { content: '```json\n{"captions":{}}\n```' } }] }), { status: 200 }));
    vi.stubGlobal("fetch", fetch);
    try {
      const out = await make(KEY).socialAgent('{"facts":[]}');
      expect(out).toEqual({ json: { captions: {} }, model: "deepseek-chat", provider: "deepseek" });
      expect(JSON.stringify(out)).not.toContain(KEY);
      const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
      expect(url).toBe("https://api.deepseek.com/chat/completions");
      const body = JSON.parse(String(init.body));
      expect(body).toMatchObject({ model: "deepseek-chat", max_tokens: 4000, temperature: 0.6, response_format: { type: "json_object" } });
      expect(body.messages[0]).toEqual({ role: "system", content: SOCIAL_AGENT_PROMPT });
      expect(SOCIAL_AGENT_PROMPT).toContain(VISA_SENTENCE);
      expect(SOCIAL_AGENT_PROMPT).toContain(VISA_SENTENCE_AR);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("sans clé : 503 ai_unavailable, aucun appel", async () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    try {
      const err = await rejection(make("").socialAgent("{}"));
      expect(err).toMatchObject({ status: 503, body: { type: "ai_unavailable" } });
      expect(fetch).not.toHaveBeenCalled();
      expect(await make("").available("socialAgent")).toBe(false);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});


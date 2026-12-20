import { describe, expect, it, vi } from "vitest";
import { DEFAULT_AGENCY } from "../src/agency/agency";
import { AgentTools } from "../src/chat/agent.tools";
import { ChatAgentService } from "../src/chat/agent.service";
import { parseSetting } from "../src/chat/chat.controller";
import { DEFAULT_CONCIERGE, bookingPath, bookingUrl, factsFrom, parseConcierge, parseWebchat, validateReply } from "../src/chat/chat.core";
import { ChatService, publicMessage } from "../src/chat/chat.service";
import {
  applyAnswer, briefDigest, briefSufficient, emptyBrief, nextSlot, offerCard, parseBrief, planAfterAnswer, rankOffers, type CatalogEntry,
} from "../src/chat/concierge";
import { WebchatController } from "../src/chat/webchat.controller";
import type { Config } from "../src/config";
import { travelPeriod } from "../src/reservations/travel-dates";
import { WhatsappSender } from "../src/whatsapp/whatsapp.sender";
import { ADMIN, AGENT, MemStore, fakeAi, reply } from "./chat.helpers";

/* ── Catalogue de test : trois voyages publiés, un brouillon, un programme Omra, une fiche hôtel ── */

const row = (id: string, data: Record<string, unknown>) => ({ collection: "products", id, created_at: new Date("2026-01-01"), updated_at: new Date("2026-01-01"), data });
const ISTANBUL = row("pkgA", {
  title: "Istanbul & Cappadoce", country: "Turquie", status: "published", basePrice: 9900, featured: true,
  data: JSON.stringify({
    durationLabel: "8 jours", heroBg: "https://cdn.example/istanbul.webp", tagline: "Bosphore et montgolfières",
    departureDates: [{ from: "03/08", to: "10/08" }, { from: "17/08", to: "24/08" }, { from: "12/03", to: "19/03" }],
    hotelCategories: [{ label: "4*", hotels: [{ name: "Hôtel A", city: "Istanbul", stars: 4, cols: ["9000", "9900", "12000", "4500"] }, { name: "Hôtel B", city: "Göreme", stars: 4, cols: ["", "", "", ""] }] }],
  }),
});
const ANTALYA = row("pkgB", {
  title: "Antalya tout inclus", country: "Turquie", status: "published", basePrice: 8700,
  data: JSON.stringify({ subtitle: "Plage et soleil", departureDates: [{ from: "10/08", to: "16/08" }], hotelCategories: [{ label: "5*", hotels: [{ hotelId: "h1", name: "Rixos", city: "Antalya", stars: 5 }] }] }),
});
const BALI = row("pkgC", {
  title: "Bali", country: "Indonésie", status: "published", basePrice: 16000,
  data: JSON.stringify({ durationLabel: "10 jours", departureDates: [{ from: "20/08", to: "30/08", closed: true }, { from: "05/09", to: "15/09" }] }),
});
const DRAFT = row("pkgD", { title: "Brouillon", status: "draft", basePrice: 100, data: JSON.stringify({ departureDates: [{ from: "05/08", to: "10/08" }] }) });
const OMRA = row("omra1", {
  title: "Omra", status: "published",
  data: JSON.stringify({ kind: "omra", v: 2, departures: [{ from: "2027-01-10", to: "2027-01-20" }], formulas: [{ id: "f1", makkah: { name: "Hilton", distance: "300 m du Haram" }, madinah: { name: "Oberoi", distance: "100 m" }, prices: { double: 15000 } }] }),
});
const HOTEL = { collection: "hotels", id: "h1", created_at: new Date(), updated_at: new Date(), data: { gallery: [{ url: "https://cdn.example/rixos.webp" }] } };
const PRODUCTS = [ISTANBUL, ANTALYA, BALI, DRAFT, OMRA];

const AUG = travelPeriod("03/08", "10/08", new Date())!.travelStart.slice(0, 7);
const AUG3 = travelPeriod("03/08", "10/08", new Date())!.travelStart;
const AUG10 = travelPeriod("10/08", "16/08", new Date())!.travelStart;
const AUG17 = travelPeriod("17/08", "24/08", new Date())!.travelStart;
const SITE = "https://www.followmetravel.ma";

function setup(o: { agent?: Record<string, unknown>; steps?: Parameters<typeof fakeAi>[0]; webchat?: Record<string, unknown> } = {}) {
  const store = new MemStore();
  store.values = {
    agent: { enabled: true, web: { mode: "auto" }, debounceSeconds: { whatsapp: 0, web: 0 }, ...(o.agent ?? {}) },
    webchat: { enabled: true, ...(o.webchat ?? {}) },
    connection: { phoneNumberId: "1100", wabaId: "2200", enabled: true },
  };
  const secrets = { get: vi.fn(async () => "x"), describe: vi.fn(async () => ({ configured: true })), registerTester: vi.fn() };
  const sender = new WhatsappSender(store, secrets as never);
  const clients: { id: string; data: Record<string, unknown> }[] = [];
  const docs = {
    allRows: vi.fn(async (collection: string, _w?: string, params?: unknown[]) => {
      if (collection === "products") return PRODUCTS;
      if (collection === "hotels") return [HOTEL].filter((h) => (params?.[0] as string[] | undefined)?.includes(h.id));
      return [];
    }),
    findRow: vi.fn(async (collection: string, id: string) => {
      const p = PRODUCTS.find((x) => x.id === id);
      if (collection === "products" && p) return p;
      const c = clients.find((x) => x.id === id);
      if (c) return { collection, id, data: c.data, created_at: new Date(), updated_at: new Date() };
      throw new Error("introuvable");
    }),
    insert: vi.fn(async (_c: string, id: string, data: Record<string, unknown>) => clients.push({ id, data })),
    patch: vi.fn(async () => ({})),
  };
  const finance = { availability: vi.fn(async () => ({ packageId: "pkgA", departures: [] })) };
  const agency = { get: vi.fn(async () => ({ ...DEFAULT_AGENCY })) };
  const push = { notifyStaff: vi.fn(async () => {}) };
  const audit = { record: vi.fn(async () => {}) };
  const config = { seo: { siteUrl: SITE }, cookie: { secret: "secret-de-test-0123456789" }, recaptcha: { secret: "", disabled: true, minScore: 0.5 } } as unknown as Config;
  const tools = new AgentTools(docs as never, finance as never, agency as never, store, config, push as never);
  const { ai, seen } = fakeAi(o.steps ?? [reply("Bonjour !", "info")]);
  const agent = new ChatAgentService(ai as never, tools, store, agency as never);
  const chat = new ChatService(store, agent, sender, docs as never, agency as never, tools, audit as never, push as never);
  const web = new WebchatController(chat, store, agency as never, audit as never, config, tools);
  return { store, chat, agent, tools, ai, seen, docs, clients, web };
}

const VISITOR = "visitor-concierge01";
async function open(t: ReturnType<typeof setup>) {
  const { conv } = await t.chat.webSession(VISITOR, { lang: "fr", page: "/", sessionId: "s1" });
  return conv;
}
let n = 0;
const answer = (t: ReturnType<typeof setup>, slot: string, value: string, text = "") => t.chat.webPost(VISITOR, text, `cm-${String(++n).padStart(6, "0")}`, { answer: { slot, value } });

/* ── Fonctions pures ───────────────────────────────────────────────── */

describe("réglages du Concierge (chat du site)", () => {
  it("valeurs par défaut du gérant : nom, promesse sans 24h/24, pas de mascotte, 5 puces, 4 tranches par personne", () => {
    const w = parseWebchat(undefined);
    expect(w.concierge).toEqual(DEFAULT_CONCIERGE);
    expect(w.concierge.name).toBe("Votre assistant voyage Asfari");
    expect(w.concierge.promise).toBe("Réponses immédiates · conseillers aux heures d'ouverture");
    expect(w.concierge.avatarUrl).toBeNull();
    expect(w.concierge.inspirations.map((i) => i.value)).toEqual(["soleil", "famille", "omra", "luxe", "culture"]);
    expect(w.concierge.budgetBands).toEqual([
      { value: "lt7000", label: "Moins de 7 000 DH", max: 7000 },
      { value: "7000-10000", label: "7 000 à 10 000 DH", max: 10000 },
      { value: "10000-15000", label: "10 000 à 15 000 DH", max: 15000 },
      { value: "gt15000", label: "Plus de 15 000 DH", max: null },
    ]);
  });
  it("valide ce qu'envoie le dashboard : bornes, doublons, « 24h/24 » refusé, image sûre, une seule tranche sans plafond en dernier", () => {
    const c = parseConcierge({
      name: "x".repeat(200), promise: "Votre agence 24h/24", avatarUrl: "javascript:alert(1)",
      inspirations: [{ value: "Mer", label: "À la mer" }, { value: "mer", label: "doublon" }, { value: "any", label: "réservé" }, { value: "bad value", label: "x" }, { value: "vide", label: "" }],
      budgetBands: [{ value: "haut", label: "Plus de 20 000", max: null }, { value: "bas", label: "Moins de 9 000", max: "9000" }, { value: "autre", label: "Sans plafond bis", max: null }, { value: "neg", label: "x", max: -5 }],
    });
    expect(c.name).toHaveLength(60);
    expect(c.promise).toBe(DEFAULT_CONCIERGE.promise);
    expect(c.avatarUrl).toBeNull();
    expect(c.inspirations).toEqual([{ value: "mer", label: "À la mer" }]);
    expect(c.budgetBands).toEqual([{ value: "bas", label: "Moins de 9 000", max: 9000 }, { value: "haut", label: "Plus de 20 000", max: null }]);
    expect(parseConcierge({ avatarUrl: "https://cdn.example/a.png", budgetBands: [{ value: "seule", label: "x", max: 1000 }] })).toMatchObject({ avatarUrl: "https://cdn.example/a.png", budgetBands: DEFAULT_CONCIERGE.budgetBands });
  });
  it("lecture et écriture admin : parseSetting(webchat) garde le Concierge validé", () => {
    const v = parseSetting("webchat", { enabled: true, concierge: { name: "Assistant FMT", inspirations: [{ value: "plage", label: "Plage" }] } }) as ReturnType<typeof parseWebchat>;
    expect(v.concierge).toMatchObject({ name: "Assistant FMT", inspirations: [{ value: "plage", label: "Plage" }], budgetBands: DEFAULT_CONCIERGE.budgetBands });
  });
});

describe("brief : une question à la fois, au plus trois avant les cartes", () => {
  const c = DEFAULT_CONCIERGE;
  it("ordre envie → période → voyageurs → budget, ce qui est connu est sauté ; recherche dès que le brief suffit", () => {
    let b = emptyBrief();
    expect(nextSlot(b)).toBe("mood");
    expect(planAfterAnswer(b)).toEqual({ ask: "mood" });
    b = applyAnswer(b, "mood", "soleil", c)!;
    expect(planAfterAnswer(b)).toEqual({ ask: "month" });
    // Envie + période : le brief suffit, on cherche (voyageurs et budget viendront en relance).
    b = applyAnswer(b, "month", "2027-08", c)!;
    expect(nextSlot(b)).toBe("travelers");
    expect(briefSufficient(b)).toBe(true);
    expect(planAfterAnswer(b)).toEqual({ search: true });
    // Destination écrite en texte libre : l'envie est connue, la question suivante est la période.
    expect(planAfterAnswer({ ...emptyBrief(), destination: "Istanbul" })).toEqual({ ask: "month" });
    // Voyageurs connus sans envie : on demande l'envie ; après trois questions, on montre des offres quand même.
    expect(planAfterAnswer({ ...emptyBrief(), travelers: "couple", adults: 2, asked: 1 })).toEqual({ ask: "mood" });
    expect(planAfterAnswer({ ...emptyBrief(), travelers: "couple", adults: 2, asked: 3 })).toEqual({ search: true });
  });
  it("valeurs refusées hors options ; voyageurs → adultes ; tranche → plafond par personne", () => {
    const b = emptyBrief();
    expect(applyAnswer(b, "mood", "inconnue", c)).toBeNull();
    expect(applyAnswer(b, "month", "2027-13", c)).toBeNull();
    expect(applyAnswer(b, "budget", "1000000", c)).toBeNull();
    expect(applyAnswer(b, "month", "flex", c)!.month).toBe("flex");
    expect(applyAnswer(b, "travelers", "couple", c)).toMatchObject({ travelers: "couple", adults: 2 });
    expect(applyAnswer({ ...b, childrenAges: [4] }, "travelers", "solo", c)).toMatchObject({ adults: 1, childrenAges: [] });
    expect(applyAnswer(b, "budget", "gt15000", c)).toMatchObject({ budget: "gt15000", budgetMax: null });
    expect(applyAnswer(b, "budget", "7000-10000", c)).toMatchObject({ budget: "7000-10000", budgetMax: 10000 });
    expect(parseBrief({ month: "n'importe", childrenAges: [3, 40, "x", 9], asked: -2, travelers: "aliens" })).toMatchObject({ month: null, childrenAges: [3, 9], asked: 0, travelers: null });
  });
});

describe("cartes : construites par le serveur depuis le catalogue", () => {
  const entry: CatalogEntry = {
    id: "pkgA", title: "Istanbul & Cappadoce", country: "Turquie", duration: "8 jours", tagline: "Bosphore", image: "https://cdn.example/i.webp", fromPrice: 9900,
    departures: ["2027-03-12", "2027-08-03", "2027-08-17", "2027-09-01"], featured: true, childRate: true, mode: "circuit", maxStars: 4, words: ["istanbul", "turquie"],
  };
  it("prix « à partir de » par personne, départs du mois choisi, badge de budget, liens fiche et réservation pré-remplie", () => {
    const brief = { ...emptyBrief(), month: "2027-08", travelers: "family" as const, adults: 2, childrenAges: [6, 9], budget: "7000-10000", budgetMax: 10000 };
    const card = offerCard(entry, { brief, conversationId: "conv1" });
    expect(card).toMatchObject({
      type: "offer", packageId: "pkgA", title: "Istanbul & Cappadoce", country: "Turquie", duration: "8 jours", tagline: "Bosphore", image: "https://cdn.example/i.webp",
      fromPrice: 9900, perPerson: true, nextDepartures: ["2027-08-03", "2027-08-17"], budgetFit: "in", href: "/voyages/pkgA/istanbul-et-cappadoce",
    });
    const u = new URL(card.bookHref, SITE);
    expect(u.pathname).toBe("/reserver/pkgA");
    expect(Object.fromEntries(u.searchParams)).toEqual({ date: "2027-08-03", adults: "2", ages: "6,9", conv: "conv1", utm_source: "chat", utm_medium: "assistant", utm_campaign: "concierge" });
    expect(offerCard(entry, { brief: { ...brief, budgetMax: 8000 } }).budgetFit).toBe("above");
    expect(offerCard(entry, { brief: { ...brief, budget: "gt15000", budgetMax: null } }).budgetFit).toBe("in");
    expect(offerCard(entry).budgetFit).toBeNull();
    expect(offerCard(entry).nextDepartures).toEqual(["2027-03-12", "2027-08-03", "2027-08-17"]);
  });
  it("classement : mois filtré, dans le budget d'abord", () => {
    const cheap = { ...entry, id: "c", title: "C", fromPrice: 5000, featured: false, departures: ["2027-08-20"] };
    const other = { ...entry, id: "o", title: "O", departures: ["2027-10-01"] };
    const ranked = rankOffers([entry, cheap, other], { ...emptyBrief(), month: "2027-08", budgetMax: 7000, budget: "lt7000" });
    expect(ranked.map((e) => e.id)).toEqual(["c", "pkgA"]);
  });
  it("lien de réservation de l'assistant : date ISO et âges des enfants (noms lus par prefill.js)", () => {
    const u = new URL(bookingUrl(SITE, { packageId: "pkg1", channel: "web", conversationId: "c1", adults: 2, date: "2027-08-03", ages: [4, 9, 99] }));
    expect(Object.fromEntries(u.searchParams)).toEqual({ date: "2027-08-03", adults: "2", ages: "4,9", conv: "c1", utm_source: "chat", utm_medium: "assistant", utm_campaign: "conversation" });
    expect(bookingPath({ packageId: "p", channel: "web", date: "pas une date" })).toBe("/reserver/p?utm_source=chat&utm_medium=assistant&utm_campaign=conversation");
  });
  it("validateur inchangé : un montant absent des outils reste refusé, même si une carte l'affiche", () => {
    const facts = factsFrom([{ results: [{ package_id: "pkgA", from_price_dh: 9900 }] }]);
    expect(validateReply("Istanbul dès 9 900 DH par personne.", facts, { maxAmount: 50_000, maxPax: 8, omraAlwaysHuman: true }).ok).toBe(true);
    expect(validateReply("Antalya dès 8 700 DH.", facts, { maxAmount: 50_000, maxPax: 8, omraAlwaysHuman: true }).issues.map((i) => i.code)).toEqual(["amount_not_in_tools"]);
  });
  it("message public : cartes et puce seulement sur un message de l'agent, champs existants inchangés", () => {
    const base = { id: "m1", direction: "out", origin: "agent", author_name: null, body: "Voici", created_at: new Date("2026-11-21T10:00:00Z") };
    expect(publicMessage(base as never)).toEqual({ id: "m1", from: "agent", text: "Voici", at: "2026-11-21T10:00:00.000Z" });
    const card = offerCard(entry);
    const ask = { slot: "budget", question: "Budget ?", options: [{ value: "lt7000", label: "Moins de 7 000 DH" }] };
    expect(publicMessage({ ...base, cards: [card], ask } as never)).toMatchObject({ text: "Voici", cards: [card], ask });
    expect(publicMessage({ ...base, direction: "in", origin: "contact", cards: [card] } as never)).not.toHaveProperty("cards");
    expect(publicMessage({ ...base, origin: "system", cards: [card] } as never)).not.toHaveProperty("cards");
  });
});

/* ── Parcours : puces sans IA ──────────────────────────────────────── */

describe("réponses par puces : sans IA, hors compteur de tours", () => {
  it("envie → période → voyageurs → budget → cartes du catalogue ; le faux client IA n'est jamais appelé", async () => {
    const t = setup();
    const conv = await open(t);
    const r1 = await answer(t, "mood", "soleil", "Vacances au soleil");
    expect(r1.message).toMatchObject({ from: "visitor", text: "Vacances au soleil" });
    expect(r1.reply).toMatchObject({ from: "agent", text: expect.stringContaining("Quand souhaitez-vous partir ?"), ask: { slot: "month" } });
    // Mois des départs ouverts du catalogue (brouillon, Omra et départ fermé exclus), puis « flexible ».
    const months = r1.reply!.ask!.options.map((x) => x.value);
    expect(months).toContain(AUG);
    expect(months[months.length - 1]).toBe("flex");
    expect(months).toHaveLength(new Set(months).size);

    // Envie + période : le brief suffit, premières cartes (une seule question posée), relance sur le budget.
    const r2 = await answer(t, "month", AUG);
    expect(r2.message.text).toMatch(/^Août/);
    expect(r2.reply!.text).toMatch(/^Voici 2 voyages en août \d{4} qui pourraient vous plaire :$/);
    expect(r2.reply!.cards!.every((c) => c.budgetFit === null)).toBe(true);
    expect(r2.reply!.ask).toMatchObject({ slot: "budget", options: DEFAULT_CONCIERGE.budgetBands.map((b) => ({ value: b.value, label: b.label })) });
    const r3 = await answer(t, "travelers", "family");
    expect(r3.reply!.text).toMatch(/âge des enfants/);
    expect(r3.reply!.cards).toHaveLength(2);
    const r4 = await answer(t, "budget", "7000-10000");
    expect(r4.reply!.ask).toMatchObject({ slot: "month", question: "Envie d'autres dates ?" });
    const cards = r4.reply!.cards!;
    // Août : Istanbul et Antalya ; Bali (départ d'août fermé) exclu ; brouillon et Omra jamais.
    expect(cards.map((c) => c.packageId).sort()).toEqual(["pkgA", "pkgB"]);
    expect(r4.reply!.text).toMatch(/^Voici 2 voyages en août \d{4} dans votre budget :$/);
    const antalya = cards.find((c) => c.packageId === "pkgB")!;
    expect(antalya).toMatchObject({ fromPrice: 8700, perPerson: true, image: "https://cdn.example/rixos.webp", nextDepartures: [AUG10], budgetFit: "in", duration: "7 jours", tagline: null });
    const istanbul = cards.find((c) => c.packageId === "pkgA")!;
    expect(istanbul).toMatchObject({ fromPrice: 9900, image: "https://cdn.example/istanbul.webp", nextDepartures: [AUG3, AUG17], tagline: "Bosphore et montgolfières" });
    expect(istanbul.bookHref).toContain(`date=${AUG3}`);
    expect(istanbul.bookHref).toContain(`conv=${conv.id}`);
    expect(istanbul.bookHref).toContain("adults=2");

    expect(t.ai.toolTurn).not.toHaveBeenCalled();
    expect(t.store.runRows).toHaveLength(0);
    const c = t.store.convs.find((x) => x.id === conv.id)!;
    expect(c.agent_due_at).toBeNull();
    expect(c.brief).toMatchObject({ mood: "soleil", month: AUG, travelers: "family", adults: 2, budget: "7000-10000", budgetMax: 10000, asked: 1 });
    expect((c.brief as { shown: { id: string }[] }).shown.map((x) => x.id).sort()).toEqual(["pkgA", "pkgB"]);

    // Le sondage réaffiche cartes et puces ; aucun texte vide (inbox et app lisent `text`).
    const poll = await t.chat.webPoll(VISITOR, null);
    expect(poll.messages.every((m) => m.text)).toBe(true);
    expect(poll.messages[poll.messages.length - 1]).toMatchObject({ from: "agent", cards: expect.any(Array) });
  });

  it("Omra : page Omra et conseiller, sans prix ni carte", async () => {
    const t = setup();
    await open(t);
    const r = await answer(t, "mood", "omra");
    expect(r.message.text).toBe("Omra");
    expect(r.reply!.text).toContain(`${SITE}/omra`);
    expect(r.reply!.text).toMatch(/conseiller/);
    expect(r.reply!.text).not.toMatch(/\d+\s*(DH|dh|MAD)/);
    expect(r.reply).not.toHaveProperty("cards");
    expect(t.ai.toolTurn).not.toHaveBeenCalled();
  });

  it("valeur inconnue : traitée comme du texte (tour de l'IA programmé) ; aucun résultat : phrase honnête", async () => {
    const t = setup();
    await open(t);
    const r = await answer(t, "budget", "obsolete", "Mon budget");
    expect(r).not.toHaveProperty("reply");
    expect(t.store.convs[0].agent_due_at).not.toBeNull();

    const t2 = setup();
    const conv2 = await open(t2);
    await t2.store.updateConversation(conv2.id, { brief: { mood: "luxe", asked: 3, travelers: "couple", adults: 2, budget: "lt7000", budgetMax: 7000 } });
    const none = await answer(t2, "month", "2031-01");
    expect(none.reply!.text).toMatch(/^Je n'ai pas trouvé de voyage avec un départ en janvier 2031/);
    expect(none.reply).not.toHaveProperty("cards");
  });

  it("agent coupé sur le site : la puce reste un message pour le conseiller (pas de réponse automatique)", async () => {
    const t = setup({ agent: { web: { mode: "off" } } });
    await open(t);
    const r = await answer(t, "mood", "soleil");
    expect(r).not.toHaveProperty("reply");
    expect(t.store.convs[0].brief).toMatchObject({ mood: "soleil" });
    expect(t.store.convs[0].owner).toBe("human");
  });
});

/* ── Texte libre : IA, update_brief, show_offers ───────────────────── */

describe("texte libre : outils update_brief et show_offers", () => {
  it("cartes jointes au message de l'agent ; un identifiant absent des résultats du tour est ignoré ; aucun nombre de l'IA", async () => {
    const t = setup({
      steps: [
        { calls: [{ name: "update_brief", args: { destination: "Turquie", month: AUG, travelers: "family", children_ages: [6, 9], budget_max: 12000 } }, { name: "search_catalog", args: { query: "Turquie" } }] },
        { calls: [{ name: "show_offers", args: { package_ids: ["pkgA", "pkgC", "invente", "pkgD"], reason: "août + enfants", from_price: 1 } }] },
        reply("Voici des voyages en Turquie pour votre famille. Préférez-vous d'autres dates ?", "package"),
      ],
    });
    const conv = await open(t);
    await t.chat.webPost(VISITOR, "Turquie en août avec nos enfants de 6 et 9 ans, 12 000 DH par personne", "cm-free001", { context: { page: "/voyages/pkgA/istanbul", packageId: "pkgA" } });
    const out = await t.chat.processTurn(t.store.convs.find((c) => c.id === conv.id)!);
    // search_catalog : image, accroche, mode, tarif enfant.
    const search = out!.tools.find((x) => x.name === "search_catalog")!.result as { results: Record<string, unknown>[] };
    expect(search.results.find((x) => x.package_id === "pkgA")).toMatchObject({ image: "https://cdn.example/istanbul.webp", tagline: "Bosphore et montgolfières", mode: "circuit", child_rate: true, featured: true });
    expect(search.results.find((x) => x.package_id === "pkgB")).toMatchObject({ image: "https://cdn.example/rixos.webp", mode: "sejour", child_rate: false });
    // pkgC n'est pas en Turquie (pas dans les résultats), « invente » et pkgD non plus : ignorés.
    expect(out!.cards.map((c) => c.packageId)).toEqual(["pkgA"]);
    expect(out!.cards[0]).toMatchObject({ fromPrice: 9900, budgetFit: "in", nextDepartures: [AUG3, AUG17] });
    expect(new URL(out!.cards[0].bookHref, SITE).searchParams.get("ages")).toBe("6,9");
    expect(out!.tools.find((x) => x.name === "show_offers")!.result).toMatchObject({ shown: 1, ignored: 3 });
    const poll = await t.chat.webPoll(VISITOR, null);
    const last = poll.messages[poll.messages.length - 1];
    expect(last).toMatchObject({ from: "agent", text: expect.stringContaining("Voici des voyages"), cards: [{ packageId: "pkgA" }] });
    const brief = t.store.convs.find((c) => c.id === conv.id)!.brief as Record<string, unknown>;
    expect(brief).toMatchObject({ destination: "Turquie", month: AUG, travelers: "family", adults: 2, childrenAges: [6, 9], budgetMax: 12000, budget: "10000-15000" });
    expect(brief.context).toEqual({ page: "/voyages/pkgA/istanbul", packageId: "pkgA", title: "Istanbul & Cappadoce" });
    // Contexte de page vérifié en base, transmis au prompt ; budget jamais renvoyé au modèle par update_brief.
    const system = (t.seen[0] as { role: string; content: string }[])[0].content;
    expect(system).toContain("PAGE CONSULTÉE");
    expect(system).toContain("« Istanbul & Cappadoce » (package_id pkgA)");
    expect(system).toMatch(/visa/i);
    const briefTool = (t.seen[1] as { role: string; content: string }[]).find((m) => m.role === "tool")!;
    expect(briefTool.content).not.toMatch(/12000|\b6\b|\b9\b/);
  });

  it("contexte de page : identifiant non publié ou forgé ignoré", async () => {
    const t = setup();
    const conv = await open(t);
    await t.chat.webPost(VISITOR, "Il reste des places ?", "cm-ctx0001", { context: { page: "/voyages/x<script>", packageId: "pkgD" } });
    expect(t.store.convs.find((c) => c.id === conv.id)!.brief).toBeUndefined();
    await t.chat.webPost(VISITOR, "Et celui-ci ?", "cm-ctx0002", { context: { page: "/voyages/pkgD/brouillon", packageId: "pkgD" } });
    expect((t.store.convs.find((c) => c.id === conv.id)!.brief as { context: unknown }).context).toEqual({ page: "/voyages/pkgD/brouillon", packageId: null, title: null });
  });

  it("prix inventé à côté des cartes : validateur inchangé → bloqué, aucune carte envoyée, transfert", async () => {
    const t = setup({
      steps: [
        { calls: [{ name: "search_catalog", args: { query: "Antalya" } }] },
        { calls: [{ name: "show_offers", args: { package_ids: ["pkgB"] } }] },
        reply("Antalya pour seulement 7 000 DH !", "package"),
      ],
    });
    const conv = await open(t);
    await t.chat.webPost(VISITOR, "Antalya ?", "cm-blk0001");
    await t.chat.processTurn(t.store.convs.find((c) => c.id === conv.id)!);
    expect(t.store.runRows[0].decision).toBe("blocked");
    expect(t.store.msgs.some((m) => m.cards)).toBe(false);
  });

  it("question de l'IA : puces de la case suivante jointes ; suggestion validée : cartes envoyées avec la réponse", async () => {
    const t = setup({ steps: [{ calls: [{ name: "update_brief", args: { mood: "soleil" } }] }, reply("Avec plaisir ! Quand souhaitez-vous partir ?", "package")] });
    const conv = await open(t);
    await t.chat.webPost(VISITOR, "Je veux du soleil", "cm-ask0001");
    await t.chat.processTurn(t.store.convs.find((c) => c.id === conv.id)!);
    const last = (await t.chat.webPoll(VISITOR, null)).messages.pop()!;
    expect(last).toMatchObject({ from: "agent", ask: { slot: "month" } });
    expect(t.store.convs.find((c) => c.id === conv.id)!.brief).toMatchObject({ mood: "soleil", asked: 1 });

    const s = setup({
      agent: { web: { mode: "suggestion" } },
      steps: [{ calls: [{ name: "search_catalog", args: { query: "Bali" } }] }, { calls: [{ name: "show_offers", args: { package_ids: ["pkgC"] } }] }, reply("Voici Bali.", "package")],
    });
    const c2 = await open(s);
    await s.chat.webPost(VISITOR, "Bali", "cm-sug0001");
    await s.chat.processTurn(s.store.convs.find((c) => c.id === c2.id)!);
    expect(s.store.msgs.some((m) => m.cards)).toBe(false); // rien ne part avant validation
    await s.chat.approve(s.store.runRows[0].id, AGENT);
    const sent = (await s.chat.webPoll(VISITOR, null)).messages.pop()!;
    expect(sent).toMatchObject({ text: "Voici Bali.", cards: [{ packageId: "pkgC", nextDepartures: [travelPeriod("05/09", "15/09", new Date())!.travelStart] }] });
  });

  it("WhatsApp inchangé : ni update_brief ni show_offers proposés", () => {
    const t = setup();
    const settings = (t.agent as unknown as { enabledTools: (x: unknown, c: string) => string[] }).enabledTools.bind(t.agent);
    const all = { tools: Object.fromEntries(["search_catalog", "update_brief", "show_offers", "handoff_to_human"].map((k) => [k, true])) };
    expect(settings(all, "whatsapp")).toEqual(["search_catalog", "handoff_to_human"]);
    expect(settings(all, "web")).toEqual(["search_catalog", "handoff_to_human", "update_brief", "show_offers"]);
  });
});

/* ── Sélection d'accueil, configuration, conseiller ────────────────── */

describe("sélection d'accueil, configuration publique, résumé du conseiller", () => {
  it("GET /v1/chat/featured-offers : « À la une » d'abord, 3 au plus, même constructeur, sans budget ni conversation", async () => {
    const t = setup();
    const { cards } = await t.web.featuredOffers();
    expect(cards.length).toBeLessThanOrEqual(3);
    expect(cards[0].packageId).toBe("pkgA");
    expect(cards.map((c) => c.packageId)).not.toContain("pkgD");
    expect(cards.map((c) => c.packageId)).not.toContain("omra1");
    expect(cards.every((c) => c.budgetFit === null && !c.bookHref.includes("conv="))).toBe(true);
    expect(t.store.convs).toHaveLength(0);
  });

  it("GET /v1/chat/config : bloc concierge (nom, promesse, avatar, puces, tranches)", async () => {
    const t = setup({ webchat: { concierge: { name: "Assistant FMT", avatarUrl: "/media/assistant.webp" } } });
    const cfg = await t.web.configView();
    expect(cfg.concierge).toMatchObject({ name: "Assistant FMT", promise: DEFAULT_CONCIERGE.promise, avatarUrl: "/media/assistant.webp", inspirations: DEFAULT_CONCIERGE.inspirations, budgetBands: DEFAULT_CONCIERGE.budgetBands });
  });

  it("omra_programs renvoie la distance des hôtels au Haram ; send_booking_link porte date et âges", async () => {
    const t = setup();
    const omra = await t.tools.omraPrograms();
    expect(omra.programs[0].formulas[0]).toMatchObject({ makkah_distance: "300 m du Haram", madinah_distance: "100 m" });
    const ctx = { channel: "web" as const, conversation: { id: "conv9" } as never, contact: null, dryRun: true, brief: { ...emptyBrief(), adults: 2, childrenAges: [4] } };
    const link = (await t.tools.run("send_booking_link", JSON.stringify({ package_id: "pkgA", date: AUG17 }), ctx)).data.url as string;
    expect(Object.fromEntries(new URL(link).searchParams)).toMatchObject({ date: AUG17, adults: "2", ages: "4", conv: "conv9" });
    const byIndex = (await t.tools.run("send_booking_link", JSON.stringify({ package_id: "pkgA", departure_index: 0, date: "2099-01-01" }), ctx)).data.url as string;
    expect(new URL(byIndex).searchParams.get("date")).toBe(AUG3);
  });

  it("relais : brief et cartes montrées joints au résumé ; vue de l'inbox (dashboard et app)", async () => {
    const t = setup();
    const conv = await open(t);
    await answer(t, "mood", "soleil");
    await answer(t, "month", AUG);
    await answer(t, "travelers", "couple");
    await answer(t, "budget", "lt7000");
    await t.chat.handoff(t.store.convs.find((c) => c.id === conv.id)!, "demande d'un conseiller", "Le client veut parler à quelqu'un");
    const summary = t.store.convs.find((c) => c.id === conv.id)!.summary!;
    expect(summary).toMatch(/^Le client veut parler à quelqu'un\nConcierge — Envie : Vacances au soleil · Période : août \d{4} · Voyageurs : en couple \(2 adultes\) · Budget par personne : Moins de 7 000 DH/);
    expect(summary).toMatch(/Cartes montrées : .*Antalya tout inclus/);
    const d = await t.chat.detail(conv.id, ADMIN);
    expect(d.conversation.concierge).toMatchObject({ brief: { mood: "soleil", month: AUG, travelers: "couple" }, digest: expect.stringContaining("Envie : Vacances au soleil"), cardsShown: expect.any(Array) });
    expect(d.messages.some((m) => "cards" in m && Array.isArray(m.cards))).toBe(true);
    expect(briefDigest(parseBrief({ budgetMax: 12000, budget: "10000-15000" }), DEFAULT_CONCIERGE)).toBe("Budget par personne : 12000 DH au plus");
  });
});

/* ── quote_price avec enfants : chambres et prix du parcours de réservation (règles enfants) ── */

describe("quote_price : enfants placés par le serveur selon les règles de l'agence", () => {
  // Istanbul : Triple 9 000, Double 9 900, Single 12 000 par personne, « 2–5 ans » 4 500 ; DEFAULT_AGENCY : bébé < 2 ans gratuit, lit à partir de 5 ans.
  const ctx = { channel: "whatsapp" as const, conversation: null, contact: null, dryRun: true };
  const quote = async (t: ReturnType<typeof setup>, args: Record<string, unknown>, c: Parameters<AgentTools["run"]>[2] = ctx) =>
    (await t.tools.run("quote_price", JSON.stringify({ package_id: "pkgA", departure_index: 0, ...args }), c)).data;

  it("sans enfant : inchangé (chambres composées comme avant)", async () => {
    const d = await quote(setup(), { adults: 2 });
    expect(d).toMatchObject({ total_dh: 19800, travelers: 2, rooms: [{ type: "Double", qty: 1 }] });
  });

  it("enfant de 7 ans : Double + lit d'appoint, au prix Double (pas de tarif enfant à son âge), jamais de Triple", async () => {
    const d = await quote(setup(), { adults: 2, children_ages: [7] });
    expect(d).toMatchObject({ total_dh: 3 * 9900, travelers: 3, adults: 2, children_ages: [7], infants: 0, rooms: [{ type: "Double", qty: 1, child_extra_beds: 1 }], verified: true });
    expect(d.other_options).toEqual([]);
    expect(d.children_rules).toMatch(/À partir de 5 ans/);
  });

  it("enfant de 5 ans : lit d'appoint dans la Double au tarif enfant de sa colonne", async () => {
    const d = await quote(setup(), { adults: 2, children_ages: [5] });
    expect(d).toMatchObject({ total_dh: 9900 * 2 + 4500, rooms: [{ type: "Double", qty: 1, child_extra_beds: 1 }] });
  });

  it("enfant de 4 ans : dans le lit des parents au tarif enfant ; bébé gratuit", async () => {
    expect(await quote(setup(), { adults: 2, children_ages: [4] })).toMatchObject({ total_dh: 19800 + 4500, rooms: [{ type: "Double", qty: 1 }] });
    expect(await quote(setup(), { adults: 2, children_ages: [1] })).toMatchObject({ total_dh: 19800, infants: 1, travelers: 3 });
  });

  it("chambres demandées : gardées si permises, sinon la composition la moins chère", async () => {
    const ok = await quote(setup(), { adults: 2, children_ages: [7], rooms: [{ type: "Double", qty: 1 }] });
    expect(ok).toMatchObject({ total_dh: 3 * 9900, requested_rooms_allowed: true });
    const refused = await quote(setup(), { adults: 2, children_ages: [7], rooms: [{ type: "Triple", qty: 1 }] });
    expect(refused).toMatchObject({ total_dh: 3 * 9900, requested_rooms_allowed: false, rooms: [{ type: "Double", qty: 1, child_extra_beds: 1 }] });
  });

  it("chat du site : âges repris du brief quand le modèle ne les passe pas", async () => {
    const web = { channel: "web" as const, conversation: { id: "conv9" } as never, contact: null, dryRun: true, brief: { ...emptyBrief(), adults: 2, childrenAges: [7] } };
    expect(await quote(setup(), { adults: 2 }, web)).toMatchObject({ total_dh: 3 * 9900, children_ages: [7] });
  });

  it("aucune composition possible (un adulte, trois enfants qui ont leur lit) : erreur, pas de prix", async () => {
    const d = await quote(setup(), { adults: 1, children_ages: [8, 9, 10] });
    expect(d.error).toMatch(/aucune composition/);
    expect(d.total_dh).toBeUndefined();
  });
});

/* ── quote_price Omra : places calculées comme la réservation du site (omraQuote) ── */

describe("quote_price Omra : places, enfants et bébés selon les règles du site", () => {
  const ctx = { channel: "whatsapp" as const, conversation: null, contact: null, dryRun: true };
  // Programme à deux formules, quadruple / double, tarif enfant 9 000 DH.
  const FAMILY = row("omra2", {
    title: "Omra famille", status: "published",
    data: JSON.stringify({
      kind: "omra", v: 2, childPrice: 9000,
      departures: [{ from: "2020-01-10", to: "2020-01-20" }, { from: "2027-02-10", to: "2027-02-20" }],
      formulas: [
        { id: "eco", makkah: { name: "Dar Eiman" }, madinah: { name: "Taiba" }, prices: { quad: 12000, double: 15000 } },
        { id: "lux", makkah: { name: "Fairmont" }, madinah: { name: "Oberoi" }, prices: { double: 22000 } },
      ],
    }),
  });
  const quote = async (args: Record<string, unknown>, pkg?: ReturnType<typeof row>) => {
    const t = setup();
    if (pkg) t.docs.findRow.mockImplementationOnce(async () => pkg as never);
    return (await t.tools.run("quote_price", JSON.stringify({ package_id: pkg?.id ?? "omra1", ...args }), ctx));
  };

  it("deux adultes : place double, prix serveur, effet Omra", async () => {
    const r = await quote({ adults: 2 });
    expect(r.data).toMatchObject({ total_dh: 30000, place_type: "double", formula_id: "f1", men: 2, women: 0, departure: { start: "2027-01-10" }, verified: true });
    expect(r.effect).toMatchObject({ omraQuoted: true, pax: 2 });
  });

  it("sans tarif enfant : l'enfant occupe une place ; le bébé au tarif de l'agence (gratuit par défaut)", async () => {
    const r = await quote({ men: 1, women: 1, children_ages: [7, 1] });
    expect(r.data).toMatchObject({ total_dh: 3 * 15000, children_on_a_place: 1, children_at_child_price: 0, infants: 1 });
    expect(r.data.children_rules).toMatch(/Pas de tarif enfant/);
    expect(r.effect?.pax).toBe(4);
  });

  it("tarif enfant jusqu'à 11 ans, place au-delà ; le moins cher par défaut, premier départ à venir", async () => {
    const r = await quote({ men: 1, women: 1, children_ages: [7, 14] }, FAMILY);
    // 3 places en quadruple (2 adultes + 14 ans) + enfant de 7 ans au tarif enfant.
    expect(r.data).toMatchObject({ formula_id: "eco", place_type: "quad", total_dh: 3 * 12000 + 9000, children_at_child_price: 1, children_on_a_place: 1, departure: { start: "2027-02-10" } });
    expect(r.data.other_options).toEqual([
      { formula: expect.any(String), formula_id: "eco", place_type: "double", total_dh: 3 * 15000 + 9000 },
      { formula: expect.any(String), formula_id: "lux", place_type: "double", total_dh: 3 * 22000 + 9000 },
    ]);
  });

  it("type de place et formule demandés : gardés s'ils existent ; départ passé refusé", async () => {
    expect((await quote({ adults: 2, rooms: [{ type: "double", qty: 2 }] }, FAMILY)).data).toMatchObject({ place_type: "double", total_dh: 30000, requested_place_type_allowed: true });
    expect((await quote({ adults: 2, formula: "lux", rooms: [{ type: "quad", qty: 2 }] }, FAMILY)).data).toMatchObject({ formula_id: "lux", place_type: "double", total_dh: 44000, requested_place_type_allowed: false });
    expect((await quote({ adults: 2, departure_index: 0 }, FAMILY)).data.error).toMatch(/passé/);
    expect((await quote({ adults: 2, formula: "inconnue" }, FAMILY)).data.error).toMatch(/formule/);
  });
});

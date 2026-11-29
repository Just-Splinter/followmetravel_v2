import { describe, expect, it, vi } from "vitest";

vi.mock("../../services/api", () => ({ API_URL: "https://api.test", request: vi.fn() }));

import {
  CONCIERGE_DEFAULTS, cardInitial, cardMeta, chipAnswer, conciergeSettings, featuredFallbackCards, formatDh, isFreshConversation, isInternalHref, lastConversationCards,
  normalizeCard, normalizeCards, pageContext, pendingAsk, safeAvatarUrl, selectionCards, shortDay,
} from "./concierge";
import { messageBody } from "../../services/chatPublic";

const card = (id, extra = {}) => ({
  type: "offer", packageId: id, title: `Voyage ${id}`, country: "Turquie", duration: "8 jours", tagline: null, image: null,
  fromPrice: 9900, perPerson: true, nextDepartures: ["2027-08-03"], budgetFit: null, href: `/voyages/${id}`, bookHref: `/reserver/${id}`, ...extra,
});

describe("réglages du Concierge (config publique du chat)", () => {
  it("défauts du site quand l'API ne fournit pas `concierge`", () => {
    const s = conciergeSettings({ enabled: true, name: "Assistant Asfari" }, "fr");
    expect(s.name).toBe("Votre assistant voyage Asfari");
    expect(s.promise).toBe("Réponses immédiates · conseillers aux heures d'ouverture");
    expect(s.avatarUrl).toBe("");
    expect(s.inspirations.map((o) => o.value)).toEqual(["soleil", "famille", "omra", "luxe", "culture"]);
    expect(s.inspirations.map((o) => o.label)).toEqual(["Vacances au soleil", "Voyage en famille", "Omra", "Séjour de luxe", "Culture & découverte"]);
    expect(s.budgetBands).toEqual([]);
    expect(conciergeSettings(null, "en").name).toBe(CONCIERGE_DEFAULTS.en.name);
    expect(conciergeSettings(null, "xx").name).toBe(CONCIERGE_DEFAULTS.fr.name);
  });

  it("valeurs du dashboard, champs vides ou invalides remplacés par les défauts", () => {
    const s = conciergeSettings({
      concierge: {
        name: "  Leïla  ",
        promise: "",
        avatarUrl: "javascript:alert(1)",
        inspirations: [{ value: "plage", label: "Plage" }, { value: "plage", label: "Doublon" }, { value: "", label: "Sans code" }, "x"],
        budgetBands: [{ value: "lte-7000", label: "Moins de 7 000 DH", max: 7000 }, { value: "plus", label: "Plus", max: null }, { label: "sans code" }],
      },
    }, "fr");
    expect(s.name).toBe("Leïla");
    expect(s.promise).toBe(CONCIERGE_DEFAULTS.fr.promise);
    expect(s.avatarUrl).toBe("");
    expect(s.inspirations).toEqual([{ value: "plage", label: "Plage" }]);
    expect(s.budgetBands).toEqual([{ value: "lte-7000", label: "Moins de 7 000 DH", max: 7000 }, { value: "plus", label: "Plus", max: null }]);
    expect(conciergeSettings({ concierge: { inspirations: [] } }).inspirations).toHaveLength(5);
  });

  it("avatar : https, chemin du site ou localhost seulement", () => {
    expect(safeAvatarUrl("https://cdn.test/a.webp")).toBe("https://cdn.test/a.webp");
    expect(safeAvatarUrl("/logo-w140.webp")).toBe("/logo-w140.webp");
    expect(safeAvatarUrl("//evil.test/a.png")).toBe("");
    expect(safeAvatarUrl("http://evil.test/a.png")).toBe("");
    expect(safeAvatarUrl("data:image/png;base64,xx")).toBe("");
  });
});

describe("cartes d'offres (données du serveur uniquement)", () => {
  it("carte nettoyée : liens sûrs, prix du serveur, départs ISO, badge de budget", () => {
    const c = normalizeCard(card("a", { fromPrice: "9900", nextDepartures: ["2027-08-03", "bientôt", 3], budgetFit: "maybe", bookHref: "javascript:x" }));
    expect(c.fromPrice).toBe(9900);
    expect(c.nextDepartures).toEqual(["2027-08-03"]);
    expect(c.budgetFit).toBeNull();
    expect(c.bookHref).toBeNull();
    expect(c.perPerson).toBe(true);
    expect(normalizeCard(card("a", { href: "javascript:alert(1)" }))).toBeNull();
    expect(normalizeCard(card("a", { type: "hotel" }))).toBeNull();
    expect(normalizeCard(card("a", { fromPrice: null })).fromPrice).toBeNull();
    expect(normalizeCard(card("a", { fromPrice: 0 })).fromPrice).toBeNull();
    expect(normalizeCard({ title: "Sans id", href: "/x" })).toBeNull();
  });

  it("liste : sans doublon, plafonnée", () => {
    const list = normalizeCards([card("a"), card("a"), card("b"), null, card("c"), card("d"), card("e")]);
    expect(list.map((c) => c.packageId)).toEqual(["a", "b", "c", "d"]);
    expect(normalizeCards("oops")).toEqual([]);
  });

  it("dernières cartes de la conversation (message de l'assistant ou d'un conseiller)", () => {
    const messages = [
      { id: "1", from: "agent", text: "Voici", cards: [card("a")] },
      { id: "2", from: "visitor", text: "Moins cher ?" },
      { id: "3", from: "agent", text: "Autres", cards: [card("b"), card("c")] },
      { id: "4", from: "agent", text: "Autre chose ?" },
    ];
    expect(lastConversationCards(messages).map((c) => c.packageId)).toEqual(["b", "c"]);
    expect(lastConversationCards([{ id: "1", from: "visitor", cards: [card("x")] }])).toEqual([]);
    expect(lastConversationCards(null)).toEqual([]);
  });
});

describe("colonne « Votre sélection » : conversation, sinon serveur, sinon « À la une »", () => {
  const home = [
    { id: "p1", title: "Istanbul", country: "Turquie", duration: "8 jours", img: "https://m/1.jpg", price: 9900, featured: true, next: "2027-08-03", tagline: "" },
    { id: "p2", title: "Bakou", country: "Azerbaïdjan", duration: "6 jours", img: "", price: 0, featured: true, next: "", tagline: "Circuit" },
    { id: "p3", title: "Paris", country: "France", duration: "5 jours", img: "", price: 7000, featured: false, next: "" },
  ];
  const path = (id, title) => `/voyages/${id}/${title.toLowerCase()}`;

  it("repli « À la une » : seulement les voyages mis en avant, au format carte", () => {
    const fb = featuredFallbackCards(home, path);
    expect(fb.map((c) => c.packageId)).toEqual(["p1", "p2"]);
    expect(fb[0]).toMatchObject({ href: "/voyages/p1/istanbul", bookHref: "/reserver/p1?date=2027-08-03", fromPrice: 9900, image: "https://m/1.jpg", nextDepartures: ["2027-08-03"] });
    expect(fb[1]).toMatchObject({ fromPrice: null, image: null, nextDepartures: [], bookHref: "/reserver/p2", tagline: "Circuit" });
  });

  it("ordre de priorité et masquage", () => {
    const fb = featuredFallbackCards(home, path);
    expect(selectionCards({ conversation: [card("c1")], featured: [card("f1")], fallback: fb }).source).toBe("conversation");
    expect(selectionCards({ conversation: [], featured: [card("f1"), card("f2"), card("f3"), card("f4")], fallback: fb })).toMatchObject({ source: "featured" });
    expect(selectionCards({ conversation: [], featured: [card("f1"), card("f2"), card("f3"), card("f4")] }).cards).toHaveLength(3);
    // API absente (null) ou vide : repli sur l'accueil.
    expect(selectionCards({ conversation: [], featured: null, fallback: fb }).source).toBe("fallback");
    expect(selectionCards({ conversation: [], featured: [], fallback: fb }).source).toBe("fallback");
    // Rien : colonne masquée.
    expect(selectionCards({ conversation: [], featured: null, fallback: [] })).toEqual({ source: null, cards: [] });
    expect(selectionCards()).toEqual({ source: null, cards: [] });
  });
});

describe("puces et envoi", () => {
  it("question en attente : seulement sur le dernier message, s'il vient de l'assistant", () => {
    const ask = { slot: "budget", question: "Quel budget ?", options: [{ value: "lt7000", label: "Moins de 7 000 DH" }, { value: "", label: "x" }] };
    expect(pendingAsk([{ id: "1", from: "agent", text: "?", ask }])).toEqual({ slot: "budget", question: "Quel budget ?", options: [{ value: "lt7000", label: "Moins de 7 000 DH" }], messageId: "1" });
    expect(pendingAsk([{ id: "1", from: "agent", ask }, { id: "2", from: "visitor", text: "7000" }])).toBeNull();
    // Suggestion modifiée puis envoyée par un conseiller : puces gardées.
    expect(pendingAsk([{ id: "h1", from: "human", ask }])?.slot).toBe("budget");
    expect(pendingAsk([{ id: "s1", from: "system", ask }])).toBeNull();
    expect(pendingAsk([{ id: "1", from: "agent", ask: { ...ask, slot: "visa" } }])).toBeNull();
    expect(pendingAsk([{ id: "1", from: "agent", ask: { ...ask, options: [] } }])).toBeNull();
    expect(pendingAsk([])).toBeNull();
  });

  it("état 1 tant que le visiteur n'a rien écrit", () => {
    expect(isFreshConversation([{ from: "agent", text: "Bonjour" }])).toBe(true);
    expect(isFreshConversation([{ from: "agent" }, { from: "visitor" }])).toBe(false);
    expect(isFreshConversation(null)).toBe(true);
  });

  it("réponse par puce : slot connu et valeur non vide", () => {
    expect(chipAnswer("mood", { value: "soleil", label: "Vacances au soleil" })).toEqual({ slot: "mood", value: "soleil" });
    expect(chipAnswer("visa", { value: "x" })).toBeNull();
    expect(chipAnswer("budget", { value: "" })).toBeNull();
  });

  it("contexte de page : chemin, et voyage consulté s'il y en a un", () => {
    expect(pageContext("/voyages/abc/istanbul", "abc")).toEqual({ page: "/voyages/abc/istanbul", packageId: "abc" });
    expect(pageContext("/", null)).toEqual({ page: "/" });
    expect(pageContext("", undefined)).toEqual({ page: "/" });
  });

  it("corps du POST : answer et context ajoutés seulement s'ils sont renseignés", () => {
    expect(messageBody({ token: "t", text: "Bonjour", clientMsgId: "m1" })).toEqual({ token: "t", text: "Bonjour", clientMsgId: "m1" });
    expect(messageBody({ token: "t", text: "Omra", clientMsgId: "m2", answer: { slot: "mood", value: "omra" }, context: { page: "/" } })).toEqual({
      token: "t", text: "Omra", clientMsgId: "m2", answer: { slot: "mood", value: "omra" }, context: { page: "/" },
    });
    expect(messageBody({ token: "t", text: "x", clientMsgId: "m3", answer: { slot: "mood" }, context: { page: "/voyages/a", packageId: "a" } })).toEqual({
      token: "t", text: "x", clientMsgId: "m3", context: { page: "/voyages/a", packageId: "a" },
    });
  });
});

describe("affichage", () => {
  it("prix en DH, date courte, ligne pays · durée", () => {
    // Séparateur fr-MA, comme le reste du site (« 9.900 » ou « 9 900 » selon ICU).
    expect(formatDh(9900, "fr").replace(/[\s.]/g, " ")).toBe("9 900 DH");
    expect(shortDay("2027-08-03", "fr")).toMatch(/3 août/);
    expect(shortDay("demain", "fr")).toBe("");
    expect(cardMeta({ title: "Istanbul", country: "Turquie", duration: "8 jours" })).toBe("Turquie · 8 jours");
    expect(cardMeta({ title: "Turquie", country: "Turquie", duration: "" })).toBe("");
    expect(cardInitial("[TEST] istanbul")).toBe("T");
    expect(cardInitial("")).toBe("·");
  });

  it("liens internes : navigation sans rechargement", () => {
    expect(isInternalHref("/reserver/a?date=2027-08-03")).toBe(true);
    expect(isInternalHref("//evil.test")).toBe(false);
    expect(isInternalHref("https://x.test")).toBe(false);
  });
});

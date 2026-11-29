import { describe, expect, it } from "vitest";
import {
  DEFAULT_AGENT, bookingUrl, cswExpiry, effectiveMode, escalationKeyword, estimateCost, extractAmounts, extractDates, factsFrom, inQuietHours, isBusinessOpen,
  isCswOpen, newVisitorId, nextSendTime, normalizePhone, parseAgentSettings, parseAmount, parseQuietHours, parseRef, signVisitor, validateReply, verifyVisitor,
  waRecipient,
} from "../src/chat/chat.core";
import { guessIntent, guessLang } from "../src/chat/agent.prompt";
import { historyMessages } from "../src/chat/agent.service";
import { agentBlocked, publicMessage } from "../src/chat/chat.service";
import { parseSetting } from "../src/chat/chat.controller";

describe("identité : numéros marocains et BSUID", () => {
  it("normalise les formats marocains en E.164", () => {
    expect(normalizePhone("06 12 34 56 78")).toBe("+212612345678");
    expect(normalizePhone("0712345678")).toBe("+212712345678");
    expect(normalizePhone("0522-12-34-56")).toBe("+212522123456");
    expect(normalizePhone("612345678")).toBe("+212612345678");
    expect(normalizePhone("212612345678")).toBe("+212612345678");
    expect(normalizePhone("+212 6 12 34 56 78")).toBe("+212612345678");
    expect(normalizePhone("00212612345678")).toBe("+212612345678");
    expect(normalizePhone("+2120612345678")).toBe("+212612345678");
    expect(normalizePhone("٠٦١٢٣٤٥٦٧٨")).toBe("+212612345678");
  });
  it("garde les numéros étrangers avec indicatif, refuse le reste", () => {
    expect(normalizePhone("+33 6 12 34 56 78")).toBe("+33612345678");
    expect(normalizePhone("0033612345678")).toBe("+33612345678");
    expect(normalizePhone("12345")).toBeNull();
    expect(normalizePhone("0812345678")).toBeNull();
    expect(normalizePhone("")).toBeNull();
    expect(normalizePhone("+212 9")).toBeNull();
  });
  it("destinataire d'un envoi : numéro (to) d'abord, sinon BSUID (recipient)", () => {
    expect(waRecipient({ phone_e164: "+212612345678", bsuid: "MA.123" })).toEqual({ to: "212612345678" });
    expect(waRecipient({ phone_e164: null, bsuid: "MA.123" })).toEqual({ recipient: "MA.123" });
    expect(waRecipient({ phone_e164: null, bsuid: null })).toBeNull();
  });
});

describe("fenêtre de 24 h", () => {
  it("ouverte moins de 24 h après le dernier message du client, toujours ouverte sur le site", () => {
    const now = new Date("2026-11-16T10:00:00Z");
    expect(isCswOpen({ channel: "whatsapp", csw_expires_at: cswExpiry(new Date("2026-11-15T10:30:00Z")) }, now)).toBe(true);
    expect(isCswOpen({ channel: "whatsapp", csw_expires_at: cswExpiry(new Date("2026-11-15T09:59:00Z")) }, now)).toBe(false);
    expect(isCswOpen({ channel: "whatsapp", csw_expires_at: null }, now)).toBe(false);
    expect(isCswOpen({ channel: "web", csw_expires_at: null }, now)).toBe(true);
  });
});

describe("réglages de l'agent", () => {
  it("valeurs par défaut prudentes : agent coupé, WhatsApp en suggestion, site off", () => {
    const s = parseAgentSettings(undefined);
    expect(s.enabled).toBe(false);
    expect(s.web.mode).toBe("off");
    expect(s.whatsapp.intents.pricing).toBe("suggestion");
    expect(s.whatsapp.intents.complaint).toBe("off");
    expect(s.thresholds.omraAlwaysHuman).toBe(true);
  });
  it("valide ce que renvoie le dashboard (bornes, valeurs inconnues ignorées, Omra et transfert non désactivables)", () => {
    const s = parseAgentSettings({
      enabled: true, web: { mode: "auto" }, whatsapp: { intents: { pricing: "auto", info: "nope" } }, thresholds: { maxAmount: -5, maxPax: 999, omraAlwaysHuman: false },
      tools: { quote_price: false, handoff_to_human: false }, persona: { name: "", languages: ["fr", "xx"] }, rateCapPerHour: 0,
      hours: { week: { "1": [{ from: "10:00", to: "09:00" }, { from: "09:00", to: "18:00" }] } },
    });
    expect(s.web.mode).toBe("auto");
    expect(s.whatsapp.intents.pricing).toBe("auto");
    expect(s.whatsapp.intents.info).toBe("suggestion");
    expect(s.thresholds).toEqual({ maxAmount: 0, maxPax: 200, omraAlwaysHuman: true });
    expect(s.tools.quote_price).toBe(false);
    expect(s.tools.handoff_to_human).toBe(true);
    expect(s.persona.name).toBe("Assistant Asfari");
    expect(s.persona.languages).toEqual(["fr"]);
    expect(s.rateCapPerHour).toBe(1);
    expect(s.hours.week["1"]).toEqual([{ from: "09:00", to: "18:00" }]);
  });
  it("WhatsApp : « auto » ramené à « suggestion » (envoi autonome hors périmètre) ; le site peut être en auto", () => {
    const s = parseAgentSettings({ enabled: true, web: { mode: "auto" }, whatsapp: { intents: { pricing: "auto", complaint: "off" } } });
    expect(effectiveMode(s, "whatsapp", "pricing")).toBe("suggestion");
    expect(effectiveMode(s, "whatsapp", "complaint")).toBe("off");
    expect(effectiveMode(s, "web", "pricing")).toBe("auto");
    expect(effectiveMode({ ...s, enabled: false }, "web", "pricing")).toBe("off");
  });
  it("interrupteurs : général, conversation, pause humaine, contact bloqué", () => {
    const s = parseAgentSettings({ enabled: true, web: { mode: "suggestion" } });
    const conv = { channel: "whatsapp", owner: "agent", agent_disabled: false, agent_paused_until: null, status: "open" } as never;
    const now = new Date("2026-11-16T10:00:00Z");
    expect(agentBlocked(s, conv, null, now)).toBeNull();
    expect(agentBlocked({ ...s, enabled: false }, conv, null, now)).toMatch(/désactivé/);
    expect(agentBlocked(s, { ...(conv as object), agent_disabled: true } as never, null, now)).toMatch(/coupé/);
    expect(agentBlocked(s, { ...(conv as object), agent_paused_until: new Date("2026-11-16T11:00:00Z") } as never, null, now)).toMatch(/pause/);
    expect(agentBlocked(s, { ...(conv as object), owner: "human" } as never, null, now)).toMatch(/conseiller/);
    expect(agentBlocked(s, conv, { blocked: true } as never, now)).toMatch(/bloqué/);
    expect(agentBlocked({ ...s, web: { mode: "off" } }, { ...(conv as object), channel: "web" } as never, null, now)).toMatch(/site/);
  });
  it("parseSetting refuse rien mais nettoie chaque réglage", () => {
    expect(parseSetting("connection", { phoneNumberId: "12 34ab", wabaId: "99", enabled: "yes" })).toMatchObject({ phoneNumberId: "1234", wabaId: "99", enabled: false });
    expect(parseSetting("quiet_hours", { enabled: true, from: "25:00" })).toMatchObject({ from: "21:30" });
  });
});

describe("horaires et heures calmes (heure du Maroc)", () => {
  it("ouvert en semaine 9 h – 19 h, fermé le dimanche ; horaires du Ramadan", () => {
    const h = DEFAULT_AGENT.hours;
    // Lundi 16/11/2026 11:00 au Maroc (UTC+1).
    expect(isBusinessOpen(h, new Date("2026-11-16T10:00:00Z"))).toBe(true);
    expect(isBusinessOpen(h, new Date("2026-11-16T19:30:00Z"))).toBe(false);
    expect(isBusinessOpen(h, new Date("2026-11-15T10:00:00Z"))).toBe(false); // dimanche
    const ram = { ...h, ramadan: { enabled: true, from: "2026-11-16", to: "2026-11-20", slots: [{ from: "10:00", to: "16:00" }] } };
    expect(isBusinessOpen(ram, new Date("2026-11-16T16:00:00Z"))).toBe(false); // 17:00
    expect(isBusinessOpen(ram, new Date("2026-11-16T12:00:00Z"))).toBe(true);
  });
  it("heures calmes qui passent minuit : envoi repoussé à la fin", () => {
    const q = parseQuietHours({ enabled: true, from: "21:30", to: "08:30" });
    const late = new Date("2026-11-16T22:00:00Z"); // 23:00 au Maroc
    expect(inQuietHours(q, late)).toBe(true);
    expect(inQuietHours(q, new Date("2026-11-16T10:00:00Z"))).toBe(false);
    const next = nextSendTime(q, late);
    expect(next.toISOString()).toBe("2026-11-17T07:30:00.000Z"); // 08:30 au Maroc
    expect(nextSendTime(q, new Date("2026-11-16T10:00:00Z")).toISOString()).toBe("2026-11-16T10:00:00.000Z");
    expect(inQuietHours({ ...q, enabled: false }, late)).toBe(false);
  });
});

describe("validateur des réponses de l'agent", () => {
  const facts = factsFrom([{ total_dh: 20000, per_person_dh: 10000, departure: { from: "12/03", start: "2027-03-12" } }, { url: "https://www.followmetravel.ma/reserver/pkg1?conv=c1" }]);
  const opts = { maxAmount: 50_000, maxPax: 8, omraAlwaysHuman: true };

  it("lit montants et dates en français, arabe, darija", () => {
    expect(parseAmount("12 500,50")).toBe(12500.5);
    expect(parseAmount("12.500")).toBe(12500);
    expect(extractAmounts("Total : 20 000 DH, soit 10000 dhs par personne")).toEqual([20000, 10000]);
    expect(extractAmounts("الثمن ٢٠٠٠٠ درهم")).toEqual([20000]);
    expect(extractAmounts("MAD 1 500")).toEqual([1500]);
    expect(extractAmounts("2 personnes, 7 nuits")).toEqual([]);
    expect(extractDates("Départ le 12/03, retour 2027-03-19, ou le 1er avril")).toEqual(["19/03", "12/03", "01/04"]);
    expect(extractDates("1,5 étoile")).toEqual([]);
  });
  it("accepte une réponse dont prix, dates et liens viennent des outils", () => {
    const r = validateReply("Pour 2 personnes le 12 mars : 20 000 DH (10 000 DH par personne). Réservez ici : https://www.followmetravel.ma/reserver/pkg1?conv=c1", facts, opts);
    expect(r.ok).toBe(true);
  });
  it("rejette un prix, une date ou un lien inventés", () => {
    const r = validateReply("C'est 18 500 DH, départ le 20/04 : https://example.com/offre", facts, opts);
    expect(r.ok).toBe(false);
    expect(r.issues.map((i) => i.code).sort()).toEqual(["amount_not_in_tools", "date_not_in_tools", "url_not_in_tools"]);
  });
  it("rejette remises, confirmations de paiement / d'annulation, demande de passeport", () => {
    expect(validateReply("Je vous fais une remise de 10 %", facts, opts).issues.map((i) => i.code)).toContain("discount");
    expect(validateReply("Votre paiement bien reçu, merci !", facts, opts).issues.map((i) => i.code)).toContain("payment_confirmation");
    expect(validateReply("Votre réservation est annulée.", facts, opts).issues.map((i) => i.code)).toContain("cancellation");
    expect(validateReply("Envoyez-moi le numéro de votre passeport", facts, opts).issues.map((i) => i.code)).toContain("passport_request");
    expect(validateReply("تم الدفع بنجاح", facts, opts).issues.map((i) => i.code)).toContain("payment_confirmation");
  });
  it("seuils : montant, voyageurs ; Omra toujours validée par un humain", () => {
    expect(validateReply("Total 20 000 DH", facts, { ...opts, maxAmount: 15_000 }).issues.map((i) => i.code)).toContain("amount_threshold");
    expect(validateReply("Avec plaisir", facts, { ...opts, pax: 12 }).issues.map((i) => i.code)).toContain("pax_threshold");
    expect(validateReply("Omra : 20 000 DH", facts, { ...opts, intent: "omra" }).issues.map((i) => i.code)).toContain("omra");
    expect(validateReply("", facts, opts).issues.map((i) => i.code)).toContain("empty");
  });
  it("mots-clés d'escalade", () => {
    expect(escalationKeyword("Je veux déposer une RÉCLAMATION", ["réclamation"])).toBe("réclamation");
    expect(escalationKeyword("Bonjour", ["réclamation"])).toBeNull();
  });
});

describe("divers", () => {
  it("code [ref:…] du bouton WhatsApp", () => {
    expect(parseRef("Bonjour, je suis intéressé par « Bali ». [ref:AB12CD]")).toBe("AB12CD");
    expect(parseRef("Bonjour")).toBeNull();
  });
  it("lien de réservation pré-rempli, attribué à la conversation", () => {
    const u = new URL(bookingUrl("https://www.followmetravel.ma/", { packageId: "pkg1", channel: "web", conversationId: "c1", adults: 2, departureIndex: 0 }));
    expect(u.pathname).toBe("/reserver/pkg1");
    expect(Object.fromEntries(u.searchParams)).toEqual({ adults: "2", depart: "0", conv: "c1", utm_source: "chat", utm_medium: "assistant", utm_campaign: "conversation" });
  });
  it("jeton du visiteur signé (falsification refusée)", () => {
    const key = Buffer.alloc(32, 7);
    const id = newVisitorId();
    const token = signVisitor(key, id);
    expect(verifyVisitor(key, token)).toBe(id);
    expect(verifyVisitor(Buffer.alloc(32, 8), token)).toBeNull();
    expect(verifyVisitor(key, token.replace(id, newVisitorId()))).toBeNull();
    expect(verifyVisitor(key, "n'importe quoi")).toBeNull();
  });
  it("coût estimé d'un tour", () => {
    expect(estimateCost("deepseek-chat", 1_000_000, 0)).toBe(0.27);
    expect(estimateCost("inconnu-x", 10, 10)).toBeNull();
  });
  it("langue et intention devinées", () => {
    expect(guessLang("السلام عليكم")).toBe("ar");
    expect(guessLang("salam, bghit n3ref chhal")).toBe("darija");
    expect(guessLang("Bonjour")).toBe("fr");
    expect(guessIntent("Combien pour l'Omra ?")).toBe("omra");
    expect(guessIntent("quel est le prix ?")).toBe("pricing");
  });
  it("fil → messages du modèle (notes exclues, transcription des notes vocales)", () => {
    const h = historyMessages([
      { direction: "in", body: "", transcript: "bonjour je veux partir à Istanbul", type: "audio", origin: "contact" },
      { direction: "note", body: "client VIP", transcript: null, type: "text", origin: "human_dashboard" },
      { direction: "out", body: "Avec plaisir", transcript: null, type: "text", origin: "agent" },
    ]);
    expect(h).toEqual([{ role: "user", content: "bonjour je veux partir à Istanbul" }, { role: "assistant", content: "Avec plaisir" }]);
  });
  it("vue publique d'un message du site : pas d'auteur interne complet", () => {
    const m = publicMessage({ id: "m1", direction: "out", origin: "human_dashboard", author_name: "Nadia Benali", body: "Bonjour", created_at: new Date("2026-11-16T10:00:00Z") } as never);
    expect(m).toEqual({ id: "m1", from: "human", text: "Bonjour", at: "2026-11-16T10:00:00.000Z", author: "Nadia" });
  });
});

describe("webhook signé : sans en-tête X-Fmt-Client ; motifs de transfert regroupés", () => {
  it("requireClientHeader laisse passer POST /v1/whatsapp/webhook seulement", async () => {
    const { requireClientHeader } = await import("../src/auth/session.middleware");
    const run = (method: string, url: string) => {
      let passed = false;
      let status = 0;
      const res = { status: (s: number) => ((status = s), { json: () => {} }) };
      requireClientHeader({ method, originalUrl: url, url, get: () => undefined } as never, res as never, () => (passed = true));
      return passed ? 200 : status;
    };
    expect(run("POST", "/v1/whatsapp/webhook")).toBe(200);
    expect(run("POST", "/v1/whatsapp/webhook?x=1")).toBe(200);
    expect(run("POST", "/v1/whatsapp/abandon-followup")).toBe(403);
    expect(run("POST", "/v1/chat/messages")).toBe(403);
  });
  it("catégories stables des motifs", async () => {
    const { handoffCategory } = await import("../src/chat/chat.stats");
    expect(handoffCategory("mot-clé « plainte »")).toBe("Mot-clé d'escalade");
    expect(handoffCategory("intention « omra » réservée aux conseillers")).toBe("Intention réservée aux conseillers");
    expect(handoffCategory("réponse refusée par le validateur : montant 15000 absent")).toBe("Réponse refusée par le validateur");
    expect(handoffCategory("demande de remise")).toBe("Demande de remise");
  });
});

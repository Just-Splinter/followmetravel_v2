import { describe, expect, it } from "vitest";
import { clampGuardrails, insertVariable, localTextVars, previewLocalText, sinceLabel, whatsappSetup, windowState, wwebView } from "./whatsapp";

const VARS = [
  { key: "client_first_name", label: "Prénom du client", example: "Sara" },
  { key: "reservation_ref", label: "Référence du dossier", example: "FMT-1" },
];

describe("WhatsApp Web : état de la connexion", () => {
  const now = Date.parse("2026-11-19T10:00:00Z");
  it("non installé, injoignable, QR code valable ou expiré, connecté, numéro restreint", () => {
    expect(wwebView(null).title).toMatch(/Lecture/);
    expect(wwebView({ configured: false })).toMatchObject({ tone: "warn", canRestart: false });
    expect(wwebView({ configured: true, worker: null, workerError: "délai dépassé" })).toMatchObject({ tone: "danger", text: "délai dépassé", canRestart: true });
    const qr = { dataUrl: "data:image/png;base64,AAA", expiresAt: "2026-11-19T10:00:15Z" };
    const scan = wwebView({ configured: true, worker: { state: "qr", phase: "waiting_scan", qr } }, now);
    expect(scan.qr).toBe(qr);
    expect(scan.text).toMatch(/Appareils connectés › Connecter un appareil/);
    expect(wwebView({ configured: true, worker: { state: "qr", qr } }, now + 60_000).qr).toBeNull();
    expect(wwebView({ configured: true, worker: { state: "ready", me: { number: "212664586425", pushname: "Follow Me Travel" } } })).toMatchObject({ tone: "ok", text: "Numéro connecté : Follow Me Travel · +212664586425.", canLogout: true });
    expect(wwebView({ configured: true, worker: { state: "disconnected", phase: "banned", lastError: "restreint" } })).toMatchObject({ tone: "danger", title: "Numéro restreint par WhatsApp", canLogout: false });
    expect(sinceLabel("2026-11-19T09:57:00Z", now)).toBe("il y a 3 min");
    expect(sinceLabel(null, now)).toBe("—");
  });
});

describe("WhatsApp Web : garde-fous et textes", () => {
  it("garde-fous ramenés dans leurs bornes (max ≥ min, 24 h ≥ heure)", () => {
    const g = clampGuardrails({ minDelaySeconds: 2, maxDelaySeconds: 1, maxPerHour: 500, maxPerDay: 10, failureThreshold: "x" }, { maxPerHour: [1, 60] });
    expect(g).toMatchObject({ minDelaySeconds: 5, maxDelaySeconds: 5, maxPerHour: 60, maxPerDay: 60, failureThreshold: 2, allowMarketing: false, strictKnownContacts: false });
  });
  it("variables utilisées / inconnues, aperçu, insertion au curseur", () => {
    expect(localTextVars("Bonjour {{client_first_name}} {{ inconnue }}", VARS)).toEqual({ used: ["client_first_name", "inconnue"], unknown: ["inconnue"] });
    expect(previewLocalText("Bonjour {{client_first_name}}, dossier {{reservation_ref}} {{x}}", VARS)).toBe("Bonjour Sara, dossier FMT-1 {{x}}");
    expect(insertVariable("Bonjour !", "client_first_name", 8, 8)).toEqual({ text: "Bonjour {{client_first_name}}!", caret: 29 });
    expect(insertVariable("A", "x").text).toBe("A{{x}}");
  });
});

describe("WhatsApp Web : inbox et mise en route", () => {
  it("pas de fenêtre de 24 h : réponse libre si le client a écrit", () => {
    expect(windowState({ channel: "whatsapp", provider: "wweb", freeReply: true })).toMatchObject({ open: true, wweb: true });
    expect(windowState({ channel: "whatsapp", provider: "wweb", freeReply: false })).toMatchObject({ open: false, label: expect.stringContaining("jamais écrit") });
    // Kapso : inchangé.
    expect(windowState({ channel: "whatsapp", cswExpiresAt: null }).open).toBe(false);
  });
  it("étapes propres à WhatsApp Web (pas de Meta ni de Kapso)", () => {
    const steps = whatsappSetup({ overview: { connection: { wwebConfigured: true, wwebState: "ready", enabled: false }, settings: { connection: { provider: "wweb" }, triggers: {} }, templates: [] } });
    expect(steps.map((s) => s.key).slice(0, 4)).toEqual(["wweb-server", "wweb-scan", "enabled", "triggers"]);
    expect(steps.find((s) => s.key === "wweb-scan").state).toBe("done");
    expect(steps.some((s) => s.key === "kapso" || s.key === "meta")).toBe(false);
    const kapso = whatsappSetup({ overview: { connection: {}, settings: { triggers: {} }, templates: [] } });
    expect(kapso[0].key).toBe("meta");
  });
});

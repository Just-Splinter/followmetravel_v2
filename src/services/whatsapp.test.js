import { describe, expect, it } from "vitest";
import {
  PROPOSED_TEMPLATES, decisionMeta, formatDuration, mappingComplete, mappingPayload, mappingRows, previewBody, setupProgress,
  slotLabel, suggestMapping, triggersUsing, whatsappSetup, windowState,
} from "./whatsapp";

const SLOTS = [
  { component: "body", key: "1" },
  { component: "body", key: "2" },
  { component: "button", key: "1", index: 0, subType: "url" },
];

describe("fenêtre de 24 h", () => {
  const now = Date.parse("2026-11-16T10:00:00Z");
  it("chat du site : toujours ouverte", () => {
    expect(windowState({ channel: "web" }, now).open).toBe(true);
  });
  it("WhatsApp : temps restant, puis fermée", () => {
    const w = windowState({ channel: "whatsapp", cswExpiresAt: "2026-11-16T12:05:00Z" }, now);
    expect(w).toMatchObject({ open: true, minutes: 125 });
    expect(w.label).toContain("2 h 05");
    expect(windowState({ channel: "whatsapp", cswExpiresAt: "2026-11-16T09:00:00Z" }, now).open).toBe(false);
    expect(windowState({ channel: "whatsapp", cswExpiresAt: null }, now).label).toMatch(/modèle obligatoire/);
  });
});

describe("formats", () => {
  it("durées", () => {
    expect(formatDuration(null)).toBe("—");
    expect(formatDuration(42)).toBe("42 s");
    expect(formatDuration(600)).toBe("10 min");
    expect(formatDuration(7500)).toBe("2 h 05");
    expect(formatDuration(5 * 86400)).toBe("5 j");
  });
  it("décisions", () => {
    expect(decisionMeta("blocked")).toMatchObject({ cls: "danger" });
    expect(decisionMeta("inconnue").label).toBe("inconnue");
  });
});

describe("variables des modèles", () => {
  it("lignes, sources enregistrées, corps du PUT", () => {
    const rows = mappingRows(SLOTS, [{ component: "body", key: "2", source: "reservation_ref" }]);
    expect(rows.map((r) => r.source)).toEqual(["", "reservation_ref", ""]);
    expect(rows[2]).toMatchObject({ component: "button", index: 0 });
    expect(mappingPayload(rows)).toEqual([{ component: "body", key: "2", source: "reservation_ref" }]);
    expect(mappingComplete(SLOTS, mappingPayload(rows))).toBe(false);
    expect(slotLabel(SLOTS[2])).toBe("Bouton 1 {{1}}");
  });
  it("correspondance proposée d'après le texte du déclencheur", () => {
    const rows = suggestMapping(SLOTS, "reservation_created");
    expect(rows.slice(0, 2).map((r) => r.source)).toEqual(["client_first_name", "reservation_ref"]);
    expect(rows[2].source).toBe("");
    expect(suggestMapping(SLOTS, "inconnu")).toBeNull();
  });
  it("aperçu avec exemples", () => {
    const rows = [{ component: "body", key: "1", source: "client_first_name" }];
    expect(previewBody("Bonjour {{1}}, dossier {{2}}", rows, [{ key: "client_first_name", example: "Sara" }])).toBe("Bonjour [Sara], dossier {{2}}");
  });
  it("textes proposés : autant de variables que de {{n}}, en FR et AR", () => {
    for (const p of Object.values(PROPOSED_TEMPLATES)) {
      for (const text of [p.fr, p.ar]) {
        const n = new Set([...text.matchAll(/\{\{(\d+)\}\}/g)].map((m) => m[1])).size;
        expect(n).toBe(p.vars.length);
      }
    }
  });
  it("déclencheurs qui utilisent un modèle", () => {
    expect(triggersUsing({ a: { template: "x" }, b: { template: "y" }, c: { template: "x" } }, "x")).toEqual(["a", "c"]);
  });
});

describe("mise en route", () => {
  it("rien de configuré : tout à faire, envois bloqués", () => {
    const steps = whatsappSetup({ overview: { connection: { apiKeyConfigured: false }, settings: {}, templates: [], knowledge: [] } });
    expect(steps.find((s) => s.key === "kapso").state).toBe("todo");
    expect(steps.find((s) => s.key === "enabled").state).toBe("blocked");
    expect(setupProgress(steps).finished).toBe(false);
  });
  it("déclencheur prêt seulement avec un modèle approuvé et toutes ses variables", () => {
    const tpl = { name: "fmt_x", language: "fr", status: "APPROVED", slots: [{ component: "body", key: "1" }], mapping: [{ component: "body", key: "1", source: "client_first_name" }] };
    const overview = {
      connection: { apiKeyConfigured: true, phoneNumberId: "1", wabaId: "2", displayPhone: "+212", enabled: true, webhookSecretConfigured: true, lastWebhookAt: "2026-11-16T10:00:00Z" },
      settings: { triggers: { reservation_confirmed: { enabled: true, template: "fmt_x", language: "fr" } }, agent: { enabled: true }, webchat: { enabled: false } },
      templates: [tpl],
      knowledge: Array.from({ length: 5 }, () => ({ validated: true })),
    };
    const steps = whatsappSetup({ overview, aiConfigured: true, metaVerified: true });
    expect(steps.filter((s) => s.state !== "done").map((s) => s.key)).toEqual(["webchat"]);
    expect(setupProgress(steps).finished).toBe(true);
    const missing = whatsappSetup({ overview: { ...overview, templates: [{ ...tpl, mapping: [] }] }, aiConfigured: true, metaVerified: true });
    expect(missing.find((s) => s.key === "triggers").state).toBe("todo");
  });
});

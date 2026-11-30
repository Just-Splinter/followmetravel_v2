import { describe, expect, it, vi } from "vitest";
import { DEFAULT_AGENCY } from "../src/agency/agency";
import { DEFAULT_TEMPLATES, defaultTemplateDocument, defaultTemplateId, templateVariables } from "../src/mail/default-templates";
import { EmailsService } from "../src/mail/emails.service";
import { EMAIL_TRIGGERS, triggerConfig } from "../src/mail/templates";

const reservation = { $id: "r1", $createdAt: "2026-11-19T10:00:00.000Z", ref: "FMT-1", userName: "Sara Bennani", userEmail: "sara@example.ma", packageTitle: "Istanbul", status: "pending", totalEstimate: 9000 };

function setup(o: { settings?: Record<string, unknown> | null; send?: () => Promise<unknown>; template?: Record<string, unknown> | null } = {}) {
  const db = { query: vi.fn(async () => ({ rows: o.settings ? [{ data: { data: JSON.stringify({ kind: "email-settings", ...o.settings }) } }] : [] })) };
  const docs = { findRow: vi.fn(async (collection: string) => {
    if (collection === "email_templates" && o.template) return { data: o.template };
    throw new Error("introuvable");
  }) };
  const mailer = { configured: true, senderAddress: "noreply@followmetravel.ma", layout: async (html: string) => html, send: vi.fn(async (_mail: Record<string, any>) => (o.send ? o.send() : { messageId: "<m1@fmt>" })) };
  const agency = { get: vi.fn(async () => ({ ...DEFAULT_AGENCY })) };
  const pdf = { render: vi.fn(async (type: string) => ({ filename: `${type}.pdf`, buffer: Buffer.from("pdf") })) };
  const audit = { record: vi.fn(async (_entry: Record<string, any>) => undefined) };
  const inbox = { record: vi.fn(async (_m: Record<string, any>) => undefined) };
  const svc = new EmailsService(db as never, docs as never, mailer as never, agency as never, pdf as never, audit as never, inbox as never);
  return { svc, mailer, inbox, audit, pdf };
}

describe("traçabilité des emails au client", () => {
  it("déclencheur du parcours sans réglage : modèle par défaut, PDF joints, copie écrite APRÈS l'envoi avec l'identifiant du message", async () => {
    const { svc, mailer, inbox, audit } = setup();
    const out = await svc.sendForReservation("offer_sent", reservation, { offer_accept_by: "mardi 17 novembre 2026 à 10 h 30" });
    expect(out).toMatchObject({ sent: true, attachments: 2, messageId: "<m1@fmt>" });
    const mail = mailer.send.mock.calls[0][0];
    expect(mail.to).toEqual(["sara@example.ma"]);
    expect(mail.subject).toContain("mardi 17 novembre 2026 à 10 h 30");
    expect(mail.attachments).toHaveLength(2);
    expect(inbox.record).toHaveBeenCalledWith(expect.objectContaining({ kind: "offer_sent", reservationId: "r1", status: "sent", messageId: "<m1@fmt>", error: null, attachments: ["reservation", "cgv"] }));
    expect(inbox.record.mock.invocationCallOrder[0]).toBeGreaterThan(mailer.send.mock.invocationCallOrder[0]);
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({ action: "email", documentId: "r1", changes: { messageId: "<m1@fmt>" } }));
  });

  it("échec SMTP : tracé « échec » avec l'erreur, puis relancé", async () => {
    const { svc, inbox, audit } = setup({ send: async () => { throw new Error("connexion refusée"); } });
    await expect(svc.sendForReservation("prereservation_received", reservation)).rejects.toThrow("connexion refusée");
    expect(inbox.record).toHaveBeenCalledWith(expect.objectContaining({ status: "failed", error: "connexion refusée", messageId: null }));
    expect(audit.record.mock.calls[0][0].message).toContain("échec : connexion refusée");
  });

  it("alerte équipe : adresse de l'agence à défaut de destinataires, aucune copie chez le client", async () => {
    const { svc, mailer, inbox } = setup();
    await svc.sendForReservation("prereservation_admin", reservation);
    expect(mailer.send.mock.calls[0][0].to).toEqual([DEFAULT_AGENCY.email]);
    expect(inbox.record).not.toHaveBeenCalled();
  });

  it("modèle du dashboard prioritaire sur le texte par défaut", async () => {
    const { svc, mailer } = setup({ template: { subject: "Sujet perso {{reservation_ref}}", html: "<p>x</p>" } });
    await svc.sendForReservation("offer_accepted", reservation);
    expect(mailer.send.mock.calls[0][0].subject).toBe("Sujet perso FMT-1");
  });

  it("réglage du dashboard respecté : déclencheur désactivé → rien ne part", async () => {
    const { svc, mailer } = setup({ settings: { triggers: { offer_sent: { enabled: false, templateId: "" } } } });
    expect(await svc.sendForReservation("offer_sent", reservation)).toEqual({ sent: false, reason: "trigger_disabled" });
    expect(mailer.send).not.toHaveBeenCalled();
  });
});

describe("modèles par défaut du parcours", () => {
  it("chaque déclencheur du §8 a un modèle par défaut actif d'office sur un dossier du parcours", () => {
    const keys = ["prereservation_received", "prereservation_admin", "offer_sent", "offer_reminder", "offer_accepted", "payment_reminder_deadline", "payment_proof_received", "payment_proof_rejected", "prereservation_expired", "prereservation_declined", "reservation_confirmed", "documents_request", "documents_reminder", "review_overdue", "payment_reminder"];
    const dossier = { bookingFlow: "prereservation" };
    for (const k of keys) {
      expect(EMAIL_TRIGGERS[k], k).toBeDefined();
      expect(DEFAULT_TEMPLATES[k], k).toBeDefined();
      expect(triggerConfig(null, k, dossier)).toEqual({ enabled: true, templateId: defaultTemplateId(k) });
    }
  });
  it("confirmation et relance de solde : rien par défaut pour un ancien dossier (pas d'envoi surprise à la mise en production)", () => {
    const legacy = { status: "confirmed" };
    expect(triggerConfig(null, "reservation_confirmed", legacy)).toEqual({ enabled: false, templateId: "" });
    expect(triggerConfig(null, "payment_reminder", legacy)).toEqual({ enabled: false, templateId: "" });
    expect(triggerConfig(null, "payment_reminder", null)).toEqual({ enabled: false, templateId: "" });
    // Les nouveaux déclencheurs n'existent que pour le parcours : actifs quel que soit le dossier.
    expect(triggerConfig(null, "offer_sent", legacy)).toEqual({ enabled: true, templateId: defaultTemplateId("offer_sent") });
    // Réglé dans le dashboard : le réglage l'emporte.
    const settings = { triggers: { payment_reminder: { enabled: true, templateId: "tpl-x" } } } as never;
    expect(triggerConfig(settings, "payment_reminder", legacy)).toEqual({ enabled: true, templateId: "tpl-x" });
  });
  it("les anciens déclencheurs sans modèle par défaut restent désactivés tant qu'ils ne sont pas réglés", () => {
    expect(triggerConfig(null, "reservation_created_client")).toEqual({ enabled: false, templateId: "" });
  });
  it("document du dashboard : variables listées, signature de l'agence", () => {
    const doc = defaultTemplateDocument("offer_sent", "Follow Me Travel");
    expect(JSON.parse(doc.variables).map((v: { key: string }) => v.key)).toEqual(expect.arrayContaining(["offer_accept_by", "dossier_url", "agency_name"]));
    for (const k of Object.keys(DEFAULT_TEMPLATES)) expect(templateVariables(DEFAULT_TEMPLATES[k])).toContain("agency_name");
  });
});

import { describe, expect, it, vi } from "vitest";
import { documentCounts, documentList } from "../src/mobile/documents.core";
import { consentsView } from "../src/mobile/clients.service";
import { WhatsappService } from "../src/whatsapp/whatsapp.service";
import { EmailsService } from "../src/mail/emails.service";
import { parseJSON } from "../src/reservations/pricing";
import { ADMIN, AGENT, COMPTA, auditText, errOf, inDays, reservation, sejourPackage, setup } from "./mobile.helpers";

function seed() {
  const env = setup();
  sejourPackage(env.repo, "pkg1", { start: inDays(40) });
  reservation(env.repo, "r1", { total: 10000 });
  return env;
}

describe("passeports (M5, U-PASS-02)", () => {
  it("affichage en clair : gérant et conseiller seulement, chaque affichage journalisé (passport_viewed)", async () => {
    const env = seed();
    const shown = await env.travelers.reveal("r1", "0", AGENT);
    expect(shown).toEqual({ travelerId: "0", fullName: "Sara Bennani", passportNumber: "VX1234542", passportExpiry: "2031-03-01" });
    expect(env.audit.record).toHaveBeenCalledWith(expect.objectContaining({ caller: AGENT, collection: "reservations", documentId: "r1", action: "passport_viewed", message: "Passeport de Sara Bennani affiché en clair (dossier FMT-R1)" }));
    expect((await errOf(env.travelers.reveal("r1", "0", COMPTA))).status).toBe(403);
    expect((await errOf(env.travelers.reveal("r1", "9", ADMIN))).status).toBe(404);
  });

  it("mise à jour d'un voyageur : numéro normalisé, validité contrôlée, jamais le numéro dans le journal", async () => {
    const env = seed();
    const t = await env.travelers.updateTraveler("r1", "1", AGENT, { passportNumber: "ab 98 76 54", passportExpiry: "2032-01-01", phone: "0611223344" });
    expect(t.passport).toEqual({ masked: "AB••••54", expiry: "2032-01-01", valid: true, reason: null });
    const people = parseJSON<Record<string, unknown>[]>(env.repo.col("reservations").get("r1")!.data.participants, []);
    expect(people[1]).toMatchObject({ fullName: "Omar Bennani", passportNumber: "AB987654", phone: "+212611223344" });
    expect(auditText(env)).not.toContain("AB987654");
    expect(auditText(env)).toContain("numéro de passeport");
    // Passeport qui expire avant retour + 6 mois : refusé avec le motif.
    expect(await errOf(env.travelers.updateTraveler("r1", "1", AGENT, { passportExpiry: inDays(60) }))).toMatchObject({ status: 400, body: { type: "passport_expiry" } });
    expect((await errOf(env.travelers.updateTraveler("r1", "1", AGENT, { birthDate: "12/03/1990" }))).status).toBe(400);
  });

  it("lien sécurisé vers l'espace client : partage, email ; WhatsApp indisponible sans module", async () => {
    const env = seed();
    expect(await env.travelers.requestLink("r1", "1", AGENT, {})).toEqual({ url: "https://www.followmetravel.ma/profil#reservations", channel: null, sent: false });
    const mail = await env.travelers.requestLink("r1", "1", AGENT, { channel: "email" });
    expect(mail.sent).toBe(true);
    expect(env.emails.sendToClient).toHaveBeenCalledWith(expect.objectContaining({ to: "sara@example.com", link: { url: mail.url, label: "Compléter mon dossier" } }));
    expect((await errOf(env.travelers.requestLink("r1", "1", AGENT, { channel: "whatsapp" }))).status).toBe(400);
  });

  it("relance de validation : email (fiche + facture + CGV) ; déjà validée → 409", async () => {
    const env = seed();
    expect(await env.travelers.remindValidation("r1", AGENT, { channel: "email" })).toMatchObject({ channel: "email", sent: true });
    expect(env.emails.sendReservationDocuments).toHaveBeenCalledWith("r1", AGENT);
    reservation(env.repo, "r2", { clientValidatedAt: "2026-11-10T10:00:00Z" });
    expect((await errOf(env.travelers.remindValidation("r2", AGENT, {}))).body.type).toBe("already_validated");
  });
});

describe("documents (U-DOC-01)", () => {
  it("statut attendu / reçu / envoyé par famille", () => {
    const data = {
      status: "confirmed",
      documentsSentAt: "2026-11-10T10:00:00Z",
      participants: JSON.stringify([{ fullName: "A", passportNumber: "X1", passportExpiry: "2030-01-01" }, { fullName: "B" }]),
      payments: JSON.stringify([{ id: "p1", amount: 100, method: "transfer", date: "2026-11-01" }, { id: "p2", amount: 50, method: "cash", date: "2026-11-02" }]),
      hotels: JSON.stringify([{ name: "Hôtel Bosphore" }]),
      attachments: [{ key: "passport:1", fileId: "f-pass", at: "2026-11-12T00:00:00Z" }, { key: "insurance", fileId: "f-ins", at: "2026-11-12T00:00:00Z" }],
    };
    const list = documentList(data);
    const by = (k: string) => list.find((d) => d.key === k)!;
    expect(by("reservation")).toMatchObject({ family: "agency", status: "sent", type: "reservation" });
    expect(by("programme")).toMatchObject({ family: "agency", status: "expected" });
    expect(by("contrat").family).toBe("agency");
    expect(by("passport:0")).toMatchObject({ family: "client", status: "received" });
    expect(by("passport:1")).toMatchObject({ family: "client", status: "received", fileId: "f-pass" });
    expect(by("receipt:p1")).toMatchObject({ family: "client", status: "expected" });
    expect(list.some((d) => d.key === "receipt:p2")).toBe(false); // espèces : pas de reçu attendu
    expect(by("tickets")).toMatchObject({ family: "trip", status: "expected" });
    expect(by("voucher:0")).toMatchObject({ family: "trip", status: "expected", type: "voucher" });
    expect(by("insurance")).toMatchObject({ family: "trip", status: "received" });
    expect(documentCounts(list)).toEqual({ expected: list.length, received: list.filter((d) => d.status !== "expected").length });
    // Dossier en attente : pas de contrat ni de billets attendus ; Omra : visas.
    const pending = documentList({ status: "pending", participants: [{ fullName: "C" }] }, { isOmra: true });
    expect(pending.some((d) => d.key === "contrat" || d.key === "tickets")).toBe(false);
    expect(pending.find((d) => d.key === "visa:0")).toMatchObject({ family: "trip", status: "expected" });
  });

  it("joindre un document : clé contrôlée, reçu rattaché au paiement, journal", async () => {
    const env = seed();
    reservation(env.repo, "r2", { payments: JSON.stringify([{ id: "p9", amount: 6000, method: "transfer", date: "2026-11-01" }]) });
    const docs = await env.travelers.attach("r2", AGENT, { key: "receipt:p9", fileId: "f777" });
    expect(docs.find((d) => d.key === "receipt:p9")).toMatchObject({ status: "received", fileId: "f777" });
    expect(parseJSON<Record<string, unknown>[]>(env.repo.col("reservations").get("r2")!.data.payments, [])[0].receiptFileId).toBe("f777");
    expect((await errOf(env.travelers.attach("r2", AGENT, { key: "../etc", fileId: "f1" }))).body.type).toBe("document_key_invalid");
    expect(auditText(env)).toContain("Document joint (receipt:p9)");
  });
});

describe("consentements (M14, U-CONS-01)", () => {
  const contact = () => ({ id: "k1", phone_e164: "+212612345678", blocked: false, utility_opt_in_at: new Date("2026-10-01"), utility_opt_in_source: "booking_form", utility_opt_out_at: null as Date | null, marketing_status: "opted_in", marketing_opt_in_at: new Date("2026-10-01"), marketing_opt_in_source: "booking_form", user_id: null });

  it("retrait de l'accord « offres WhatsApp » : journalisé, et les envois marketing sont bloqués aussitôt", async () => {
    const env = seed();
    env.repo.put("clients", "c1", { name: "Sara", email: "sara@example.com", phone: "0612345678", newsletter: true });
    const k = contact();
    env.chat.contactByPhone.mockImplementation(async () => k);
    env.chat.updateContact.mockImplementation(async (_id: string, patch: Record<string, unknown>) => Object.assign(k, patch));
    const consentIssue = WhatsappService.prototype.consentIssue;
    expect(consentIssue.call(null, k as never, "MARKETING")).toBeNull();
    const out = await env.clients.withdraw("c1", "whatsapp_marketing", AGENT);
    expect(out.consents.whatsappMarketing).toMatchObject({ granted: false, status: "opted_out" });
    expect(env.chat.updateContact).toHaveBeenCalledWith("k1", { marketing_status: "opted_out" });
    expect(env.audit.record).toHaveBeenCalledWith(expect.objectContaining({ collection: "chat_contacts", documentId: "k1", action: "consent", message: expect.stringContaining("Retrait de l'accord « offres sur WhatsApp »") }));
    // Le contrôle d'envoi du module WhatsApp refuse désormais les modèles marketing…
    expect(consentIssue.call(null, k as never, "MARKETING")).toBe("no_marketing_opt_in");
    // …mais le suivi du dossier reste autorisé.
    expect(consentIssue.call(null, k as never, "UTILITY")).toBeNull();
    await env.clients.withdraw("c1", "whatsapp_utility", AGENT);
    expect(consentIssue.call(null, k as never, "UTILITY")).toBe("no_utility_opt_in");
  });

  it("retrait de l'accord « offres par email » : relance marketing par email refusée (E-19)", async () => {
    const env = seed();
    env.repo.put("clients", "c1", { name: "Sara", email: "sara@example.com", phone: "0612345678", newsletter: true });
    const out = await env.clients.withdraw("c1", "email", AGENT);
    expect(out.consents.emailMarketing).toMatchObject({ granted: false });
    expect(env.repo.col("clients").get("c1")!.data).toMatchObject({ newsletter: false, emailOptOutAt: expect.any(String) });
    // Relance « réservation abandonnée » par email : bloquée par la base.
    const db = {
      query: vi.fn(async (sql: string) => {
        if (sql.includes("FROM documents WHERE collection = 'products'")) return { rows: [{ data: { data: JSON.stringify({ kind: "email-settings", triggers: { booking_abandoned: { enabled: true, templateId: "t1" } } }) } }], rowCount: 1 };
        if (sql.startsWith("SELECT email, name FROM users")) return { rows: [{ email: "sara@example.com", name: "Sara" }], rowCount: 1 };
        if (sql.includes("emailOptOutAt")) return { rows: [{ "?column?": 1 }], rowCount: 1 };
        throw new Error(`requête inattendue : ${sql}`);
      }),
    };
    const mailer = { send: vi.fn() };
    const emails = new EmailsService(db as never, {} as never, mailer as never, {} as never, {} as never, {} as never, {} as never);
    expect((await errOf(emails.abandonFollowup("u1", "pkg1", ADMIN))).body.type).toBe("email_consent_withdrawn");
    expect(mailer.send).not.toHaveBeenCalled();
    expect((await errOf(env.clients.withdraw("c1", "sms", AGENT))).status).toBe(400);
  });

  it("fiche client : dossiers, paiements, total, avoirs, consentements", async () => {
    const env = seed();
    env.repo.put("clients", "c1", { name: "Sara", email: "sara@example.com", phone: "0612345678", newsletter: true, source: "quote" });
    reservation(env.repo, "r9", { status: "cancelled", paid: [2000], cancellation: { creditAmount: 1500, creditExpiresAt: "2027-11-17" } });
    env.chat.contactByPhone.mockResolvedValue(contact());
    const c = await env.clients.detail("c1");
    expect(c.dossiers.map((d) => d.id).sort()).toEqual(["r1", "r9"]);
    expect(c.totalSpent).toBe(2000);
    expect(c.credits).toEqual([{ reservationId: "r9", ref: "FMT-R9", amount: 1500, expiresAt: "2027-11-17" }]);
    expect(c.consents).toMatchObject({ whatsappUtility: { granted: true, source: "booking_form" }, whatsappMarketing: { granted: true }, emailMarketing: { granted: true } });
    expect(consentsView(null, null).whatsappUtility.granted).toBe(false);
  });
});

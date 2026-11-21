// Fichiers sur WhatsApp (WhatsApp Web) : document du dossier joint aux
// notifications, programme d'un voyage (brochure partageable, sinon PDF
// généré) envoyé par le conseiller ou joint à une suggestion de l'assistant.
// Faux worker, faux stockage, faux PDF : aucun navigateur ni compte WhatsApp.
import { describe, expect, it, vi } from "vitest";
import { DEFAULT_AGENCY } from "../src/agency/agency";
import { AgentTools } from "../src/chat/agent.tools";
import { ChatAgentService } from "../src/chat/agent.service";
import { ChatService } from "../src/chat/chat.service";
import type { Config } from "../src/config";
import { ProgrammeFiles, brochureFilename, parseBrochure } from "../src/whatsapp/programme-files";
import { WA_TRIGGER_DOCUMENTS, WA_TRIGGERS } from "../src/whatsapp/whatsapp.core";
import { WhatsappSender } from "../src/whatsapp/whatsapp.sender";
import { WhatsappService } from "../src/whatsapp/whatsapp.service";
import type { WwebApi, WwebMedia, WwebSendResult, WwebStatus } from "../src/whatsapp/wweb.client";
import { WwebTransport } from "../src/whatsapp/wweb.transport";
import { AGENT, MemStore, fakeAi, fakeKapso, reply } from "./chat.helpers";

const toolCall = (name: string, args: Record<string, unknown>) => ({ calls: [{ name, args }] });

const SECRET = "0123456789abcdef0123456789abcdef";
const TODAY = new Date().toISOString().slice(0, 10);

const RES = {
  $id: "res1", $createdAt: "2026-11-01T10:00:00.000Z", ref: "FMT-20261101-AB12", packageId: "pkg1", packageTitle: "Istanbul & Cappadoce", status: "confirmed",
  dateFrom: "12/03", dateTo: "19/03", travelStart: "2027-03-12", travelEnd: "2027-03-19", totalPax: 2, totalEstimate: 20000, payments: "[]",
  participants: JSON.stringify([{ fullName: "Sara Bennani", phone: "0612345678" }]), userId: "u1", userName: "Sara Bennani",
};

const brochure = (o: Record<string, unknown> = {}) => JSON.stringify({ fileId: "broch1", name: "Brochure fournisseur.pdf", mimeType: "application/pdf", size: 1200, shareable: true, uploadedAt: "2026-11-21T10:00:00Z", ...o });

/** Voyage publié (pkg1) et programme Omra (omra1), tels que rangés dans `products`. */
const ROWS: Record<string, { id: string; collection: string; data: Record<string, unknown>; created_at: Date; updated_at: Date }> = {
  pkg1: {
    id: "pkg1", collection: "products", created_at: new Date(), updated_at: new Date(),
    data: { title: "Istanbul & Cappadoce", status: "active", publishAt: "2026-01-01", data: JSON.stringify({ destination: "ISTANBUL", durationLabel: "8 jours", departureDates: [] }) },
  },
  omra1: {
    id: "omra1", collection: "products", created_at: new Date(), updated_at: new Date(),
    data: { title: "Omra", status: "active", data: JSON.stringify({ kind: "omra", v: 2, text: { fr: { title: "Omra Ramadan 2027" } } }) },
  },
  draft1: {
    id: "draft1", collection: "products", created_at: new Date(), updated_at: new Date(),
    data: { title: "Brouillon", status: "draft", data: "{}" },
  },
};

function fakeWorker() {
  const sent: { to: string; text: string; key: string; media: WwebMedia | null }[] = [];
  const responses: WwebSendResult[] = [];
  let n = 0;
  const status: WwebStatus = { state: "ready", phase: "connected", qr: null, me: { number: "212664586425", pushname: "Follow Me Travel" }, lastError: null, lastActivityAt: null, since: null };
  const api: WwebApi = {
    status: vi.fn(async () => status),
    send: vi.fn(async (to: string, text: string, key: string, media?: WwebMedia | null): Promise<WwebSendResult> => {
      sent.push({ to, text, key, media: media ?? null });
      return responses.shift() ?? { ok: true, id: `true_${to}@c.us_${++n}` };
    }),
    logout: vi.fn(async () => ({ ok: true })),
    restart: vi.fn(async () => ({ ok: true })),
  };
  return { api, sent, responses };
}

function setup(o: { provider?: "kapso" | "wweb"; rows?: typeof ROWS; steps?: Parameters<typeof fakeAi>[0]; settings?: Record<string, unknown>; pdfFails?: boolean } = {}) {
  const rows = o.rows ?? ROWS;
  const store = new MemStore();
  store.values = {
    connection: { provider: o.provider ?? "wweb", phoneNumberId: "1100", wabaId: "2200", enabled: true },
    quiet_hours: { enabled: false },
    agent: { enabled: true, web: { mode: "suggestion" }, debounceSeconds: { whatsapp: 0, web: 0 } },
    ...(o.settings ?? {}),
  };
  const { api: kapso } = fakeKapso();
  const worker = fakeWorker();
  const secrets = { get: vi.fn(async () => "kapso_key_123456"), describe: vi.fn(async () => ({ configured: true })), registerTester: vi.fn() };
  const push = { notifyStaff: vi.fn(async () => {}), notifyStaffMany: vi.fn(async () => {}) };
  const audit = { record: vi.fn(async () => {}) };
  const config = { wweb: { url: "http://wweb:3100", sharedSecret: SECRET }, seo: { siteUrl: "https://www.followmetravel.ma", indexNow: false } } as unknown as Config;
  const transport = new WwebTransport(store, config, push as never, audit as never);
  transport.client = worker.api;
  const sender = new WhatsappSender(store, secrets as never, undefined, transport);
  sender.kapso = kapso;
  const docs = {
    allRows: vi.fn(async () => Object.values(rows)),
    findRow: vi.fn(async (_c: string, id: string) => {
      if (!rows[id]) throw new Error("introuvable");
      return rows[id];
    }),
    insert: vi.fn(async () => {}),
    patch: vi.fn(async () => ({})),
    onUpdated: vi.fn(),
  };
  const agency = { get: vi.fn(async () => ({ ...DEFAULT_AGENCY })) };
  const storage = { getPrivate: vi.fn(async (id: string) => ({ buffer: Buffer.from(`brochure:${id}`), contentType: "application/pdf" })) };
  const pdf = {
    render: vi.fn(async (type: string) => {
      if (o.pdfFails) throw new Error("rendu impossible");
      return { buffer: Buffer.from(`pdf:${type}`), filename: `${type}-FMT.pdf`, reservation: {} };
    }),
    renderPackageProgramme: vi.fn(async (id: string) => ({ buffer: Buffer.from(`programme:${id}`), filename: `Programme-${id}.pdf`, title: id })),
  };
  const programmes = new ProgrammeFiles(docs as never, storage as never, pdf as never);
  const tools = new AgentTools(docs as never, { availability: vi.fn() } as never, agency as never, store, config, push as never);
  const { ai } = fakeAi(o.steps ?? [reply("Bonjour !", "info")]);
  const agent = new ChatAgentService(ai as never, tools, store, agency as never);
  const chat = new ChatService(store, agent, sender, docs as never, agency as never, tools, audit as never, push as never, programmes);
  const wa = new WhatsappService(store, sender, chat, secrets as never, docs as never, agency as never, { onTrigger: vi.fn() } as never, audit as never, push as never, pdf as never);
  wa.rand = () => 0.5;
  return { store, wa, chat, worker, storage, pdf, audit, docs };
}

/** Contact qui nous a écrit, avec sa conversation WhatsApp. */
async function writer(t: ReturnType<typeof setup>) {
  const contact = await t.store.upsertPhoneContact("+212612345678");
  await t.store.updateContact(contact.id, { last_inbound_at: new Date() });
  const { conv } = await t.store.openConversation(contact.id, "whatsapp");
  await t.store.updateConversation(conv.id, { last_inbound_at: new Date() });
  return { contact, conv };
}

describe("brochure : lecture et nom du fichier", () => {
  it("fiche valide seulement (id de fichier, type autorisé) ; « partageable » doit être explicite", () => {
    expect(parseBrochure(brochure())).toMatchObject({ fileId: "broch1", mimeType: "application/pdf", shareable: true });
    expect(parseBrochure(brochure({ shareable: "oui" }))?.shareable).toBe(false);
    expect(parseBrochure(brochure({ mimeType: "text/html" }))).toBeNull();
    expect(parseBrochure(brochure({ fileId: "../etc/passwd" }))).toBeNull();
    expect(parseBrochure("pas du json")).toBeNull();
    expect(parseBrochure(undefined)).toBeNull();
  });

  it("nom reçu par le client : « Programme <titre> », sans accents ni caractères problématiques", () => {
    expect(brochureFilename("Omra Ramadan 2027 — Makkah/Madinah", "application/pdf")).toBe("Programme Omra Ramadan 2027 Makkah Madinah.pdf");
    expect(brochureFilename("Séjour à Istanbul", "image/jpeg")).toBe("Programme Sejour a Istanbul.jpg");
  });

  it("chaque document joint aux notifications correspond à un déclencheur connu", () => {
    for (const key of Object.keys(WA_TRIGGER_DOCUMENTS)) expect(WA_TRIGGERS.some((t) => t.key === key), key).toBe(true);
  });
});

describe("programme du voyage : brochure ou PDF généré", () => {
  it("brochure partageable → le fichier importé ; non partageable ou absente → programme généré", async () => {
    const shareable = setup({ rows: { ...ROWS, pkg1: { ...ROWS.pkg1, data: { ...ROWS.pkg1.data, brochure: brochure() } } } });
    const p = await new ProgrammeFiles(shareable.docs as never, shareable.storage as never, shareable.pdf as never).forPackage("pkg1");
    expect(p).toMatchObject({ source: "brochure", title: "Istanbul & Cappadoce", file: { mimetype: "application/pdf", filename: "Programme Istanbul Cappadoce.pdf" } });
    expect(p.file.buffer.toString()).toBe("brochure:broch1");

    const supplier = setup({ rows: { ...ROWS, pkg1: { ...ROWS.pkg1, data: { ...ROWS.pkg1.data, brochure: brochure({ shareable: false }) } } } });
    const q = await new ProgrammeFiles(supplier.docs as never, supplier.storage as never, supplier.pdf as never).forPackage("pkg1");
    expect(q.source).toBe("generated");
    expect(supplier.storage.getPrivate).not.toHaveBeenCalled();
    expect(q.file.buffer.toString()).toBe("programme:pkg1");
  });

  it("brochure illisible (fichier disparu) → programme généré ; brouillon → introuvable", async () => {
    const t = setup({ rows: { ...ROWS, pkg1: { ...ROWS.pkg1, data: { ...ROWS.pkg1.data, brochure: brochure() } } } });
    t.storage.getPrivate.mockRejectedValueOnce(new Error("NoSuchKey"));
    const files = new ProgrammeFiles(t.docs as never, t.storage as never, t.pdf as never);
    expect((await files.forPackage("pkg1")).source).toBe("generated");
    await expect(files.forPackage("draft1")).rejects.toThrow(/introuvable/);
    await expect(files.forPackage("nope")).rejects.toThrow(/introuvable/);
  });
});

describe("notifications : document du dossier en pièce jointe", () => {
  const triggers = { reservation_confirmed: { enabled: true, template: "", language: "fr" }, reservation_completed: { enabled: true, template: "", language: "fr" } };
  async function consented(t: ReturnType<typeof setup>) {
    await t.store.recordConsent("0612345678", { utility: true }, "booking_form", { utility: "Recevoir le suivi de mon dossier sur WhatsApp" }, { userId: "u1" });
  }

  it("réservation confirmée → fiche de réservation en PDF, le texte (avec le lien) en légende", async () => {
    const t = setup({ settings: { triggers } });
    await consented(t);
    expect(await t.wa.enqueueTrigger("reservation_confirmed", RES, {}, "d1")).toEqual({ queued: true });
    await t.wa.drainOutbox();
    expect(t.pdf.render).toHaveBeenCalledWith("reservation", "res1");
    expect(t.worker.sent[0].media).toMatchObject({ mimetype: "application/pdf", filename: "reservation-FMT.pdf" });
    expect(t.worker.sent[0].text).toMatch(/est confirmée/);
    expect(t.store.msgs.find((m) => m.direction === "out")).toMatchObject({ type: "document", media_type: "application/pdf", media_name: "reservation-FMT.pdf" });
  });

  it("déclencheur sans document → texte seul ; PDF en échec → le texte part quand même", async () => {
    const t = setup({ settings: { triggers } });
    await consented(t);
    await t.wa.enqueueTrigger("reservation_completed", RES, { review_url: "https://g.page/r/x/review" }, "d2");
    await t.wa.drainOutbox();
    expect(t.worker.sent[0].media).toBeNull();
    expect(t.pdf.render).not.toHaveBeenCalled();

    const f = setup({ settings: { triggers }, pdfFails: true });
    await consented(f);
    await f.wa.enqueueTrigger("reservation_confirmed", RES, {}, "d3");
    await f.wa.drainOutbox();
    expect(f.store.box[0].status).toBe("sent");
    expect(f.worker.sent[0].media).toBeNull();
    expect(f.store.msgs.find((m) => m.direction === "out")).toMatchObject({ type: "text" });
  });
});

describe("inbox : bouton « Envoyer le programme »", () => {
  it("WhatsApp Web : fichier envoyé, noté dans le fil, voyage relié, conseiller audité", async () => {
    const t = setup();
    const { conv } = await writer(t);
    const out = await t.chat.sendProgramme(conv.id, AGENT, "pkg1");
    expect(out.source).toBe("generated");
    expect(t.worker.sent[0]).toMatchObject({ to: "212612345678", text: "Programme : Istanbul & Cappadoce", media: { filename: "Programme-pkg1.pdf" } });
    expect(t.store.msgs.find((m) => m.direction === "out")).toMatchObject({ type: "document", origin: "human_dashboard", media_name: "Programme-pkg1.pdf" });
    expect((await t.store.conversation(conv.id))?.package_id).toBe("pkg1");
    expect(t.audit.record).toHaveBeenCalledWith(expect.objectContaining({ message: expect.stringContaining("Programme « Istanbul & Cappadoce »") }));
    const detail = await t.chat.detail(conv.id, AGENT);
    expect(detail.messages.find((m: { direction: string }) => m.direction === "out")).toMatchObject({ mediaName: "Programme-pkg1.pdf", type: "document" });
  });

  it("légende personnalisée ; Kapso → refusé (WhatsApp Web seulement) ; contact qui n'a jamais écrit → refusé", async () => {
    const t = setup();
    const { conv } = await writer(t);
    await t.chat.sendProgramme(conv.id, AGENT, "omra1", "Voici le programme demandé");
    expect(t.worker.sent[0]).toMatchObject({ text: "Voici le programme demandé" });

    const k = setup({ provider: "kapso" });
    const w = await writer(k);
    await expect(k.chat.sendProgramme(w.conv.id, AGENT, "pkg1")).rejects.toThrow(/WhatsApp Web seulement/);

    const s = setup();
    const stranger = await s.store.upsertPhoneContact("+212699999999");
    const { conv: c2 } = await s.store.openConversation(stranger.id, "whatsapp");
    await expect(s.chat.sendProgramme(c2.id, AGENT, "pkg1")).rejects.toThrow(/jamais écrit/);
    expect(s.worker.sent).toHaveLength(0);
  });
});

describe("assistant : outil send_programme", () => {
  it("suggestion WhatsApp : le programme est joint, puis envoyé quand le conseiller valide", async () => {
    const t = setup({ steps: [toolCall("send_programme", { package_id: "pkg1" }), reply("Je vous envoie le programme d'Istanbul.", "package")] });
    const { conv } = await writer(t);
    await t.store.insertMessage({ conversation_id: conv.id, channel: "whatsapp", direction: "in", origin: "client", body: "Vous avez le programme d'Istanbul ?" });
    const outcome = await t.chat.processTurn((await t.store.conversation(conv.id))!);
    expect(outcome?.effects.programme).toEqual({ packageId: "pkg1", title: "Istanbul & Cappadoce" });
    const run = t.store.runRows.find((r) => r.id === outcome!.runId)!;
    expect(run.decision).toBe("pending");
    expect(t.chat.viewRun(run, AGENT, false).attachments).toEqual([{ kind: "programme", packageId: "pkg1", title: "Istanbul & Cappadoce" }]);
    expect(t.worker.sent).toHaveLength(0);

    const res = await t.chat.approve(run.id, AGENT);
    expect(res.files).toEqual([{ packageId: "pkg1", ok: true }]);
    expect(t.worker.sent.map((s) => [s.text, s.media?.filename ?? null])).toEqual([
      [expect.stringContaining("Je vous envoie le programme"), null],
      ["Programme : Istanbul & Cappadoce", "Programme-pkg1.pdf"],
    ]);
  });

  it("identifiant inconnu ou brouillon → erreur pour l'IA, rien de joint ; outil absent du chat du site", async () => {
    const t = setup();
    const tools = (t.chat as unknown as { tools: AgentTools }).tools;
    const ctx = { channel: "whatsapp" as const, conversation: null, contact: null, dryRun: false };
    expect((await tools.run("send_programme", JSON.stringify({ package_id: "draft1" }), ctx)).data.error).toMatch(/introuvable/);
    expect((await tools.run("send_programme", JSON.stringify({ package_id: "nope" }), ctx)).effect).toBeUndefined();
    expect((await tools.run("send_programme", JSON.stringify({ package_id: "omra1" }), ctx)).effect?.programme).toEqual({ packageId: "omra1", title: "Omra Ramadan 2027" });
    expect((await tools.run("send_programme", JSON.stringify({ package_id: "pkg1" }), { ...ctx, channel: "web" as const })).data.error).toMatch(/WhatsApp/);
    const agent = (t.chat as unknown as { agent: ChatAgentService }).agent;
    const s = { tools: Object.fromEntries(["send_programme", "search_catalog"].map((k) => [k, true])) } as never;
    expect(agent.enabledTools(s, "web")).not.toContain("send_programme");
    expect(agent.enabledTools(s, "whatsapp")).toContain("send_programme");
    expect(TODAY).toBeTruthy();
  });
});

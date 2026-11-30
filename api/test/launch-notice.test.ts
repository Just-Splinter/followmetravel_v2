import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_AGENCY } from "../src/agency/agency";
import { DEFAULT_TEMPLATES, SITE_LAUNCH_TRIGGER } from "../src/mail/default-templates";
import { EmailsService } from "../src/mail/emails.service";
import { LaunchNoticeController } from "../src/mail/launch-notice.controller";
import { LaunchClientRow, launchAudience, maskEmail, unsubscribeToken, unsubscribeUrl, validUnsubscribeToken } from "../src/mail/launch-notice.core";
import { LaunchNoticeService, launchIncludesTestAccounts } from "../src/mail/launch-notice.service";

const SECRET = "secret-de-test";
const CONFIG = { apiPublicUrl: "https://api.example.ma", dossierLinkSecret: SECRET, seo: { siteUrl: "https://www.followmetravel.ma" }, smtp: { url: "smtp://localhost" } };
const ADMIN = { id: "u-admin", name: "Gérant", roles: ["admin"], isAdmin: true, isStaff: true } as const;

type Doc = Record<string, any>;

/** Fiches `clients` en mémoire : mêmes écritures que LaunchNoticeStore (SQL). */
class FakeStore {
  docs = new Map<string, Doc>();
  locked = false;
  add(id: string, d: Doc) {
    this.docs.set(id, { name: "", ...d });
    return this;
  }
  private byEmail(email: string) {
    return [...this.docs.values()].filter((d) => String(d.email ?? "").toLowerCase() === email);
  }
  async clients(): Promise<LaunchClientRow[]> {
    return [...this.docs.entries()]
      .filter(([, d]) => d.email)
      .map(([id, d]) => ({ id, email: d.email, name: d.name ?? "", newsletter: d.newsletter === true, optOut: "emailOptOutAt" in d, notifiedAt: d.launchNotifiedAt ?? null, queuedAt: d.launchNoticeQueuedAt ?? null, error: d.launchNoticeError?.message ?? null }));
  }
  async markQueued(ids: string[], at: string) {
    for (const id of ids) {
      const d = this.docs.get(id)!;
      delete d.launchNoticeError;
      d.launchNoticeQueuedAt = at;
    }
  }
  async markSent(email: string, at: string) {
    for (const d of this.byEmail(email)) {
      delete d.launchNoticeQueuedAt;
      delete d.launchNoticeError;
      d.launchNotifiedAt = at;
    }
  }
  async markFailed(email: string, at: string, message: string) {
    for (const d of this.byEmail(email)) {
      delete d.launchNoticeQueuedAt;
      d.launchNoticeError = { at, message };
    }
  }
  async unsubscribe(email: string, at: string) {
    const list = this.byEmail(email);
    for (const d of list) {
      delete d.launchNoticeQueuedAt;
      Object.assign(d, { newsletter: false, unsubscribedAt: at });
    }
    return list.length;
  }
  async tryLock<T>(_name: string, fn: () => Promise<T>) {
    if (this.locked) return null;
    this.locked = true;
    try {
      return await fn();
    } finally {
      this.locked = false;
    }
  }
}

function setup(o: { store?: FakeStore; template?: Doc | null; fail?: (to: string) => boolean; configured?: boolean; agency?: Doc } = {}) {
  const store = o.store ?? new FakeStore();
  const db = { query: vi.fn(async () => ({ rows: [] })) };
  const docs = { findRow: vi.fn(async (collection: string) => {
    if (collection === "email_templates" && o.template) return { data: o.template };
    throw new Error("introuvable");
  }) };
  const mailer = {
    configured: o.configured ?? true,
    senderAddress: "noreply@followmetravel.ma",
    layout: async (html: string) => html,
    send: vi.fn(async (mail: Doc) => {
      if (o.fail?.(String(mail.to))) throw new Error("boîte pleine");
      return { messageId: `<${mail.to}>` };
    }),
  };
  const agency = { get: vi.fn(async () => ({ ...DEFAULT_AGENCY, comingSoon: false, ...o.agency })) };
  const audit = { record: vi.fn(async (_e: Doc) => undefined) };
  const inbox = { record: vi.fn(async (_m: Doc) => undefined) };
  const emails = new EmailsService(db as never, docs as never, mailer as never, agency as never, {} as never, audit as never, inbox as never);
  const svc = new LaunchNoticeService(store as never, emails, mailer as never, agency as never, audit as never, CONFIG as never);
  svc.includeTests = false;
  const sentTo = () => mailer.send.mock.calls.map((c) => c[0].to);
  return { svc, store, mailer, audit, inbox, emails, sentTo };
}

const row = (id: string, email: string, extra: Partial<LaunchClientRow> = {}): LaunchClientRow => ({ id, email, name: "", newsletter: true, optOut: false, notifiedAt: null, queuedAt: null, error: null, ...extra });

describe("destinataires de « Prévenir les inscrits »", () => {
  it("inscrits newsletter seulement, une fois par adresse (minuscules), adresses invalides ignorées", () => {
    const a = launchAudience([
      row("c1", "Sara@Gmail.com"),
      row("c2", "sara@gmail.com "),
      row("c3", "contact@exemple.ma", { newsletter: false }),
      row("c4", "pas-une-adresse"),
      row("c5", "omar@exemple.ma"),
    ]);
    expect(a.eligible.map((r) => [r.id, r.email])).toEqual([["c1", "sara@gmail.com"], ["c5", "omar@exemple.ma"]]);
  });

  it("une fiche contact (newsletter: false) n'empêche pas l'inscription d'une autre fiche de la même adresse", () => {
    const a = launchAudience([row("c1", "sara@gmail.com", { newsletter: false }), row("c2", "SARA@gmail.com")]);
    expect(a.eligible.map((r) => r.id)).toEqual(["c2"]);
  });

  it("déjà prévenus exclus et comptés ; accord retiré exclu", () => {
    const a = launchAudience([
      row("c1", "a@exemple.ma", { notifiedAt: "2026-11-20T10:00:00Z" }),
      row("c2", "A@exemple.ma"),
      row("c3", "b@exemple.ma", { optOut: true }),
      row("c4", "c@exemple.ma"),
    ]);
    expect(a.eligible.map((r) => r.email)).toEqual(["c@exemple.ma"]);
    expect(a.alreadyNotified).toBe(1);
  });

  it("comptes de test exclus, sauf en recette", () => {
    const rows = [row("c1", "client@test.followmetravel.ma"), row("c2", "x@exemple.ma", { name: "[TEST] Prospect" }), row("c3", "vrai@exemple.ma")];
    expect(launchAudience(rows).eligible.map((r) => r.id)).toEqual(["c3"]);
    expect(launchAudience(rows, { includeTests: true }).eligible.map((r) => r.id)).toEqual(["c1", "c2", "c3"]);
  });

  it("recette reconnue à E2E_SEED=1 ou SMTP_URL=log:", () => {
    expect(launchIncludesTestAccounts({ smtp: { url: "smtp://x" } } as never, {})).toBe(false);
    expect(launchIncludesTestAccounts({ smtp: { url: "smtp://x" } } as never, { E2E_SEED: "1" })).toBe(true);
    expect(launchIncludesTestAccounts({ smtp: { url: "log:" } } as never, {})).toBe(true);
  });

  it("en file / en échec", () => {
    const a = launchAudience([row("c1", "a@exemple.ma", { queuedAt: "t" }), row("c2", "b@exemple.ma", { error: "boîte pleine" }), row("c3", "c@exemple.ma")]);
    expect(a.pending.map((r) => r.id)).toEqual(["c1"]);
    expect(a.failed.map((r) => [r.id, r.error])).toEqual([["c2", "boîte pleine"]]);
    expect(a.eligible).toHaveLength(3);
  });

  it("adresses masquées", () => {
    expect(maskEmail("Shaimaa@gmail.com")).toBe("sh•••@gmail.com");
    expect(maskEmail("abc@x.ma")).toBe("a•••@x.ma");
    expect(maskEmail("n'importe quoi")).toBe("•••");
  });
});

describe("routes réservées au gérant", () => {
  const svc = { preview: vi.fn(async () => ({ recipients: 0 })), send: vi.fn(async () => ({ queued: 0 })) };
  const ctrl = new LaunchNoticeController(svc as never);
  const req = (labels: string[] | null) => ({ user: labels ? { id: "u1", name: "U", email: "u@fmt.ma", labels } : undefined }) as never;

  it("401 sans session, 403 pour un conseiller ou un client", async () => {
    expect(() => ctrl.preview(req(null))).toThrow(expect.objectContaining({ status: 401 }));
    expect(() => ctrl.send({ confirm: true }, req(null))).toThrow(expect.objectContaining({ status: 401 }));
    expect(() => ctrl.preview(req(["agent"]))).toThrow(expect.objectContaining({ status: 403 }));
    expect(() => ctrl.send({ confirm: true }, req(["accounting"]))).toThrow(expect.objectContaining({ status: 403 }));
    expect(() => ctrl.send({ confirm: true }, req([]))).toThrow(expect.objectContaining({ status: 403 }));
    expect(svc.send).not.toHaveBeenCalled();
  });

  it("gérant : confirmation transmise telle quelle (true strict)", async () => {
    await ctrl.send({ confirm: "true" }, req(["admin"]));
    expect(svc.send).toHaveBeenLastCalledWith(expect.objectContaining({ id: "u1", isAdmin: true }), false);
    await ctrl.send({ confirm: true }, req(["admin"]));
    expect(svc.send).toHaveBeenLastCalledWith(expect.anything(), true);
    await expect(ctrl.preview(req(["admin"]))).resolves.toEqual({ recipients: 0 });
  });
});

describe("envoi espacé", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-11-21T10:00:00Z"));
  });
  afterEach(() => vi.useRealTimers());

  const three = () => new FakeStore().add("c1", { email: "a@exemple.ma", newsletter: true }).add("c2", { email: "b@exemple.ma", newsletter: true }).add("c3", { email: "c@exemple.ma", newsletter: true }).add("c4", { email: "contact@exemple.ma", newsletter: false });

  it("un e-mail toutes les 3 s, prévenu seulement après l'envoi, 409 pendant l'envoi", async () => {
    const { svc, store, sentTo, audit } = setup({ store: three() });
    expect(await svc.send(ADMIN as never, true)).toEqual({ queued: 3 });
    await vi.advanceTimersByTimeAsync(0);
    expect(sentTo()).toEqual(["a@exemple.ma"]);
    expect(store.docs.get("c1")!.launchNotifiedAt).toBe("2026-11-21T10:00:00.000Z");
    expect(store.docs.get("c2")!.launchNotifiedAt).toBeUndefined();
    expect(store.docs.get("c2")!.launchNoticeQueuedAt).toBeDefined();

    await expect(svc.send(ADMIN as never, true)).rejects.toMatchObject({ status: 409 });
    const p = await svc.preview();
    expect(p).toMatchObject({ running: true, pending: 2, alreadyNotified: 1, recipients: 2 });

    await vi.advanceTimersByTimeAsync(2_999);
    expect(sentTo()).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(sentTo()).toEqual(["a@exemple.ma", "b@exemple.ma"]);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(sentTo()).toEqual(["a@exemple.ma", "b@exemple.ma", "c@exemple.ma"]);
    expect(await svc.preview()).toMatchObject({ running: false, pending: 0, alreadyNotified: 3, recipients: 0, errors: 0 });

    // Rien n'est renvoyé : un nouvel envoi ne trouve personne.
    expect(await svc.send(ADMIN as never, true)).toEqual({ queued: 0 });
    await vi.advanceTimersByTimeAsync(10_000);
    expect(sentTo()).toHaveLength(3);

    const messages = audit.record.mock.calls.map((c) => c[0]);
    expect(messages[0]).toMatchObject({ caller: ADMIN, action: "launch_notice", changes: { queued: 3, retried: 0 } });
    expect(messages.find((m) => m.changes?.sent === 3)).toMatchObject({ caller: ADMIN, changes: { sent: 3, failed: 0 } });
  });

  it("échec : erreur notée, pas de launchNotifiedAt, relancé par un nouvel envoi (et lui seul)", async () => {
    let failing = true;
    const { svc, store, sentTo } = setup({ store: three(), fail: (to) => failing && to === "b@exemple.ma" });
    await svc.send(ADMIN as never, true);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(store.docs.get("c2")!.launchNotifiedAt).toBeUndefined();
    expect(store.docs.get("c2")!.launchNoticeError).toMatchObject({ message: "boîte pleine" });
    expect(store.docs.get("c2")!.launchNoticeQueuedAt).toBeUndefined();
    const p = await svc.preview();
    expect(p).toMatchObject({ running: false, errors: 1, recipients: 1, alreadyNotified: 2, errorSample: [{ email: "b•••@exemple.ma", message: "boîte pleine" }] });

    failing = false;
    expect(await svc.send(ADMIN as never, true)).toEqual({ queued: 1 });
    await vi.advanceTimersByTimeAsync(5_000);
    expect(sentTo()).toEqual(["a@exemple.ma", "b@exemple.ma", "c@exemple.ma", "b@exemple.ma"]);
    expect(store.docs.get("c2")!.launchNotifiedAt).toBeDefined();
    expect(store.docs.get("c2")!.launchNoticeError).toBeUndefined();
  });

  it("redémarrage : reprend la file sans renvoyer aux adresses déjà prévenues", async () => {
    const store = new FakeStore()
      .add("c1", { email: "a@exemple.ma", newsletter: true, launchNotifiedAt: "2026-11-21T09:00:00Z" })
      .add("c2", { email: "b@exemple.ma", newsletter: true, launchNoticeQueuedAt: "2026-11-21T09:00:00Z" })
      .add("c3", { email: "c@exemple.ma", newsletter: true });
    const { svc, sentTo } = setup({ store });
    const done = svc.drain();
    await vi.advanceTimersByTimeAsync(10_000);
    await done;
    expect(sentTo()).toEqual(["b@exemple.ma"]);
    expect(store.docs.get("c3")!.launchNotifiedAt).toBeUndefined();
  });

  it("désinscription pendant l'envoi : l'adresse n'est plus prévenue", async () => {
    const { svc, store, sentTo } = setup({ store: three() });
    await svc.send(ADMIN as never, true);
    await vi.advanceTimersByTimeAsync(0);
    await svc.unsubscribe("b@exemple.ma", unsubscribeToken("b@exemple.ma", SECRET));
    await vi.advanceTimersByTimeAsync(10_000);
    expect(sentTo()).toEqual(["a@exemple.ma", "c@exemple.ma"]);
    expect(store.docs.get("c2")!.newsletter).toBe(false);
  });

  it("refus : sans confirmation, sans SMTP, modèle désactivé", async () => {
    await expect(setup({ store: three() }).svc.send(ADMIN as never, false)).rejects.toMatchObject({ status: 400 });
    await expect(setup({ store: three(), configured: false }).svc.send(ADMIN as never, true)).rejects.toMatchObject({ status: 400 });
    const off = setup({ store: three() });
    (off.emails as any).settings = async () => ({ triggers: { site_launch: { enabled: false, templateId: "" } } });
    await expect(off.svc.send(ADMIN as never, true)).rejects.toMatchObject({ status: 409 });
    expect(off.store.docs.get("c1")!.launchNoticeQueuedAt).toBeUndefined();
  });
});

describe("e-mail « Le site est en ligne »", () => {
  it("modèle par défaut : sujet, bouton vers le site, lien et en-tête de désinscription, expéditeur = agence, copie tracée", async () => {
    vi.useRealTimers();
    const { svc, mailer, inbox } = setup({ store: new FakeStore().add("c1", { email: "sara@gmail.com", newsletter: true }) });
    svc.intervalMs = 0;
    await svc.send(ADMIN as never, true);
    await svc.drain();
    const mail = mailer.send.mock.calls[0][0];
    expect(mail.subject).toBe("Asfari Voyage est en ligne");
    expect(mail.fromName).toBe("Asfari Voyage");
    expect(mail.cc).toBeUndefined();
    const link = unsubscribeUrl(CONFIG.apiPublicUrl, "sara@gmail.com", SECRET);
    expect(mail.html).toContain(link.replace(/&/g, "&amp;"));
    expect(mail.html).toContain('href="https://www.asfari.ma"');
    expect(mail.headers).toEqual({ "List-Unsubscribe": `<${link}>` });
    expect(inbox.record).toHaveBeenCalledWith(expect.objectContaining({ email: "sara@gmail.com", kind: SITE_LAUNCH_TRIGGER, status: "sent" }));
  });

  it("modèle modifié sans lien de désinscription : le lien est ajouté", async () => {
    const { emails, mailer } = setup({ template: { subject: "Ouverture !", html: "<p>On est là</p>", fromName: "FMT Casablanca" } });
    await emails.sendSiteLaunch("sara@gmail.com", { site_url: "https://x.ma", unsubscribe_url: "https://api.example.ma/v1/leads/unsubscribe?e=sara%40gmail.com&t=abc" });
    const mail = mailer.send.mock.calls[0][0];
    expect(mail).toMatchObject({ subject: "Ouverture !", fromName: "FMT Casablanca" });
    expect(mail.html).toContain("Ne plus recevoir nos e-mails");
    expect(mail.html).toContain("https://api.example.ma/v1/leads/unsubscribe?e=sara%40gmail.com&amp;t=abc");
  });

  it("Notifications : « Modèle par défaut » enregistré sans template → modèle par défaut ; désactivé → rien", async () => {
    const { emails } = setup();
    (emails as any).settings = async () => ({ triggers: { site_launch: { enabled: true, templateId: "" } } });
    expect(await emails.renderSiteLaunch()).toMatchObject({ enabled: true, templateId: "tpl-default-site-launch", subject: "Asfari Voyage est en ligne" });
    (emails as any).settings = async () => ({ triggers: { site_launch: { enabled: false, templateId: "" } } });
    expect(await emails.renderSiteLaunch()).toMatchObject({ enabled: false });
    await expect(emails.sendSiteLaunch("a@b.ma", { unsubscribe_url: "https://x" })).rejects.toMatchObject({ status: 400 });
  });

  it("modèle par défaut éditable : variables site_url et unsubscribe_url, catégorie Marketing", () => {
    const t = DEFAULT_TEMPLATES[SITE_LAUNCH_TRIGGER];
    expect(t).toMatchObject({ category: "Marketing" });
    expect(t.html).toContain("{{site_url}}");
    expect(t.html).toContain("{{unsubscribe_url}}");
  });

  it("aperçu : site encore fermé signalé, échantillon masqué (5 au plus)", async () => {
    const store = new FakeStore();
    for (let i = 0; i < 7; i += 1) store.add(`c${i}`, { email: `client${i}@gmail.com`, newsletter: true });
    const { svc } = setup({ store, agency: { comingSoon: true } });
    const p = await svc.preview();
    expect(p).toMatchObject({ recipients: 7, comingSoon: true, subject: "Asfari Voyage est en ligne", template: { trigger: "site_launch", enabled: true, isDefault: true, editPath: "/console/emails?trigger=site_launch" } });
    expect(p.sample).toEqual(["cl•••@gmail.com", "cl•••@gmail.com", "cl•••@gmail.com", "cl•••@gmail.com", "cl•••@gmail.com"]);
  });
});

describe("lien de désinscription", () => {
  it("jeton valide → newsletter: false sur toutes les fiches de l'adresse", async () => {
    const store = new FakeStore().add("c1", { email: "Sara@gmail.com", newsletter: true }).add("c2", { email: "sara@gmail.com", newsletter: true }).add("c3", { email: "autre@gmail.com", newsletter: true });
    const { svc } = setup({ store });
    const r = await svc.unsubscribe("SARA@gmail.com", unsubscribeToken("sara@gmail.com", SECRET));
    expect(r.ok).toBe(true);
    expect(r.html).toContain("Vous êtes désinscrit");
    expect(store.docs.get("c1")!.newsletter).toBe(false);
    expect(store.docs.get("c2")!.newsletter).toBe(false);
    expect(store.docs.get("c3")!.newsletter).toBe(true);
  });

  it("jeton faux, d'une autre adresse, d'un autre secret ou tronqué → refusé, rien ne change", async () => {
    const store = new FakeStore().add("c1", { email: "sara@gmail.com", newsletter: true });
    const { svc } = setup({ store });
    const good = unsubscribeToken("sara@gmail.com", SECRET);
    for (const [e, t] of [
      ["sara@gmail.com", "x".repeat(32)],
      ["sara@gmail.com", unsubscribeToken("autre@gmail.com", SECRET)],
      ["sara@gmail.com", unsubscribeToken("sara@gmail.com", "autre-secret")],
      ["sara@gmail.com", good.slice(0, 31)],
      ["sara@gmail.com", undefined],
      [["sara@gmail.com"], good],
      ["", good],
    ] as [unknown, unknown][]) {
      const r = await svc.unsubscribe(e, t);
      expect(r.ok).toBe(false);
      expect(r.html).toContain("Lien invalide");
    }
    expect(store.docs.get("c1")!.newsletter).toBe(true);
    expect(validUnsubscribeToken("sara@gmail.com", good, SECRET)).toBe(true);
  });

  it("le lien de l'e-mail porte l'adresse et un jeton vérifiable", () => {
    const url = new URL(unsubscribeUrl("https://api.example.ma/", "Sara@Gmail.com", SECRET));
    expect(url.pathname).toBe("/v1/leads/unsubscribe");
    expect(url.searchParams.get("e")).toBe("sara@gmail.com");
    expect(validUnsubscribeToken(url.searchParams.get("e"), url.searchParams.get("t"), SECRET)).toBe(true);
  });
});

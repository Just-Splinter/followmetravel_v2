import { describe, expect, it } from "vitest";
import { normalizeSettings } from "./socialFormat";
import { globalSetupItems, manualModeOnly, setupProgress, socialSetupSteps } from "./socialSetup";

const stateOf = (steps) => Object.fromEntries(steps.map((s) => [s.key, s.state]));

describe("mise en route du module Réseaux", () => {
  it("tout est à faire ou bloqué au départ", () => {
    const steps = socialSetupSteps({ settings: normalizeSettings({}), accounts: [], posts: [] });
    expect(stateOf(steps)).toEqual({
      plan: "todo",
      "meta-app": "todo",
      "meta-keys": "todo",
      redirect: "todo",
      connect: "blocked",
      instagram: "blocked",
      "first-post": "todo",
      validate: "blocked",
      measure: "blocked",
      "first-video": "blocked",
      "try-ai": "todo",
      // Parcours facultatifs : l'API en service ne gère ni TikTok ni Postiz.
      "tiktok-app": "blocked",
      "tiktok-keys": "blocked",
      "tiktok-connect": "blocked",
      "tiktok-mode": "blocked",
      "tiktok-first": "blocked",
      "postiz-key": "blocked",
      "postiz-accounts": "blocked",
      "postiz-route": "blocked",
    });
    expect(steps.find((s) => s.key === "connect").reason).toBe("Enregistrez d'abord l'App ID et l'App Secret.");
    expect(setupProgress(steps)).toEqual({ done: 0, total: 9, finished: false });
  });

  it("progresse avec les données réelles", () => {
    const settings = normalizeSettings({
      metaAppId: "1234567890",
      metaAppSecretSet: true,
      plans: { facebook: { enabled: true, slots: ["19:00"], days: [2] } },
    });
    const accounts = [{ network: "facebook", status: "connected", name: "Follow Me Travel" }];
    const posts = [{ status: "pending", targets: [] }];
    const s = stateOf(socialSetupSteps({ settings, accounts, posts }));
    expect(s).toMatchObject({ plan: "done", "meta-app": "done", "meta-keys": "done", redirect: "done", connect: "done", instagram: "todo", "first-post": "done", validate: "todo", measure: "blocked" });
  });

  it("App ID sans secret, compte expiré, post publié sans clic", () => {
    const settings = normalizeSettings({ metaAppId: "1234567890" });
    const steps = socialSetupSteps({
      settings,
      accounts: [{ network: "facebook", status: "expired" }],
      posts: [{ status: "published", targets: [{ status: "published" }] }],
      stats: { totals: { clicks: 0 } },
    });
    const by = Object.fromEntries(steps.map((x) => [x.key, x]));
    expect(by["meta-keys"]).toMatchObject({ state: "todo", text: "L'App Secret manque : copiez-le depuis Paramètres de l'app → Général." });
    expect(by.connect).toMatchObject({ state: "blocked" });
    expect(by.connect.action.label).toBe("Reconnecter");
    expect(by.validate.state).toBe("done");
    expect(by.measure.state).toBe("todo");
  });

  it("terminé quand tout est fait ; URI copiée retenue", () => {
    const settings = normalizeSettings({ metaAppId: "1", metaAppSecretSet: true, plans: { instagram: { enabled: true, slots: ["12:00"], days: [1] } } });
    const accounts = [
      { network: "facebook", status: "connected" },
      { network: "instagram", status: "connected" },
    ];
    const steps = socialSetupSteps({ settings, accounts, posts: [{ status: "published", targets: [] }], stats: { totals: { clicks: 3 } } });
    expect(setupProgress(steps).finished).toBe(true);
    expect(manualModeOnly(accounts)).toBe(false);
    expect(manualModeOnly([])).toBe(true);
    const broken = socialSetupSteps({ settings: normalizeSettings({ metaAppId: "1", metaAppSecretSet: true, metaAppSecretUnreadable: true }) });
    expect(broken.find((x) => x.key === "meta-keys")).toMatchObject({ state: "todo", text: "L'App Secret enregistré est illisible (clé du serveur changée) : ressaisissez-le." });
    const fresh = socialSetupSteps({ settings: normalizeSettings({}), redirectCopied: true });
    expect(stateOf(fresh).redirect).toBe("done");
  });

  it("étape facultative « première vidéo » : hors avancement, selon les rendus", () => {
    const base = { settings: normalizeSettings({}), accounts: [], posts: [] };
    const off = socialSetupSteps(base).find((x) => x.key === "first-video");
    expect(off).toMatchObject({ state: "blocked", optional: true, reason: "Disponible après la mise à jour de l'API." });
    expect(socialSetupSteps({ ...base, videos: [] }).find((x) => x.key === "first-video").state).toBe("todo");
    expect(socialSetupSteps({ ...base, videos: [{ status: "failed" }] }).find((x) => x.key === "first-video").state).toBe("todo");
    const done = socialSetupSteps({ ...base, videos: [{ status: "done" }, { status: "done" }] }).find((x) => x.key === "first-video");
    expect(done).toMatchObject({ state: "done", text: "2 vidéos générées à partir des photos du catalogue." });
    const inPost = socialSetupSteps({ ...base, posts: [{ status: "draft", media: ["https://s3.example/b/v.mp4"], targets: [] }] });
    expect(inPost.find((x) => x.key === "first-video").state).toBe("done");
    expect(setupProgress(socialSetupSteps({ ...base, videos: [{ status: "done" }] })).total).toBe(9);
  });

  it("parcours facultatif TikTok : hors avancement, selon les réglages et les comptes", () => {
    const fresh = socialSetupSteps({ settings: normalizeSettings({ tiktokClientKey: "", tiktokMode: "inbox" }) });
    const tt = (steps) => Object.fromEntries(steps.filter((x) => x.group === "tiktok").map((x) => [x.key, x.state]));
    expect(tt(fresh)).toEqual({ "tiktok-app": "todo", "tiktok-keys": "todo", "tiktok-connect": "blocked", "tiktok-mode": "done", "tiktok-first": "blocked" });
    expect(fresh.filter((x) => x.group).every((x) => x.optional)).toBe(true);
    expect(setupProgress(fresh).total).toBe(9);
    const settings = normalizeSettings({ tiktokClientKey: "awx1", tiktokClientSecretSet: true, tiktokMode: "direct", tiktokAudited: false });
    const accounts = [{ network: "tiktok", status: "connected", name: "Follow Me Travel" }];
    const posts = [{ status: "published", targets: [{ network: "tiktok", mode: "auto", status: "sent_to_inbox" }] }];
    const steps = socialSetupSteps({ settings, accounts, posts });
    expect(tt(steps)).toEqual({ "tiktok-app": "done", "tiktok-keys": "done", "tiktok-connect": "done", "tiktok-mode": "todo", "tiktok-first": "done" });
    expect(steps.find((x) => x.key === "tiktok-mode").text).toMatch(/privées/);
    const unreadable = socialSetupSteps({ settings: normalizeSettings({ tiktokClientKey: "awx1", tiktokClientSecretSet: true, tiktokClientSecretUnreadable: true }) });
    expect(unreadable.find((x) => x.key === "tiktok-keys")).toMatchObject({ state: "todo", text: expect.stringMatching(/illisible/) });
  });

  it("parcours facultatif Postiz : clé, comptes, réseau routé", () => {
    const po = (steps) => Object.fromEntries(steps.filter((x) => x.group === "postiz").map((x) => [x.key, x.state]));
    expect(po(socialSetupSteps({ settings: normalizeSettings({ postizApiKeySet: false }) }))).toEqual({ "postiz-key": "todo", "postiz-accounts": "blocked", "postiz-route": "blocked" });
    const keyed = normalizeSettings({ postizApiKeySet: true, postizApiKeyLast4: "ab12" });
    expect(po(socialSetupSteps({ settings: keyed, integrations: [] }))).toEqual({ "postiz-key": "done", "postiz-accounts": "todo", "postiz-route": "blocked" });
    expect(po(socialSetupSteps({ settings: keyed, integrations: [{ id: "i1", network: "x" }] }))).toEqual({ "postiz-key": "done", "postiz-accounts": "done", "postiz-route": "todo" });
    const routed = normalizeSettings({ postizApiKeySet: true, providers: { x: { provider: "postiz", postizIntegrationId: "i1" } } });
    const steps = socialSetupSteps({ settings: routed, integrations: [{ id: "i1", network: "x" }] });
    expect(steps.find((x) => x.key === "postiz-route")).toMatchObject({ state: "done", text: "Publié via Postiz : X." });
  });

  it("API absente : toutes les étapes sont bloquées avec la raison", () => {
    const steps = socialSetupSteps({ available: false });
    expect(steps.every((s) => s.state === "blocked" && s.reason === "Disponible après la mise à jour de l'API.")).toBe(true);
  });
});

describe("carte « Mise en route » du tableau de bord", () => {
  it("ignore les sources absentes", () => {
    expect(globalSetupItems({})).toEqual([]);
  });

  it("liste ce qui reste à faire, masque ce qui est fait", () => {
    const items = globalSetupItems({
      integrations: [
        { name: "DEEPSEEK_API_KEY", configured: true, source: "dashboard" },
        { name: "OPENROUTER_API_KEY", configured: false, source: null },
        { name: "GOOGLE_PLACES_API_KEY", configured: true, source: "environment" },
      ],
      indexing: { searchConsole: { connected: false } },
      socialAccounts: [],
      agency: { city: "Casablanca", ice: "", rc: "123", taxId: "[à compléter]", patente: "", comingSoon: true, launchDate: "2026-12-01" },
    });
    expect(items.map((i) => i.key)).toEqual(["OPENROUTER_API_KEY", "search-console", "social", "agency", "coming-soon"]);
    expect(items[0].to).toBe("/dashboard/settings?rubrique=integrations");
    expect(items.find((i) => i.key === "agency").hint).toBe("À renseigner : ICE, IF, Patente");
    expect(items.find((i) => i.key === "coming-soon")).toMatchObject({ tone: "info", hint: "Site fermé au public — lancement le 1 décembre 2026" });
  });

  it("vide quand tout est configuré ; compte à reconnecter signalé", () => {
    const done = globalSetupItems({
      integrations: [{ name: "DEEPSEEK_API_KEY", configured: true, source: "dashboard" }],
      indexing: { searchConsole: { connected: true } },
      socialAccounts: [{ network: "facebook", status: "connected" }],
      agency: { city: "Casablanca", ice: "1", rc: "2", taxId: "3", patente: "4", comingSoon: false },
    });
    expect(done).toEqual([]);
    const expired = globalSetupItems({ socialAccounts: [{ network: "facebook", status: "expired", name: "FMT" }] });
    expect(expired).toEqual([expect.objectContaining({ key: "social-expired", tone: "warn", hint: "FMT" })]);
    const tiktok = globalSetupItems({ socialAccounts: [{ network: "facebook", status: "connected" }, { network: "tiktok", status: "connected", expiresSoon: true, name: "FMT TikTok" }] });
    expect(tiktok).toEqual([expect.objectContaining({ key: "social-expired", hint: "FMT TikTok" })]);
  });
});

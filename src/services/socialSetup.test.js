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
  });
});

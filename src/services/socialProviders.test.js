import { describe, expect, it } from "vitest";
import {
  POSTIZ_APP_URL,
  defaultProvider,
  integrationLabel,
  integrationsFor,
  networkOfIdentifier,
  networkRoute,
  normalizeIntegrations,
  normalizeProviders,
  postizAppUrl,
  postizUrlError,
  providersFor,
  providersPatch,
  providersSupportedIn,
  routeShort,
} from "./socialProviders";

const NETS = ["facebook", "instagram", "tiktok", "youtube", "linkedin", "x"];

describe("fournisseurs de publication", () => {
  it("choix proposés et valeurs par défaut", () => {
    expect(providersFor("facebook")).toEqual(["direct", "postiz", "manual"]);
    expect(providersFor("tiktok")).toEqual(["direct", "postiz", "manual"]);
    expect(providersFor("youtube")).toEqual(["postiz", "manual"]);
    expect(defaultProvider("instagram")).toBe("direct");
    expect(defaultProvider("x")).toBe("manual");
  });

  it("lecture des réglages : `providers`, `networks[]` ou plans ; valeurs invalides ignorées", () => {
    expect(normalizeProviders({}, NETS).youtube).toMatchObject({ provider: "manual", postizIntegrationId: "" });
    expect(normalizeProviders({ providers: { x: { provider: "postiz", postizIntegrationId: 42 } } }, NETS).x).toMatchObject({ provider: "postiz", postizIntegrationId: "42" });
    expect(normalizeProviders({ networks: [{ network: "linkedin", provider: "postiz", postiz_integration_id: "i-li" }] }, NETS).linkedin).toMatchObject({ provider: "postiz", postizIntegrationId: "i-li" });
    expect(normalizeProviders({ providers: { youtube: { provider: "direct" } } }, NETS).youtube.provider).toBe("manual");
    expect(normalizeProviders({ providers: { tiktok: "manual" } }, NETS).tiktok.provider).toBe("manual");
    expect(providersSupportedIn({})).toBe(false);
    expect(providersSupportedIn({ providers: {} })).toBe(true);
    expect(providersSupportedIn({ networks: [{ network: "x", provider: "manual" }] })).toBe(true);
  });

  it("PUT d'un seul réseau ; « via Postiz » attend le compte", () => {
    const providers = normalizeProviders({ providers: { x: { provider: "postiz", postizIntegrationId: "i-x", postizName: "FMT" } } }, NETS);
    expect(providers.x).toEqual({ provider: "postiz", postizIntegrationId: "i-x", postizName: "FMT", postizPicture: "" });
    expect(providersPatch(providers, "x", { provider: "manual" })).toEqual({ providers: { x: { provider: "manual", postizIntegrationId: null } } });
    expect(providersPatch(providers, "linkedin", { provider: "postiz" })).toBeNull();
    expect(providersPatch(providers, "linkedin", { provider: "postiz", postizIntegrationId: "i-li" })).toEqual({ providers: { linkedin: { provider: "postiz", postizIntegrationId: "i-li" } } });
    expect(providersPatch(providers, "x", { postizIntegrationId: "i-x2" })).toEqual({ providers: { x: { provider: "postiz", postizIntegrationId: "i-x2" } } });
    // Liste Postiz pas encore lue : compte mémorisé par l'API affiché.
    expect(networkRoute("x", { settings: { postizApiKeySet: true, providers } }).account).toMatchObject({ name: "FMT" });
  });
});

describe("comptes Postiz", () => {
  const raw = [
    { id: "i-yt", name: "Follow Me Travel", identifier: "youtube", picture: "https://x/yt.png", disabled: false, profile: "followmetravel", customer: { id: "c1", name: "Agence" } },
    { id: "i-li", name: "FMT Page", identifier: "linkedin-page", disabled: true },
    { id: "i-ig", name: "FMT", providerIdentifier: "instagram-standalone", refreshNeeded: true },
    { id: "i-rd", name: "Reddit", identifier: "reddit" },
    { name: "sans id", identifier: "x" },
  ];

  it("normalisation, réseau déduit de l'identifiant", () => {
    const list = normalizeIntegrations({ integrations: raw });
    expect(list).toHaveLength(4);
    expect(list[0]).toMatchObject({ id: "i-yt", network: "youtube", avatar: "https://x/yt.png", profile: "followmetravel", customer: "Agence" });
    expect(list[1]).toMatchObject({ network: "linkedin", disabled: true });
    expect(list[2]).toMatchObject({ network: "instagram", refreshNeeded: true });
    expect(list[3].network).toBeNull();
    expect(integrationsFor(list, "linkedin").map((i) => i.id)).toEqual(["i-li"]);
    expect(integrationLabel(list[0])).toBe("Follow Me Travel (@followmetravel)");
    expect(networkOfIdentifier("X")).toBe("x");
  });

  it("chemin effectif d'un réseau", () => {
    const integrations = normalizeIntegrations(raw);
    const settings = (providers, extra = {}) => ({ postizApiKeySet: true, ...extra, providers: normalizeProviders({ providers }, NETS) });
    // En direct : compte connecté requis.
    expect(networkRoute("facebook", { accounts: [{ network: "facebook", status: "connected", name: "FMT" }] })).toMatchObject({ provider: "direct", mode: "auto", account: { name: "FMT" } });
    expect(networkRoute("tiktok", { accounts: [] })).toMatchObject({ provider: "direct", mode: "manual" });
    // Via Postiz.
    const yt = networkRoute("youtube", { settings: settings({ youtube: { provider: "postiz", postizIntegrationId: "i-yt" } }), integrations });
    expect(yt).toMatchObject({ provider: "postiz", mode: "auto", account: { name: "Follow Me Travel", username: "followmetravel" }, issue: null });
    expect(routeShort(yt)).toBe("Postiz");
    expect(networkRoute("youtube", { settings: settings({ youtube: { provider: "postiz", postizIntegrationId: "i-yt" } }, { postizApiKeySet: false }), integrations }).mode).toBe("manual");
    expect(networkRoute("youtube", { settings: settings({ youtube: { provider: "postiz" } }), integrations }).issue).toMatch(/Choisissez le compte/);
    expect(networkRoute("youtube", { settings: settings({ youtube: { provider: "postiz", postizIntegrationId: "disparu" } }), integrations }).mode).toBe("manual");
    expect(networkRoute("youtube", { settings: settings({ youtube: { provider: "postiz", postizIntegrationId: "disparu" } }), integrations: null }).mode).toBe("auto");
    expect(networkRoute("linkedin", { settings: settings({ linkedin: { provider: "postiz", postizIntegrationId: "i-li" } }), integrations })).toMatchObject({ mode: "auto", issue: expect.stringMatching(/désactivé/) });
    // À la main.
    const manual = networkRoute("facebook", { accounts: [{ network: "facebook", status: "connected" }], settings: settings({ facebook: { provider: "manual" } }) });
    expect(manual).toMatchObject({ provider: "manual", mode: "manual" });
    expect(routeShort(manual)).toBe("Manuel");
  });

  it("adresse de l'interface et de l'API Postiz", () => {
    expect(postizAppUrl("https://api.postiz.com/public/v1")).toBe(POSTIZ_APP_URL);
    expect(postizAppUrl("")).toBe(POSTIZ_APP_URL);
    expect(postizAppUrl("https://postiz.agence.ma/api/public/v1")).toBe("https://postiz.agence.ma");
    expect(postizUrlError("https://api.postiz.com/public/v1")).toBeNull();
    expect(postizUrlError("http://postiz.local/api")).toMatch(/https/);
    expect(postizUrlError("pas une url")).toMatch(/invalide/);
  });
});

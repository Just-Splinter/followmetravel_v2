import { describe, expect, it, vi } from "vitest";
import { CatalogCleanupService } from "../src/collections/catalog-cleanup.service";
import { SeoService } from "../src/seo/seo.service";
import { admin, approved, auditText, draft, setup } from "./social.helpers";

describe("SocialService.retirePage (page du site supprimée)", () => {
  it("posts non publiés supprimés, posts publiés gardés avec liens courts redirigés (UTM conservés)", async () => {
    const env = setup();
    const d = await draft(env); // /voyages/pkg-bali/bali-evasion
    const pub = await approved(env, { networks: ["instagram"] });
    await env.social.markPublished(pub.targets[0].id, { externalUrl: "https://www.instagram.com/p/ABC/" }, admin);
    const other = await draft(env, { linkUrl: "/voyages/pkg-bali-2/autre" }); // préfixe proche : intact
    const omra = await draft(env, { linkUrl: "/omra" });

    const out = await env.social.retirePage("/voyages/pkg-bali", "/search", "Package « Bali »", admin);
    expect(out).toEqual({ deleted: 1, redirected: 1 });

    await expect(env.social.getPost(d.id)).rejects.toMatchObject({ status: 404 });
    expect(env.db.t("social_links").filter((l) => l.post_id === d.id)).toHaveLength(0);
    expect((await env.social.getPost(pub.id)).status).toBe("published");
    const [link] = env.db.t("social_links").filter((l) => l.post_id === pub.id);
    const target = new URL(link.target_url);
    expect(target.pathname).toBe("/search");
    expect(target.searchParams.get("utm_source")).toBeTruthy();
    expect((await env.social.getPost(other.id)).status).toBe("draft");
    expect((await env.social.getPost(omra.id)).status).toBe("draft");
    expect(auditText(env)).toContain("1 post(s) non publié(s) supprimé(s), 1 lien(s) court(s) redirigé(s)");
  });

  it("post programmé (validé) : supprimé lui aussi, il publierait un lien mort", async () => {
    const env = setup();
    const p = await approved(env);
    expect(await env.social.retirePage("/voyages/pkg-bali", "/search", "Package", admin)).toEqual({ deleted: 1, redirected: 0 });
    await expect(env.social.getPost(p.id)).rejects.toMatchObject({ status: 404 });
  });

  it("aucun post concerné : rien n'est journalisé", async () => {
    const env = setup();
    await draft(env, { linkUrl: "/omra" });
    env.audit.record.mockClear();
    expect(await env.social.retirePage("/voyages/zzz", "/search", "Package", admin)).toEqual({ deleted: 0, redirected: 0 });
    expect(env.audit.record).toHaveBeenCalledTimes(0);
  });
});

describe("SeoService.forgetPage", () => {
  it("efface la surcharge et les propositions en attente, journalise, prévient IndexNow", async () => {
    const query = vi.fn(async (sql: string) => ({ rows: [], rowCount: sql.includes("seo_overrides") ? 1 : 2 }));
    const audit = { record: vi.fn(async () => {}) };
    const seo = new SeoService({ query } as never, {} as never, {} as never, {} as never, audit as never, { seo: { siteUrl: "https://x" } } as never);
    const ping = vi.spyOn(seo, "notifyIndexNow").mockImplementation(() => {});
    expect(await seo.forgetPage("package:p1", "/voyages/p1/bali", admin)).toEqual({ override: true, proposals: 2 });
    expect(query.mock.calls.map((c) => c[0])).toEqual([
      "DELETE FROM seo_overrides WHERE key = $1",
      "DELETE FROM seo_proposals WHERE key = $1 AND status = 'pending'",
    ]);
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({ documentId: "package:p1", action: "delete" }));
    expect(ping).toHaveBeenCalledWith(["/voyages/p1/bali"]);
  });
});

describe("SeoService.sweepOrphans", () => {
  it("retire les clés package:/destination: dont le document n'existe plus, garde les autres", async () => {
    const query = vi.fn(async (sql: string, params?: unknown[]) => {
      if (sql.startsWith("SELECT key")) return { rows: [{ key: "package:gone" }, { key: "package:alive" }, { key: "destination:d-gone" }, { key: "omra" }, { key: "home" }], rowCount: 5 };
      if (sql.startsWith("SELECT id")) return { rows: params?.[0] === "products" ? [{ id: "alive" }] : [], rowCount: 1 };
      return { rows: [], rowCount: 1 };
    });
    const seo = new SeoService({ query } as never, {} as never, {} as never, {} as never, {} as never, { seo: { siteUrl: "https://x" } } as never);
    expect(await seo.sweepOrphans()).toEqual(["package:gone", "destination:d-gone"]);
    const deletes = query.mock.calls.filter((c) => String(c[0]).startsWith("DELETE"));
    expect(deletes.map((c) => c[1])).toEqual([["package:gone"], ["package:gone"], ["destination:d-gone"], ["destination:d-gone"]]);
  });
});

describe("CatalogCleanupService", () => {
  const make = () => {
    const seo = { forgetPage: vi.fn(async () => ({ override: false, proposals: 0 })) };
    const social = { retirePage: vi.fn(async () => ({ deleted: 0, redirected: 0 })) };
    const docs = { onDeleted: vi.fn() };
    const svc = new CatalogCleanupService(docs as never, seo as never, social as never);
    svc.onModuleInit();
    return { svc, seo, social, docs };
  };

  it("package : SEO de package:<id> et posts de /voyages/<id> ; inscrit au démarrage", async () => {
    const { svc, seo, social, docs } = make();
    expect(docs.onDeleted).toHaveBeenCalledTimes(1);
    await svc.cleanup("products", "p 1", { title: "Bali Évasion", data: "{}" }, admin);
    expect(seo.forgetPage).toHaveBeenCalledWith("package:p 1", "/voyages/p%201/bali-evasion", admin);
    expect(social.retirePage).toHaveBeenCalledWith("/voyages/p%201", "/search", "Package « Bali Évasion »", admin);
  });

  it("destination : SEO destination:<id> et /voyages-organises/<slug>", async () => {
    const { svc, seo, social } = make();
    await svc.cleanup("destinations", "d1", { name: "Indonésie" }, admin);
    expect(seo.forgetPage).toHaveBeenCalledWith("destination:d1", "/voyages-organises/indonesie", admin);
    expect(social.retirePage).toHaveBeenCalledWith("/voyages-organises/indonesie", "/search", "Destination « Indonésie »", admin);
  });

  it("Omra, réglages du site, autres collections : rien", async () => {
    const { svc, seo, social } = make();
    await svc.cleanup("products", "o1", { title: "Omra", data: JSON.stringify({ kind: "omra" }) }, admin);
    await svc.cleanup("products", "h1", { data: JSON.stringify({ kind: "hero-slide" }) }, admin);
    await svc.cleanup("clients", "c1", {}, admin);
    expect(seo.forgetPage).not.toHaveBeenCalled();
    expect(social.retirePage).not.toHaveBeenCalled();
  });
});

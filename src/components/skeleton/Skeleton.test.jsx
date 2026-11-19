import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { Skeleton, SkeletonLines, SkeletonRegion } from "./Skeleton";
import { SitePageSkeleton, SiteTripSkeleton, SiteGridSkeleton, SiteDossierSkeleton, SiteAuthSkeleton } from "./SiteSkeletons";
import {
  AdminPageSkeleton, AdminShellSkeleton, AdminTableSkeleton, AdminFormSkeleton, AdminDetailSkeleton, AdminListSkeleton,
  AdminBoardSkeleton, AdminCardsSkeleton, AdminOverviewSkeleton, AdminThreadSkeleton, AdminThumbsSkeleton,
} from "./AdminSkeletons";
import { Loading } from "../ops/OpsUI";
import { routeSkeletonKind, siteSkeletonVariant } from "./skeletonRoutes";

const html = (el) => renderToStaticMarkup(el);
const count = (s, needle) => s.split(needle).length - 1;

describe("Skeleton (primitives)", () => {
  it("rend une forme masquée aux lecteurs d'écran, ligne par défaut", () => {
    const s = html(<Skeleton />);
    expect(s).toContain('aria-hidden="true"');
    expect(s).toContain('class="sk sk--line"');
  });

  it("variantes bloc, cercle, pastille et dimensions en px", () => {
    expect(html(<Skeleton variant="block" height={120} />)).toContain("sk--block");
    expect(html(<Skeleton variant="pill" />)).toContain("sk--pill");
    const circle = html(<Skeleton variant="circle" width={32} />);
    expect(circle).toContain("sk--circle");
    expect(circle).toContain("width:32px");
    expect(circle).toContain("height:32px");
    expect(html(<Skeleton width="60%" radius={4} />)).toContain("width:60%;border-radius:4px");
  });

  it("paragraphe : n lignes, la dernière plus courte", () => {
    const s = html(<SkeletonLines lines={3} />);
    expect(count(s, "sk--line")).toBe(3);
    expect(s).toContain("width:62%");
  });
});

describe("SkeletonRegion (accessibilité)", () => {
  it("aria-busy, statut annoncé et formes masquées", () => {
    const s = html(<SkeletonRegion><Skeleton /></SkeletonRegion>);
    expect(s).toMatch(/^<div class="sk-region sk-region--admin" aria-busy="true">/);
    expect(s).toContain('<span class="sk-sr" role="status">Chargement…</span>');
    expect(s).toContain('<div aria-hidden="true"><span aria-hidden="true" class="sk sk--line"');
  });

  it("libellé dans la langue de la page et ton du site", () => {
    const s = html(<SkeletonRegion tone="site" label="Loading…" />);
    expect(s).toContain("sk-region--site");
    expect(s).toContain('role="status">Loading…<');
  });

  it("animated={false} : classe sans reflet (comme prefers-reduced-motion)", () => {
    expect(html(<SkeletonRegion animated={false} />)).toContain("sk-region--still");
    expect(html(<SkeletonRegion />)).not.toContain("sk-region--still");
  });
});

describe("Gabarits du site public", () => {
  it("page entière : en-tête + région accessible, une seule annonce", () => {
    const s = html(<SitePageSkeleton label="جارٍ التحميل…" />);
    expect(s).toContain("mk sk-site-page");
    expect(s).toContain("sk-site-head");
    expect(s).toContain("sk-site-grid");
    expect(count(s, 'role="status"')).toBe(1);
    expect(s).toContain("جارٍ التحميل…");
  });

  it.each([
    ["trip", "sk-site-mosaic"],
    ["profile", "sk-site-pf"],
    ["dossier", "sk-site-timeline"],
    ["booking", "sk-site-bk-grid"],
    ["grid", "sk-site-grid"],
  ])("variante %s", (variant, cls) => {
    expect(html(<SitePageSkeleton variant={variant} />)).toContain(cls);
  });

  it("contenus seuls (sous le vrai en-tête) : sans en-tête simulé", () => {
    for (const el of [<SiteTripSkeleton key="t" />, <SiteDossierSkeleton key="d" />]) {
      const s = html(el);
      expect(s).toContain('aria-busy="true"');
      expect(s).not.toContain("sk-site-head");
    }
    const grid = html(<SiteGridSkeleton count={4} />);
    expect(count(grid, "sk-site-gcard\"")).toBe(4);
    expect(html(<SiteGridSkeleton view="list" count={2} />)).toContain("sk-site-lcard");
    expect(html(<SiteAuthSkeleton />)).toContain("mk-login");
  });
});

describe("Gabarits du dashboard", () => {
  it("page : titre, indicateurs, barre d'outils et lignes", () => {
    const s = html(<AdminPageSkeleton rows={3} cols={4} />);
    expect(s).toContain("sk-region--admin");
    expect(count(s, 'class="sk-adm-kpi"')).toBe(4);
    expect(s).toContain("sk-adm-bar");
    // en-tête de tableau + 3 lignes
    expect(count(s, 'class="sk-adm-tr"')).toBe(3);
    expect(count(s, "sk-adm-tr--head")).toBe(1);
  });

  it("page sans indicateurs, en formulaire", () => {
    const s = html(<AdminPageSkeleton kpis={0} variant="form" />);
    expect(s).not.toContain("sk-adm-kpi");
    expect(s).toContain("sk-adm-section");
  });

  it("coquille, tableau, liste, formulaire, détail", () => {
    expect(html(<AdminShellSkeleton />)).toContain("sk-adm-side");
    expect(html(<AdminTableSkeleton header={false} rows={2} />)).not.toContain("sk-adm-tr--head");
    expect(count(html(<AdminListSkeleton rows={3} avatar={false} />), "sk--circle")).toBe(0);
    expect(count(html(<AdminFormSkeleton sections={3} />), "sk-adm-section")).toBe(3);
    expect(html(<AdminDetailSkeleton />)).toContain("sk-adm-kv");
  });
});

describe("Loading (cartes des pages de gestion)", () => {
  it("lignes de tableau par défaut, libellé annoncé", () => {
    const s = html(<Loading label="Chargement des pages…" rows={2} cols={3} />);
    expect(s).toContain('aria-busy="true"');
    expect(s).toContain("Chargement des pages…");
    expect(count(s, 'class="sk-adm-tr"')).toBe(2);
  });

  it.each([
    ["list", "sk-adm-li"],
    ["form", "sk-adm-section"],
    ["detail", "sk-adm-kv"],
    ["kpis", "sk-adm-kpi"],
    ["board", "sk-adm-col"],
  ])("variante %s", (variant, cls) => {
    expect(html(<Loading variant={variant} />)).toContain(cls);
  });

  it("spinner : opération longue, libellé visible", () => {
    const s = html(<Loading variant="spinner" label="Rédaction en cours" />);
    expect(s).toContain('role="status"');
    expect(s).toContain("res-spinner");
    expect(s).not.toContain("sk-region");
  });
});

describe("Autres gabarits du dashboard", () => {
  it("cartes, vue d'ensemble, fil, vignettes", () => {
    expect(count(html(<AdminCardsSkeleton count={3} />), 'class="sk-adm-cardi"')).toBe(3);
    expect(count(html(<AdminOverviewSkeleton kpis={6} />), 'class="sk-adm-kpi"')).toBe(6);
    expect(count(html(<AdminThreadSkeleton />), "sk-adm-bubble ")).toBe(5);
    expect(count(html(<AdminThumbsSkeleton count={4} />), "sk--block")).toBe(4);
    expect(count(html(<AdminBoardSkeleton columns={3} />), 'class="sk-adm-col"')).toBe(3);
  });
});

describe("Squelette d'une route", () => {
  it("dashboard, connexion ou site public", () => {
    expect(routeSkeletonKind("/dashboard")).toBe("dashboard");
    expect(routeSkeletonKind("/dashboard/reservations")).toBe("dashboard");
    expect(routeSkeletonKind("/login")).toBe("auth");
    expect(routeSkeletonKind("/auth/callback")).toBe("auth");
    expect(routeSkeletonKind("/dashboarding")).toBe("site");
    expect(routeSkeletonKind("/")).toBe("site");
  });

  it("gabarit public le plus proche", () => {
    expect(siteSkeletonVariant("/voyages/abc/turquie")).toBe("trip");
    expect(siteSkeletonVariant("/packages/view")).toBe("trip");
    expect(siteSkeletonVariant("/reserver/abc")).toBe("booking");
    expect(siteSkeletonVariant("/omra/reserver/abc")).toBe("booking");
    expect(siteSkeletonVariant("/dossier/r1")).toBe("dossier");
    expect(siteSkeletonVariant("/profil")).toBe("profile");
    expect(siteSkeletonVariant("/search")).toBe("grid");
    expect(siteSkeletonVariant("/voyages-organises/turquie")).toBe("grid");
    expect(siteSkeletonVariant("/contact")).toBe("page");
    expect(siteSkeletonVariant("/omra")).toBe("page");
  });
});

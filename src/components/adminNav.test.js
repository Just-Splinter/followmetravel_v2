// Navigation en deux modes (docs/rapports/dashboard-deux-modes.html) : Admin pour la gestion,
// Console pour la configuration, réservée au gérant.
import { afterEach, describe, expect, it, vi } from "vitest";
import { ADMIN_GROUPS, CONSOLE_GROUPS, LEGACY, TABS_OF, allNavItems, findNav, groupsOf, lastPathOf, modeOf, rememberPath, resolvedPath } from "./adminNav";

describe("navigation du back-office en deux modes", () => {
  it("mode d'un chemin : /console → Console, le reste → Admin", () => {
    expect(modeOf("/console/agence")).toBe("console");
    expect(modeOf("/console")).toBe("console");
    expect(modeOf("/dashboard/home")).toBe("admin");
    expect(modeOf("/consoles")).toBe("admin");
  });

  it("la Console est réservée au gérant ; chaque entrée a une adresse de son mode, sans doublon", () => {
    for (const g of CONSOLE_GROUPS) for (const i of g.items) {
      expect(i.roles).toEqual(["admin"]);
      expect(i.to.startsWith("/console/")).toBe(true);
    }
    for (const g of ADMIN_GROUPS) for (const i of g.items) expect(i.to.startsWith("/dashboard/")).toBe(true);
    const paths = allNavItems().map((i) => i.to);
    expect(new Set(paths).size).toBe(paths.length);
  });

  it("fil d'Ariane : mode, groupe et entrée, sous-pages comprises", () => {
    expect(findNav("/console/agence")).toMatchObject({ mode: "console", group: { label: "Agence" }, item: { label: "Fiche agence" } });
    expect(findNav("/dashboard/packages/123")).toMatchObject({ mode: "admin", item: { label: "Packages" } });
    expect(findNav("/dashboard/notifications")?.item.label).toBe("Mes notifications");
    expect(findNav("/dashboard/inconnu")).toBeNull();
  });

  it("décisions du gérant : hôtels au Catalogue, textes du site dans Marketing, configuration hors Admin", () => {
    const admin = groupsOf("admin");
    const labelOf = (to) => admin.find((g) => g.items.some((i) => i.to === to))?.label;
    expect(labelOf("/dashboard/hotel")).toBe("Catalogue");
    expect(labelOf("/dashboard/contenu")).toBe("Marketing");
    for (const old of ["/dashboard/settings", "/dashboard/mail", "/dashboard/equipe", "/dashboard/journal"]) expect(findNav(old)).toBeNull();
  });

  it("anciennes adresses : chaque onglet ou rubrique déplacé mène à une entrée existante", () => {
    for (const map of Object.values(LEGACY)) for (const to of Object.values(map)) expect(findNav(to), to).not.toBeNull();
  });

  it("chaque onglet d'une page mixte n'est qu'à une seule place", () => {
    const pairs = [["adminWhatsapp", "consoleWhatsapp", "consoleAgent"], ["adminReseaux", "consoleReseaux"], ["adminSeo", "consoleSeo"], ["agencyMain", "agencyBooking", "agencyMobile"]];
    for (const keys of pairs) {
      const all = keys.flatMap((k) => TABS_OF[k]);
      expect(new Set(all).size).toBe(all.length);
    }
  });
});

describe("sélecteur Admin / Console : dernier écran de chaque mode", () => {
  const store = new Map();
  vi.stubGlobal("localStorage", { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)) });
  afterEach(() => store.clear());

  it("adresse redirigée vers l'autre mode : page d'arrivée connue", () => {
    expect(resolvedPath("/dashboard/seo?tab=indexation")).toBe("/console/referencement");
    expect(resolvedPath("/console/referencement?tab=agent")).toBe("/dashboard/seo");
    expect(resolvedPath("/dashboard/whatsapp?tab=automatisations")).toBe("/console/whatsapp");
    expect(resolvedPath("/dashboard/settings?rubrique=contact")).toBe("/dashboard/contenu");
    expect(resolvedPath("/dashboard/settings")).toBe("/console/agence");
    expect(resolvedPath("/dashboard/whatsapp?tab=inbox")).toBe("/dashboard/whatsapp");
    expect(resolvedPath("/console/referencement?tab=indexation")).toBe("/console/referencement");
  });

  it("une adresse Admin qui renvoie en Console n'est jamais retenue : « Admin » ne reste pas bloqué", () => {
    rememberPath("/dashboard/clients", "?q=sara");
    rememberPath("/dashboard/seo", "?tab=indexation");
    expect(lastPathOf("admin")).toBe("/dashboard/clients?q=sara");
    // Valeur déjà enregistrée par une version précédente : ignorée.
    store.set("adm-last-admin", "/dashboard/seo?tab=indexation");
    expect(lastPathOf("admin")).toBe("/dashboard/home");
    rememberPath("/console/referencement", "?tab=indexation");
    expect(lastPathOf("console")).toBe("/console/referencement?tab=indexation");
  });
});

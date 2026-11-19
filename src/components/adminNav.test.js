// Navigation en deux modes (docs/rapports/dashboard-deux-modes.html) : Admin pour la gestion,
// Console pour la configuration, réservée au gérant.
import { describe, expect, it } from "vitest";
import { ADMIN_GROUPS, CONSOLE_GROUPS, LEGACY, TABS_OF, allNavItems, findNav, groupsOf, modeOf } from "./adminNav";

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

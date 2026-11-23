import { describe, expect, it } from "vitest";
import { cleanNodes, parseSvgBody } from "./svgNodes";
import { hasIcon, iconName, iconNodes, safeColor } from "./iconUtils";
import { TRAVEL_ICON_NODES } from "./travelIcons.gen";
import { EMOJI_TO_ICON, TRAVEL_GROUPS } from "./travelCatalog";

describe("dessin des icônes (données, pas de HTML)", () => {
  it("lit un corps Tabler : chemin seul et groupe", () => {
    expect(parseSvgBody('<path fill="none" stroke="currentColor" stroke-width="2" d="M1 2h3"/>')).toEqual([["path", { fill: "none", stroke: "currentColor", "stroke-width": "2", d: "M1 2h3" }]]);
    const g = parseSvgBody('<g fill="none" stroke="currentColor"><path d="M3 9h18"/><circle cx="12" cy="12" r="3"/></g>');
    expect(g).toEqual([["g", { fill: "none", stroke: "currentColor" }, [["path", { d: "M3 9h18" }], ["circle", { cx: "12", cy: "12", r: "3" }]]]]);
  });
  it("rien d'injectable : balises et attributs hors liste, url(), javascript", () => {
    const nodes = parseSvgBody('<script>alert(1)</script><path d="M1 1" onload="alert(1)" fill="url(#x)" style="x"/><image href="javascript:alert(1)"/><foreignObject><div/></foreignObject>');
    expect(nodes).toEqual([["path", { d: "M1 1" }]]);
    expect(cleanNodes([["path", { d: "M0 0", stroke: "red\" onmouseover=\"x" }], ["a", { href: "x" }], "texte", null])).toEqual([["path", { d: "M0 0" }]]);
    expect(cleanNodes("pas un tableau")).toEqual([]);
  });
});

describe("icône d'un contenu", () => {
  it("Tabler, emoji d'avant reconnu, emoji inconnu", () => {
    expect(iconName("tabler:plane")).toBe("plane");
    expect(iconName("✈️")).toBe("plane");
    expect(iconName("🦄")).toBe("");
    expect(iconNodes("✅")).toBe(TRAVEL_ICON_NODES["circle-check"]);
    expect(hasIcon("🦄")).toBe(false);
    expect(hasIcon("", [["path", { d: "M0 0" }]])).toBe(true);
  });
  it("le dessin enregistré prime ; couleur #rrggbb seulement", () => {
    expect(iconNodes("tabler:plane", [["circle", { r: "2" }]])).toEqual([["circle", { r: "2" }]]);
    expect(safeColor("#F9871D")).toBe("#F9871D");
    expect(safeColor("red; background:url(x)")).toBe("");
  });
  it("tout le jeu Voyage et tous les emojis connus ont un dessin embarqué", () => {
    for (const [name] of TRAVEL_GROUPS.flatMap((g) => g.icons)) expect(TRAVEL_ICON_NODES[name]?.length, name).toBeGreaterThan(0);
    for (const name of Object.values(EMOJI_TO_ICON)) expect(TRAVEL_ICON_NODES[name]?.length, name).toBeGreaterThan(0);
  });
});

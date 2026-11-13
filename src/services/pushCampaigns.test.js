import { describe, expect, it } from "vitest";
import { campaignActions, catalogueImages, destinationNames, linkOptions, moroccoLocal, rate, segmentLabel, validateCampaign } from "./pushCampaigns";

describe("campagnes push (dashboard)", () => {
  it("droits : le conseiller prépare et soumet, l'admin valide, programme et annule", () => {
    const draft = { status: "draft", createdById: "agent" };
    expect(campaignActions({ status: "new" }, { isAdmin: false, userId: "agent" })).toMatchObject({ save: true, submit: true, approve: false, test: false });
    expect(campaignActions(draft, { isAdmin: false, userId: "agent" })).toMatchObject({ save: true, submit: true, approve: false, remove: true });
    expect(campaignActions(draft, { isAdmin: false, userId: "autre" })).toMatchObject({ save: false, submit: false, remove: false });
    expect(campaignActions({ status: "pending", createdById: "agent" }, { isAdmin: true, userId: "admin" })).toMatchObject({ approve: true, cancel: true });
    expect(campaignActions({ status: "scheduled" }, { isAdmin: false, userId: "agent" })).toMatchObject({ edit: false, cancel: false });
    expect(campaignActions({ status: "sent" }, { isAdmin: true, userId: "admin" })).toMatchObject({ edit: false, approve: false, cancel: false, remove: false });
  });

  it("validation : mêmes règles que l'API", () => {
    expect(validateCampaign({ title: "Omra", body: "", linkPath: "/omra", segment: { kind: "all" } })).toEqual({});
    const e = validateCampaign({ title: "", linkPath: "https://x.ma", image: "http://x", segment: { kind: "destination", destinations: [] } });
    expect(Object.keys(e).sort()).toEqual(["image", "linkPath", "segment", "title"]);
    expect(validateCampaign({ title: "T", linkPath: "/", segment: { kind: "departure" } }).segment).toBeTruthy();
  });

  it("libellés de segment, liens et images du catalogue", () => {
    const names = destinationNames([{ $id: "d1", name: "Turquie" }], { destinations: [{ entityId: "d2", label: "Égypte" }] });
    expect(segmentLabel({ kind: "destination", destinations: ["d1", "d2", "pays:japon"], langs: ["fr"] }, names)).toBe("Turquie, Égypte, Japon · FR");
    expect(segmentLabel({ kind: "departure", travelStart: "2027-03-12" })).toBe("Clients du départ du 12 mars 2027");
    expect(segmentLabel({})).toBe("Tous les abonnés aux offres");
    const links = linkOptions({ pages: [{ path: "/voyages-organises/turquie", label: "Turquie", type: "destination" }, { path: "/omra", label: "Omra" }] });
    expect(links.map((l) => l.path)).toEqual(["/", "/omra", "/search", "/voyages-organises/turquie"]);
    const imgs = catalogueImages(
      [{ title: "Bali", data: JSON.stringify({ heroBg: "https://m.ma/bali.jpg" }) }, { title: "x", data: "{" }],
      [{ name: "Turquie", emoji: "https://m.ma/t.jpg" }, { name: "Local", emoji: "/x.jpg" }],
    );
    expect(imgs).toEqual([{ url: "https://m.ma/t.jpg", label: "Turquie" }, { url: "https://m.ma/bali.jpg", label: "Bali" }]);
  });

  it("heure du Maroc et taux", () => {
    expect(moroccoLocal(0, Date.parse("2026-12-01T09:00:00Z"))).toBe("2026-12-01T10:00");
    expect(moroccoLocal(90, Date.parse("2026-12-01T09:00:00Z"))).toBe("2026-12-01T11:30");
    expect(rate(5, 20)).toBe(25);
    expect(rate(3, 0)).toBe(0);
  });
});

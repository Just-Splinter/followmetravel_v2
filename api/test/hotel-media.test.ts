import { describe, expect, it } from "vitest";
import { hotelMediaOf } from "../src/booking/hotel-media";
import { departureOn, tripCards, type Pkg, type TripContext } from "../src/booking/stay";
import { prebook, setup } from "./booking.helpers";

describe("hotelMediaOf : photos de la fiche hôtel", () => {
  it("galerie ordonnée, couverture = première, alt gardé, doublons et adresses douteuses écartés", () => {
    const m = hotelMediaOf({
      image: "https://m.test/old.jpg",
      gallery: [{ url: "https://m.test/a.jpg", alt: " Façade " }, "https://m.test/b.jpg", { url: "https://m.test/a.jpg" }, { url: "javascript:alert(1)" }, { url: "data:image/png;base64,xx" }, { url: "//evil.test/x.jpg" }],
    });
    expect(m.photo).toBe("https://m.test/a.jpg");
    expect(m.photos).toEqual([{ url: "https://m.test/a.jpg", alt: "Façade" }, { url: "https://m.test/b.jpg", alt: "" }]);
  });
  it("fiche d'avant la galerie : l'ancien champ image devient la seule photo ; sans rien : null", () => {
    expect(hotelMediaOf({ image: "https://m.test/old.jpg" })).toEqual({ photo: "https://m.test/old.jpg", photos: [{ url: "https://m.test/old.jpg", alt: "" }], rooms: {} });
    expect(hotelMediaOf(null)).toEqual({ photo: null, photos: [], rooms: {} });
    expect(hotelMediaOf({ gallery: "pas du json", image: "" })).toEqual({ photo: null, photos: [], rooms: {} });
  });
  it("chambres : première photo et description par type canonique ; JSON texte accepté ; types inconnus ignorés", () => {
    const m = hotelMediaOf({ roomMedia: JSON.stringify({ double: { photos: [{ url: "https://m.test/d1.jpg" }, { url: "https://m.test/d2.jpg" }], description: " Lit queen, 25 m² " }, triple: { photos: [], description: "" }, suite: { photos: [{ url: "https://m.test/s.jpg" }] } }) });
    expect(m.rooms).toEqual({ double: { photo: "https://m.test/d1.jpg", description: "Lit queen, 25 m²" } });
  });
});

describe("stay-options : photos de l'hôtel et des chambres (contrat additif)", () => {
  it("hôtel : photo (couverture) et photos (galerie) ; chambres : photo et description par type", async () => {
    const { svc } = setup();
    const out = await svc.stayOptions("p1", { date: "2026-12-13", adults: "3" });
    const h1 = out.hotels.find((h) => h.hotelId === "h1")!;
    expect(h1.photo).toBe("https://media.test/h1.jpg");
    expect(h1.photos).toEqual([{ url: "https://media.test/h1.jpg", alt: "Façade" }, { url: "https://media.test/h1-pool.jpg", alt: "" }]);
    const triple = h1.options.find((o) => o.key === "Triple:1")!;
    expect(triple.rooms).toEqual([{ type: "Triple", qty: 1, capacity: 3, label: "Triple", photo: null, description: "Trois lits simples" }]);
    const dblSgl = h1.options.find((o) => o.key === "Double:1|Single:1")!;
    expect(dblSgl.rooms).toEqual([
      { type: "Double", qty: 1, capacity: 2, label: "Double", photo: "https://media.test/h1-dbl.jpg", description: "Lit queen, 25 m²" },
      { type: "Single", qty: 1, capacity: 1, label: "Single", photo: null, description: null },
    ]);
    // Hôtel sans fiche photo : rien d'inventé (pas de photo du voyage à la place).
    const h2 = out.hotels.find((h) => h.hotelId === "h2")!;
    expect(h2).toMatchObject({ photo: null, photos: [] });
    expect(h2.options.every((o) => o.rooms.every((r) => r.photo === null && r.description === null))).toBe(true);
  });
  it("le dossier enregistre les chambres sans photo ni description", async () => {
    const { svc, repo } = setup();
    const { id } = await svc.create(prebook({}), null);
    const request = repo.get(id).request as { rooms: Record<string, unknown>[] };
    expect(request.rooms.length).toBeGreaterThan(0);
    for (const r of request.rooms) expect(Object.keys(r).sort()).toEqual(["capacity", "label", "qty", "type"]);
  });
});

describe("cartes : colonnes abrégées et circuit", () => {
  const TODAY = "2026-11-19";
  const media = new Map([
    ["m1", hotelMediaOf({ gallery: [{ url: "https://m.test/m1.jpg" }], roomMedia: { double: { photos: [{ url: "https://m.test/m1-dbl.jpg" }], description: "Grand lit" }, triple: { description: "Lit double + simple" } } })],
    ["c2", hotelMediaOf({ gallery: [{ url: "https://m.test/c2.jpg" }] })],
  ]);
  const ctx = (pkg: Pkg): TripContext => ({ pkg, departure: departureOn(pkg, "2026-12-13", TODAY)!, adults: 2, ages: [], infantMaxAge: 2, infantPrice: 0, held: new Map(), media });

  it("« DBL / pers. » et « TRPL / pers. » retrouvent les photos double et triple de la fiche", () => {
    const pkg: Pkg = {
      hotelCategories: [{ label: "Confort", tableHeaders: ["Hôtel", "Ville", "Nuits", "★", "DBL / pers.", "TRPL / pers.", "single"], hotels: [{ hotelId: "m1", name: "The Marmaray", cols: ["7750", "7600", "9800"] }] }],
      departureDates: [{ id: "d1", from: "13/12", to: "20/12" }],
    };
    const [card] = tripCards(ctx(pkg));
    expect(card).toMatchObject({ photo: "https://m.test/m1.jpg", photos: [{ url: "https://m.test/m1.jpg", alt: "" }] });
    expect(card.roomMedia).toEqual({ double: { photo: "https://m.test/m1-dbl.jpg", description: "Grand lit" }, triple: { photo: null, description: "Lit double + simple" } });
  });
  it("circuit de plusieurs hôtels : couverture de la première étape, pas de galerie ni de chambres", () => {
    const pkg: Pkg = {
      hotelCategories: [{ label: "Découverte", mode: "circuit", tableHeaders: ["Hôtel", "Ville", "Nuits", "★", "Triple", "Double", "Single", "2–5 ans"], hotels: [{ hotelId: "c2", name: "Inn", nights: 3, cols: ["", "5000", "", ""] }, { hotelId: "m1", name: "Cave", nights: 2, cols: ["", "3000", "", ""] }] }],
      departureDates: [{ id: "d1", from: "13/12", to: "20/12" }],
    };
    const [card] = tripCards(ctx(pkg));
    expect(card).toMatchObject({ hotelId: "circuit-0", photo: "https://m.test/c2.jpg", photos: [], roomMedia: {} });
  });
});

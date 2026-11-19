import { describe, expect, it } from "vitest";
import {
  catalogEntryFromRow, hotelCover, hotelGallery, hotelRoomMedia, linkCandidates, makeCover, mediaPatch, moveItem, photoCount, photoList, uploadProblem,
} from "./hotelMedia";

describe("hotelMedia", () => {
  it("galerie tolérante : JSON, chaînes, doublons, vides ; secours sur l'ancien champ image", () => {
    expect(photoList('[{"url":"a","alt":" Hall "},"b","a",{"url":""},null]')).toEqual([{ url: "a", alt: "Hall" }, { url: "b", alt: "" }]);
    expect(photoList("pas du json")).toEqual([]);
    expect(hotelGallery({ image: "old.jpg" })).toEqual([{ url: "old.jpg", alt: "" }]);
    expect(hotelGallery({ image: "old.jpg", gallery: [{ url: "new.jpg" }] })).toEqual([{ url: "new.jpg", alt: "" }]);
    expect(hotelCover({})).toBe("");
    expect(hotelCover({ gallery: [{ url: "c.jpg" }, { url: "d.jpg" }] })).toBe("c.jpg");
  });

  it("photos de chambre par type canonique, inconnus ignorés, compte total", () => {
    const doc = { gallery: [{ url: "h1" }, { url: "h2" }], roomMedia: { double: { photos: [{ url: "d1" }], description: " Lit queen, 25 m² " }, suite: { photos: [{ url: "x" }] } } };
    const rooms = hotelRoomMedia(doc);
    expect(Object.keys(rooms)).toEqual(["single", "double", "twin", "triple", "quad"]);
    expect(rooms.double).toEqual({ photos: [{ url: "d1", alt: "" }], description: "Lit queen, 25 m²" });
    expect(rooms.single).toEqual({ photos: [], description: "" });
    expect(photoCount(doc)).toBe(3);
    expect(photoCount(null)).toBe(0);
  });

  it("patch : image = couverture, alt vide retiré, types vides retirés", () => {
    const patch = mediaPatch(
      [{ url: "a", alt: "" }, { url: "b", alt: "Piscine" }],
      { double: { photos: [{ url: "d" }], description: "" }, triple: { photos: [], description: "" }, single: { photos: [], description: "Vue jardin" } }
    );
    expect(patch).toEqual({
      gallery: [{ url: "a" }, { url: "b", alt: "Piscine" }],
      image: "a",
      roomMedia: { double: { photos: [{ url: "d" }], description: "" }, single: { photos: [], description: "Vue jardin" } },
    });
    expect(mediaPatch([], {})).toEqual({ gallery: [], image: "", roomMedia: {} });
  });

  it("ordre : déplacer, mettre en couverture, bornes", () => {
    expect(moveItem(["a", "b", "c"], 0, 2)).toEqual(["b", "c", "a"]);
    expect(moveItem(["a", "b"], 0, 5)).toEqual(["a", "b"]);
    expect(makeCover(["a", "b", "c"], 2)).toEqual(["c", "a", "b"]);
  });

  it("envoi : formats et taille de l'API", () => {
    expect(uploadProblem({ name: "x.jpg", type: "image/jpeg", size: 1000 })).toBeNull();
    expect(uploadProblem({ name: "x.svg", type: "image/svg+xml", size: 10 })).toMatch(/format/);
    expect(uploadProblem({ name: "x.png", type: "image/png", size: 21 * 1024 * 1024 })).toMatch(/20 Mo/);
  });

  it("fiche créée depuis une ligne ; candidats au lien (même nom d'abord, accents ignorés)", () => {
    expect(catalogEntryFromRow({ name: " Golden Age ", city: "Istanbul", stars: "5" })).toEqual({ name: "Golden Age", city: "Istanbul", address: "", stars: 5, image: "", rooms: "[]" });
    const hotels = [{ $id: "1", name: "Autre", city: "Istanbul" }, { $id: "2", name: "Hôtel Élite", city: "Paris" }, { $id: "3", name: "Zeta", city: "Rome" }];
    expect(linkCandidates(hotels, { name: "hotel elite", city: "Istanbul" }).map((h) => h.$id)).toEqual(["2", "1", "3"]);
    expect(linkCandidates(hotels, {}, "rom").map((h) => h.$id)).toEqual(["3"]);
  });
});

import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("./i18n", () => ({ useLocale: () => ({ locale: "fr", isRTL: false }) }));
vi.mock("./hotelMedia.css", () => ({}));

const { default: HotelCover } = await import("./HotelGallery");

describe("HotelCover", () => {
  it("photos de la fiche : bouton qui ouvre la galerie, nombre de photos, chargement différé", () => {
    const html = renderToStaticMarkup(<HotelCover name="Golden Age" photos={[{ url: "https://x/a.jpg", alt: "Façade" }, { url: "https://x/b.jpg", alt: "" }]} />);
    expect(html).toContain('aria-label="Voir les photos de Golden Age (2)"');
    expect(html).toContain('aria-haspopup="dialog"');
    expect(html).toContain('loading="lazy"');
    expect(html).toContain("2 photos");
  });
  it("une seule photo : « Agrandir », sans compteur", () => {
    const html = renderToStaticMarkup(<HotelCover name="Golden Age" photos={[{ url: "https://x/a.jpg" }]} />);
    expect(html).toContain("Agrandir la photo de Golden Age");
    expect(html).not.toContain("photos</span>");
  });
  it("sans photo : visuel neutre, aucune image empruntée", () => {
    const html = renderToStaticMarkup(<HotelCover name="Golden Age" photos={[]}><em>Étape 1</em></HotelCover>);
    expect(html).toContain('role="img" aria-label="Photos de l&#x27;hôtel à venir"');
    expect(html).not.toContain("<img");
    expect(html).toContain("<em>Étape 1</em>");
  });
});

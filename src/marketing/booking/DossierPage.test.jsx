import { describe, it, expect, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { BOOKING_TEXT } from "./bookingI18n";

vi.mock("../../context/AuthContext", () => ({ useAuth: () => ({ user: null, loginWithGoogle() {} }) }));
vi.mock("../Header", () => ({ default: () => null }));
vi.mock("../Sections", () => ({ Footer: () => null }));
vi.mock("../usePageMeta", () => ({ usePageMeta() {} }));
vi.mock("../i18n", () => ({ useLocale: () => ({ t: (k) => BOOKING_TEXT.fr[k] ?? k, locale: "fr" }) }));

const { default: DossierPage } = await import("./DossierPage");

describe("DossierPage (premier rendu)", () => {
  it("affiche le squelette du dossier pendant le chargement", () => {
    const html = renderToStaticMarkup(
      <MemoryRouter initialEntries={["/dossier/r1?t=abc"]}>
        <Routes><Route path="/dossier/:id" element={<DossierPage />} /></Routes>
      </MemoryRouter>
    );
    expect(html).toContain("Votre dossier");
    // Squelette accessible : zone occupée, libellé annoncé, formes masquées.
    expect(html).toContain('aria-busy="true"');
    expect(html).toContain('role="status">Chargement de votre dossier…</span>');
    expect(html).toContain("sk-site-timeline");
  });
});

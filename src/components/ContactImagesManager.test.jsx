import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("../context/TravelDataContext", () => ({
  useTravelData: () => ({
    packages: [{ $id: "c1", data: JSON.stringify({ kind: "site-contact", images: ["https://media.example/office-1.webp", "", ""] }) }],
    packageActions: { update: vi.fn(), create: vi.fn() },
  }),
}));

const { default: ContactImagesManager } = await import("./ContactImagesManager");
const { imageProblem } = await import("../services/imageUpload");

describe("Page contact — photos de l'agence", () => {
  it("envoi de fichiers, plus de champ d'URL", () => {
    const html = renderToStaticMarkup(<ContactImagesManager />);
    expect((html.match(/type="file"/g) || []).length).toBe(3);
    expect(html).not.toContain('class="cms-input"');
    expect(html).toContain("Remplacer la photo");
    expect(html).toContain("https://media.example/office-1.webp");
    expect(html).toContain("Remettre l&#x27;image par défaut");
  });
});

describe("imageProblem", () => {
  it("accepte JPG / PNG / WebP, refuse le reste et les fichiers de plus de 20 Mo", () => {
    expect(imageProblem({ type: "image/jpeg", size: 1000 })).toBeNull();
    expect(imageProblem({ type: "image/webp", size: 1000 })).toBeNull();
    expect(imageProblem({ type: "image/heic", size: 1000 })).toMatch(/JPG/);
    expect(imageProblem({ type: "application/pdf", size: 1000 })).toMatch(/JPG/);
    expect(imageProblem({ type: "image/png", size: 21 * 1024 * 1024 })).toMatch(/20 Mo/);
  });
});

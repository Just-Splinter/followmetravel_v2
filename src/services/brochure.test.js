import { describe, expect, it, vi } from "vitest";

vi.mock("./api", () => ({ request: vi.fn() }));
vi.mock("./storage", () => ({ default: { upload: vi.fn() } }));

const { brochureDraft, brochureFileError, parseBrochure, resolveBrochure } = await import("./brochure");
const { programmeChoices } = await import("./whatsapp");

const file = (name, type, size = 1000) => ({ name, type, size });
const saved = { fileId: "f1", name: "Brochure.pdf", mimeType: "application/pdf", size: 900, shareable: false, uploadedAt: "2026-11-21T10:00:00Z" };

describe("brochure du programme", () => {
  it("fiche lue depuis le JSON de la fiche voyage ; JSON abîmé ou type inconnu → aucune", () => {
    expect(parseBrochure(JSON.stringify(saved))).toMatchObject({ fileId: "f1", shareable: false });
    expect(parseBrochure("{oops")).toBeNull();
    expect(parseBrochure({ ...saved, mimeType: "text/html" })).toBeNull();
    expect(parseBrochure("")).toBeNull();
  });

  it("fichiers acceptés : PDF et images, 16 Mo au plus (limite WhatsApp)", () => {
    expect(brochureFileError(file("a.pdf", "application/pdf"))).toBeNull();
    expect(brochureFileError(file("a.jpg", "image/jpeg"))).toBeNull();
    expect(brochureFileError(file("a.docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document"))).toMatch(/PDF/);
    expect(brochureFileError(file("a.pdf", "application/pdf", 17 * 1024 * 1024))).toMatch(/16 Mo/);
  });

  it("enregistrement : nouveau fichier envoyé au bucket privé ; case changée ; retirée ; inchangée", async () => {
    const upload = vi.fn(async () => ({ $id: "new1" }));
    const fresh = await resolveBrochure({ ...brochureDraft(null, file("Prog.pdf", "application/pdf", 1200)), shareable: true }, upload);
    expect(upload).toHaveBeenCalledTimes(1);
    expect(JSON.parse(fresh)).toMatchObject({ fileId: "new1", name: "Prog.pdf", mimeType: "application/pdf", size: 1200, shareable: true });

    const d = brochureDraft(JSON.stringify(saved));
    expect(await resolveBrochure(d, upload)).toBeUndefined();
    expect(JSON.parse(await resolveBrochure({ ...d, shareable: true }, upload))).toMatchObject({ fileId: "f1", shareable: true });
    expect(await resolveBrochure({ ...d, removed: true }, upload)).toBe("");
    expect(await resolveBrochure(brochureDraft(null), upload)).toBeUndefined();
    expect(upload).toHaveBeenCalledTimes(1);
    await expect(resolveBrochure(brochureDraft(null, file("x.zip", "application/zip")), upload)).rejects.toThrow(/PDF/);
  });
});

describe("« Envoyer le programme » : voyages et Omra proposés", () => {
  it("ni brouillon, ni réglage du site ; titre FR de l'Omra ; brochure partageable ou non", () => {
    const docs = [
      { $id: "p1", title: "Istanbul", status: "active", data: "{}", brochure: JSON.stringify({ ...saved, shareable: true }) },
      { $id: "p2", title: "Brouillon", status: "draft", data: "{}" },
      { $id: "o1", title: "Omra", status: "active", data: JSON.stringify({ kind: "omra", text: { fr: { title: "Omra Ramadan" } } }), brochure: JSON.stringify(saved) },
      { $id: "s1", title: "Agence", status: "active", data: JSON.stringify({ kind: "agency" }) },
      { $id: "p3", title: "Andalousie", status: "published", data: "pas du json" },
    ];
    expect(programmeChoices(docs)).toEqual([
      { id: "o1", label: "Omra Ramadan", group: "Omra", brochure: "private" },
      { id: "p3", label: "Andalousie", group: "Voyages", brochure: null },
      { id: "p1", label: "Istanbul", group: "Voyages", brochure: "shareable" },
    ]);
  });
});

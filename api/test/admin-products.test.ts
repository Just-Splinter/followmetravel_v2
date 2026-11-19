// Réglages de la Console rangés dans `products` (fiche agence, envois d'e-mails) : l'équipe les lit,
// seul le gérant les écrit. La fiche agence porte aussi les règles de l'app (plafond de remise,
// annulation soumise au gérant) : un conseiller ne doit pas pouvoir se les accorder.
import { describe, expect, it, vi } from "vitest";
import { DocumentsService } from "../src/collections/documents.service";
import { isAdminProduct, type Caller, type Role } from "../src/collections/policies";

const as = (...roles: Role[]): Caller => ({ id: roles.join("-") || "client", roles, isAdmin: roles.includes("admin"), isStaff: roles.length > 0 });
const agencyBlob = JSON.stringify({ kind: "agency", name: "Follow Me Travel", discountCeilingPercent: 5 });
const packageBlob = JSON.stringify({ title: "Istanbul", basePrice: 6900 });

function service(stored: Record<string, unknown>) {
  const row = { collection: "products", id: "doc1", data: stored, created_at: new Date(), updated_at: new Date() };
  const query = vi.fn(async (sql: string) => (/^\s*SELECT/i.test(sql) ? { rows: [row] } : { rows: [row] }));
  const svc = new DocumentsService({ query } as never, { record: vi.fn(async () => undefined) } as never, {} as never);
  return { svc, query };
}

describe("réglages de la Console dans products", () => {
  it("reconnaît la fiche agence et les envois d'e-mails, pas un package", () => {
    expect(isAdminProduct({ data: agencyBlob })).toBe(true);
    expect(isAdminProduct({ data: JSON.stringify({ kind: "email-settings", adminEmails: ["x@y"] }) })).toBe(true);
    expect(isAdminProduct({ data: { kind: "agency" } })).toBe(true);
    expect(isAdminProduct({ data: packageBlob })).toBe(false);
    expect(isAdminProduct({ data: JSON.stringify({ kind: "hero-slide" }) })).toBe(false);
    expect(isAdminProduct({ title: "sans data" })).toBe(false);
  });

  it("conseiller : ni modifier la fiche agence, ni transformer un package en fiche agence ; refus avant toute écriture", async () => {
    const a = service({ data: agencyBlob });
    await expect(a.svc.update("products", "doc1", { data: JSON.stringify({ kind: "agency", discountCeilingPercent: 50 }) }, as("agent"))).rejects.toMatchObject({ status: 403 });
    expect(a.query.mock.calls.every(([sql]) => /^\s*SELECT/i.test(String(sql)))).toBe(true);

    const p = service({ data: packageBlob });
    await expect(p.svc.update("products", "doc1", { data: agencyBlob }, as("agent"))).rejects.toMatchObject({ status: 403 });
    await expect(p.svc.create("products", "new1", { data: JSON.stringify({ kind: "email-settings", adminEmails: ["pirate@ex.ma"] }) }, as("agent"))).rejects.toMatchObject({ status: 403 });
    expect(p.query.mock.calls.every(([sql]) => /^\s*SELECT/i.test(String(sql)))).toBe(true);
  });

  it("conseiller : les packages et le contenu du site restent modifiables ; le gérant écrit la fiche agence", async () => {
    const p = service({ data: packageBlob });
    await expect(p.svc.update("products", "doc1", { data: JSON.stringify({ title: "Istanbul", basePrice: 7200 }) }, as("agent"))).resolves.toBeTruthy();
    const a = service({ data: agencyBlob });
    await expect(a.svc.update("products", "doc1", { data: agencyBlob }, as("admin"))).resolves.toBeTruthy();
  });
});

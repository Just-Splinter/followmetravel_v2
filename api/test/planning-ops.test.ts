// Planning des départs : marge = coûts des dossiers + coûts fournisseurs du
// départ ; export Excel : rooming list d'après la liste des chambres de
// l'app de l'équipe (departure_ops), accompagnateur en en-tête.
import ExcelJS from "exceljs";
import { describe, expect, it, vi } from "vitest";
import { FinanceService, departureSupplierCosts } from "../src/finance/finance.service";
import { PlanningExportService, roomingLines, roomsText } from "../src/finance/planning-export";
import { inDays, reservation, sejourPackage } from "./mobile.helpers";
import { MemOpsRepo, setupOps } from "./mobile-ops.helpers";

function setup() {
  const env = setupOps();
  const agencyService = { get: vi.fn(async () => env.agency) };
  const docs = {
    allRows: vi.fn(async (collection: string, _where?: string, params: unknown[] = []) => {
      const rows = [...env.repo.col(collection).values()];
      const statuses = params.find((p) => Array.isArray(p)) as string[] | undefined;
      return statuses ? rows.filter((r) => statuses.includes(String(r.data.status))) : rows;
    }),
  };
  const ops = new MemOpsRepo();
  const finance = new FinanceService(docs as never, agencyService as never, {} as never);
  const db = { query: vi.fn(async () => ({ rows: [] })) };
  const exporter = new PlanningExportService(docs as never, agencyService as never, db as never, ops);
  return { env, ops, finance, exporter };
}

function withSupplierCosts(env: ReturnType<typeof setup>["env"], costs: unknown[]) {
  const pkg = env.repo.col("products").get("pkg1")!;
  const blob = JSON.parse(String(pkg.data.data));
  blob.departureDates[0].supplierCosts = costs;
  pkg.data.data = JSON.stringify(blob);
}

describe("planning : coûts fournisseurs du départ", () => {
  it("fixes + par voyageur × voyageurs vendus", () => {
    expect(departureSupplierCosts([{ amount: 9000 }, { amount: 2000, perPax: true }, { amount: 0 }], 5)).toEqual({ fixed: 9000, perPax: 2000, total: 19000 });
    expect(departureSupplierCosts("pas du JSON", 5)).toEqual({ fixed: 0, perPax: 0, total: 0 });
    expect(departureSupplierCosts(JSON.stringify([{ amount: 100, perPax: true }]), 3).total).toBe(300);
  });

  it("marge = CA − (coûts des dossiers + coûts du départ), comptés une fois par départ", async () => {
    const { env, finance } = setup();
    const start = inDays(20);
    sejourPackage(env.repo, "pkg1", { start });
    withSupplierCosts(env, [{ supplier: "Bus", label: "Transferts", amount: 3000 }, { supplier: "Hôtel", label: "Taxe", amount: 100, perPax: true }]);
    reservation(env.repo, "r1", { start, total: 10000, totalPax: 2, costs: JSON.stringify([{ amount: 4000 }]) });
    reservation(env.repo, "r2", { start, total: 8000, totalPax: 3 });
    reservation(env.repo, "r3", { start, total: 9000, totalPax: 4, status: "cancelled" });
    const line = (await finance.planning(inDays(-1), inDays(60))).departures.find((d) => d.packageId === "pkg1")!;
    expect(line).toMatchObject({ pax: 5, revenue: 18000, dossierCosts: 4000, supplierFixed: 3000, supplierPerPax: 100, departureCosts: 3500, costs: 7500, margin: 10500 });
  });

  it("départ sans dossier : coûts fixes seulement ; sans coûts saisis : inchangé", async () => {
    const { env, finance } = setup();
    sejourPackage(env.repo, "pkg1", { start: inDays(20) });
    withSupplierCosts(env, [{ amount: 3000 }, { amount: 100, perPax: true }]);
    let line = (await finance.planning(inDays(-1), inDays(60))).departures.find((d) => d.packageId === "pkg1")!;
    expect(line).toMatchObject({ pax: 0, departureCosts: 3000, costs: 3000, margin: -3000 });
    withSupplierCosts(env, []);
    reservation(env.repo, "r1", { start: inDays(20), total: 10000, costs: JSON.stringify([{ amount: 4000 }]) });
    line = (await finance.planning(inDays(-1), inDays(60))).departures.find((d) => d.packageId === "pkg1")!;
    expect(line).toMatchObject({ dossierCosts: 4000, departureCosts: 0, costs: 4000, margin: 6000 });
  });
});

describe("export du planning : rooming list", () => {
  const sheetText = (ws: ExcelJS.Worksheet) => {
    const out: string[][] = [];
    ws.eachRow((row) => out.push((row.values as unknown[]).slice(1).map((v) => (v instanceof Date ? v.toISOString().slice(0, 10) : v == null ? "" : String(v)))));
    return out;
  };

  it("liste des chambres de l'équipe : une ligne par chambre, voyageurs sans chambre, accompagnateur en en-tête", async () => {
    const { env, ops, exporter } = setup();
    const start = inDays(20);
    sejourPackage(env.repo, "pkg1", { start });
    reservation(env.repo, "r1", { start, totalPax: 2 });
    reservation(env.repo, "r2", { start, totalPax: 1, participants: JSON.stringify([{ fullName: "Leila Amrani" }]), hotels: JSON.stringify([{ hotelId: "h1", name: "Hôtel Bosphore", rooms: [{ type: "Single", qty: 1 }] }]) });
    ops.depOps.set(`pkg1|${start}`, {
      guide: { name: "Youssef Alaoui", phone: "0611223344" },
      rooming: {
        hotels: [{
          name: "Hôtel Bosphore",
          rooms: [
            { type: "single", travelers: [{ dossierId: "r1", travelerId: "0", name: "Sara Bennani" }] },
            { type: "double", travelers: [{ dossierId: "r1", travelerId: "1", name: "Omar Bennani" }, { dossierId: "r2", travelerId: "0", name: "Leila Amrani" }] },
          ],
        }],
      },
    });
    const { buffer } = await exporter.build({ from: inDays(-1), to: inDays(60), packageId: "pkg1", start });
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buffer as never);
    const rows = sheetText(wb.getWorksheet("Rooming list")!);
    expect(rows[2][0]).toBe("Accompagnateur : Youssef Alaoui · 0611223344");
    expect(rows[3]).toEqual(["Hôtel", "Ville", "Catégorie", "Arrivée", "Départ", "Nuits", "Chambre n°", "Type de chambre", "Occupants", "Dossier", "Statut"]);
    expect(rows[4][0]).toContain("Liste des chambres de l'équipe");
    const lines = rows.slice(5);
    expect(lines).toHaveLength(2);
    expect(lines[0]).toEqual(["Hôtel Bosphore", "Istanbul", "", start, inDays(27), "", "1", "Single", "Sara Bennani", "FMT-R1", "Confirmée"]);
    expect(lines[1].slice(6)).toEqual(["2", "Double", "Omar Bennani, Leila Amrani", "FMT-R1, FMT-R2", "Confirmée"]);
  });

  it("sans liste enregistrée : chambres des dossiers (une ligne par dossier et par hôtel)", async () => {
    const { env, exporter } = setup();
    const start = inDays(20);
    sejourPackage(env.repo, "pkg1", { start });
    reservation(env.repo, "r1", { start });
    const { buffer } = await exporter.build({ from: inDays(-1), to: inDays(60), packageId: "pkg1", start });
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buffer as never);
    const rows = sheetText(wb.getWorksheet("Rooming list")!);
    expect(rows[2][0]).toBe("Accompagnateur : non renseigné");
    expect(rows[4][0]).toContain("liste de l'équipe non enregistrée");
    expect(rows.slice(5)).toEqual([["Hôtel Bosphore", "Istanbul", "", start, inDays(27), "", "", "1 × Double", "Sara Bennani, Omar Bennani", "FMT-R1", "Confirmée"]]);
  });

  it("voyageurs sans chambre et chambres libres ; circuit : chambres de chaque hôtel", () => {
    const row = { id: "r1", data: { totalPax: 3, participants: JSON.stringify([{ fullName: "A" }, { fullName: "B" }, { fullName: "C" }]) }, created_at: new Date() };
    const stays = [{ name: "H1", city: "Fès", nights: 2, stars: "4*", rooms: "1 × Double", mode: "circuit" }, { name: "H2", city: "Marrakech", nights: 3, stars: "", rooms: "1 × Triple", mode: "circuit" }];
    const lines = roomingLines({
      start: "2026-12-01",
      end: "2026-12-06",
      rooming: { hotels: [{ name: "H2", rooms: [{ type: "double", travelers: [{ dossierId: "r1", travelerId: "0", name: "A" }] }, { type: "single", travelers: [] }] }] },
      dossiers: [{ row: row as never, ref: "FMT-1", status: "paid", stays }],
    });
    expect(lines.map((l) => [l.hotel, l.in, l.out, l.room, l.rooms, l.occupants, l.status])).toEqual([
      ["H2", "2026-12-03", "2026-12-06", 1, "Double", "A", "Payée"],
      ["H2", "2026-12-03", "2026-12-06", 2, "Single", "Chambre libre", ""],
      ["Sans chambre", null, null, "", "", "B, C", "Payée"],
    ]);
    expect(roomsText(stays)).toBe("H1 : 1 × Double / H2 : 1 × Triple");
    expect(roomsText([stays[0], { ...stays[1], rooms: "1 × Double" }])).toBe("1 × Double");
  });
});

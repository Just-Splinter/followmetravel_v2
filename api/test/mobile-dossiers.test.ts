import { describe, expect, it } from "vitest";
import { decodeCursor, leadRequest, parseNotes } from "../src/mobile/dossiers.core";
import { ADMIN, AGENT, AGENT2, COMPTA, TODAY, auditText, errOf, inDays, reservation, sejourPackage, setup } from "./mobile.helpers";

const day = (n: number) => new Date(Date.parse(`${TODAY}T08:00:00Z`) + n * 86_400_000);

function seed() {
  const env = setup();
  const { repo } = env;
  sejourPackage(repo, "pkg1", { start: inDays(20) });
  reservation(repo, "r1", { status: "pending", openedAt: undefined, start: inDays(20) }, day(-1)); // nouvelle
  reservation(repo, "r2", { status: "confirmed", paid: [3000], assignedTo: "agent1" }, day(-10));
  reservation(repo, "r3", { status: "confirmed", paid: [10000], start: inDays(20) }, day(-20)); // soldé
  reservation(repo, "r4", { status: "cancelled" }, day(-30));
  reservation(repo, "r5", { status: "paid", paid: [10000], start: inDays(-3) }, day(-60)); // en voyage
  reservation(repo, "r6", { status: "completed", start: inDays(-40) }, day(-90));
  // En retard : acompte à J+3 de la création, rien payé.
  reservation(repo, "r7", { status: "confirmed", assignedTo: "agent1", userName: "Youssef Alami", userEmail: "y@example.com", participants: JSON.stringify([{ fullName: "Youssef Alami", phone: "+212 661 223 344" }]) }, day(-15));
  // Prospects : un nouveau (formulaire devis), un perdu, un converti (réservation après sa demande), une simple newsletter.
  repo.put("clients", "c1", { name: "Leila", email: "leila@example.com", phone: "0655443322", source: "quote", notes: "[quote — 2026-11-16] Destination : Bali · Période : août · Voyageurs : 3 · Budget : 40000\nVoyage de noces" }, day(-1));
  repo.put("clients", "c2", { name: "Hamid", email: "hamid@example.com", phone: "", source: "contact", notes: "x", openedAt: "2026-11-01", lost: { reason: "prix", at: "2026-11-02" } }, day(-20));
  repo.put("clients", "c3", { name: "Sara", email: "sara@example.com", phone: "0612345678", source: "quote", notes: "[quote — 2026-10-01] Destination : Istanbul", openedAt: "2026-10-02" }, day(-120));
  repo.put("clients", "c4", { name: "", email: "news@example.com", source: "newsletter", newsletter: true, notes: "[newsletter — 2026-10-01] " }, day(-5));
  return env;
}

describe("pipeline : compteurs et listes cohérents", () => {
  it("étapes des dossiers et compteurs", async () => {
    const env = seed();
    const counts = await env.dossiers.counts(ADMIN, false);
    expect(counts).toEqual({ prospect: 1, quote: 0, reserved: 1, confirmed: 2, paid: 1, travelling: 1, completed: 1, cancelled: 1, lost: 1 });
    // Chaque compteur égale la liste filtrée par étape (critère d'acceptation M3).
    for (const [stage, n] of Object.entries(counts)) {
      const page = await env.dossiers.list(ADMIN, { stage, limit: 100 });
      expect(page.items, stage).toHaveLength(n);
    }
  });

  it("« à moi » : compteurs et filtre", async () => {
    const env = seed();
    expect(await env.dossiers.counts(AGENT, true)).toMatchObject({ confirmed: 2 });
    const mine = await env.dossiers.list(AGENT, { filter: "mine" });
    expect(mine.items.map((i) => i.id).sort()).toEqual(["r2", "r7"]);
  });

  it("nouveaux d'abord puis modifiés récemment ; filtres new / overdue ; stage=new = filter=new", async () => {
    const env = seed();
    const all = await env.dossiers.list(ADMIN, {});
    expect(all.items.slice(0, 2).map((i) => i.id).sort()).toEqual(["c1", "r1"]);
    expect(all.items.every((s, i) => i < 2 || !s.isNew)).toBe(true);
    expect((await env.dossiers.list(ADMIN, { filter: "new" })).items.map((i) => i.id).sort()).toEqual(["c1", "r1"]);
    expect((await env.dossiers.list(ADMIN, { stage: "new" })).items.map((i) => i.id).sort()).toEqual(["c1", "r1"]);
    const overdue = await env.dossiers.list(ADMIN, { filter: "overdue" });
    expect(overdue.items.map((i) => i.id)).toContain("r7");
    expect(overdue.items.every((i) => i.overdue)).toBe(true);
  });

  it("pagination par curseur : pages complètes, sans doublon ni oubli", async () => {
    const env = seed();
    const seen: string[] = [];
    let cursor: string | null = null;
    do {
      const page: { items: { id: string }[]; nextCursor: string | null } = await env.dossiers.list(ADMIN, { limit: 3, ...(cursor ? { cursor } : {}) });
      expect(page.items.length).toBeLessThanOrEqual(3);
      seen.push(...page.items.map((i) => i.id));
      cursor = page.nextCursor;
    } while (cursor);
    expect(seen).toHaveLength(new Set(seen).size);
    expect(seen.sort()).toEqual(["c1", "c2", "r1", "r2", "r3", "r4", "r5", "r6", "r7"]);
    expect(decodeCursor("pas-un-curseur")).toBeNull();
  });

  it("résumé d'un dossier au format du contrat", async () => {
    const env = seed();
    const r7 = (await env.dossiers.list(ADMIN, { q: "Youssef" })).items[0];
    expect(r7).toEqual({
      id: "r7", kind: "reservation", ref: "FMT-R7", clientName: "Youssef Alami", phone: "+212661223344", title: "Istanbul 8J/7N",
      dateFrom: inDays(40), pax: 2, total: 10000, paid: 0, stage: "confirmed", status: "confirmed", isNew: false, overdue: true,
      assignedTo: "agent1", source: "manual", updatedAt: expect.any(String),
    });
  });

  it("prospect : demande relue dans les notes, newsletter et clients convertis exclus", async () => {
    const env = seed();
    const prospects = (await env.dossiers.list(ADMIN, { limit: 100 })).items.filter((i) => i.kind === "prospect");
    expect(prospects.map((p) => p.id).sort()).toEqual(["c1", "c2"]);
    const c1 = prospects.find((p) => p.id === "c1")!;
    expect(c1).toMatchObject({ title: "Bali", pax: 3, phone: "+212655443322", source: "quote", isNew: true, stage: "prospect", status: "open" });
    expect(leadRequest({ notes: "[quote — 2026-11-16] Destination : Bali · Période : août · Voyageurs : 3 · Budget : 40000\nVoyage de noces" })).toEqual({ destination: "Bali", dates: "août", pax: 3, budget: "40000", message: "Voyage de noces" });
    expect(parseNotes("[note — 2026-11-17 — Nadia] Rappeler\nlundi")).toEqual([{ source: "note", at: "2026-11-17", author: "Nadia", text: "Rappeler\nlundi" }]);
  });
});

describe("recherche globale", () => {
  it("« 0612345678 » et « +212 612 345 678 » trouvent le même client et ses dossiers (E-04)", async () => {
    const env = seed();
    const a = await env.dossiers.search("0612345678");
    const b = await env.dossiers.search("+212 612 345 678");
    expect(a.clients.map((c) => c.id)).toEqual(["c3"]);
    expect(b.clients).toEqual(a.clients);
    expect(a.dossiers.map((d) => d.id)).toEqual(b.dossiers.map((d) => d.id));
    expect(a.dossiers.length).toBeGreaterThan(0);
  });

  it("référence FMT-…, nom, voyage ; 2 caractères au moins", async () => {
    const env = seed();
    expect((await env.dossiers.search("fmt-r4")).dossiers.map((d) => d.id)).toEqual(["r4"]);
    expect((await env.dossiers.search("istanbul")).packages).toEqual([{ id: "pkg1", title: "Istanbul 8J/7N" }]);
    expect((await errOf(env.dossiers.search("a"))).status).toBe(400);
  });
});

describe("fiche dossier", () => {
  it("passeports masqués, validité, documents, frise, activité ; marge cachée au conseiller", async () => {
    const env = seed();
    env.repo.audits.push({ collection: "reservations", id: "r2", at: new Date(), user_name: "Nadia", action: "update", changes: { status: ["pending", "confirmed"] }, message: null });
    const admin = await env.dossiers.detail("r2", ADMIN);
    expect(admin.travelers[0]).toEqual({ id: "0", fullName: "Sara Bennani", type: "adult", passport: { masked: "VX•••••42", expiry: "2031-03-01", valid: true, reason: null } });
    expect(admin.travelers[1].passport).toMatchObject({ masked: null, valid: false, reason: "passeport à compléter" });
    expect(JSON.stringify(admin)).not.toContain("VX1234542");
    expect(admin.finance).toHaveProperty("margin");
    expect(admin.timeline.map((t) => t.stage)).toEqual(["reserved", "confirmed"]);
    expect(admin.activity[0].message).toBe("Modifié : status");
    expect(admin.documents.expected).toBeGreaterThan(0);
    const agent = await env.dossiers.detail("r2", AGENT);
    expect(agent.finance).not.toHaveProperty("margin");
    expect(agent.finance).not.toHaveProperty("costs");
    expect((await errOf(env.dossiers.detail("nope", ADMIN))).status).toBe(404);
  });
});

describe("prospects (M4)", () => {
  it("création manuelle : attribuée à son auteur, déjà ouverte, numéro normalisé ; doublon complété", async () => {
    const env = seed();
    const p = await env.dossiers.createProspect(AGENT, { name: "Imane", phone: "06 11 22 33 44", destination: "Marrakech", pax: 2 });
    expect(p).toMatchObject({ name: "Imane", phone: "+212611223344", assignedTo: "agent1", isNew: false, existing: false, request: { destination: "Marrakech", pax: 2 } });
    const again = await env.dossiers.createProspect(AGENT2, { name: "Imane B.", phone: "+212611223344", destination: "Agadir" });
    expect(again).toMatchObject({ id: p.id, existing: true, assignedTo: "agent1", request: { destination: "Agadir" } });
    expect((await errOf(env.dossiers.createProspect(AGENT, { name: "X" }))).status).toBe(400);
  });

  it("perdu exige une raison ; note ajoutée ; rouvert ; attribution à un collègue réservée au gérant", async () => {
    const env = seed();
    expect((await errOf(env.dossiers.patchProspect("c1", AGENT, { lost: { reason: "trop cher" } }))).status).toBe(400);
    const lost = await env.dossiers.patchProspect("c1", AGENT, { lost: { reason: "prix" }, notes: "Budget trop serré" });
    expect(lost.lost).toMatchObject({ reason: "prix", by: "agent1" });
    expect(lost.notes.at(-1)).toMatchObject({ source: "note", author: "Nadia", text: "Budget trop serré" });
    expect((await env.dossiers.counts(ADMIN, false)).lost).toBe(2);
    const reopened = await env.dossiers.patchProspect("c1", AGENT, { lost: null });
    expect(reopened.lost).toBeNull();
    expect((await errOf(env.dossiers.patchProspect("c1", AGENT, { assignedTo: "agent2" }))).status).toBe(403);
    expect((await env.dossiers.patchProspect("c1", ADMIN, { assignedTo: "agent2" })).assignedTo).toBe("agent2");
    expect(auditText(env)).toContain("perdu (prix)");
  });

  it("ouverture : une seule fois pour toute l'équipe, plus « nouveau » ensuite (E-03)", async () => {
    const env = seed();
    const first = await env.dossiers.openedProspect("c1", COMPTA);
    expect(first).toMatchObject({ first: true, openedBy: "compta1" });
    expect((await env.dossiers.openedProspect("c1", AGENT)).first).toBe(false);
    const list = await env.dossiers.list(AGENT, { filter: "new" });
    expect(list.items.map((i) => i.id)).toEqual(["r1"]);
  });

  it("suggestions du catalogue selon la destination, sinon prochains départs", async () => {
    const env = seed();
    env.finance.upcomingDepartures.mockResolvedValue([
      { packageId: "p-ist", title: "Istanbul", country: "Turquie", start: inDays(30), price: 6900, closed: false },
      { packageId: "p-bali", title: "Bali magique", country: "Indonésie", start: inDays(50), price: 15900, closed: false },
      { packageId: "p-bali", title: "Bali magique", country: "Indonésie", start: inDays(80), price: 15900, closed: false },
    ]);
    const p = await env.dossiers.prospect("c1");
    expect(p.suggestions).toEqual([{ packageId: "p-bali", title: "Bali magique", nextDeparture: inDays(50), fromPrice: 15900 }]);
    expect((await env.dossiers.suggestions("Tombouctou")).map((s) => s.packageId)).toEqual(["p-ist", "p-bali"]);
  });
});

import { describe, expect, it } from "vitest";
import { describeChanges } from "./auditFormat";

describe("describeChanges", () => {
  it("modification : libellés, statut traduit, conseiller par son nom", () => {
    const names = { u1: "Salma" };
    expect(describeChanges(
      { status: ["pending", "confirmed"], assignedTo: [null, "u1"] },
      { nameOf: (id) => names[id] },
    )).toBe("Statut : En attente → Confirmée · Conseiller : — → Salma");
  });

  it("paiements : total encaissé avant → après", () => {
    const before = JSON.stringify([{ amount: 11040 }]);
    const after = JSON.stringify([{ amount: 11040 }, { amount: 25760 }]);
    expect(describeChanges({ payments: [before, after] }).replace(/\s/g, " ")).toBe("Paiements : 11 040 DH → 36 800 DH encaissés");
  });

  it("rôles d'un compte : paire avant/après ; liste simple à la création", () => {
    expect(describeChanges({ roles: [["agent"], ["accounting"]] })).toBe("Rôles : Conseiller → Comptable");
    expect(describeChanges({ email: "a@b.ma", roles: ["agent"] })).toBe("Email : a@b.ma · Rôles : Conseiller");
    // Ancien format (liste enregistrée seule) : jamais lue comme « avant → après ».
    expect(describeChanges({ roles: ["admin", "agent"] })).toBe("Rôles : Administrateur, Conseiller");
  });

  it("valeurs longues ou structurées : nom du champ seulement", () => {
    expect(describeChanges({ participants: ["[]", "x".repeat(80)] })).toBe("Voyageurs modifié(s)");
    expect(describeChanges({ status: [true, false] })).toBe("Statut : actif → désactivé");
    expect(describeChanges(null)).toBe("");
  });
});

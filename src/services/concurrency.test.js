import { describe, expect, it } from "vitest";
import { changedFields, isConflict } from "./concurrency";

describe("écritures concurrentes", () => {
  it("n'envoie que les champs modifiés, avec la valeur lue", () => {
    const base = { $id: "r1", $updatedAt: "x", status: "pending", payments: "[]", paymentProofs: '[{"id":"p1"}]', notes: null };
    const next = { ...base, payments: '[{"amount":500}]', $updatedAt: "y" };
    expect(changedFields(base, next)).toEqual({ patch: { payments: '[{"amount":500}]' }, expect: { payments: "[]" } });
  });

  it("champ absent du document lu : valeur attendue null", () => {
    expect(changedFields({ status: "pending" }, { status: "pending", assignedTo: "u1" })).toEqual({ patch: { assignedTo: "u1" }, expect: { assignedTo: null } });
  });

  it("rien de modifié : patch vide", () => {
    expect(changedFields({ a: [1, { b: 2 }] }, { a: [1, { b: 2 }] }).patch).toEqual({});
  });

  it("reconnaît le refus de l'API", () => {
    expect(isConflict({ code: 409, type: "document_conflict" })).toBe(true);
    expect(isConflict({ code: 409, type: "document_already_exists" })).toBe(false);
  });
});

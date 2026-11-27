import { describe, expect, it } from "vitest";
import { normalizeKey, searchVariables, splitTokens, varLabel } from "./variableTokens";
import { EMAIL_VARIABLE_GROUPS, EMAIL_VARIABLE_KEYS } from "../../services/emailVariables";

describe("variables des e-mails : étiquettes lisibles", () => {
  it("chaque variable a un nom en français, unique", () => {
    const labels = EMAIL_VARIABLE_GROUPS.flatMap((g) => g.variables.map((v) => v.label));
    expect(labels.every(Boolean)).toBe(true);
    expect(new Set(labels).size).toBe(labels.length);
    expect(EMAIL_VARIABLE_KEYS).toHaveLength(35);
    expect(EMAIL_VARIABLE_GROUPS.map((g) => g.label)).toEqual(["Client", "Réservation", "Voyage", "Paiement", "Agence"]);
  });

  it("texte ↔ morceaux : le code {{key}} est conservé tel quel", () => {
    expect(splitTokens("Nouvelle pré-réservation {{reservation_ref}} — {{package_title}}")).toEqual([
      { text: "Nouvelle pré-réservation " }, { key: "reservation_ref" }, { text: " — " }, { key: "package_title" },
    ]);
    expect(splitTokens("{{a}}{{b}}")).toEqual([{ key: "a" }, { key: "b" }]);
    expect(splitTokens("")).toEqual([]);
    expect(splitTokens("{{ pas une variable }}")).toEqual([{ text: "{{ pas une variable }}" }]);
  });

  it("nom affiché : catalogue, sinon le code (variable personnalisée)", () => {
    expect(varLabel("reservation_ref")).toBe("Réf. réservation");
    expect(varLabel("ma_variable")).toBe("ma_variable");
    expect(normalizeKey(" date retour ")).toBe("date_retour");
    expect(normalizeKey("{{prix-total}}")).toBe("prixtotal");
  });

  it("recherche : nom, code ou description, accents ignorés ; filtre par rubrique", () => {
    const keys = (q, g) => searchVariables(q, g).flatMap((x) => x.variables.map((v) => v.key));
    expect(keys("montant")).toEqual(expect.arrayContaining(["reservation_total", "installment_amount"]));
    expect(keys("telephone")).toEqual(expect.arrayContaining(["participant_phone", "package_phone", "agency_phone"]));
    expect(keys("reservation_ref")).toEqual(["reservation_ref"]);
    expect(keys("date", "Paiement")).toEqual(["installment_due_date"]);
    expect(keys("", null)).toHaveLength(35);
    expect(keys("zzz")).toEqual([]);
  });
});

import { describe, expect, it } from "vitest";
import { confirmMatches, launchProgress } from "./launchNotice";

describe("Prévenir les inscrits — aides de la Console", () => {
  it("confirmation : le nombre exact d'inscrits, espaces de milliers tolérés", () => {
    expect(confirmMatches("42", 42)).toBe(true);
    expect(confirmMatches(" 1 234 ", 1234)).toBe(true);
    expect(confirmMatches("1 234", 1234)).toBe(true);
    expect(confirmMatches("41", 42)).toBe(false);
    expect(confirmMatches("42 inscrits", 42)).toBe(false);
    expect(confirmMatches("", 0)).toBe(false);
    expect(confirmMatches("0", 0)).toBe(false);
  });

  it("progression : prévenus, restants, échecs et durée estimée", () => {
    expect(launchProgress(null)).toBe("");
    expect(launchProgress({ alreadyNotified: 1, pending: 1, errors: 0, intervalSeconds: 3 })).toBe("1 prévenu · 1 restant");
    expect(launchProgress({ alreadyNotified: 10, pending: 40, errors: 2, intervalSeconds: 3 })).toBe("10 prévenus · 40 restants · 2 échecs · environ 2 min");
  });
});

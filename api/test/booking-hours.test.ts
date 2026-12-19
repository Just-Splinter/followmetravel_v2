import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { DEFAULT_AGENCY, parseAgencyData, paymentInstructionsOf } from "../src/agency/agency";
import {
  DEFAULT_OPENING_HOURS,
  addOpeningMinutes,
  frDateTime,
  isoWithOffset,
  openingMinutesBetween,
  parseClosedDays,
  parseWeeklyHours,
  openingSchedule,
  stepDeadline,
} from "../src/booking/opening-hours";
import { OMRA_REQUIRED_DOCUMENTS, parseRequiredDocuments, travelerDocuments } from "../src/booking/required-documents";

// Arithmétique testée en UTC (indépendante de la tzdata du Node de test) ; le
// fuseau de Casablanca est vérifié plus bas avec la tzdata embarquée de l'image.
const utc = (closed: string[] = []) => openingSchedule(DEFAULT_OPENING_HOURS, closed, "UTC");
const at = (s: string) => new Date(`${s}Z`);
const iso = (d: Date) => d.toISOString().slice(0, 16);

describe("délais en heures d'ouverture (lun.–sam. 9 h–19 h)", () => {
  it("offre de 2 h envoyée lundi 18 h 30 → mardi 10 h 30", () => {
    expect(iso(addOpeningMinutes(at("2026-11-16T18:30:00"), 120, utc()))).toBe("2026-11-17T10:30");
  });
  it("envoyée la nuit : le délai ne court qu'à l'ouverture", () => {
    expect(iso(addOpeningMinutes(at("2026-11-16T23:10:00"), 120, utc()))).toBe("2026-11-17T11:00");
    expect(iso(addOpeningMinutes(at("2026-11-17T06:00:00"), 30, utc()))).toBe("2026-11-17T09:30");
  });
  it("samedi soir → lundi (dimanche fermé)", () => {
    expect(iso(addOpeningMinutes(at("2026-11-21T18:00:00"), 120, utc()))).toBe("2026-11-23T10:00");
  });
  it("jour férié sauté (vendredi 25/12)", () => {
    expect(iso(addOpeningMinutes(at("2026-12-24T18:00:00"), 120, utc(["2026-12-25"])))).toBe("2026-12-26T10:00");
  });
  it("28 h d'ouverture = 2 jours et 8 h", () => {
    expect(iso(addOpeningMinutes(at("2026-11-16T10:00:00"), 28 * 60, utc()))).toBe("2026-11-18T18:00");
  });
  it("échéance exactement à la fermeture, jamais la nuit", () => {
    expect(iso(addOpeningMinutes(at("2026-11-16T17:00:00"), 120, utc()))).toBe("2026-11-16T19:00");
  });
  it("plusieurs plages par jour (pause déjeuner)", () => {
    const hours = parseWeeklyHours({ mon: [{ from: "14:00", to: "18:00" }, { from: "09:00", to: "12:00" }] });
    const s = openingSchedule(hours, [], "UTC");
    expect(iso(addOpeningMinutes(at("2026-11-16T11:00:00"), 120, s))).toBe("2026-11-16T15:00");
    expect(openingMinutesBetween(at("2026-11-16T08:00:00"), at("2026-11-16T20:00:00"), s)).toBe(420);
  });
  it("minutes d'ouverture entre deux instants (nuit et dimanche exclus)", () => {
    expect(openingMinutesBetween(at("2026-11-21T18:00:00"), at("2026-11-23T10:00:00"), utc())).toBe(120);
    expect(openingMinutesBetween(at("2026-11-23T10:00:00"), at("2026-11-21T18:00:00"), utc())).toBe(0);
  });
  it("aucune plage réglée : temps continu (pas de boucle infinie)", () => {
    const s = openingSchedule(parseWeeklyHours({}), [], "UTC");
    expect(iso(addOpeningMinutes(at("2026-11-16T18:30:00"), 120, s))).toBe("2026-11-16T20:30");
  });
  it("option fournisseur : l'échéance la plus proche l'emporte", () => {
    const start = at("2026-11-16T18:30:00");
    expect(iso(stepDeadline(start, 2, utc(), "2026-11-17T09:15:00Z"))).toBe("2026-11-17T09:15");
    expect(iso(stepDeadline(start, 2, utc(), "2026-11-20T09:15:00Z"))).toBe("2026-11-17T10:30");
    expect(iso(stepDeadline(start, 2, utc(), "pas une date"))).toBe("2026-11-17T10:30");
  });
  it("réglages : plages invalides ignorées, chevauchements fusionnés, jours fermés triés", () => {
    const h = parseWeeklyHours({ mon: [{ from: "09:00", to: "12:00" }, { from: "11:00", to: "13:00" }, { from: "18:00", to: "17:00" }, { from: "x", to: "y" }] });
    expect(h.mon).toEqual([{ from: "09:00", to: "13:00" }]);
    expect(h.sun).toEqual([]);
    expect(parseClosedDays(["2026-12-25", "bad", "2026-01-01", "2026-12-25"])).toEqual(["2026-01-01", "2026-12-25"]);
  });
  it("affichage : date et heure précises, ISO avec décalage", () => {
    expect(isoWithOffset(at("2026-11-17T10:30:00"), "UTC")).toBe("2026-11-17T10:30:00+00:00");
    expect(frDateTime("2026-11-17T10:30:00Z", "UTC")).toBe("mardi 17 novembre 2026 à 10 h 30");
  });
});

describe("Casablanca (tzdata 2026c embarquée) : UTC+0 depuis le 20/09/2026", () => {
  it("même échéance qu'en UTC, et ISO en +00:00", () => {
    const script = `
      const m = require(${JSON.stringify(resolve(__dirname, "../src/booking/opening-hours.ts"))});
      const s = m.openingSchedule(m.DEFAULT_OPENING_HOURS, []);
      const d = m.addOpeningMinutes(new Date("2026-11-16T18:30:00Z"), 120, s);
      process.stdout.write(d.toISOString() + "|" + m.isoWithOffset(d));`;
    const out = execFileSync(process.execPath, ["--experimental-strip-types", "--no-warnings", "-e", script], {
      env: { ...process.env, ICU_TIMEZONE_FILES_DIR: resolve(__dirname, "../assets/icu-tz") },
      encoding: "utf8",
    });
    expect(out).toBe("2026-11-17T10:30:00.000Z|2026-11-17T10:30:00+00:00");
  }, 60_000);
});

describe("fiche agence : réglages du parcours", () => {
  it("valeurs par défaut : 2 h, 28 h, alerte 2 h, solde J-15, bébé < 2 ans gratuit", () => {
    const a = parseAgencyData({ kind: "agency" })!;
    expect(a).toMatchObject({ offerAcceptHours: 2, paymentDelayHours: 28, reviewAlertHours: 2, balanceDaysBeforeDeparture: 15, infantMaxAge: 2, infantPrice: 0 });
    expect(a.openingHours).toEqual(DEFAULT_OPENING_HOURS);
    expect(a.requiredDocumentsDefault).toEqual([{ kind: "passport" }]);
  });
  it("délais nuls ou invalides → défaut ; listes relues", () => {
    const a = parseAgencyData({ kind: "agency", offerAcceptHours: 0, paymentDelayHours: "x", reviewAlertHours: 4, closedDays: ["2026-12-25"], requiredDocumentsDefault: ["cin", "photo"] })!;
    expect(a.offerAcceptHours).toBe(2);
    expect(a.paymentDelayHours).toBe(28);
    expect(a.reviewAlertHours).toBe(4);
    expect(a.closedDays).toEqual(["2026-12-25"]);
    expect(a.requiredDocumentsDefault).toEqual([{ kind: "cin" }, { kind: "photo" }]);
  });
  it("modalités de paiement : texte saisi, sinon RIB et adresse", () => {
    expect(paymentInstructionsOf({ ...DEFAULT_AGENCY, paymentInstructions: "  Wafacash au nom de X  " })).toBe("Wafacash au nom de X");
    const text = paymentInstructionsOf({ ...DEFAULT_AGENCY, rib: "011 780 0000", bankName: "BMCE", address: "12 bd Zerktouni", city: "Casablanca" });
    expect(text).toContain("RIB 011 780 0000");
    expect(text).toContain("12 bd Zerktouni, Casablanca");
    expect(text).toContain("référence de votre dossier");
  });
});

describe("pièces exigées", () => {
  it("liste propre : types connus, sans doublon, « autre » avec libellé seulement", () => {
    expect(parseRequiredDocuments(["passport", "passport", "bad", { kind: "other" }, { kind: "other", label: "Attestation de travail" }])).toEqual([
      { kind: "passport" },
      { kind: "other", label: "Attestation de travail" },
    ]);
    expect(parseRequiredDocuments([])).toBeNull();
    expect(parseRequiredDocuments('["cin"]')).toEqual([{ kind: "cin" }]);
  });
  it("plusieurs pièces « autre » : une par libellé, 5 au plus, chacune déposée à son emplacement", () => {
    const list = parseRequiredDocuments([
      "passport",
      { kind: "other", label: "Attestation de travail" },
      { kind: "other", label: "Relevé bancaire" },
      { kind: "other", label: "relevé BANCAIRE" },
      { kind: "other", label: "" },
      ...["A", "B", "C", "D"].map((label) => ({ kind: "other", label })),
    ])!;
    expect(list).toEqual([
      { kind: "passport" },
      { kind: "other", label: "Attestation de travail" },
      { kind: "other", label: "Relevé bancaire", slot: "other2" },
      { kind: "other", label: "A", slot: "other3" },
      { kind: "other", label: "B", slot: "other4" },
      { kind: "other", label: "C", slot: "other5" },
    ]);
    // Relu depuis le dossier (avec ses emplacements) : même résultat.
    expect(parseRequiredDocuments(JSON.stringify(list))).toEqual(list);
    const docs = travelerDocuments(list, "t1", [{ key: "other2:t1", at: "2026-11-20T10:00:00Z" }, { key: "other:t2" }]);
    expect(docs.map((d) => [d.label, d.received, d.key])).toEqual([
      ["Passeport", false, null],
      ["Attestation de travail", false, null],
      ["Relevé bancaire", true, "other2:t1"],
      ["A", false, null],
      ["B", false, null],
      ["C", false, null],
    ]);
    expect(docs[2].slot).toBe("other2");
  });
  it("passeport ou CIN : satisfait par l'un ou l'autre ; dernier dépôt retenu", () => {
    const docs = travelerDocuments([{ kind: "passport_or_cin" }, ...OMRA_REQUIRED_DOCUMENTS.slice(1)], "t1", [
      { key: "cin:t1", at: "2026-11-20T10:00:00Z" },
      { key: "photo:t2", at: "2026-11-20T10:00:00Z" },
    ]);
    expect(docs.map((d) => [d.kind, d.received, d.key])).toEqual([
      ["passport_or_cin", true, "cin:t1"],
      ["photo", false, null],
      ["vaccine", false, null],
    ]);
    expect(docs[2].label).toBe("Certificat de vaccination contre la méningite");
  });
});

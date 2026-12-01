import { describe, expect, it } from "vitest";
import { DEFAULT_AGENCY } from "../src/agency/agency";
import type { Caller } from "../src/collections/policies";
import type { Config } from "../src/config";
import {
  cleanEmergency, cleanText, isStale, median, passToken, pick, programDay, programDays, slugify, summarizeReports, tripPhase,
  validPassToken, validateAlert, validateCountry, validateReport,
} from "../src/traveller/traveller.core";
import { PASS_DOCUMENTS, TravellerService } from "../src/traveller/traveller.service";

const SECRET = "test-secret-traveller";
const NOW = new Date("2026-08-05T10:00:00Z");

describe("textes multilingues", () => {
  it("garde fr/en/ar, coupe et retire les langues vides", () => {
    expect(cleanText({ fr: "  Tunisie  ", en: "", ar: "تونس", de: "Tunesien" }, 80)).toEqual({ fr: "Tunisie", ar: "تونس" });
    expect(cleanText({ fr: "x".repeat(100) }, 10).fr).toHaveLength(10);
    expect(cleanText(null, 10)).toEqual({});
  });

  it("retombe sur le français, puis sur la première langue remplie", () => {
    expect(pick({ fr: "Bonjour", ar: "مرحبا" }, "ar")).toBe("مرحبا");
    expect(pick({ fr: "Bonjour" }, "en")).toBe("Bonjour");
    expect(pick({ en: "Hello" }, "ar")).toBe("Hello");
    expect(pick(undefined, "fr")).toBe("");
  });

  it("slugify : accents, espaces, ponctuation", () => {
    expect(slugify("Sénégal")).toBe("senegal");
    expect(slugify("  Côte d'Ivoire ")).toBe("cote-d-ivoire");
  });
});

describe("fiche pays", () => {
  it("valide une fiche complète", () => {
    const r = validateCountry("tn", {
      name: { fr: "Tunisie", en: "Tunisia", ar: "تونس" }, entryStatus: "visa_free", maxStayDays: "90",
      requirements: [{ fr: "Passeport valide" }, { en: "sans français" }], sourceUrl: "https://www.diplomatie.ma", cities: ["Tunis", "", "Djerba"],
    });
    expect("value" in r && r.value).toMatchObject({ code: "TN", slug: "tunisie", entryStatus: "visa_free", maxStayDays: 90, cities: ["Tunis", "Djerba"] });
    expect("value" in r && r.value.requirements).toEqual([{ fr: "Passeport valide" }]);
  });

  it("refuse ce qui ne doit pas passer", () => {
    expect(validateCountry("TUN", { name: { fr: "Tunisie" } })).toHaveProperty("error");
    expect(validateCountry("TN", { name: { en: "Tunisia" } })).toHaveProperty("error");
    expect(validateCountry("TN", { name: { fr: "Tunisie" }, entryStatus: "maybe" })).toHaveProperty("error");
    expect(validateCountry("TN", { name: { fr: "Tunisie" }, maxStayDays: 400 })).toHaveProperty("error");
    expect(validateCountry("TN", { name: { fr: "Tunisie" }, sourceUrl: "http://site.ma" })).toHaveProperty("error");
    expect(validateCountry("TN", { name: { fr: "Tunisie" }, heroImage: "javascript:alert(1)" })).toHaveProperty("error");
  });

  it("ancienneté de la vérification", () => {
    expect(isStale(null, NOW)).toBeNull();
    expect(isStale("2026-07-20T00:00:00Z", NOW)).toBe(false);
    expect(isStale("2026-06-01T00:00:00Z", NOW)).toBe(true);
  });
});

describe("signalements", () => {
  it("valide un délai de rendez-vous et un témoignage", () => {
    expect(validateReport({ country: "Espace Schengen", kind: "appointment_delay", city: "Casablanca", days: 19 })).toMatchObject({ value: { countrySlug: "espace-schengen", days: 19, lang: "fr" } });
    expect(validateReport({ country: "tunisie", kind: "arrival", text: "Passage rapide, passeport seul demandé.", lang: "ar" })).toMatchObject({ value: { kind: "arrival", lang: "ar" } });
  });

  it("refuse un délai manquant, un témoignage vide, un type inconnu", () => {
    expect(validateReport({ country: "tunisie", kind: "appointment_delay" })).toHaveProperty("error");
    expect(validateReport({ country: "tunisie", kind: "refusal", text: "" })).toHaveProperty("error");
    expect(validateReport({ country: "tunisie", kind: "spam", text: "bonjour bonjour" })).toHaveProperty("error");
    expect(validateReport({ country: "", kind: "arrival", text: "bonjour bonjour" })).toHaveProperty("error");
  });

  it("médiane", () => {
    expect(median([])).toBeNull();
    expect(median([30, 10, 20])).toBe(20);
    expect(median([10, 20, 21, 30])).toBe(21);
  });

  it("synthèse : fenêtre de 30 jours, médiane globale et par ville", () => {
    const at = (days: number) => new Date(NOW.getTime() - days * 86_400_000);
    const s = summarizeReports(
      [
        { kind: "appointment_delay", city: "Casablanca", days: 19, created_at: at(2) },
        { kind: "appointment_delay", city: "Casablanca", days: 25, created_at: at(5) },
        { kind: "appointment_delay", city: "Rabat", days: 12, created_at: at(1) },
        { kind: "appointment_delay", city: "Rabat", days: 90, created_at: at(45) },
        { kind: "documents", city: "", days: null, created_at: at(3) },
      ],
      NOW,
    );
    expect(s.count).toBe(4);
    expect(s.appointmentDelay).toEqual({
      medianDays: 19,
      count: 3,
      byCity: [{ city: "Casablanca", medianDays: 22, count: 2 }, { city: "Rabat", medianDays: 12, count: 1 }],
    });
    expect(s.byKind).toEqual({ appointment_delay: 3, documents: 1 });
  });
});

describe("Follow Me Pass : jour du voyage et programme", () => {
  it("avant, pendant, après le voyage", () => {
    expect(tripPhase("2026-08-03", "2026-08-09", "2026-08-01")).toEqual({ phase: "before", day: null, daysToGo: 2, totalDays: 7 });
    expect(tripPhase("2026-08-03", "2026-08-09", "2026-08-03")).toMatchObject({ phase: "during", day: 1 });
    expect(tripPhase("2026-08-03", "2026-08-09", "2026-08-09")).toMatchObject({ phase: "during", day: 7 });
    expect(tripPhase("2026-08-03T00:00:00Z", null, "2026-08-03")).toMatchObject({ phase: "during", day: 1, totalDays: 1 });
    expect(tripPhase("2026-08-03", "2026-08-09", "2026-08-10")).toMatchObject({ phase: "after" });
    expect(tripPhase(null, null, "2026-08-10").phase).toBe("unknown");
  });

  it("jours du programme nettoyés et jour N par numéro ou position", () => {
    const days = programDays([
      { num: "1", title: "Arrivée à Tunis", activities: [{ label: "Transfert" }, { label: "Dîner", optional: true }, { label: "" }] },
      { title: "Carthage", activities: ["Thermes d'Antonin"] },
      { num: "", title: "", activities: [] },
    ]);
    expect(days).toHaveLength(2);
    expect(days[0].activities).toEqual([{ label: "Transfert", optional: false }, { label: "Dîner", optional: true }]);
    expect(programDay(days, 2)?.title).toBe("Carthage");
    expect(programDay(days, 3)).toBeNull();
    expect(programDay(days, null)).toBeNull();
  });

  it("contacts d'urgence et alertes", () => {
    expect(cleanEmergency([{ label: "Ambassadeur", phone: "+216 22 333 444" }, { label: "Vide", phone: "12" }, { label: "", phone: "+212600000000" }])).toEqual([{ label: "Ambassadeur", phone: "+216 22 333 444" }]);
    expect(validateAlert({ level: "action", title: "Vol avancé", body: "Départ à 6 h" })).toEqual({ value: { level: "action", title: "Vol avancé", body: "Départ à 6 h", email: true } });
    expect(validateAlert({ level: "urgent", title: "Vol avancé" })).toHaveProperty("error");
    expect(validateAlert({ title: "a" })).toHaveProperty("error");
  });

  it("jeton du Pass : propre au Pass, différent du jeton du dossier", () => {
    const id = "res12345678";
    const t = passToken(id, SECRET);
    expect(validPassToken(id, t, SECRET)).toBe(true);
    expect(validPassToken(id, t, "autre")).toBe(false);
    expect(validPassToken("autre12345", t, SECRET)).toBe(false);
    expect(validPassToken(id, undefined, SECRET)).toBe(false);
    expect(validPassToken("../x", t, SECRET)).toBe(false);
  });

  it("aucun document financier dans le Pass", () => {
    expect(PASS_DOCUMENTS).not.toContain("facture");
    expect(PASS_DOCUMENTS).not.toContain("echeancier");
    expect(PASS_DOCUMENTS).not.toContain("reservation");
  });
});

/* ── Service avec une base factice ─────────────────────────────────── */

type Rows = Record<string, unknown>[];

class FakeDb {
  passes = new Map<string, { reservation_id: string; active: boolean; advisor: string; emergency: unknown[]; activated_at: Date; activated_by: string | null }>();
  reservations = new Map<string, Record<string, unknown>>();
  countries = new Map<string, Record<string, unknown>>();
  async query(text: string, params: unknown[] = []): Promise<{ rows: Rows }> {
    if (/FROM traveller_passes/.test(text)) {
      const p = this.passes.get(String(params[0]));
      return { rows: p ? [p] : [] };
    }
    if (/FROM documents WHERE collection = 'reservations'/.test(text)) {
      const d = this.reservations.get(String(params[0]));
      return { rows: d ? [{ id: params[0], data: d, created_at: new Date("2026-06-01") }] : [] };
    }
    if (/FROM documents WHERE collection = 'products'/.test(text)) {
      return { rows: [{ data: { title: "Tunisie en famille", country: "Tunisie", data: JSON.stringify({ itineraryTitle: "Tunis et Hammamet", days: [{ num: "1", title: "Arrivée" }] }) } }] };
    }
    if (/FROM traveller_pass_alerts/.test(text)) return { rows: [] };
    if (/FROM traveller_countries WHERE code = \$1/.test(text)) {
      const c = this.countries.get(String(params[0]));
      return { rows: c ? [c] : [] };
    }
    if (/^UPDATE traveller_countries SET published/.test(text.trim())) return { rows: [] };
    throw new Error(`requête inattendue : ${text.slice(0, 80)}`);
  }
}

function service(db: FakeDb) {
  const config = { dossierLinkSecret: SECRET, apiPublicUrl: "https://api.test", traveller: { siteUrl: "https://traveller.test" }, recaptcha: { disabled: true, secret: "", minScore: 0.5 } } as unknown as Config;
  const audit = { record: async () => undefined };
  const agencies = { get: async () => ({ ...DEFAULT_AGENCY, tradeName: "Agence test", whatsapp: "+212600000000" }) };
  const s = new TravellerService(db as never, audit as never, agencies as never, config);
  s.now = () => NOW;
  return s;
}

const RES = "resTEST0001";
const CONFIRMED = { status: "confirmed", ref: "FMT-TEST", packageId: "pkgTN", packageTitle: "Tunisie en famille", travelStart: "2026-08-03", travelEnd: "2026-08-09", totalPax: 4, participants: [{ fullName: "Sara Alaoui" }, { fullName: "Karim Alaoui" }] };
const CALLER: Caller = { id: "u1", name: "Conseiller", labels: ["agent"], isAdmin: false } as unknown as Caller;

describe("Follow Me Pass : accès", () => {
  it("jeton exigé, Pass actif, dossier non annulé", async () => {
    const db = new FakeDb();
    db.reservations.set(RES, CONFIRMED);
    const s = service(db);
    const t = passToken(RES, SECRET);
    await expect(s.pass(RES, undefined)).rejects.toMatchObject({ status: 404 });
    await expect(s.pass(RES, t)).rejects.toMatchObject({ status: 404 }); // pas de Pass
    db.passes.set(RES, { reservation_id: RES, active: false, advisor: "", emergency: [], activated_at: NOW, activated_by: null });
    await expect(s.pass(RES, t)).rejects.toMatchObject({ status: 404 }); // Pass désactivé
    db.passes.get(RES)!.active = true;
    const view = await s.pass(RES, t);
    expect(view).toMatchObject({ ref: "FMT-TEST", title: "Tunisie en famille", country: "Tunisie", travelers: ["Sara", "Karim"], phase: { phase: "during", day: 3 } });
    expect(view.program).toEqual([{ num: "1", title: "Arrivée", theme: "", activities: [] }]);
    expect(view.documents.map((d) => d.type)).toEqual(["programme", "cgv", "contrat"]);
    expect(view.documents[0].url).toBe(`https://api.test/v1/traveller/pass/${RES}/documents/programme?t=${t}`);
    db.reservations.set(RES, { ...CONFIRMED, status: "cancelled" });
    await expect(s.pass(RES, t)).rejects.toMatchObject({ status: 404 });
  });

  it("document hors liste du Pass refusé, même avec un bon jeton", async () => {
    const db = new FakeDb();
    db.reservations.set(RES, CONFIRMED);
    db.passes.set(RES, { reservation_id: RES, active: true, advisor: "", emergency: [], activated_at: NOW, activated_by: null });
    await expect(service(db).passDocument(RES, "facture", passToken(RES, SECRET))).rejects.toMatchObject({ status: 404 });
  });
});

describe("publication d'une règle d'entrée", () => {
  it("impossible sans vérification ni statut connu", async () => {
    const db = new FakeDb();
    db.countries.set("TN", { code: "TN", name: { fr: "Tunisie" }, entry_status: "unknown", verified_at: null });
    const s = service(db);
    await expect(s.setPublished("TN", true, CALLER)).rejects.toMatchObject({ status: 400 });
    db.countries.set("TN", { code: "TN", name: { fr: "Tunisie" }, entry_status: "visa_free", verified_at: null });
    await expect(s.setPublished("TN", true, CALLER)).rejects.toMatchObject({ status: 400 });
    db.countries.set("TN", { code: "TN", name: { fr: "Tunisie" }, entry_status: "visa_free", verified_at: new Date("2026-08-01") });
    await expect(s.setPublished("TN", true, CALLER)).resolves.toEqual({ code: "TN", published: true });
    await expect(s.setPublished("TN", false, CALLER)).resolves.toEqual({ code: "TN", published: false });
  });
});

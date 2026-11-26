import { describe, expect, it } from "vitest";
import { extractTranslatable, sourceFingerprint } from "./translate";
import { omraTranslation, omraTranslationStamp, packageTranslation } from "./translationStatus";
import { normalizeOmra } from "./omra";

const pkg = { destination: "Istanbul", description: "Séjour", days: [{ title: "Arrivée" }] };

describe("étiquette de traduction — voyages", () => {
  it("non traduit, traduit (langues + date), traduction à refaire quand les textes changent", () => {
    expect(packageTranslation(pkg)).toEqual({ status: "none" });
    const translated = { ...pkg, i18n: { en: { destination: "Istanbul" }, ar: { destination: "إسطنبول" }, at: "2026-11-24T10:00:00.000Z", src: sourceFingerprint(extractTranslatable(pkg)) } };
    expect(packageTranslation(translated)).toEqual({ status: "ok", at: "2026-11-24T10:00:00.000Z", langs: ["EN", "AR"] });
    // Prix ou dates modifiés : la traduction reste valable (seuls les textes comptent).
    expect(packageTranslation({ ...translated, basePrice: 9000 }).status).toBe("ok");
    expect(packageTranslation({ ...translated, days: [{ title: "Arrivée à Istanbul" }] }).status).toBe("stale");
  });

  it("ancienne traduction sans empreinte : date affichée, jamais « à refaire »", () => {
    expect(packageTranslation({ ...pkg, description: "Autre", i18n: { en: { a: "x" }, at: "2026-11-01T00:00:00.000Z" } })).toEqual({ status: "ok", at: "2026-11-01T00:00:00.000Z", langs: ["EN"] });
  });
});

describe("étiquette de traduction — Omra", () => {
  const omra = normalizeOmra({ v: 2, lang: "ar", text: { ar: { title: "عمرة رمضان" } }, tiers: [{ ar: "اقتصادي" }] });

  it("la trace survit à l'enregistrement et suit les textes arabes", () => {
    const stamped = normalizeOmra({ ...omra, translation: omraTranslationStamp(omra, new Date("2026-11-24T10:00:00Z")) });
    expect(omraTranslation(stamped)).toEqual({ status: "ok", at: "2026-11-24T10:00:00.000Z", langs: ["FR", "EN"] });
    const edited = { ...stamped, text: { ...stamped.text, ar: { ...stamped.text.ar, title: "عمرة شعبان" } } };
    expect(omraTranslation(edited).status).toBe("stale");
    expect(omraTranslation(omra)).toEqual({ status: "none" });
  });
});

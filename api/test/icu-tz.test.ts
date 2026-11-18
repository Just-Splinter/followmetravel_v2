import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

// ICU lit ICU_TIMEZONE_FILES_DIR au démarrage du processus : un Node lancé avec la variable de
// l'image (api/Dockerfile) doit voir le Maroc à UTC+0 depuis le 20/09/2026 (tzdata 2026c).
function casablanca(iso: string) {
  const script = `process.stdout.write(process.versions.tz + "|" + new Date(${JSON.stringify(iso)}).toLocaleString("sv-SE", { timeZone: "Africa/Casablanca" }))`;
  const out = execFileSync(process.execPath, ["-e", script], {
    env: { ...process.env, ICU_TIMEZONE_FILES_DIR: resolve(__dirname, "../assets/icu-tz") },
    encoding: "utf8",
  });
  const [tz, local] = out.split("|");
  return { tz, local };
}

describe("fuseaux horaires ICU embarqués (assets/icu-tz)", () => {
  it("Maroc à l'heure GMT permanente : 23 h 30 UTC le 18/11/2026 est encore le 18 à Casablanca", () => {
    const r = casablanca("2026-11-18T23:30:00Z");
    expect(r.tz >= "2026c").toBe(true);
    expect(r.local).toBe("2026-11-18 23:30:00");
  });

  it("l'historique reste juste : l'été 2026 était à UTC+1", () => {
    expect(casablanca("2026-07-01T12:00:00Z").local).toBe("2026-07-01 13:00:00");
  });
});

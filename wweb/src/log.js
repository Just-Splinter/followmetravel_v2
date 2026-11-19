// Journaux structurés (une ligne JSON par événement), sans texte de message
// ni numéro en clair : toute suite de 6 chiffres ou plus est masquée
// (numéros, identifiants WhatsApp qui contiennent le numéro).

/** « 212612345678 » → « 2126••••••78 ». */
export function maskPhone(raw) {
  const d = String(raw ?? "").replace(/\D/g, "");
  if (d.length < 6) return d ? "•••" : "";
  return `${d.slice(0, 4)}${"•".repeat(d.length - 6)}${d.slice(-2)}`;
}

/** Masque toutes les suites de 6 chiffres ou plus d'un texte. */
export const scrub = (s) => String(s ?? "").replace(/\d{6,}/g, (m) => maskPhone(m));

const LEVELS = { debug: 10, info: 20, warn: 30, error: 40 };
// Champs jamais journalisés, même masqués.
const FORBIDDEN = new Set(["text", "body", "qr", "dataUrl", "secret", "signature"]);

function clean(v, depth = 0) {
  if (v === null || v === undefined) return v;
  if (typeof v === "string") return scrub(v).slice(0, 500);
  if (typeof v === "number" || typeof v === "boolean") return v;
  if (v instanceof Error) return scrub(v.message).slice(0, 500);
  if (depth > 2) return "[…]";
  if (Array.isArray(v)) return v.slice(0, 10).map((x) => clean(x, depth + 1));
  if (typeof v === "object") {
    const out = {};
    for (const [k, x] of Object.entries(v)) if (!FORBIDDEN.has(k)) out[k] = clean(x, depth + 1);
    return out;
  }
  return String(v);
}

export function createLogger({ level = "info", write = (line) => process.stdout.write(`${line}\n`), now = () => new Date() } = {}) {
  const min = LEVELS[level] ?? LEVELS.info;
  const emit = (lvl, msg, fields) => {
    if (LEVELS[lvl] < min) return;
    write(JSON.stringify({ t: now().toISOString(), level: lvl, msg: scrub(msg), ...(fields ? clean(fields) : {}) }));
  };
  return {
    debug: (m, f) => emit("debug", m, f),
    info: (m, f) => emit("info", m, f),
    warn: (m, f) => emit("warn", m, f),
    error: (m, f) => emit("error", m, f),
  };
}

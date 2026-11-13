/**
 * Erreurs réseau de fetch (undici) → texte de diagnostic, sans secret.
 *
 * undici ne met dans `e.message` que « fetch failed » : la cause réelle est
 * dans `e.cause` (code système ou UND_ERR_*, adresse et port tentés, ou une
 * AggregateError dont `errors` liste chaque adresse IPv4/IPv6 essayée).
 */

/** Retire les clés (valeurs connues et motifs sk-…) et borne le texte. */
export function scrubSecrets(text: unknown, secrets: string[] = [], max = 300): string {
  let out = String(text ?? "");
  for (const s of secrets) if (s) out = out.split(s).join("***");
  return out
    .replace(/sk-[A-Za-z0-9_-]{6,}/g, "sk-***")
    .replace(/AIza[0-9A-Za-z_-]{10,}/g, "AIza***")
    .replace(/Bearer\s+\S+/gi, "Bearer ***")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}

export const isTimeoutError = (e: unknown) => {
  const name = (e as Error)?.name;
  return name === "TimeoutError" || name === "AbortError";
};

const HINTS: Record<string, string> = {
  UND_ERR_CONNECT_TIMEOUT: "connexion TCP/TLS impossible dans le délai",
  UND_ERR_SOCKET: "connexion fermée par l'autre côté",
  UND_ERR_HEADERS_TIMEOUT: "pas d'en-têtes de réponse dans le délai",
  UND_ERR_BODY_TIMEOUT: "corps de réponse interrompu",
  ECONNRESET: "connexion réinitialisée",
  ECONNREFUSED: "connexion refusée",
  ETIMEDOUT: "délai de connexion dépassé",
  ENOTFOUND: "nom de domaine introuvable (DNS)",
  EAI_AGAIN: "résolution DNS temporairement impossible",
  ENETUNREACH: "réseau inaccessible (route IPv6 absente ?)",
  EHOSTUNREACH: "hôte inaccessible",
  EPIPE: "connexion rompue",
  CERT_HAS_EXPIRED: "certificat TLS expiré",
  UNABLE_TO_VERIFY_LEAF_SIGNATURE: "certificat TLS non vérifiable",
  SELF_SIGNED_CERT_IN_CHAIN: "certificat TLS non reconnu (proxy ?)",
  DEPTH_ZERO_SELF_SIGNED_CERT: "certificat TLS auto-signé (proxy ?)",
  ERR_TLS_CERT_ALTNAME_INVALID: "certificat TLS d'un autre domaine (proxy ?)",
};

/** Erreurs réseau qu'une nouvelle tentative a peu de chances de corriger. */
const PERMANENT = /^(ENOTFOUND|CERT_|UNABLE_TO_|SELF_SIGNED|DEPTH_ZERO|ERR_TLS_|ERR_SSL_)/;

type Cause = { code?: unknown; errno?: unknown; message?: unknown; address?: unknown; port?: unknown; family?: unknown; errors?: unknown; name?: unknown; cause?: unknown };

const familyOf = (address: string, family: unknown) => {
  if (family === 6 || family === "IPv6" || address.includes(":")) return "IPv6";
  if (family === 4 || family === "IPv4" || /^\d+\.\d+\.\d+\.\d+$/.test(address)) return "IPv4";
  return "";
};

const target = (c: Cause) => {
  if (typeof c?.address !== "string" || !c.address) return "";
  const fam = familyOf(c.address, c.family);
  const host = c.address.includes(":") ? `[${c.address}]` : c.address;
  return `${host}${c.port ? `:${c.port}` : ""}${fam ? ` ${fam}` : ""}`;
};

/** Cause la plus précise : `e.cause`, éventuellement imbriquée (TLS) ; null si aucune. */
function causeOf(e: unknown): Cause | null {
  let c = (e as Cause)?.cause as Cause | undefined;
  if (!c || typeof c !== "object") return null;
  // TypeError → Error({ cause: Error système }) : on descend tant qu'il n'y a pas de code
  for (let i = 0; i < 3 && !c.code && c.cause && typeof c.cause === "object"; i++) c = c.cause as Cause;
  return c;
}

export interface NetworkFailure {
  /** Code undici / système (ENOTFOUND, UND_ERR_CONNECT_TIMEOUT…), "" si inconnu. */
  code: string;
  /** « UND_ERR_CONNECT_TIMEOUT : connexion … — 1.2.3.4:443 IPv4 ; Connect Timeout Error (…) » */
  detail: string;
  /** Une nouvelle tentative a du sens. */
  transient: boolean;
}

export function describeNetworkError(e: unknown, secrets: string[] = []): NetworkFailure {
  const cause = causeOf(e);
  const code = String(cause?.code ?? cause?.errno ?? "").trim();
  const parts: string[] = [];
  if (code) parts.push(HINTS[code] ? `${code} : ${HINTS[code]}` : code);

  // Adresses tentées : une seule (cause.address) ou une par famille (AggregateError)
  const subs = Array.isArray(cause?.errors) ? (cause!.errors as Cause[]) : [];
  const tried = [target(cause as Cause), ...subs.map((s) => [target(s), s?.code && s.code !== code ? `(${s.code})` : ""].filter(Boolean).join(" "))]
    .filter(Boolean)
    .slice(0, 4);
  if (tried.length) parts.push(`adresse${tried.length > 1 ? "s" : ""} tentée${tried.length > 1 ? "s" : ""} : ${tried.join(", ")}`);

  const raw = typeof cause?.message === "string" ? cause.message : "";
  if (raw && !tried.length) parts.push(raw);
  else if (raw && /attempted address|timeout:/i.test(raw)) parts.push(raw);

  const fallback = (e as Error)?.message || String(e);
  const detail = scrubSecrets(parts.length ? parts.join(" — ") : fallback, secrets, 260);
  return { code, detail, transient: !PERMANENT.test(code) };
}

/** « erreur réseau (CODE : … — adresse) » */
export const networkMessage = (e: unknown, secrets: string[] = []) => `erreur réseau (${describeNetworkError(e, secrets).detail})`;

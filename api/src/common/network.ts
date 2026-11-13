import dns from "node:dns";
import net from "node:net";

/**
 * Réseau sortant de l'API (appels LLM et tests de clés).
 *
 * Incident d'origine : depuis le cluster, des POST vers api.deepseek.com
 * échouaient en « fetch failed » au bout de ~10 s (connectTimeout par défaut
 * d'undici) alors qu'un GET passait — piste : adresses IPv6 ou IP du
 * fournisseur injoignables, sélection de famille défavorable, connexion
 * gardée ouverte vers un mauvais endpoint.
 *
 * - `configureNetwork()` (au démarrage, avant tout appel) : résolution DNS
 *   IPv4 d'abord et auto-sélection de famille (« Happy Eyeballs ») pour tout
 *   le process.
 * - `initLlmDispatcher()` : dispatcher undici dédié aux fournisseurs IA, avec
 *   un connectTimeout explicite et un keep-alive court.
 *
 * Sans nouvelle dépendance npm : `node:undici` n'existe pas et Node 22
 * n'expose pas la classe Agent d'undici. On reprend celle du dispatcher
 * global de fetch, publié sous Symbol.for("undici.globalDispatcher.1") (le
 * contrat qu'undici utilise lui-même entre versions) et créé au premier
 * fetch — un fetch("data:,") local suffit. Si elle est introuvable (version
 * de Node différente), fetch garde son dispatcher par défaut : comportement
 * d'avant, signalé dans les logs.
 *
 * Variables d'environnement (valeurs par défaut) :
 *   NET_DNS_RESULT_ORDER=ipv4first          (ipv4first | ipv6first | verbatim)
 *   NET_AUTO_SELECT_FAMILY=true
 *   NET_AUTO_SELECT_FAMILY_TIMEOUT_MS=500   (par adresse tentée ; défaut Node : 250)
 *   AI_CONNECT_TIMEOUT_MS=15000
 *   AI_KEEPALIVE_MS=4000
 */

export interface NetworkOptions {
  dnsResultOrder: "ipv4first" | "ipv6first" | "verbatim";
  autoSelectFamily: boolean;
  autoSelectFamilyAttemptTimeoutMs: number;
  connectTimeoutMs: number;
  keepAliveMs: number;
}

const int = (raw: string | undefined, fallback: number, min: number, max: number) => {
  const n = Number(raw);
  return raw !== undefined && raw !== "" && Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n))) : fallback;
};

export function readNetworkOptions(env: NodeJS.ProcessEnv = process.env): NetworkOptions {
  const order = (env.NET_DNS_RESULT_ORDER || "").trim();
  return {
    dnsResultOrder: order === "verbatim" || order === "ipv6first" ? order : "ipv4first",
    autoSelectFamily: (env.NET_AUTO_SELECT_FAMILY || "true").trim() !== "false",
    autoSelectFamilyAttemptTimeoutMs: int(env.NET_AUTO_SELECT_FAMILY_TIMEOUT_MS, 500, 10, 10_000),
    connectTimeoutMs: int(env.AI_CONNECT_TIMEOUT_MS, 15_000, 1_000, 60_000),
    keepAliveMs: int(env.AI_KEEPALIVE_MS, 4_000, 1_000, 60_000),
  };
}

/** Réglages globaux du process : à appeler avant le premier appel sortant. */
export function configureNetwork(opts: NetworkOptions): string {
  dns.setDefaultResultOrder(opts.dnsResultOrder as "ipv4first" | "verbatim");
  net.setDefaultAutoSelectFamily(opts.autoSelectFamily);
  net.setDefaultAutoSelectFamilyAttemptTimeout(opts.autoSelectFamilyAttemptTimeoutMs);
  return `DNS ${opts.dnsResultOrder}, autoSelectFamily ${opts.autoSelectFamily ? `oui (${opts.autoSelectFamilyAttemptTimeoutMs} ms)` : "non"}`;
}

type Dispatcher = NonNullable<RequestInit["dispatcher"]>;
let llm: Dispatcher | undefined;

/** Dispatcher des appels aux fournisseurs IA (undefined : celui de fetch par défaut). */
export const llmDispatcher = (): Dispatcher | undefined => llm;

/** Crée le dispatcher dédié. Renvoie une ligne de log (succès ou repli). */
export async function initLlmDispatcher(opts: NetworkOptions): Promise<string> {
  try {
    const key = Symbol.for("undici.globalDispatcher.1");
    const g = globalThis as unknown as Record<symbol, unknown>;
    if (!g[key]) await fetch("data:,").then((r) => r.arrayBuffer()).catch(() => undefined);
    const Agent = (g[key] as { constructor?: new (o: unknown) => Dispatcher } | undefined)?.constructor;
    if (typeof Agent !== "function" || (Agent as unknown) === Object) throw new Error("classe Agent d'undici introuvable");
    llm = new Agent({
      connect: {
        timeout: opts.connectTimeoutMs,
        autoSelectFamily: opts.autoSelectFamily,
        autoSelectFamilyAttemptTimeout: opts.autoSelectFamilyAttemptTimeoutMs,
      },
      keepAliveTimeout: opts.keepAliveMs,
      keepAliveMaxTimeout: opts.keepAliveMs * 2,
    });
    return `dispatcher IA : connectTimeout ${opts.connectTimeoutMs} ms, keep-alive ${opts.keepAliveMs} ms`;
  } catch (e) {
    llm = undefined;
    return `dispatcher IA par défaut (${(e as Error).message})`;
  }
}

/** Tests : retour au dispatcher par défaut. */
export function resetLlmDispatcher() {
  llm = undefined;
}

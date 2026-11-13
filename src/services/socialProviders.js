// Dashboard → Réseaux : fournisseur de publication de chaque réseau (« en
// direct » par l'application de l'agence, « via Postiz », ou « à la main ») et
// comptes Postiz. Fonctions pures, testées dans socialProviders.test.js.

/** URL de l'API publique de Postiz en version cloud (modifiable pour une instance auto-hébergée). */
export const POSTIZ_CLOUD_URL = "https://api.postiz.com/public/v1";
/** Interface Postiz (cloud) : connexion des réseaux, clé API. */
export const POSTIZ_APP_URL = "https://platform.postiz.com";

export const PROVIDERS = {
  direct: { label: "En direct", short: "Direct", hint: "Par l'application de l'agence (Meta, TikTok)." },
  postiz: { label: "Via Postiz", short: "Postiz", hint: "Postiz publie avec le compte connecté dans Postiz." },
  manual: { label: "À la main", short: "Manuel", hint: "Vous publiez depuis l'application du réseau avec le visuel et la légende préparés ici." },
};
export const PROVIDER_KEYS = Object.keys(PROVIDERS);

/** Réseaux publiables « en direct » (application de l'agence). Les autres : Postiz ou à la main. */
export const DIRECT_NETWORKS = ["facebook", "instagram", "tiktok"];

/** Identifiants Postiz (champ `identifier` des intégrations, `settings.__type` des posts) par réseau. */
export const POSTIZ_IDENTIFIERS = {
  facebook: ["facebook"],
  instagram: ["instagram", "instagram-standalone"],
  tiktok: ["tiktok"],
  youtube: ["youtube"],
  linkedin: ["linkedin", "linkedin-page"],
  x: ["x"],
};

/** Réseau du module correspondant à un identifiant Postiz (null : réseau non géré ici). */
export function networkOfIdentifier(identifier) {
  const id = String(identifier || "").toLowerCase();
  return Object.keys(POSTIZ_IDENTIFIERS).find((n) => POSTIZ_IDENTIFIERS[n].includes(id)) || null;
}

/** Fournisseurs proposés pour un réseau. */
export const providersFor = (network) => (DIRECT_NETWORKS.includes(network) ? ["direct", "postiz", "manual"] : ["postiz", "manual"]);
/** Fournisseur par défaut : en direct pour Meta et TikTok (comportement historique), à la main sinon. */
export const defaultProvider = (network) => (DIRECT_NETWORKS.includes(network) ? "direct" : "manual");

const str = (v) => (v === undefined || v === null ? "" : String(v));

/**
 * Fournisseur de chaque réseau à partir des réglages bruts : `providers`
 * ({ facebook: { provider, postizIntegrationId } }), sinon les champs du même
 * nom dans `networks[]` ou `plans` ; valeur inconnue → fournisseur par défaut.
 */
export function normalizeProviders(raw, networks) {
  const s = raw && typeof raw === "object" ? raw : {};
  const out = {};
  for (const n of networks) {
    const fromNetworks = Array.isArray(s.networks) ? s.networks.find((x) => x?.network === n) : null;
    const src = (s.providers && typeof s.providers === "object" ? s.providers[n] : null) || fromNetworks || s.plans?.[n] || {};
    const p = typeof src === "string" ? src : src.provider;
    const provider = providersFor(n).includes(p) ? p : defaultProvider(n);
    const o = typeof src === "object" ? src : {};
    out[n] = {
      provider,
      postizIntegrationId: str(o.postizIntegrationId ?? o.postiz_integration_id),
      // Compte Postiz mémorisé par l'API au choix (affiché tant que la liste n'est pas relue).
      postizName: str(o.postizName),
      postizPicture: str(o.postizPicture),
    };
  }
  return out;
}

/** L'API en service gère le choix du fournisseur (clé `providers`, ou `provider` sur les réseaux). */
export const providersSupportedIn = (raw) =>
  !!raw && typeof raw === "object" && ((raw.providers && typeof raw.providers === "object") || (Array.isArray(raw.networks) && raw.networks.some((x) => x && "provider" in x)));

/** Compte connecté dans Postiz (GET /v1/social/postiz/integrations). */
export function normalizeIntegration(i) {
  const identifier = str(i?.identifier ?? i?.providerIdentifier ?? i?.provider_identifier ?? i?.provider).toLowerCase();
  return {
    id: str(i?.id ?? i?.integrationId),
    name: str(i?.name).trim(),
    identifier,
    network: networkOfIdentifier(identifier),
    avatar: str(i?.picture ?? i?.avatar ?? i?.avatarUrl),
    profile: str(i?.profile ?? i?.username).replace(/^@/, ""),
    disabled: !!i?.disabled,
    refreshNeeded: !!(i?.refreshNeeded ?? i?.refresh_needed ?? i?.inBetweenSteps),
    customer: i?.customer?.name ? str(i.customer.name) : "",
  };
}
export function normalizeIntegrations(raw) {
  const list = Array.isArray(raw) ? raw : Array.isArray(raw?.integrations) ? raw.integrations : Array.isArray(raw?.items) ? raw.items : [];
  return list.map(normalizeIntegration).filter((i) => i.id);
}

/** Comptes Postiz utilisables pour un réseau (désactivés compris, signalés). */
export const integrationsFor = (list, network) => (list || []).filter((i) => i.network === network);

/** Libellé d'un compte Postiz : « Nom (@profil) ». */
export const integrationLabel = (i) => (i ? `${i.name || i.profile || "Compte"}${i.profile && i.profile !== i.name ? ` (@${i.profile})` : ""}` : "");

const connectedAccount = (accounts, network) =>
  (accounts || []).find((a) => a.network === network && (a.status === "connected" || a.displayStatus === "expiring")) || null;

/**
 * Chemin de publication effectif d'un réseau.
 * `integrations` : comptes Postiz (null : liste inconnue, non vérifiée ici).
 * → { provider, mode: "auto" | "manual", account: { name, avatar, username } | null, integration, issue }
 * `issue` : pourquoi le réseau retombe en manuel (ou ce qui est à surveiller).
 */
export function networkRoute(network, { accounts = [], settings = null, integrations = null } = {}) {
  const conf = settings?.providers?.[network] || { provider: defaultProvider(network), postizIntegrationId: "" };
  const provider = providersFor(network).includes(conf.provider) ? conf.provider : defaultProvider(network);
  if (provider === "manual") return { provider, mode: "manual", account: null, integration: null, issue: null };
  if (provider === "direct") {
    const a = connectedAccount(accounts, network);
    if (!a) return { provider, mode: "manual", account: null, integration: null, issue: "Compte non connecté : publication à la main en attendant." };
    return { provider, mode: "auto", account: { name: a.name || a.username || "", avatar: a.avatar || "", username: a.username || "" }, integration: null, issue: null };
  }
  // Postiz
  if (!settings?.postizApiKeySet || settings?.postizApiKeyUnreadable) {
    return { provider, mode: "manual", account: null, integration: null, issue: "Clé API Postiz absente ou illisible : publication à la main en attendant." };
  }
  if (!conf.postizIntegrationId) return { provider, mode: "manual", account: null, integration: null, issue: "Choisissez le compte Postiz à utiliser." };
  if (!Array.isArray(integrations)) {
    const account = conf.postizName ? { name: conf.postizName, avatar: conf.postizPicture || "", username: "" } : null;
    return { provider, mode: "auto", account, integration: { id: conf.postizIntegrationId }, issue: null };
  }
  const i = integrations.find((x) => x.id === conf.postizIntegrationId);
  if (!i) return { provider, mode: "manual", account: null, integration: null, issue: "Le compte Postiz choisi n'existe plus : actualisez la liste ou choisissez-en un autre." };
  const account = { name: i.name || i.profile, avatar: i.avatar, username: i.profile };
  if (i.disabled || i.refreshNeeded) return { provider, mode: "auto", account, integration: i, issue: "Compte désactivé ou à reconnecter dans Postiz : la publication échouera tant qu'il n'est pas réparé." };
  return { provider, mode: "auto", account, integration: i, issue: null };
}

/** Libellé court du chemin : « Auto », « Postiz », « Manuel ». */
export const routeShort = (route) => (route.mode === "manual" ? "Manuel" : route.provider === "postiz" ? "Postiz" : "Auto");

/** Interface Postiz à ouvrir pour connecter les comptes : cloud → platform.postiz.com ; auto-hébergée → origine de l'URL. */
export function postizAppUrl(baseUrl) {
  const v = str(baseUrl).trim();
  if (!v || /(^|\.)api\.postiz\.com$/i.test(safeHost(v))) return POSTIZ_APP_URL;
  try {
    return new URL(v).origin;
  } catch {
    return POSTIZ_APP_URL;
  }
}
function safeHost(v) {
  try {
    return new URL(v).hostname;
  } catch {
    return "";
  }
}

/** Erreur sur l'URL de l'API Postiz (https absolue), ou null. */
export function postizUrlError(raw) {
  const v = str(raw).trim();
  if (!v) return null;
  try {
    const u = new URL(v);
    if (u.protocol !== "https:") return "Adresse en https attendue.";
    if (u.search || u.hash) return "Sans paramètres ni #.";
    return null;
  } catch {
    return "Adresse invalide (ex. : https://api.postiz.com/public/v1).";
  }
}

/**
 * Corps du PUT des réglages pour changer le fournisseur d'un seul réseau
 * (l'API fusionne avec les autres). « via Postiz » exige le compte Postiz :
 * null tant qu'il n'est pas choisi (ne pas envoyer dans ce cas).
 */
export function providersPatch(providers, network, change) {
  const cur = providers?.[network] || { provider: defaultProvider(network), postizIntegrationId: "" };
  const next = { provider: change.provider ?? cur.provider, postizIntegrationId: change.postizIntegrationId ?? cur.postizIntegrationId ?? "" };
  if (next.provider !== "postiz") next.postizIntegrationId = "";
  if (next.provider === "postiz" && !next.postizIntegrationId) return null;
  return { providers: { [network]: { provider: next.provider, postizIntegrationId: next.postizIntegrationId || null } } };
}

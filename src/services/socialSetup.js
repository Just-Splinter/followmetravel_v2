// Mise en route : étapes du module Réseaux et carte « Mise en route » du
// tableau de bord. Fonctions pures (testées dans socialSetup.test.js) : les
// états sont calculés à partir des réponses réelles des API ; une source
// absente (404, erreur) vaut `null`.
import { isFilled } from "./agency";
import { NETWORK_KEYS, networkOf } from "./socialFormat";
import { isVideoUrl } from "./socialVideo";

/** États d'une étape. */
export const STEP_STATE = {
  done: { label: "Fait", cls: "ok" },
  todo: { label: "À faire", cls: "warn" },
  blocked: { label: "Bloqué", cls: "muted" },
};

const VALIDATED = ["approved", "scheduled", "publishing", "published"];
const connectedOf = (accounts, network) => (accounts || []).find((a) => a.network === network && ["connected"].includes(a.status));
const anyOf = (accounts, network) => (accounts || []).find((a) => a.network === network);

/**
 * Étapes de mise en route du module Réseaux.
 * @param {object} d
 * @param {boolean} d.available  l'API répond (routes /v1/social présentes)
 * @param {object|null} d.settings  réglages normalisés (null : non lisibles, ex. rôle conseiller)
 * @param {Array} d.accounts  comptes normalisés
 * @param {Array} d.posts  posts normalisés
 * @param {object|null} d.stats  statistiques normalisées
 * @param {boolean} d.redirectCopied  l'URI de redirection a été copiée depuis ce navigateur
 * @param {Array|null} d.videos  rendus vidéo normalisés (null : routes /v1/social/videos absentes ou illisibles)
 * @param {Array|null} d.integrations  comptes Postiz normalisés (null : non lus)
 * @param {boolean|null} d.aiAvailable  routes IA présentes (false : 404 ; null : inconnu)
 * @param {boolean} d.aiTried  une génération IA a déjà réussi depuis ce navigateur
 * @returns {Array<{ key, title, text, state, reason?, manualOptional?, optional?, group?, action: { label, tab, anchor? } }>}
 * `group` : parcours facultatif (« tiktok » : TikTok en direct ; « postiz » : via Postiz).
 */
export function socialSetupSteps({ available = true, settings = null, accounts = [], posts = [], stats = null, redirectCopied = false, videos = null, integrations = null, aiAvailable = null, aiTried = false } = {}) {
  const plans = settings?.plans || {};
  const planOn = NETWORK_KEYS.some((n) => plans[n]?.enabled && plans[n]?.slots?.length && plans[n]?.days?.length);
  const appId = !!settings?.metaAppId;
  const unreadable = !!settings?.metaAppSecretUnreadable;
  const creds = appId && !!settings?.metaAppSecretSet && !unreadable;
  const fb = connectedOf(accounts, "facebook");
  const fbAny = anyOf(accounts, "facebook");
  const ig = connectedOf(accounts, "instagram");
  const igAny = anyOf(accounts, "instagram");
  const live = (posts || []).filter((p) => p.status !== "cancelled");
  const validated = live.some((p) => VALIDATED.includes(p.status));
  const published = live.some((p) => p.status === "published" || p.targets?.some((t) => t.status === "published"));
  const clicks = Number(stats?.totals?.clicks) || 0;
  const doneVideos = (videos || []).filter((v) => v.status === "done").length;
  const videoInPost = live.some((p) => (p.media || []).some((u) => isVideoUrl(u)));
  const hasVideo = doneVideos > 0 || videoInPost;
  const agentPosts = live.filter((p) => /^agent(:|$)/.test(String(p.source || ""))).length;
  const aiDone = aiTried || agentPosts > 0;

  const steps = [
    {
      key: "plan",
      title: "Activer les réseaux et définir le plan",
      text: planOn
        ? "Au moins un réseau est activé avec ses jours et ses créneaux."
        : "Choisissez les réseaux utilisés, le nombre de posts par semaine et les heures de publication.",
      state: planOn ? "done" : "todo",
      action: { label: "Ouvrir le plan", tab: "plan" },
    },
    {
      key: "meta-app",
      title: "Créer l'application Meta",
      text: appId ? "L'application Meta existe (App ID enregistré)." : "Une seule fois : un compte développeur Meta et une application de type Entreprise.",
      state: appId ? "done" : "todo",
      manualOptional: true,
      action: { label: "Voir le guide", tab: "connexions", anchor: "meta-guide" },
    },
    {
      key: "meta-keys",
      title: "Saisir l'App ID et l'App Secret",
      text: creds
        ? `App ID ${settings.metaAppId} et App Secret enregistrés.`
        : unreadable
          ? "L'App Secret enregistré est illisible (clé du serveur changée) : ressaisissez-le."
          : appId
          ? "L'App Secret manque : copiez-le depuis Paramètres de l'app → Général."
          : "À copier depuis Meta : Paramètres de l'app → Général.",
      state: creds ? "done" : "todo",
      manualOptional: true,
      action: { label: "Saisir les identifiants", tab: "connexions", anchor: "meta-app" },
    },
    {
      key: "redirect",
      title: "Copier l'URI de redirection dans Meta",
      text: fbAny || redirectCopied
        ? "URI de redirection copiée. Vérifiez qu'elle est collée dans Facebook Login for Business → Paramètres."
        : "À coller dans Facebook Login for Business → Paramètres → URI de redirection OAuth valides.",
      state: fbAny || redirectCopied ? "done" : "todo",
      manualOptional: true,
      action: { label: "Copier l'URI", tab: "connexions", anchor: "meta-redirect" },
    },
    {
      key: "connect",
      title: "Connecter Facebook et Instagram, puis choisir la Page",
      text: fb
        ? `Page « ${fb.name || "Facebook"} » connectée.`
        : fbAny && ["expired", "error"].includes(fbAny.status)
          ? "La connexion a expiré ou échoué : reconnectez le compte."
          : "Autorisez l'application puis choisissez la Page Facebook de l'agence.",
      state: fb ? "done" : creds ? "todo" : "blocked",
      reason: fb || creds ? undefined : "Enregistrez d'abord l'App ID et l'App Secret.",
      manualOptional: true,
      action: { label: fbAny && !fb ? "Reconnecter" : "Connecter", tab: "connexions", anchor: "meta-connect" },
    },
    {
      key: "instagram",
      title: "Relier le compte Instagram professionnel à la Page",
      text: ig
        ? `Compte Instagram « ${ig.name || "Instagram"} » relié.`
        : igAny
          ? "Le compte Instagram n'est plus connecté : reconnectez Facebook / Instagram."
          : "Aucun compte Instagram professionnel n'est relié à la Page connectée.",
      state: ig ? "done" : fb ? "todo" : "blocked",
      reason: ig || fb ? undefined : "Connectez d'abord la Page Facebook.",
      manualOptional: true,
      action: { label: "Voir comment faire", tab: "connexions", anchor: "meta-guide-ig" },
    },
    {
      key: "first-post",
      title: "Créer un premier post",
      text: live.length ? `${live.length} post${live.length > 1 ? "s" : ""} créé${live.length > 1 ? "s" : ""}.` : "Visuel, légende, lien vers une page du site et date de publication.",
      state: live.length ? "done" : "todo",
      action: { label: "Nouveau post", tab: "posts", anchor: "new" },
    },
    {
      key: "validate",
      title: "Le faire valider",
      text: validated ? "Un post au moins est validé." : "Soumettez le post : un administrateur l'approuve avant toute publication.",
      state: validated ? "done" : live.length ? "todo" : "blocked",
      reason: validated || live.length ? undefined : "Créez d'abord un post.",
      action: { label: "Voir les posts", tab: "posts" },
    },
    {
      key: "measure",
      title: "Vérifier la mesure",
      text: clicks
        ? `${clicks} clic${clicks > 1 ? "s" : ""} enregistré${clicks > 1 ? "s" : ""} sur les liens courts.`
        : "Ouvrez le lien court d'un post publié : le clic doit apparaître dans l'onglet Mesure.",
      state: clicks ? "done" : published ? "todo" : "blocked",
      reason: clicks || published ? undefined : "Publiez d'abord un post.",
      action: { label: "Ouvrir la mesure", tab: "mesure" },
    },
    {
      key: "first-video",
      title: "Créer une première vidéo",
      text: hasVideo
        ? doneVideos
          ? `${doneVideos} vidéo${doneVideos > 1 ? "s" : ""} générée${doneVideos > 1 ? "s" : ""} à partir des photos du catalogue.`
          : "Un post contient une vidéo."
        : "Diaporama de 10 à 45 s généré à partir des photos du catalogue (titre, prix, dates, logo), pour les Reels, TikTok et Shorts.",
      state: hasVideo ? "done" : videos ? "todo" : "blocked",
      reason: hasVideo || videos ? undefined : "Disponible après la mise à jour de l'API.",
      optional: true,
      action: { label: "Créer une vidéo", tab: "posts", anchor: "new-video" },
    },
    {
      key: "try-ai",
      title: "Essayer la création avec l'IA",
      text: aiDone
        ? agentPosts
          ? `${agentPosts} brouillon${agentPosts > 1 ? "s" : ""} proposé${agentPosts > 1 ? "s" : ""} par l'Agent Réseaux.`
          : "Une légende a déjà été générée à partir du catalogue."
        : "Choisissez un voyage, une destination ou l'Omra : l'IA rédige les légendes de chaque réseau à partir des prix et des dates réels. Rien n'est publié sans validation.",
      state: aiDone ? "done" : aiAvailable === false ? "blocked" : "todo",
      reason: aiDone || aiAvailable !== false ? undefined : API_LATER,
      optional: true,
      action: { label: "Créer avec l'IA", tab: "posts", anchor: "new-ai" },
    },
    ...tiktokSteps({ settings, accounts, posts: live }),
    ...postizSteps({ settings, integrations }),
  ];

  if (!available) {
    return steps.map((s) => ({ ...s, state: "blocked", reason: "Disponible après la mise à jour de l'API." }));
  }
  return steps;
}

const API_LATER = "Disponible après la mise à jour de l'API.";
const AUTO_DONE = ["published", "sent_to_inbox"];

/** Parcours facultatif « TikTok en direct » : application, identifiants, connexion, mode, première vidéo. */
function tiktokSteps({ settings, accounts, posts }) {
  const supported = !!settings?.tiktokSupported;
  const key = !!settings?.tiktokClientKey;
  const unreadable = !!settings?.tiktokClientSecretUnreadable;
  const creds = key && !!settings?.tiktokClientSecretSet && !unreadable;
  const tt = connectedOf(accounts, "tiktok");
  const ttAny = anyOf(accounts, "tiktok");
  const direct = settings?.tiktokMode === "direct";
  const audited = !!settings?.tiktokAudited;
  const sent = (posts || []).some((p) => (p.targets || []).some((t) => t.network === "tiktok" && t.mode === "auto" && AUTO_DONE.includes(t.status)));
  const base = { optional: true, group: "tiktok" };
  const off = supported ? {} : { state: "blocked", reason: API_LATER };
  return [
    {
      ...base,
      key: "tiktok-app",
      title: "Créer l'application TikTok",
      text: key ? "L'application TikTok existe (Client key enregistrée)." : "Une seule fois : un compte sur developers.tiktok.com, une app Web avec Login Kit et Content Posting API.",
      state: key ? "done" : "todo",
      action: { label: "Voir le guide", tab: "connexions", anchor: "tiktok-guide" },
      ...off,
    },
    {
      ...base,
      key: "tiktok-keys",
      title: "Saisir la Client key et le Client secret",
      text: creds
        ? `Client key ${settings.tiktokClientKey} et Client secret enregistrés.`
        : unreadable
          ? "Le Client secret enregistré est illisible (clé du serveur changée) : ressaisissez-le."
          : "À copier depuis le portail TikTok : Manage apps → votre app → Credentials.",
      state: creds ? "done" : "todo",
      action: { label: "Saisir les identifiants", tab: "connexions", anchor: "tiktok-app" },
      ...off,
    },
    {
      ...base,
      key: "tiktok-connect",
      title: "Connecter le compte TikTok",
      text: tt
        ? `Compte TikTok « ${tt.name || tt.username || "TikTok"} » connecté.`
        : ttAny && ["expired", "error"].includes(ttAny.status)
          ? "La connexion TikTok a expiré ou échoué : reconnectez le compte."
          : "Autorisez l'application depuis le compte TikTok de l'agence.",
      state: tt ? "done" : creds ? "todo" : "blocked",
      reason: tt || creds ? undefined : "Enregistrez d'abord la Client key et le Client secret.",
      action: { label: ttAny && !tt ? "Reconnecter" : "Connecter", tab: "connexions", anchor: "tiktok-connect" },
      ...off,
    },
    {
      ...base,
      key: "tiktok-mode",
      title: "Choisir le mode de publication TikTok",
      text: direct
        ? audited
          ? "Publication directe, audit TikTok accordé : la confidentialité choisie dans l'éditeur s'applique."
          : "Publication directe sans audit : les vidéos restent privées. Demandez l'audit à TikTok, ou passez en « Brouillon dans l'app »."
        : "Brouillon dans l'app TikTok : la vidéo arrive dans l'app, vous la publiez depuis l'app.",
      state: direct && !audited ? "todo" : "done",
      action: { label: "Voir le mode", tab: "connexions", anchor: "tiktok-mode" },
      ...off,
    },
    {
      ...base,
      key: "tiktok-first",
      title: "Envoyer une première vidéo sur TikTok",
      text: sent ? "Une vidéo est partie sur TikTok." : "Créez un post TikTok avec une vidéo (« Créer une vidéo »), puis faites-le valider.",
      state: sent ? "done" : tt ? "todo" : "blocked",
      reason: sent || tt ? undefined : "Connectez d'abord le compte TikTok.",
      action: { label: "Nouveau post", tab: "posts", anchor: "new" },
      ...off,
    },
  ];
}

/** Parcours facultatif « via Postiz » : compte et réseaux dans Postiz, clé API, choix du fournisseur. */
function postizSteps({ settings, integrations }) {
  const supported = !!settings?.postizSupported;
  const keySet = !!settings?.postizApiKeySet && !settings?.postizApiKeyUnreadable;
  const accounts = Array.isArray(integrations) ? integrations : null;
  const routed = Object.entries(settings?.providers || {}).filter(([, p]) => p.provider === "postiz" && p.postizIntegrationId);
  const base = { optional: true, group: "postiz" };
  const off = supported ? {} : { state: "blocked", reason: API_LATER };
  return [
    {
      ...base,
      key: "postiz-key",
      title: "Créer un compte Postiz et saisir sa clé API",
      text: keySet
        ? `Clé API Postiz enregistrée (··· ${settings.postizApiKeyLast4 || "····"}).`
        : settings?.postizApiKeyUnreadable
          ? "La clé API Postiz enregistrée est illisible (clé du serveur changée) : ressaisissez-la."
          : "Un compte sur postiz.com, puis la clé de l'API publique (Settings → Public API) à coller dans Connexions.",
      state: keySet ? "done" : "todo",
      action: { label: "Voir le guide", tab: "connexions", anchor: "postiz-guide" },
      ...off,
    },
    {
      ...base,
      key: "postiz-accounts",
      title: "Connecter les réseaux dans Postiz",
      text: accounts?.length
        ? `${accounts.length} compte${accounts.length > 1 ? "s" : ""} connecté${accounts.length > 1 ? "s" : ""} dans Postiz.`
        : "Dans Postiz, ajoutez les comptes (Add Channel), puis « Actualiser » dans Connexions.",
      state: accounts?.length ? "done" : keySet ? "todo" : "blocked",
      reason: accounts?.length || keySet ? undefined : "Enregistrez d'abord la clé API Postiz.",
      action: { label: "Voir les comptes", tab: "connexions", anchor: "postiz-app" },
      ...off,
    },
    {
      ...base,
      key: "postiz-route",
      title: "Choisir « via Postiz » pour un réseau",
      text: routed.length
        ? `Publié via Postiz : ${routed.map(([n]) => networkOf(n).label).join(", ")}.`
        : "Sur la carte d'un réseau (Connexions), « Publier : via Postiz » puis le compte Postiz à utiliser. YouTube, LinkedIn et X deviennent automatiques.",
      state: routed.length ? "done" : accounts?.length ? "todo" : "blocked",
      reason: routed.length || accounts?.length ? undefined : "Connectez d'abord un compte dans Postiz.",
      action: { label: "Choisir", tab: "connexions", anchor: "soc-netcards" },
      ...off,
    },
  ];
}

/** Avancement des étapes obligatoires (les étapes facultatives ne comptent pas) : { done, total, finished }. */
export function setupProgress(steps) {
  const required = steps.filter((s) => !s.optional);
  const done = required.filter((s) => s.state === "done").length;
  return { done, total: required.length, finished: required.length > 0 && done === required.length };
}

/** Le mode manuel suffit tant que la Page Meta n'est pas connectée. */
export const manualModeOnly = (accounts) => !(accounts || []).some((a) => ["facebook", "instagram"].includes(a.network) && a.status === "connected");

/* ─── Carte « Mise en route » du tableau de bord (admin) ────────────────── */

const INTEGRATIONS = [
  { name: "DEEPSEEK_API_KEY", label: "Clé DeepSeek", hint: "Traduction automatique et agent de l'éditeur" },
  { name: "OPENROUTER_API_KEY", label: "Clé OpenRouter", hint: "Import de brochures PDF" },
  { name: "GOOGLE_PLACES_API_KEY", label: "Clé Google Places", hint: "Avis Google de la page d'accueil" },
];

const AGENCY_FIELDS = [
  ["city", "ville"],
  ["ice", "ICE"],
  ["rc", "RC"],
  ["taxId", "IF"],
  ["patente", "Patente"],
];

const longDate = (s) => {
  const d = new Date(`${String(s).slice(0, 10)}T00:00:00`);
  return Number.isNaN(d.getTime()) ? s : d.toLocaleDateString("fr-FR", { day: "numeric", month: "long", year: "numeric" });
};

/**
 * Configurations encore à faire sur le back-office. Chaque source vaut
 * `null` quand elle n'a pas pu être lue (404, erreur, droits) : elle est
 * ignorée. Les éléments faits ne sont pas renvoyés.
 * @param {{ integrations?: Array|null, indexing?: object|null, socialAccounts?: Array|null, agency?: object|null }} src
 * @returns {Array<{ key, label, hint, to, tone: "todo" | "warn" | "info" }>}
 */
export function globalSetupItems({ integrations = null, indexing = null, socialAccounts = null, agency = null } = {}) {
  const items = [];

  if (Array.isArray(integrations)) {
    for (const def of INTEGRATIONS) {
      const it = integrations.find((i) => i.name === def.name);
      if (!it) continue; // clé inconnue de l'API en service : rien à afficher
      if (it.unreadable) items.push({ key: def.name, label: def.label, hint: "Clé illisible : ressaisissez-la", to: "/dashboard/settings?rubrique=integrations", tone: "warn" });
      else if (!it.configured && it.source !== "environment" && it.source !== "dashboard") items.push({ key: def.name, label: def.label, hint: `${def.hint} — non configurée`, to: "/dashboard/settings?rubrique=integrations", tone: "todo" });
    }
  }

  if (indexing && typeof indexing === "object" && !indexing.searchConsole?.connected) {
    items.push({ key: "search-console", label: "Google Search Console", hint: "Vérifier le domaine et envoyer le sitemap", to: "/dashboard/seo?tab=indexation", tone: "todo" });
  }

  if (Array.isArray(socialAccounts)) {
    const meta = socialAccounts.filter((a) => a.network === "facebook" || a.network === "instagram");
    const ok = meta.filter((a) => a.status === "connected");
    // Comptes en direct (Meta, TikTok) à reconnecter.
    const broken = socialAccounts.filter((a) => ["facebook", "instagram", "tiktok"].includes(a.network)).filter((a) => a.status === "expired" || a.status === "error" || a.expiresSoon);
    if (broken.length) {
      items.push({ key: "social-expired", label: "Réseaux sociaux à reconnecter", hint: broken.map((a) => a.name || a.network).join(", "), to: "/dashboard/reseaux?tab=connexions", tone: "warn" });
    } else if (!ok.length) {
      items.push({ key: "social", label: "Connecter Facebook / Instagram", hint: "Publication automatique (le mode manuel marche déjà)", to: "/dashboard/reseaux?tab=connexions", tone: "todo" });
    }
  }

  if (agency && typeof agency === "object") {
    const missing = AGENCY_FIELDS.filter(([k]) => !isFilled(agency[k])).map(([, label]) => label);
    if (missing.length) {
      items.push({ key: "agency", label: "Fiche agence incomplète", hint: `À renseigner : ${missing.join(", ")}`, to: "/dashboard/settings?rubrique=agency", tone: "todo" });
    }
    if (agency.comingSoon) {
      items.push({
        key: "coming-soon",
        label: "Page « Bientôt en ligne » active",
        hint: agency.launchDate ? `Site fermé au public — lancement le ${longDate(agency.launchDate)}` : "Site fermé au public, sans date de lancement",
        to: "/dashboard/settings?rubrique=agency",
        tone: "info",
      });
    }
  }

  return items;
}

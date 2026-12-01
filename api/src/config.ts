// Configuration lue une seule fois depuis l'environnement (Secret/ConfigMap
// Kubernetes en production, api/.env en local). Les variables obligatoires
// font échouer le démarrage plutôt qu'une requête plus tard.

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Variable d'environnement manquante : ${name}`);
  return value;
}

function optional(name: string, fallback = ""): string {
  return process.env[name] ?? fallback;
}

function list(name: string, fallback = ""): string[] {
  return optional(name, fallback)
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

export interface Config {
  port: number;
  databaseUrl: string;
  /** Origines du front autorisées (CORS + redirections OAuth / récupération). */
  frontOrigins: string[];
  /** URL publique de l'API, pour le redirect_uri Google. */
  apiPublicUrl: string;
  cookie: {
    secret: string;
    secure: boolean;
    sameSite: "lax" | "none";
    sessionDays: number;
  };
  s3: {
    endPoint: string;
    port: number;
    useSSL: boolean;
    accessKey: string;
    secretKey: string;
    bucket: string;
    /**
     * Bucket privé (aucune lecture anonyme) : pièces sensibles des dossiers
     * (passeports, reçus, certificats, justificatifs de dépense), servies par
     * l'API avec des liens signés de courte durée.
     */
    privateBucket?: string;
    /** Base publique des fichiers : `${publicUrl}/${fileId}`. */
    publicUrl: string;
  };
  google: { clientId: string; clientSecret: string };
  /** Avis Google (Places API) de la page d'accueil. Sans clé : désactivés. */
  googlePlaces: { apiKey: string; placeId: string; query: string; cid: string };
  /**
   * Fonctions IA du dashboard (routes /v1/ai). Clés vides : la fonction
   * concernée répond 503 et le dashboard l'affiche indisponible. Modèles
   * optionnels : essayés avant la chaîne par défaut.
   * Les clés (ici et googlePlaces.apiKey) ne sont qu'un repli : la clé saisie
   * dans le dashboard passe avant (SecretsService, Paramètres → Intégrations).
   */
  ai: {
    /** Traduction EN/AR et agent de l'éditeur. */
    deepseekApiKey: string;
    /** Import PDF → package. */
    openrouterApiKey: string;
    translateModel: string;
    agentModel: string;
    pdfModel: string;
    pdfVisionModel: string;
  };
  /**
   * Chiffrement des clés saisies dans le dashboard (table app_secrets).
   * Vide : clé dérivée de SESSION_SECRET (changer SESSION_SECRET oblige
   * alors à ressaisir les clés).
   */
  secrets: { encryptionKey: string };
  /** redirectTo : phase de test — tous les emails partent vers cette adresse. */
  smtp: { url: string; from: string; redirectTo: string };
  recaptcha: { secret: string; disabled: boolean; minScore: number };
  /** Jeton du CronJob de relances (en-tête X-Cron-Token). Vide : déclenchement manuel seulement. */
  cronToken: string;
  /**
   * SEO dynamique (routes /v1/seo) : URL publique du site (canoniques,
   * sitemap, IndexNow) et envoi IndexNow à chaque modification SEO.
   */
  seo: { siteUrl: string; indexNow: boolean };
  /**
   * WhatsApp via Kapso.ai : clé du projet et secret du webhook — repli
   * seulement, la valeur saisie dans Paramètres → Intégrations passe avant.
   * WHATSAPP_SCHEDULER=off coupe les tâches de fond (file d'envoi, agent,
   * réconciliation) sur un pod.
   */
  kapso: { apiKey: string; webhookSecret: string };
  /**
   * Worker WhatsApp Web (wweb/, Service interne) : adresse et secret partagé
   * des requêtes signées (HMAC, dans les deux sens). Obligatoires pour choisir
   * le fournisseur « WhatsApp Web » ; jamais transmis au navigateur.
   */
  wweb: { url: string; sharedSecret: string };
  /**
   * Notifications natives de l'app mobile (API Expo Push). Jeton d'accès
   * facultatif (« Enhanced Security for Push Notifications » côté Expo).
   */
  expo?: { accessToken: string };
  /**
   * Parcours de réservation : secret HMAC des liens « dossier » envoyés au
   * client (rien n'est stocké). Obligatoire en production (NODE_ENV=production,
   * donc aussi en recette) ; valeur de développement ailleurs.
   */
  dossierLinkSecret: string;
  /**
   * Follow Me Traveller (traveller/, followmetravel.ma) : adresse publique du
   * site, pour les liens du Follow Me Pass envoyés au client. Facultatif.
   */
  traveller?: { siteUrl: string };
}

/** Secret des liens de dossier : DOSSIER_LINK_SECRET, obligatoire en production. */
export function dossierLinkSecret(env: NodeJS.ProcessEnv = process.env): string {
  const value = String(env.DOSSIER_LINK_SECRET ?? "").trim();
  if (value) return value;
  if (env.NODE_ENV === "production") throw new Error("Variable d'environnement manquante : DOSSIER_LINK_SECRET");
  return "dev-only-dossier-link-secret";
}

export function loadConfig(): Config {
  const s3Url = new URL(optional("S3_ENDPOINT", "http://localhost:9000"));
  return {
    port: Number(optional("PORT", "3000")),
    databaseUrl: required("DATABASE_URL"),
    frontOrigins: list("FRONT_ORIGINS", "http://localhost:5173"),
    apiPublicUrl: optional("API_PUBLIC_URL", "http://localhost:3000").replace(/\/$/, ""),
    cookie: {
      secret: required("SESSION_SECRET"),
      secure: optional("COOKIE_SECURE", "true") === "true",
      // "none" seulement si le front et l'API sont sur des sites différents
      // (ex. api-followmetravel.oneiro-lego.com avant le DNS api.asfari.ma).
      sameSite: optional("COOKIE_SAMESITE", "lax") === "none" ? "none" : "lax",
      sessionDays: Number(optional("SESSION_DAYS", "30")),
    },
    s3: {
      endPoint: s3Url.hostname,
      port: Number(s3Url.port || (s3Url.protocol === "https:" ? 443 : 80)),
      useSSL: s3Url.protocol === "https:",
      accessKey: optional("S3_ACCESS_KEY"),
      secretKey: optional("S3_SECRET_KEY"),
      bucket: optional("S3_BUCKET", "followmetravel"),
      privateBucket: optional("S3_PRIVATE_BUCKET", `${optional("S3_BUCKET", "followmetravel")}-private`),
      publicUrl: optional("MEDIA_PUBLIC_URL", "http://localhost:9000/followmetravel").replace(/\/$/, ""),
    },
    google: {
      clientId: optional("GOOGLE_CLIENT_ID"),
      clientSecret: optional("GOOGLE_CLIENT_SECRET"),
    },
    googlePlaces: {
      apiKey: optional("GOOGLE_PLACES_API_KEY"),
      placeId: optional("GOOGLE_PLACE_ID"),
      // Ancien nom gardé tant que la fiche Google Business n'est pas renommée « Asfari Voyage ».
      query: optional("GOOGLE_PLACE_QUERY", "Follow Me Travel Casablanca"),
      cid: optional("GOOGLE_PLACE_CID"),
    },
    ai: {
      deepseekApiKey: optional("DEEPSEEK_API_KEY"),
      openrouterApiKey: optional("OPENROUTER_API_KEY"),
      translateModel: optional("AI_TRANSLATE_MODEL"),
      agentModel: optional("AI_AGENT_MODEL"),
      pdfModel: optional("AI_PDF_MODEL"),
      pdfVisionModel: optional("AI_PDF_VISION_MODEL"),
    },
    secrets: { encryptionKey: optional("SECRETS_ENCRYPTION_KEY").trim() },
    smtp: {
      // ex. smtps://noreply%40asfari.ma:motdepasse@mail.asfari.ma:465
      url: optional("SMTP_URL"),
      from: optional("MAIL_FROM", "Asfari Voyage <noreply@asfari.ma>"),
      redirectTo: optional("MAIL_REDIRECT_TO"),
    },
    recaptcha: {
      secret: optional("RECAPTCHA_SECRET"),
      disabled: optional("RECAPTCHA_DISABLED") === "true",
      minScore: Number(optional("RECAPTCHA_MIN_SCORE", "0.5")),
    },
    cronToken: optional("CRON_TOKEN"),
    seo: {
      siteUrl: optional("SITE_URL", "https://www.asfari.ma").replace(/\/$/, ""),
      indexNow: optional("SEO_INDEXNOW", "true") !== "false",
    },
    kapso: {
      apiKey: optional("KAPSO_API_KEY").trim(),
      webhookSecret: optional("KAPSO_WEBHOOK_SECRET").trim(),
    },
    wweb: { url: optional("WWEB_URL").trim().replace(/\/$/, ""), sharedSecret: optional("WWEB_SHARED_SECRET").trim() },
    expo: { accessToken: optional("EXPO_ACCESS_TOKEN").trim() },
    dossierLinkSecret: dossierLinkSecret(),
    traveller: { siteUrl: optional("TRAVELLER_SITE_URL", "https://www.followmetravel.ma").replace(/\/$/, "") },
  };
}

export const CONFIG = Symbol("CONFIG");

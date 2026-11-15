import { Inject, Injectable, Logger, Optional } from "@nestjs/common";
import { randomBytes } from "node:crypto";
import { AuditService } from "../audit/audit.service";
import { toCaller, type UserRow } from "../auth/users";
import type { Caller } from "../collections/policies";
import { ApiError, badRequest, forbidden, notFound } from "../common/errors";
import { uniqueId } from "../common/ids";
import { CONFIG, type Config } from "../config";
import { DbService } from "../db/db.service";
import { checkSecretValue, decryptSecret, deriveEncryptionKey, encryptSecret } from "../secrets/secrets.crypto";
import { StorageService } from "../storage/storage.service";
import { PushService } from "../push/push.service";
import { GraphError, MetaGraphClient, type MetaApp, type MetaPage } from "./meta.graph";
import { PostizClient, type PostizConfig, type PostizIntegration } from "./postiz.client";
import {
  AUTO_NETWORKS, CAPTION_LIMITS, DAY_MS, DEFAULT_FORMAT, DEFAULT_GRAPH_VERSION, DEFAULT_TIMEZONE, DIRECT_NETWORKS, EXPIRES_SOON_MS, FORMATS,
  MAX_MEDIA, NETWORKS, NETWORK_LABELS, OAUTH_STATE_TTL_MS, POSTIZ_CLOUD_URL, SHORT_CODE_PATTERN, BOT_UA, TIKTOK_MODES,
  DELETE_ADMIN_ONLY, aggregateStatus, campaignCode, canTransition, captionWithLink, checkExternalUrl, defaultPlans, defaultProvider, deriveSocialKey, hashVisitor,
  isGraphVersion, isMetaAppId, isNetwork, isPostStatus, isPostizId, isProvider, isTikTokClientKey, isValidTimezone, isVideoUrl, mediaIdOf,
  networkOfPostiz, normalizeLinkUrl, normalizePostizUrl, postizAppUrl, readAgentSetting, referrerOrigin, sanitizeAgentSetting, sanitizePlan, sanitizeTargetOptions, tiktokOptionsOf,
  scrub, shortCode, shortUrl, signState, verifyState, withUtm, REELS_MAX_S, REELS_MIN_S,
  type AgentSetting, type Format, type Network, type Plan, type PostAction, type PostStatus, type Provider, type TikTokMode,
} from "./social.core";
import { deleteSql, insertSql, run, selectSql, updateSql, type Queryable } from "./social.sql";
import { TIKTOK_SCOPES, TikTokClient, TikTokError, type CreatorInfo, type TikTokApp, type TikTokTokens } from "./tiktok.client";

/* ── Lignes en base ───────────────────────────────────────────────────── */

export interface AccountRow {
  id: string;
  network: Network;
  external_id: string;
  name: string;
  avatar: string | null;
  token_enc: string | null;
  token_expires_at: Date | null;
  /** TikTok : jeton de rafraîchissement chiffré (renouvelé à chaque rafraîchissement). */
  refresh_token_enc?: string | null;
  refresh_expires_at?: Date | null;
  scopes: string[];
  status: "connected" | "expired" | "error" | "disconnected";
  last_error: string | null;
  meta: Record<string, any>;
  connected_by: string | null;
  connected_at: Date;
  checked_at: Date | null;
  updated_at: Date;
}

export interface PostRow {
  id: string;
  title: string;
  status: PostStatus;
  scheduled_at: Date | null;
  created_by: string | null;
  created_by_name: string | null;
  approved_by: string | null;
  approved_at: Date | null;
  rejection_reason: string | null;
  source: string;
  link_url: string | null;
  media: string[];
  campaign: string;
  /** Post proposé par l'Agent Réseaux (source « agent:<exécution> ») : pourquoi ce sujet (migration 012). */
  rationale?: string | null;
  created_at: Date;
  updated_at: Date;
}

export interface TargetRow {
  id: string;
  post_id: string;
  network: Network;
  account_id: string | null;
  caption: string;
  format: Format;
  status: PostStatus;
  mode: "auto" | "manual";
  attempts: number;
  next_attempt_at: Date | null;
  locked_at: Date | null;
  external_post_id: string | null;
  external_url: string | null;
  published_at: Date | null;
  last_error: string | null;
  /** direct | postiz | manual, figé à la validation (migration 009). */
  provider?: Provider | null;
  /** Réglages propres au réseau (TikTok : confidentialité, interactions, divulgation commerciale…). */
  options?: Record<string, any> | null;
  notice?: string | null;
  /** Suivi chez le fournisseur (publish_id TikTok, id du post Postiz). */
  publish_id?: string | null;
  sent_at?: Date | null;
  created_at: Date;
  updated_at: Date;
}

/** Fournisseur choisi pour un réseau (social_settings.providers). */
export interface ProviderSetting {
  provider: Provider;
  postizIntegrationId: string | null;
  postizIdentifier: string | null;
  postizName: string | null;
  postizPicture: string | null;
}

interface TikTokAppSetting {
  clientKey: string;
  secretEnc: string | null;
  last4: string | null;
  mode: TikTokMode;
  audited: boolean;
  /** Scope video.list ajouté à l'application TikTok (mesure des vues). */
  videoList: boolean;
}

interface PostizSetting {
  keyEnc: string | null;
  last4: string | null;
  baseUrl: string;
}

/** Contexte du choix du mode d'une cible (comptes connectés, fournisseurs). */
interface ModeCtx {
  accounts: AccountRow[];
  providers: Record<Network, ProviderSetting>;
  postizReady: boolean;
}

export interface LinkRow {
  code: string;
  post_id: string;
  network: Network;
  target_url: string;
  created_at: Date;
}

interface MetaAppSetting {
  appId: string;
  secretEnc: string | null;
  last4: string | null;
  version: string;
}

/** Piste de la bibliothèque « Musiques » des vidéos (social_settings.music). */
export interface MusicTrack {
  url: string;
  title: string;
  credit: string;
}
const MAX_TRACKS = 30;

interface PendingPages {
  uid: string;
  exp: number;
  /** Pages (avec jetons) chiffrées. */
  enc: string;
}

/* ── Constantes ───────────────────────────────────────────────────────── */

const AAD_APP_SECRET = "social_settings:meta_app_secret";
const AAD_PENDING = "social_settings:meta_pending";
const AAD_TIKTOK_SECRET = "social_settings:tiktok_client_secret";
const AAD_POSTIZ_KEY = "social_settings:postiz_api_key";
const tokenAad = (network: string, externalId: string) => `social_accounts:${network}:${externalId}`;
const refreshAad = (network: string, externalId: string) => `social_accounts:${network}:${externalId}:refresh`;

/** Connexions OAuth gérées (réglage `<kind>_oauth` : nonce à usage unique). */
type OAuthKind = "meta" | "tiktok";

const PENDING_TTL_MS = 30 * 60_000;
/** creator_info TikTok : cache court (TikTok demande des informations à jour à chaque ouverture de l'éditeur). */
const CREATOR_CACHE_MS = 30_000;
/** Comptes Postiz : cache court (limite de requêtes Postiz). */
const POSTIZ_CACHE_MS = 2 * 60_000;
/** Jeton d'accès TikTok rafraîchi s'il expire dans moins de… */
export const TIKTOK_REFRESH_AHEAD_MS = 30 * 60_000;
/** Un seul rafraîchissement à la fois par compte (TikTok invalide l'ancien refresh token). */
const REFRESH_CLAIM_MS = 2 * 60_000;
/** Vidéo lue dans MinIO pour l'envoi à TikTok / Postiz. */
const MAX_UPLOAD_BYTES = 300 * 1024 * 1024;
const MAX_TITLE = 160;
const MAX_POSTS_LIST = 500;
const MAX_SCHEDULE_AHEAD_MS = 400 * DAY_MS;
/** Formats acceptés par la publication directe (Instagram : JPEG uniquement). */
const AUTO_MIME: Partial<Record<Network, RegExp>> = {
  instagram: /^image\/jpeg$/,
  facebook: /^image\/(jpeg|png|gif)$/,
};

const iso = (d: Date | null | undefined) => (d ? new Date(d).toISOString() : null);

/** Mention d'une cible « sent_to_inbox ». */
export const INBOX_NOTICE = "Brouillon envoyé dans l'app TikTok — à publier depuis l'app (notification dans la boîte de réception TikTok).";
const conflict = (message: string) => new ApiError(409, "social_conflict", message);

export interface Visitor {
  ip: string;
  ua: string;
  referrer: string;
}

@Injectable()
export class SocialService {
  private readonly logger = new Logger(SocialService.name);
  private readonly cryptoKey: Buffer;
  private readonly stateKey: Buffer;
  private readonly clickKey: Buffer;
  /** Horloge (remplacée dans les tests). */
  now = () => Date.now();
  /** Appelé après une approbation à publier tout de suite (branché par SocialPublisher). */
  onDue: () => void = () => {};

  constructor(
    private readonly db: DbService,
    private readonly audit: AuditService,
    private readonly storage: StorageService,
    private readonly graph: MetaGraphClient,
    @Inject(CONFIG) private readonly config: Config,
    private readonly tiktok: TikTokClient,
    private readonly postiz: PostizClient,
    /** Alertes push de l'équipe (post à valider) — facultatif, jamais bloquant. */
    @Optional() private readonly push?: PushService,
  ) {
    // Même clé que app_secrets (SECRETS_ENCRYPTION_KEY, sinon dérivée de
    // SESSION_SECRET) ; le nom en données authentifiées sépare les usages.
    this.cryptoKey = deriveEncryptionKey(config.secrets?.encryptionKey ?? "", config.cookie.secret);
    this.stateKey = deriveSocialKey(config.cookie.secret, "oauth-state");
    this.clickKey = deriveSocialKey(config.cookie.secret, "click-hash");
  }

  get siteUrl() {
    return this.config.seo.siteUrl;
  }

  get redirectUri() {
    return `${this.config.apiPublicUrl}/v1/social/meta/callback`;
  }

  /** À déclarer dans l'application TikTok (Login Kit → Redirect URI), à l'identique. */
  get tiktokRedirectUri() {
    return `${this.config.apiPublicUrl}/v1/social/tiktok/callback`;
  }

  private creatorCache = new Map<string, { at: number; value: CreatorInfo }>();
  private postizCache: { at: number; key: string; value: PostizIntegration[] } | null = null;

  /* ── Réglages ─────────────────────────────────────────────────────── */

  private async settingsMap(q: Queryable = this.db): Promise<Map<string, any>> {
    const rows = await run<{ name: string; value: any }>(q, selectSql("social_settings"));
    return new Map(rows.map((r) => [r.name, r.value]));
  }

  private async putSetting(name: string, value: unknown, by: string | null, q: Queryable = this.db) {
    await run(q, insertSql(
      "social_settings",
      { name, value, updated_at: new Date(this.now()), updated_by: by },
      { conflict: ["name"], update: ["value", "updated_at", "updated_by"] },
    ));
  }

  /** Supprime un réglage et renvoie sa valeur (lecture + suppression atomiques : usage unique). */
  private async takeSetting(name: string): Promise<any> {
    const rows = await run<{ value: any }>(this.db, deleteSql("social_settings", { name }));
    return rows[0]?.value ?? null;
  }

  async plans(map?: Map<string, any>): Promise<Record<Network, Plan>> {
    const stored = (map ?? (await this.settingsMap())).get("plans") ?? {};
    const out = defaultPlans();
    for (const n of NETWORKS) {
      if (stored[n]) {
        const p = sanitizePlan(stored[n], out[n]);
        if (!("error" in p)) out[n] = p;
      }
    }
    return out;
  }

  private metaAppSetting(map: Map<string, any>): MetaAppSetting {
    const v = map.get("meta_app") ?? {};
    return {
      appId: typeof v.appId === "string" ? v.appId : "",
      secretEnc: typeof v.secretEnc === "string" && v.secretEnc ? v.secretEnc : null,
      last4: typeof v.last4 === "string" ? v.last4 : null,
      version: isGraphVersion(v.version) ? v.version : DEFAULT_GRAPH_VERSION,
    };
  }

  /** Application Meta déchiffrée (usage interne), ou null si incomplète / illisible. */
  async metaApp(map?: Map<string, any>): Promise<MetaApp | null> {
    const s = this.metaAppSetting(map ?? (await this.settingsMap()));
    if (!s.appId || !s.secretEnc) return null;
    try {
      return { appId: s.appId, appSecret: decryptSecret(this.cryptoKey, AAD_APP_SECRET, s.secretEnc), version: s.version };
    } catch {
      this.logger.warn("secret de l'application Meta indéchiffrable (SESSION_SECRET ou SECRETS_ENCRYPTION_KEY changé ?) : à ressaisir dans Réseaux → Connexions");
      return null;
    }
  }

  async graphVersion(): Promise<string> {
    return this.metaAppSetting(await this.settingsMap()).version;
  }

  private readable(aad: string, enc: string | null): boolean {
    if (!enc) return true;
    try {
      decryptSecret(this.cryptoKey, aad, enc);
      return true;
    } catch {
      return false;
    }
  }

  /* ── Réglages TikTok ──────────────────────────────────────────────── */

  private tiktokAppSetting(map: Map<string, any>): TikTokAppSetting {
    const v = map.get("tiktok_app") ?? {};
    return {
      clientKey: typeof v.clientKey === "string" ? v.clientKey : "",
      secretEnc: typeof v.secretEnc === "string" && v.secretEnc ? v.secretEnc : null,
      last4: typeof v.last4 === "string" ? v.last4 : null,
      mode: TIKTOK_MODES.includes(v.mode) ? v.mode : "inbox",
      audited: v.audited === true,
      videoList: v.videoList === true,
    };
  }

  /** Application TikTok déchiffrée (usage interne), ou null si incomplète / illisible. */
  async tiktokApp(map?: Map<string, any>): Promise<TikTokApp | null> {
    const s = this.tiktokAppSetting(map ?? (await this.settingsMap()));
    if (!s.clientKey || !s.secretEnc) return null;
    try {
      return { clientKey: s.clientKey, clientSecret: decryptSecret(this.cryptoKey, AAD_TIKTOK_SECRET, s.secretEnc) };
    } catch {
      this.logger.warn("client secret TikTok indéchiffrable (clé du serveur changée ?) : à ressaisir dans Réseaux → Connexions");
      return null;
    }
  }

  /** Mode de publication TikTok et audit (réglages, sans secret). */
  async tiktokPrefs(map?: Map<string, any>): Promise<{ mode: TikTokMode; audited: boolean; videoList: boolean }> {
    const s = this.tiktokAppSetting(map ?? (await this.settingsMap()));
    return { mode: s.mode, audited: s.audited, videoList: s.videoList };
  }

  /* ── Réglages Postiz et fournisseurs ──────────────────────────────── */

  private postizSetting(map: Map<string, any>): PostizSetting {
    const v = map.get("postiz") ?? {};
    const url = normalizePostizUrl(v.baseUrl);
    return {
      keyEnc: typeof v.keyEnc === "string" && v.keyEnc ? v.keyEnc : null,
      last4: typeof v.last4 === "string" ? v.last4 : null,
      baseUrl: typeof url === "string" ? url : POSTIZ_CLOUD_URL,
    };
  }

  /** Accès Postiz déchiffré (usage interne), ou null. */
  async postizConfig(map?: Map<string, any>): Promise<PostizConfig | null> {
    const s = this.postizSetting(map ?? (await this.settingsMap()));
    if (!s.keyEnc) return null;
    try {
      return { baseUrl: s.baseUrl, apiKey: decryptSecret(this.cryptoKey, AAD_POSTIZ_KEY, s.keyEnc) };
    } catch {
      this.logger.warn("clé API Postiz indéchiffrable (clé du serveur changée ?) : à ressaisir dans Réseaux → Connexions");
      return null;
    }
  }

  providersOf(map: Map<string, any>): Record<Network, ProviderSetting> {
    const stored = map.get("providers") ?? {};
    const out = {} as Record<Network, ProviderSetting>;
    for (const n of NETWORKS) {
      const v = stored[n] ?? {};
      const provider: Provider = isProvider(v.provider) && (v.provider !== "direct" || DIRECT_NETWORKS.includes(n)) ? v.provider : defaultProvider(n);
      out[n] = {
        provider,
        postizIntegrationId: isPostizId(v.postizIntegrationId) ? v.postizIntegrationId : null,
        postizIdentifier: typeof v.postizIdentifier === "string" && v.postizIdentifier ? v.postizIdentifier : null,
        postizName: typeof v.postizName === "string" ? v.postizName : null,
        postizPicture: typeof v.postizPicture === "string" ? v.postizPicture : null,
      };
    }
    return out;
  }

  async modeContext(): Promise<ModeCtx> {
    const map = await this.settingsMap();
    return { accounts: await this.accountRows(), providers: this.providersOf(map), postizReady: !!this.postizSetting(map).keyEnc };
  }

  async settingsView() {
    const map = await this.settingsMap();
    const app = this.metaAppSetting(map);
    const tiktok = this.tiktokAppSetting(map);
    const postiz = this.postizSetting(map);
    const plans = await this.plans(map);
    const accounts = await this.accountRows();
    const providers = this.providersOf(map);
    const ctx: ModeCtx = { accounts, providers, postizReady: !!postiz.keyEnc };
    return {
      metaAppId: app.appId,
      metaAppSecretSet: !!app.secretEnc,
      metaAppSecretLast4: app.secretEnc ? app.last4 : null,
      /** Secret enregistré mais indéchiffrable (clé du serveur changée) : à ressaisir. */
      metaAppSecretUnreadable: !this.readable(AAD_APP_SECRET, app.secretEnc),
      graphVersion: app.version,
      /* TikTok (Login Kit + Content Posting API). */
      tiktokClientKey: tiktok.clientKey,
      tiktokClientSecretSet: !!tiktok.secretEnc,
      tiktokClientSecretLast4: tiktok.secretEnc ? tiktok.last4 : null,
      tiktokClientSecretUnreadable: !this.readable(AAD_TIKTOK_SECRET, tiktok.secretEnc),
      /** Redirect URI à déclarer dans l'application TikTok (Login Kit), à l'identique. */
      tiktokRedirectUri: this.tiktokRedirectUri,
      /** Site web de l'application TikTok (« Web/Desktop URL ») : le site public. */
      tiktokWebsiteUrl: this.siteUrl,
      /** inbox : brouillon dans l'app TikTok (défaut) ; direct : publication directe. */
      tiktokMode: tiktok.mode,
      /** Audit TikTok accordé (saisi par l'admin) : sinon, publication directe forcée en privé (SELF_ONLY). */
      tiktokAudited: tiktok.audited,
      /** Scope video.list ajouté à l'application TikTok (mesure des vues, demandé à la connexion). */
      tiktokVideoList: tiktok.videoList,
      tiktokConfigured: !!tiktok.clientKey && !!tiktok.secretEnc,
      /* Postiz (fournisseur optionnel). */
      postizApiKeySet: !!postiz.keyEnc,
      postizApiKeyLast4: postiz.keyEnc ? postiz.last4 : null,
      postizApiKeyUnreadable: !this.readable(AAD_POSTIZ_KEY, postiz.keyEnc),
      postizBaseUrl: postiz.baseUrl,
      postizDefaultBaseUrl: POSTIZ_CLOUD_URL,
      /** Interface web de Postiz (connexion des comptes). */
      postizAppUrl: postizAppUrl(postiz.baseUrl),
      /** Fournisseur par réseau : direct | postiz | manual (+ compte Postiz choisi). */
      providers,
      plans,
      /** Bibliothèque « Musiques » des vidéos (l'équipe doit avoir les droits d'utilisation). */
      music: this.musicOf(map),
      timezone: isValidTimezone(map.get("timezone")) ? (map.get("timezone") as string) : DEFAULT_TIMEZONE,
      /** Agent Réseaux : lancement automatique chaque semaine (jour 1 = lundi … 7 = dimanche, heure du Maroc). Brouillons uniquement. */
      socialAgent: readAgentSetting(map.get("social_agent")),
      redirectUri: this.redirectUri,
      /** Domaine à déclarer dans l'application Meta (« Domaines de l'app ») et TikTok. */
      appDomain: new URL(this.config.apiPublicUrl).hostname,
      networks: NETWORKS.map((network) => {
        const m = this.modeFor(network, ctx);
        const account = accounts.find((a) => a.network === network && a.status === "connected") ?? null;
        return {
          network,
          label: NETWORK_LABELS[network],
          enabled: plans[network].enabled,
          /** Publication automatique possible (directe ou via Postiz). */
          autoAvailable: AUTO_NETWORKS.includes(network) || ctx.postizReady,
          directAvailable: AUTO_NETWORKS.includes(network),
          postizAvailable: true,
          provider: providers[network].provider,
          postizIntegrationId: providers[network].postizIntegrationId,
          postizName: providers[network].postizName,
          mode: m.mode,
          accountId: account?.id ?? null,
        };
      }),
    };
  }

  /**
   * Champ secret des réglages : chaîne → remplacé (chiffré) ; null ou "" →
   * supprimé ; absent → inchangé. Renvoie vrai si la valeur change.
   */
  private applySecret(raw: unknown, cur: { enc: string | null; last4: string | null }, aad: string, label: string, field: string, changes: Record<string, [unknown, unknown]>): boolean {
    if (raw === undefined) return false;
    if (raw === null || raw === "") {
      if (!cur.enc) return false;
      changes[field] = [`…${cur.last4}`, null];
      cur.enc = null;
      cur.last4 = null;
      return true;
    }
    const checked = checkSecretValue(raw);
    if ("error" in checked) throw badRequest(checked.error.replace("Clé", label));
    const last4 = checked.value.slice(-4);
    changes[field] = [cur.last4 ? `…${cur.last4}` : null, `…${last4}`];
    cur.enc = encryptSecret(this.cryptoKey, aad, checked.value);
    cur.last4 = last4;
    return true;
  }

  /** Réglages TikTok et Postiz (PUT /v1/social/settings). */
  private async saveProviderSettings(b: Record<string, unknown>, map: Map<string, any>, by: string, changes: Record<string, [unknown, unknown]>) {
    const tiktok = this.tiktokAppSetting(map);
    let tiktokChanged = false;
    if (b.tiktokClientKey !== undefined) {
      const key = typeof b.tiktokClientKey === "string" ? b.tiktokClientKey.trim() : "";
      if (key && !isTikTokClientKey(key)) throw badRequest("Client key TikTok invalide : lettres et chiffres (portail développeur → votre app → Credentials).");
      if (key !== tiktok.clientKey) {
        changes.tiktokClientKey = [tiktok.clientKey || null, key || null];
        tiktok.clientKey = key;
        tiktokChanged = true;
      }
    }
    const tSecret = { enc: tiktok.secretEnc, last4: tiktok.last4 };
    if (this.applySecret(b.tiktokClientSecret, tSecret, AAD_TIKTOK_SECRET, "Client secret TikTok", "tiktokClientSecret", changes)) {
      tiktok.secretEnc = tSecret.enc;
      tiktok.last4 = tSecret.last4;
      tiktokChanged = true;
    }
    if (b.tiktokMode !== undefined) {
      if (!TIKTOK_MODES.includes(b.tiktokMode as TikTokMode)) throw badRequest("Mode TikTok : inbox (brouillon dans l'app) ou direct.");
      if (b.tiktokMode !== tiktok.mode) {
        changes.tiktokMode = [tiktok.mode, b.tiktokMode];
        tiktok.mode = b.tiktokMode as TikTokMode;
        tiktokChanged = true;
      }
    }
    for (const [field, key] of [["tiktokAudited", "audited"], ["tiktokVideoList", "videoList"]] as const) {
      if (b[field] === undefined) continue;
      if (typeof b[field] !== "boolean") throw badRequest(`${field} : vrai ou faux attendu.`);
      if (b[field] !== tiktok[key]) {
        changes[field] = [tiktok[key], b[field]];
        tiktok[key] = b[field] as boolean;
        tiktokChanged = true;
      }
    }
    if (tiktokChanged) await this.putSetting("tiktok_app", tiktok, by);

    const postiz = this.postizSetting(map);
    let postizChanged = false;
    const pKey = { enc: postiz.keyEnc, last4: postiz.last4 };
    if (this.applySecret(b.postizApiKey, pKey, AAD_POSTIZ_KEY, "Clé API Postiz", "postizApiKey", changes)) {
      postiz.keyEnc = pKey.enc;
      postiz.last4 = pKey.last4;
      postizChanged = true;
    }
    if (b.postizBaseUrl !== undefined) {
      const url = normalizePostizUrl(b.postizBaseUrl);
      if (typeof url !== "string") throw badRequest(url.error);
      if (url !== postiz.baseUrl) {
        changes.postizBaseUrl = [postiz.baseUrl, url];
        postiz.baseUrl = url;
        postizChanged = true;
      }
    }
    if (postizChanged) {
      this.postizCache = null;
      await this.putSetting("postiz", postiz, by);
      map = await this.settingsMap(); // la vérification des comptes Postiz ci-dessous utilise la nouvelle clé
    }

    // Fournisseurs : `providers: { réseau: { provider, postizIntegrationId } }`,
    // ou les mêmes champs dans `plans[réseau]`.
    const input: Record<string, Record<string, unknown>> = {};
    if (b.providers !== undefined) {
      if (!b.providers || typeof b.providers !== "object" || Array.isArray(b.providers)) throw badRequest("providers : objet { réseau: { provider, postizIntegrationId } } attendu.");
      Object.assign(input, b.providers);
    }
    if (b.plans && typeof b.plans === "object" && !Array.isArray(b.plans)) {
      for (const [n, p] of Object.entries(b.plans as Record<string, any>)) {
        if (p && typeof p === "object" && (p.provider !== undefined || p.postizIntegrationId !== undefined)) {
          input[n] = { ...(input[n] ?? {}), ...(p.provider !== undefined ? { provider: p.provider } : {}), ...(p.postizIntegrationId !== undefined ? { postizIntegrationId: p.postizIntegrationId } : {}) };
        }
      }
    }
    if (Object.keys(input).length) {
      const current = this.providersOf(map);
      const next = { ...current };
      let integrations: PostizIntegration[] | null = null;
      for (const [network, raw] of Object.entries(input)) {
        if (!isNetwork(network)) throw badRequest(`Réseau inconnu : ${network.slice(0, 20)}`);
        const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
        const before = current[network];
        const provider = r.provider === undefined ? before.provider : r.provider;
        if (!isProvider(provider)) throw badRequest(`${NETWORK_LABELS[network]} : fournisseur direct, postiz ou manual.`);
        if (provider === "direct" && !DIRECT_NETWORKS.includes(network)) {
          throw badRequest(`${NETWORK_LABELS[network]} : pas de publication directe (choisissez Postiz ou « à la main »).`);
        }
        const id = r.postizIntegrationId === undefined ? before.postizIntegrationId : r.postizIntegrationId === null || r.postizIntegrationId === "" ? null : r.postizIntegrationId;
        if (id !== null && !isPostizId(id)) throw badRequest(`${NETWORK_LABELS[network]} : compte Postiz invalide.`);
        if (provider === "postiz" && !id) throw badRequest(`${NETWORK_LABELS[network]} : choisissez le compte Postiz à utiliser.`);
        const entry: ProviderSetting = { provider, postizIntegrationId: id, postizIdentifier: null, postizName: null, postizPicture: null };
        if (id && id === before.postizIntegrationId) Object.assign(entry, { postizIdentifier: before.postizIdentifier, postizName: before.postizName, postizPicture: before.postizPicture });
        if (id && (id !== before.postizIntegrationId || !entry.postizIdentifier)) {
          if (integrations === null) integrations = await this.postizIntegrationList(false, map).catch(() => []);
          const found = integrations.find((i) => i.id === id);
          if (found) {
            if (networkOfPostiz(found.identifier) !== network) {
              throw badRequest(`${NETWORK_LABELS[network]} : le compte Postiz « ${found.name.slice(0, 60)} » est un compte ${found.identifier}, pas ${NETWORK_LABELS[network]}.`);
            }
            Object.assign(entry, { postizIdentifier: found.identifier, postizName: found.name, postizPicture: found.picture });
          }
        }
        next[network] = entry;
      }
      if (JSON.stringify(next) !== JSON.stringify(current)) {
        changes.providers = [null, Object.keys(input).map((n) => `${n}:${next[n as Network]?.provider}`).join(", ")];
        await this.putSetting("providers", next, by);
      }
    }
  }

  /**
   * PUT /v1/social/settings (admin) : champs facultatifs.
   * metaAppSecret : chaîne → remplacé ; null ou "" → supprimé ; absent → inchangé.
   */
  async saveSettings(body: Record<string, unknown> | undefined, caller: Caller) {
    const b = body ?? {};
    const map = await this.settingsMap();
    const app = this.metaAppSetting(map);
    const changes: Record<string, [unknown, unknown]> = {};
    const by = caller.name || caller.id;
    let appChanged = false;

    if (b.metaAppId !== undefined) {
      const id = typeof b.metaAppId === "string" ? b.metaAppId.trim() : String(b.metaAppId ?? "");
      if (id && !isMetaAppId(id)) throw badRequest("App ID Meta invalide : chiffres uniquement (Tableau de bord de l'app → Paramètres → Général).");
      if (id !== app.appId) {
        changes.metaAppId = [app.appId || null, id || null];
        app.appId = id;
        appChanged = true;
      }
    }
    const metaSecret = { enc: app.secretEnc, last4: app.last4 };
    if (this.applySecret(b.metaAppSecret, metaSecret, AAD_APP_SECRET, "App Secret", "metaAppSecret", changes)) {
      app.secretEnc = metaSecret.enc;
      app.last4 = metaSecret.last4;
      appChanged = true;
    }
    if (b.graphVersion !== undefined) {
      if (!isGraphVersion(b.graphVersion)) throw badRequest("Version de l'API Graph invalide (ex. v23.0).");
      if (b.graphVersion !== app.version) {
        changes.graphVersion = [app.version, b.graphVersion];
        app.version = b.graphVersion;
        appChanged = true;
      }
    }
    if (appChanged) await this.putSetting("meta_app", app, by);
    await this.saveProviderSettings(b, map, by, changes);

    if (b.plans !== undefined) {
      if (!b.plans || typeof b.plans !== "object" || Array.isArray(b.plans)) throw badRequest("plans : objet { réseau: plan } attendu.");
      const current = await this.plans(map);
      const next = { ...current };
      for (const [network, raw] of Object.entries(b.plans as Record<string, unknown>)) {
        if (!isNetwork(network)) throw badRequest(`Réseau inconnu : ${network.slice(0, 20)}`);
        const plan = sanitizePlan(raw, current[network]);
        if ("error" in plan) throw badRequest(`${NETWORK_LABELS[network]} — ${plan.error}`);
        next[network] = plan;
      }
      if (JSON.stringify(next) !== JSON.stringify(current)) {
        changes.plans = [null, Object.keys(b.plans as object).join(", ")];
        await this.putSetting("plans", next, by);
      }
    }
    if (b.music !== undefined) {
      const before = this.musicOf(map);
      const next = await this.checkMusic(b.music);
      if (JSON.stringify(next) !== JSON.stringify(before)) {
        changes.music = [before.length, next.length];
        await this.putSetting("music", next, by);
      }
    }
    if (b.socialAgent !== undefined) {
      const before = readAgentSetting(map.get("social_agent"));
      const next = sanitizeAgentSetting(b.socialAgent, before);
      if ("error" in next) throw badRequest(next.error);
      if (JSON.stringify(next) !== JSON.stringify(before)) {
        changes.socialAgent = [before, next];
        await this.putSetting("social_agent", next, by);
      }
    }
    if (b.timezone !== undefined) {
      if (!isValidTimezone(b.timezone)) throw badRequest("Fuseau horaire invalide (ex. Africa/Casablanca).");
      const before = isValidTimezone(map.get("timezone")) ? map.get("timezone") : DEFAULT_TIMEZONE;
      if (b.timezone !== before) {
        changes.timezone = [before, b.timezone];
        await this.putSetting("timezone", b.timezone, by);
      }
    }
    if (Object.keys(changes).length) {
      await this.audit.record({
        caller,
        collection: "social",
        documentId: "settings",
        action: "update",
        changes,
        message: `Réglages Réseaux modifiés (${Object.keys(changes).join(", ")})`,
      });
    }
    return this.settingsView();
  }

  /* ── Musiques (vidéos) ────────────────────────────────────────────── */

  private musicOf(map: Map<string, any>): MusicTrack[] {
    const raw = map.get("music");
    if (!Array.isArray(raw)) return [];
    return raw
      .filter((t) => t && typeof t.url === "string" && mediaIdOf(t.url, this.config.s3.publicUrl))
      .map((t) => ({ url: String(t.url), title: String(t.title ?? ""), credit: String(t.credit ?? "") }));
  }

  /** Liste saisie → pistes propres (fichiers audio du stockage du site), ou erreur 400. */
  private async checkMusic(raw: unknown): Promise<MusicTrack[]> {
    if (!Array.isArray(raw)) throw badRequest("music : liste [{ url, title, credit }] attendue.");
    if (raw.length > MAX_TRACKS) throw badRequest(`Musiques : ${MAX_TRACKS} pistes au plus.`);
    const out: MusicTrack[] = [];
    for (const item of raw) {
      const t = (item && typeof item === "object" ? item : {}) as Record<string, unknown>;
      const url = String(t.url ?? "").trim();
      const id = mediaIdOf(url, this.config.s3.publicUrl);
      if (!id) throw badRequest("Musique : fichier audio téléversé dans le dashboard attendu.");
      if (out.some((x) => x.url === url)) continue;
      const title = String(t.title ?? "").replace(/\s+/g, " ").trim();
      const credit = String(t.credit ?? "").replace(/\s+/g, " ").trim();
      if (!title || title.length > 80) throw badRequest("Musique : titre obligatoire (80 caractères au plus).");
      if (credit.length > 160) throw badRequest("Musique : crédit de 160 caractères au plus.");
      let mime = "";
      try {
        const stat = await this.storage.stat(id);
        mime = String(stat.metaData?.["content-type"] ?? stat.metaData?.["Content-Type"] ?? "");
      } catch {
        throw badRequest(`Musique introuvable dans le stockage : ${id.slice(0, 40)}`);
      }
      if (!/^audio\//.test(mime)) throw badRequest("Musique : fichier audio attendu (MP3, M4A, AAC ou WAV).");
      out.push({ url, title, credit });
    }
    return out;
  }

  /* ── Comptes ──────────────────────────────────────────────────────── */

  async accountRows(): Promise<AccountRow[]> {
    return run<AccountRow>(this.db, selectSql("social_accounts", {}, { order: "connected_at", desc: true }));
  }

  accountView(a: AccountRow) {
    // TikTok : le jeton d'accès (≈ 2 h) est rafraîchi tout seul ; c'est le
    // refresh token (≈ 180 jours) qui oblige à reconnecter.
    const until = a.network === "tiktok" ? a.refresh_expires_at ?? null : a.token_expires_at;
    const expires = until ? new Date(until).getTime() : null;
    return {
      id: a.id,
      network: a.network,
      externalId: a.external_id,
      name: a.name,
      username: typeof a.meta?.username === "string" ? a.meta.username : null,
      pageId: typeof a.meta?.pageId === "string" ? a.meta.pageId : null,
      avatar: a.avatar,
      status: a.status,
      expiresAt: iso(until),
      accessTokenExpiresAt: a.network === "tiktok" ? iso(a.token_expires_at) : undefined,
      expiresSoon: a.status === "connected" && expires !== null && expires - this.now() < EXPIRES_SOON_MS,
      scopes: a.scopes ?? [],
      lastError: a.last_error,
      connectedBy: a.connected_by,
      connectedAt: iso(a.connected_at),
      checkedAt: iso(a.checked_at),
    };
  }

  async listAccounts() {
    return { accounts: (await this.accountRows()).filter((a) => a.status !== "disconnected").map((a) => this.accountView(a)) };
  }

  /** Compte connecté d'un réseau (le plus récent), ou null. */
  async connectedAccount(network: Network, rows?: AccountRow[]): Promise<AccountRow | null> {
    const list = rows ?? (await this.accountRows());
    return list.find((a) => a.network === network && a.status === "connected" && !!a.token_enc) ?? null;
  }

  async accountById(id: string | null): Promise<AccountRow | null> {
    if (!id) return null;
    return (await run<AccountRow>(this.db, selectSql("social_accounts", { id })))[0] ?? null;
  }

  /** Jeton en clair (usage interne : jamais renvoyé, jamais journalisé). */
  tokenOf(a: AccountRow): string {
    if (!a.token_enc) throw new GraphError("auth", "Compte déconnecté : reconnectez-le dans Réseaux → Connexions.");
    try {
      return decryptSecret(this.cryptoKey, tokenAad(a.network, a.external_id), a.token_enc);
    } catch {
      throw new GraphError("auth", "Jeton du compte illisible (clé du serveur changée) : reconnectez le compte dans Réseaux → Connexions.");
    }
  }

  async setAccountStatus(id: string, status: AccountRow["status"], lastError: string | null, extra: Record<string, unknown> = {}) {
    await run(this.db, updateSql("social_accounts", { status, last_error: lastError, updated_at: new Date(this.now()), ...extra }, { id }));
  }

  async disconnect(id: string, caller: Caller) {
    const account = await this.accountById(id);
    if (!account || account.status === "disconnected") throw notFound("social_account_not_found", "Compte inconnu.");
    if (account.network === "tiktok" && account.token_enc) {
      // Révocation chez TikTok (au mieux : le jeton est de toute façon effacé ici).
      const app = await this.tiktokApp();
      if (app) {
        try {
          await this.tiktok.revoke(app, this.tokenOf(account));
        } catch (e) {
          this.logger.warn(`révocation TikTok impossible : ${scrub((e as Error).message)}`);
        }
      }
    }
    await this.setAccountStatus(id, "disconnected", null, { token_enc: null, ...(account.network === "tiktok" ? { refresh_token_enc: null } : {}) });
    await this.audit.record({
      caller,
      collection: "social",
      documentId: `account:${id}`,
      action: "update",
      changes: { status: [account.status, "disconnected"] },
      message: `Compte ${NETWORK_LABELS[account.network]} déconnecté : ${account.name}`,
    });
    return { ok: true };
  }

  /* ── Connexion Meta (OAuth) ───────────────────────────────────────── */

  /** Origine du dashboard : celle de la requête si elle est autorisée, sinon www, sinon la première. */
  dashboardOrigin(requested?: string | null): string {
    const origins = this.config.frontOrigins;
    if (requested && origins.includes(requested)) return requested;
    return origins.find((o) => /^https:\/\/www\./.test(o)) ?? origins.find((o) => o.startsWith("https://")) ?? origins[0] ?? this.siteUrl;
  }

  private backTo(origin: string, params: Record<string, string>) {
    return `${origin}/dashboard/reseaux?${new URLSearchParams({ tab: "connexions", ...params }).toString()}`;
  }

  /**
   * State OAuth signé (HMAC), à usage unique (nonce enregistré côté serveur
   * sous `<kind>_oauth`), valable 10 min, lié à l'admin qui lance la connexion.
   * Commun à Meta et TikTok.
   */
  private async startOAuth(kind: OAuthKind, caller: Caller, requestOrigin?: string | null) {
    const nonce = randomBytes(18).toString("base64url");
    const exp = this.now() + OAUTH_STATE_TTL_MS;
    const origin = this.dashboardOrigin(requestOrigin);
    await this.putSetting(`${kind}_oauth`, { nonce, uid: caller.id, exp }, caller.name || caller.id);
    return { state: signState(this.stateKey, { uid: caller.id, nonce, origin, exp }), exp };
  }

  /**
   * Retour OAuth : state refusé s'il est mal signé, expiré, déjà utilisé, ou
   * lancé par un autre compte que la session en cours (ou par un non-admin).
   */
  private async finishOAuth(kind: OAuthKind, rawState: unknown, sessionUserId: string | null):
    Promise<{ redirect: string } | { origin: string; caller: Caller; uid: string; fail: (reason: string) => string }> {
    const now = this.now();
    const state = verifyState(this.stateKey, rawState, now);
    if (!state) return { redirect: this.backTo(this.dashboardOrigin(), { [kind]: "error", reason: "state" }) };
    const origin = this.dashboardOrigin(state.origin);
    const fail = (reason: string) => this.backTo(origin, { [kind]: "error", reason });
    const pending = await this.takeSetting(`${kind}_oauth`);
    if (!pending || pending.nonce !== state.nonce || pending.uid !== state.uid || !(Number(pending.exp) > now)) return { redirect: fail("state") };
    if (sessionUserId && sessionUserId !== state.uid) return { redirect: fail("state") };
    const user = (await run<UserRow>(this.db, selectSql("users", { id: state.uid })))[0];
    const caller = toCaller(user);
    if (!user || !user.status || !caller?.isAdmin) return { redirect: fail("state") };
    return { origin, caller, uid: state.uid, fail };
  }

  /** GET /v1/social/meta/connect (admin) → URL d'autorisation Facebook. */
  async connectUrl(caller: Caller, requestOrigin?: string | null) {
    const app = await this.metaApp();
    if (!app) throw badRequest("Renseignez d'abord l'App ID et l'App Secret de l'application Meta (Réseaux → Connexions).", "social_meta_not_configured");
    const { state, exp } = await this.startOAuth("meta", caller, requestOrigin);
    return { url: this.graph.authorizeUrl(app, this.redirectUri, state), expiresAt: new Date(exp).toISOString() };
  }

  /**
   * GET /v1/social/meta/callback (redirection de Facebook) → URL du dashboard
   * où renvoyer le navigateur.
   */
  async handleCallback(q: { code?: string; state?: string; error?: string }, sessionUserId: string | null): Promise<string> {
    const now = this.now();
    const checked = await this.finishOAuth("meta", q.state, sessionUserId);
    if ("redirect" in checked) return checked.redirect;
    const { origin, caller, fail } = checked;
    const state = { uid: checked.uid };

    if (q.error) return fail("denied");
    if (typeof q.code !== "string" || !q.code || q.code.length > 2000) return fail("state");
    const app = await this.metaApp();
    if (!app) return fail("config");

    let pages: MetaPage[];
    let userTokenExpiresAt: Date | null;
    try {
      const long = await this.graph.exchangeCode(app, q.code, this.redirectUri);
      userTokenExpiresAt = long.expiresAt;
      pages = await this.graph.pages(app.version, long.token);
    } catch (e) {
      this.logger.warn(`connexion Meta refusée : ${scrub((e as Error).message)}`);
      return fail("exchange");
    }
    if (!pages.length) return fail("no_pages");

    const value: PendingPages = {
      uid: state.uid,
      exp: now + PENDING_TTL_MS,
      enc: encryptSecret(this.cryptoKey, AAD_PENDING, JSON.stringify({ pages, userTokenExpiresAt: iso(userTokenExpiresAt) })),
    };
    await this.putSetting("meta_pending", value, caller.name || caller.id);
    await this.audit.record({
      caller,
      collection: "social",
      documentId: "meta",
      action: "update",
      message: `Autorisation Meta accordée : ${pages.length} Page(s) proposée(s)`,
    });
    return this.backTo(origin, { meta: "choose" });
  }

  private async pending(caller: Caller): Promise<{ pages: MetaPage[]; exp: number } | null> {
    const raw = (await this.settingsMap()).get("meta_pending") as PendingPages | undefined;
    if (!raw || raw.uid !== caller.id || !(raw.exp > this.now())) return null;
    try {
      const data = JSON.parse(decryptSecret(this.cryptoKey, AAD_PENDING, raw.enc));
      return { pages: Array.isArray(data.pages) ? data.pages : [], exp: raw.exp };
    } catch {
      return null;
    }
  }

  /** GET /v1/social/meta/pages : Pages proposées (sans jeton). */
  async pendingPages(caller: Caller) {
    const p = await this.pending(caller);
    return {
      expiresAt: p ? new Date(p.exp).toISOString() : null,
      pages: (p?.pages ?? []).map((page) => ({
        id: page.id,
        name: page.name,
        picture: page.picture,
        canPublish: !page.tasks.length || page.tasks.includes("CREATE_CONTENT") || page.tasks.includes("MANAGE"),
        instagram: page.instagram ? { id: page.instagram.id, username: page.instagram.username, picture: page.instagram.picture } : null,
      })),
    };
  }

  /** POST /v1/social/meta/select { pageId } : enregistre la Page (+ Instagram lié). */
  async selectPage(pageId: unknown, caller: Caller) {
    if (typeof pageId !== "string" || !/^\d{1,30}$/.test(pageId)) throw badRequest("pageId attendu.");
    const p = await this.pending(caller);
    if (!p) throw notFound("social_meta_pending_missing", "Aucune Page en attente : relancez « Connecter Facebook / Instagram ».");
    const page = p.pages.find((x) => x.id === pageId);
    if (!page) throw badRequest("Cette Page ne fait pas partie de celles autorisées.");
    const app = await this.metaApp();
    if (!app) throw badRequest("Application Meta non configurée.", "social_meta_not_configured");

    let expiresAt: Date | null = null;
    let scopes: string[] = [];
    try {
      const info = await this.graph.debugToken(app, page.accessToken);
      expiresAt = info.expiresAt;
      scopes = info.scopes;
    } catch (e) {
      this.logger.warn(`vérification du jeton de Page impossible : ${scrub((e as Error).message)}`);
    }
    const by = caller.name || caller.id;
    const saved: AccountRow[] = [];
    const base = { token: page.accessToken, tokenExpiresAt: expiresAt, scopes, by };
    saved.push(await this.saveAccount({ ...base, network: "facebook", externalId: page.id, name: page.name, avatar: page.picture, meta: { tasks: page.tasks } }));
    if (page.instagram) {
      saved.push(await this.saveAccount({
        ...base,
        network: "instagram",
        externalId: page.instagram.id,
        name: page.instagram.username ? `@${page.instagram.username}` : page.name,
        avatar: page.instagram.picture,
        meta: { pageId: page.id, username: page.instagram.username },
      }));
    }
    await this.takeSetting("meta_pending");
    await this.audit.record({
      caller,
      collection: "social",
      documentId: `account:${saved[0].id}`,
      action: "create",
      message: `Compte Meta connecté : Page « ${page.name} »${page.instagram ? ` + Instagram @${page.instagram.username}` : " (sans Instagram lié)"}`,
    });
    return { accounts: saved.map((a) => this.accountView(a)) };
  }

  /**
   * Enregistre un compte connecté (jetons chiffrés, réseau + identifiant en
   * données authentifiées) ; un seul compte actif par réseau : les autres
   * sont déconnectés et leurs jetons effacés.
   */
  private async saveAccount(a: {
    network: Network; externalId: string; name: string; avatar: string | null; meta: Record<string, unknown>;
    token: string; tokenExpiresAt: Date | null; scopes: string[]; by: string;
    refreshToken?: string; refreshExpiresAt?: Date | null;
  }): Promise<AccountRow> {
    const now = new Date(this.now());
    const row: Record<string, unknown> = {
      id: uniqueId(),
      network: a.network,
      external_id: a.externalId,
      name: a.name,
      avatar: a.avatar,
      token_enc: encryptSecret(this.cryptoKey, tokenAad(a.network, a.externalId), a.token),
      token_expires_at: a.tokenExpiresAt,
      scopes: a.scopes,
      status: "connected",
      last_error: null,
      meta: a.meta,
      connected_by: a.by,
      connected_at: now,
      checked_at: now,
      updated_at: now,
    };
    if (a.refreshToken) {
      row.refresh_token_enc = encryptSecret(this.cryptoKey, refreshAad(a.network, a.externalId), a.refreshToken);
      row.refresh_expires_at = a.refreshExpiresAt ?? null;
    }
    const update = Object.keys(row).filter((k) => !["id", "network", "external_id"].includes(k));
    const [saved] = await run<AccountRow>(this.db, insertSql("social_accounts", row, { conflict: ["network", "external_id"], update }));
    await run(this.db, updateSql(
      "social_accounts",
      { status: "disconnected", token_enc: null, ...(a.network === "tiktok" ? { refresh_token_enc: null } : {}), updated_at: now },
      { network: a.network, id: { op: "<>", value: saved.id }, status: { op: "<>", value: "disconnected" } },
    ));
    return saved;
  }

  /* ── Connexion TikTok (Login Kit for Web) ─────────────────────────── */

  /** GET /v1/social/tiktok/connect (admin) → URL d'autorisation TikTok. */
  async tiktokConnectUrl(caller: Caller, requestOrigin?: string | null) {
    const map = await this.settingsMap();
    const app = await this.tiktokApp(map);
    if (!app) throw badRequest("Renseignez d'abord le Client key et le Client secret de l'application TikTok (Réseaux → Connexions).", "social_tiktok_not_configured");
    const { videoList } = this.tiktokAppSetting(map);
    const { state, exp } = await this.startOAuth("tiktok", caller, requestOrigin);
    const scopes = videoList ? [...TIKTOK_SCOPES, "video.list"] : TIKTOK_SCOPES;
    return { url: this.tiktok.authorizeUrl(app.clientKey, this.tiktokRedirectUri, state, scopes), expiresAt: new Date(exp).toISOString(), scopes };
  }

  /**
   * GET /v1/social/tiktok/callback (redirection de TikTok) → URL du dashboard :
   * `tiktok=connected`, ou `tiktok=error&reason=state|denied|config|exchange|scope`.
   */
  async handleTikTokCallback(q: { code?: string; state?: string; error?: string; scopes?: string }, sessionUserId: string | null): Promise<string> {
    const checked = await this.finishOAuth("tiktok", q.state, sessionUserId);
    if ("redirect" in checked) return checked.redirect;
    const { origin, caller, fail } = checked;
    if (q.error) return fail("denied");
    if (typeof q.code !== "string" || !q.code || q.code.length > 2000) return fail("state");
    const app = await this.tiktokApp();
    if (!app) return fail("config");

    let tokens: TikTokTokens;
    let user: { openId: string; displayName: string; avatarUrl: string | null };
    try {
      tokens = await this.tiktok.exchangeCode(app, q.code, this.tiktokRedirectUri, this.now());
      user = await this.tiktok.userInfo(tokens.accessToken);
    } catch (e) {
      this.logger.warn(`connexion TikTok refusée : ${scrub((e as Error).message)}`);
      return fail("exchange");
    }
    // L'utilisateur peut décocher des autorisations : sans envoi de vidéo possible, la connexion ne sert à rien.
    if (!tokens.scopes.includes("video.upload") && !tokens.scopes.includes("video.publish")) return fail("scope");
    let username: string | null = null;
    if (tokens.scopes.includes("video.publish")) {
      username = await this.tiktok.creatorInfo(tokens.accessToken).then((c) => c.username, () => null);
    }
    const account = await this.saveAccount({
      network: "tiktok",
      externalId: tokens.openId,
      name: user.displayName || (username ? `@${username}` : "Compte TikTok"),
      avatar: user.avatarUrl,
      meta: { username },
      token: tokens.accessToken,
      tokenExpiresAt: tokens.expiresAt,
      refreshToken: tokens.refreshToken,
      refreshExpiresAt: tokens.refreshExpiresAt,
      scopes: tokens.scopes,
      by: caller.name || caller.id,
    });
    this.creatorCache.clear();
    await this.audit.record({
      caller,
      collection: "social",
      documentId: `account:${account.id}`,
      action: "create",
      message: `Compte TikTok connecté : ${account.name} (autorisations : ${tokens.scopes.join(", ")})`,
    });
    return this.backTo(origin, { tiktok: "connected" });
  }

  /** Jeton de rafraîchissement TikTok en clair (usage interne). */
  private refreshTokenOf(a: AccountRow): string {
    if (!a.refresh_token_enc) throw new TikTokError("auth", "Connexion TikTok à renouveler : reconnectez le compte dans Réseaux → Connexions.");
    try {
      return decryptSecret(this.cryptoKey, refreshAad(a.network, a.external_id), a.refresh_token_enc);
    } catch {
      throw new TikTokError("auth", "Jeton TikTok illisible (clé du serveur changée) : reconnectez le compte dans Réseaux → Connexions.");
    }
  }

  /**
   * Rafraîchit le jeton d'accès TikTok (et le refresh token, renouvelé par
   * TikTok). Un seul processus à la fois par compte (verrou sur checked_at),
   * car TikTok invalide l'ancien refresh token. Renvoie le compte à jour, ou
   * null si un autre processus rafraîchit déjà. Échec définitif (refresh
   * token expiré ou révoqué) : compte « expired ».
   */
  async refreshTikTok(account: AccountRow): Promise<AccountRow | null> {
    const now = this.now();
    const [claimed] = await run<AccountRow>(this.db, updateSql(
      "social_accounts",
      { checked_at: new Date(now) },
      { id: account.id, status: "connected", checked_at: { op: "<", value: new Date(now - REFRESH_CLAIM_MS) } },
    ));
    if (!claimed) return null;
    const app = await this.tiktokApp();
    if (!app) throw new TikTokError("permission", "Application TikTok non configurée : renseignez le Client key et le Client secret (Réseaux → Connexions).");
    const refreshExp = claimed.refresh_expires_at ? new Date(claimed.refresh_expires_at).getTime() : null;
    try {
      if (refreshExp !== null && refreshExp <= now) throw new TikTokError("auth", "Connexion TikTok expirée (180 jours) : reconnectez le compte dans Réseaux → Connexions.");
      const t = await this.tiktok.refresh(app, this.refreshTokenOf(claimed), now);
      const [row] = await run<AccountRow>(this.db, updateSql(
        "social_accounts",
        {
          token_enc: encryptSecret(this.cryptoKey, tokenAad("tiktok", claimed.external_id), t.accessToken),
          token_expires_at: t.expiresAt,
          refresh_token_enc: encryptSecret(this.cryptoKey, refreshAad("tiktok", claimed.external_id), t.refreshToken),
          refresh_expires_at: t.refreshExpiresAt,
          scopes: t.scopes.length ? t.scopes : claimed.scopes,
          last_error: null,
          checked_at: new Date(now),
          updated_at: new Date(now),
        },
        { id: claimed.id },
      ));
      return row ?? null;
    } catch (e) {
      const err = e instanceof GraphError ? e : new TikTokError("transient", scrub((e as Error)?.message));
      if (err.kind === "auth" || err.kind === "permission") {
        await this.setAccountStatus(claimed.id, "expired", scrub(err.message, 500), { checked_at: new Date(now) });
        await this.audit.record({
          caller: null,
          collection: "social",
          documentId: `account:${claimed.id}`,
          action: "update",
          changes: { status: ["connected", "expired"] },
          message: `Compte TikTok expiré (rafraîchissement refusé) : ${claimed.name}`,
        });
      }
      throw err;
    }
  }

  /** Jeton d'accès TikTok valable (rafraîchi s'il expire dans moins de 5 min). */
  async tiktokToken(account: AccountRow): Promise<string> {
    const exp = account.token_expires_at ? new Date(account.token_expires_at).getTime() : 0;
    if (exp - this.now() > 5 * 60_000) return this.tokenOf(account);
    const fresh = await this.refreshTikTok(account);
    if (!fresh) {
      const again = await this.accountById(account.id);
      const exp2 = again?.token_expires_at ? new Date(again.token_expires_at).getTime() : 0;
      if (again && again.status === "connected" && exp2 > this.now()) return this.tokenOf(again);
      throw new TikTokError("transient", "Jeton TikTok en cours de renouvellement : nouvel essai.");
    }
    return this.tokenOf(fresh);
  }

  /** creator_info (cache court) ; `fresh` : toujours redemandé (au moment de publier). */
  async creatorInfoFor(account: AccountRow, fresh = false): Promise<CreatorInfo> {
    const cached = this.creatorCache.get(account.id);
    if (!fresh && cached && this.now() - cached.at < CREATOR_CACHE_MS) return cached.value;
    const value = await this.tiktok.creatorInfo(await this.tiktokToken(account));
    this.creatorCache.set(account.id, { at: this.now(), value });
    return value;
  }

  /**
   * GET /v1/social/tiktok/creator-info (équipe) : ce que l'éditeur doit
   * proposer pour la cible TikTok (exigences TikTok) — compte publiant,
   * visibilités permises, interactions désactivées, durée maximale.
   * `canPost: false` + `reason` si TikTok refuse pour le moment.
   */
  async tiktokCreatorInfo() {
    const map = await this.settingsMap();
    const prefs = this.tiktokAppSetting(map);
    const provider = this.providersOf(map).tiktok;
    const account = await this.connectedAccount("tiktok");
    if (!account) throw notFound("social_tiktok_not_connected", "Aucun compte TikTok connecté (Réseaux → Connexions).");
    const base = {
      mode: prefs.mode,
      audited: prefs.audited,
      provider: provider.provider,
      account: { id: account.id, name: account.name, avatar: account.avatar, username: typeof account.meta?.username === "string" ? account.meta.username : null },
    };
    try {
      const c = await this.creatorInfoFor(account);
      return {
        ...base,
        canPost: true,
        reason: null,
        creator: { nickname: c.nickname, username: c.username, avatarUrl: c.avatarUrl },
        privacyLevelOptions: c.privacyLevelOptions,
        /** Application non auditée : seule la visibilité privée est réellement appliquée. */
        effectivePrivacyLevelOptions: prefs.audited ? c.privacyLevelOptions : c.privacyLevelOptions.filter((p) => p === "SELF_ONLY"),
        commentDisabled: c.commentDisabled,
        duetDisabled: c.duetDisabled,
        stitchDisabled: c.stitchDisabled,
        maxVideoPostDurationSec: c.maxVideoPostDurationSec,
        fetchedAt: new Date(this.creatorCache.get(account.id)?.at ?? this.now()).toISOString(),
      };
    } catch (e) {
      const err = e instanceof GraphError ? e : new GraphError("transient", "TikTok indisponible.");
      if (err.kind === "auth") await this.setAccountStatus(account.id, "expired", scrub(err.message, 500));
      return {
        ...base,
        canPost: false,
        reason: scrub(err.message, 300),
        creator: null,
        privacyLevelOptions: [],
        effectivePrivacyLevelOptions: [],
        commentDisabled: true,
        duetDisabled: true,
        stitchDisabled: true,
        maxVideoPostDurationSec: null,
        fetchedAt: new Date(this.now()).toISOString(),
      };
    }
  }

  /* ── Postiz ───────────────────────────────────────────────────────── */

  private async postizIntegrationList(force: boolean, map?: Map<string, any>): Promise<PostizIntegration[]> {
    const cfg = await this.postizConfig(map);
    if (!cfg) throw badRequest("Renseignez d'abord la clé API Postiz (Réseaux → Connexions).", "social_postiz_not_configured");
    const cacheKey = `${cfg.baseUrl}|${this.postizSetting(map ?? (await this.settingsMap())).last4}`;
    if (!force && this.postizCache && this.postizCache.key === cacheKey && this.now() - this.postizCache.at < POSTIZ_CACHE_MS) return this.postizCache.value;
    const value = await this.postiz.integrations(cfg);
    this.postizCache = { at: this.now(), key: cacheKey, value };
    return value;
  }

  /** GET /v1/social/postiz/integrations (équipe) : comptes connectés côté Postiz, rattachés aux réseaux du module. */
  async postizIntegrations(refresh = false) {
    let list: PostizIntegration[];
    try {
      list = await this.postizIntegrationList(refresh);
    } catch (e) {
      if (e instanceof GraphError) throw new ApiError(502, "social_postiz_error", e.message);
      throw e;
    }
    return {
      fetchedAt: new Date(this.postizCache?.at ?? this.now()).toISOString(),
      integrations: list.map((i) => ({
        id: i.id,
        name: i.name,
        identifier: i.identifier,
        network: networkOfPostiz(i.identifier),
        picture: i.picture,
        profile: i.profile,
        disabled: i.disabled,
        refreshNeeded: i.refreshNeeded,
        /** « disabled » : désactivé dans Postiz ; « reconnect » : à reconnecter dans Postiz. */
        state: i.disabled ? "disabled" : i.refreshNeeded ? "reconnect" : "ok",
        customer: i.customer,
      })),
    };
  }

  /**
   * POST /v1/social/postiz/test (admin) : vérifie la clé (enregistrée, ou
   * `apiKey` / `baseUrl` saisis avant enregistrement). Jamais la clé en retour.
   */
  async testPostiz(body: Record<string, unknown> | undefined) {
    const b = body ?? {};
    let cfg = await this.postizConfig();
    if (b.apiKey !== undefined || b.baseUrl !== undefined) {
      const url = normalizePostizUrl(b.baseUrl ?? cfg?.baseUrl);
      if (typeof url !== "string") throw badRequest(url.error);
      let apiKey = cfg?.apiKey ?? "";
      if (typeof b.apiKey === "string" && b.apiKey.trim()) {
        const checked = checkSecretValue(b.apiKey);
        if ("error" in checked) throw badRequest(checked.error.replace("Clé", "Clé API Postiz"));
        apiKey = checked.value;
      }
      cfg = apiKey ? { baseUrl: url, apiKey } : null;
    }
    if (!cfg) throw badRequest("Renseignez d'abord la clé API Postiz.", "social_postiz_not_configured");
    try {
      const connected = await this.postiz.isConnected(cfg);
      const integrations = connected ? await this.postiz.integrations(cfg).catch(() => null) : null;
      return { ok: connected, connected, integrations: integrations?.length ?? null, message: connected ? "Clé Postiz valide." : "Postiz ne reconnaît pas cette clé." };
    } catch (e) {
      return { ok: false, connected: false, integrations: null, message: scrub((e as Error).message, 300) };
    }
  }

  /** Accès Postiz et compte Postiz d'un réseau (publication), ou erreur lisible. */
  async postizTargetFor(network: Network): Promise<{ cfg: PostizConfig; integrationId: string; identifier: string }> {
    const map = await this.settingsMap();
    const cfg = await this.postizConfig(map);
    if (!cfg) throw new GraphError("permission", "Postiz : clé API manquante ou illisible (Réseaux → Connexions).");
    const p = this.providersOf(map)[network];
    if (!p.postizIntegrationId) throw new GraphError("permission", `Postiz : aucun compte Postiz choisi pour ${NETWORK_LABELS[network]} (Réseaux → Connexions).`);
    let identifier = p.postizIdentifier;
    if (!identifier) identifier = (await this.postizIntegrationList(false, map)).find((i) => i.id === p.postizIntegrationId)?.identifier ?? null;
    if (!identifier || networkOfPostiz(identifier) !== network) {
      throw new GraphError("rejected", `Postiz : le compte choisi pour ${NETWORK_LABELS[network]} est introuvable — choisissez-le à nouveau (Réseaux → Connexions).`);
    }
    return { cfg, integrationId: p.postizIntegrationId, identifier };
  }

  /* ── Médias (envoi à TikTok / Postiz) ─────────────────────────────── */

  /** Fichier du stockage du site, lu dans MinIO (réseau interne). */
  async mediaFile(url: string): Promise<{ buffer: Buffer; contentType: string; filename: string }> {
    const id = mediaIdOf(url, this.config.s3.publicUrl);
    if (!id) throw new GraphError("rejected", "Média hors du stockage du site.");
    try {
      const { buffer, contentType } = await this.storage.getBuffer(id, MAX_UPLOAD_BYTES);
      return { buffer, contentType: contentType || (isVideoUrl(url) ? "video/mp4" : "image/jpeg"), filename: id };
    } catch (e) {
      if (e instanceof GraphError) throw e;
      throw new GraphError("transient", `Média illisible dans le stockage : ${scrub((e as Error)?.message, 120)}`);
    }
  }

  /** Durée (s) d'une vidéo rendue par le module, ou null. */
  async videoDuration(url: string): Promise<number | null> {
    const [v] = await run<{ duration: number | null }>(this.db, selectSql("social_videos", { video_url: url }));
    const n = Number(v?.duration);
    return v && Number.isFinite(n) ? n : null;
  }

  /* ── Posts : lecture ──────────────────────────────────────────────── */

  async postRow(id: string, q: Queryable = this.db): Promise<PostRow> {
    const [row] = await run<PostRow>(q, selectSql("social_posts", { id }));
    if (!row) throw notFound("social_post_not_found", "Post introuvable.");
    return row;
  }

  async targetsOf(postIds: string[], q: Queryable = this.db): Promise<TargetRow[]> {
    if (!postIds.length) return [];
    return run<TargetRow>(q, selectSql("social_post_targets", { post_id: postIds }, { order: "created_at" }));
  }

  private async linksOf(postIds: string[]): Promise<LinkRow[]> {
    if (!postIds.length) return [];
    return run<LinkRow>(this.db, selectSql("social_links", { post_id: postIds }));
  }

  /** Vignettes des vidéos rendues (URL du MP4 → URL du JPEG). */
  async videoThumbs(urls: string[]): Promise<Map<string, string>> {
    const videos = [...new Set(urls.filter(isVideoUrl))];
    if (!videos.length) return new Map();
    const rows = await run<{ video_url: string; thumbnail_url: string | null }>(this.db, selectSql("social_videos", { video_url: videos }));
    return new Map(rows.filter((r) => r.thumbnail_url).map((r) => [r.video_url, r.thumbnail_url as string]));
  }

  private postView(p: PostRow, all: TargetRow[], links: LinkRow[], thumbs: Map<string, string> = new Map(), providers?: Record<Network, ProviderSetting>) {
    // Ordre fixe des réseaux (facebook, instagram, …), quel que soit l'ordre d'insertion.
    const targets = all.filter((t) => t.post_id === p.id).sort((a, b) => NETWORKS.indexOf(a.network) - NETWORKS.indexOf(b.network));
    return {
      id: p.id,
      title: p.title,
      status: p.status,
      scheduledAt: iso(p.scheduled_at),
      createdBy: p.created_by,
      createdByName: p.created_by_name,
      approvedBy: p.approved_by,
      approvedAt: iso(p.approved_at),
      rejectionReason: p.rejection_reason,
      source: p.source,
      /** Justification du sujet (posts proposés par l'Agent Réseaux), sinon null. */
      rationale: p.rationale ?? null,
      linkUrl: p.link_url,
      media: p.media ?? [],
      /** « video » : une vidéo MP4 (Reels / vidéo Facebook), « images », ou « none ». */
      mediaType: mediaTypeOf(p.media),
      videoThumbnailUrl: mediaTypeOf(p.media) === "video" ? (thumbs.get(p.media[0]) ?? null) : null,
      campaign: p.campaign,
      createdAt: iso(p.created_at),
      updatedAt: iso(p.updated_at),
      networks: targets.map((t) => t.network),
      targets: targets.map((t) => {
        const link = links.find((l) => l.post_id === p.id && l.network === t.network);
        const provider = t.provider ?? (t.mode === "manual" ? "manual" : providers?.[t.network]?.provider ?? defaultProvider(t.network));
        const ps = providers?.[t.network];
        const options = t.options && typeof t.options === "object" ? t.options : {};
        return {
          id: t.id,
          network: t.network,
          accountId: t.account_id,
          mode: t.mode,
          /** direct | postiz | manual. */
          provider,
          /** Compte Postiz utilisé (provider « postiz »). */
          postiz: provider === "postiz" && ps?.postizIntegrationId ? { integrationId: ps.postizIntegrationId, name: ps.postizName, picture: ps.postizPicture } : null,
          caption: t.caption,
          format: t.format,
          status: t.status,
          /** Réglages propres au réseau (TikTok : privacyLevel, disableComment…). */
          options,
          tiktok: t.network === "tiktok" ? tiktokOptionsOf(options) : null,
          /** Information lisible (brouillon envoyé dans l'app TikTok, publication privée forcée…). */
          notice: t.notice ?? (t.status === "sent_to_inbox" ? INBOX_NOTICE : null),
          attempts: t.attempts,
          nextAttemptAt: iso(t.next_attempt_at),
          externalPostId: t.external_post_id,
          externalUrl: t.external_url,
          publishedAt: iso(t.published_at),
          sentAt: iso(t.sent_at),
          lastError: t.last_error,
          shortCode: link?.code ?? null,
          shortUrl: link ? shortUrl(this.siteUrl, link.code) : null,
        };
      }),
    };
  }

  async getPost(id: string) {
    const post = await this.postRow(id);
    const [targets, links, thumbs, map] = await Promise.all([this.targetsOf([id]), this.linksOf([id]), this.videoThumbs(post.media ?? []), this.settingsMap()]);
    return this.postView(post, targets, links, thumbs, this.providersOf(map));
  }

  /** GET /v1/social/posts?status=&from=&to=&network= (from/to : date ISO, sur scheduled_at). */
  async listPosts(filter: { status?: string; from?: string; to?: string; network?: string; source?: string }) {
    const where: Record<string, unknown> = {};
    if (filter.status) {
      const statuses = filter.status.split(",").map((s) => s.trim()).filter(Boolean);
      if (!statuses.every(isPostStatus)) throw badRequest("Statut inconnu.");
      where.status = statuses;
    }
    const from = parseDate(filter.from, "from");
    const to = parseDate(filter.to, "to");
    const range = [...(from ? [{ op: ">=" as const, value: from }] : []), ...(to ? [{ op: "<" as const, value: to }] : [])];
    if (range.length) where.scheduled_at = { ops: range };
    if (filter.network && !isNetwork(filter.network)) throw badRequest("Réseau inconnu.");
    if (filter.source && !["agent", "manual"].includes(filter.source)) throw badRequest("source : agent (proposés par l'IA) ou manual.");
    let posts = await run<PostRow>(this.db, selectSql("social_posts", where, { order: "created_at", desc: true, limit: MAX_POSTS_LIST }));
    const ids = posts.map((p) => p.id);
    const [targets, links, thumbs, map] = await Promise.all([this.targetsOf(ids), this.linksOf(ids), this.videoThumbs(posts.flatMap((p) => p.media ?? [])), this.settingsMap()]);
    if (filter.network) posts = posts.filter((p) => targets.some((t) => t.post_id === p.id && t.network === filter.network));
    if (filter.source) posts = posts.filter((p) => (filter.source === "agent" ? String(p.source).startsWith("agent:") : !String(p.source).startsWith("agent:")));
    const providers = this.providersOf(map);
    return { total: posts.length, posts: posts.map((p) => this.postView(p, targets, links, thumbs, providers)) };
  }

  /* ── IA pour créer les posts : lectures (SocialAgentService) ─────── */

  async timezone(map?: Map<string, any>): Promise<string> {
    const tz = (map ?? (await this.settingsMap())).get("timezone");
    return isValidTimezone(tz) ? tz : DEFAULT_TIMEZONE;
  }

  async agentSetting(map?: Map<string, any>): Promise<AgentSetting> {
    return readAgentSetting((map ?? (await this.settingsMap())).get("social_agent"));
  }

  /** Réglage du lancement hebdomadaire et fuseau, en une lecture (planificateur, chaque minute). */
  async agentSchedule(): Promise<{ setting: AgentSetting; timezone: string }> {
    const map = await this.settingsMap();
    return { setting: await this.agentSetting(map), timezone: await this.timezone(map) };
  }

  /** Heures (ms) des posts non annulés programmés sur ce réseau entre deux dates : créneaux déjà pris. */
  async scheduledTimes(network: Network, from: Date, to: Date): Promise<number[]> {
    const posts = await run<PostRow>(this.db, selectSql("social_posts", { scheduled_at: { ops: [{ op: ">=", value: from }, { op: "<", value: to }] } }));
    const live = posts.filter((p) => p.status !== "cancelled" && p.scheduled_at);
    const targets = await this.targetsOf(live.map((p) => p.id));
    return live
      .filter((p) => targets.some((t) => t.post_id === p.id && t.network === network && t.status !== "cancelled"))
      .map((p) => new Date(p.scheduled_at!).getTime());
  }

  /** Posts non annulés créés depuis `since` : page liée et date (programmation, sinon création) — non-répétition des sujets. */
  async recentPosts(since: Date): Promise<{ linkUrl: string | null; at: number }[]> {
    const posts = await run<PostRow>(this.db, selectSql("social_posts", { created_at: { op: ">=", value: since } }, { order: "created_at", desc: true, limit: MAX_POSTS_LIST }));
    return posts
      .filter((p) => p.status !== "cancelled")
      .map((p) => ({ linkUrl: p.link_url, at: new Date(p.scheduled_at ?? p.created_at).getTime() }));
  }

  /**
   * Photos du catalogue utilisables telles quelles par ces réseaux : fichiers
   * image du stockage du site, aux formats de la publication directe
   * (Instagram : JPEG uniquement). Les autres sont écartées (comptées).
   */
  async usableMedia(urls: string[], networks: Network[]): Promise<{ urls: string[]; dropped: number }> {
    const out: string[] = [];
    let dropped = 0;
    for (const url of [...new Set(urls)].slice(0, MAX_MEDIA)) {
      const id = mediaIdOf(url, this.config.s3.publicUrl);
      if (!id || isVideoUrl(url)) {
        dropped++;
        continue;
      }
      let mime = "";
      try {
        const stat = await this.storage.stat(id);
        mime = String(stat.metaData?.["content-type"] ?? stat.metaData?.["Content-Type"] ?? "");
      } catch {
        dropped++;
        continue;
      }
      if (!/^image\//.test(mime) || networks.some((n) => AUTO_MIME[n] && !AUTO_MIME[n]!.test(mime))) {
        dropped++;
        continue;
      }
      out.push(url);
    }
    return { urls: out, dropped };
  }

  /**
   * Réseaux d'un brouillon proposé par l'agent : activés dans le plan et dont
   * les contraintes de publication sont remplies avec ces médias (TikTok et
   * YouTube automatiques : une vidéo ; Instagram : une image). Les autres sont
   * écartés, avec la raison (le brouillon reste créé sur les réseaux restants).
   */
  async draftNetworks(networks: Network[], media: string[]): Promise<{ ok: Network[]; skipped: { network: Network; reason: string }[] }> {
    const [plans, ctx] = await Promise.all([this.plans(), this.modeContext()]);
    const ok: Network[] = [];
    const skipped: { network: Network; reason: string }[] = [];
    for (const n of networks) {
      if (!plans[n].enabled) {
        skipped.push({ network: n, reason: `${NETWORK_LABELS[n]} est désactivé (onglet Plan).` });
        continue;
      }
      if (n === "instagram" && !media.length) {
        skipped.push({ network: n, reason: "Instagram : au moins une image (ou une vidéo) est obligatoire." });
        continue;
      }
      const req = this.autoRequirement(n, this.modeFor(n, ctx), media);
      if (req) skipped.push({ network: n, reason: req });
      else ok.push(n);
    }
    return { ok, skipped };
  }

  /* ── Posts : saisie ───────────────────────────────────────────────── */

  /**
   * Médias : URLs du stockage public, images existantes, formats acceptés par
   * la publication directe. Ou une seule vidéo MP4 rendue par le module
   * Vidéos (jamais mêlée à des images ; Reels : 3 à 90 s).
   */
  private async checkMedia(raw: unknown, networks: Network[]): Promise<string[]> {
    if (raw === undefined || raw === null) return [];
    if (!Array.isArray(raw)) throw badRequest("media : liste d'URLs attendue.");
    if (raw.length > MAX_MEDIA) throw badRequest(`${MAX_MEDIA} images au plus.`);
    const urls = [...new Set(raw.map((u) => String(u ?? "").trim()))];
    if (urls.some(isVideoUrl) && urls.length > 1) throw badRequest("Vidéo : une seule vidéo par post, sans image (elle remplace les images).");
    for (const url of urls) {
      const id = mediaIdOf(url, this.config.s3.publicUrl);
      if (!id) throw badRequest("Média : seules les images téléversées dans le dashboard (stockage du site) sont acceptées.");
      let mime: string;
      try {
        const stat = await this.storage.stat(id);
        mime = String(stat.metaData?.["content-type"] ?? stat.metaData?.["Content-Type"] ?? "");
      } catch {
        throw badRequest(`Média introuvable dans le stockage : ${id.slice(0, 40)}`);
      }
      if (isVideoUrl(url)) {
        const [video] = await run<{ duration: number | null }>(this.db, selectSql("social_videos", { video_url: url, status: "done" }));
        if (mime !== "video/mp4" || !video) throw badRequest("Vidéo : seules les vidéos créées dans Réseaux (bouton « Créer une vidéo ») sont acceptées.");
        const seconds = Number(video.duration);
        if (networks.includes("instagram") && Number.isFinite(seconds) && (seconds < REELS_MIN_S || seconds > REELS_MAX_S)) {
          throw badRequest(`Instagram (Reels) : vidéo de ${REELS_MIN_S} à ${REELS_MAX_S} secondes.`);
        }
        continue;
      }
      if (!/^image\//.test(mime)) throw badRequest("Média : images uniquement (ou une vidéo créée dans Réseaux).");
      for (const n of networks) {
        const re = AUTO_MIME[n];
        if (re && !re.test(mime)) {
          throw badRequest(n === "instagram" ? "Instagram n'accepte que des images JPEG : convertissez l'image avant de l'ajouter." : "Facebook : images JPEG, PNG ou GIF.");
        }
      }
    }
    if (networks.includes("instagram") && !urls.length) throw badRequest("Instagram : au moins une image (ou une vidéo) est obligatoire.");
    return urls;
  }

  /** Corps POST / PUT → champs propres. `current` : valeurs existantes (PUT). */
  private async parseInput(body: Record<string, unknown> | undefined, current?: { post: PostRow; targets: TargetRow[] }) {
    const b = body ?? {};
    const title = b.title !== undefined ? String(b.title ?? "").trim() : (current?.post.title ?? "");
    if (!title) throw badRequest("Titre interne obligatoire.");
    if (title.length > MAX_TITLE) throw badRequest(`Titre : ${MAX_TITLE} caractères au plus.`);

    let scheduledAt: Date | null = current?.post.scheduled_at ?? null;
    if (b.scheduledAt !== undefined) {
      if (b.scheduledAt === null || b.scheduledAt === "") scheduledAt = null;
      else {
        const d = new Date(String(b.scheduledAt));
        if (Number.isNaN(d.getTime())) throw badRequest("scheduledAt : date ISO attendue (UTC).");
        if (d.getTime() > this.now() + MAX_SCHEDULE_AHEAD_MS) throw badRequest("Programmation : un an au plus.");
        scheduledAt = d;
      }
    }

    let linkUrl: string | null = current?.post.link_url ?? null;
    if (b.linkUrl !== undefined) {
      if (b.linkUrl === null || b.linkUrl === "") linkUrl = null;
      else {
        const l = normalizeLinkUrl(b.linkUrl, this.siteUrl);
        if (typeof l !== "string") throw badRequest(l.error);
        linkUrl = l;
      }
    }

    // Réseaux : `targets` [{ network, caption?, format? }] ou `networks` [..] + légende commune.
    const common = typeof b.caption === "string" ? b.caption : undefined;
    // Réglages par cible : `options` (ou `tiktok` pour TikTok) ; `tiktok` au niveau du post : raccourci.
    let specs: { network: Network; caption?: string; format?: Format; options?: unknown }[];
    if (Array.isArray(b.targets) || Array.isArray(b.networks)) {
      const list: unknown[] = Array.isArray(b.targets) ? b.targets : (b.networks as unknown[]).map((network) => ({ network }));
      specs = [];
      for (const raw of list) {
        const t = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
        if (!isNetwork(t.network)) throw badRequest(`Réseau inconnu : ${String(t.network ?? "").slice(0, 20)}`);
        if (specs.some((s) => s.network === t.network)) throw badRequest(`Réseau en double : ${t.network}`);
        if (t.format !== undefined && !FORMATS.includes(t.format as Format)) throw badRequest("Format : square, portrait, landscape ou vertical.");
        if (t.caption !== undefined && typeof t.caption !== "string") throw badRequest("Légende : texte attendu.");
        const options = t.options ?? (t.network === "tiktok" ? t.tiktok ?? b.tiktok : t.network === "youtube" ? t.youtube : undefined);
        specs.push({ network: t.network, caption: t.caption as string | undefined, format: t.format as Format | undefined, options });
      }
    } else if (current) {
      specs = current.targets.map((t) => ({ network: t.network, options: t.network === "tiktok" ? b.tiktok : undefined }));
    } else {
      throw badRequest("Choisissez au moins un réseau.");
    }
    if (!specs.length) throw badRequest("Choisissez au moins un réseau.");

    const plans = await this.plans();
    for (const s of specs) {
      const before = current?.targets.find((t) => t.network === s.network);
      if (!before && !plans[s.network].enabled) throw badRequest(`${NETWORK_LABELS[s.network]} est désactivé (onglet Plan).`);
    }
    const networks = specs.map((s) => s.network);
    const media = b.media !== undefined ? await this.checkMedia(b.media, networks) : await this.checkMedia(current?.post.media ?? [], networks);

    const ctx = await this.modeContext();
    const targets = specs.map((s) => {
      const before = current?.targets.find((t) => t.network === s.network);
      const options = sanitizeTargetOptions(s.network, s.options, (before?.options as Record<string, unknown>) ?? {});
      if ("error" in options) throw badRequest(options.error as string);
      const req = this.autoRequirement(s.network, this.modeFor(s.network, ctx), media);
      if (req) throw badRequest(req);
      return {
        network: s.network,
        caption: s.caption ?? common ?? before?.caption ?? "",
        format: s.format ?? before?.format ?? DEFAULT_FORMAT[s.network],
        options,
      };
    });
    return { title, scheduledAt, linkUrl, media, targets };
  }

  /**
   * Publication automatique : contraintes du réseau / fournisseur, ou null.
   * TikTok : une vidéo rendue par le module (le mode photo exige
   * PULL_FROM_URL et un domaine vérifié : non pris en charge). YouTube : une vidéo.
   */
  private autoRequirement(network: Network, m: { mode: "auto" | "manual"; provider: Provider }, media: string[]): string | null {
    if (m.mode !== "auto") return null;
    const video = media.length === 1 && isVideoUrl(media[0]);
    if (network === "tiktok" && !video) return "TikTok : une vidéo créée dans Réseaux (bouton « Créer une vidéo ») est obligatoire.";
    if (network === "youtube" && !video) return "YouTube : une vidéo créée dans Réseaux (bouton « Créer une vidéo ») est obligatoire.";
    if (network === "instagram" && !media.length) return "Instagram : au moins une image (ou une vidéo) est obligatoire.";
    return null;
  }

  /** Légende finale (avec lien court), dans la limite du réseau. */
  private finalCaption(caption: string, network: Network, code: string | null): string {
    const text = captionWithLink(caption, network, code ? shortUrl(this.siteUrl, code) : null);
    if (text.length > CAPTION_LIMITS[network]) {
      throw badRequest(`${NETWORK_LABELS[network]} : légende trop longue (${text.length} / ${CAPTION_LIMITS[network]} caractères, lien compris).`);
    }
    return text;
  }

  /**
   * Mode d'une cible selon le fournisseur du réseau :
   *  - direct : automatique si un compte du réseau est connecté ;
   *  - postiz : automatique si la clé Postiz et le compte Postiz sont choisis ;
   *  - manual (ou rien de configuré) : à la main.
   */
  modeFor(network: Network, ctx: ModeCtx): { mode: "auto" | "manual"; accountId: string | null; provider: Provider } {
    const p = ctx.providers[network];
    if (p.provider === "postiz") {
      return ctx.postizReady && p.postizIntegrationId ? { mode: "auto", accountId: null, provider: "postiz" } : { mode: "manual", accountId: null, provider: "manual" };
    }
    if (p.provider === "manual" || !AUTO_NETWORKS.includes(network)) return { mode: "manual", accountId: null, provider: "manual" };
    const a = ctx.accounts.find((x) => x.network === network && x.status === "connected" && !!x.token_enc);
    return a ? { mode: "auto", accountId: a.id, provider: "direct" } : { mode: "manual", accountId: null, provider: "manual" };
  }

  private async insertTarget(q: Queryable, postId: string, campaign: string, linkUrl: string | null, t: { network: Network; caption: string; format: Format; options: Record<string, unknown> }, status: PostStatus, ctx: ModeCtx) {
    let code: string | null = null;
    if (linkUrl) {
      code = shortCode();
      await run(q, insertSql("social_links", {
        code,
        post_id: postId,
        network: t.network,
        target_url: withUtm(linkUrl, t.network, campaign),
        created_at: new Date(this.now()),
      }));
    }
    const { mode, accountId, provider } = this.modeFor(t.network, ctx);
    const now = new Date(this.now());
    await run(q, insertSql("social_post_targets", {
      id: uniqueId(),
      post_id: postId,
      network: t.network,
      account_id: accountId,
      caption: this.finalCaption(t.caption, t.network, code),
      format: t.format,
      status,
      mode,
      provider,
      options: t.options,
      attempts: 0,
      created_at: now,
      updated_at: now,
    }));
  }

  /** Un code court déjà pris (très improbable) : on recommence avec d'autres codes. */
  private async retryOnCollision<T>(fn: () => Promise<T>): Promise<T> {
    for (let i = 0; ; i++) {
      try {
        return await fn();
      } catch (e) {
        if ((e as { code?: string })?.code === "23505" && i < 3) continue;
        throw e;
      }
    }
  }

  /**
   * Création d'un brouillon. `origin` (interne, jamais lu dans le corps de la
   * requête) : post proposé par l'Agent Réseaux — source « agent:<exécution> »
   * et justification du sujet.
   */
  async createPost(body: Record<string, unknown> | undefined, caller: Caller, origin?: { source: string; rationale: string | null }) {
    const input = await this.parseInput(body);
    const ctx = await this.modeContext();
    const id = await this.retryOnCollision(() =>
      this.db.transaction(async (client) => {
        const postId = uniqueId();
        const campaign = campaignCode();
        const now = new Date(this.now());
        await run(client, insertSql("social_posts", {
          id: postId,
          title: input.title,
          status: "draft",
          scheduled_at: input.scheduledAt,
          created_by: caller.id,
          created_by_name: caller.name ?? null,
          source: origin?.source ?? "manual",
          link_url: input.linkUrl,
          media: input.media,
          campaign,
          ...(origin ? { rationale: origin.rationale } : {}),
          created_at: now,
          updated_at: now,
        }));
        for (const t of input.targets) await this.insertTarget(client, postId, campaign, input.linkUrl, t, "draft", ctx);
        return postId;
      }),
    );
    await this.audit.record({
      caller,
      collection: "social",
      documentId: `post:${id}`,
      action: "create",
      message: `${origin ? "Brouillon proposé par l'Agent Réseaux" : "Post créé"} : « ${input.title} » (${input.targets.map((t) => NETWORK_LABELS[t.network]).join(", ")})`,
    });
    return this.getPost(id);
  }

  async updatePost(id: string, body: Record<string, unknown> | undefined, caller: Caller) {
    const post = await this.postRow(id);
    if (!canTransition("edit", post.status)) throw conflict("Seuls les brouillons et les posts en attente se modifient.");
    const targets = await this.targetsOf([id]);
    const input = await this.parseInput(body, { post, targets });
    const ctx = await this.modeContext();
    await this.retryOnCollision(() =>
      this.db.transaction(async (client) => {
        const now = new Date(this.now());
        const [updated] = await run(client, updateSql(
          "social_posts",
          { title: input.title, scheduled_at: input.scheduledAt, link_url: input.linkUrl, media: input.media, updated_at: now },
          { id, status: ["draft", "pending"] },
        ));
        if (!updated) throw conflict("Le post vient de changer de statut : rechargez la page.");
        const links = await run<LinkRow>(client, selectSql("social_links", { post_id: id }));
        for (const old of targets) {
          if (!input.targets.some((t) => t.network === old.network)) {
            await run(client, deleteSql("social_links", { post_id: id, network: old.network }));
            await run(client, deleteSql("social_post_targets", { id: old.id }));
          }
        }
        for (const t of input.targets) {
          const old = targets.find((x) => x.network === t.network);
          if (!old) {
            await this.insertTarget(client, id, post.campaign, input.linkUrl, t, post.status, ctx);
            continue;
          }
          let link = links.find((l) => l.network === t.network) ?? null;
          if (input.linkUrl && !link) {
            link = { code: shortCode(), post_id: id, network: t.network, target_url: withUtm(input.linkUrl, t.network, post.campaign), created_at: now };
            await run(client, insertSql("social_links", { ...link }));
          } else if (link && input.linkUrl) {
            await run(client, updateSql("social_links", { target_url: withUtm(input.linkUrl, t.network, post.campaign) }, { code: link.code }));
          } else if (link && !input.linkUrl) {
            // Plus de page ciblée : le lien est gardé (déjà diffusé ?) mais retiré de la légende.
            link = null;
          }
          await run(client, updateSql(
            "social_post_targets",
            { caption: this.finalCaption(t.caption, t.network, link?.code ?? null), format: t.format, options: t.options, updated_at: now },
            { id: old.id },
          ));
        }
      }),
    );
    await this.audit.record({ caller, collection: "social", documentId: `post:${id}`, action: "update", message: `Post modifié : « ${input.title} »` });
    return this.getPost(id);
  }

  async deletePost(id: string, caller: Caller) {
    const post = await this.postRow(id);
    if (!canTransition("delete", post.status)) {
      throw conflict("Ce post est en cours (en attente, validé, programmé ou en publication) : annulez-le avant de le supprimer.");
    }
    if (DELETE_ADMIN_ONLY.includes(post.status as PostStatus) && !caller.isAdmin) {
      throw forbidden("Un post déjà publié ne peut être supprimé que par un administrateur.");
    }
    await this.db.transaction(async (client) => {
      // Statut vérifié dans la même requête : un post qui vient de changer n'est pas supprimé.
      const [deleted] = await run(client, deleteSql("social_posts", { id, status: post.status }));
      if (!deleted) throw conflict("Le post vient de changer de statut : rechargez la page.");
      // Cascade en base ; explicite pour la lisibilité (et la base des tests).
      await run(client, deleteSql("social_post_targets", { post_id: id }));
      await run(client, deleteSql("social_links", { post_id: id }));
    });
    const what = post.status === "draft" ? "Brouillon" : DELETE_ADMIN_ONLY.includes(post.status as PostStatus) ? "Post publié (trace du dashboard)" : "Post";
    await this.audit.record({ caller, collection: "social", documentId: `post:${id}`, action: "delete", message: `${what} supprimé : « ${post.title} »` });
    return { ok: true };
  }

  /* ── Posts : validation ───────────────────────────────────────────── */

  private async move(post: PostRow, action: PostAction, patch: Record<string, unknown>, targetStatus: PostStatus | null, caller: Caller, message: string, changes?: unknown) {
    const now = new Date(this.now());
    const [row] = await run<PostRow>(this.db, updateSql("social_posts", { ...patch, updated_at: now }, { id: post.id, status: post.status }));
    if (!row) throw conflict("Le post vient de changer de statut : rechargez la page.");
    if (targetStatus) {
      await run(this.db, updateSql("social_post_targets", { status: targetStatus, updated_at: now }, { post_id: post.id, status: { op: "<>", value: "published" } }));
    }
    await this.audit.record({ caller, collection: "social", documentId: `post:${post.id}`, action, changes: changes ?? { status: [post.status, patch.status ?? post.status] }, message });
    return this.getPost(post.id);
  }

  async submit(id: string, caller: Caller) {
    const post = await this.postRow(id);
    if (!canTransition("submit", post.status)) throw conflict("Seul un brouillon peut être soumis pour validation.");
    const moved = await this.move(post, "submit", { status: "pending", rejection_reason: null }, "pending", caller, `Post soumis pour validation : « ${post.title} »`);
    // Notification push aux membres qui suivent « Post à valider » (sans attendre).
    void this.push?.notifyStaff("social_post_pending", { postId: post.id, postTitle: post.title, actorId: caller.id });
    return moved;
  }

  async reject(id: string, reason: unknown, caller: Caller) {
    const post = await this.postRow(id);
    if (!canTransition("reject", post.status)) throw conflict("Seul un post en attente peut être refusé.");
    const text = typeof reason === "string" ? reason.trim() : "";
    if (!text) throw badRequest("Motif du refus obligatoire.");
    if (text.length > 500) throw badRequest("Motif : 500 caractères au plus.");
    return this.move(post, "reject", { status: "draft", rejection_reason: text }, "draft", caller, `Post refusé : « ${post.title} » — ${text.slice(0, 200)}`);
  }

  /**
   * Validation (admin) : programmé si la date est future, sinon publié tout
   * de suite (le planificateur est réveillé). Cibles automatiques (compte
   * connecté) → « scheduled » ; manuelles → « approved » (à publier à la main).
   * Depuis « failed » : seules les cibles en échec repartent (nouvel essai).
   */
  async approve(id: string, caller: Caller) {
    const post = await this.postRow(id);
    if (!canTransition("approve", post.status)) throw conflict("Seul un post en attente (ou en échec) peut être validé.");
    const targets = await this.targetsOf([id]);
    const ctx = await this.modeContext();
    const tiktok = await this.tiktokPrefs();
    const now = this.now();
    const when = post.scheduled_at && new Date(post.scheduled_at).getTime() > now ? new Date(post.scheduled_at) : new Date(now);
    const immediate = when.getTime() <= now;

    const plan = targets
      .filter((t) => (post.status === "failed" ? t.status === "failed" : !["published", "cancelled", "sent_to_inbox"].includes(t.status)))
      .map((t) => {
        const { mode, accountId, provider } = this.modeFor(t.network, ctx);
        return { t, mode, accountId, provider, status: (mode === "auto" ? "scheduled" : "approved") as PostStatus };
      });
    if (!plan.length) throw conflict("Aucune déclinaison à valider.");
    for (const p of plan) {
      const req = this.autoRequirement(p.t.network, p, post.media ?? []);
      if (req) throw badRequest(req);
      // TikTok, publication directe (API ou Postiz « DIRECT_POST ») : exigences de TikTok.
      if (p.mode === "auto" && p.t.network === "tiktok" && tiktok.mode === "direct") {
        const o = tiktokOptionsOf(p.t.options);
        // Via Postiz : application TikTok de Postiz (son audit, pas le nôtre).
        if (p.provider === "postiz") {
          if (!o.privacyLevel) throw badRequest("TikTok : choisissez la visibilité de la vidéo (aucune valeur par défaut — exigence TikTok).");
          continue;
        }
        if (!tiktok.audited && o.brandContentToggle) {
          throw badRequest("TikTok : application non auditée — publication privée uniquement, incompatible avec un « contenu de marque ». Retirez la mention ou attendez l'audit.");
        }
        if (tiktok.audited && !o.privacyLevel) throw badRequest("TikTok : choisissez la visibilité de la vidéo (aucune valeur par défaut — exigence TikTok).");
      }
    }
    const statuses = targets.map((t) => plan.find((p) => p.t.id === t.id)?.status ?? t.status);
    const next = aggregateStatus(statuses, "approved");

    const nowDate = new Date(now);
    const [row] = await run<PostRow>(this.db, updateSql(
      "social_posts",
      { status: next, scheduled_at: when, approved_by: caller.name || caller.id, approved_at: nowDate, rejection_reason: null, updated_at: nowDate },
      { id, status: post.status },
    ));
    if (!row) throw conflict("Le post vient de changer de statut : rechargez la page.");
    for (const p of plan) {
      await run(this.db, updateSql(
        "social_post_targets",
        {
          status: p.status, mode: p.mode, provider: p.provider, account_id: p.accountId, attempts: 0, next_attempt_at: null, locked_at: null,
          last_error: null, notice: null, publish_id: null, sent_at: null, updated_at: nowDate,
        },
        { id: p.t.id, status: p.t.status },
      ));
    }
    const auto = plan.filter((p) => p.mode === "auto").map((p) => NETWORK_LABELS[p.t.network]);
    const manual = plan.filter((p) => p.mode === "manual").map((p) => NETWORK_LABELS[p.t.network]);
    await this.audit.record({
      caller,
      collection: "social",
      documentId: `post:${id}`,
      action: "approve",
      changes: { status: [post.status, next], scheduledAt: [iso(post.scheduled_at), when.toISOString()] },
      message: `Post validé : « ${post.title} » — ${immediate ? "publication immédiate" : `programmé le ${when.toISOString()}`}`
        + (auto.length ? ` ; automatique : ${auto.join(", ")}` : "")
        + (manual.length ? ` ; manuel : ${manual.join(", ")}` : ""),
    });
    if (immediate && auto.length) this.onDue();
    return this.getPost(id);
  }

  async cancel(id: string, caller: Caller) {
    const post = await this.postRow(id);
    if (!canTransition("cancel", post.status)) throw conflict("Ce post ne peut plus être annulé.");
    // Conseiller : seulement ses propres posts en attente. Admin : tout post annulable.
    if (!caller.isAdmin && !(post.status === "pending" && post.created_by === caller.id)) {
      throw forbidden("Annulation : réservée à l'administrateur (un conseiller peut retirer son propre post en attente).");
    }
    const targets = await this.targetsOf([id]);
    if (targets.some((t) => t.status === "publishing")) throw conflict("Publication en cours : impossible d'annuler maintenant.");
    const now = new Date(this.now());
    const statuses = targets.map((t) => (t.status === "published" || t.status === "sent_to_inbox" ? t.status : "cancelled"));
    const next = aggregateStatus(statuses, "cancelled");
    const [row] = await run(this.db, updateSql("social_posts", { status: next, updated_at: now }, { id, status: post.status }));
    if (!row) throw conflict("Le post vient de changer de statut : rechargez la page.");
    await run(this.db, updateSql(
      "social_post_targets",
      { status: "cancelled", next_attempt_at: null, updated_at: now },
      { post_id: id, status: ["draft", "pending", "approved", "scheduled", "failed"] },
    ));
    await this.audit.record({ caller, collection: "social", documentId: `post:${id}`, action: "cancel", changes: { status: [post.status, next] }, message: `Post annulé : « ${post.title} »` });
    return this.getPost(id);
  }

  /** Statut du post recalculé depuis ses cibles (après une publication, un échec, un marquage manuel). */
  async refreshPostStatus(postId: string) {
    const post = await this.postRow(postId);
    if (["draft", "pending", "cancelled"].includes(post.status)) return post.status;
    const targets = await this.targetsOf([postId]);
    const next = aggregateStatus(targets.map((t) => t.status), post.status);
    if (next !== post.status) {
      await run(this.db, updateSql("social_posts", { status: next, updated_at: new Date(this.now()) }, { id: postId, status: post.status }));
    }
    return next;
  }

  /* ── Mode manuel ──────────────────────────────────────────────────── */

  private async targetRow(id: string): Promise<TargetRow> {
    const [t] = await run<TargetRow>(this.db, selectSql("social_post_targets", { id }));
    if (!t) throw notFound("social_target_not_found", "Déclinaison introuvable.");
    return t;
  }

  /** POST /v1/social/targets/:id/mark-published { externalUrl } : publié à la main. */
  async markPublished(targetId: string, body: Record<string, unknown> | undefined, caller: Caller) {
    const t = await this.targetRow(targetId);
    const post = await this.postRow(t.post_id);
    if (["draft", "pending", "cancelled"].includes(post.status)) throw conflict("Le post doit d'abord être validé par l'administrateur.");
    const manualReady = t.mode === "manual" && ["approved", "scheduled", "failed"].includes(t.status);
    // « sent_to_inbox » : brouillon TikTok publié depuis l'app, l'utilisateur colle l'URL.
    if (!manualReady && t.status !== "failed" && t.status !== "sent_to_inbox") {
      throw conflict(t.status === "published" ? "Déjà marqué comme publié." : "Publication automatique prévue pour ce réseau : annulez le post avant de publier à la main.");
    }
    const url = checkExternalUrl(body?.externalUrl, t.network);
    if (typeof url !== "string") throw badRequest(url.error);
    const now = new Date(this.now());
    const [row] = await run(this.db, updateSql(
      "social_post_targets",
      { status: "published", external_url: url, published_at: now, last_error: null, next_attempt_at: null, notice: null, updated_at: now },
      { id: t.id, status: t.status },
    ));
    if (!row) throw conflict("La déclinaison vient de changer de statut : rechargez la page.");
    await this.refreshPostStatus(post.id);
    await this.audit.record({
      caller,
      collection: "social",
      documentId: `post:${post.id}`,
      action: "publish",
      changes: { [t.network]: [t.status, "published"] },
      message: `Publié à la main sur ${NETWORK_LABELS[t.network]} : « ${post.title} » (${url.slice(0, 200)})`,
    });
    return this.getPost(post.id);
  }

  /** GET /v1/social/targets/:id/export → { caption, mediaUrls, mediaType, videoUrl, link } (mode manuel : MP4 à télécharger). */
  async exportTarget(targetId: string) {
    const t = await this.targetRow(targetId);
    const post = await this.postRow(t.post_id);
    const [link] = await run<LinkRow>(this.db, selectSql("social_links", { post_id: t.post_id, network: t.network }));
    return {
      network: t.network,
      format: t.format,
      caption: t.caption,
      mediaUrls: post.media ?? [],
      mediaType: mediaTypeOf(post.media),
      videoUrl: mediaTypeOf(post.media) === "video" ? post.media[0] : null,
      link: link ? shortUrl(this.siteUrl, link.code) : null,
    };
  }

  /* ── Liens courts ─────────────────────────────────────────────────── */

  /** Destination d'un lien court (null : code inconnu). Le clic est compté, sauf robot. */
  /**
   * Page du site supprimée (package, destination) : les posts qui y mènent et
   * ne sont pas encore partis sont supprimés (sinon ils publieraient un lien
   * mort) ; les posts déjà publiés restent (ils sont en ligne sur les réseaux)
   * mais leurs liens courts mènent désormais à `fallback` (UTM conservés).
   * `prefix` : chemin de la page ; ses sous-chemins comptent aussi
   * (/voyages/<id> couvre /voyages/<id>/<slug>).
   */
  async retirePage(prefix: string, fallback: string, label: string, caller: Caller | null): Promise<{ deleted: number; redirected: number }> {
    const matches = (url: string | null) => {
      if (!url) return false;
      try {
        const path = decodeURIComponent(new URL(url, this.siteUrl).pathname).replace(/\/+$/, "");
        const want = decodeURIComponent(prefix).replace(/\/+$/, "");
        return path === want || path.startsWith(`${want}/`);
      } catch {
        return false;
      }
    };
    const posts = (await run<PostRow>(this.db, selectSql("social_posts"))).filter((p) => matches(p.link_url));
    let deleted = 0;
    let redirected = 0;
    for (const post of posts) {
      if (post.status === "publishing") continue; // en cours d'envoi : l'équipe tranchera
      if (DELETE_ADMIN_ONLY.includes(post.status as PostStatus)) {
        // Déjà publié : la trace reste, le lien court évite la page supprimée.
        const links = await run<LinkRow>(this.db, selectSql("social_links", { post_id: post.id }));
        for (const link of links) {
          if (!matches(link.target_url)) continue;
          const target = new URL(link.target_url, this.siteUrl);
          const next = new URL(fallback, this.siteUrl);
          next.search = target.search;
          await run(this.db, updateSql("social_links", { target_url: next.toString() }, { code: link.code }));
          redirected++;
        }
        continue;
      }
      await this.db.transaction(async (client) => {
        const [gone] = await run(client, deleteSql("social_posts", { id: post.id, status: post.status }));
        if (!gone) return;
        await run(client, deleteSql("social_post_targets", { post_id: post.id }));
        await run(client, deleteSql("social_links", { post_id: post.id }));
        deleted++;
      });
    }
    if (deleted || redirected) {
      await this.audit.record({
        caller, collection: "social", documentId: `page:${prefix}`, action: "delete",
        message: `${label} supprimé : ${deleted} post(s) non publié(s) supprimé(s), ${redirected} lien(s) court(s) redirigé(s) vers ${fallback}`,
      });
    }
    return { deleted, redirected };
  }

  async resolveGo(code: string, visitor: Visitor): Promise<string | null> {
    if (!SHORT_CODE_PATTERN.test(code)) return null;
    const [link] = await run<LinkRow>(this.db, selectSql("social_links", { code }));
    if (!link) return null;
    const ua = String(visitor.ua || "").slice(0, 500);
    if (!BOT_UA.test(ua) && ua) {
      await run(this.db, insertSql("social_clicks", {
        code,
        at: new Date(this.now()),
        ua_hash: hashVisitor(this.clickKey, "ua", ua),
        ip_hash: hashVisitor(this.clickKey, "ip", String(visitor.ip || "").slice(0, 64)),
        referrer: referrerOrigin(visitor.referrer),
      })).catch((e: Error) => this.logger.warn(`clic non enregistré (${code}) : ${scrub(e.message)}`));
    }
    return link.target_url;
  }

  /* ── Mesure ───────────────────────────────────────────────────────── */

  /**
   * GET /v1/social/stats?from=&to= : période [from, to[ (AAAA-MM-JJ, comme
   * /v1/analytics/summary ; 30 derniers jours par défaut).
   *  - clics : social_clicks (robots exclus) ;
   *  - visites : sessions dont la provenance (premier contact, voir
   *    src/services/acquisition.js) est source = réseau ET campaign = code du
   *    post ; « visitsOther » : autres sessions venues du réseau (bio, partages) ;
   *  - demandes : sessions attribuées avec un événement `lead` (contact, devis ;
   *    newsletter exclue) ; réservations : sessions attribuées avec une demande
   *    de réservation (`payment`, `booking_step` success, `reservation_created`).
   *    La réservation ne garde pas sa provenance : attribution par la session
   *    (même onglet) — un visiteur qui revient plus tard n'est pas attribué.
   *  - métriques plateforme : dernière collecte Meta des posts publiés sur la période.
   */
  async stats(fromRaw?: string, toRaw?: string) {
    const to = toRaw && /^\d{4}-\d{2}-\d{2}$/.test(toRaw) ? new Date(`${toRaw}T00:00:00Z`) : new Date(Math.ceil(this.now() / DAY_MS) * DAY_MS);
    const from = fromRaw && /^\d{4}-\d{2}-\d{2}$/.test(fromRaw) ? new Date(`${fromRaw}T00:00:00Z`) : new Date(to.getTime() - 30 * DAY_MS);
    if (!(from < to) || to.getTime() - from.getTime() > 400 * DAY_MS) throw badRequest("Période invalide (400 jours au plus).");

    const [published, clicks, visits, metrics, daily] = await Promise.all([
      run<TargetRow>(this.db, selectSql("social_post_targets", { status: "published", published_at: { ops: [{ op: ">=", value: from }, { op: "<", value: to }] } })),
      this.db.query<{ post_id: string; network: Network; clicks: number }>(
        `/* social:stats:clicks */ SELECT l.post_id, l.network, count(*)::int AS clicks
         FROM social_clicks c JOIN social_links l ON l.code = c.code
         WHERE c.at >= $1 AND c.at < $2 GROUP BY 1, 2`,
        [from, to],
      ),
      this.db.query<{ network: string; campaign: string; visits: number; leads: number; reservations: number }>(
        `/* social:stats:visits */ WITH
         staff AS (
           SELECT id AS key FROM users WHERE labels && ARRAY['admin','agent','accounting']::text[]
           UNION SELECT lower(email) FROM users WHERE labels && ARRAY['admin','agent','accounting']::text[]
         ),
         ev AS (
           SELECT data->>'sessionId' AS sid, created_at, data->>'event' AS event, data->>'action' AS action,
                  lower(COALESCE(data->>'source', '')) AS source, lower(COALESCE(data->>'campaign', '')) AS campaign
           FROM documents
           WHERE collection = 'events' AND created_at >= $1 AND created_at < $2
             AND COALESCE(data->>'sessionId', '') <> ''
             AND COALESCE(data->>'page', '') NOT LIKE '/dashboard%'
             AND (data->>'userId' IS NULL OR lower(data->>'userId') NOT IN (SELECT key FROM staff))
         ),
         att AS (
           SELECT DISTINCT ON (sid) sid, source, campaign FROM ev
           WHERE source = ANY($3::text[]) ORDER BY sid, created_at
         )
         SELECT att.source AS network, att.campaign, count(DISTINCT att.sid)::int AS visits,
                count(DISTINCT ev.sid) FILTER (WHERE ev.event = 'lead' AND COALESCE(ev.action, '') <> 'newsletter')::int AS leads,
                count(DISTINCT ev.sid) FILTER (WHERE ev.event IN ('payment', 'reservation_created')
                                                OR ev.event = 'booking_step' AND ev.action = 'success')::int AS reservations
         FROM att JOIN ev ON ev.sid = att.sid
         GROUP BY 1, 2`,
        [from, to, [...NETWORKS]],
      ),
      this.db.query<{ target_id: string; post_id: string; network: Network } & Record<MetricKey, number | null>>(
        `/* social:stats:metrics */ SELECT DISTINCT ON (m.target_id) m.target_id, t.post_id, t.network,
                m.impressions, m.reach, m.likes, m.comments, m.shares, m.saves, m.clicks
         FROM social_metrics m JOIN social_post_targets t ON t.id = m.target_id
         WHERE t.published_at >= $1 AND t.published_at < $2
         ORDER BY m.target_id, m.fetched_at DESC`,
        [from, to],
      ),
      this.db.query<{ day: string; network: Network; clicks: number }>(
        `/* social:stats:daily */ SELECT to_char(date_trunc('day', c.at), 'YYYY-MM-DD') AS day, l.network, count(*)::int AS clicks
         FROM social_clicks c JOIN social_links l ON l.code = c.code
         WHERE c.at >= $1 AND c.at < $2 GROUP BY 1, 2 ORDER BY 1`,
        [from, to],
      ),
    ]);
    const publishedIn = published;

    // Posts concernés : publiés sur la période, cliqués, ou dont la campagne a amené des visites.
    const campaigns = visits.rows.map((v) => v.campaign).filter(Boolean);
    const byCampaign = campaigns.length ? await run<PostRow>(this.db, selectSql("social_posts", { campaign: [...new Set(campaigns)] })) : [];
    const ids = new Set<string>([...publishedIn.map((t) => t.post_id), ...clicks.rows.map((c) => c.post_id), ...byCampaign.map((p) => p.id)]);
    const posts = ids.size ? await run<PostRow>(this.db, selectSql("social_posts", { id: [...ids] })) : [];
    const targets = await this.targetsOf([...ids]);
    const campaignToPost = new Map(posts.map((p) => [p.campaign, p.id]));
    const thumbs = await this.videoThumbs(posts.map((p) => p.media?.[0]).filter((u): u is string => !!u));

    type Cell = { posts: number; clicks: number; visits: number; leads: number; reservations: number };
    const zero = (): Cell => ({ posts: 0, clicks: 0, visits: 0, leads: 0, reservations: 0 });
    const net = new Map<Network, Cell & { visitsOther: number; leadsOther: number; reservationsOther: number; metrics: Metrics | null }>(
      NETWORKS.map((n) => [n, { ...zero(), visitsOther: 0, leadsOther: 0, reservationsOther: 0, metrics: null }]),
    );
    const cell = new Map<string, Cell & { metrics: Metrics | null }>(); // `${postId}:${network}`
    const at = (postId: string, network: Network) => {
      const key = `${postId}:${network}`;
      if (!cell.has(key)) cell.set(key, { ...zero(), metrics: null });
      return cell.get(key)!;
    };

    for (const t of publishedIn) {
      net.get(t.network)!.posts++;
      at(t.post_id, t.network).posts++;
    }
    for (const c of clicks.rows) {
      if (!isNetwork(c.network)) continue;
      net.get(c.network)!.clicks += c.clicks;
      at(c.post_id, c.network).clicks += c.clicks;
    }
    for (const v of visits.rows) {
      if (!isNetwork(v.network)) continue;
      const n = net.get(v.network)!;
      const postId = campaignToPost.get(v.campaign);
      if (postId) {
        n.visits += v.visits;
        n.leads += v.leads;
        n.reservations += v.reservations;
        const c = at(postId, v.network);
        c.visits += v.visits;
        c.leads += v.leads;
        c.reservations += v.reservations;
      } else {
        n.visitsOther += v.visits;
        n.leadsOther += v.leads;
        n.reservationsOther += v.reservations;
      }
    }
    for (const m of metrics.rows) {
      if (!isNetwork(m.network)) continue;
      const n = net.get(m.network)!;
      n.metrics = addMetrics(n.metrics, m);
      const c = at(m.post_id, m.network);
      c.metrics = addMetrics(c.metrics, m);
    }

    const postStats = posts.map((p) => {
      const ts = targets.filter((t) => t.post_id === p.id);
      const byNetwork = Object.fromEntries(
        ts.map((t) => {
          const c = cell.get(`${p.id}:${t.network}`) ?? { ...zero(), metrics: null };
          return [t.network, { clicks: c.clicks, visits: c.visits, leads: c.leads, reservations: c.reservations, metrics: c.metrics, status: t.status, externalUrl: t.external_url, publishedAt: iso(t.published_at) }];
        }),
      );
      const sum = (k: keyof Cell) => Object.values(byNetwork).reduce((s, c) => s + ((c as any)[k] as number), 0);
      const publishedAt = ts.map((t) => t.published_at).filter(Boolean).map((d) => new Date(d!).getTime());
      return {
        id: p.id,
        title: p.title,
        status: p.status,
        thumbnail: (p.media?.[0] && isVideoUrl(p.media[0]) ? thumbs.get(p.media[0]) : p.media?.[0]) ?? null,
        campaign: p.campaign,
        publishedAt: publishedAt.length ? new Date(Math.min(...publishedAt)).toISOString() : null,
        networks: ts.map((t) => t.network),
        clicks: sum("clicks"),
        visits: sum("visits"),
        leads: sum("leads"),
        reservations: sum("reservations"),
        byNetwork,
      };
    });
    postStats.sort((a, b) => b.reservations - a.reservations || b.leads - a.leads || b.visits + b.clicks - (a.visits + a.clicks));

    const days: { day: string; clicks: number; byNetwork: Partial<Record<Network, number>> }[] = [];
    for (let d = from.getTime(); d < to.getTime(); d += DAY_MS) days.push({ day: new Date(d).toISOString().slice(0, 10), clicks: 0, byNetwork: {} });
    for (const r of daily.rows) {
      const day = days.find((d) => d.day === r.day);
      if (!day || !isNetwork(r.network)) continue;
      day.clicks += r.clicks;
      day.byNetwork[r.network] = (day.byNetwork[r.network] ?? 0) + r.clicks;
    }

    const networks = NETWORKS.map((network) => ({ network, label: NETWORK_LABELS[network], ...net.get(network)! }));
    const total = (k: keyof Cell) => networks.reduce((s, n) => s + n[k], 0);
    return {
      from: from.toISOString(),
      to: to.toISOString(),
      totals: { posts: total("posts"), clicks: total("clicks"), visits: total("visits"), leads: total("leads"), reservations: total("reservations") },
      networks,
      posts: postStats.slice(0, 50),
      daily: days,
      notes: [
        "Visites, demandes et réservations : attribuées par la session de navigation (provenance utm du lien court). Un visiteur qui revient plus tard sans le lien n'est pas attribué.",
        "Clics : robots et aperçus de liens (Facebook, WhatsApp…) exclus.",
        "Métriques plateforme : dernière collecte (toutes les 6 h, posts publiés depuis moins de 30 jours) — Meta ; TikTok si le scope video.list est accordé (vues, j'aime, commentaires, partages ; vidéos publiques uniquement) ; Postiz selon ce que la plateforme renvoie.",
        "TikTok « Brouillon dans l'app » : comptée comme publiée seulement une fois finalisée dans l'app TikTok.",
      ],
    };
  }
}

type MetricKey = "impressions" | "reach" | "likes" | "comments" | "shares" | "saves" | "clicks";
type Metrics = Record<MetricKey, number | null>;
const METRIC_KEYS: MetricKey[] = ["impressions", "reach", "likes", "comments", "shares", "saves", "clicks"];

function addMetrics(acc: Metrics | null, m: Partial<Record<MetricKey, number | null>>): Metrics {
  const out = acc ? { ...acc } : (Object.fromEntries(METRIC_KEYS.map((k) => [k, null])) as Metrics);
  for (const k of METRIC_KEYS) {
    const v = m[k];
    if (v === null || v === undefined) continue;
    out[k] = (out[k] ?? 0) + Number(v);
  }
  return out;
}

export function mediaTypeOf(media: string[] | null | undefined): "video" | "images" | "none" {
  const list = media ?? [];
  if (!list.length) return "none";
  return list.length === 1 && isVideoUrl(list[0]) ? "video" : "images";
}

function parseDate(raw: string | undefined, name: string): Date | null {
  if (!raw) return null;
  const d = new Date(/^\d{4}-\d{2}-\d{2}$/.test(raw) ? `${raw}T00:00:00Z` : raw);
  if (Number.isNaN(d.getTime())) throw badRequest(`${name} : date invalide.`);
  return d;
}

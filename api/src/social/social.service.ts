import { Inject, Injectable, Logger } from "@nestjs/common";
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
import { GraphError, MetaGraphClient, type MetaApp, type MetaPage } from "./meta.graph";
import {
  AUTO_NETWORKS, CAPTION_LIMITS, DAY_MS, DEFAULT_FORMAT, DEFAULT_GRAPH_VERSION, DEFAULT_TIMEZONE, EXPIRES_SOON_MS, FORMATS,
  MAX_MEDIA, NETWORKS, NETWORK_LABELS, OAUTH_STATE_TTL_MS, SHORT_CODE_PATTERN, BOT_UA,
  aggregateStatus, campaignCode, canTransition, captionWithLink, checkExternalUrl, defaultPlans, deriveSocialKey, hashVisitor,
  isGraphVersion, isMetaAppId, isNetwork, isPostStatus, isValidTimezone, isVideoUrl, mediaIdOf, normalizeLinkUrl, referrerOrigin, sanitizePlan,
  scrub, shortCode, shortUrl, signState, verifyState, withUtm, REELS_MAX_S, REELS_MIN_S,
  type Format, type Network, type Plan, type PostAction, type PostStatus,
} from "./social.core";
import { deleteSql, insertSql, run, selectSql, updateSql, type Queryable } from "./social.sql";

/* ── Lignes en base ───────────────────────────────────────────────────── */

export interface AccountRow {
  id: string;
  network: Network;
  external_id: string;
  name: string;
  avatar: string | null;
  token_enc: string | null;
  token_expires_at: Date | null;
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
  created_at: Date;
  updated_at: Date;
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
const tokenAad = (network: string, externalId: string) => `social_accounts:${network}:${externalId}`;

const PENDING_TTL_MS = 30 * 60_000;
const MAX_TITLE = 160;
const MAX_POSTS_LIST = 500;
const MAX_SCHEDULE_AHEAD_MS = 400 * DAY_MS;
/** Formats acceptés par la publication directe (Instagram : JPEG uniquement). */
const AUTO_MIME: Partial<Record<Network, RegExp>> = {
  instagram: /^image\/jpeg$/,
  facebook: /^image\/(jpeg|png|gif)$/,
};

const iso = (d: Date | null | undefined) => (d ? new Date(d).toISOString() : null);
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

  async settingsView() {
    const map = await this.settingsMap();
    const app = this.metaAppSetting(map);
    const plans = await this.plans(map);
    const accounts = await this.accountRows();
    let secretReadable = true;
    if (app.secretEnc) {
      try {
        decryptSecret(this.cryptoKey, AAD_APP_SECRET, app.secretEnc);
      } catch {
        secretReadable = false;
      }
    }
    return {
      metaAppId: app.appId,
      metaAppSecretSet: !!app.secretEnc,
      metaAppSecretLast4: app.secretEnc ? app.last4 : null,
      /** Secret enregistré mais indéchiffrable (clé du serveur changée) : à ressaisir. */
      metaAppSecretUnreadable: !!app.secretEnc && !secretReadable,
      graphVersion: app.version,
      plans,
      /** Bibliothèque « Musiques » des vidéos (l'équipe doit avoir les droits d'utilisation). */
      music: this.musicOf(map),
      timezone: isValidTimezone(map.get("timezone")) ? (map.get("timezone") as string) : DEFAULT_TIMEZONE,
      redirectUri: this.redirectUri,
      /** Domaine à déclarer dans l'application Meta (« Domaines de l'app »). */
      appDomain: new URL(this.config.apiPublicUrl).hostname,
      networks: NETWORKS.map((network) => {
        const account = accounts.find((a) => a.network === network && a.status === "connected") ?? null;
        return {
          network,
          label: NETWORK_LABELS[network],
          enabled: plans[network].enabled,
          autoAvailable: AUTO_NETWORKS.includes(network),
          mode: account ? "auto" : "manual",
          accountId: account?.id ?? null,
        };
      }),
    };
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
    if (b.metaAppSecret !== undefined) {
      if (b.metaAppSecret === null || b.metaAppSecret === "") {
        if (app.secretEnc) {
          changes.metaAppSecret = [`…${app.last4}`, null];
          app.secretEnc = null;
          app.last4 = null;
          appChanged = true;
        }
      } else {
        const checked = checkSecretValue(b.metaAppSecret);
        if ("error" in checked) throw badRequest(checked.error.replace("Clé", "App Secret"));
        const last4 = checked.value.slice(-4);
        changes.metaAppSecret = [app.last4 ? `…${app.last4}` : null, `…${last4}`];
        app.secretEnc = encryptSecret(this.cryptoKey, AAD_APP_SECRET, checked.value);
        app.last4 = last4;
        appChanged = true;
      }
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
    const expires = a.token_expires_at ? new Date(a.token_expires_at).getTime() : null;
    return {
      id: a.id,
      network: a.network,
      externalId: a.external_id,
      name: a.name,
      username: typeof a.meta?.username === "string" ? a.meta.username : null,
      pageId: typeof a.meta?.pageId === "string" ? a.meta.pageId : null,
      avatar: a.avatar,
      status: a.status,
      expiresAt: iso(a.token_expires_at),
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
    await this.setAccountStatus(id, "disconnected", null, { token_enc: null });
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

  /** GET /v1/social/meta/connect (admin) → URL d'autorisation Facebook. */
  async connectUrl(caller: Caller, requestOrigin?: string | null) {
    const app = await this.metaApp();
    if (!app) throw badRequest("Renseignez d'abord l'App ID et l'App Secret de l'application Meta (Réseaux → Connexions).", "social_meta_not_configured");
    const nonce = randomBytes(18).toString("base64url");
    const exp = this.now() + OAUTH_STATE_TTL_MS;
    const origin = this.dashboardOrigin(requestOrigin);
    // Nonce à usage unique côté serveur, en plus de la signature : un state ne sert qu'une fois.
    await this.putSetting("meta_oauth", { nonce, uid: caller.id, exp }, caller.name || caller.id);
    const state = signState(this.stateKey, { uid: caller.id, nonce, origin, exp });
    return { url: this.graph.authorizeUrl(app, this.redirectUri, state), expiresAt: new Date(exp).toISOString() };
  }

  /**
   * GET /v1/social/meta/callback (redirection de Facebook) → URL du dashboard
   * où renvoyer le navigateur. State refusé s'il est mal signé, expiré, déjà
   * utilisé, ou lancé par un autre compte que la session en cours.
   */
  async handleCallback(q: { code?: string; state?: string; error?: string }, sessionUserId: string | null): Promise<string> {
    const now = this.now();
    const state = verifyState(this.stateKey, q.state, now);
    if (!state) return this.backTo(this.dashboardOrigin(), { meta: "error", reason: "state" });
    const origin = this.dashboardOrigin(state.origin);
    const fail = (reason: string) => this.backTo(origin, { meta: "error", reason });

    const pending = await this.takeSetting("meta_oauth");
    if (!pending || pending.nonce !== state.nonce || pending.uid !== state.uid || !(Number(pending.exp) > now)) return fail("state");
    if (sessionUserId && sessionUserId !== state.uid) return fail("state");
    const user = (await run<UserRow>(this.db, selectSql("users", { id: state.uid })))[0];
    const caller = toCaller(user);
    if (!user || !user.status || !caller?.isAdmin) return fail("state");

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
    const upsert = async (network: Network, externalId: string, name: string, avatar: string | null, meta: Record<string, unknown>) => {
      const now = new Date(this.now());
      const [row] = await run<AccountRow>(this.db, insertSql(
        "social_accounts",
        {
          id: uniqueId(),
          network,
          external_id: externalId,
          name,
          avatar,
          token_enc: encryptSecret(this.cryptoKey, tokenAad(network, externalId), page.accessToken),
          token_expires_at: expiresAt,
          scopes,
          status: "connected",
          last_error: null,
          meta,
          connected_by: by,
          connected_at: now,
          checked_at: now,
          updated_at: now,
        },
        {
          conflict: ["network", "external_id"],
          update: ["name", "avatar", "token_enc", "token_expires_at", "scopes", "status", "last_error", "meta", "connected_by", "connected_at", "checked_at", "updated_at"],
        },
      ));
      // Un compte actif par réseau : les autres sont déconnectés (jeton effacé).
      await run(this.db, updateSql(
        "social_accounts",
        { status: "disconnected", token_enc: null, updated_at: now },
        { network, id: { op: "<>", value: row.id }, status: { op: "<>", value: "disconnected" } },
      ));
      saved.push(row);
    };
    await upsert("facebook", page.id, page.name, page.picture, { tasks: page.tasks });
    if (page.instagram) {
      await upsert("instagram", page.instagram.id, page.instagram.username ? `@${page.instagram.username}` : page.name, page.instagram.picture, {
        pageId: page.id,
        username: page.instagram.username,
      });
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

  private postView(p: PostRow, all: TargetRow[], links: LinkRow[], thumbs: Map<string, string> = new Map()) {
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
        return {
          id: t.id,
          network: t.network,
          accountId: t.account_id,
          mode: t.mode,
          caption: t.caption,
          format: t.format,
          status: t.status,
          attempts: t.attempts,
          nextAttemptAt: iso(t.next_attempt_at),
          externalPostId: t.external_post_id,
          externalUrl: t.external_url,
          publishedAt: iso(t.published_at),
          lastError: t.last_error,
          shortCode: link?.code ?? null,
          shortUrl: link ? shortUrl(this.siteUrl, link.code) : null,
        };
      }),
    };
  }

  async getPost(id: string) {
    const post = await this.postRow(id);
    const [targets, links, thumbs] = await Promise.all([this.targetsOf([id]), this.linksOf([id]), this.videoThumbs(post.media ?? [])]);
    return this.postView(post, targets, links, thumbs);
  }

  /** GET /v1/social/posts?status=&from=&to=&network= (from/to : date ISO, sur scheduled_at). */
  async listPosts(filter: { status?: string; from?: string; to?: string; network?: string }) {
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
    let posts = await run<PostRow>(this.db, selectSql("social_posts", where, { order: "created_at", desc: true, limit: MAX_POSTS_LIST }));
    const ids = posts.map((p) => p.id);
    const [targets, links, thumbs] = await Promise.all([this.targetsOf(ids), this.linksOf(ids), this.videoThumbs(posts.flatMap((p) => p.media ?? []))]);
    if (filter.network) posts = posts.filter((p) => targets.some((t) => t.post_id === p.id && t.network === filter.network));
    return { total: posts.length, posts: posts.map((p) => this.postView(p, targets, links, thumbs)) };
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
    let specs: { network: Network; caption?: string; format?: Format }[];
    if (Array.isArray(b.targets) || Array.isArray(b.networks)) {
      const list: unknown[] = Array.isArray(b.targets) ? b.targets : (b.networks as unknown[]).map((network) => ({ network }));
      specs = [];
      for (const raw of list) {
        const t = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
        if (!isNetwork(t.network)) throw badRequest(`Réseau inconnu : ${String(t.network ?? "").slice(0, 20)}`);
        if (specs.some((s) => s.network === t.network)) throw badRequest(`Réseau en double : ${t.network}`);
        if (t.format !== undefined && !FORMATS.includes(t.format as Format)) throw badRequest("Format : square, portrait, landscape ou vertical.");
        if (t.caption !== undefined && typeof t.caption !== "string") throw badRequest("Légende : texte attendu.");
        specs.push({ network: t.network, caption: t.caption as string | undefined, format: t.format as Format | undefined });
      }
    } else if (current) {
      specs = current.targets.map((t) => ({ network: t.network }));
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

    const targets = specs.map((s) => {
      const before = current?.targets.find((t) => t.network === s.network);
      return {
        network: s.network,
        caption: s.caption ?? common ?? before?.caption ?? "",
        format: s.format ?? before?.format ?? DEFAULT_FORMAT[s.network],
      };
    });
    return { title, scheduledAt, linkUrl, media, targets };
  }

  /** Légende finale (avec lien court), dans la limite du réseau. */
  private finalCaption(caption: string, network: Network, code: string | null): string {
    const text = captionWithLink(caption, network, code ? shortUrl(this.siteUrl, code) : null);
    if (text.length > CAPTION_LIMITS[network]) {
      throw badRequest(`${NETWORK_LABELS[network]} : légende trop longue (${text.length} / ${CAPTION_LIMITS[network]} caractères, lien compris).`);
    }
    return text;
  }

  /** Mode d'une cible : automatique si un compte du réseau est connecté. */
  private modeFor(network: Network, accounts: AccountRow[]): { mode: "auto" | "manual"; accountId: string | null } {
    if (!AUTO_NETWORKS.includes(network)) return { mode: "manual", accountId: null };
    const a = accounts.find((x) => x.network === network && x.status === "connected" && !!x.token_enc);
    return a ? { mode: "auto", accountId: a.id } : { mode: "manual", accountId: null };
  }

  private async insertTarget(q: Queryable, postId: string, campaign: string, linkUrl: string | null, t: { network: Network; caption: string; format: Format }, status: PostStatus, accounts: AccountRow[]) {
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
    const { mode, accountId } = this.modeFor(t.network, accounts);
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

  async createPost(body: Record<string, unknown> | undefined, caller: Caller) {
    const input = await this.parseInput(body);
    const accounts = await this.accountRows();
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
          source: "manual",
          link_url: input.linkUrl,
          media: input.media,
          campaign,
          created_at: now,
          updated_at: now,
        }));
        for (const t of input.targets) await this.insertTarget(client, postId, campaign, input.linkUrl, t, "draft", accounts);
        return postId;
      }),
    );
    await this.audit.record({
      caller,
      collection: "social",
      documentId: `post:${id}`,
      action: "create",
      message: `Post créé : « ${input.title} » (${input.targets.map((t) => NETWORK_LABELS[t.network]).join(", ")})`,
    });
    return this.getPost(id);
  }

  async updatePost(id: string, body: Record<string, unknown> | undefined, caller: Caller) {
    const post = await this.postRow(id);
    if (!canTransition("edit", post.status)) throw conflict("Seuls les brouillons et les posts en attente se modifient.");
    const targets = await this.targetsOf([id]);
    const input = await this.parseInput(body, { post, targets });
    const accounts = await this.accountRows();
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
            await this.insertTarget(client, id, post.campaign, input.linkUrl, t, post.status, accounts);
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
            { caption: this.finalCaption(t.caption, t.network, link?.code ?? null), format: t.format, updated_at: now },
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
    if (!canTransition("delete", post.status)) throw conflict("Seuls les brouillons se suppriment (annulez un post validé).");
    await this.db.transaction(async (client) => {
      const [deleted] = await run(client, deleteSql("social_posts", { id, status: "draft" }));
      if (!deleted) throw conflict("Le post vient de changer de statut : rechargez la page.");
      // Cascade en base ; explicite pour la lisibilité (et la base des tests).
      await run(client, deleteSql("social_post_targets", { post_id: id }));
      await run(client, deleteSql("social_links", { post_id: id }));
    });
    await this.audit.record({ caller, collection: "social", documentId: `post:${id}`, action: "delete", message: `Brouillon supprimé : « ${post.title} »` });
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
    return this.move(post, "submit", { status: "pending", rejection_reason: null }, "pending", caller, `Post soumis pour validation : « ${post.title} »`);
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
    const accounts = await this.accountRows();
    const now = this.now();
    const when = post.scheduled_at && new Date(post.scheduled_at).getTime() > now ? new Date(post.scheduled_at) : new Date(now);
    const immediate = when.getTime() <= now;

    const plan = targets
      .filter((t) => (post.status === "failed" ? t.status === "failed" : !["published", "cancelled"].includes(t.status)))
      .map((t) => {
        const { mode, accountId } = this.modeFor(t.network, accounts);
        return { t, mode, accountId, status: (mode === "auto" ? "scheduled" : "approved") as PostStatus };
      });
    if (!plan.length) throw conflict("Aucune déclinaison à valider.");
    for (const p of plan) {
      if (p.mode === "auto" && p.t.network === "instagram" && !(post.media ?? []).length) throw badRequest("Instagram : au moins une image (ou une vidéo) est obligatoire.");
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
        { status: p.status, mode: p.mode, account_id: p.accountId, attempts: 0, next_attempt_at: null, locked_at: null, last_error: null, updated_at: nowDate },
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
    const statuses = targets.map((t) => (t.status === "published" ? "published" : "cancelled"));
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
    if (!manualReady && t.status !== "failed") {
      throw conflict(t.status === "published" ? "Déjà marqué comme publié." : "Publication automatique prévue pour ce réseau : annulez le post avant de publier à la main.");
    }
    const url = checkExternalUrl(body?.externalUrl, t.network);
    if (typeof url !== "string") throw badRequest(url.error);
    const now = new Date(this.now());
    const [row] = await run(this.db, updateSql(
      "social_post_targets",
      { status: "published", external_url: url, published_at: now, last_error: null, next_attempt_at: null, updated_at: now },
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
        "Métriques plateforme : dernière collecte Meta (toutes les 6 h, posts publiés depuis moins de 30 jours).",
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

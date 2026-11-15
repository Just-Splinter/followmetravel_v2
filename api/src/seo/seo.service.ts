import { Inject, Injectable, Logger } from "@nestjs/common";
import { randomBytes } from "node:crypto";
import { AgencyService } from "../agency/agency";
import { AuditService } from "../audit/audit.service";
import { DocumentsService, toDocument } from "../collections/documents.service";
import type { Caller } from "../collections/policies";
import { badRequest, notFound } from "../common/errors";
import { CONFIG, type Config } from "../config";
import { DbService } from "../db/db.service";
import { FinanceService } from "../finance/finance.service";
import {
  Check, Departure, FIELD_NAMES, FieldName, OverrideRow, PartialFields, SeoFields, SeoModel, SeoPage,
  buildModel, compactFields, isEmptyValue, pageChecks, sameValue, sanitizeFields,
} from "./seo.core";
import { Snapshot, renderSitemap, renderSnapshot } from "./seo.render";
import { SEO_VARIABLES, VarName, token, unknownVariables } from "./seo.vars";

/** Durée du cache mémoire du catalogue SEO (invalidé à chaque écriture SEO). */
export const SEO_CACHE_MS = 5 * 60_000;
export const INDEXNOW_URL = "https://api.indexnow.org/indexnow";
const INDEXNOW_TIMEOUT_MS = 5_000;
const MAX_PINGS = 20;

export interface PublicSeoPage {
  key: string;
  type: SeoPage["type"];
  path: string;
  entityId: string | null;
  label: string;
  image: string;
  lastmod: string | null;
  /** Champs publiés : variables ({prix}, {dates}…) résolues avec le catalogue du jour. */
  fields: SeoFields;
  fullTitle: string;
  /** Champs personnalisés par l'équipe et publiés (ex. intro d'une fiche voyage affichée seulement si personnalisée). */
  custom: FieldName[];
}

/** Variable disponible sur une page, avec sa valeur du jour (null = sans valeur, phrase retirée). */
export interface SeoVariableView {
  name: VarName;
  token: string;
  label: string;
  value: string | null;
}

export interface AdminSeoPage {
  key: string;
  type: SeoPage["type"];
  path: string;
  entityId: string | null;
  label: string;
  image: string;
  /** Champs bruts (avec variables) : ce que l'équipe édite. */
  defaults: SeoFields;
  override: PartialFields | null;
  effective: SeoFields;
  /** Champs publiés (variables résolues) : aperçu Google. */
  rendered: SeoFields;
  fullTitle: string;
  variables: SeoVariableView[];
  checks: Check[];
  updatedAt: string | null;
  updatedBy: string | null;
}

export interface IndexNowPing {
  at: string;
  urls: string[];
  /** Code HTTP d'IndexNow (200/202 = reçu), ou « timeout » / « erreur réseau ». */
  status: string;
  ok: boolean;
}

/** Variables d'une page (dans l'ordre de la documentation) et leurs valeurs du jour. */
export function variablesView(page: SeoPage): SeoVariableView[] {
  return (Object.keys(page.vars.values) as VarName[]).map((name) => ({
    name,
    token: token(name),
    label: SEO_VARIABLES[name].label,
    value: page.vars.values[name] ?? null,
  }));
}

/**
 * SEO dynamique du site public : pages indexables calculées depuis le
 * catalogue (DocumentsService, FinanceService, AgencyService — jamais par
 * HTTP), surcharges de l'équipe (table seo_overrides), rendu pour les robots
 * (snapshot, sitemap) et notification IndexNow.
 */
@Injectable()
export class SeoService {
  private readonly logger = new Logger(SeoService.name);
  private cache: { at: number; model: Promise<SeoModel> } | null = null;
  private indexNowKeyValue: string | null = null;
  /** Dernier envoi IndexNow lancé (attendu par les tests). */
  lastPing: Promise<IndexNowPing | null> = Promise.resolve(null);
  /** Remplacés dans les tests. */
  fetchImpl: typeof fetch = (input, init) => fetch(input, init);
  today = () => new Date().toISOString().slice(0, 10);

  constructor(
    private readonly db: DbService,
    private readonly docs: DocumentsService,
    private readonly finance: FinanceService,
    private readonly agency: AgencyService,
    private readonly audit: AuditService,
    @Inject(CONFIG) private readonly config: Config,
  ) {}

  get siteUrl() {
    return this.config.seo.siteUrl;
  }

  /* ── Catalogue (cache mémoire) ───────────────────────────────────── */

  invalidate() {
    this.cache = null;
  }

  model(): Promise<SeoModel> {
    if (this.cache && Date.now() - this.cache.at < SEO_CACHE_MS) return this.cache.model;
    const model = this.load();
    this.cache = { at: Date.now(), model };
    model.catch(() => {
      if (this.cache?.model === model) this.cache = null; // pas d'erreur en cache
    });
    return model;
  }

  private async load(): Promise<SeoModel> {
    const [products, destinations, departures, agency, overrides] = await Promise.all([
      this.docs.allRows("products"),
      this.docs.allRows("destinations"),
      this.finance.upcomingDepartures(365, 2000),
      this.agency.get(),
      this.overrides(),
    ]);
    return buildModel({
      products: products.map(toDocument),
      destinations: destinations.map(toDocument),
      departures: departures.map(
        (d): Departure => ({
          packageId: d.packageId, title: d.title, start: d.start, end: d.end, price: d.price, closed: d.closed, remaining: d.remaining, guaranteed: d.guaranteed,
        }),
      ),
      agency: agency as unknown as Record<string, any>,
      overrides,
      today: this.today(),
    });
  }

  private async overrides(): Promise<Map<string, OverrideRow>> {
    const { rows } = await this.db.query<{ key: string; fields: PartialFields; updated_at: Date; updated_by: string | null }>(
      "SELECT key, fields, updated_at, updated_by FROM seo_overrides",
    );
    return new Map(rows.map((r) => [r.key, { fields: r.fields || {}, updatedAt: r.updated_at.toISOString(), updatedBy: r.updated_by }]));
  }

  /* ── Lecture publique ─────────────────────────────────────────────── */

  /** Pages gérées, avec leurs champs effectifs (noindex reflète « Bientôt en ligne »). */
  async publicPages(): Promise<PublicSeoPage[]> {
    const model = await this.model();
    return model.pages.map((p) => ({
      key: p.key,
      type: p.type,
      path: p.path,
      entityId: p.entityId,
      label: p.label,
      image: p.image,
      lastmod: p.lastmod,
      fields: p.rendered,
      fullTitle: p.fullTitle,
      custom: p.custom,
    }));
  }

  async snapshot(path: unknown): Promise<Snapshot> {
    if (typeof path !== "string" || !path.startsWith("/") || path.length > 400) throw badRequest("path : chemin absolu attendu (ex. /voyages/<id>/<slug>).");
    return renderSnapshot(await this.model(), path, this.siteUrl);
  }

  async sitemap(): Promise<string> {
    return renderSitemap(await this.model(), this.siteUrl);
  }

  /** Contenu du fichier de clé IndexNow (/<clé>.txt), ou null si ce n'est pas la clé. */
  async indexNowKeyFile(file: string): Promise<string | null> {
    const m = /^([a-f0-9]{32})(?:\.txt)?$/.exec(String(file || ""));
    if (!m) return null;
    const key = await this.storedIndexNowKey();
    return key && key === m[1] ? key : null;
  }

  /* ── Équipe ───────────────────────────────────────────────────────── */

  adminView(page: SeoPage, model: SeoModel): AdminSeoPage {
    return {
      key: page.key,
      type: page.type,
      path: page.path,
      entityId: page.entityId,
      label: page.label,
      image: page.image,
      defaults: page.defaults,
      override: page.override,
      effective: page.effective,
      rendered: page.rendered,
      fullTitle: page.fullTitle,
      variables: variablesView(page),
      checks: pageChecks(page, model.pages, model.year, model.comingSoon),
      updatedAt: page.updatedAt,
      updatedBy: page.updatedBy,
    };
  }

  async adminPages(): Promise<AdminSeoPage[]> {
    const model = await this.model();
    return model.pages.map((p) => this.adminView(p, model));
  }

  async adminPage(key: string): Promise<AdminSeoPage> {
    const model = await this.model();
    const page = model.byKey.get(key);
    if (!page) throw notFound("seo_page_not_found", `Page SEO inconnue : ${key}`);
    return this.adminView(page, model);
  }

  /**
   * Enregistre une surcharge (PUT, ou proposition acceptée) : les champs
   * envoyés remplacent ceux de la surcharge ; un champ vide ou égal à la
   * valeur par défaut est retiré (la page continue de suivre le catalogue).
   */
  async saveOverride(key: string, input: unknown, caller: Caller | null, action = "update"): Promise<AdminSeoPage> {
    const patch = sanitizeFields(input);
    if (!Object.keys(patch).length) throw badRequest("Aucun champ SEO à enregistrer.");
    const model = await this.model();
    const page = model.byKey.get(key);
    if (!page) throw notFound("seo_page_not_found", `Page SEO inconnue : ${key}`);
    const unknown = unknownVariables(patch, page.vars.values);
    if (unknown.length) {
      throw badRequest(`Variable inconnue sur cette page : ${unknown.map(token).join(", ")}. Disponibles : ${Object.keys(page.vars.values).map(token).join(", ")}.`);
    }

    const current: PartialFields = page.override || {};
    const next: Record<string, unknown> = { ...current };
    for (const name of FIELD_NAMES) {
      if (!(name in patch)) continue;
      const value = patch[name];
      if (isEmptyValue(value) || sameValue(value, page.defaults[name])) delete next[name];
      else next[name] = value;
    }
    const fields = compactFields(next as PartialFields);
    const changed = FIELD_NAMES.filter((n) => !sameValue(current[n], fields[n]));
    if (Object.keys(fields).length) {
      await this.db.query(
        `INSERT INTO seo_overrides (key, fields, updated_at, updated_by) VALUES ($1, $2::jsonb, now(), $3)
         ON CONFLICT (key) DO UPDATE SET fields = EXCLUDED.fields, updated_at = now(), updated_by = EXCLUDED.updated_by`,
        [key, JSON.stringify(fields), caller?.name ?? null],
      );
    } else {
      await this.db.query("DELETE FROM seo_overrides WHERE key = $1", [key]);
    }
    this.invalidate();
    const view = await this.adminPage(key);
    if (changed.length || action !== "update") {
      // Journal : les noms des champs modifiés et le titre, jamais les contenus.
      await this.audit.record({ caller, collection: "seo", documentId: key, action, changes: { fields: changed }, message: view.fullTitle });
    }
    if (changed.length) this.notifyIndexNow([view.path]);
    return view;
  }

  /** Retour aux valeurs par défaut. */
  async deleteOverride(key: string, caller: Caller | null): Promise<AdminSeoPage> {
    const model = await this.model();
    const page = model.byKey.get(key);
    if (!page) throw notFound("seo_page_not_found", `Page SEO inconnue : ${key}`);
    const { rowCount } = await this.db.query("DELETE FROM seo_overrides WHERE key = $1", [key]);
    this.invalidate();
    const view = await this.adminPage(key);
    if (rowCount) {
      await this.audit.record({
        caller, collection: "seo", documentId: key, action: "delete",
        changes: { fields: Object.keys(page.override || {}) }, message: view.fullTitle,
      });
      this.notifyIndexNow([view.path]);
    }
    return view;
  }

  /**
   * Page supprimée du catalogue (package, destination) : sa surcharge SEO et
   * les propositions de l'agent encore en attente disparaissent ; IndexNow
   * prévient les moteurs (l'URL répond désormais 404).
   */
  async forgetPage(key: string, path: string | null, caller: Caller | null): Promise<{ override: boolean; proposals: number }> {
    const o = await this.db.query("DELETE FROM seo_overrides WHERE key = $1", [key]);
    const p = await this.db.query("DELETE FROM seo_proposals WHERE key = $1 AND status = 'pending'", [key]);
    this.invalidate();
    const out = { override: !!o.rowCount, proposals: p.rowCount ?? 0 };
    if (out.override || out.proposals) {
      await this.audit.record({
        caller, collection: "seo", documentId: key, action: "delete",
        message: `Page supprimée du catalogue : ${out.override ? "réglages SEO effacés" : "aucun réglage SEO"}, ${out.proposals} proposition(s) en attente retirée(s)`,
      });
    }
    if (path) this.notifyIndexNow([path]);
    return out;
  }

  /**
   * Réglages SEO et propositions en attente de packages / destinations qui
   * n'existent plus (supprimés avant le nettoyage automatique) : retirés.
   * Lancé au démarrage de l'API ; renvoie les clés nettoyées.
   */
  async sweepOrphans(): Promise<string[]> {
    const { rows } = await this.db.query<{ key: string }>(
      `SELECT key FROM seo_overrides UNION SELECT key FROM seo_proposals WHERE status = 'pending'`,
    );
    const byCollection: Record<string, string[]> = { products: [], destinations: [] };
    for (const { key } of rows) {
      const m = /^(package|destination):(.+)$/.exec(key);
      if (m) byCollection[m[1] === "package" ? "products" : "destinations"].push(m[2]);
    }
    const gone: string[] = [];
    for (const [collection, ids] of Object.entries(byCollection)) {
      if (!ids.length) continue;
      const found = await this.db.query<{ id: string }>("SELECT id FROM documents WHERE collection = $1 AND id = ANY($2)", [collection, ids]);
      const alive = new Set(found.rows.map((r) => r.id));
      for (const id of ids) if (!alive.has(id)) gone.push(`${collection === "products" ? "package" : "destination"}:${id}`);
    }
    for (const key of gone) {
      await this.db.query("DELETE FROM seo_overrides WHERE key = $1", [key]);
      await this.db.query("DELETE FROM seo_proposals WHERE key = $1 AND status = 'pending'", [key]);
    }
    if (gone.length) {
      this.invalidate();
      this.logger.log(`SEO : ${gone.length} page(s) supprimée(s) du catalogue nettoyée(s) (${gone.join(", ")})`);
    }
    return gone;
  }

  /* ── Indexation (IndexNow) ────────────────────────────────────────── */

  private async storedIndexNowKey(): Promise<string | null> {
    if (this.indexNowKeyValue) return this.indexNowKeyValue;
    const { rows } = await this.db.query<{ value: { key?: string } }>("SELECT value FROM seo_settings WHERE name = 'indexnow_key'");
    const key = rows[0]?.value?.key;
    if (key) this.indexNowKeyValue = key;
    return key || null;
  }

  /** Clé IndexNow, générée au premier besoin (publique par conception : servie à /<clé>.txt). */
  async indexNowKey(): Promise<string> {
    const existing = await this.storedIndexNowKey();
    if (existing) return existing;
    await this.db.query(
      "INSERT INTO seo_settings (name, value) VALUES ('indexnow_key', $1::jsonb) ON CONFLICT (name) DO NOTHING",
      [JSON.stringify({ key: randomBytes(16).toString("hex") })],
    );
    this.indexNowKeyValue = null;
    const key = await this.storedIndexNowKey();
    if (!key) throw new Error("clé IndexNow introuvable après création");
    return key;
  }

  private indexNowEnabled() {
    if (!this.config.seo.indexNow) return false;
    try {
      const host = new URL(this.siteUrl).hostname;
      return host !== "localhost" && host !== "127.0.0.1";
    } catch {
      return false;
    }
  }

  /** Lance l'envoi sans l'attendre : une panne d'IndexNow ne bloque jamais l'enregistrement. */
  notifyIndexNow(paths: string[]) {
    this.lastPing = this.pingIndexNow(paths).catch((e) => {
      this.logger.warn(`IndexNow : ${(e as Error).message}`);
      return null;
    });
  }

  async pingIndexNow(paths: string[]): Promise<IndexNowPing | null> {
    if (!this.indexNowEnabled() || !paths.length) return null;
    const model = await this.model();
    if (model.comingSoon) return null; // site en attente : rien à faire indexer
    const key = await this.indexNowKey();
    const site = new URL(this.siteUrl);
    const urls = [...new Set(paths)].map((p) => `${this.siteUrl}${p}`);
    let status: string;
    let ok = false;
    try {
      const res = await this.fetchImpl(INDEXNOW_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json; charset=utf-8" },
        body: JSON.stringify({ host: site.host, key, keyLocation: `${this.siteUrl}/${key}.txt`, urlList: urls }),
        signal: AbortSignal.timeout(INDEXNOW_TIMEOUT_MS),
      });
      status = String(res.status);
      ok = res.status === 200 || res.status === 202;
    } catch (e) {
      const name = (e as Error)?.name;
      status = name === "TimeoutError" || name === "AbortError" ? "timeout" : "erreur réseau";
    }
    const ping: IndexNowPing = { at: new Date().toISOString(), urls, status, ok };
    await this.db.query(
      `INSERT INTO seo_settings (name, value) VALUES ('indexnow_pings', $1::jsonb)
       ON CONFLICT (name) DO UPDATE SET updated_at = now(), value = (
         SELECT coalesce(jsonb_agg(e ORDER BY i), '[]'::jsonb)
         FROM jsonb_array_elements($1::jsonb || seo_settings.value) WITH ORDINALITY AS t(e, i)
         WHERE i <= ${MAX_PINGS}
       )`,
      [JSON.stringify([ping])],
    );
    return ping;
  }

  async indexing() {
    const enabled = this.indexNowEnabled();
    const key = enabled ? await this.indexNowKey() : await this.storedIndexNowKey();
    const { rows } = await this.db.query<{ value: IndexNowPing[] }>("SELECT value FROM seo_settings WHERE name = 'indexnow_pings'");
    return {
      siteUrl: this.siteUrl,
      sitemapUrl: `${this.siteUrl}/sitemap.xml`,
      indexNow: {
        enabled,
        keyUrl: key ? `${this.siteUrl}/${key}.txt` : null,
        lastPings: Array.isArray(rows[0]?.value) ? rows[0].value : [],
      },
      searchConsole: { connected: false },
    };
  }
}

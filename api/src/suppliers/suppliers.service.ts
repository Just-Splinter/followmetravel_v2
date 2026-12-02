import { Inject, Injectable, Logger } from "@nestjs/common";
import { AuditService } from "../audit/audit.service";
import type { Caller } from "../collections/policies";
import { badRequest, notFound } from "../common/errors";
import { uniqueId } from "../common/ids";
import { CONFIG, type Config } from "../config";
import { DbService } from "../db/db.service";
import { decryptSecret, deriveEncryptionKey, encryptSecret } from "../secrets/secrets.crypto";
import type { ConnectorContext, SupplierConnector } from "./connectors/connector";
import { CONNECTORS, connectorIds } from "./connectors/registry";
import {
  emptyTable, isMappingEntity, mapHotelOffers, validInternalValue, validateFx, validateHotelSearch, validateMarkup, validateSupplier,
  type FxRate, type MarkupRule, type MappingTable, type UnmappedCode,
} from "./suppliers.core";
import { BOARDS, BOOKING_STATUSES, ROOM_TYPES, type HotelOffer, type MappingEntity } from "./suppliers.model";

const SEARCH_TIMEOUT_MS = 20_000;

interface SupplierRow {
  id: string;
  name: string;
  kind: string;
  connector: string;
  environment: "test" | "live";
  enabled: boolean;
  priority: number;
  currency: string;
  settings: Record<string, string>;
  credentials_enc: string | null;
  credentials_last4: string | null;
  last_test_at: Date | null;
  last_test_ok: boolean | null;
  last_test_message: string | null;
  updated_at: Date;
}

const iso = (d: Date | string | null | undefined) => (d ? new Date(d).toISOString() : null);

/** Suggestion de mapping d'après le code du fournisseur (l'équipe la valide toujours). */
export function suggestMapping(entity: MappingEntity, code: string, label: string, country?: string): string | null {
  const c = `${code} ${label}`.toUpperCase();
  if (entity === "room") {
    const rules: [RegExp, string][] = [
      [/\b(SGL|SINGLE|INDIVIDUEL)/, "single"], [/\b(TWN|TWIN)/, "twin"], [/\b(TPL|TRP|TRIPLE)/, "triple"], [/\b(QUA|QDR|QUAD)/, "quadruple"],
      [/\b(FAM|FAMILY|FAMILIALE)/, "family"], [/\b(SU|JS|SUITE)\b|SUITE/, "suite"], [/\b(STU|STUDIO)/, "studio"], [/\b(APT|APARTMENT|APPARTEMENT)/, "apartment"],
      [/\b(DBL|DOUBLE)/, "double"],
    ];
    return rules.find(([re]) => re.test(c))?.[1] ?? null;
  }
  if (entity === "board") {
    const rules: [RegExp, string][] = [
      [/\b(AI|ALL INCLUSIVE|TOUT COMPRIS)/, "all_inclusive"], [/\b(FB|FULL BOARD|PENSION COMPL)/, "full_board"], [/\b(HB|HALF BOARD|DEMI)/, "half_board"],
      [/\b(BB|B&B|BREAKFAST|PETIT)/, "breakfast"], [/\b(RO|ROOM ONLY|LOGEMENT SEUL|SA)\b/, "room_only"],
    ];
    return rules.find(([re]) => re.test(c))?.[1] ?? null;
  }
  if (entity === "status") {
    if (/^(OK|CONF|CONFIRMED|AVAILABLE|AV)$/.test(code.toUpperCase())) return "confirmed";
    if (/^(RQ|REQ|ON_REQUEST|ONREQUEST)$/.test(code.toUpperCase())) return "on_request";
    if (/^(XX|CX|CANCELLED|CANCELED)$/.test(code.toUpperCase())) return "cancelled";
    return null;
  }
  if (entity === "destination") return country && /^[A-Z]{2}$/.test(country) ? `${country}${label ? `:${label.slice(0, 60)}` : ""}` : null;
  if (entity === "hotel") return "supplier";
  return null;
}

@Injectable()
export class SuppliersService {
  private readonly logger = new Logger("Suppliers");
  private readonly key: Buffer;

  constructor(
    private readonly db: DbService,
    private readonly audit: AuditService,
    @Inject(CONFIG) config: Config,
  ) {
    this.key = deriveEncryptionKey(config.secrets?.encryptionKey ?? "", config.cookie.secret);
  }

  /* ── Fournisseurs ──────────────────────────────────────────────────── */

  private view(r: SupplierRow) {
    const connector = CONNECTORS[r.connector];
    return {
      id: r.id,
      name: r.name,
      kind: r.kind,
      connector: r.connector,
      connectorLabel: connector?.label ?? `${r.connector} (connecteur absent)`,
      environment: r.environment,
      enabled: r.enabled,
      priority: r.priority,
      currency: r.currency,
      settings: r.settings,
      credentials: r.credentials_enc ? { set: true, last4: r.credentials_last4 } : { set: false, last4: null },
      lastTest: r.last_test_at ? { at: iso(r.last_test_at), ok: r.last_test_ok, message: r.last_test_message } : null,
      updatedAt: iso(r.updated_at),
    };
  }

  private async row(id: string): Promise<SupplierRow> {
    const { rows } = await this.db.query<SupplierRow>("SELECT * FROM suppliers WHERE id = $1", [String(id).toLowerCase().slice(0, 40)]);
    if (!rows[0]) throw notFound("supplier_not_found", "Fournisseur introuvable.");
    return rows[0];
  }

  async list() {
    const { rows } = await this.db.query<SupplierRow>("SELECT * FROM suppliers ORDER BY priority, name");
    const { rows: pending } = await this.db.query<{ supplier_id: string; n: string }>(
      "SELECT supplier_id, count(*) AS n FROM supplier_mappings WHERE status = 'pending' GROUP BY supplier_id",
    );
    const counts = new Map(pending.map((p) => [p.supplier_id, Number(p.n)]));
    return {
      suppliers: rows.map((r) => ({ ...this.view(r), pendingMappings: counts.get(r.id) ?? 0 })),
      connectors: Object.values(CONNECTORS).map((c) => ({ id: c.id, label: c.label, kinds: c.kinds, credentialFields: c.credentialFields, settingFields: c.settingFields })),
    };
  }

  async save(id: string, body: Record<string, unknown>, caller: Caller) {
    const checked = validateSupplier(id, body, connectorIds());
    if ("error" in checked) throw badRequest(checked.error);
    const s = checked.value;
    const connector = CONNECTORS[s.connector];
    if (!connector.kinds.includes(s.kind)) throw badRequest(`Le connecteur « ${connector.label} » ne propose pas ce type de produit.`);
    if (s.connector === "demo" && s.environment === "live") throw badRequest("Le fournisseur de démonstration ne peut pas passer en « live ».");
    const { rows } = await this.db.query<SupplierRow>(
      `INSERT INTO suppliers (id, name, kind, connector, environment, enabled, priority, currency, settings)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb)
       ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, kind = EXCLUDED.kind, connector = EXCLUDED.connector,
         environment = EXCLUDED.environment, enabled = EXCLUDED.enabled, priority = EXCLUDED.priority,
         currency = EXCLUDED.currency, settings = EXCLUDED.settings, updated_at = now()
       RETURNING *`,
      [s.id, s.name, s.kind, s.connector, s.environment, s.enabled, s.priority, s.currency, JSON.stringify(s.settings)],
    );
    await this.audit.record({ caller, collection: "suppliers", documentId: s.id, action: "update", changes: s, message: `Fournisseur ${s.name} enregistré (${s.enabled ? "actif" : "inactif"}, ${s.environment})` });
    return { supplier: this.view(rows[0]) };
  }

  async remove(id: string, caller: Caller) {
    const r = await this.row(id);
    await this.db.query("DELETE FROM suppliers WHERE id = $1", [r.id]);
    await this.audit.record({ caller, collection: "suppliers", documentId: r.id, action: "delete", message: `Fournisseur ${r.name} supprimé, avec son mapping et ses règles` });
    return { deleted: r.id };
  }

  /** Accès : un objet { champ: valeur } chiffré d'un bloc ; seuls les 4 derniers caractères sont relus. */
  async setCredentials(id: string, body: Record<string, unknown>, caller: Caller) {
    const r = await this.row(id);
    const connector = CONNECTORS[r.connector];
    const fields = (body?.credentials && typeof body.credentials === "object" ? body.credentials : {}) as Record<string, unknown>;
    const out: Record<string, string> = {};
    for (const f of connector?.credentialFields ?? []) {
      const v = typeof fields[f.key] === "string" ? (fields[f.key] as string).trim() : "";
      if (!v) throw badRequest(`${f.label} : obligatoire.`);
      if (v.length > 2000 || /[\r\n]/.test(v)) throw badRequest(`${f.label} : valeur invalide.`);
      out[f.key] = v;
    }
    if (!Object.keys(out).length) throw badRequest("Ce connecteur ne demande aucun accès.");
    const last = Object.values(out).at(-1) ?? "";
    await this.db.query("UPDATE suppliers SET credentials_enc = $2, credentials_last4 = $3, updated_at = now() WHERE id = $1", [
      r.id, encryptSecret(this.key, `supplier:${r.id}`, JSON.stringify(out)), last.slice(-4),
    ]);
    await this.audit.record({ caller, collection: "suppliers", documentId: r.id, action: "update", message: `Accès du fournisseur ${r.name} remplacés` });
    return { supplier: this.view(await this.row(r.id)) };
  }

  private context(r: SupplierRow, signal: AbortSignal): ConnectorContext {
    let credentials: Record<string, string> = {};
    if (r.credentials_enc) {
      try {
        credentials = JSON.parse(decryptSecret(this.key, `supplier:${r.id}`, r.credentials_enc));
      } catch {
        throw badRequest("Accès illisibles (clé de chiffrement changée ?) : ressaisissez-les.");
      }
    }
    return { environment: r.environment, settings: r.settings ?? {}, credentials, signal };
  }

  private async log(supplierId: string, operation: string, ok: boolean, started: number, summary: string, by: string | null) {
    await this.db
      .query("INSERT INTO supplier_logs (supplier_id, operation, ok, duration_ms, summary, created_by) VALUES ($1, $2, $3, $4, $5, $6)", [
        supplierId, operation, ok, Date.now() - started, summary.slice(0, 500), by,
      ])
      .catch((e: Error) => this.logger.warn(`journal fournisseur : ${e.message}`));
  }

  async test(id: string, caller: Caller) {
    const r = await this.row(id);
    const connector = CONNECTORS[r.connector];
    const started = Date.now();
    let result: { ok: boolean; message: string };
    if (!connector) result = { ok: false, message: "Connecteur absent de cette version de l'API." };
    else {
      try {
        result = await connector.testConnection(this.context(r, AbortSignal.timeout(SEARCH_TIMEOUT_MS)));
      } catch (e) {
        result = { ok: false, message: (e as Error).message.slice(0, 300) };
      }
    }
    await this.db.query("UPDATE suppliers SET last_test_at = now(), last_test_ok = $2, last_test_message = $3 WHERE id = $1", [r.id, result.ok, result.message]);
    await this.log(r.id, "test", result.ok, started, result.message, caller.name || caller.id);
    return result;
  }

  /* ── Revente : taux de change et marges ────────────────────────────── */

  private async fxTable(): Promise<Record<string, FxRate>> {
    const { rows } = await this.db.query<{ currency: string; rate_to_mad: string; margin_percent: string }>("SELECT currency, rate_to_mad, margin_percent FROM supplier_fx_rates");
    return Object.fromEntries(rows.map((r) => [r.currency, { rateToMad: Number(r.rate_to_mad), marginPercent: Number(r.margin_percent) }]));
  }

  private async rules(): Promise<MarkupRule[]> {
    const { rows } = await this.db.query<{ id: string; supplier_id: string | null; kind: MarkupRule["kind"]; country_code: string | null; percent: string; fixed_mad: string; unit: MarkupRule["unit"] }>(
      "SELECT id, supplier_id, kind, country_code, percent, fixed_mad, unit FROM supplier_markups",
    );
    return rows.map((r) => ({ id: r.id, supplierId: r.supplier_id, kind: r.kind, countryCode: r.country_code, percent: Number(r.percent), fixedMad: Number(r.fixed_mad), unit: r.unit }));
  }

  async pricing() {
    const { rows } = await this.db.query<{ currency: string; rate_to_mad: string; margin_percent: string; updated_by: string | null; updated_at: Date }>(
      "SELECT * FROM supplier_fx_rates ORDER BY currency",
    );
    return {
      fx: rows.map((r) => ({ currency: r.currency, rateToMad: Number(r.rate_to_mad), marginPercent: Number(r.margin_percent), updatedBy: r.updated_by, updatedAt: iso(r.updated_at) })),
      markups: await this.rules(),
    };
  }

  async saveFx(currency: string, body: Record<string, unknown>, caller: Caller) {
    const checked = validateFx(currency, body);
    if ("error" in checked) throw badRequest(checked.error);
    const f = checked.value;
    await this.db.query(
      `INSERT INTO supplier_fx_rates (currency, rate_to_mad, margin_percent, updated_by) VALUES ($1, $2, $3, $4)
       ON CONFLICT (currency) DO UPDATE SET rate_to_mad = EXCLUDED.rate_to_mad, margin_percent = EXCLUDED.margin_percent, updated_by = EXCLUDED.updated_by, updated_at = now()`,
      [f.currency, f.rateToMad, f.marginPercent, caller.name || caller.id],
    );
    await this.audit.record({ caller, collection: "supplier_fx_rates", documentId: f.currency, action: "update", changes: f, message: `Taux ${f.currency} → DH : ${f.rateToMad} (+${f.marginPercent} %)` });
    return this.pricing();
  }

  async saveMarkup(id: string | null, body: Record<string, unknown>, caller: Caller) {
    const checked = validateMarkup(body);
    if ("error" in checked) throw badRequest(checked.error);
    const m = checked.value;
    if (m.supplierId) await this.row(m.supplierId);
    const rid = id ?? uniqueId();
    try {
      await this.db.query(
        `INSERT INTO supplier_markups (id, supplier_id, kind, country_code, percent, fixed_mad, unit, updated_by) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         ON CONFLICT (id) DO UPDATE SET supplier_id = EXCLUDED.supplier_id, kind = EXCLUDED.kind, country_code = EXCLUDED.country_code,
           percent = EXCLUDED.percent, fixed_mad = EXCLUDED.fixed_mad, unit = EXCLUDED.unit, updated_by = EXCLUDED.updated_by, updated_at = now()`,
        [rid, m.supplierId, m.kind, m.countryCode, m.percent, m.fixedMad, m.unit, caller.name || caller.id],
      );
    } catch (e) {
      if ((e as { code?: string }).code === "23505") throw badRequest("Une règle existe déjà pour ce fournisseur, ce type de produit et ce pays : modifiez-la.");
      throw e;
    }
    await this.audit.record({ caller, collection: "supplier_markups", documentId: rid, action: "update", changes: m, message: `Règle de revente ${m.kind} : +${m.percent} % +${m.fixedMad} DH / ${m.unit}` });
    return this.pricing();
  }

  async deleteMarkup(id: string, caller: Caller) {
    await this.db.query("DELETE FROM supplier_markups WHERE id = $1", [String(id).slice(0, 40)]);
    await this.audit.record({ caller, collection: "supplier_markups", documentId: String(id), action: "delete", message: "Règle de revente supprimée" });
    return this.pricing();
  }

  /* ── Mapping ───────────────────────────────────────────────────────── */

  private async table(supplierId: string): Promise<MappingTable> {
    const { rows } = await this.db.query<{ entity: MappingEntity; external_code: string; internal_value: string }>(
      "SELECT entity, external_code, internal_value FROM supplier_mappings WHERE supplier_id = $1 AND status = 'mapped' AND internal_value IS NOT NULL",
      [supplierId],
    );
    const t = emptyTable();
    for (const r of rows) t[r.entity].set(r.external_code, r.internal_value);
    return t;
  }

  private async recordUnmapped(supplierId: string, codes: UnmappedCode[], country: string) {
    for (const u of codes.slice(0, 200)) {
      const sample = { ...u.sample, suggestion: suggestMapping(u.entity, u.code, u.label, country) };
      await this.db.query(
        `INSERT INTO supplier_mappings (id, supplier_id, entity, external_code, external_label, sample) VALUES ($1, $2, $3, $4, $5, $6::jsonb)
         ON CONFLICT (supplier_id, entity, external_code) DO UPDATE SET seen_count = supplier_mappings.seen_count + 1,
           last_seen_at = now(), external_label = EXCLUDED.external_label,
           sample = CASE WHEN supplier_mappings.status = 'pending' THEN EXCLUDED.sample ELSE supplier_mappings.sample END`,
        [uniqueId(), supplierId, u.entity, u.code.slice(0, 120), u.label.slice(0, 200), JSON.stringify(sample)],
      );
    }
  }

  async mappings(filter: { status?: string; entity?: string; supplierId?: string }) {
    const where: string[] = [];
    const params: unknown[] = [];
    const add = (sql: string, v: unknown) => {
      params.push(v);
      where.push(sql.replace("?", `$${params.length}`));
    };
    if (filter.status && ["pending", "mapped", "ignored"].includes(filter.status)) add("m.status = ?", filter.status);
    if (filter.entity && isMappingEntity(filter.entity)) add("m.entity = ?", filter.entity);
    if (filter.supplierId) add("m.supplier_id = ?", String(filter.supplierId).toLowerCase());
    const { rows } = await this.db.query<{ id: string; supplier_id: string; supplier_name: string; entity: string; external_code: string; external_label: string; internal_value: string | null; status: string; sample: Record<string, unknown>; seen_count: number; last_seen_at: Date; mapped_by: string | null; mapped_at: Date | null }>(
      `SELECT m.*, s.name AS supplier_name FROM supplier_mappings m JOIN suppliers s ON s.id = m.supplier_id
       ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY m.status = 'pending' DESC, m.seen_count DESC, m.last_seen_at DESC LIMIT 500`,
      params,
    );
    return {
      mappings: rows.map((r) => ({
        id: r.id, supplierId: r.supplier_id, supplierName: r.supplier_name, entity: r.entity, externalCode: r.external_code, externalLabel: r.external_label,
        internalValue: r.internal_value, status: r.status, suggestion: (r.sample?.suggestion as string | null) ?? null, sample: r.sample, seenCount: r.seen_count,
        lastSeenAt: iso(r.last_seen_at), mappedBy: r.mapped_by, mappedAt: iso(r.mapped_at),
      })),
      vocabulary: { room: ROOM_TYPES, board: BOARDS, status: BOOKING_STATUSES },
    };
  }

  async updateMapping(id: string, body: Record<string, unknown>, caller: Caller) {
    const { rows } = await this.db.query<{ id: string; entity: MappingEntity; external_code: string; supplier_id: string }>("SELECT id, entity, external_code, supplier_id FROM supplier_mappings WHERE id = $1", [String(id).slice(0, 40)]);
    const m = rows[0];
    if (!m) throw notFound("mapping_not_found", "Correspondance introuvable.");
    const status = body.status === "ignored" ? "ignored" : body.status === "pending" ? "pending" : "mapped";
    const value = status === "mapped" ? String(body.internalValue ?? "").trim() : null;
    if (status === "mapped" && !validInternalValue(m.entity, value as string)) throw badRequest("Valeur de notre modèle invalide pour ce type de correspondance.");
    await this.db.query("UPDATE supplier_mappings SET status = $2, internal_value = $3, mapped_by = $4, mapped_at = now() WHERE id = $1", [m.id, status, value, caller.name || caller.id]);
    await this.audit.record({ caller, collection: "supplier_mappings", documentId: m.id, action: "update", changes: { status, value }, message: `Mapping ${m.supplier_id} ${m.entity} « ${m.external_code} » → ${value ?? status}` });
    return { id: m.id, status, internalValue: value };
  }

  /** Hôtels de notre catalogue, pour relier un hôtel du fournisseur à une fiche existante. */
  async catalogHotels(q: string) {
    const term = `%${String(q ?? "").trim().slice(0, 60)}%`;
    const { rows } = await this.db.query<{ id: string; name: string; city: string }>(
      `SELECT id, coalesce(data->>'name', '') AS name, coalesce(data->>'city', '') AS city FROM documents
        WHERE collection = 'hotels' AND coalesce(data->>'name', '') ILIKE $1 ORDER BY data->>'name' LIMIT 20`,
      [term],
    );
    return { hotels: rows };
  }

  /* ── Recherche d'hôtels (test dans la Console ; plus tard, le planificateur) ── */

  async searchHotels(body: Record<string, unknown>, caller: Caller | null) {
    const checked = validateHotelSearch(body);
    if ("error" in checked) throw badRequest(checked.error);
    const search = checked.value;
    const only = body.supplierId ? String(body.supplierId).toLowerCase() : null;
    const { rows } = only
      ? await this.db.query<SupplierRow>("SELECT * FROM suppliers WHERE id = $1 AND kind = 'hotel'", [only])
      : await this.db.query<SupplierRow>("SELECT * FROM suppliers WHERE enabled AND kind = 'hotel' ORDER BY priority");
    if (!rows.length) throw badRequest(only ? "Fournisseur d'hôtels introuvable." : "Aucun fournisseur d'hôtels actif.");
    const [fx, rules] = await Promise.all([this.fxTable(), this.rules()]);
    const persons = search.rooms.reduce((n, r) => n + r.adults + r.children.length, 0);
    const by = caller ? caller.name || caller.id : null;

    const perSupplier = await Promise.all(
      rows.map(async (r) => {
        const connector: SupplierConnector | undefined = CONNECTORS[r.connector];
        const started = Date.now();
        if (!connector?.searchHotels) return { id: r.id, name: r.name, error: "Connecteur sans recherche d'hôtels.", raw: 0, shown: 0, unmapped: 0, dropped: [], ms: 0, offers: [] as HotelOffer[] };
        try {
          const raw = await connector.searchHotels(this.context(r, AbortSignal.timeout(SEARCH_TIMEOUT_MS)), search);
          const mapped = mapHotelOffers(r.id, raw, await this.table(r.id), { fx, rules }, { checkIn: search.checkIn, checkOut: search.checkOut, persons });
          await this.recordUnmapped(r.id, mapped.unmapped, search.country);
          const rawRooms = raw.reduce((n, h) => n + h.rooms.length, 0);
          const shown = mapped.offers.reduce((n, h) => n + h.rooms.length, 0);
          await this.log(r.id, "search_hotels", true, started, `${search.country} ${search.checkIn}→${search.checkOut} : ${rawRooms} tarifs reçus, ${shown} montrés, ${mapped.unmapped.length} code(s) à mapper`, by);
          return { id: r.id, name: r.name, error: null, raw: rawRooms, shown, unmapped: mapped.unmapped.length, dropped: mapped.dropped, ms: Date.now() - started, offers: mapped.offers };
        } catch (e) {
          const message = (e as Error).name === "TimeoutError" ? "Le fournisseur n'a pas répondu à temps." : (e as Error).message.slice(0, 300);
          await this.log(r.id, "search_hotels", false, started, message, by);
          return { id: r.id, name: r.name, error: message, raw: 0, shown: 0, unmapped: 0, dropped: [], ms: Date.now() - started, offers: [] as HotelOffer[] };
        }
      }),
    );
    const offers = perSupplier.flatMap((s) => s.offers).sort((a, b) => a.rooms[0].price.totalMad - b.rooms[0].price.totalMad);
    return {
      search,
      offers,
      suppliers: perSupplier.map(({ offers: _o, ...rest }) => rest),
      vocabulary: { room: ROOM_TYPES, board: BOARDS, status: BOOKING_STATUSES },
    };
  }

  async logs(supplierId?: string) {
    const { rows } = await this.db.query<{ id: string; supplier_id: string; operation: string; ok: boolean; duration_ms: number; summary: string; created_by: string | null; created_at: Date }>(
      `SELECT * FROM supplier_logs ${supplierId ? "WHERE supplier_id = $1" : ""} ORDER BY created_at DESC LIMIT 100`,
      supplierId ? [String(supplierId).toLowerCase()] : [],
    );
    return { logs: rows.map((r) => ({ id: String(r.id), supplierId: r.supplier_id, operation: r.operation, ok: r.ok, ms: r.duration_ms, summary: r.summary, by: r.created_by, at: iso(r.created_at) })) };
  }
}

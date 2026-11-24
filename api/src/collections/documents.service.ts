import { Injectable, Logger, Optional } from "@nestjs/common";
import { AuditService, diff } from "../audit/audit.service";
import { ApiError, badRequest, forbidden, notFound, unauthorized } from "../common/errors";
import { resolveId } from "../common/ids";
import { DbService } from "../db/db.service";
import { travelPeriod } from "../reservations/travel-dates";
import { ADMIN, Caller, POLICIES, Policy, STAFF, allows, hasFullAccess, hasRole, isAdminProduct, todayUtc } from "./policies";
import { ParsedQuery, buildListPlan, cursorCondition } from "./query";
import { AgencyService, INTERNAL_AGENCY_KEYS } from "../agency/agency";
import { assertPassports } from "../reservations/passport";
import { parseJSON, unitPricesOf, type PackageData } from "../reservations/pricing";
import { reservationPayload } from "../push/push.core";
import { PushService } from "../push/push.service";

export interface Row {
  collection: string;
  id: string;
  data: Record<string, unknown>;
  created_at: Date;
  updated_at: Date;
}

export type Doc = Record<string, unknown> & { $id: string; $createdAt: string; $updatedAt: string };

/** Ligne SQL → document au format Appwrite. */
export function toDocument(row: Row): Doc {
  return {
    ...row.data,
    $id: row.id,
    $collectionId: row.collection,
    $databaseId: "default",
    $createdAt: row.created_at.toISOString(),
    $updatedAt: row.updated_at.toISOString(),
    $permissions: [],
  };
}

/** Retire les attributs système ($id, $createdAt…) qu'un client renverrait avec le document. */
export function stripSystemFields(data: unknown): Record<string, unknown> {
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    throw badRequest("Le document doit être un objet JSON.", "document_invalid_structure");
  }
  return Object.fromEntries(Object.entries(data).filter(([k]) => !k.startsWith("$")));
}

/**
 * Garde d'une écriture concurrente (contrôle optimiste, audit C2/C3) :
 *   - `expect` : valeur lue par l'écran pour chaque champ qu'il modifie (absent = null) ; l'écriture
 *     est refusée (409) si l'un d'eux a changé entre-temps — les autres champs peuvent bouger ;
 *   - `expectUpdatedAt` : date de dernière modification lue ($updatedAt) ; refus si le document
 *     entier a été réécrit depuis (éditeur de voyage : un seul bloc JSON).
 */
export interface WriteGuard {
  expect?: Record<string, unknown>;
  expectUpdatedAt?: string;
}

const GUARD_FIELD = /^[A-Za-z][A-Za-z0-9_]{0,63}$/;

/** Garde envoyée par le dashboard (corps du PATCH) → garde validée, ou undefined. */
export function parseWriteGuard(body: Record<string, unknown> | null | undefined): WriteGuard | undefined {
  const guard: WriteGuard = {};
  const expect = body?.expect;
  if (expect !== undefined && expect !== null) {
    if (typeof expect !== "object" || Array.isArray(expect)) throw badRequest("expect : objet { champ: valeur lue } attendu.");
    const keys = Object.keys(expect);
    if (keys.length > 100 || keys.some((k) => !GUARD_FIELD.test(k))) throw badRequest("expect : champs invalides.");
    if (keys.length) guard.expect = expect as Record<string, unknown>;
  }
  const at = body?.expectUpdatedAt;
  if (at !== undefined && at !== null && at !== "") {
    if (typeof at !== "string" || Number.isNaN(Date.parse(at))) throw badRequest("expectUpdatedAt : date ISO attendue.");
    guard.expectUpdatedAt = new Date(at).toISOString();
  }
  return guard.expect || guard.expectUpdatedAt ? guard : undefined;
}

/** Valeur JSON stable (clés triées) : deux objets égaux au sens de jsonb se comparent égaux. */
function stable(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(stable);
  if (v && typeof v === "object") return Object.fromEntries(Object.keys(v as object).sort().map((k) => [k, stable((v as Record<string, unknown>)[k])]));
  return v ?? null;
}
const same = (a: unknown, b: unknown) => JSON.stringify(stable(a)) === JSON.stringify(stable(b));

/** Champs gardés qui ont changé depuis la lecture de l'écran (vide = l'écriture peut passer). */
export function guardConflicts(row: { data: Record<string, unknown>; updated_at: Date }, guard: WriteGuard | undefined): string[] {
  if (!guard) return [];
  const out: string[] = [];
  if (guard.expectUpdatedAt && new Date(row.updated_at).toISOString() !== guard.expectUpdatedAt) out.push("$updatedAt");
  for (const [k, v] of Object.entries(guard.expect ?? {})) if (!same(row.data[k], v)) out.push(k);
  return out;
}

export const conflictError = (fields: string[]) =>
  new ApiError(409, "document_conflict", `Modifié entre-temps par quelqu'un d'autre (${fields.join(", ")}) : rechargez avant d'enregistrer.`);

/**
 * Réservations : fige l'année du voyage (travelStart / travelEnd) dès que
 * les dates JJ/MM sont fournies ou modifiées. `reference` = date de création.
 */
export function normalizeReservation(
  patch: Record<string, unknown>,
  current: Record<string, unknown>,
  reference: Date,
): Record<string, unknown> {
  if (patch.dateFrom === undefined && patch.dateTo === undefined) return patch;
  const period = travelPeriod(patch.dateFrom ?? current.dateFrom, patch.dateTo ?? current.dateTo, reference);
  return period ? { ...patch, ...period } : patch;
}

const COLUMNS = "collection, id, data, created_at, updated_at";

/**
 * Fiche agence lue hors équipe (site public) : sans les réglages internes de
 * l'application mobile (plafonds de remise, objectifs). Autres documents inchangés.
 */
export function publicAgencyBlob(blob: unknown): unknown {
  if (typeof blob !== "string" || !blob.includes('"kind":"agency"')) return blob;
  try {
    const data = JSON.parse(blob) as Record<string, unknown>;
    if (data?.kind !== "agency" || !INTERNAL_AGENCY_KEYS.some((k) => k in data)) return blob;
    for (const k of INTERNAL_AGENCY_KEYS) delete data[k];
    return JSON.stringify(data);
  } catch {
    return blob;
  }
}

/**
 * Nettoyage après la suppression d'un document (SEO, posts des réseaux…).
 * Les modules s'inscrivent au démarrage (onDeleted) : pas d'import circulaire.
 * Appelé après la suppression, jamais bloquant pour l'appelant.
 */
export type DeleteHook = (collection: string, id: string, data: Record<string, unknown>, caller: Caller | null) => Promise<void>;

/**
 * Après une mise à jour par l'API générique (dashboard, espace client) :
 * avant / correctif / appelant. Même principe que DeleteHook (WhatsApp :
 * paiement enregistré). Jamais bloquant.
 */
export type UpdateHook = (collection: string, id: string, before: Record<string, unknown>, patch: Record<string, unknown>, caller: Caller | null) => Promise<void>;

@Injectable()
export class DocumentsService {
  private readonly logger = new Logger("DocumentsService");
  private readonly deleteHooks: { name: string; fn: DeleteHook }[] = [];
  private readonly updateHooks: { name: string; fn: UpdateHook }[] = [];

  /** Inscrit une action à lancer après chaque mise à jour par l'API générique. */
  onUpdated(name: string, fn: UpdateHook) {
    this.updateHooks.push({ name, fn });
  }

  /** Inscrit un nettoyage à lancer après chaque suppression de document. */
  onDeleted(name: string, fn: DeleteHook) {
    this.deleteHooks.push({ name, fn });
  }

  constructor(
    private readonly db: DbService,
    private readonly audit: AuditService,
    private readonly agency: AgencyService,
    @Optional() private readonly push?: PushService,
  ) {}

  policy(collection: string): Policy {
    const policy = POLICIES[collection];
    if (!policy) throw notFound("collection_not_found", `Collection inconnue : ${collection}`);
    return policy;
  }

  private deny(caller: Caller | null): never {
    throw caller ? forbidden() : unauthorized();
  }

  private isOwner(policy: Policy, doc: Record<string, unknown>, caller: Caller | null) {
    return !!caller && !!policy.ownerField && doc[policy.ownerField] === caller.id;
  }

  /** Document tel que l'appelant a le droit de le voir (attributs internes retirés). */
  private present(policy: Policy, row: Row, caller: Caller | null): Doc {
    const doc = toDocument(row);
    if (policy.privateFields && !hasFullAccess(policy.read, caller, policy.privileged)) {
      for (const f of policy.privateFields) delete doc[f];
    }
    if (row.collection === "products" && !hasRole(caller, STAFF)) {
      doc.data = publicAgencyBlob(doc.data);
      // Brochure source (bucket privé, souvent d'un fournisseur) : équipe seulement.
      delete doc.brochure;
    }
    return doc;
  }

  private audited(policy: Policy) {
    return !policy.noAudit;
  }

  async list(collection: string, queries: ParsedQuery[], caller: Caller | null) {
    const policy = this.policy(collection);
    if (!allows(policy.read, caller)) this.deny(caller);

    const plan = buildListPlan(queries, [collection]);
    const where = ["collection = $1", ...plan.where];
    const params = [...plan.params];

    // Lecture "owner" non privilégiée : restreinte à ses propres documents,
    // quels que soient les filtres envoyés.
    if (!hasFullAccess(policy.read, caller, policy.privileged) && policy.ownerField) {
      params.push(caller!.id);
      where.push(`data->>'${policy.ownerField}' = $${params.length}::text`);
    }

    // Hors équipe : ni brouillons ni réglages internes, quels que soient les filtres.
    if (policy.publicView && !hasRole(caller, STAFF)) {
      where.push(policy.publicView.sql((value) => {
        params.push(value);
        return `$${params.length}`;
      }));
    }

    const countParams = [...params];
    const whereSql = where.join(" AND ");

    const pageWhere = [whereSql];
    if (plan.cursorAfter) {
      const exists = await this.db.query(
        "SELECT 1 FROM documents WHERE collection = $1 AND id = $2",
        [collection, plan.cursorAfter],
      );
      if (!exists.rowCount) throw badRequest(`Document curseur introuvable : ${plan.cursorAfter}`, "document_not_found");
      params.push(plan.cursorAfter);
      pageWhere.push(cursorCondition(plan.orderBy, `$${params.length}::text`));
    }

    const orderSql = plan.orderBy.map((o) => `${o.expr} ${o.dir}`).join(", ");
    params.push(plan.limit, plan.offset);
    const [page, count] = await Promise.all([
      this.db.query<Row>(
        `SELECT ${COLUMNS} FROM documents WHERE ${pageWhere.join(" AND ")} ORDER BY ${orderSql} LIMIT $${params.length - 1} OFFSET $${params.length}`,
        params,
      ),
      this.db.query<{ total: string }>(`SELECT count(*) AS total FROM documents WHERE ${whereSql}`, countParams),
    ]);

    return { total: Number(count.rows[0].total), documents: page.rows.map((r) => this.present(policy, r, caller)) };
  }

  async get(collection: string, id: string, caller: Caller | null) {
    const policy = this.policy(collection);
    if (!allows(policy.read, caller)) this.deny(caller);
    const row = await this.findRow(collection, id);
    const hidden = !!policy.publicView && !hasRole(caller, STAFF) && !policy.publicView.visible(row.data, todayUtc());
    if (hidden || (!hasFullAccess(policy.read, caller, policy.privileged) && policy.ownerField && !this.isOwner(policy, row.data, caller))) {
      // Même réponse qu'un document absent : ne pas révéler son existence.
      throw notFound("document_not_found", "Document introuvable.");
    }
    return this.present(policy, row, caller);
  }

  async create(collection: string, documentId: unknown, data: unknown, caller: Caller | null) {
    const policy = this.policy(collection);
    if (!allows(policy.create, caller)) this.deny(caller);
    const id = resolveId(documentId);
    if (!id) throw badRequest("documentId invalide.", "document_invalid_structure");
    let payload = stripSystemFields(data);
    // Fiche agence, envois d'e-mails : réglages de la Console, écrits par le gérant seulement.
    if (collection === "products" && !hasRole(caller, ADMIN) && isAdminProduct(payload)) this.deny(caller);
    if (collection === "reservations") payload = normalizeReservation(payload, {}, new Date());
    // Dossier saisi au dashboard : prix unitaires du voyage figés à la création (devis, factures).
    if (collection === "reservations" && payload.packageId && payload.unitPrices === undefined) {
      const pkg = await this.findRow("products", String(payload.packageId)).catch(() => null);
      if (pkg) payload = { ...payload, unitPrices: unitPricesOf(parseJSON<PackageData>(pkg.data.data, {})) };
    }
    const doc = await this.insert(collection, id, payload);
    if (this.audited(policy)) await this.audit.record({ caller, collection, documentId: id, action: "create" });
    // Réservation saisie dans le dashboard : les autres membres sont prévenus (push, sans attendre).
    if (collection === "reservations") {
      void this.push?.notifyStaff("reservation_new", { ...reservationPayload(id, payload), source: "dashboard", actorId: caller?.id ?? null, dedupeKey: `reservation:${id}` });
    }
    return this.present(policy, await this.findRow(collection, id), caller);
  }

  /** Insertion sans contrôle d'accès — pour les services serveur (réservations…). */
  async insert(collection: string, id: string, data: Record<string, unknown>) {
    try {
      const { rows } = await this.db.query<Row>(
        `INSERT INTO documents (collection, id, data) VALUES ($1, $2, $3::jsonb) RETURNING ${COLUMNS}`,
        [collection, id, JSON.stringify(data)],
      );
      return toDocument(rows[0]);
    } catch (err) {
      if ((err as { code?: string }).code === "23505") {
        throw new ApiError(409, "document_already_exists", "Un document avec cet id existe déjà.");
      }
      throw err;
    }
  }

  async update(collection: string, id: string, data: unknown, caller: Caller | null, guard?: WriteGuard) {
    const policy = this.policy(collection);
    if (!allows(policy.update, caller)) this.deny(caller);
    let patch = stripSystemFields(data);
    const row = await this.findRow(collection, id);
    // Écriture gardée : refus immédiat si l'écran est en retard (le même contrôle est refait dans l'UPDATE).
    const stale = guardConflicts(row, guard);
    if (stale.length) throw conflictError(stale);
    // Statut d'un dossier : par les actions métier (confirmer, annuler avec barème et avoir, parcours,
    // statuts automatiques), plus de changement libre — sauf correction par le gérant.
    if (collection === "reservations" && hasRole(caller, STAFF) && !hasRole(caller, ADMIN) && "status" in patch && String(patch.status ?? "") !== String(row.data.status ?? "pending")) {
      throw forbidden("Statut : utilisez « Confirmer » ou « Annuler » sur le dossier ; « Payée » et « Terminée » se mettent à jour seules.");
    }
    // Réglages de la Console : ni modifiés, ni créés en transformant un autre document (avant ET après).
    if (collection === "products" && !hasRole(caller, ADMIN) && (isAdminProduct(row.data) || isAdminProduct(patch))) this.deny(caller);

    if (!hasFullAccess(policy.update, caller, policy.privileged)) {
      if (policy.update === "owner" && !this.isOwner(policy, row.data, caller)) {
        throw notFound("document_not_found", "Document introuvable.");
      }
      const restricted = policy.restrictedUpdate;
      if (restricted) {
        const extra = Object.keys(patch).filter((k) => !restricted.fields.includes(k));
        if (extra.length || (restricted.check && !restricted.check(patch, row.data))) this.deny(caller);
      }
      if (policy.privateFields?.some((f) => f in patch)) this.deny(caller);
    }

    if (collection === "reservations") {
      patch = normalizeReservation(patch, row.data, row.created_at);
      if (patch.participants !== undefined) {
        const agency = await this.agency.get();
        assertPassports(patch.participants, row.data.participants, patch.travelEnd ?? row.data.travelEnd, agency.passportValidityMonths);
      }
    }
    const updated = await this.patch(collection, id, patch, guard);
    this.afterUpdate(collection, id, row.data, patch, caller);
    if (this.audited(policy)) {
      const changes = diff(row.data, patch);
      if (Object.keys(changes).length) await this.audit.record({ caller, collection, documentId: id, action: "update", changes });
    }
    return this.present(policy, { ...row, data: { ...row.data, ...patch }, updated_at: new Date(updated.$updatedAt) }, caller);
  }

  /**
   * Suites d'une mise à jour (jamais bloquantes) : notifications push
   * (annulation par le client, paiement enregistré) et modules inscrits
   * (WhatsApp : reçu de paiement selon le consentement). Appelé par update()
   * et par les services qui écrivent un dossier eux-mêmes (app mobile).
   */
  afterUpdate(collection: string, id: string, before: Record<string, unknown>, patch: Record<string, unknown>, caller: Caller | null) {
    if (collection === "reservations") this.push?.notifyReservationChange(id, before, patch, caller);
    for (const hook of this.updateHooks) {
      void hook.fn(collection, id, before, patch, caller).catch((e: Error) =>
        this.logger.warn(`suite « ${hook.name} » de la mise à jour ${collection}/${id} en échec : ${e.message}`),
      );
    }
  }

  /**
   * Mise à jour partielle sans contrôle d'accès — pour les services serveur. Avec une garde,
   * l'UPDATE ne s'applique que si les champs gardés (et la date lue) n'ont pas bougé : 409 sinon.
   */
  async patch(collection: string, id: string, patch: Record<string, unknown>, guard?: WriteGuard) {
    const params: unknown[] = [collection, id, JSON.stringify(patch)];
    const where = ["collection = $1", "id = $2"];
    if (guard?.expectUpdatedAt) {
      params.push(guard.expectUpdatedAt);
      where.push(`date_trunc('milliseconds', updated_at) = $${params.length}::timestamptz`);
    }
    for (const [k, v] of Object.entries(guard?.expect ?? {})) {
      params.push(k, JSON.stringify(v ?? null));
      where.push(`coalesce(data->$${params.length - 1}, 'null'::jsonb) = $${params.length}::jsonb`);
    }
    const { rows } = await this.db.query<Row>(
      `UPDATE documents SET data = data || $3::jsonb, updated_at = now()
       WHERE ${where.join(" AND ")} RETURNING ${COLUMNS}`,
      params,
    );
    if (!rows.length) {
      if (!guard) throw notFound("document_not_found", "Document introuvable.");
      const row = await this.findRow(collection, id); // 404 s'il n'existe plus
      const stale = guardConflicts(row, guard);
      throw conflictError(stale.length ? stale : ["écriture simultanée"]);
    }
    return toDocument(rows[0]);
  }

  /**
   * Lecture-modification-écriture sous verrou de ligne (SELECT … FOR UPDATE) : deux écritures
   * serveur du même document (fermer un départ depuis l'app, prix en masse, Omra) ne s'écrasent
   * plus, et la date de modification change, ce qui fait refuser la sauvegarde d'un éditeur
   * ouvert avant (expectUpdatedAt). `fn` renvoie le patch à appliquer (null : rien à écrire).
   */
  async mutateLocked<T>(collection: string, id: string, fn: (row: Row) => Promise<{ patch: Record<string, unknown> | null; result: T }> | { patch: Record<string, unknown> | null; result: T }): Promise<T> {
    return this.db.transaction(async (client) => {
      const { rows } = await client.query<Row>(`SELECT ${COLUMNS} FROM documents WHERE collection = $1 AND id = $2 FOR UPDATE`, [collection, id]);
      if (!rows.length) throw notFound("document_not_found", "Document introuvable.");
      const { patch, result } = await fn(rows[0]);
      if (patch && Object.keys(patch).length) {
        await client.query(`UPDATE documents SET data = data || $3::jsonb, updated_at = now() WHERE collection = $1 AND id = $2`, [collection, id, JSON.stringify(patch)]);
      }
      return result;
    });
  }

  async delete(collection: string, id: string, caller: Caller | null) {
    const policy = this.policy(collection);
    if (!allows(policy.delete, caller)) this.deny(caller);
    const { rows } = await this.db.query<{ data: Record<string, unknown> }>(
      "DELETE FROM documents WHERE collection = $1 AND id = $2 RETURNING data",
      [collection, id],
    );
    if (!rows.length) throw notFound("document_not_found", "Document introuvable.");
    if (this.audited(policy)) {
      const d = rows[0].data;
      await this.audit.record({
        caller, collection, documentId: id, action: "delete",
        message: String(d.ref ?? d.title ?? d.name ?? d.userName ?? ""),
      });
    }
    for (const hook of this.deleteHooks) {
      await hook.fn(collection, id, rows[0].data, caller).catch((e: Error) =>
        this.logger.warn(`nettoyage « ${hook.name} » après suppression ${collection}/${id} en échec : ${e.message}`),
      );
    }
  }

  /** Lecture sans contrôle d'accès — pour les services serveur. */
  async findRow(collection: string, id: string): Promise<Row> {
    const { rows } = await this.db.query<Row>(
      `SELECT ${COLUMNS} FROM documents WHERE collection = $1 AND id = $2`,
      [collection, id],
    );
    if (!rows.length) throw notFound("document_not_found", "Document introuvable.");
    return rows[0];
  }

  /** Toutes les lignes d'une collection (filtre SQL optionnel) — pour les services serveur. */
  async allRows(collection: string, where = "", params: unknown[] = []): Promise<Row[]> {
    const { rows } = await this.db.query<Row>(
      `SELECT ${COLUMNS} FROM documents WHERE collection = $1 ${where ? `AND ${where}` : ""} ORDER BY created_at`,
      [collection, ...params],
    );
    return rows;
  }
}

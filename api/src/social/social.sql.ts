/**
 * Requêtes simples du module Réseaux, toujours de la même forme (insert,
 * select, update, delete avec conditions « colonne op $n ») : lisibles, sans
 * concaténation de valeurs, et rejouables par la base en mémoire des tests.
 * Colonnes et tables : jamais issues de la requête HTTP (constantes du code).
 */

export interface Queryable {
  query: (text: string, params?: unknown[]) => Promise<{ rows: any[]; rowCount?: number | null }>;
}

/** Colonnes jsonb : valeur sérialisée et typée explicitement. */
const JSONB = new Set(["meta", "value", "params", "options", "summary", "errors"]);

export type Op = "=" | "<>" | "<" | "<=" | ">" | ">=";
export type Cond = unknown | { op: Op; value: unknown } | { ops: { op: Op; value: unknown }[] };
export type Where = Record<string, Cond>;

const isObj = (c: unknown): c is object => !!c && typeof c === "object" && !Array.isArray(c) && !(c instanceof Date);
const isOp = (c: unknown): c is { op: Op; value: unknown } => isObj(c) && "op" in c;
const isOps = (c: unknown): c is { ops: { op: Op; value: unknown }[] } => isObj(c) && "ops" in c;

class Params {
  values: unknown[] = [];
  add(column: string, value: unknown): string {
    if (JSONB.has(column)) {
      this.values.push(JSON.stringify(value ?? null));
      return `$${this.values.length}::jsonb`;
    }
    this.values.push(value);
    return `$${this.values.length}`;
  }
}

function whereSql(where: Where, p: Params): string {
  const parts = Object.entries(where).map(([col, cond]) => {
    if (cond === null) return `${col} IS NULL`;
    if (isOps(cond)) return cond.ops.map((c) => `${col} ${c.op} ${p.add(col, c.value)}`).join(" AND ");
    if (Array.isArray(cond)) return `${col} = ANY(${p.add(col, cond)})`;
    if (isOp(cond)) return `${col} ${cond.op} ${p.add(col, cond.value)}`;
    return `${col} = ${p.add(col, cond)}`;
  });
  return parts.length ? ` WHERE ${parts.join(" AND ")}` : "";
}

export function insertSql(table: string, row: Record<string, unknown>, upsert?: { conflict: string[]; update: string[] }) {
  const p = new Params();
  const cols = Object.keys(row);
  const values = cols.map((c) => p.add(c, row[c]));
  let text = `INSERT INTO ${table} (${cols.join(", ")}) VALUES (${values.join(", ")})`;
  if (upsert) {
    text += ` ON CONFLICT (${upsert.conflict.join(", ")}) DO UPDATE SET ${upsert.update.map((c) => `${c} = EXCLUDED.${c}`).join(", ")}`;
  }
  return { text: `${text} RETURNING *`, values: p.values };
}

export function selectSql(table: string, where: Where = {}, opts: { order?: string; desc?: boolean; limit?: number } = {}) {
  const p = new Params();
  let text = `SELECT * FROM ${table}${whereSql(where, p)}`;
  if (opts.order) text += ` ORDER BY ${opts.order}${opts.desc ? " DESC" : ""}`;
  if (opts.limit) text += ` LIMIT ${Math.floor(opts.limit)}`;
  return { text, values: p.values };
}

export function updateSql(table: string, patch: Record<string, unknown>, where: Where) {
  const p = new Params();
  const sets = Object.entries(patch).map(([c, v]) => `${c} = ${p.add(c, v)}`);
  if (!sets.length) throw new Error("updateSql : rien à modifier");
  return { text: `UPDATE ${table} SET ${sets.join(", ")}${whereSql(where, p)} RETURNING *`, values: p.values };
}

export function deleteSql(table: string, where: Where) {
  const p = new Params();
  const w = whereSql(where, p);
  if (!w) throw new Error("deleteSql : condition obligatoire");
  return { text: `DELETE FROM ${table}${w} RETURNING *`, values: p.values };
}

export async function run<T = any>(db: Queryable, q: { text: string; values: unknown[] }): Promise<T[]> {
  const res = await db.query(q.text, q.values);
  return res.rows as T[];
}

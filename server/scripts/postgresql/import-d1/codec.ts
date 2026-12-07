import { createHash } from "node:crypto";
import { getTableConfig, type PgColumn } from "drizzle-orm/pg-core";
import { postgresTables } from "../generate";

export class ImportFailure extends Error {
  constructor(readonly code: string) {
    super(code);
  }
}

export const infrastructureTables = new Set([
  "one_gate_write_guard",
  "one_gate_background_lease",
  "one_gate_job_execution",
]);

export interface ImportColumn {
  name: string;
  kind: "integer" | "boolean" | "float" | "text" | "jsonb" | "json-text";
  nullable: boolean;
  identity: boolean;
}

export interface ImportTable {
  name: string;
  columns: ImportColumn[];
  parents: string[];
  primary: string[];
}

export function identifier(name: string): string {
  if (!/^[a-z_][a-z0-9_]*$/.test(name))
    throw new ImportFailure("INVALID_IDENTIFIER");
  return `"${name}"`;
}

function importColumn(column: PgColumn): ImportColumn {
  const type = column.getSQLType();
  const kind =
    type === "bigint" || type === "integer"
      ? "integer"
      : type === "boolean"
        ? "boolean"
        : type === "double precision"
          ? "float"
          : type === "jsonb"
            ? "jsonb"
            : type === "text"
              ? column.columnType === "PgCustomColumn"
                ? "json-text"
                : "text"
              : null;
  if (!kind) throw new ImportFailure("UNSUPPORTED_COLUMN_TYPE");
  identifier(column.name);
  return {
    name: column.name,
    kind,
    nullable: !column.notNull,
    identity: Boolean(column.generatedIdentity),
  };
}

/** Only committed application models can name a PostgreSQL target. */
export function importTables(): ImportTable[] {
  const tables = postgresTables
    .map(getTableConfig)
    .filter((table) => !infrastructureTables.has(table.name))
    .map((table) => ({
      name: table.name,
      columns: table.columns.map(importColumn),
      parents: [
        ...new Set(
          table.foreignKeys.map(
            (key) => getTableConfig(key.reference().foreignTable).name
          )
        ),
      ],
      primary: [
        ...table.columns
          .filter((column) => column.primary)
          .map((column) => column.name),
        ...table.primaryKeys.flatMap((key) =>
          key.columns.map((column) => column.name)
        ),
      ],
    }));
  if (new Set(tables.map((table) => table.name)).size !== tables.length)
    throw new ImportFailure("DUPLICATE_REGISTRY_TABLE");
  const result: ImportTable[] = [];
  while (result.length < tables.length) {
    const available = tables
      .filter(
        (table) =>
          !result.includes(table) &&
          table.parents.every((parent) =>
            result.some((prior) => prior.name === parent)
          )
      )
      .sort((left, right) => left.name.localeCompare(right.name));
    if (!available.length)
      throw new ImportFailure("UNSUPPORTED_FOREIGN_KEY_CYCLE");
    for (const table of available) {
      identifier(table.name);
      if (!table.primary.length)
        throw new ImportFailure("TABLE_REQUIRES_PRIMARY_KEY");
      result.push(table);
    }
  }
  return result;
}

function safeJson(value: unknown): unknown {
  if (typeof value === "number") {
    if (
      !Number.isFinite(value) ||
      (Number.isInteger(value) && !Number.isSafeInteger(value))
    )
      throw new ImportFailure("UNSAFE_JSON_NUMBER");
    return value;
  }
  if (value === null || typeof value === "string" || typeof value === "boolean")
    return value;
  if (Array.isArray(value)) return value.map(safeJson);
  if (typeof value === "object") {
    if (
      Object.getPrototypeOf(value) !== Object.prototype &&
      Object.getPrototypeOf(value) !== null
    )
      throw new ImportFailure("INVALID_JSON_VALUE");
    return Object.fromEntries(
      Object.entries(value)
        .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
        .map(([key, item]) => [key, safeJson(item)])
    );
  }
  throw new ImportFailure("INVALID_JSON_VALUE");
}

function json(value: unknown): unknown {
  if (typeof value !== "string") return safeJson(value);
  try {
    return safeJson(JSON.parse(value) as unknown);
  } catch (error: unknown) {
    if (error instanceof ImportFailure) throw error;
    throw new ImportFailure("INVALID_JSON_VALUE");
  }
}

export function normalizeValue(
  value: unknown,
  column: ImportColumn
): string | number | boolean | null {
  if (value === null) {
    if (!column.nullable) throw new ImportFailure("NULL_REQUIRED_COLUMN");
    return null;
  }
  if (column.kind === "integer") {
    if (typeof value === "string" && !/^-?(?:0|[1-9][0-9]*)$/.test(value))
      throw new ImportFailure("INVALID_INTEGER");
    if (!["number", "bigint", "string"].includes(typeof value))
      throw new ImportFailure("INVALID_INTEGER");
    const converted = Number(value);
    if (!Number.isSafeInteger(converted))
      throw new ImportFailure("UNSAFE_INTEGER");
    return converted;
  }
  if (column.kind === "float") {
    if (typeof value !== "number" && typeof value !== "bigint")
      throw new ImportFailure("INVALID_FLOAT");
    const converted = Number(value);
    if (
      !Number.isFinite(converted) ||
      (typeof value === "bigint" && !Number.isSafeInteger(converted))
    )
      throw new ImportFailure("UNSAFE_FLOAT");
    return converted;
  }
  if (column.kind === "boolean") {
    if (value === true || value === 1 || value === 1n) return true;
    if (value === false || value === 0 || value === 0n) return false;
    throw new ImportFailure("INVALID_BOOLEAN");
  }
  if (column.kind === "jsonb") return JSON.stringify(json(value));
  if (typeof value !== "string" || value.includes("\0"))
    throw new ImportFailure("INVALID_TEXT");
  if (column.kind === "json-text") json(value);
  return value;
}

export function normalizeRow(row: Record<string, unknown>, table: ImportTable) {
  return table.columns.map((column) =>
    normalizeValue(row[column.name], column)
  );
}

export function rowDigest(row: readonly unknown[]): string {
  return createHash("sha256").update(JSON.stringify(row)).digest("hex");
}

/** Sorting row digests makes verification independent of SQLite/PG collation. */
// shortcut: retain one table's row hashes; use external sorting for multi-million-row snapshots.
export function tableDigest(digests: string[]): string {
  return createHash("sha256").update(digests.sort().join("\n")).digest("hex");
}

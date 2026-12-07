import fs from "node:fs";
import path from "node:path";
import { createInterface } from "node:readline";
import { pathToFileURL } from "node:url";
import type { Client } from "pg";
import { validatePostgresSchema } from "../../packages/core/src/db/postgresql/runtime";
import {
  assertPostgresSchema,
  createPostgresToolClient,
  postgresCatalogFingerprint,
  postgresMigrations,
} from "./migrate";
import {
  identifier,
  ImportFailure,
  importTables,
  infrastructureTables,
  normalizeRow,
  normalizeValue,
  rowDigest,
  tableDigest,
  type ImportTable,
} from "./import-d1/codec";
import {
  prepareSnapshot,
  privatePath,
  writePrivate,
  type Snapshot,
  type SnapshotOptions,
  type SnapshotTable,
} from "./import-d1/snapshot";

export interface ImportOptions extends SnapshotOptions {
  schema: string;
  apply: boolean;
}

type ImportClient = Pick<Client, "query">;
const ledger = "_one_gate_pg_migrations";
const batchSize = 200;

export function importOptions(args: string[]): ImportOptions {
  const result: Partial<ImportOptions> = { apply: false, archiveTables: [] };
  const seen = new Set<string>();
  for (const argument of args) {
    const split = argument.indexOf("=");
    const key = split < 0 ? argument : argument.slice(0, split);
    const value = split < 0 ? "" : argument.slice(split + 1);
    if (key !== "--archive-table" && seen.has(key))
      throw new ImportFailure("DUPLICATE_ARGUMENT");
    seen.add(key);
    if (argument === "--apply") result.apply = true;
    else if (key === "--source" && value) result.source = value;
    else if (key === "--source-sql" && value) result.sourceSql = value;
    else if (key === "--archive" && value) result.archive = value;
    else if (key === "--schema" && value) result.schema = value;
    else if (
      key === "--archive-table" &&
      /^[A-Za-z_][A-Za-z0-9_]*$/.test(value) &&
      !result.archiveTables!.includes(value)
    )
      result.archiveTables!.push(value);
    else throw new ImportFailure("INVALID_IMPORT_ARGUMENT");
  }
  if (
    !result.archive ||
    !result.schema ||
    Boolean(result.source) === Boolean(result.sourceSql)
  )
    throw new ImportFailure("SOURCE_ARCHIVE_SCHEMA_REQUIRED");
  const schema = validatePostgresSchema(result.schema);
  if (schema === "one_gate")
    throw new ImportFailure("ISOLATED_APPLICATION_SCHEMA_REQUIRED");
  return {
    source: result.source,
    sourceSql: result.sourceSql,
    archive: result.archive,
    schema,
    apply: result.apply!,
    archiveTables: result.archiveTables!,
  };
}

async function installEmptyNamespace(
  client: ImportClient,
  schema: string
): Promise<void> {
  await client.query(
    `CREATE TABLE ${identifier(ledger)} (id text PRIMARY KEY NOT NULL, checksum text NOT NULL, contract_checksum text NOT NULL, applied_time_utc bigint NOT NULL)`
  );
  for (const migration of postgresMigrations) {
    await client.query(migration.sql);
    await assertPostgresSchema(client, schema, migration.tableNames);
    await client.query(
      `INSERT INTO ${identifier(ledger)} VALUES ($1,$2,$3,$4)`,
      [
        migration.id,
        migration.checksum,
        await postgresCatalogFingerprint(client, schema),
        Date.now(),
      ]
    );
  }
}

async function verifyContract(
  client: ImportClient,
  schema: string
): Promise<void> {
  await assertPostgresSchema(client, schema);
  const prior = await client.query<{
    id: string;
    checksum: string;
    contract_checksum: string;
  }>(
    `SELECT id,checksum,contract_checksum FROM ${identifier(ledger)} ORDER BY id`
  );
  if (
    prior.rows.length !== postgresMigrations.length ||
    prior.rows.some(
      (entry, index) =>
        entry.id !== postgresMigrations[index].id ||
        entry.checksum !== postgresMigrations[index].checksum
    )
  )
    throw new ImportFailure("DESTINATION_MIGRATION_MISMATCH");
  if (
    prior.rows.at(-1)?.contract_checksum !==
    (await postgresCatalogFingerprint(client, schema))
  )
    throw new ImportFailure("DESTINATION_SCHEMA_DRIFT");
  for (const name of infrastructureTables) {
    if (name === "one_gate_write_guard") continue;
    const result = await client.query<{ present: string | null }>(
      "SELECT to_regclass($1) AS present",
      [`${identifier(schema)}.${identifier(name)}`]
    );
    if (result.rows[0]?.present) {
      const rows = await client.query(
        `SELECT 1 FROM ${identifier(name)} LIMIT 1`
      );
      if (rows.rows.length)
        throw new ImportFailure("DESTINATION_RUNTIME_ACTIVE");
    }
  }
}

async function targetTable(
  client: ImportClient,
  table: ImportTable
): Promise<{ count: number; hash: string }> {
  const hashes: string[] = [];
  const columns = table.columns
    .map((column) =>
      column.kind === "jsonb"
        ? `${identifier(column.name)}::text AS ${identifier(column.name)}`
        : identifier(column.name)
    )
    .join(",");
  for (let offset = 0; ; offset += batchSize) {
    const rows = await client.query<Record<string, unknown>>(
      `SELECT ${columns} FROM ${identifier(table.name)} ORDER BY ${table.primary.map(identifier).join(",")} LIMIT $1 OFFSET $2`,
      [batchSize, offset]
    );
    for (const row of rows.rows)
      hashes.push(rowDigest(normalizeRow(row, table)));
    if (rows.rows.length < batchSize)
      return { count: hashes.length, hash: tableDigest(hashes) };
  }
}

async function sequenceName(
  client: ImportClient,
  schema: string,
  table: ImportTable
): Promise<string | undefined> {
  const identity = table.columns.find((column) => column.identity);
  if (!identity) return undefined;
  const result = await client.query<{ name: string }>(
    "SELECT c.relname AS name FROM pg_class c WHERE c.oid=pg_get_serial_sequence($1,$2)::regclass",
    [`${identifier(schema)}.${identifier(table.name)}`, identity.name]
  );
  const name = result.rows[0]?.name;
  if (!name) throw new ImportFailure("DESTINATION_SEQUENCE_MISSING");
  identifier(name);
  return name;
}

async function sequenceMatches(
  client: ImportClient,
  schema: string,
  table: ImportTable,
  source: SnapshotTable
): Promise<boolean> {
  const name = await sequenceName(client, schema, table);
  if (!name) return source.highWater === undefined;
  const current = await client.query<{
    last_value: string;
    is_called: boolean;
  }>(
    `SELECT last_value::text,is_called FROM ${identifier(schema)}.${identifier(name)}`
  );
  const highWater = source.highWater!;
  return (
    current.rows[0]?.last_value === String(Math.max(1, highWater)) &&
    current.rows[0]?.is_called === highWater > 0
  );
}

async function restoreSequence(
  client: ImportClient,
  schema: string,
  table: ImportTable,
  source: SnapshotTable
): Promise<void> {
  const name = await sequenceName(client, schema, table);
  if (!name) return;
  const highWater = source.highWater!;
  if (!Number.isSafeInteger(highWater) || highWater < 0)
    throw new ImportFailure("UNSAFE_SOURCE_SEQUENCE");
  // RESTART is transactional; setval can survive a failed import's rollback.
  await client.query(
    `ALTER SEQUENCE ${identifier(schema)}.${identifier(name)} RESTART WITH ${Math.max(1, highWater)}`
  );
  if (highWater > 0)
    await client.query("SELECT nextval($1::regclass)", [
      `${identifier(schema)}.${identifier(name)}`,
    ]);
}

async function copyTable(
  client: ImportClient,
  archive: string,
  table: ImportTable,
  source: SnapshotTable
): Promise<void> {
  if (source.file !== `${table.name}.jsonl`)
    throw new ImportFailure("INVALID_ARCHIVE_ROW_PATH");
  const file = privatePath(path.join(archive, source.file), true);
  if (!fs.statSync(file).isFile())
    throw new ImportFailure("REGULAR_ARCHIVE_ROW_FILE_REQUIRED");
  const rows = createInterface({
    input: fs.createReadStream(file),
    crlfDelay: Infinity,
  });
  const hashes: string[] = [];
  let pending: (string | number | boolean | null)[][] = [];
  const flush = async () => {
    if (!pending.length) return;
    const parameters = pending.flat();
    const values = pending
      .map(
        (_row, row) =>
          `(${table.columns.map((_column, column) => `$${row * table.columns.length + column + 1}`).join(",")})`
      )
      .join(",");
    await client.query(
      `INSERT INTO ${identifier(table.name)} (${table.columns.map((column) => identifier(column.name)).join(",")}) VALUES ${values}`,
      parameters
    );
    pending = [];
  };
  try {
    for await (const line of rows) {
      let parsed: unknown;
      try {
        parsed = JSON.parse(line) as unknown;
      } catch {
        throw new ImportFailure("ARCHIVE_ROW_INVALID");
      }
      if (!Array.isArray(parsed) || parsed.length !== table.columns.length)
        throw new ImportFailure("ARCHIVE_ROW_INVALID");
      const normalized = parsed.map((value: unknown, index) =>
        normalizeValue(value, table.columns[index])
      );
      hashes.push(rowDigest(normalized));
      pending.push(normalized);
      if (pending.length >= batchSize) await flush();
    }
    await flush();
  } finally {
    rows.close();
  }
  if (hashes.length !== source.count || tableDigest(hashes) !== source.hash)
    throw new ImportFailure("ARCHIVE_TAMPERED");
}

export async function importSnapshot(
  client: ImportClient,
  snapshot: Snapshot,
  options: Pick<ImportOptions, "schema" | "apply">
) {
  const schema = validatePostgresSchema(options.schema);
  if (schema === "one_gate")
    throw new ImportFailure("ISOLATED_APPLICATION_SCHEMA_REQUIRED");
  privatePath(snapshot.archive, true);
  const tables = importTables();
  if (
    snapshot.tables.length !== tables.length ||
    tables.some(
      (table) =>
        !snapshot.tables.some(
          (source) =>
            source.name === table.name &&
            source.columns.join("\n") ===
              table.columns.map((column) => column.name).join("\n")
        )
    )
  )
    throw new ImportFailure("SNAPSHOT_REGISTRY_MISMATCH");
  await client.query(
    options.apply
      ? "BEGIN ISOLATION LEVEL SERIALIZABLE"
      : "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY"
  );
  const complete = async <T extends { status: string; destination: string }>(
    result: T
  ) => {
    writePrivate(path.join(snapshot.archive, "verification.json"), {
      version: 1,
      ...result,
      phase: "verified_before_commit",
      sourceHash: snapshot.sourceHash,
      tables: snapshot.tables.map(({ name, count, hash, highWater }) => ({
        name,
        count,
        hash,
        highWater,
      })),
    });
    await client.query("COMMIT");
    return result;
  };
  try {
    await client.query("SET LOCAL statement_timeout='30s'");
    if (options.apply)
      await client.query(
        "SELECT pg_advisory_xact_lock(hashtextextended($1,0))",
        [`one-gate:migration:${schema}`]
      );
    const namespace = await client.query<{ present: boolean }>(
      "SELECT EXISTS(SELECT 1 FROM pg_namespace WHERE nspname=$1) AS present",
      [schema]
    );
    let created = false;
    if (!namespace.rows[0]?.present) {
      if (!options.apply) {
        return await complete({
          status: "ready" as const,
          destination: "new_schema",
        });
      }
      await client.query(`CREATE SCHEMA ${identifier(schema)}`);
      created = true;
    }
    await client.query(
      `SET LOCAL search_path TO ${identifier(schema)}, pg_catalog`
    );
    const ownership = await client.query<{ permitted: boolean }>(
      "SELECT has_schema_privilege(current_user,$1,'USAGE') AND has_schema_privilege(current_user,$1,'CREATE') AS permitted",
      [schema]
    );
    if (!ownership.rows[0]?.permitted)
      throw new ImportFailure("DESTINATION_SCHEMA_PERMISSION_REQUIRED");
    const existing = await client.query<{
      name: string;
      kind: string;
      owned: boolean;
    }>(
      "SELECT c.relname AS name,c.relkind AS kind,pg_has_role(c.relowner,'USAGE') AS owned FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname=$1",
      [schema]
    );
    const functions = await client.query(
      "SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname=$1 LIMIT 1",
      [schema]
    );
    if (
      functions.rows.length ||
      existing.rows.some(
        (row) => !row.owned || ["v", "m", "f"].includes(row.kind)
      )
    )
      throw new ImportFailure("DESTINATION_OBJECT_REQUIRES_REVIEW");
    const emptyNamespace = existing.rows.length === 0;
    if (emptyNamespace && !options.apply) {
      return await complete({
        status: "ready" as const,
        destination: "empty_namespace",
      });
    }
    if (emptyNamespace) {
      await installEmptyNamespace(client, schema);
      // These rows were just created by genuine migrations in this transaction.
      await client.query(
        `TRUNCATE ${tables.map((table) => identifier(table.name)).join(",")}`
      );
    } else await verifyContract(client, schema);
    if (options.apply) {
      await client.query(
        "SELECT id FROM one_gate_write_guard WHERE id=1 FOR UPDATE"
      );
      await client.query(
        `LOCK TABLE ${tables.map((table) => identifier(table.name)).join(",")} IN ACCESS EXCLUSIVE MODE`
      );
    }
    const current: { count: number; hash: string }[] = [];
    for (const table of tables) current.push(await targetTable(client, table));
    const equal = current.every((table, index) => {
      const expected = snapshot.tables.find(
        (source) => source.name === tables[index].name
      )!;
      return table.count === expected.count && table.hash === expected.hash;
    });
    if (!emptyNamespace && equal) {
      for (const table of tables)
        if (
          !(await sequenceMatches(
            client,
            schema,
            table,
            snapshot.tables.find((source) => source.name === table.name)!
          ))
        )
          throw new ImportFailure("DESTINATION_SEQUENCE_MISMATCH");
      return await complete({
        status: "already_imported" as const,
        destination: "matching_snapshot",
      });
    }
    if (current.some((table) => table.count > 0))
      throw new ImportFailure("NONEMPTY_DESTINATION_REFUSED");
    if (!options.apply) {
      return await complete({
        status: "ready" as const,
        destination: "empty_business_tables",
      });
    }
    for (const table of tables) {
      const source = snapshot.tables.find(
        (entry) => entry.name === table.name
      )!;
      await copyTable(client, snapshot.archive, table, source);
      await restoreSequence(client, schema, table, source);
      const copied = await targetTable(client, table);
      if (
        copied.count !== source.count ||
        copied.hash !== source.hash ||
        !(await sequenceMatches(client, schema, table, source))
      )
        throw new ImportFailure("DESTINATION_VERIFICATION_FAILED");
    }
    await verifyContract(client, schema);
    return await complete({
      status: "imported" as const,
      destination: created ? "new_schema" : "empty_namespace",
    });
  } catch (error: unknown) {
    await client.query("ROLLBACK");
    throw error;
  }
}

export async function runImport(client: ImportClient, options: ImportOptions) {
  const snapshot = await prepareSnapshot(options, importTables());
  const result = await importSnapshot(client, snapshot, options);
  const receipt = {
    version: 1,
    ...result,
    apply: options.apply,
    committed: options.apply,
    sourceHash: snapshot.sourceHash,
    writerFreeze: "manual_precondition_not_verified",
    tables: snapshot.tables.map(({ name, count, hash, highWater }) => ({
      name,
      count,
      hash,
      highWater,
    })),
    platform: snapshot.platform,
  };
  try {
    writePrivate(path.join(snapshot.archive, "receipt.json"), receipt);
    return { ...receipt, committed: options.apply, receiptFinalized: true };
  } catch {
    // The database already committed; a receipt failure must never imply rollback.
    return { ...receipt, committed: options.apply, receiptFinalized: false };
  }
}

async function main() {
  const options = importOptions(process.argv.slice(2));
  const client = createPostgresToolClient();
  try {
    await client.connect();
    const result = await runImport(client, options);
    console.log(
      JSON.stringify({
        ok: true,
        status: result.status,
        committed: result.committed,
        sourceHash: result.sourceHash,
        tableCount: result.tables.length,
        rowCount: result.tables.reduce(
          (total, table) => total + table.count,
          0
        ),
        receiptFinalized: result.receiptFinalized,
        writerFreeze: result.writerFreeze,
      })
    );
  } finally {
    // Cleanup cannot change a transaction result already reported to the caller.
    await client.end().catch(() => undefined);
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href
) {
  void main().catch((error: unknown) => {
    console.error(
      JSON.stringify({
        ok: false,
        code: error instanceof ImportFailure ? error.code : "IMPORT_FAILED",
        committed: error instanceof ImportFailure ? false : "unknown",
        message:
          "Import did not complete; no credentials or row contents logged.",
      })
    );
    process.exitCode = 1;
  });
}

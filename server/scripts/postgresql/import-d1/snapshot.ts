import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync, constants } from "node:sqlite";
import {
  identifier,
  ImportFailure,
  normalizeRow,
  rowDigest,
  tableDigest,
  type ImportTable,
} from "./codec";

export interface SnapshotOptions {
  source?: string;
  sourceSql?: string;
  archive: string;
  archiveTables: string[];
}
export interface SnapshotTable {
  name: string;
  file: string;
  columns: string[];
  count: number;
  hash: string;
  highWater?: number;
}
export interface Snapshot {
  archive: string;
  sourceHash: string;
  tables: SnapshotTable[];
  platform: { name: string; count: number }[];
}

const checkout = fs.realpathSync(
  fileURLToPath(new URL("../../../../", import.meta.url))
);
const platformTables = new Set([
  "sqlite_sequence",
  "sqlite_stat1",
  "sqlite_stat4",
  "d1_migrations",
  "_cf_KV",
]);

/** Never accept artifacts via junctions or inside the public checkout. */
export function privatePath(input: string, existing: boolean): string {
  if (!path.isAbsolute(input))
    throw new ImportFailure("ABSOLUTE_PRIVATE_PATH_REQUIRED");
  const target = path.resolve(input);
  const relative = path.relative(checkout, target);
  if (
    !relative ||
    (!relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative))
  )
    throw new ImportFailure("CHECKOUT_ARTIFACT_REFUSED");
  let current = target;
  let first = true;
  for (;;) {
    if (fs.existsSync(current)) {
      if (fs.lstatSync(current).isSymbolicLink())
        throw new ImportFailure("SYMBOLIC_ARTIFACT_REFUSED");
    } else if (!first || existing)
      throw new ImportFailure("PRIVATE_PATH_PARENT_REQUIRED");
    const parent = path.dirname(current);
    if (parent === current) break;
    current = parent;
    first = false;
  }
  const expected = existing ? target : path.dirname(target);
  const resolved = fs.realpathSync(expected);
  const same =
    process.platform === "win32"
      ? resolved.toLowerCase() === expected.toLowerCase()
      : resolved === expected;
  if (!same) throw new ImportFailure("SYMBOLIC_ARTIFACT_REFUSED");
  return target;
}

export function writePrivate(file: string, value: unknown): void {
  fs.writeFileSync(
    file,
    JSON.stringify(
      value,
      (_key, item: unknown) => {
        if (typeof item === "bigint") return { $integer: String(item) };
        if (item instanceof Uint8Array)
          return { $bytes: Buffer.from(item).toString("base64") };
        return item;
      },
      2
    ) + "\n",
    { flag: "wx", mode: 0o600 }
  );
}

async function fileHash(file: string): Promise<string> {
  const hash = createHash("sha256");
  for await (const chunk of fs.createReadStream(file)) hash.update(chunk);
  return hash.digest("hex");
}

function materializeSql(source: string, target: string): void {
  const database = new DatabaseSync(target, {
    allowExtension: false,
    enableForeignKeyConstraints: false,
  });
  try {
    if (
      !("setAuthorizer" in database) ||
      typeof database.setAuthorizer !== "function"
    )
      throw new ImportFailure("NODE_24_10_REQUIRED");
    const authorization: Record<string, number> = constants;
    database.setAuthorizer(
      (action: number, first: string | null, second: string | null) => {
        if (
          [
            authorization.SQLITE_ATTACH,
            authorization.SQLITE_DETACH,
            authorization.SQLITE_CREATE_VTABLE,
          ].includes(action)
        )
          return authorization.SQLITE_DENY;
        if (
          action === authorization.SQLITE_PRAGMA &&
          !["foreign_keys", "defer_foreign_keys"].includes(first ?? "")
        )
          return authorization.SQLITE_DENY;
        if (
          action === authorization.SQLITE_FUNCTION &&
          ![
            "strftime",
            "unixepoch",
            "floor",
            "substr",
            "current_timestamp",
            "coalesce",
            "json",
            "json_valid",
            "length",
            // Export string escapes and source CHECKs use these pure functions.
            "replace",
            "char",
            "glob",
          ].includes((second ?? "").toLowerCase())
        )
          return authorization.SQLITE_DENY;
        return authorization.SQLITE_OK;
      }
    );
    database.exec(fs.readFileSync(source, "utf8"));
    if ("isTransaction" in database && database.isTransaction)
      throw new ImportFailure("UNCOMMITTED_SQL_EXPORT");
  } finally {
    database.close();
  }
}

function statement(database: DatabaseSync, query: string) {
  const result = database.prepare(query);
  result.setReadBigInts(true);
  return result;
}

/** The input is archived before validation; no source schema SQL reaches PostgreSQL. */
export async function prepareSnapshot(
  options: SnapshotOptions,
  tables: ImportTable[]
): Promise<Snapshot> {
  if (Boolean(options.source) === Boolean(options.sourceSql))
    throw new ImportFailure("ONE_SNAPSHOT_SOURCE_REQUIRED");
  const source = privatePath(options.source ?? options.sourceSql!, true);
  if (!fs.statSync(source).isFile())
    throw new ImportFailure("REGULAR_SNAPSHOT_FILE_REQUIRED");
  const archive = privatePath(options.archive, false);
  if (fs.existsSync(archive))
    throw new ImportFailure("NEW_PRIVATE_ARCHIVE_REQUIRED");
  if (
    options.source &&
    ["-wal", "-journal", "-shm"].some((suffix) =>
      fs.existsSync(source + suffix)
    )
  )
    throw new ImportFailure("SEALED_SQLITE_BACKUP_REQUIRED");
  fs.mkdirSync(archive, { mode: 0o700 });
  const sourceHash = await fileHash(source);
  const snapshotFile = path.join(archive, "snapshot.sqlite");
  if (options.sourceSql) {
    const sqlFile = path.join(archive, "source.sql");
    fs.copyFileSync(source, sqlFile, fs.constants.COPYFILE_EXCL);
    fs.chmodSync(sqlFile, 0o600);
    if ((await fileHash(sqlFile)) !== sourceHash)
      throw new ImportFailure("SNAPSHOT_COPY_MISMATCH");
    materializeSql(sqlFile, snapshotFile);
  } else fs.copyFileSync(source, snapshotFile, fs.constants.COPYFILE_EXCL);
  fs.chmodSync(snapshotFile, 0o600);
  if ((await fileHash(source)) !== sourceHash)
    throw new ImportFailure("SOURCE_CHANGED_DURING_CAPTURE");
  if (options.source && (await fileHash(snapshotFile)) !== sourceHash)
    throw new ImportFailure("SNAPSHOT_COPY_MISMATCH");
  const database = new DatabaseSync(snapshotFile, {
    readOnly: true,
    allowExtension: false,
  });
  const result: Snapshot = { archive, sourceHash, tables: [], platform: [] };
  try {
    database.exec("PRAGMA query_only=ON; PRAGMA trusted_schema=OFF;");
    const integrity = statement(database, "PRAGMA integrity_check").all();
    if (integrity.length !== 1 || Object.values(integrity[0])[0] !== "ok")
      throw new ImportFailure("SQLITE_INTEGRITY_FAILED");
    if (statement(database, "PRAGMA foreign_key_check").all().length)
      throw new ImportFailure("SQLITE_FOREIGN_KEY_FAILED");
    const schema = statement(
      database,
      "SELECT type,name,tbl_name,sql FROM sqlite_schema ORDER BY type,name"
    ).all();
    const sourceTables = schema
      .filter((row) => row.type === "table")
      .map((row) => String(row.name));
    const extra = sourceTables.filter(
      (name) => !tables.some((table) => table.name === name)
    );
    if (
      extra.some(
        (name) =>
          !platformTables.has(name) && !options.archiveTables.includes(name)
      )
    )
      throw new ImportFailure("UNCLASSIFIED_SOURCE_TABLE");
    if (options.archiveTables.some((name) => !extra.includes(name)))
      throw new ImportFailure("INVALID_ARCHIVE_CLASSIFICATION");
    if (schema.some((row) => row.type === "view" || row.type === "trigger"))
      throw new ImportFailure("SOURCE_VIEW_OR_TRIGGER_REQUIRES_REVIEW");
    if (tables.some((table) => !sourceTables.includes(table.name)))
      throw new ImportFailure("MISSING_SOURCE_TABLE");
    const sequences = sourceTables.includes("sqlite_sequence")
      ? statement(database, "SELECT name,seq FROM sqlite_sequence").all()
      : [];
    for (const [index, name] of extra.entries()) {
      const rows = statement(
        database,
        `SELECT * FROM "${name.replaceAll('"', '""')}"`
      ).all();
      writePrivate(path.join(archive, `platform-${index}.json`), {
        name,
        rows,
      });
      result.platform.push({ name, count: rows.length });
    }
    writePrivate(path.join(archive, "schema.json"), schema);
    for (const table of tables) {
      const columns = statement(
        database,
        "SELECT name,type,hidden FROM pragma_table_xinfo(?)"
      ).all(table.name);
      if (
        columns.some((column) => column.hidden !== 0n) ||
        columns
          .map((column) => String(column.name))
          .sort()
          .join("\n") !==
          table.columns
            .map((column) => column.name)
            .sort()
            .join("\n")
      )
        throw new ImportFailure("SOURCE_COLUMN_SET_MISMATCH");
      for (const column of table.columns) {
        const declared = String(
          columns.find((source) => source.name === column.name)?.type
        ).toUpperCase();
        const expected = ["integer", "boolean"].includes(column.kind)
          ? /INT/
          : column.kind === "float"
            ? /REAL|FLOA|DOUB/
            : /CHAR|CLOB|TEXT/;
        if (!expected.test(declared))
          throw new ImportFailure("SOURCE_COLUMN_TYPE_MISMATCH");
      }
      const file = `${table.name}.jsonl`;
      const descriptor = fs.openSync(path.join(archive, file), "wx", 0o600);
      const hashes: string[] = [];
      const identity = table.columns.findIndex((column) => column.identity);
      let highWater = 0;
      try {
        const utf8Columns = table.columns
          .flatMap((column, index) =>
            ["text", "json-text", "jsonb"].includes(column.kind)
              ? [`,hex(${identifier(column.name)}) AS "__import_utf8_${index}"`]
              : []
          )
          .join("");
        for (const row of statement(
          database,
          `SELECT ${table.columns.map((column) => identifier(column.name)).join(",")}${utf8Columns} FROM ${identifier(table.name)}`
        ).iterate()) {
          for (const [index, column] of table.columns.entries()) {
            const value = row[column.name];
            if (
              typeof value === "string" &&
              ["text", "json-text", "jsonb"].includes(column.kind) &&
              Buffer.from(value, "utf8").toString("hex").toUpperCase() !==
                row[`__import_utf8_${index}`]
            )
              throw new ImportFailure("INVALID_SOURCE_UTF8");
          }
          const normalized = normalizeRow(row, table);
          if (identity >= 0)
            highWater = Math.max(highWater, Number(normalized[identity]));
          hashes.push(rowDigest(normalized));
          fs.writeSync(descriptor, JSON.stringify(normalized) + "\n");
        }
      } finally {
        fs.closeSync(descriptor);
      }
      if (identity >= 0) {
        const prior =
          sequences.find((row) => row.name === table.name)?.seq ?? 0n;
        if (
          typeof prior !== "bigint" ||
          prior < 0n ||
          prior > BigInt(Number.MAX_SAFE_INTEGER)
        )
          throw new ImportFailure("UNSAFE_SOURCE_SEQUENCE");
        highWater = Math.max(highWater, Number(prior));
      }
      result.tables.push({
        name: table.name,
        file,
        columns: table.columns.map((column) => column.name),
        count: hashes.length,
        hash: tableDigest(hashes),
        ...(identity >= 0 ? { highWater } : {}),
      });
    }
    writePrivate(path.join(archive, "snapshot-manifest.json"), {
      version: 1,
      sourceHash,
      writerFreeze: "manual_precondition_not_verified",
      tables: result.tables,
      platform: result.platform,
    });
    return result;
  } finally {
    database.close();
  }
}

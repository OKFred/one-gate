import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { Client } from "pg";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from "vitest";
import {
  importOptions,
  importSnapshot,
  runImport,
} from "../../../scripts/postgresql/import-d1";
import {
  identifier,
  importTables,
  normalizeValue,
} from "../../../scripts/postgresql/import-d1/codec";
import {
  prepareSnapshot,
  privatePath,
} from "../../../scripts/postgresql/import-d1/snapshot";
import { migratePostgres } from "../../../scripts/postgresql/migrate";

const tables = importTables();
const temporaryRoot = fs.realpathSync(os.tmpdir());
const privateRoot = fs.mkdtempSync(
  path.join(temporaryRoot, "one-gate-d1-import-tests-")
);
let fileCounter = 0;
const nextFile = (name: string) =>
  path.join(privateRoot, `${fileCounter++}-${name}`);
const nextArchive = () => nextFile("archive");

function fixtureStatements(): string[] {
  return tables.map((table) => {
    const columns = table.columns.map((column) => {
      const type =
        column.kind === "integer" || column.kind === "boolean"
          ? "INTEGER"
          : column.kind === "float"
            ? "REAL"
            : "TEXT";
      if (column.identity)
        return `${identifier(column.name)} INTEGER PRIMARY KEY AUTOINCREMENT`;
      return `${identifier(column.name)} ${type}${column.nullable ? "" : " NOT NULL"}`;
    });
    if (!table.columns.some((column) => column.identity))
      columns.push(`PRIMARY KEY (${table.primary.map(identifier).join(",")})`);
    return `CREATE TABLE ${identifier(table.name)} (${columns.join(",")})`;
  });
}

function insert(
  database: DatabaseSync,
  name: string,
  changes: Record<string, string | number | null>
) {
  const table = tables.find((item) => item.name === name)!;
  const values = table.columns.map((column) => {
    if (column.name in changes) return changes[column.name];
    if (column.nullable) return null;
    if (column.kind === "integer") return column.identity ? 1 : 1000;
    if (column.kind === "float") return 1.25;
    if (column.kind === "boolean") return 0;
    if (column.kind === "jsonb" || column.kind === "json-text") return "{}";
    return "synthetic";
  });
  database
    .prepare(
      `INSERT INTO ${identifier(name)} (${table.columns.map((column) => identifier(column.name)).join(",")}) VALUES (${values.map(() => "?").join(",")})`
    )
    .run(...values);
}

function fixture(populated = true): string {
  const source = nextFile("source.sqlite");
  const database = new DatabaseSync(source);
  try {
    database.exec(fixtureStatements().join(";"));
    database.exec(
      "CREATE TABLE d1_migrations(id INTEGER PRIMARY KEY,name TEXT); INSERT INTO d1_migrations VALUES(1,'synthetic-migration');"
    );
    if (populated) {
      insert(database, "mail_account", {
        id: 9000,
        mail_address: "deleted@example.test",
        scope: "sys",
      });
      database.exec("DELETE FROM mail_account WHERE id=9000");
      insert(database, "mail_account", {
        id: 7,
        mail_address: "sender@example.test",
        password: "private-row-sentinel",
        nickname: "Synthetic Sender",
        scope: "sys",
        port: 465,
        create_time_utc: 123456789,
      });
      insert(database, "system_user_oauth", {
        id: 11,
        user_id: 7,
        provider: "synthetic",
        provider_id: "subject",
        scopes: '[ "read", "write" ]',
        encrypted_profile: "v1.synthetic.ciphertext",
        create_time_utc: 123456790,
      });
      insert(database, "base_sys_config", {
        id: 12,
        namespace: "synthetic",
        config_key: "retained",
        config_value: '{"z":[true,null],"a":7}',
      });
      insert(database, "personal_income_records", {
        id: 13,
        source_category: "salary",
        amount: 1.2345678901234567,
      });
    }
  } finally {
    database.close();
  }
  return source;
}

afterAll(() => {
  const relative = path.relative(temporaryRoot, path.resolve(privateRoot));
  if (!/^one-gate-d1-import-tests-[A-Za-z0-9_-]+$/.test(relative))
    throw new Error("Unexpected private fixture directory");
  fs.rmSync(privateRoot, { recursive: true, force: true });
});

describe("D1 import source boundary", () => {
  it("requires explicit private paths and an isolated schema without ambiguous options", () => {
    const args = [
      `--source=${nextFile("source.sqlite")}`,
      `--archive=${nextArchive()}`,
      "--schema=one_gate_rehearsal",
    ];
    expect(importOptions(args).apply).toBe(false);
    expect(() => importOptions([...args, "--apply", "--apply"])).toThrow(
      "DUPLICATE_ARGUMENT"
    );
    expect(() =>
      importOptions(
        args.map((arg) =>
          arg.startsWith("--schema=") ? "--schema=one_gate" : arg
        )
      )
    ).toThrow("ISOLATED_APPLICATION_SCHEMA_REQUIRED");
    expect(() =>
      importOptions([...args, `--source-sql=${nextFile("source.sql")}`])
    ).toThrow("SOURCE_ARCHIVE_SCHEMA_REQUIRED");
    expect(() => privatePath("relative.sqlite", true)).toThrow(
      "ABSOLUTE_PRIVATE_PATH_REQUIRED"
    );
    expect(() => privatePath(path.resolve("unsafe.sqlite"), false)).toThrow(
      "CHECKOUT_ARTIFACT_REFUSED"
    );
  });

  it("refuses snapshots and artifact directories reached through symbolic links", async () => {
    const source = fixture(false);
    const link = nextFile("linked-directory");
    fs.symlinkSync(
      path.dirname(source),
      link,
      process.platform === "win32" ? "junction" : "dir"
    );
    expect(() =>
      privatePath(path.join(link, path.basename(source)), true)
    ).toThrow("SYMBOLIC_ARTIFACT_REFUSED");
    expect(() => privatePath(path.join(link, "archive"), false)).toThrow(
      "SYMBOLIC_ARTIFACT_REFUSED"
    );
  });

  it.each(["missing-table", "missing-column", "extra-column", "wrong-type"])(
    "refuses an old or unclassified business schema: %s",
    async (change) => {
      const source = fixture(false);
      const database = new DatabaseSync(source);
      database.exec(
        change === "missing-table"
          ? "DROP TABLE mail_template"
          : change === "missing-column"
            ? "ALTER TABLE mail_account DROP COLUMN port"
            : change === "wrong-type"
              ? "ALTER TABLE mail_account DROP COLUMN port; ALTER TABLE mail_account ADD COLUMN port TEXT"
              : "ALTER TABLE mail_account ADD COLUMN extra_private_value TEXT"
      );
      database.close();
      await expect(
        prepareSnapshot(
          { source, archive: nextArchive(), archiveTables: [] },
          tables
        )
      ).rejects.toThrow(
        change === "missing-table"
          ? "MISSING_SOURCE_TABLE"
          : change === "wrong-type"
            ? "SOURCE_COLUMN_TYPE_MISMATCH"
            : "SOURCE_COLUMN_SET_MISMATCH"
      );
    }
  );

  it("archives explicit retired/platform tables and refuses unknown extras by default", async () => {
    const source = fixture(false);
    const database = new DatabaseSync(source);
    database.exec(
      "CREATE TABLE retired_fixture(id INTEGER,payload BLOB); INSERT INTO retired_fixture VALUES(7,X'0102');"
    );
    database.close();
    await expect(
      prepareSnapshot(
        { source, archive: nextArchive(), archiveTables: [] },
        tables
      )
    ).rejects.toThrow("UNCLASSIFIED_SOURCE_TABLE");
    const archive = nextArchive();
    const snapshot = await prepareSnapshot(
      { source, archive, archiveTables: ["retired_fixture"] },
      tables
    );
    expect(snapshot.platform).toContainEqual({
      name: "retired_fixture",
      count: 1,
    });
    expect(snapshot.platform).toContainEqual({
      name: "d1_migrations",
      count: 1,
    });
    expect(
      fs.readFileSync(path.join(archive, "schema.json"), "utf8")
    ).toContain("retired_fixture");
    expect(
      fs.readFileSync(path.join(archive, "snapshot-manifest.json"), "utf8")
    ).not.toContain("private-row-sentinel");
  });

  it("materializes SQL only in isolated SQLite and refuses ATTACH or file functions", async () => {
    const safe = nextFile("safe.sql");
    fs.writeFileSync(
      safe,
      [
        "PRAGMA foreign_keys=OFF",
        ...fixtureStatements(),
        "CREATE TABLE retired_fixture (timestamp_ms INTEGER DEFAULT (CAST(substr(strftime('%f', 'now'), 4, 3) AS INTEGER)), created_at TEXT DEFAULT CURRENT_TIMESTAMP)",
        "INSERT INTO retired_fixture DEFAULT VALUES",
      ].join(";\n") + ";\n"
    );
    expect(
      (
        await prepareSnapshot(
          {
            sourceSql: safe,
            archive: nextArchive(),
            archiveTables: ["retired_fixture"],
          },
          tables
        )
      ).tables
    ).toHaveLength(71);
    for (const sql of [
      "ATTACH DATABASE ':memory:' AS escaped;",
      "SELECT writefile('escaped','private');",
    ]) {
      const invalid = nextFile("unsafe.sql");
      fs.writeFileSync(invalid, sql);
      await expect(
        prepareSnapshot(
          { sourceSql: invalid, archive: nextArchive(), archiveTables: [] },
          tables
        )
      ).rejects.toThrow();
    }
  });

  it("restores multiline export strings and evaluates pure GLOB schema checks", async () => {
    const source = nextFile("multiline.sql");
    fs.writeFileSync(
      source,
      fixtureStatements()
        .map((statement) =>
          statement.startsWith('CREATE TABLE "mail_account"')
            ? statement.slice(0, -1) + ", CHECK (nickname NOT GLOB '*[0-9]*'))"
            : statement
        )
        .join(";\n") +
        ";\nINSERT INTO mail_account(id,mail_address,password,nickname,host,port,is_enabled,scope,creator_id,create_time_utc) " +
        "VALUES(7,'sender@example.test','synthetic',replace('first\\nsecond\\rthird','\\n',char(10)),'example.test',465,1,'sys',11,1000);\n" +
        "UPDATE mail_account SET nickname=replace(nickname,'\\r',char(13));\n"
    );
    const snapshot = await prepareSnapshot(
      { sourceSql: source, archive: nextArchive(), archiveTables: [] },
      tables
    );
    const table = snapshot.tables.find((row) => row.name === "mail_account")!;
    const row: unknown[] = JSON.parse(
      fs.readFileSync(path.join(snapshot.archive, table.file), "utf8").trim()
    );
    expect(row[table.columns.indexOf("nickname")]).toBe("first\nsecond\rthird");
  });

  it("rejects unsafe numbers, invalid booleans/JSON, NULs and invalid source UTF-8", async () => {
    const base = { name: "synthetic", nullable: false, identity: false };
    for (const value of [9007199254740992n, "9007199254740993", 1.5])
      expect(() =>
        normalizeValue(value, { ...base, kind: "integer" })
      ).toThrow();
    expect(() => normalizeValue(2n, { ...base, kind: "boolean" })).toThrow(
      "INVALID_BOOLEAN"
    );
    expect(() => normalizeValue(Infinity, { ...base, kind: "float" })).toThrow(
      "UNSAFE_FLOAT"
    );
    expect(() =>
      normalizeValue('{"a":9007199254740993}', { ...base, kind: "jsonb" })
    ).toThrow("UNSAFE_JSON_NUMBER");
    expect(() =>
      normalizeValue("not JSON", { ...base, kind: "json-text" })
    ).toThrow("INVALID_JSON_VALUE");
    expect(() =>
      normalizeValue("nul\0value", { ...base, kind: "text" })
    ).toThrow("INVALID_TEXT");
    const source = fixture();
    const database = new DatabaseSync(source);
    database.exec("UPDATE mail_account SET nickname=CAST(X'80' AS TEXT)");
    database.close();
    await expect(
      prepareSnapshot(
        { source, archive: nextArchive(), archiveTables: [] },
        tables
      )
    ).rejects.toThrow("INVALID_SOURCE_UTF8");
  });
});

describe.skipIf(!process.env.ONE_GATE_TEST_POSTGRES_URL)(
  "D1 import into real loopback PostgreSQL",
  () => {
    let client: Client;
    let schema: string;
    beforeAll(async () => {
      const target = new URL(process.env.ONE_GATE_TEST_POSTGRES_URL!);
      if (
        !["postgres:", "postgresql:"].includes(target.protocol) ||
        !["localhost", "127.0.0.1", "[::1]"].includes(target.hostname)
      )
        throw new Error("Import tests require a loopback database");
      client = new Client({ connectionString: target.href });
      await client.connect();
    });
    beforeEach(() => {
      schema = `one_gate_d1_import_${randomUUID().replaceAll("-", "").slice(0, 12)}`;
    });
    afterEach(async () => {
      if (!client) return;
      await client.query("ROLLBACK");
      if (!/^one_gate_d1_import_[a-f0-9]{12}$/.test(schema))
        throw new Error("Unexpected import test schema");
      await client.query(`DROP SCHEMA IF EXISTS ${identifier(schema)} CASCADE`);
    });
    afterAll(async () => {
      await client?.end();
    });
    const options = (source: string, apply: boolean) => ({
      source,
      archive: nextArchive(),
      archiveTables: [],
      schema,
      apply,
    });
    const exists = async () =>
      (
        await client.query<{ present: boolean }>(
          "SELECT EXISTS(SELECT 1 FROM pg_namespace WHERE nspname=$1) AS present",
          [schema]
        )
      ).rows[0].present;

    it("preflights without creating a PG schema and writes only a private count/hash receipt", async () => {
      const source = fixture();
      const input = options(source, false);
      const receipt = await runImport(client, input);
      expect(receipt.status).toBe("ready");
      expect(await exists()).toBe(false);
      expect(receipt.tables).toHaveLength(71);
      const report = fs.readFileSync(
        path.join(input.archive, "receipt.json"),
        "utf8"
      );
      expect(report).not.toContain("private-row-sentinel");
      expect(report).toContain("manual_precondition_not_verified");
    });

    it("imports IDs, ciphertext, booleans, JSON modes and floats; verifies repeats and deleted-ID high water", async () => {
      const source = fixture();
      expect((await runImport(client, options(source, true))).status).toBe(
        "imported"
      );
      await client.query(`SET search_path TO ${identifier(schema)},pg_catalog`);
      expect(
        (
          await client.query(
            "SELECT id::text,password,is_enabled,create_time_utc::text FROM mail_account"
          )
        ).rows
      ).toEqual([
        {
          id: "7",
          password: "private-row-sentinel",
          is_enabled: false,
          create_time_utc: "123456789",
        },
      ]);
      expect(
        (
          await client.query(
            "SELECT scopes,encrypted_profile FROM system_user_oauth"
          )
        ).rows[0]
      ).toEqual({
        scopes: '[ "read", "write" ]',
        encrypted_profile: "v1.synthetic.ciphertext",
      });
      expect(
        (await client.query("SELECT config_value FROM base_sys_config")).rows[0]
          .config_value
      ).toEqual({ a: 7, z: [true, null] });
      expect(
        (await client.query("SELECT amount FROM personal_income_records"))
          .rows[0].amount
      ).toBe(1.2345678901234567);
      expect((await runImport(client, options(source, true))).status).toBe(
        "already_imported"
      );
      expect(
        (
          await client.query(
            "SELECT nextval(pg_get_serial_sequence('mail_account','id'))::text AS id"
          )
        ).rows[0].id
      ).toBe("9001");
      await expect(runImport(client, options(source, true))).rejects.toThrow(
        "DESTINATION_SEQUENCE_MISMATCH"
      );
    });

    it("accepts a precreated genuinely empty schema and never overwrites differing destination rows", async () => {
      await client.query(`CREATE SCHEMA ${identifier(schema)}`);
      const source = fixture();
      expect((await runImport(client, options(source, true))).status).toBe(
        "imported"
      );
      await client.query(`SET search_path TO ${identifier(schema)},pg_catalog`);
      await client.query(
        "UPDATE mail_account SET nickname='changed-on-target'"
      );
      await expect(runImport(client, options(source, true))).rejects.toThrow(
        "NONEMPTY_DESTINATION_REFUSED"
      );
      expect(
        (await client.query("SELECT nickname FROM mail_account")).rows[0]
          .nickname
      ).toBe("changed-on-target");
    });

    it.each([false, true])(
      "refuses a current empty business schema with its guard singleton missing (apply=%s)",
      async (apply) => {
        await migratePostgres(client, { schema, apply: true });
        await client.query(
          `SET search_path TO ${identifier(schema)},pg_catalog`
        );
        await client.query(
          `TRUNCATE ${tables.map((table) => identifier(table.name)).join(",")}`
        );
        await client.query("DELETE FROM one_gate_write_guard");
        const markers = (
          await client.query(
            "SELECT * FROM _one_gate_pg_migrations ORDER BY id"
          )
        ).rows;
        const input = options(fixture(), apply);
        await expect(runImport(client, input)).rejects.toThrow(
          "PostgreSQL write guard is not initialized"
        );
        expect(
          (
            await client.query(
              `SELECT sum(rows)::text AS count FROM (${tables
                .map(
                  (table) =>
                    `SELECT count(*) AS rows FROM ${identifier(table.name)}`
                )
                .join(" UNION ALL ")}) AS business_rows`
            )
          ).rows[0].count
        ).toBe("0");
        expect(
          (await client.query("SELECT * FROM one_gate_write_guard")).rows
        ).toEqual([]);
        expect(
          (
            await client.query(
              "SELECT * FROM _one_gate_pg_migrations ORDER BY id"
            )
          ).rows
        ).toEqual(markers);
        expect(fs.existsSync(path.join(input.archive, "receipt.json"))).toBe(
          false
        );
      }
    );

    it("imports a precreated namespace with schema-only privileges and leaves a separate schema untouched", async () => {
      const suffix = randomUUID().replaceAll("-", "").slice(0, 12);
      const role = `one_gate_import_role_${suffix}`;
      const other = `one_gate_import_control_${suffix}`;
      await client.query(`CREATE ROLE ${identifier(role)} NOLOGIN`);
      try {
        await client.query(`CREATE SCHEMA ${identifier(schema)}`);
        await client.query(
          `GRANT USAGE,CREATE ON SCHEMA ${identifier(schema)} TO ${identifier(role)}`
        );
        await client.query(`CREATE SCHEMA ${identifier(other)}`);
        await client.query(
          `CREATE TABLE ${identifier(other)}.retained(id integer PRIMARY KEY,note text)`
        );
        await client.query(
          `INSERT INTO ${identifier(other)}.retained VALUES(7,'untouched')`
        );
        await client.query(`SET ROLE ${identifier(role)}`);
        expect(
          (
            await client.query(
              "SELECT has_database_privilege(current_user,current_database(),'CREATE') AS allowed"
            )
          ).rows[0].allowed
        ).toBe(false);
        expect((await runImport(client, options(fixture(), true))).status).toBe(
          "imported"
        );
        await client.query("RESET ROLE");
        expect(
          (await client.query(`SELECT * FROM ${identifier(other)}.retained`))
            .rows
        ).toEqual([{ id: 7, note: "untouched" }]);
      } finally {
        await client.query("RESET ROLE");
        await client.query(
          `DROP SCHEMA IF EXISTS ${identifier(schema)} CASCADE`
        );
        await client.query(
          `DROP SCHEMA IF EXISTS ${identifier(other)} CASCADE`
        );
        await client.query(`DROP ROLE ${identifier(role)}`);
      }
    });

    it("rolls back a newly installed schema when target constraints reject source rows", async () => {
      const source = fixture();
      const database = new DatabaseSync(source);
      insert(database, "mail_account", {
        id: 8,
        mail_address: "sender@example.test",
        scope: "sys",
      });
      database.close();
      await expect(runImport(client, options(source, true))).rejects.toThrow();
      expect(await exists()).toBe(false);
    });

    it("rolls back rows and sequence restart on a tampered late archive without changing real ledger markers", async () => {
      await migratePostgres(client, { schema, apply: true });
      await client.query(`SET search_path TO ${identifier(schema)},pg_catalog`);
      await client.query(
        `TRUNCATE ${tables.map((table) => identifier(table.name)).join(",")}`
      );
      const before = (
        await client.query(
          "SELECT last_value::text,is_called FROM system_menu_id_seq"
        )
      ).rows;
      const markers = (
        await client.query("SELECT * FROM _one_gate_pg_migrations ORDER BY id")
      ).rows;
      const snapshot = await prepareSnapshot(
        { source: fixture(), archive: nextArchive(), archiveTables: [] },
        tables
      );
      const last = snapshot.tables.at(-1)!;
      fs.appendFileSync(
        path.join(snapshot.archive, last.file),
        "not valid JSON\n"
      );
      await expect(
        importSnapshot(client, snapshot, { schema, apply: true })
      ).rejects.toThrow("ARCHIVE_ROW_INVALID");
      expect(
        (await client.query("SELECT count(*)::text AS count FROM mail_account"))
          .rows[0].count
      ).toBe("0");
      expect(
        (
          await client.query(
            "SELECT last_value::text,is_called FROM system_menu_id_seq"
          )
        ).rows
      ).toEqual(before);
      expect(
        (
          await client.query(
            "SELECT * FROM _one_gate_pg_migrations ORDER BY id"
          )
        ).rows
      ).toEqual(markers);
    });

    it("refuses altered row counts and never logs source values or connection details from the CLI", async () => {
      const source = fixture();
      const snapshot = await prepareSnapshot(
        { source, archive: nextArchive(), archiveTables: [] },
        tables
      );
      snapshot.tables.find((table) => table.name === "mail_account")!.count++;
      await expect(
        importSnapshot(client, snapshot, { schema, apply: true })
      ).rejects.toThrow("ARCHIVE_TAMPERED");
      expect(await exists()).toBe(false);
      const invalid = new DatabaseSync(source);
      invalid.exec("ALTER TABLE mail_account ADD COLUMN private_extra TEXT");
      invalid.close();
      const command = spawnSync(
        process.execPath,
        [
          "--import",
          "tsx",
          fileURLToPath(
            new URL("../../../scripts/postgresql/import-d1.ts", import.meta.url)
          ),
          `--source=${source}`,
          `--archive=${nextArchive()}`,
          `--schema=${schema}`,
        ],
        {
          cwd: fileURLToPath(new URL("../../../", import.meta.url)),
          env: {
            ...process.env,
            DATABASE_URL: process.env.ONE_GATE_TEST_POSTGRES_URL,
          },
          encoding: "utf8",
        }
      );
      expect(command.status).toBe(1);
      expect(command.stdout + command.stderr).not.toContain(
        "private-row-sentinel"
      );
      expect(command.stdout + command.stderr).not.toContain(
        process.env.ONE_GATE_TEST_POSTGRES_URL
      );
      expect(command.stderr).toContain("SOURCE_COLUMN_SET_MISMATCH");
    });

    it("rolls back if its private verification artifact cannot be created before COMMIT", async () => {
      const snapshot = await prepareSnapshot(
        { source: fixture(), archive: nextArchive(), archiveTables: [] },
        tables
      );
      fs.writeFileSync(
        path.join(snapshot.archive, "verification.json"),
        "occupied",
        { flag: "wx" }
      );
      await expect(
        importSnapshot(client, snapshot, { schema, apply: true })
      ).rejects.toThrow();
      expect(await exists()).toBe(false);
    });

    it("reports a committed import when post-COMMIT receipt finalization fails", async () => {
      const input = options(fixture(), true);
      const wrapped = {
        query: new Proxy(client.query, {
          apply(target, _receiver, args) {
            const pending = Reflect.apply(target, client, args);
            if (args[0] !== "COMMIT") return pending;
            return Promise.resolve(pending).then((result) => {
              fs.mkdirSync(path.join(input.archive, "receipt.json"));
              return result;
            });
          },
        }),
      };
      const result = await runImport(wrapped, input);
      expect(result).toMatchObject({
        status: "imported",
        committed: true,
        receiptFinalized: false,
      });
      expect(await exists()).toBe(true);
      expect(
        JSON.parse(
          fs.readFileSync(path.join(input.archive, "verification.json"), "utf8")
        ).phase
      ).toBe("verified_before_commit");
    });
  }
);

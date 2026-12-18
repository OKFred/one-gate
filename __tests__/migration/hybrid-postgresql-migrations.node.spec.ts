import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { Client } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  assertPostgresSchema,
  migratePostgres,
  postgresCatalogFingerprint,
  postgresMigrations,
} from '../../tooling/backend/postgresql/migrate';
import { postgresTableNames } from '../../tooling/backend/postgresql/generate';
import { userOauthTable } from '@hodor/admin/system/user/schema.pg';
import { READY_MIGRATION_ID, validatePostgresSchema } from '@hodor/core/db/postgresql/runtime';

const migration = postgresMigrations[6];
const runtimeMigration = postgresMigrations[7];
const mailMigration = postgresMigrations[8];
const runtimeTables = ['one_gate_background_lease', 'one_gate_job_execution'];
const configured = Boolean(process.env.ONE_GATE_TEST_POSTGRES_URL);

describe('full-business PostgreSQL migration registration', () => {
  it('keeps the runtime and metadata synchronization pinned to the latest migration', () => {
    expect(READY_MIGRATION_ID).toBe(postgresMigrations.at(-1)?.id);
  });

  it('preserves every prior migration checksum and adds exactly the missing tables', () => {
    expect(postgresMigrations.slice(0, 6).map(({ checksum }) => checksum)).toEqual([
      '1bf0cdcce6ca2a9d5888a96f243eeca079e79ad900a0b5c6c59cc742bea5a601',
      '66c51526a8c808f51de42b71de0fe3fd989eb326c4e9a7ddabe4ff7e0168884e',
      'ebcd2cb61eb871edbf6825951a66007e5efa4fa9df89364cfe7f75554f50033d',
      'fbc4771c2c7af7f9a3c0d6e811b234a70f777da5cf49cb7bcf32003671f87b66',
      'd3d128c4a360935762f2cbdb508736a770f01d158beb4a648fbc742cdce5c82c',
      '3e1cf0c766c241100ad65dcb884554a4e45dc5db38961fd2752daec92984394c',
    ]);
    expect(migration.id).toBe('0007_full_business');
    const added = [...migration.sql.matchAll(/^CREATE TABLE "([a-z0-9_]+)" \(/gm)]
      .map((match) => match[1])
      .sort();
    expect(added).toHaveLength(41);
    expect(added).toEqual(
      migration.tableNames.filter((name) => !postgresMigrations[5].tableNames.includes(name)),
    );
    expect(migration.tableNames).toHaveLength(72);
    expect(migration.tableNames).toEqual(
      runtimeMigration.tableNames.filter((name) => !runtimeTables.includes(name)),
    );
    expect(migration.sql).not.toMatch(/^(?:DROP|TRUNCATE|INSERT|UPDATE|DELETE)\b/m);
    for (const match of migration.sql.matchAll(/^ALTER TABLE "([a-z0-9_]+)"/gm)) {
      expect(added).toContain(match[1]);
    }
  });
  it('adds only runtime infrastructure in 0008 after the complete 0007 business contract', () => {
    expect(runtimeMigration.id).toBe('0008_hybrid_runtime');
    const added = [...runtimeMigration.sql.matchAll(/^CREATE TABLE "([a-z0-9_]+)" \(/gm)]
      .map((match) => match[1])
      .sort();
    expect(added).toEqual(runtimeTables);
    expect(
      runtimeMigration.tableNames.filter((name) => !migration.tableNames.includes(name)),
    ).toEqual(runtimeTables);
    expect(runtimeMigration.tableNames).toEqual(
      mailMigration.tableNames.filter(
        (name) => !['mail_read_state', 'mail_read_message'].includes(name),
      ),
    );
    expect(runtimeMigration.tableNames).toHaveLength(74);
    expect(runtimeMigration.sql).not.toMatch(/^(?:DROP|TRUNCATE|INSERT|UPDATE|DELETE)\b/m);
  });
});

describe.skipIf(!configured)('full-business PostgreSQL upgrade safety', () => {
  let client: Client;
  let schema: string;

  beforeAll(async () => {
    const target = new URL(process.env.ONE_GATE_TEST_POSTGRES_URL!);
    if (
      !['postgres:', 'postgresql:'].includes(target.protocol) ||
      !['localhost', '127.0.0.1', '[::1]'].includes(target.hostname)
    ) {
      throw new Error('Hybrid migration tests require a loopback database');
    }
    client = new Client({ connectionString: target.href });
    await client.connect();
  });

  beforeEach(() => {
    schema = validatePostgresSchema(
      `one_gate_hybrid_migrations_${randomUUID().replaceAll('-', '').slice(0, 12)}`,
    );
  });

  afterEach(async () => {
    if (!client) return;
    await client.query('ROLLBACK');
    if (!/^one_gate_hybrid_migrations_[a-f0-9]{12}$/.test(schema)) {
      throw new Error('Unexpected hybrid migration test schema');
    }
    await client.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
  });

  afterAll(async () => {
    await client?.end();
  });

  async function enter() {
    await client.query(`SET search_path TO "${schema}", pg_catalog`);
  }

  async function installPreviousSchema(stages = 6) {
    await client.query('BEGIN');
    try {
      await client.query(`CREATE SCHEMA "${schema}"`);
      await client.query(`SET LOCAL search_path TO "${schema}", pg_catalog`);
      await client.query(`CREATE TABLE _one_gate_pg_migrations (
        id text PRIMARY KEY NOT NULL, checksum text NOT NULL,
        contract_checksum text NOT NULL, applied_time_utc bigint NOT NULL
      )`);
      for (const previous of postgresMigrations.slice(0, stages)) {
        await client.query(previous.sql);
        await client.query('INSERT INTO _one_gate_pg_migrations VALUES($1,$2,$3,$4)', [
          previous.id,
          previous.checksum,
          await postgresCatalogFingerprint(client, schema),
          1,
        ]);
      }
      await client.query('COMMIT');
    } catch (error: unknown) {
      await client.query('ROLLBACK');
      throw error;
    }
    await enter();
  }

  async function markers() {
    await enter();
    return (await client.query('SELECT * FROM _one_gate_pg_migrations ORDER BY id')).rows;
  }

  it('adds mail cursors and deduplicated previews without changing existing accounts', async () => {
    await installPreviousSchema(8);
    await client.query(
      "INSERT INTO mail_account(mail_address,password,nickname,host,port,is_enabled,scope,creator_id) VALUES('reader@example.test','synthetic','Reader','smtp.example.test',465,TRUE,'sys',7)",
    );
    const prior = await markers();
    expect(await migratePostgres(client, { schema, apply: true })).toBe('applied');
    expect((await markers()).slice(0, 8)).toEqual(prior);
    expect((await client.query('SELECT id::int FROM mail_account')).rows).toEqual([{ id: 1 }]);
    await client.query("INSERT INTO mail_read_state VALUES(1,'inbox',1,'{}')");
    await client.query(
      "INSERT INTO mail_read_message SELECT 1,'inbox',i,'mail-'||i,'{}' FROM generate_series(1,27) AS i",
    );
    await client.query("INSERT INTO mail_read_message VALUES(1,'sent',27,'mail-27','{}')");
    await expect(
      client.query("INSERT INTO mail_read_message VALUES(1,'inbox',28,'mail-27','{}')"),
    ).rejects.toThrow();
    await expect(
      client.query("INSERT INTO mail_read_message VALUES(1,'inbox',27,'mail-28','{}')"),
    ).rejects.toThrow();
    await expect(
      client.query("INSERT INTO mail_read_message VALUES(1,'inbox',0,'invalid','{}')"),
    ).rejects.toThrow();
    expect(
      (await client.query('SELECT count(*)::int AS count FROM mail_read_message')).rows,
    ).toEqual([{ count: 28 }]);
    await client.query('DELETE FROM mail_account WHERE id=1');
    expect((await client.query('SELECT account_id FROM mail_read_state')).rows).toEqual([]);
    expect((await client.query('SELECT account_id FROM mail_read_message')).rows).toEqual([]);
  });

  it('installs a fresh schema atomically and repeated apply keeps markers and data', async () => {
    expect(await migratePostgres(client, { schema })).toBe('pending');
    expect(await migratePostgres(client, { schema, apply: true })).toBe('applied');
    await enter();
    await assertPostgresSchema(client, schema);
    const inserted = await drizzle(client)
      .insert(userOauthTable)
      .values({
        userId: 7,
        provider: 'synthetic',
        providerId: 'subject',
        scopes: ['read', 'write'],
      })
      .returning();
    expect(inserted[0].scopes).toEqual(['read', 'write']);
    expect((await client.query('SELECT scopes FROM system_user_oauth')).rows[0].scopes).toBe(
      '["read","write"]',
    );
    const prior = await markers();
    expect(prior).toHaveLength(postgresMigrations.length);
    expect(prior.at(-1).id).toBe(postgresMigrations.at(-1)?.id);
    expect(prior.at(-1).contract_checksum).toBe(await postgresCatalogFingerprint(client, schema));
    expect(await migratePostgres(client, { schema, apply: true })).toBe('already_applied');
    expect(await markers()).toEqual(prior);
    expect((await client.query('SELECT provider_id FROM system_user_oauth')).rows).toEqual([
      { provider_id: 'subject' },
    ]);
  });

  it('upgrades the old six-stage schema without changing existing data, identities or markers', async () => {
    await installPreviousSchema();
    await client.query(
      "INSERT INTO base_sys_config(namespace,config_key,is_enabled,is_primary,config_value,creator_id) VALUES('synthetic','retained',FALSE,FALSE,'{\"retained\":true}',7)",
    );
    await client.query("SELECT setval(pg_get_serial_sequence('base_sys_config','id'),900000,TRUE)");
    const prior = await markers();
    expect(await migratePostgres(client, { schema })).toBe('pending');
    expect(await markers()).toEqual(prior);
    expect(await migratePostgres(client, { schema, apply: true })).toBe('applied');
    expect((await markers()).slice(0, 6)).toEqual(prior);
    expect(
      (
        await client.query(
          "SELECT config_key,is_enabled,config_value FROM base_sys_config WHERE namespace='synthetic'",
        )
      ).rows,
    ).toEqual([
      {
        config_key: 'retained',
        is_enabled: false,
        config_value: { retained: true },
      },
    ]);
    expect(
      (await client.query('SELECT last_value::text FROM base_sys_config_id_seq')).rows[0]
        .last_value,
    ).toBe('900000');
    await assertPostgresSchema(client, schema);
    expect(await migratePostgres(client, { schema, apply: true })).toBe('already_applied');
  });

  it('rolls back newly created tables and its marker when a later table collides', async () => {
    await installPreviousSchema();
    const prior = await markers();
    await client.query('CREATE VIEW personal_social_relations AS SELECT 7 AS retained');
    await expect(migratePostgres(client, { schema, apply: true })).rejects.toThrow();
    expect(await markers()).toEqual(prior);
    expect(
      (await client.query("SELECT to_regclass('system_user_oauth') AS name")).rows[0].name,
    ).toBeNull();
    expect(
      (await client.query('SELECT retained FROM personal_social_relations')).rows[0].retained,
    ).toBe(7);
    await client.query('DROP VIEW personal_social_relations');
    expect(await migratePostgres(client, { schema, apply: true })).toBe('applied');
  });

  it('detects new-table constraint drift and enforces safe integers without narrowing floating values', async () => {
    await migratePostgres(client, { schema, apply: true });
    await enter();
    await client.query(
      "INSERT INTO mail_account(mail_address,password,nickname,host,port,is_enabled,scope,creator_id) VALUES('sender@example.test','synthetic','Sender','smtp.example.test',465,FALSE,'sys',7)",
    );
    await expect(client.query('UPDATE mail_account SET port=9007199254740992')).rejects.toThrow();
    const amount = 1.2345678901234567;
    await client.query(
      "INSERT INTO personal_income_records(source_category,amount,income_date_utc,creator_id) VALUES('synthetic',$1,1000,7)",
      [amount],
    );
    expect((await client.query('SELECT amount FROM personal_income_records')).rows[0].amount).toBe(
      amount,
    );
    await client.query('ALTER TABLE mail_account DROP CONSTRAINT mail_account_safe_port');
    await expect(migratePostgres(client, { schema })).rejects.toThrow('fingerprint mismatch');
    expect((await client.query('SELECT port FROM mail_account')).rows[0].port).toBe('465');
  });

  it('keeps fresh-only DDL and incremental installation structurally equivalent', async () => {
    await client.query(`CREATE SCHEMA "${schema}"`);
    await enter();
    await client.query(
      readFileSync(new URL('../../apps/api/postgresql-schema.sql', import.meta.url), 'utf8'),
    );
    await assertPostgresSchema(client, schema);
    expect(
      (
        await client.query(
          "SELECT count(*)::int AS count FROM information_schema.tables WHERE table_schema=$1 AND table_type='BASE TABLE'",
          [schema],
        )
      ).rows[0].count,
    ).toBe(postgresTableNames.length);
  });
});

import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from "vitest";
import { sql } from "drizzle-orm";
import {
  createPostgresTestHarness,
  postgresTestsConfigured,
  type PostgresTestHarness,
} from "../../../../../apps/server/test/postgresql";
import { syncPostgresMetadata } from "./application.pg";
import {
  getAllSchemas,
  registerSchema,
} from "@hodor/core/utils/schemaRegistry";
import { initialTranslationData } from "@hodor/core/db/initTranslation";
import { BusinessErrorCode } from "@hodor/core/middleware/errorHandler/businessError";

describe.skipIf(!postgresTestsConfigured)(
  "PostgreSQL maintenance metadata synchronization",
  () => {
    let harness: PostgresTestHarness;
    beforeAll(async () => {
      harness = await createPostgresTestHarness("metadata_init");
    });
    beforeEach(async () => {
      await harness.reset();
      await harness.query(
        sql`CREATE TABLE IF NOT EXISTS _one_gate_pg_migrations(id text PRIMARY KEY)`,
        true
      );
      await harness.query(sql`DELETE FROM _one_gate_pg_migrations`, true);
      await harness.query(
        sql`INSERT INTO _one_gate_pg_migrations VALUES ('0008_hybrid_runtime')`,
        true
      );
      await harness.query(
        sql`INSERT INTO system_role(id,name,is_enabled,permission_count,data_scope,creator_id,is_deleted) VALUES (1,'Fixture role',true,0,'all',1,false)`,
        true
      );
      await harness.query(
        sql`INSERT INTO "system_user"(id,username,password,lang_code,role_id_arr,is_enabled,creator_id) VALUES (1,'fixture-admin','synthetic-private-hash','en-US','[1]'::jsonb,true,1)`,
        true
      );
    });
    afterEach(() => {
      getAllSchemas().delete("fixture.metadata");
    });
    afterAll(async () => {
      await harness?.close();
    });

    it("adds missing metadata idempotently while preserving credentials, overrides and grants", async () => {
      const translation = initialTranslationData[0];
      const langCode = Object.keys(translation.langCodes)[0];
      await harness.query(
        sql`INSERT INTO i18n_language(lang_code,native_name,is_enabled,sort_order,creator_id) VALUES ('en-US','Fixture custom language',false,99,1)`,
        true
      );
      await harness.query(
        sql`INSERT INTO i18n_translation(application,business,lang_code,t_key,t_value,value_hash,is_enabled,creator_id) VALUES (${translation.application},${translation.business},${langCode},${translation.tKey},'Fixture custom translation','fixture-hash',false,1)`,
        true
      );
      registerSchema("fixture.metadata", { type: "object" });
      const first = await harness.run(() => syncPostgresMetadata({}, 1));
      const second = await harness.run(() =>
        syncPostgresMetadata({ skipSuper: false }, 1)
      );
      expect(first.permissions.created).toBeGreaterThan(0);
      expect(second.permissions.created).toBe(0);
      expect(second.menu.created).toBe(0);
      expect(second.translation.created).toBe(0);
      expect(
        (
          await harness.query<{ password: string }>(
            sql`SELECT password FROM "system_user" WHERE id=1`
          )
        )[0].password
      ).toBe("synthetic-private-hash");
      expect(
        (
          await harness.query<{ native_name: string; is_enabled: boolean }>(
            sql`SELECT native_name,is_enabled FROM i18n_language WHERE lang_code='en-US'`
          )
        )[0]
      ).toEqual({ native_name: "Fixture custom language", is_enabled: false });
      expect(
        (
          await harness.query<{ t_value: string }>(
            sql`SELECT t_value FROM i18n_translation WHERE t_key=${translation.tKey} AND lang_code=${langCode}`
          )
        )[0].t_value
      ).toBe("Fixture custom translation");
      expect(
        (
          await harness.query<{ count: string }>(
            sql`SELECT count(*)::text AS count FROM system_role_permission`
          )
        )[0].count
      ).toBe("0");
    });

    it("rejects reset and unmarked migrations before any metadata writes", async () => {
      await expect(
        harness.run(() => syncPostgresMetadata({ reset: true }, 1))
      ).rejects.toMatchObject({ code: BusinessErrorCode.INVALID_PARAMS });
      await harness.query(sql`DELETE FROM _one_gate_pg_migrations`, true);
      await expect(
        harness.run(() => syncPostgresMetadata({}, 1))
      ).rejects.toThrow();
      expect(
        (
          await harness.query<{ count: string }>(
            sql`SELECT count(*)::text AS count FROM i18n_language`
          )
        )[0].count
      ).toBe("0");
    });

    it("rechecks current database super-admin authority under the write guard", async () => {
      await harness.query(
        sql`UPDATE "system_user" SET role_id_arr='[]'::jsonb WHERE id=1`,
        true
      );
      await expect(
        harness.run(() => syncPostgresMetadata({}, 1))
      ).rejects.toMatchObject({ code: BusinessErrorCode.NOT_AUTHENTICATED });
      expect(
        (
          await harness.query<{ count: string }>(
            sql`SELECT count(*)::text AS count FROM system_permission`
          )
        )[0].count
      ).toBe("0");
    });

    it("rolls back metadata synchronization instead of overwriting a user form", async () => {
      registerSchema("fixture.metadata", { type: "object" });
      await harness.query(
        sql`INSERT INTO system_schema_form(code,name,schema_data,source,is_enabled,creator_id) VALUES ('fixture.metadata','Fixture user form','{"private":true}','user',true,1)`,
        true
      );
      await expect(
        harness.run(() => syncPostgresMetadata({}, 1))
      ).rejects.toThrow();
      expect(
        (
          await harness.query<{ source: string }>(
            sql`SELECT source FROM system_schema_form WHERE code='fixture.metadata'`
          )
        )[0].source
      ).toBe("user");
      expect(
        (
          await harness.query<{ count: string }>(
            sql`SELECT count(*)::text AS count FROM system_permission`
          )
        )[0].count
      ).toBe("0");
    });
  }
);

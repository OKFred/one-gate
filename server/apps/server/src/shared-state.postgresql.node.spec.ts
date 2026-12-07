import { OpenAPIHono } from "@hono/zod-openapi";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import {
  createPostgresTestHarness,
  postgresTestsConfigured,
  type PostgresTestHarness,
} from "../test/postgresql";
import type { AppBindings } from "@hodor/core/types/app";
import { ensureAdminRegistry } from "@hodor/admin/register";
import { registry } from "@hodor/admin/common/registry";
import { authMiddleware } from "@hodor/core/middleware/auth";
import { kv } from "@hodor/core/middleware/cache";
import { tokenUtils } from "@hodor/core/utils/token";
import { getEnv, setEnv } from "@hodor/core/utils/env";
import { getTranslation } from "@hodor/core/utils/i18n/shared";
import { getMergedConfig } from "@hodor/personal/base/user_config/service";

describe.skipIf(!postgresTestsConfigured)(
  "shared PostgreSQL authority across runtime caches",
  () => {
    let harness: PostgresTestHarness;
    const previousSecret = getEnv("JWT_SECRET");
    beforeAll(async () => {
      harness = await createPostgresTestHarness("shared_authority");
      ensureAdminRegistry();
      setEnv({ JWT_SECRET: "synthetic-shared-authority-signing-key" });
    });
    beforeEach(async () => {
      await harness.reset();
    });
    afterAll(async () => {
      setEnv({ JWT_SECRET: previousSecret });
      await harness?.close();
    });

    it("reads permission revocation from the database even with a valid stale permission bundle", async () => {
      await harness.seedEnterpriseIdentities();
      const app = new OpenAPIHono<AppBindings>();
      app.get("/permissions", async (context) => {
        await authMiddleware(context);
        const user = context.get("userObj");
        await user.ensureLoaded();
        return context.json({
          permissions: user.permissions.map((item) => item.code),
          dataScope: user.dataScope,
        });
      });
      const token = tokenUtils.generateToken({
        userId: 11,
        username: "synthetic-pg-user-11",
      });
      const read = () =>
        harness.run(async () => {
          const response = await app.request("/permissions", {
            headers: { authorization: `Bearer ${token}` },
          });
          expect(response.status).toBe(200);
          return response.json() as Promise<{
            permissions: string[];
            dataScope: string;
          }>;
        });
      expect((await read()).permissions).toContain("enterprise.asset:edit");
      const roles = await harness.run(() =>
        registry.system.getAuthorizationRoles([2])
      );
      const permissions = await harness.run(() =>
        registry.system.getPermissionsByRoleIds([2])
      );
      await kv.put(
        "system.auth:global_version",
        "synthetic-unmodified-version"
      );
      await kv.put("system.auth.bundle:11", {
        schemaVersion: 2,
        roleFingerprint: JSON.stringify(
          roles.map((role) => ({
            id: role.id,
            dataScope: role.dataScope,
            customDeptIds: role.customDeptIds,
            updateTimeUtc: role.updateTimeUtc,
          }))
        ),
        version: "synthetic-unmodified-version",
        permissions,
        dataScope: "all",
        customDeptIds: [],
      });
      await harness.query(
        sql`DELETE FROM system_role_permission WHERE role_id=2 AND permission_id=(SELECT id FROM system_permission WHERE code='enterprise.asset:edit')`,
        true
      );
      expect((await read()).permissions).not.toContain("enterprise.asset:edit");
      await harness.query(
        sql`UPDATE system_role SET data_scope='self_only' WHERE id=2`,
        true
      );
      expect((await read()).dataScope).toBe("self_only");
    });

    it("does not use a Worker-local translation value after a write from another instance", async () => {
      await kv.put(
        "i18n.translation:en-US.synthetic.shared",
        "stale local cache"
      );
      await harness.query(
        sql`INSERT INTO i18n_translation(application,business,lang_code,t_key,t_value,value_hash,is_enabled,creator_id,create_time_utc)
      VALUES ('backend','common','en-US','synthetic.shared','shared database {value}','synthetic-hash',TRUE,1,1)`,
        true
      );
      expect(
        await harness.run(() =>
          getTranslation("en-US", "synthetic.shared", { value: 1 })
        )
      ).toBe("shared database 1");
      await harness.query(
        sql`UPDATE i18n_translation SET t_value='updated {value}' WHERE t_key='synthetic.shared'`,
        true
      );
      expect(
        await harness.run(() =>
          getTranslation("en-US", "synthetic.shared", { value: 2 })
        )
      ).toBe("updated 2");
    });

    it("reads user configuration changes without stale per-instance cache values", async () => {
      await kv.put("user_config:11:ai", { fixtureValue: "stale local cache" });
      await harness.query(
        sql`INSERT INTO base_user_config(user_id,namespace,config_key,is_enabled,is_primary,config_value,creator_id,create_time_utc)
      VALUES (11,'ai','synthetic',TRUE,TRUE,'{"fixtureValue":"shared database"}'::jsonb,11,1)`,
        true
      );
      expect(await harness.run(() => getMergedConfig("ai", 11))).toMatchObject({
        fixtureValue: "shared database",
      });
      await harness.query(
        sql`UPDATE base_user_config SET config_value='{"fixtureValue":"updated"}'::jsonb WHERE user_id=11`,
        true
      );
      expect(await harness.run(() => getMergedConfig("ai", 11))).toMatchObject({
        fixtureValue: "updated",
      });
    });
  }
);

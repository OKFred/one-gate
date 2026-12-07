import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { sql } from "drizzle-orm";
import { withPostgresDatabase } from "@hodor/core/db/postgresql/runtime";
import type { UserObj } from "@hodor/core/types/app";
import {
  createPostgresTestHarness,
  postgresTestsConfigured,
  type PostgresTestHarness,
} from "../../../../../../apps/server/test/postgresql";
import { initAdminRegistry } from "../../../register";
import { registry } from "../../../common/registry";
import service from "../service";
import { getActiveDockerConfig } from "../active-config";

vi.mock("../../docker/client", () => ({
  dockerClient: { reset: vi.fn(), testRawConnection: vi.fn() },
}));

describe.skipIf(!postgresTestsConfigured)(
  "PostgreSQL Docker configuration compatibility",
  () => {
    let harness: PostgresTestHarness;
    let otherPool: Pool;
    let otherInstance: <T>(operation: () => Promise<T>) => Promise<T>;
    const actor = { userId: 1 } as unknown as UserObj;

    beforeAll(async () => {
      initAdminRegistry();
      harness = await createPostgresTestHarness("swarm_config");
      otherPool = new Pool({
        connectionString: process.env.ONE_GATE_TEST_POSTGRES_URL,
        max: 1,
        connectionTimeoutMillis: 5000,
      });
      const database = drizzle(otherPool);
      otherInstance = (operation) =>
        withPostgresDatabase(database, harness.schema, operation);
    });
    beforeEach(async () => {
      await harness.reset();
    });
    afterAll(async () => {
      await otherPool?.end();
      await harness?.close();
    });

    async function legacy() {
      return harness.run(() =>
        registry.base.sysConfig.add(
          {
            namespace: "swarm_docker",
            configKey: "fixture-legacy",
            isEnabled: true,
            isPrimary: true,
            configValue: {
              host: "https://legacy.example.com:2376",
              apiVersion: "v1.45",
              tlsVerify: true,
              caCert: "fixture-ca",
            },
          },
          actor
        )
      );
    }

    it("reads canonical CRUD changes immediately from an independent application connection", async () => {
      const id = await harness.run(() =>
        service.add.service(
          {
            name: "fixture-canonical",
            host: "https://first.example.com:2376",
            isEnabled: true,
            isDefault: true,
            tlsVerify: true,
            caCert: "fixture-first-ca",
          },
          actor
        )
      );
      expect(await otherInstance(getActiveDockerConfig)).toMatchObject({
        host: "https://first.example.com:2376",
        caCert: "fixture-first-ca",
        tlsVerify: true,
      });
      await otherInstance(() =>
        service.update.service(
          {
            id: id!,
            host: "https://second.example.com:2376",
            caCert: "fixture-second-ca",
            apiVersion: "v1.47",
          },
          actor
        )
      );
      expect(await harness.run(getActiveDockerConfig)).toMatchObject({
        host: "https://second.example.com:2376",
        caCert: "fixture-second-ca",
        apiVersion: "v1.47",
      });
      await harness.run(() => service.delete.service({ id: id! }));
      await expect(otherInstance(getActiveDockerConfig)).rejects.toThrow(
        "No active primary Docker configuration"
      );
    });

    it("keeps legacy rows unchanged and prefers an enabled canonical primary", async () => {
      const legacyId = await legacy();
      expect(await otherInstance(getActiveDockerConfig)).toMatchObject({
        host: "https://legacy.example.com:2376",
        tlsVerify: true,
        caCert: "fixture-ca",
      });
      const id = await harness.run(() =>
        service.add.service(
          {
            name: "fixture-canonical",
            host: "https://canonical.example.com:2376",
            isEnabled: true,
            isDefault: true,
            tlsVerify: false,
          },
          actor
        )
      );
      expect(await otherInstance(getActiveDockerConfig)).toMatchObject({
        host: "https://canonical.example.com:2376",
        tlsVerify: false,
      });
      await otherInstance(() =>
        service.update.service({ id: id!, isEnabled: false }, actor)
      );
      expect(await harness.run(getActiveDockerConfig)).toMatchObject({
        host: "https://legacy.example.com:2376",
        tlsVerify: true,
      });
      expect(
        await harness.run(() =>
          registry.base.sysConfig.detail({ id: legacyId! })
        )
      ).toMatchObject({
        namespace: "swarm_docker",
        isEnabled: true,
        isPrimary: true,
        configValue: { host: "https://legacy.example.com:2376" },
      });
    });

    it("fails explicitly for conflicting canonical primaries and missing configured hosts", async () => {
      await harness.query(
        sql`INSERT INTO base_sys_config(namespace,config_key,is_enabled,is_primary,config_value,creator_id) VALUES ('swarm','fixture-one',true,true,'{"host":"https://first.example.com"}'::jsonb,1),('swarm','fixture-two',true,true,'{"host":"https://second.example.com"}'::jsonb,1)`,
        true
      );
      await expect(otherInstance(getActiveDockerConfig)).rejects.toThrow(
        "Multiple primary Docker configurations"
      );
      await harness.query(
        sql`UPDATE base_sys_config SET is_primary=false WHERE config_key='fixture-two'`,
        true
      );
      await harness.query(
        sql`UPDATE base_sys_config SET config_value='{}'::jsonb WHERE config_key='fixture-one'`,
        true
      );
      await expect(otherInstance(getActiveDockerConfig)).rejects.toThrow(
        "Docker host must be explicitly configured"
      );
    });
  }
);

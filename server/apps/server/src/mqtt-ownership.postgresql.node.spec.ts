import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { sql } from "drizzle-orm";
import { getEnv, setEnv } from "@hodor/core/utils/env";
import { BackgroundLeaseLostError } from "@hodor/core/db/hybrid/lease";
import type { MqttOperationRunner } from "@hodor/admin/mqtt/listener";
import {
  createPostgresTestHarness,
  postgresTestsConfigured,
  type PostgresTestHarness,
} from "../test/postgresql";
import {
  startOwnedMqttListener,
  type MqttOwnershipController,
} from "./mqtt-ownership";

const fixture = vi.hoisted(() => ({
  runner: undefined as MqttOperationRunner | undefined,
  start:
    vi.fn<
      (options: { runOperation: MqttOperationRunner }) => Promise<boolean>
    >(),
  stop: vi.fn<() => Promise<void>>(),
}));
vi.mock("@hodor/admin/mqtt/listener", () => ({
  startMqttEventListener: fixture.start,
  stopMqttEventListener: fixture.stop,
}));

describe.skipIf(!postgresTestsConfigured)(
  "real PostgreSQL MQTT operation atomicity",
  () => {
    let harness: PostgresTestHarness;
    let controller: MqttOwnershipController | undefined;
    const original = {
      BACKGROUND_EXECUTOR: getEnv("BACKGROUND_EXECUTOR"),
      ONE_GATE_MAINTENANCE: getEnv("ONE_GATE_MAINTENANCE"),
    };
    beforeAll(async () => {
      harness = await createPostgresTestHarness("mqtt_atomic");
    });
    beforeEach(async () => {
      await harness.reset();
      setEnv({ BACKGROUND_EXECUTOR: "node", ONE_GATE_MAINTENANCE: undefined });
      fixture.runner = undefined;
      fixture.start.mockReset();
      fixture.start.mockImplementation(async ({ runOperation }) => {
        fixture.runner = runOperation;
        return true;
      });
      fixture.stop.mockReset().mockResolvedValue(undefined);
      controller = await startOwnedMqttListener(harness);
      expect(fixture.runner).toBeDefined();
    });
    afterEach(async () => {
      await controller?.stop();
      controller = undefined;
      setEnv(original);
    });
    afterAll(async () => {
      await harness?.close();
    });

    async function insertStep(key: string) {
      await harness.query(
        sql`INSERT INTO base_sys_config(namespace,config_key,is_enabled,is_primary,config_value,creator_id)
      VALUES ('fixture_mqtt',${key},true,false,'{}'::jsonb,1)`,
        true
      );
    }
    async function rows() {
      return harness.query(
        sql`SELECT config_key FROM base_sys_config WHERE namespace='fixture_mqtt' ORDER BY config_key`
      );
    }

    it("commits both callback steps together before reporting success", async () => {
      expect(
        await fixture.runner!(async () => {
          await insertStep("first");
          await insertStep("second");
          return "committed";
        })
      ).toBe("committed");
      expect(await rows()).toEqual([
        { config_key: "first" },
        { config_key: "second" },
      ]);
      expect(fixture.stop).not.toHaveBeenCalled();
    });

    it("rolls back the first write when the second database step fails", async () => {
      await expect(
        fixture.runner!(async () => {
          await insertStep("first");
          await harness.query(
            sql`INSERT INTO base_sys_config(namespace,config_key,is_enabled,is_primary,config_value,creator_id)
        VALUES ('fixture_mqtt','second',true,false,'{}'::jsonb,NULL)`,
            true
          );
        })
      ).rejects.toThrow();
      expect(await rows()).toEqual([]);
      expect(fixture.stop).toHaveBeenCalled();
    });

    it("rolls back all callback writes when database time expires its lease before commit", async () => {
      const completedSteps: string[] = [];
      await harness.query(
        sql`UPDATE one_gate_background_lease
      SET expires_at_utc=floor(extract(epoch FROM clock_timestamp())*1000)::bigint+200
      WHERE lease_key='mqtt'`,
        true
      );
      await expect(
        fixture.runner!(async () => {
          await insertStep("first");
          completedSteps.push("first");
          await harness.query(sql`SELECT pg_sleep(0.25)`);
          await insertStep("second");
          completedSteps.push("second");
        })
      ).rejects.toBeInstanceOf(BackgroundLeaseLostError);
      expect(completedSteps).toEqual(["first", "second"]);
      expect(await rows()).toEqual([]);
      expect(fixture.stop).toHaveBeenCalled();
      const staleOperation = vi.fn(async () => insertStep("stale"));
      await expect(fixture.runner!(staleOperation)).rejects.toBeInstanceOf(
        BackgroundLeaseLostError
      );
      expect(staleOperation).not.toHaveBeenCalled();
    });
  }
);

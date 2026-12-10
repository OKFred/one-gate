import { afterAll, beforeAll, expect, it, vi, describe } from "vitest";
import { sql } from "drizzle-orm";
import { DeviceTaskCenter } from "@hodor/admin/mobile/async-task/application/task-center";
import { DeviceTaskResultHandlerRegistry } from "@hodor/admin/mobile/async-task/application/result-handler-registry";
import { DrizzleDeviceTaskRepository } from "@hodor/admin/mobile/async-task/infrastructure/repository";
import { withPostgresWriteCheck } from "@hodor/core/db/postgresql/runtime";
import {
  createPostgresTestHarness,
  postgresTestsConfigured,
  type PostgresTestHarness,
} from "../test/postgresql.js";

describe.skipIf(!postgresTestsConfigured)(
  "checkout preview PostgreSQL dispatch",
  () => {
    let harness: PostgresTestHarness;

    beforeAll(async () => {
      harness = await createPostgresTestHarness("checkout_preview");
      await harness.reset();
    });

    afterAll(async () => {
      await harness?.close();
    });

    it("commits one task before MQTT and preserves it when acknowledgement is ambiguous", async () => {
      const now = 1_800_000_000_000;
      const scriptId = "iph-order.preview";
      const clientId = "preview-phone";
      const previewId = "11111111-1111-4111-8111-111111111111";
      const input = {
        scriptId,
        clientId,
        params: { previewId, shop: "Shop", items: ["Item"], budgetFen: 500 },
      } as const;
      const selectTask = sql`SELECT status FROM admin_mobile_async_task WHERE task_id = ${previewId}`;
      const publishEntered = Promise.withResolvers<void>();
      const readComplete = Promise.withResolvers<void>();
      const publish = vi.fn(async () => {
        publishEntered.resolve();
        await readComplete.promise;
        throw new Error("simulated missing publish acknowledgement");
      });
      const center = new DeviceTaskCenter({
        repository: new DrizzleDeviceTaskRepository(),
        devices: {
          getByClientId: async () => ({
            isEnabled: true,
            isOnline: true,
            trustedScripts: [{ scriptId, version: 1 }],
          }),
        },
        getRuntimeReceivedTimeUtc: async () => now,
        clock: { now: () => now },
        ids: { next: () => crypto.randomUUID() },
        settings: {
          getCallbackUrl: () =>
            "https://callback.example.com/api/v1/admin/mobile/async-task/callback",
          getResultGraceMs: () => 30_000,
        },
        publisher: { publish },
        resultHandlers: new DeviceTaskResultHandlerRegistry(),
      });
      const actor = { id: 42, userId: 42, username: "preview-tester" };
      const dispatch = () =>
        harness.run(() =>
          withPostgresWriteCheck(
            async () => {},
            () => center.dispatchTrustedTask(input, actor)
          )
        );

      const completed = Promise.allSettled([dispatch(), dispatch()]);
      try {
        expect(
          await Promise.race([
            publishEntered.promise.then(() => true),
            completed.then(() => false),
          ])
        ).toBe(true);
        expect(await harness.query(selectTask)).toEqual([
          { status: "PENDING" },
        ]);
      } finally {
        readComplete.resolve();
      }
      const outcomes = await completed;
      expect(outcomes).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            status: "rejected",
            reason: expect.objectContaining({
              code: "IPH_PREVIEW_DISPATCH_OUTCOME_UNKNOWN",
            }),
          }),
          expect.objectContaining({
            status: "rejected",
            reason: expect.objectContaining({
              code: "IPH_PREVIEW_ALREADY_REQUESTED",
            }),
          }),
        ])
      );
      expect(publish).toHaveBeenCalledOnce();
      expect(await harness.query(selectTask)).toEqual([{ status: "PENDING" }]);
    });
  }
);

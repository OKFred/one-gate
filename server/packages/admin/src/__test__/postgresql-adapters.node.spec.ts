import { adminPostgresReads } from "./postgresql-read-cases";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { drizzle } from "drizzle-orm/node-postgres";
import type { Client } from "pg";
import type { PostgresDatabase } from "@hodor/core/db/postgresql/runtime";
import sqliteDatabase from "@hodor/core/db/index";

interface CapturedQuery {
  text: string;
  parameters: unknown[];
}

const fixture = vi.hoisted(() => ({
  database: undefined as PostgresDatabase | undefined,
  queries: [] as CapturedQuery[],
  results: [] as Array<{ rows: unknown[]; rowCount: number }>,
  writes: [] as boolean[],
}));

vi.mock("@hodor/core/db/index", () => ({
  default: new Proxy(
    {},
    {
      get() {
        throw new Error("PostgreSQL must not access SQLite");
      },
    }
  ),
}));
vi.mock("@hodor/core/db/postgresql/runtime", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@hodor/core/db/postgresql/runtime")>();
  return {
    ...actual,
    isPostgresBackend: () => true,
    getPostgresDb: () => fixture.database!,
    withPostgresTransaction: async (
      operation: (database: PostgresDatabase) => Promise<unknown>,
      options?: { write?: boolean }
    ) => {
      fixture.writes.push(options?.write === true);
      return operation(fixture.database!);
    },
  };
});

beforeEach(() => {
  fixture.queries = [];
  fixture.results = [];
  fixture.writes = [];
  const client = {
    async query(config: string | { text: string }, parameters: unknown[] = []) {
      const text = typeof config === "string" ? config : config.text;
      fixture.queries.push({ text, parameters });
      return (
        fixture.results.shift() ?? {
          rows: /count\(/i.test(text) ? [[0]] : [],
          rowCount: 0,
        }
      );
    },
  } as unknown as Client;
  fixture.database = drizzle(client);
});

describe("explicit admin PostgreSQL adapters", () => {
  it.each(adminPostgresReads)(
    "dispatches %s reads to PostgreSQL",
    async (_name, table, read) => {
      await read();
      expect(fixture.queries.length).toBeGreaterThan(0);
      expect(fixture.queries[0].text).toContain(`"${table}"`);
      expect(fixture.writes).not.toContain(true);
    }
  );

  it("keeps cron claims conditional on the observed schedule", async () => {
    const repository = await import("../maintenance/cron/repository");
    fixture.results.push({ rows: [[1]], rowCount: 1 });
    await expect(
      repository.optimisticLockUpdateJob(1, 100, 200, 50)
    ).resolves.toBe(true);
    expect(fixture.queries[0].text).toMatch(
      /where.*"id" = .*"next_run_time_utc" = /
    );
    expect(fixture.queries[0].parameters).toEqual([100, 200, 100, 1, 50]);
    expect(fixture.writes).toEqual([true]);
    await expect(
      repository.optimisticLockUpdateJob(1, 100, 200, null)
    ).resolves.toBe(false);
    expect(fixture.queries[1].text).toContain('"next_run_time_utc" is null');
  });

  it("keeps runtime reports bound to the credential and monotonic session revision", async () => {
    const { TaskRuntimeRepository } =
      await import("../mobile/async-task/runtime/repository");
    fixture.results.push({
      rows: [{ clientId: "fixture-device" }],
      rowCount: 1,
    });
    const snapshot = {
      protocolVersion: 2 as const,
      deviceId: "fixture-device",
      sessionId: "fixture-session",
      sessionStartedAt: 100,
      revision: 2,
      timestamp: 200,
      running: null,
      queued: [],
    };
    await expect(
      new TaskRuntimeRepository().store(snapshot, 210, "fixture-token-hash")
    ).resolves.toBe(true);
    const query = fixture.queries[0];
    expect(query.text).toContain("is_enabled = true");
    expect(query.text).toContain("report_token_hash =");
    expect(query.text).toContain("excluded.revision >");
    expect(query.text).toContain("excluded.session_started_at >");
    expect(query.parameters).toContain("fixture-token-hash");
    expect(fixture.writes).toEqual([true]);
  });

  it("uses PostgreSQL JSON predicates while retaining exact cancellation identity and freshness", async () => {
    const { TaskRuntimeRepository } =
      await import("../mobile/async-task/runtime/repository");
    fixture.results.push({ rows: [{ taskId: "fixture-task" }], rowCount: 1 });
    const snapshot = {
      protocolVersion: 2 as const,
      deviceId: "fixture-device",
      sessionId: "fixture-session",
      sessionStartedAt: 100,
      revision: 2,
      timestamp: 200,
      running: {
        taskId: "fixture-task",
        scriptId: "fixture-script",
        cancellable: true,
        priority: "NORMAL" as const,
        createdAt: 100,
        startedAt: 110,
        phase: "RUNNING" as const,
        position: null,
      },
      queued: [],
    };
    await expect(
      new TaskRuntimeRepository().cancellableTaskIds(snapshot, 210)
    ).resolves.toEqual(["fixture-task"]);
    const text = fixture.queries[0].text;
    expect(text).toContain("jsonb_array_elements_text");
    expect(text).toContain("jsonb_array_elements");
    expect(text).toContain("runtime.session_id =");
    expect(text).toContain("runtime.revision =");
    expect(text).toContain("runtime.received_time_utc >=");
    expect(text).toContain("'{running,cancellable}' = 'true'::jsonb");
    expect(text).not.toMatch(/json_extract|json_each|is_enabled = 1/);
  });

  it("honors PostgreSQL mutation rowCount for routing CAS", async () => {
    const { networkRoutingRepository } =
      await import("../mobile/network-routing/repository");
    await expect(
      networkRoutingRepository.beginAction("fixture-device", "wifi", 1)
    ).resolves.toBeUndefined();
    expect(fixture.queries).toHaveLength(1);
    fixture.results.push({ rows: [], rowCount: 1 });
    await networkRoutingRepository.beginAction("fixture-device", "wifi", 1);
    expect(fixture.queries).toHaveLength(3);
    expect(fixture.queries[1].text).toContain(
      '"active_task_client_id" is null'
    );
  });

  it("passes the PostgreSQL database to guarded static cron handlers", async () => {
    const { StaticJobExecutor } = await import("../maintenance/cron/executor");
    const { jobsRegistry } = await import("../maintenance/cron/registry");
    let receivedDatabase: unknown;
    jobsRegistry.fixture = async ({ db }) => {
      receivedDatabase = db;
    };
    try {
      const result = await new StaticJobExecutor().execute(
        { jobKey: "fixture", name: "Fixture" },
        sqliteDatabase
      );
      expect(result.status).toBe(true);
      expect(receivedDatabase).toBe(fixture.database);
      expect(fixture.writes).toEqual([true]);
    } finally {
      delete jobsRegistry.fixture;
    }
  });
});

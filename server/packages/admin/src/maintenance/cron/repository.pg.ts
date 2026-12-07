import {
  getPostgresDb,
  withPostgresTransaction,
} from "@hodor/core/db/postgresql/runtime";

import { cronTable, cronLogTable } from "./schema.pg";
import { type CronPOLike } from "./model";
import {
  eq,
  and,
  or,
  like,
  desc,
  asc,
  count,
  isNull,
  lte,
  sql,
  type SQL,
} from "drizzle-orm";
import type { InferInsertModel } from "drizzle-orm";
import hasValue from "@hodor/core/utils/hasValue";
import {
  backgroundJobExecutionTable as executions,
  backgroundLeaseTable as leases,
} from "@hodor/core/db/hybrid/schema.pg";
import { requireBackgroundLease } from "@hodor/core/db/hybrid/lease";
import { postgresNowMilliseconds } from "@hodor/core/db/postgresql/sql";

function buildWhereCondition(condition?: {
  keyword?: string;
  status?: boolean;
}) {
  const { keyword, status } = condition || {};
  const conditions: SQL<unknown>[] = [];

  if (hasValue(keyword)) {
    conditions.push(
      or(
        like(cronTable.name, `%${keyword}%`),
        like(cronTable.jobKey, `%${keyword}%`)
      ) as SQL<unknown>
    );
  }
  if (hasValue(status)) {
    conditions.push(eq(cronTable.status, status as boolean));
  }

  return conditions.length > 0
    ? conditions.length === 1
      ? conditions[0]
      : and(...conditions)
    : undefined;
}

export async function findPage(params: {
  pageNo: number;
  pageSize: number;
  orderBy?: keyof CronPOLike;
  descend?: boolean;
  keyword?: string;
  status?: boolean;
}) {
  return withPostgresTransaction(async () => {
    const db = getPostgresDb();

    const { pageNo, pageSize, orderBy = "id", descend = true } = params;
    const offset = (pageNo - 1) * pageSize;
    const orderField = cronTable[orderBy] || cronTable.id;
    const where = buildWhereCondition(params);

    const countResult = await db
      .select({ total: count(cronTable.id) })
      .from(cronTable)
      .where(where);
    const total = countResult[0]?.total || 0;

    if (total === 0) {
      return { total, list: [] };
    }

    const list = await db
      .select()
      .from(cronTable)
      .where(where)
      .orderBy(descend ? desc(orderField) : asc(orderField))
      .limit(pageSize)
      .offset(offset);

    return { total, list };
  }, {});
}

export async function findById(id: number) {
  return withPostgresTransaction(async () => {
    const db = getPostgresDb();

    const rows = await db
      .select()
      .from(cronTable)
      .where(eq(cronTable.id, id))
      .limit(1);
    return rows[0] || null;
  }, {});
}

export async function onInsert(data: InferInsertModel<typeof cronTable>) {
  return withPostgresTransaction(
    async () => {
      const db = getPostgresDb();

      const result = await db
        .insert(cronTable)
        .values(data)
        .returning({ id: cronTable.id });
      return result[0]?.id || null;
    },
    { write: true }
  );
}

export async function onUpdate(
  id: number,
  data: Partial<Omit<InferInsertModel<typeof cronTable>, "id">>
) {
  return withPostgresTransaction(
    async () => {
      const db = getPostgresDb();

      const result = await db
        .update(cronTable)
        .set(data)
        .where(eq(cronTable.id, id))
        .returning({ id: cronTable.id });
      return result[0] || null;
    },
    { write: true }
  );
}

export async function onDelete(id: number) {
  return withPostgresTransaction(
    async () => {
      const db = getPostgresDb();

      const deletedCron = await db
        .delete(cronTable)
        .where(eq(cronTable.id, id))
        .returning({ id: cronTable.id });

      if (deletedCron[0]) {
        await db.delete(cronLogTable).where(eq(cronLogTable.jobId, id));
      }
      return deletedCron[0] || null;
    },
    { write: true }
  );
}

export async function findLogsPage(params: {
  jobId: number;
  pageNo: number;
  pageSize: number;
}) {
  return withPostgresTransaction(async () => {
    const db = getPostgresDb();

    const { jobId, pageNo, pageSize } = params;
    const offset = (pageNo - 1) * pageSize;

    const countResult = await db
      .select({ total: count(cronLogTable.id) })
      .from(cronLogTable)
      .where(eq(cronLogTable.jobId, jobId));
    const total = countResult[0]?.total || 0;

    if (total === 0) {
      return { total, list: [] };
    }

    const list = await db
      .select()
      .from(cronLogTable)
      .where(eq(cronLogTable.jobId, jobId))
      .orderBy(desc(cronLogTable.id))
      .limit(pageSize)
      .offset(offset);

    return { total, list };
  }, {});
}

export async function findPendingJobs(now: number) {
  return withPostgresTransaction(async () => {
    const db = getPostgresDb();

    return await db
      .select()
      .from(cronTable)
      .where(
        and(
          eq(cronTable.status, true),
          or(
            isNull(cronTable.nextRunTimeUtc),
            lte(cronTable.nextRunTimeUtc, now)
          )
        )
      );
  }, {});
}

export async function optimisticLockUpdateJob(
  jobId: number,
  now: number,
  nextRunTime: number,
  expectedNextRunTime: number | null
) {
  return withPostgresTransaction(
    async () => {
      const db = getPostgresDb();

      const updateRes = await db
        .update(cronTable)
        .set({
          lastRunTimeUtc: now,
          nextRunTimeUtc: nextRunTime,
          runCount: sql`${cronTable.runCount} + 1`,
          updateTimeUtc: now,
        })
        .where(
          and(
            eq(cronTable.id, jobId),
            expectedNextRunTime !== null
              ? eq(cronTable.nextRunTimeUtc, expectedNextRunTime)
              : isNull(cronTable.nextRunTimeUtc)
          )
        )
        .returning({ id: cronTable.id });
      return updateRes.length > 0;
    },
    { write: true }
  );
}

export async function addCronLog(data: InferInsertModel<typeof cronLogTable>) {
  return withPostgresTransaction(
    async () => {
      const db = getPostgresDb();

      await db.insert(cronLogTable).values(data);
    },
    { write: true }
  );
}

/** A lost external outcome stays visible and is never automatically dispatched again. */
export async function markAbandonedOccurrences(): Promise<number> {
  requireBackgroundLease();
  return withPostgresTransaction(
    async (db) => {
      const rows = await db
        .update(executions)
        .set({
          status: "unknown",
          finishedAtUtc: postgresNowMilliseconds(),
          resultCode: "EXECUTOR_LEASE_LOST",
        })
        .where(
          and(
            eq(executions.status, "running"),
            sql`NOT EXISTS (
        SELECT 1 FROM ${leases} WHERE ${leases.leaseKey} = ${executions.leaseKey}
          AND ${leases.owner} = ${executions.owner} AND ${leases.generation} = ${executions.generation}
          AND ${leases.expiresAtUtc} > ${postgresNowMilliseconds()})`
          )
        )
        .returning({ id: executions.id });
      return rows.length;
    },
    { write: true }
  );
}

class CronOccurrenceClaimLost extends Error {}

export async function claimCronOccurrence(
  job: { id: number; nextRunTimeUtc: number | null },
  now: number,
  nextRunTime: number
): Promise<number | null> {
  const lease = requireBackgroundLease();
  try {
    return await withPostgresTransaction(
      async (db) => {
        const [execution] = await db
          .insert(executions)
          .values({
            jobId: job.id,
            scheduledAtUtc: job.nextRunTimeUtc ?? 0,
            leaseKey: lease.leaseKey,
            owner: lease.owner,
            generation: lease.generation,
            status: "running",
            startedAtUtc: postgresNowMilliseconds(),
          })
          .onConflictDoNothing({
            target: [executions.jobId, executions.scheduledAtUtc],
          })
          .returning({ id: executions.id });
        if (!execution) {
          await db
            .update(cronTable)
            .set({ nextRunTimeUtc: nextRunTime, updateTimeUtc: now })
            .where(
              and(
                eq(cronTable.id, job.id),
                eq(cronTable.status, true),
                job.nextRunTimeUtc === null
                  ? isNull(cronTable.nextRunTimeUtc)
                  : eq(cronTable.nextRunTimeUtc, job.nextRunTimeUtc)
              )
            );
          return null;
        }
        const rows = await db
          .update(cronTable)
          .set({
            lastRunTimeUtc: now,
            nextRunTimeUtc: nextRunTime,
            runCount: sql`${cronTable.runCount} + 1`,
            updateTimeUtc: now,
          })
          .where(
            and(
              eq(cronTable.id, job.id),
              eq(cronTable.status, true),
              job.nextRunTimeUtc === null
                ? isNull(cronTable.nextRunTimeUtc)
                : eq(cronTable.nextRunTimeUtc, job.nextRunTimeUtc)
            )
          )
          .returning({ id: cronTable.id });
        if (!rows.length) throw new CronOccurrenceClaimLost();
        return execution.id;
      },
      { write: true }
    );
  } catch (error) {
    if (error instanceof CronOccurrenceClaimLost) return null;
    throw error;
  }
}

export async function finishCronOccurrence(
  executionId: number,
  data: InferInsertModel<typeof cronLogTable>,
  outcomeUnknown = false,
  retrySafe = false
): Promise<void> {
  const lease = requireBackgroundLease();
  await withPostgresTransaction(
    async (db) => {
      const status = data.status
        ? "succeeded"
        : outcomeUnknown
          ? "unknown"
          : "failed";
      const rows = await db
        .update(executions)
        .set({
          status,
          finishedAtUtc: postgresNowMilliseconds(),
          resultCode: outcomeUnknown
            ? "EXTERNAL_OUTCOME_UNKNOWN"
            : data.status
              ? "SUCCEEDED"
              : retrySafe
                ? "IDEMPOTENT_RETRY_SAFE"
                : "EXECUTOR_FAILED",
        })
        .where(
          and(
            eq(executions.id, executionId),
            eq(executions.owner, lease.owner),
            eq(executions.generation, lease.generation),
            eq(executions.status, "running")
          )
        )
        .returning({ id: executions.id });
      if (!rows.length)
        throw new Error(
          "Cron execution completion no longer belongs to this executor"
        );
      await db.insert(cronLogTable).values(data);
    },
    { write: true }
  );
}

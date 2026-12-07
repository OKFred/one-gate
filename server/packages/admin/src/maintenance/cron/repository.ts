import { isPostgresBackend } from "@hodor/core/db/postgresql/runtime";
import * as postgresRepository from "./repository.pg";
import db from "@hodor/core/db/index";
import { cronTable, cronLogTable, type CronPOLike } from "./model";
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
  if (isPostgresBackend()) return postgresRepository.findPage(params);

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
}

export async function findById(id: number) {
  if (isPostgresBackend()) return postgresRepository.findById(id);

  const rows = await db
    .select()
    .from(cronTable)
    .where(eq(cronTable.id, id))
    .limit(1);
  return rows[0] || null;
}

export async function onInsert(data: InferInsertModel<typeof cronTable>) {
  if (isPostgresBackend()) return postgresRepository.onInsert(data);

  const result = await db
    .insert(cronTable)
    .values(data)
    .returning({ id: cronTable.id });
  return result[0]?.id || null;
}

export async function onUpdate(
  id: number,
  data: Partial<Omit<InferInsertModel<typeof cronTable>, "id">>
) {
  if (isPostgresBackend()) return postgresRepository.onUpdate(id, data);

  const result = await db
    .update(cronTable)
    .set(data)
    .where(eq(cronTable.id, id))
    .returning({ id: cronTable.id });
  return result[0] || null;
}

export async function onDelete(id: number) {
  if (isPostgresBackend()) return postgresRepository.onDelete(id);

  const deletedCron = await db
    .delete(cronTable)
    .where(eq(cronTable.id, id))
    .returning({ id: cronTable.id });

  if (deletedCron[0]) {
    await db.delete(cronLogTable).where(eq(cronLogTable.jobId, id));
  }
  return deletedCron[0] || null;
}

export async function findLogsPage(params: {
  jobId: number;
  pageNo: number;
  pageSize: number;
}) {
  if (isPostgresBackend()) return postgresRepository.findLogsPage(params);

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
}

export async function findPendingJobs(now: number) {
  if (isPostgresBackend()) return postgresRepository.findPendingJobs(now);

  return await db
    .select()
    .from(cronTable)
    .where(
      and(
        eq(cronTable.status, true),
        or(isNull(cronTable.nextRunTimeUtc), lte(cronTable.nextRunTimeUtc, now))
      )
    );
}

export async function optimisticLockUpdateJob(
  jobId: number,
  now: number,
  nextRunTime: number,
  expectedNextRunTime: number | null
) {
  if (isPostgresBackend())
    return postgresRepository.optimisticLockUpdateJob(
      jobId,
      now,
      nextRunTime,
      expectedNextRunTime
    );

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
}

export async function addCronLog(data: InferInsertModel<typeof cronLogTable>) {
  if (isPostgresBackend()) return postgresRepository.addCronLog(data);

  await db.insert(cronLogTable).values(data);
}

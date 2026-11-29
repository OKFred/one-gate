import { and, eq, sql, type SQL, type SQLWrapper } from "drizzle-orm";
import {
  getPostgresDb,
  withPostgresTransaction,
} from "@hodor/core/db/postgresql/runtime";
import {
  postgresNowMilliseconds,
  postgresSafeInteger,
} from "@hodor/core/db/postgresql/sql";
import { isPostgresUniqueConflict } from "@hodor/core/db/postgresql/errors";
import {
  BusinessError,
  BusinessErrorCode,
} from "@hodor/core/middleware/errorHandler/businessError";
import type { TenantContext } from "../../tenant/context";
import { postgresTenantGuard } from "../../tenant/context.pg";
import { assetTable } from "../schema.pg";
import { AssetError } from "../errors";
import { human } from "./shared";

export function conflict(): never {
  throw new BusinessError(AssetError.STATE_CONFLICT);
}

export function readGuard(ctx: TenantContext): SQL {
  human(ctx);
  return postgresTenantGuard(ctx);
}

export function writeGuard(ctx: TenantContext): SQL {
  human(ctx);
  if (ctx.capability === "read")
    throw new BusinessError(BusinessErrorCode.PERMISSION_DENIED);
  return postgresTenantGuard(ctx);
}

export function version(column: SQLWrapper): SQL<number> {
  return sql<number>`GREATEST(${postgresNowMilliseconds()}, COALESCE(${column}, 0) + 1)`;
}

export function expectedVersion(
  column: SQLWrapper,
  expected: number | null
): SQL {
  return sql`${column} IS NOT DISTINCT FROM ${expected}`;
}

export function ownerActive(ctx: TenantContext, assetId: number): SQL {
  return sql`EXISTS (SELECT 1 FROM enterprise_asset AS owner WHERE owner.tenant_id = ${ctx.tenantId} AND owner.id = ${assetId} AND owner.status = 'active')`;
}

export function overlaps(
  start: number,
  end: number | null,
  otherStart: SQL,
  otherEnd: SQL
): SQL {
  return sql`(${otherEnd} IS NULL OR ${start}::bigint < ${otherEnd}) AND (${end}::bigint IS NULL OR ${otherStart} < ${end}::bigint)`;
}

export function intervalValid(start: number, end: number | null): SQL {
  return sql`${start}::bigint >= 0 AND ${start}::bigint <= ${postgresNowMilliseconds()}
    AND (${end}::bigint IS NULL OR (${end}::bigint > ${start}::bigint AND ${end}::bigint <= ${postgresNowMilliseconds()}))`;
}

export function oneId(rows: { id: number }[]): number {
  return rows.length === 1 ? rows[0].id : conflict();
}

export async function insertId(query: SQL): Promise<number> {
  const result = await getPostgresDb().execute<{ id: unknown }>(query);
  if (result.rows.length !== 1) conflict();
  return postgresSafeInteger(result.rows[0].id);
}

export async function write<T>(operation: () => Promise<T>): Promise<T> {
  return withPostgresTransaction(
    async () => {
      try {
        return await operation();
      } catch (error) {
        if (
          isPostgresUniqueConflict(
            error,
            "enterprise_asset_identifier_verified_unique"
          )
        )
          throw new BusinessError(AssetError.IDENTIFIER_CONFLICT);
        if (
          isPostgresUniqueConflict(error, "enterprise_asset_tenant_code_unique")
        )
          throw new BusinessError(AssetError.CODE_CONFLICT);
        throw error;
      }
    },
    { write: true }
  );
}

export const publicColumns = {
  id: assetTable.id,
  tenantId: assetTable.tenantId,
  assetId: assetTable.assetId,
  assetCode: assetTable.assetCode,
  name: assetTable.name,
  category: assetTable.category,
  brand: assetTable.brand,
  model: assetTable.model,
  remark: assetTable.remark,
  status: assetTable.status,
  retiredTimeUtc: assetTable.retiredTimeUtc,
  stateReason: assetTable.stateReason,
  creatorId: assetTable.creatorId,
  updaterId: assetTable.updaterId,
  createTimeUtc: assetTable.createTimeUtc,
  updateTimeUtc: assetTable.updateTimeUtc,
};

export async function assetCas(
  ctx: TenantContext,
  id: number,
  expected: number | null
): Promise<number> {
  return oneId(
    await getPostgresDb()
      .update(assetTable)
      .set({
        updaterId: human(ctx),
        updateTimeUtc: version(assetTable.updateTimeUtc),
      })
      .where(
        and(
          eq(assetTable.tenantId, ctx.tenantId),
          eq(assetTable.id, id),
          eq(assetTable.status, "active"),
          expectedVersion(assetTable.updateTimeUtc, expected),
          writeGuard(ctx)
        )
      )
      .returning({ id: assetTable.id })
  );
}

import db from "@hodor/core/db/index";
import { getCurrentTimestampUtcSql } from "@hodor/core/utils/timestamp";
import {
  BusinessError,
  BusinessErrorCode,
} from "@hodor/core/middleware/errorHandler/businessError";
import { and, eq, sql, type SQL, type SQLWrapper } from "drizzle-orm";
import { tenantGuard, type TenantContext } from "../../tenant/context";
import { assetTable } from "../model";
import { human } from "./shared";

export function readGuard(ctx: TenantContext): SQL {
  human(ctx);
  return tenantGuard(ctx);
}

export function writeGuard(ctx: TenantContext): SQL {
  human(ctx);
  if (ctx.capability === "read")
    throw new BusinessError(BusinessErrorCode.PERMISSION_DENIED);
  return tenantGuard(ctx);
}

/** A zero-row CAS must abort the transaction before any following mutation can commit. */
export function assertChanged() {
  return db
    .select({
      accepted: sql<string>`json(CASE WHEN changes() = 1 THEN '{}' ELSE 'asset_write_conflict' END)`,
    })
    .from(sql`(SELECT 1) AS asset_write_assertion`);
}

export const publicAssetColumns = {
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

export function expectedVersion(
  field: SQLWrapper,
  expected: number | null
): SQL {
  return sql`${field} IS ${expected}`;
}

export function ownerActive(ctx: TenantContext, assetId: number): SQL {
  return sql`EXISTS (SELECT 1 FROM enterprise_asset AS owner
    WHERE owner.tenant_id = ${ctx.tenantId} AND owner.id = ${assetId} AND owner.status = 'active')`;
}

export function overlaps(
  start: number,
  end: number | null,
  otherStart: SQL,
  otherEnd: SQL
): SQL {
  return sql`(${otherEnd} IS NULL OR ${start} < ${otherEnd})
    AND (${end} IS NULL OR ${otherStart} < ${end})`;
}

export function intervalValid(start: number, end: number | null): SQL {
  return sql`${start} >= 0 AND ${start} <= ${getCurrentTimestampUtcSql()}
    AND (${end} IS NULL OR (${end} > ${start} AND ${end} <= ${getCurrentTimestampUtcSql()}))`;
}

export function assetCas(
  ctx: TenantContext,
  id: number,
  expected: number | null
) {
  return db
    .update(assetTable)
    .set({
      updaterId: human(ctx),
      updateTimeUtc: sql`MAX(${getCurrentTimestampUtcSql()}, COALESCE(${assetTable.updateTimeUtc}, 0) + 1)`,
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
    .returning({ id: assetTable.id });
}

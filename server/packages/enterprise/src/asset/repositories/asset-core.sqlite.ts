import db from "@hodor/core/db/index";
import { getCurrentTimestampUtcSql } from "@hodor/core/utils/timestamp";
import { and, asc, count, desc, eq, like, or, sql } from "drizzle-orm";
import type { TenantContext } from "../../tenant/context";
import {
  assetTable,
  assetAssignmentTable,
  assetMeasurementBindingTable,
  type AssetListInput,
  type AssetAddInput,
  type AssetUpdateInput,
  type AssetStateInput,
} from "../model";
import { guardedAssetWrite } from "../errors";
import { human, pages, pagination } from "./shared";
import {
  assertChanged,
  expectedVersion,
  publicAssetColumns,
  readGuard,
  writeGuard,
} from "./sqlite-shared";

export async function findPage(ctx: TenantContext, input: AssetListInput) {
  const { pageNo, pageSize } = pagination(input);
  const where = and(
    eq(assetTable.tenantId, ctx.tenantId),
    readGuard(ctx),
    input.keyword
      ? or(
          like(assetTable.name, `%${input.keyword}%`),
          like(assetTable.assetCode, `%${input.keyword}%`)
        )
      : undefined,
    input.category ? eq(assetTable.category, input.category) : undefined,
    input.status ? eq(assetTable.status, input.status) : undefined
  );
  const total =
    (await db.select({ total: count() }).from(assetTable).where(where))[0]
      ?.total ?? 0;
  const sort = publicAssetColumns[input.orderBy ?? "id"];
  const list = await db
    .select(publicAssetColumns)
    .from(assetTable)
    .where(where)
    .orderBy(input.descend === false ? asc(sort) : desc(sort))
    .limit(pageSize)
    .offset((pageNo - 1) * pageSize);
  return pages(list, total, pageNo, pageSize);
}

export async function findById(ctx: TenantContext, id: number) {
  return (
    (
      await db
        .select(publicAssetColumns)
        .from(assetTable)
        .where(
          and(
            eq(assetTable.tenantId, ctx.tenantId),
            eq(assetTable.id, id),
            readGuard(ctx)
          )
        )
        .limit(1)
    )[0] ?? null
  );
}

export async function add(ctx: TenantContext, input: AssetAddInput) {
  const id = crypto.randomUUID();
  const [result] = await guardedAssetWrite(() =>
    db.batch([
      db
        .insert(assetTable)
        .select(
          sql`SELECT NULL, ${ctx.tenantId}, ${id}, ${input.assetCode?.trim() || null},
        ${input.name.trim()}, ${input.category}, ${input.brand?.trim() || null}, ${input.model?.trim() || null},
        ${input.remark?.trim() || null}, 'active', NULL, NULL, ${human(ctx)}, NULL, ${getCurrentTimestampUtcSql()}, NULL
        WHERE ${writeGuard(ctx)}`
        )
        .returning({ id: assetTable.id }),
      assertChanged(),
    ])
  );
  return result[0].id;
}

export async function update(ctx: TenantContext, input: AssetUpdateInput) {
  const [result] = await guardedAssetWrite(() =>
    db.batch([
      db
        .update(assetTable)
        .set({
          name: input.name.trim(),
          category: input.category,
          assetCode: input.assetCode?.trim() || null,
          brand: input.brand?.trim() || null,
          model: input.model?.trim() || null,
          remark: input.remark?.trim() || null,
          updaterId: human(ctx),
          updateTimeUtc: sql`MAX(${getCurrentTimestampUtcSql()}, COALESCE(${assetTable.updateTimeUtc}, 0) + 1)`,
        })
        .where(
          and(
            eq(assetTable.tenantId, ctx.tenantId),
            eq(assetTable.id, input.id),
            eq(assetTable.status, "active"),
            expectedVersion(
              assetTable.updateTimeUtc,
              input.expectedUpdateTimeUtc
            ),
            writeGuard(ctx),
            sql`(${input.category} = 'host' OR NOT EXISTS (SELECT 1 FROM enterprise_asset_assignment AS child
          WHERE child.tenant_id = ${ctx.tenantId} AND child.host_asset_id = ${input.id} AND child.valid_to_utc IS NULL))`
          )
        )
        .returning({ id: assetTable.id }),
      assertChanged(),
    ])
  );
  return result[0].id;
}

export async function retire(ctx: TenantContext, input: AssetStateInput) {
  const actor = human(ctx);
  const [result] = await guardedAssetWrite(() =>
    db.batch([
      db
        .update(assetTable)
        .set({
          status: "retired",
          retiredTimeUtc: getCurrentTimestampUtcSql(),
          stateReason: input.reason.trim(),
          updaterId: actor,
          updateTimeUtc: sql`MAX(${getCurrentTimestampUtcSql()}, COALESCE(${assetTable.updateTimeUtc}, 0) + 1)`,
        })
        .where(
          and(
            eq(assetTable.tenantId, ctx.tenantId),
            eq(assetTable.id, input.id),
            eq(assetTable.status, "active"),
            expectedVersion(
              assetTable.updateTimeUtc,
              input.expectedUpdateTimeUtc
            ),
            writeGuard(ctx),
            sql`NOT EXISTS (SELECT 1 FROM enterprise_asset_assignment AS child
          WHERE child.tenant_id = ${ctx.tenantId} AND child.host_asset_id = ${input.id} AND child.valid_to_utc IS NULL)`,
            sql`NOT EXISTS (SELECT 1 FROM enterprise_asset_assignment AS history WHERE history.tenant_id = ${ctx.tenantId}
          AND history.asset_id = ${input.id} AND history.valid_to_utc IS NULL AND history.valid_from_utc >= ${getCurrentTimestampUtcSql()})`,
            sql`NOT EXISTS (SELECT 1 FROM enterprise_asset_measurement_binding AS history WHERE history.tenant_id = ${ctx.tenantId}
          AND history.asset_id = ${input.id} AND history.valid_to_utc IS NULL AND history.valid_from_utc >= ${getCurrentTimestampUtcSql()})`
          )
        )
        .returning({ id: assetTable.id }),
      assertChanged(),
      db
        .update(assetAssignmentTable)
        .set({
          validToUtc: sql`(SELECT retired_time_utc FROM enterprise_asset WHERE tenant_id = ${ctx.tenantId} AND id = ${input.id})`,
          closeReason: input.reason.trim(),
          updaterId: actor,
          updateTimeUtc: sql`MAX(${getCurrentTimestampUtcSql()}, COALESCE(${assetAssignmentTable.updateTimeUtc}, 0) + 1)`,
        })
        .where(
          and(
            eq(assetAssignmentTable.tenantId, ctx.tenantId),
            eq(assetAssignmentTable.assetId, input.id),
            sql`${assetAssignmentTable.validToUtc} IS NULL`
          )
        ),
      db
        .update(assetMeasurementBindingTable)
        .set({
          validToUtc: sql`(SELECT retired_time_utc FROM enterprise_asset WHERE tenant_id = ${ctx.tenantId} AND id = ${input.id})`,
          closeReason: input.reason.trim(),
          updaterId: actor,
          updateTimeUtc: sql`MAX(${getCurrentTimestampUtcSql()}, COALESCE(${assetMeasurementBindingTable.updateTimeUtc}, 0) + 1)`,
        })
        .where(
          and(
            eq(assetMeasurementBindingTable.tenantId, ctx.tenantId),
            eq(assetMeasurementBindingTable.assetId, input.id),
            sql`${assetMeasurementBindingTable.validToUtc} IS NULL`
          )
        ),
    ])
  );
  return result[0].id;
}

export async function activate(ctx: TenantContext, input: AssetStateInput) {
  const [result] = await guardedAssetWrite(() =>
    db.batch([
      db
        .update(assetTable)
        .set({
          status: "active",
          retiredTimeUtc: null,
          stateReason: input.reason.trim(),
          updaterId: human(ctx),
          updateTimeUtc: sql`MAX(${getCurrentTimestampUtcSql()}, COALESCE(${assetTable.updateTimeUtc}, 0) + 1)`,
        })
        .where(
          and(
            eq(assetTable.tenantId, ctx.tenantId),
            eq(assetTable.id, input.id),
            eq(assetTable.status, "retired"),
            expectedVersion(
              assetTable.updateTimeUtc,
              input.expectedUpdateTimeUtc
            ),
            writeGuard(ctx)
          )
        )
        .returning({ id: assetTable.id }),
      assertChanged(),
    ])
  );
  return result[0].id;
}

import db from "@hodor/core/db/index";
import { getCurrentTimestampUtcSql } from "@hodor/core/utils/timestamp";
import { and, asc, count, desc, eq, sql } from "drizzle-orm";
import type { TenantContext } from "../../tenant/context";
import {
  assetAssignmentTable,
  assetMeasurementBindingTable,
  type AssignInput,
  type BindInput,
  type ChildListInput,
  type CloseRelationInput,
} from "../model";
import { guardedAssetWrite } from "../errors";
import { human, pages, pagination } from "./shared";
import {
  assertChanged,
  assetCas,
  expectedVersion,
  intervalValid,
  overlaps,
  ownerActive,
  readGuard,
  writeGuard,
} from "./sqlite-shared";

export async function assignments(ctx: TenantContext, input: ChildListInput) {
  const { pageNo, pageSize } = pagination(input);
  const where = and(
    eq(assetAssignmentTable.tenantId, ctx.tenantId),
    eq(assetAssignmentTable.assetId, input.assetId),
    readGuard(ctx)
  );
  const total =
    (
      await db
        .select({ total: count() })
        .from(assetAssignmentTable)
        .where(where)
    )[0]?.total ?? 0;
  const list = await db
    .select()
    .from(assetAssignmentTable)
    .where(where)
    .orderBy(
      input.descend === false
        ? asc(assetAssignmentTable.validFromUtc)
        : desc(assetAssignmentTable.validFromUtc),
      asc(assetAssignmentTable.id)
    )
    .limit(pageSize)
    .offset((pageNo - 1) * pageSize);
  return pages(list, total, pageNo, pageSize);
}

export async function assign(ctx: TenantContext, input: AssignInput) {
  const end = input.validToUtc ?? null;
  const oldId = input.replacesId ?? null;
  const replacement =
    oldId === null
      ? sql`1 = 1`
      : sql`EXISTS (SELECT 1 FROM enterprise_asset_assignment AS previous
      WHERE previous.tenant_id = ${ctx.tenantId} AND previous.asset_id = ${input.assetId} AND previous.id = ${oldId}
      AND previous.valid_to_utc IS NULL AND previous.valid_from_utc < ${input.validFromUtc}
      AND previous.update_time_utc IS ${input.expectedUpdateTimeUtc ?? null})`;
  const host =
    input.hostAssetId === null
      ? sql`1 = 1`
      : sql`EXISTS (SELECT 1 FROM enterprise_asset AS host
      JOIN enterprise_asset AS owner ON owner.tenant_id = host.tenant_id
      WHERE host.tenant_id = ${ctx.tenantId} AND host.id = ${input.hostAssetId} AND host.category = 'host' AND host.status = 'active'
      AND owner.id = ${input.assetId} AND owner.category != 'host' AND owner.id != host.id)`;
  const insert = db
    .insert(assetAssignmentTable)
    .select(
      sql`SELECT NULL, ${ctx.tenantId}, ${input.assetId},
      ${input.hostAssetId}, ${input.location.trim()}, ${input.validFromUtc}, ${end}, ${input.reason.trim()}, NULL,
      ${human(ctx)}, NULL, ${getCurrentTimestampUtcSql()}, NULL
      WHERE ${writeGuard(ctx)} AND ${ownerActive(ctx, input.assetId)} AND ${intervalValid(input.validFromUtc, end)}
      AND ${host} AND ${replacement} AND NOT EXISTS (SELECT 1 FROM enterprise_asset_assignment AS history
        WHERE history.tenant_id = ${ctx.tenantId} AND history.asset_id = ${input.assetId}
        AND (${oldId} IS NULL OR history.id != ${oldId})
        AND ${overlaps(input.validFromUtc, end, sql`history.valid_from_utc`, sql`history.valid_to_utc`)})`
    )
    .returning({ id: assetAssignmentTable.id });
  if (oldId === null) {
    const [, , result] = await guardedAssetWrite(() =>
      db.batch([
        assetCas(ctx, input.assetId, input.expectedAssetUpdateTimeUtc),
        assertChanged(),
        insert,
        assertChanged(),
      ])
    );
    return result[0].id;
  }
  const [, , result] = await guardedAssetWrite(() =>
    db.batch([
      assetCas(ctx, input.assetId, input.expectedAssetUpdateTimeUtc),
      assertChanged(),
      insert,
      assertChanged(),
      db
        .update(assetAssignmentTable)
        .set({
          validToUtc: input.validFromUtc,
          closeReason: input.reason.trim(),
          updaterId: human(ctx),
          updateTimeUtc: sql`MAX(${getCurrentTimestampUtcSql()}, COALESCE(${assetAssignmentTable.updateTimeUtc}, 0) + 1)`,
        })
        .where(
          and(
            eq(assetAssignmentTable.tenantId, ctx.tenantId),
            eq(assetAssignmentTable.assetId, input.assetId),
            eq(assetAssignmentTable.id, oldId),
            sql`${assetAssignmentTable.validToUtc} IS NULL`,
            expectedVersion(
              assetAssignmentTable.updateTimeUtc,
              input.expectedUpdateTimeUtc ?? null
            ),
            writeGuard(ctx)
          )
        )
        .returning({ id: assetAssignmentTable.id }),
      assertChanged(),
    ])
  );
  return result[0].id;
}

export async function closeAssignment(
  ctx: TenantContext,
  input: CloseRelationInput
) {
  const [, , result] = await guardedAssetWrite(() =>
    db.batch([
      assetCas(ctx, input.assetId, input.expectedAssetUpdateTimeUtc),
      assertChanged(),
      db
        .update(assetAssignmentTable)
        .set({
          validToUtc: input.validToUtc,
          closeReason: input.reason.trim(),
          updaterId: human(ctx),
          updateTimeUtc: sql`MAX(${getCurrentTimestampUtcSql()}, COALESCE(${assetAssignmentTable.updateTimeUtc}, 0) + 1)`,
        })
        .where(
          and(
            eq(assetAssignmentTable.tenantId, ctx.tenantId),
            eq(assetAssignmentTable.assetId, input.assetId),
            eq(assetAssignmentTable.id, input.id),
            sql`${assetAssignmentTable.validToUtc} IS NULL`,
            expectedVersion(
              assetAssignmentTable.updateTimeUtc,
              input.expectedUpdateTimeUtc
            ),
            sql`${input.validToUtc} > ${assetAssignmentTable.validFromUtc} AND ${input.validToUtc} <= ${getCurrentTimestampUtcSql()}`,
            writeGuard(ctx)
          )
        )
        .returning({ id: assetAssignmentTable.id }),
      assertChanged(),
    ])
  );
  return result[0].id;
}

export async function bindings(ctx: TenantContext, input: ChildListInput) {
  const { pageNo, pageSize } = pagination(input);
  const where = and(
    eq(assetMeasurementBindingTable.tenantId, ctx.tenantId),
    eq(assetMeasurementBindingTable.assetId, input.assetId),
    readGuard(ctx)
  );
  const total =
    (
      await db
        .select({ total: count() })
        .from(assetMeasurementBindingTable)
        .where(where)
    )[0]?.total ?? 0;
  const list = await db
    .select()
    .from(assetMeasurementBindingTable)
    .where(where)
    .orderBy(
      input.descend === false
        ? asc(assetMeasurementBindingTable.validFromUtc)
        : desc(assetMeasurementBindingTable.validFromUtc),
      asc(assetMeasurementBindingTable.id)
    )
    .limit(pageSize)
    .offset((pageNo - 1) * pageSize);
  return pages(list, total, pageNo, pageSize);
}

export async function bind(ctx: TenantContext, input: BindInput) {
  const end = input.validToUtc ?? null;
  const oldId = input.replacesId ?? null;
  const key = (
    alias: string
  ) => sql`${sql.identifier(alias)}.source_system = ${input.sourceSystem.trim()}
      AND ${sql.identifier(alias)}.collector_id = ${input.collectorId.trim()} AND ${sql.identifier(alias)}.device_id = ${input.deviceId.trim()}
      AND ${sql.identifier(alias)}.metric = ${input.metric.trim()} AND ${sql.identifier(alias)}.channel = ${input.channel.trim()}`;
  const replacement =
    oldId === null
      ? sql`1 = 1`
      : sql`EXISTS (SELECT 1 FROM enterprise_asset_measurement_binding AS previous
      WHERE previous.tenant_id = ${ctx.tenantId} AND previous.asset_id = ${input.assetId} AND previous.id = ${oldId}
      AND previous.valid_to_utc IS NULL AND previous.valid_from_utc < ${input.validFromUtc}
      AND previous.update_time_utc IS ${input.expectedUpdateTimeUtc ?? null})`;
  const insert = db
    .insert(assetMeasurementBindingTable)
    .select(
      sql`SELECT NULL, ${ctx.tenantId}, ${input.assetId},
      ${input.sourceSystem.trim()}, ${input.collectorId.trim()}, ${input.deviceId.trim()}, ${input.metric.trim()}, ${input.channel.trim()},
      ${input.validFromUtc}, ${end}, ${input.reason.trim()}, NULL, ${human(ctx)}, NULL, ${getCurrentTimestampUtcSql()}, NULL
      WHERE ${writeGuard(ctx)} AND ${ownerActive(ctx, input.assetId)} AND ${intervalValid(input.validFromUtc, end)}
      AND ${replacement} AND NOT EXISTS (SELECT 1 FROM enterprise_asset_measurement_binding AS history
        WHERE history.tenant_id = ${ctx.tenantId} AND ${key("history")} AND (${oldId} IS NULL OR history.id != ${oldId})
        AND ${overlaps(input.validFromUtc, end, sql`history.valid_from_utc`, sql`history.valid_to_utc`)})`
    )
    .returning({ id: assetMeasurementBindingTable.id });
  if (oldId === null) {
    const [, , result] = await guardedAssetWrite(() =>
      db.batch([
        assetCas(ctx, input.assetId, input.expectedAssetUpdateTimeUtc),
        assertChanged(),
        insert,
        assertChanged(),
      ])
    );
    return result[0].id;
  }
  const [, , result] = await guardedAssetWrite(() =>
    db.batch([
      assetCas(ctx, input.assetId, input.expectedAssetUpdateTimeUtc),
      assertChanged(),
      insert,
      assertChanged(),
      db
        .update(assetMeasurementBindingTable)
        .set({
          validToUtc: input.validFromUtc,
          closeReason: input.reason.trim(),
          updaterId: human(ctx),
          updateTimeUtc: sql`MAX(${getCurrentTimestampUtcSql()}, COALESCE(${assetMeasurementBindingTable.updateTimeUtc}, 0) + 1)`,
        })
        .where(
          and(
            eq(assetMeasurementBindingTable.tenantId, ctx.tenantId),
            eq(assetMeasurementBindingTable.assetId, input.assetId),
            eq(assetMeasurementBindingTable.id, oldId),
            sql`${assetMeasurementBindingTable.validToUtc} IS NULL`,
            expectedVersion(
              assetMeasurementBindingTable.updateTimeUtc,
              input.expectedUpdateTimeUtc ?? null
            ),
            writeGuard(ctx)
          )
        )
        .returning({ id: assetMeasurementBindingTable.id }),
      assertChanged(),
    ])
  );
  return result[0].id;
}

export async function closeBinding(
  ctx: TenantContext,
  input: CloseRelationInput
) {
  const [, , result] = await guardedAssetWrite(() =>
    db.batch([
      assetCas(ctx, input.assetId, input.expectedAssetUpdateTimeUtc),
      assertChanged(),
      db
        .update(assetMeasurementBindingTable)
        .set({
          validToUtc: input.validToUtc,
          closeReason: input.reason.trim(),
          updaterId: human(ctx),
          updateTimeUtc: sql`MAX(${getCurrentTimestampUtcSql()}, COALESCE(${assetMeasurementBindingTable.updateTimeUtc}, 0) + 1)`,
        })
        .where(
          and(
            eq(assetMeasurementBindingTable.tenantId, ctx.tenantId),
            eq(assetMeasurementBindingTable.assetId, input.assetId),
            eq(assetMeasurementBindingTable.id, input.id),
            sql`${assetMeasurementBindingTable.validToUtc} IS NULL`,
            expectedVersion(
              assetMeasurementBindingTable.updateTimeUtc,
              input.expectedUpdateTimeUtc
            ),
            sql`${input.validToUtc} > ${assetMeasurementBindingTable.validFromUtc} AND ${input.validToUtc} <= ${getCurrentTimestampUtcSql()}`,
            writeGuard(ctx)
          )
        )
        .returning({ id: assetMeasurementBindingTable.id }),
      assertChanged(),
    ])
  );
  return result[0].id;
}

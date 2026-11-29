import { and, asc, desc, eq, sql } from "drizzle-orm";
import {
  getPostgresDb,
  withPostgresTransaction,
} from "@hodor/core/db/postgresql/runtime";
import {
  postgresNowMilliseconds,
  postgresSafeInteger,
} from "@hodor/core/db/postgresql/sql";
import type { TenantContext } from "../../tenant/context";
import {
  assetAssignmentTable,
  assetMeasurementBindingTable,
} from "../schema.pg";
import type {
  AssignInput,
  BindInput,
  ChildListInput,
  CloseRelationInput,
} from "../model";
import { human, pages, pagination } from "./shared";
import {
  assetCas,
  expectedVersion,
  insertId,
  intervalValid,
  oneId,
  overlaps,
  ownerActive,
  readGuard,
  version,
  write,
  writeGuard,
} from "./pg-shared";

export function assignments(ctx: TenantContext, input: ChildListInput) {
  return withPostgresTransaction(async () => {
    const db = getPostgresDb();
    const { pageNo, pageSize } = pagination(input);
    const where = and(
      eq(assetAssignmentTable.tenantId, ctx.tenantId),
      eq(assetAssignmentTable.assetId, input.assetId),
      readGuard(ctx)
    );
    const [total] = await db
      .select({ total: sql`count(*)`.mapWith(postgresSafeInteger) })
      .from(assetAssignmentTable)
      .where(where);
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
    return pages(list, total?.total ?? 0, pageNo, pageSize);
  });
}

export function assign(
  ctx: TenantContext,
  input: AssignInput
): Promise<number> {
  return write(async () => {
    await assetCas(ctx, input.assetId, input.expectedAssetUpdateTimeUtc);
    const end = input.validToUtc ?? null;
    const oldId = input.replacesId ?? null;
    const replacement =
      oldId === null
        ? sql`TRUE`
        : sql`EXISTS (SELECT 1 FROM enterprise_asset_assignment AS previous WHERE previous.tenant_id = ${ctx.tenantId}
        AND previous.asset_id = ${input.assetId} AND previous.id = ${oldId} AND previous.valid_to_utc IS NULL AND previous.valid_from_utc < ${input.validFromUtc}
        AND previous.update_time_utc IS NOT DISTINCT FROM ${input.expectedUpdateTimeUtc ?? null})`;
    const host =
      input.hostAssetId === null
        ? sql`TRUE`
        : sql`EXISTS (SELECT 1 FROM enterprise_asset AS host JOIN enterprise_asset AS owner ON owner.tenant_id = host.tenant_id
        WHERE host.tenant_id = ${ctx.tenantId} AND host.id = ${input.hostAssetId} AND host.category = 'host' AND host.status = 'active'
          AND owner.id = ${input.assetId} AND owner.category != 'host' AND owner.id != host.id)`;
    const id =
      await insertId(sql`INSERT INTO enterprise_asset_assignment (tenant_id, asset_id, host_asset_id, location, valid_from_utc, valid_to_utc,
        reason, close_reason, creator_id, updater_id, create_time_utc, update_time_utc)
        SELECT ${ctx.tenantId}, ${input.assetId}, ${input.hostAssetId}, ${input.location.trim()}, ${input.validFromUtc}, ${end}, ${input.reason.trim()},
          NULL, ${human(ctx)}, NULL, ${postgresNowMilliseconds()}, NULL
        WHERE ${writeGuard(ctx)} AND ${ownerActive(ctx, input.assetId)} AND ${intervalValid(input.validFromUtc, end)} AND ${host} AND ${replacement}
          AND NOT EXISTS (SELECT 1 FROM enterprise_asset_assignment AS history WHERE history.tenant_id = ${ctx.tenantId} AND history.asset_id = ${input.assetId}
            AND (${oldId}::bigint IS NULL OR history.id != ${oldId}::bigint) AND ${overlaps(input.validFromUtc, end, sql`history.valid_from_utc`, sql`history.valid_to_utc`)}) RETURNING id`);
    if (oldId !== null) {
      oneId(
        await getPostgresDb()
          .update(assetAssignmentTable)
          .set({
            validToUtc: input.validFromUtc,
            closeReason: input.reason.trim(),
            updaterId: human(ctx),
            updateTimeUtc: version(assetAssignmentTable.updateTimeUtc),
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
          .returning({ id: assetAssignmentTable.id })
      );
    }
    return id;
  });
}

export function closeAssignment(
  ctx: TenantContext,
  input: CloseRelationInput
): Promise<number> {
  return write(async () => {
    await assetCas(ctx, input.assetId, input.expectedAssetUpdateTimeUtc);
    return oneId(
      await getPostgresDb()
        .update(assetAssignmentTable)
        .set({
          validToUtc: input.validToUtc,
          closeReason: input.reason.trim(),
          updaterId: human(ctx),
          updateTimeUtc: version(assetAssignmentTable.updateTimeUtc),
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
            sql`${input.validToUtc} > ${assetAssignmentTable.validFromUtc} AND ${input.validToUtc}::bigint <= ${postgresNowMilliseconds()}`,
            writeGuard(ctx)
          )
        )
        .returning({ id: assetAssignmentTable.id })
    );
  });
}

export function bindings(ctx: TenantContext, input: ChildListInput) {
  return withPostgresTransaction(async () => {
    const db = getPostgresDb();
    const { pageNo, pageSize } = pagination(input);
    const where = and(
      eq(assetMeasurementBindingTable.tenantId, ctx.tenantId),
      eq(assetMeasurementBindingTable.assetId, input.assetId),
      readGuard(ctx)
    );
    const [total] = await db
      .select({ total: sql`count(*)`.mapWith(postgresSafeInteger) })
      .from(assetMeasurementBindingTable)
      .where(where);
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
    return pages(list, total?.total ?? 0, pageNo, pageSize);
  });
}

export function bind(ctx: TenantContext, input: BindInput): Promise<number> {
  return write(async () => {
    await assetCas(ctx, input.assetId, input.expectedAssetUpdateTimeUtc);
    const end = input.validToUtc ?? null;
    const oldId = input.replacesId ?? null;
    const key = (
      alias: string
    ) => sql`${sql.identifier(alias)}.source_system = ${input.sourceSystem.trim()}
        AND ${sql.identifier(alias)}.collector_id = ${input.collectorId.trim()} AND ${sql.identifier(alias)}.device_id = ${input.deviceId.trim()}
        AND ${sql.identifier(alias)}.metric = ${input.metric.trim()} AND ${sql.identifier(alias)}.channel = ${input.channel.trim()}`;
    const replacement =
      oldId === null
        ? sql`TRUE`
        : sql`EXISTS (SELECT 1 FROM enterprise_asset_measurement_binding AS previous WHERE previous.tenant_id = ${ctx.tenantId}
        AND previous.asset_id = ${input.assetId} AND previous.id = ${oldId} AND previous.valid_to_utc IS NULL AND previous.valid_from_utc < ${input.validFromUtc}
        AND previous.update_time_utc IS NOT DISTINCT FROM ${input.expectedUpdateTimeUtc ?? null})`;
    const id =
      await insertId(sql`INSERT INTO enterprise_asset_measurement_binding (tenant_id, asset_id, source_system, collector_id, device_id, metric, channel,
        valid_from_utc, valid_to_utc, reason, close_reason, creator_id, updater_id, create_time_utc, update_time_utc)
        SELECT ${ctx.tenantId}, ${input.assetId}, ${input.sourceSystem.trim()}, ${input.collectorId.trim()}, ${input.deviceId.trim()}, ${input.metric.trim()}, ${input.channel.trim()},
          ${input.validFromUtc}, ${end}, ${input.reason.trim()}, NULL, ${human(ctx)}, NULL, ${postgresNowMilliseconds()}, NULL
        WHERE ${writeGuard(ctx)} AND ${ownerActive(ctx, input.assetId)} AND ${intervalValid(input.validFromUtc, end)} AND ${replacement}
          AND NOT EXISTS (SELECT 1 FROM enterprise_asset_measurement_binding AS history WHERE history.tenant_id = ${ctx.tenantId} AND ${key("history")}
            AND (${oldId}::bigint IS NULL OR history.id != ${oldId}::bigint) AND ${overlaps(input.validFromUtc, end, sql`history.valid_from_utc`, sql`history.valid_to_utc`)}) RETURNING id`);
    if (oldId !== null) {
      oneId(
        await getPostgresDb()
          .update(assetMeasurementBindingTable)
          .set({
            validToUtc: input.validFromUtc,
            closeReason: input.reason.trim(),
            updaterId: human(ctx),
            updateTimeUtc: version(assetMeasurementBindingTable.updateTimeUtc),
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
          .returning({ id: assetMeasurementBindingTable.id })
      );
    }
    return id;
  });
}

export function closeBinding(
  ctx: TenantContext,
  input: CloseRelationInput
): Promise<number> {
  return write(async () => {
    await assetCas(ctx, input.assetId, input.expectedAssetUpdateTimeUtc);
    return oneId(
      await getPostgresDb()
        .update(assetMeasurementBindingTable)
        .set({
          validToUtc: input.validToUtc,
          closeReason: input.reason.trim(),
          updaterId: human(ctx),
          updateTimeUtc: version(assetMeasurementBindingTable.updateTimeUtc),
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
            sql`${input.validToUtc} > ${assetMeasurementBindingTable.validFromUtc} AND ${input.validToUtc}::bigint <= ${postgresNowMilliseconds()}`,
            writeGuard(ctx)
          )
        )
        .returning({ id: assetMeasurementBindingTable.id })
    );
  });
}

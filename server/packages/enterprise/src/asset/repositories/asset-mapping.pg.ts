import { and, asc, eq, sql } from "drizzle-orm";
import {
  getPostgresDb,
  withPostgresTransaction,
} from "@hodor/core/db/postgresql/runtime";
import { postgresSafeInteger } from "@hodor/core/db/postgresql/sql";
import { BusinessError } from "@hodor/core/middleware/errorHandler/businessError";
import type { TenantContext } from "../../tenant/context";
import { postgresTenantGuard } from "../../tenant/context.pg";
import { assetTable, assetMeasurementBindingTable } from "../schema.pg";
import type { MappingListInput, MappingResolveInput } from "../model";
import { AssetError } from "../errors";
import { pages, pagination } from "./shared";

function projection() {
  return {
    assetId: assetTable.assetId,
    bindingId: assetMeasurementBindingTable.id,
    sourceSystem: assetMeasurementBindingTable.sourceSystem,
    collectorId: assetMeasurementBindingTable.collectorId,
    deviceId: assetMeasurementBindingTable.deviceId,
    metric: assetMeasurementBindingTable.metric,
    channel: assetMeasurementBindingTable.channel,
    validFromUtc: assetMeasurementBindingTable.validFromUtc,
    validToUtc: assetMeasurementBindingTable.validToUtc,
    updateTimeUtc: assetMeasurementBindingTable.updateTimeUtc,
  };
}

export function resolve(ctx: TenantContext, input: MappingResolveInput) {
  return withPostgresTransaction(async () => {
    const rows = await getPostgresDb()
      .select(projection())
      .from(assetMeasurementBindingTable)
      .innerJoin(
        assetTable,
        and(
          eq(assetTable.tenantId, assetMeasurementBindingTable.tenantId),
          eq(assetTable.id, assetMeasurementBindingTable.assetId)
        )
      )
      .where(
        and(
          eq(assetMeasurementBindingTable.tenantId, ctx.tenantId),
          postgresTenantGuard(ctx),
          eq(
            assetMeasurementBindingTable.sourceSystem,
            input.sourceSystem.trim()
          ),
          eq(
            assetMeasurementBindingTable.collectorId,
            input.collectorId.trim()
          ),
          eq(assetMeasurementBindingTable.deviceId, input.deviceId.trim()),
          eq(assetMeasurementBindingTable.metric, input.metric.trim()),
          eq(assetMeasurementBindingTable.channel, input.channel.trim()),
          sql`${assetMeasurementBindingTable.validFromUtc} <= ${input.observedTimeUtc}`,
          sql`(${assetMeasurementBindingTable.validToUtc} IS NULL OR ${assetMeasurementBindingTable.validToUtc} > ${input.observedTimeUtc})`
        )
      )
      .limit(2);
    if (rows.length > 1) throw new BusinessError(AssetError.AMBIGUOUS_MAPPING);
    return rows[0]
      ? { status: "matched" as const, mapping: rows[0] }
      : { status: "unmapped" as const, mapping: null };
  });
}

export function mappingPage(ctx: TenantContext, input: MappingListInput) {
  return withPostgresTransaction(async () => {
    const db = getPostgresDb();
    const { pageNo, pageSize } = pagination(input);
    const where = and(
      eq(assetMeasurementBindingTable.tenantId, ctx.tenantId),
      postgresTenantGuard(ctx),
      input.sourceSystem
        ? eq(
            assetMeasurementBindingTable.sourceSystem,
            input.sourceSystem.trim()
          )
        : undefined,
      input.collectorId
        ? eq(assetMeasurementBindingTable.collectorId, input.collectorId.trim())
        : undefined
    );
    const [total] = await db
      .select({ total: sql`count(*)`.mapWith(postgresSafeInteger) })
      .from(assetMeasurementBindingTable)
      .where(where);
    const list = await db
      .select(projection())
      .from(assetMeasurementBindingTable)
      .innerJoin(
        assetTable,
        and(
          eq(assetTable.tenantId, assetMeasurementBindingTable.tenantId),
          eq(assetTable.id, assetMeasurementBindingTable.assetId)
        )
      )
      .where(where)
      .orderBy(asc(assetMeasurementBindingTable.id))
      .limit(pageSize)
      .offset((pageNo - 1) * pageSize);
    return pages(list, total?.total ?? 0, pageNo, pageSize);
  });
}

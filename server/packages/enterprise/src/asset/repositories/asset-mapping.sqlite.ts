import db from "@hodor/core/db/index";
import { BusinessError } from "@hodor/core/middleware/errorHandler/businessError";
import { and, asc, count, eq, sql } from "drizzle-orm";
import { tenantGuard, type TenantContext } from "../../tenant/context";
import {
  assetTable,
  assetMeasurementBindingTable,
  type MappingListInput,
  type MappingResolveInput,
} from "../model";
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

export async function resolve(ctx: TenantContext, input: MappingResolveInput) {
  const rows = await db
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
        tenantGuard(ctx),
        eq(
          assetMeasurementBindingTable.sourceSystem,
          input.sourceSystem.trim()
        ),
        eq(assetMeasurementBindingTable.collectorId, input.collectorId.trim()),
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
}

export async function mappingPage(ctx: TenantContext, input: MappingListInput) {
  const { pageNo, pageSize } = pagination(input);
  const where = and(
    eq(assetMeasurementBindingTable.tenantId, ctx.tenantId),
    tenantGuard(ctx),
    input.sourceSystem
      ? eq(assetMeasurementBindingTable.sourceSystem, input.sourceSystem.trim())
      : undefined,
    input.collectorId
      ? eq(assetMeasurementBindingTable.collectorId, input.collectorId.trim())
      : undefined
  );
  const total =
    (
      await db
        .select({ total: count() })
        .from(assetMeasurementBindingTable)
        .where(where)
    )[0]?.total ?? 0;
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
  return pages(list, total, pageNo, pageSize);
}

import { and, asc, desc, eq, like, or, sql } from "drizzle-orm";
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
  assetTable,
  assetAssignmentTable,
  assetMeasurementBindingTable,
} from "../schema.pg";
import type {
  AssetListInput,
  AssetAddInput,
  AssetUpdateInput,
  AssetStateInput,
} from "../model";
import { human, pages, pagination } from "./shared";
import {
  conflict,
  expectedVersion,
  insertId,
  oneId,
  publicColumns,
  readGuard,
  version,
  write,
  writeGuard,
} from "./pg-shared";

export function findPage(ctx: TenantContext, input: AssetListInput) {
  return withPostgresTransaction(async () => {
    const db = getPostgresDb();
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
    const [total] = await db
      .select({ total: sql`count(*)`.mapWith(postgresSafeInteger) })
      .from(assetTable)
      .where(where);
    const sort = publicColumns[input.orderBy ?? "id"];
    const list = await db
      .select(publicColumns)
      .from(assetTable)
      .where(where)
      .orderBy(input.descend === false ? asc(sort) : desc(sort))
      .limit(pageSize)
      .offset((pageNo - 1) * pageSize);
    return pages(list, total?.total ?? 0, pageNo, pageSize);
  });
}

export function findById(ctx: TenantContext, id: number) {
  return withPostgresTransaction(async () => {
    const [asset] = await getPostgresDb()
      .select(publicColumns)
      .from(assetTable)
      .where(
        and(
          eq(assetTable.tenantId, ctx.tenantId),
          eq(assetTable.id, id),
          readGuard(ctx)
        )
      )
      .limit(1);
    return asset ?? null;
  });
}

export function add(ctx: TenantContext, input: AssetAddInput): Promise<number> {
  return write(() =>
    insertId(sql`INSERT INTO enterprise_asset (tenant_id, asset_id, asset_code, name, category, brand, model, remark,
      status, retired_time_utc, state_reason, creator_id, updater_id, create_time_utc, update_time_utc)
      SELECT ${ctx.tenantId}, ${crypto.randomUUID()}, ${input.assetCode?.trim() || null}, ${input.name.trim()}, ${input.category},
        ${input.brand?.trim() || null}, ${input.model?.trim() || null}, ${input.remark?.trim() || null}, 'active', NULL, NULL,
        ${human(ctx)}, NULL, ${postgresNowMilliseconds()}, NULL WHERE ${writeGuard(ctx)} RETURNING id`)
  );
}

export function update(
  ctx: TenantContext,
  input: AssetUpdateInput
): Promise<number> {
  return write(async () =>
    oneId(
      await getPostgresDb()
        .update(assetTable)
        .set({
          name: input.name.trim(),
          category: input.category,
          assetCode: input.assetCode?.trim() || null,
          brand: input.brand?.trim() || null,
          model: input.model?.trim() || null,
          remark: input.remark?.trim() || null,
          updaterId: human(ctx),
          updateTimeUtc: version(assetTable.updateTimeUtc),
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
            sql`(${input.category}::text = 'host' OR NOT EXISTS (SELECT 1 FROM enterprise_asset_assignment AS child
          WHERE child.tenant_id = ${ctx.tenantId} AND child.host_asset_id = ${input.id} AND child.valid_to_utc IS NULL))`
          )
        )
        .returning({ id: assetTable.id })
    )
  );
}

export function retire(
  ctx: TenantContext,
  input: AssetStateInput
): Promise<number> {
  return write(async () => {
    const db = getPostgresDb();
    const actorId = human(ctx);
    const rows = await db
      .update(assetTable)
      .set({
        status: "retired",
        retiredTimeUtc: postgresNowMilliseconds(),
        stateReason: input.reason.trim(),
        updaterId: actorId,
        updateTimeUtc: version(assetTable.updateTimeUtc),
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
          sql`NOT EXISTS (SELECT 1 FROM enterprise_asset_assignment AS child WHERE child.tenant_id = ${ctx.tenantId} AND child.host_asset_id = ${input.id} AND child.valid_to_utc IS NULL)`,
          sql`NOT EXISTS (SELECT 1 FROM enterprise_asset_assignment AS history WHERE history.tenant_id = ${ctx.tenantId} AND history.asset_id = ${input.id}
            AND history.valid_to_utc IS NULL AND history.valid_from_utc >= ${postgresNowMilliseconds()})`,
          sql`NOT EXISTS (SELECT 1 FROM enterprise_asset_measurement_binding AS history WHERE history.tenant_id = ${ctx.tenantId} AND history.asset_id = ${input.id}
            AND history.valid_to_utc IS NULL AND history.valid_from_utc >= ${postgresNowMilliseconds()})`
        )
      )
      .returning({
        id: assetTable.id,
        retiredTimeUtc: assetTable.retiredTimeUtc,
      });
    const id = oneId(rows);
    const retiredAt = rows[0].retiredTimeUtc;
    if (retiredAt === null) conflict();
    await db
      .update(assetAssignmentTable)
      .set({
        validToUtc: retiredAt,
        closeReason: input.reason.trim(),
        updaterId: actorId,
        updateTimeUtc: version(assetAssignmentTable.updateTimeUtc),
      })
      .where(
        and(
          eq(assetAssignmentTable.tenantId, ctx.tenantId),
          eq(assetAssignmentTable.assetId, input.id),
          sql`${assetAssignmentTable.validToUtc} IS NULL`
        )
      );
    await db
      .update(assetMeasurementBindingTable)
      .set({
        validToUtc: retiredAt,
        closeReason: input.reason.trim(),
        updaterId: actorId,
        updateTimeUtc: version(assetMeasurementBindingTable.updateTimeUtc),
      })
      .where(
        and(
          eq(assetMeasurementBindingTable.tenantId, ctx.tenantId),
          eq(assetMeasurementBindingTable.assetId, input.id),
          sql`${assetMeasurementBindingTable.validToUtc} IS NULL`
        )
      );
    return id;
  });
}

export function activate(
  ctx: TenantContext,
  input: AssetStateInput
): Promise<number> {
  return write(async () =>
    oneId(
      await getPostgresDb()
        .update(assetTable)
        .set({
          status: "active",
          retiredTimeUtc: null,
          stateReason: input.reason.trim(),
          updaterId: human(ctx),
          updateTimeUtc: version(assetTable.updateTimeUtc),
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
        .returning({ id: assetTable.id })
    )
  );
}

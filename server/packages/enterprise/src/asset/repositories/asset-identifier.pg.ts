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
import { assetIdentifierTable } from "../schema.pg";
import type {
  ChildListInput,
  IdentifierAddInput,
  IdentifierUpdateInput,
} from "../model";
import { human, pages, pagination } from "./shared";
import {
  assetCas,
  expectedVersion,
  insertId,
  oneId,
  ownerActive,
  readGuard,
  version,
  write,
  writeGuard,
} from "./pg-shared";

export function identifiers(ctx: TenantContext, input: ChildListInput) {
  return withPostgresTransaction(async () => {
    const db = getPostgresDb();
    const { pageNo, pageSize } = pagination(input);
    const where = and(
      eq(assetIdentifierTable.tenantId, ctx.tenantId),
      eq(assetIdentifierTable.assetId, input.assetId),
      readGuard(ctx)
    );
    const [total] = await db
      .select({ total: sql`count(*)`.mapWith(postgresSafeInteger) })
      .from(assetIdentifierTable)
      .where(where);
    const list = await db
      .select()
      .from(assetIdentifierTable)
      .where(where)
      .orderBy(
        input.descend === false
          ? asc(assetIdentifierTable.id)
          : desc(assetIdentifierTable.id)
      )
      .limit(pageSize)
      .offset((pageNo - 1) * pageSize);
    return pages(list, total?.total ?? 0, pageNo, pageSize);
  });
}

export function addIdentifier(
  ctx: TenantContext,
  input: IdentifierAddInput,
  normalizedValue: string
): Promise<number> {
  return write(async () => {
    await assetCas(ctx, input.assetId, input.expectedAssetUpdateTimeUtc);
    return insertId(sql`INSERT INTO enterprise_asset_identifier (tenant_id, asset_id, identifier_type, namespace, value, normalized_value,
        source, confidence, is_verified, creator_id, updater_id, create_time_utc, update_time_utc)
        SELECT ${ctx.tenantId}, ${input.assetId}, ${input.identifierType}, ${input.namespace.trim()}, ${input.value.trim()}, ${normalizedValue},
          ${input.source.trim()}, ${input.confidence}, ${input.isVerified}, ${human(ctx)}, NULL, ${postgresNowMilliseconds()}, NULL
        WHERE ${writeGuard(ctx)} AND ${ownerActive(ctx, input.assetId)} RETURNING id`);
  });
}

export function updateIdentifier(
  ctx: TenantContext,
  input: IdentifierUpdateInput,
  normalizedValue: string
): Promise<number> {
  return write(async () => {
    await assetCas(ctx, input.assetId, input.expectedAssetUpdateTimeUtc);
    return oneId(
      await getPostgresDb()
        .update(assetIdentifierTable)
        .set({
          identifierType: input.identifierType,
          namespace: input.namespace.trim(),
          value: input.value.trim(),
          normalizedValue,
          source: input.source.trim(),
          confidence: input.confidence,
          isVerified: input.isVerified,
          updaterId: human(ctx),
          updateTimeUtc: version(assetIdentifierTable.updateTimeUtc),
        })
        .where(
          and(
            eq(assetIdentifierTable.tenantId, ctx.tenantId),
            eq(assetIdentifierTable.assetId, input.assetId),
            eq(assetIdentifierTable.id, input.id),
            expectedVersion(
              assetIdentifierTable.updateTimeUtc,
              input.expectedUpdateTimeUtc
            ),
            ownerActive(ctx, input.assetId),
            writeGuard(ctx)
          )
        )
        .returning({ id: assetIdentifierTable.id })
    );
  });
}

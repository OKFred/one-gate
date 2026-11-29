import db from "@hodor/core/db/index";
import { getCurrentTimestampUtcSql } from "@hodor/core/utils/timestamp";
import { and, asc, count, desc, eq, sql } from "drizzle-orm";
import type { TenantContext } from "../../tenant/context";
import {
  assetIdentifierTable,
  type ChildListInput,
  type IdentifierAddInput,
  type IdentifierUpdateInput,
} from "../model";
import { guardedAssetWrite } from "../errors";
import { human, pages, pagination } from "./shared";
import {
  assertChanged,
  assetCas,
  expectedVersion,
  ownerActive,
  readGuard,
  writeGuard,
} from "./sqlite-shared";

export async function identifiers(ctx: TenantContext, input: ChildListInput) {
  const { pageNo, pageSize } = pagination(input);
  const where = and(
    eq(assetIdentifierTable.tenantId, ctx.tenantId),
    eq(assetIdentifierTable.assetId, input.assetId),
    readGuard(ctx)
  );
  const total =
    (
      await db
        .select({ total: count() })
        .from(assetIdentifierTable)
        .where(where)
    )[0]?.total ?? 0;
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
  return pages(list, total, pageNo, pageSize);
}

export async function addIdentifier(
  ctx: TenantContext,
  input: IdentifierAddInput,
  normalizedValue: string
) {
  const [, , result] = await guardedAssetWrite(() =>
    db.batch([
      assetCas(ctx, input.assetId, input.expectedAssetUpdateTimeUtc),
      assertChanged(),
      db
        .insert(assetIdentifierTable)
        .select(
          sql`SELECT NULL, ${ctx.tenantId}, ${input.assetId}, ${input.identifierType},
        ${input.namespace.trim()}, ${input.value.trim()}, ${normalizedValue}, ${input.source.trim()}, ${input.confidence},
        ${input.isVerified ? 1 : 0}, ${human(ctx)}, NULL, ${getCurrentTimestampUtcSql()}, NULL
        WHERE ${writeGuard(ctx)} AND ${ownerActive(ctx, input.assetId)}`
        )
        .returning({ id: assetIdentifierTable.id }),
      assertChanged(),
    ])
  );
  return result[0].id;
}

export async function updateIdentifier(
  ctx: TenantContext,
  input: IdentifierUpdateInput,
  normalizedValue: string
) {
  const [, , result] = await guardedAssetWrite(() =>
    db.batch([
      assetCas(ctx, input.assetId, input.expectedAssetUpdateTimeUtc),
      assertChanged(),
      db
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
          updateTimeUtc: sql`MAX(${getCurrentTimestampUtcSql()}, COALESCE(${assetIdentifierTable.updateTimeUtc}, 0) + 1)`,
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
        .returning({ id: assetIdentifierTable.id }),
      assertChanged(),
    ])
  );
  return result[0].id;
}

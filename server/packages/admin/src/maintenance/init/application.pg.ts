import { createHash } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { withPostgresTransaction } from "@hodor/core/db/postgresql/runtime";
import { permissionSeeds } from "@hodor/core/constants/permissions";
import { initialMenuData } from "@hodor/core/db/initMenu";
import { initialLanguageData } from "@hodor/core/db/initLanguage";
import { initialRegionData } from "@hodor/core/db/initRegion";
import { initialTranslationData } from "@hodor/core/db/initTranslation";
import { getAllSchemas } from "@hodor/core/utils/schemaRegistry";
import {
  BusinessError,
  BusinessErrorCode,
} from "@hodor/core/middleware/errorHandler/businessError";
import { languageTable } from "../../i18n/language/schema.pg";
import { regionTable } from "../../i18n/region/schema.pg";
import { translationTable } from "../../i18n/translation/schema.pg";
import { permissionTable } from "../../system/permission/schema.pg";
import { menuTable } from "../../system/menu/schema.pg";
import { userTable } from "../../system/user/schema.pg";
import { roleTable } from "../../system/role/schema.pg";
import { schemaFormRepository } from "../../data/schema_form/repository";

function permissionMetadata(creatorId: number) {
  const rows: Array<{
    code: string;
    name: string;
    business: string;
    category: string;
    isEnabled: boolean;
    creatorId: number;
  }> = [];
  function visit(value: unknown, path: string[]) {
    if (Array.isArray(value)) {
      for (const action of value) {
        if (typeof action !== "string")
          throw new Error("Invalid permission metadata");
        const code = `${path.join(".")}:${action}`;
        rows.push({
          code,
          name: code,
          business: path.join("."),
          category: "action",
          isEnabled: true,
          creatorId,
        });
      }
    } else if (value !== null && typeof value === "object") {
      for (const [key, child] of Object.entries(value))
        visit(child, [...path, key]);
    }
  }
  visit(permissionSeeds, []);
  if (new Set(rows.map((row) => row.code)).size !== rows.length)
    throw new Error("Duplicate permission metadata");
  return rows;
}

function stats(total: number, created: number) {
  return { total, created, updated: 0, skipped: total - created };
}

/** Add missing release metadata only; existing identities, grants and custom rows are preserved. */
export async function syncPostgresMetadata(
  options: { reset?: boolean; skipSuper?: boolean },
  actorId: number
) {
  if (options.reset)
    throw new BusinessError(BusinessErrorCode.INVALID_PARAMS, {
      message:
        "PostgreSQL initialization supports additive synchronization only",
    });
  const permissions = permissionMetadata(actorId);
  const translations = initialTranslationData.flatMap((row) =>
    Object.entries(row.langCodes).map(([langCode, tValue]) => ({
      application: row.application,
      business: row.business,
      langCode,
      tKey: row.tKey,
      tValue,
      valueHash: createHash("sha256").update(tValue).digest("hex"),
      isEnabled: row.isEnabled,
      creatorId: actorId,
    }))
  );
  return withPostgresTransaction(
    async (database) => {
      const marker = await database.execute<{ latest: string }>(
        sql`SELECT max(id) AS latest FROM _one_gate_pg_migrations`
      );
      if (marker.rows[0]?.latest !== "0008_hybrid_runtime")
        throw new BusinessError(BusinessErrorCode.INVALID_PARAMS, {
          message:
            "Apply the current PostgreSQL migration before synchronization",
        });
      const [actor] = await database
        .select({ id: userTable.id })
        .from(userTable)
        .where(
          and(
            eq(userTable.id, actorId),
            eq(userTable.isEnabled, true),
            sql`${userTable.roleIdArr} @> '[1]'::jsonb`,
            sql`EXISTS (SELECT 1 FROM ${roleTable} WHERE ${roleTable.id}=1 AND ${roleTable.isEnabled} AND NOT ${roleTable.isDeleted})`
          )
        );
      if (!actor) throw new BusinessError(BusinessErrorCode.NOT_AUTHENTICATED);
      const existingMenus = await database
        .select({
          id: menuTable.id,
          path: menuTable.path,
          business: menuTable.business,
        })
        .from(menuTable);
      for (const row of initialMenuData) {
        const existing = existingMenus.find((item) => item.id === row.id);
        const path = "path" in row ? (row.path ?? null) : null;
        if (
          existing &&
          (existing.path !== path || existing.business !== row.business)
        )
          throw new BusinessError(BusinessErrorCode.INVALID_PARAMS, {
            message: "Seed menu identifier conflicts with existing metadata",
          });
      }
      const languages = await database
        .insert(languageTable)
        .values(
          initialLanguageData.map((row) => ({ ...row, creatorId: actorId }))
        )
        .onConflictDoNothing()
        .returning({ id: languageTable.id });
      const regions = await database
        .insert(regionTable)
        .values(
          initialRegionData.map((row) => ({
            labels: { "zh-CN": row.label_zhCN, "en-US": row.label_enUS },
            alpha2Code: row.alpha2Code,
            alpha3Code: row.alpha3Code,
            numeric: row.numeric,
            iso3166Independent: row.ISO3166Independent,
            isEnabled: true,
            creatorId: actorId,
          }))
        )
        .onConflictDoNothing()
        .returning({ id: regionTable.id });
      const permissionRows = await database
        .insert(permissionTable)
        .values(permissions)
        .onConflictDoNothing()
        .returning({ id: permissionTable.id });
      const menus = await database
        .insert(menuTable)
        .values(
          initialMenuData.map((row) => ({
            id: row.id,
            name: row.name,
            icon: row.icon,
            path: "path" in row ? (row.path ?? null) : null,
            parentId: "parentId" in row ? (row.parentId ?? null) : null,
            sort: row.sort,
            business: row.business,
            isEnabled: true,
            creatorId: actorId,
          }))
        )
        .onConflictDoNothing()
        .returning({ id: menuTable.id });
      let translated = 0;
      for (let offset = 0; offset < translations.length; offset += 500)
        translated += (
          await database
            .insert(translationTable)
            .values(translations.slice(offset, offset + 500))
            .onConflictDoNothing()
            .returning({ id: translationTable.id })
        ).length;
      await database.execute(
        sql`SELECT setval(pg_get_serial_sequence('system_menu','id'), GREATEST((SELECT COALESCE(max(id),1) FROM system_menu), (SELECT last_value FROM system_menu_id_seq)), true)`
      );
      const schemas = getAllSchemas();
      for (const [code, schema] of schemas) {
        const existing = await schemaFormRepository.findByCode(code);
        if (existing && existing.source !== "system")
          throw new BusinessError(BusinessErrorCode.INVALID_PARAMS, {
            message:
              "System schema metadata conflicts with an existing user form",
          });
        await schemaFormRepository.upsertSystemSchema({
          code,
          name: code,
          schemaData: JSON.stringify(schema),
        });
      }
      return {
        superAdminRole: { skipped: 1 },
        superAdminUser: { skipped: 1 },
        language: stats(initialLanguageData.length, languages.length),
        translation: stats(translations.length, translated),
        permissions: stats(permissions.length, permissionRows.length),
        countryRegion: stats(initialRegionData.length, regions.length),
        menu: stats(initialMenuData.length, menus.length),
        schemas: { total: schemas.size },
      };
    },
    { write: true }
  );
}

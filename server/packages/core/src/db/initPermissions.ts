/**
 * 权限种子数据
 * 用于初始化系统基础权限
 */

import db from "./index";
import { permissionTable } from "../../../admin/src/system/permission/model";
import { rolePermissionTable } from "../../../admin/src/system/role_permission/model";
import { initialTranslationData } from "./initTranslation";
import { SUPER_ADMIN_ID, SUPER_ADMIN_ROLE_ID } from "./init";
import { getEnv } from "../utils/env";
import { sql, inArray, type InferInsertModel } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import { permissionSeeds } from "../constants/permissions";
import { actionTranslations } from "./translation/shared";

const LOCALE = getEnv("LOCALE") || "zh-CN";

/**
 * 准备系统权限数据同步语句
 */
export async function preparePermissions(options?: { reset?: boolean }) {
  const stats = {
    total: 0,
    created: 0,
    updated: 0,
    skipped: 0,
  };

  const queries: BatchItem<"sqlite">[] = [];

  const creatorId = SUPER_ADMIN_ID; // 系统初始化

  // 1. 递归生成打平后的权限数据
  const mappedData: InferInsertModel<typeof permissionTable>[] = [];
  const seenCodes = new Set<string>();

  function traverse(node: unknown, pathParts: string[]) {
    if (Array.isArray(node)) {
      const business = pathParts.filter(Boolean).join(".");
      for (const action of node) {
        const actionKey = String(action);
        const code = `${business}:${actionKey}`;
        if (seenCodes.has(code)) {
          throw new Error(
            `❌ [initPermissions] 检测到重复的权限 Code: ${code}，请检查 permissionSeeds 配置！`
          );
        }
        seenCodes.add(code);

        // 获取显示名称
        const getActionName = () => {
          // 仅从 businessType 获取前缀翻译
          const trans = initialTranslationData.find(
            (item) => item.tKey === "businessType." + business
          );
          const prefix = trans?.langCodes?.[LOCALE];

          const actionTrans =
            actionTranslations[actionKey as keyof typeof actionTranslations];
          const actionName = actionTrans?.[LOCALE] || actionKey;

          // 有前缀翻译则拼前缀，否则以 code-动作名 进行优雅回退
          return prefix ? `${prefix}-${actionName}` : `${code}-${actionName}`;
        };

        mappedData.push({
          code,
          name: getActionName(),
          category: "action",
          resource: null,
          business,
          remark: null,
          isEnabled: true,
          creatorId,
        });
      }
    } else if (typeof node === "object" && node !== null) {
      for (const [key, value] of Object.entries(node)) {
        traverse(value, [...pathParts, key]);
      }
    }
  }

  traverse(permissionSeeds, []);

  stats.total = mappedData.length;

  if (options?.reset) {
    queries.push(db.delete(permissionTable));
    queries.push(db.delete(rolePermissionTable));
  } else {
    // 自动清理已经废弃的权限（即不在当前 permissionSeeds 中的权限）
    const validCodes = mappedData.map((d) => d.code);
    if (validCodes.length > 0) {
      // 1. 先查出数据库中现有的所有权限代码
      const existing = await db
        .select({ code: permissionTable.code })
        .from(permissionTable);

      // 2. 内存过滤出被废弃的权限代码
      const codesToDelete = existing
        .map((row) => row.code)
        .filter((code) => !validCodes.includes(code));

      // 3. 只有当确实存在已被废弃的权限时才执行删除操作
      if (codesToDelete.length > 0) {
        const DELETE_BATCH = 100;
        for (let i = 0; i < codesToDelete.length; i += DELETE_BATCH) {
          const chunk = codesToDelete.slice(i, i + DELETE_BATCH);
          queries.push(
            db
              .delete(permissionTable)
              .where(inArray(permissionTable.code, chunk))
          );
        }
      }

      // 同时清理 system_role_permission 中已失效的 permissionId 关联
      queries.push(
        db
          .delete(rolePermissionTable)
          .where(sql`permission_id NOT IN (SELECT id FROM system_permission)`)
      );
    }
  }

  // 2. 分批执行以规避 SQL 变量限制
  const BATCH_SIZE = 10;
  for (let i = 0; i < mappedData.length; i += BATCH_SIZE) {
    const batch = mappedData.slice(i, i + BATCH_SIZE);
    queries.push(
      db
        .insert(permissionTable)
        .values(batch)
        .onConflictDoUpdate({
          target: permissionTable.code,
          set: {
            name: sql`excluded.name`,
            category: sql`excluded.category`,
            resource: sql`excluded.resource`,
            business: sql`excluded.business`,
          },
        })
    );
  }

  // 自动将所有权限分配给超级管理员角色 (role_id = 1)
  queries.push(
    db.run(
      sql`INSERT OR IGNORE INTO system_role_permission (role_id, permission_id) SELECT 1, id FROM system_permission`
    ) as unknown as BatchItem<"sqlite">
  );

  stats.created = mappedData.length;
  return { queries, stats };
}

export default {
  preparePermissions,
};

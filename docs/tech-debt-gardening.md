# 技术债与「园丁除草」清单 (Tech Debt Gardening)

本清单用于配合 `pnpm run check:architecture` 推进长期渐进重构，优先治理最容易导致 AI 与工程师继续模仿堆砌的大型文件与历史 `any` 热点。

> 每完成任意文件的减法或类型收紧，请顺手下调 [scripts/any-ratchet-baseline.json](../scripts/any-ratchet-baseline.json) 中的计数阈值并运行 `pnpm run check:architecture` 锁定成果。

---

## 一、超大源文件优先拆分清单（> 700 行，非自动生成数据）

| 行数 | 文件 | 建议拆分方向 |
| --- | --- | --- |
| 750 | `platform/apps/admin/src/pages/mqtt/console/index.tsx` | 拆出连接管理面板、订阅配置与消息收发日志面板 |
| 725 | `server/packages/admin/src/system/department/service.ts` | 抽离软删除前置校验、权限树组装与纯 CRUD 端点 |
| 714 | `server/packages/personal/src/financial/service.ts` | 按收入、支出与汇总报表拆分子模块 |
| 711 | `platform/apps/enterprise/src/features/asset-management/TenantPage.tsx` | 拆出企业成员列表、API 令牌授权抽屉与新建弹窗 |
| 692 | `server/packages/admin/src/system/role/repository.pg.ts` | 拆出角色-权限关联与软删除恢复查询辅助 |

> 第一批已摘除大文件：`ContractFormRenderer.tsx`（845 → 423 行，已抽离 `remoteOptions`、`useDynamicSubSchemas`、`ContractComplexWidgets`）。
>
> 第二批已摘除大文件：`SchemaCrudPage.tsx`（1005 → 588 行，已抽离 `useCrudSchemas`、`useCrudDelete`、`CrudRowActions`、`useCrudForm`、`useCrudFilters`）。
>
> 第三批已摘除全部超千行大文件：`workflow/index.tsx`（1194 → 372 行，已抽离 `types`、`useWorkflowHistory`、`FlowEditorCanvas`、`WorkflowNodeConfigPanel`、`WorkflowLogsDialog`、`WorkflowListView`）与 `client-deployment/service.ts`（1122 → 16 行，已拆出 `storage-validation`、`upload-ticket`、`release-service`、`environment-service`、`deployment-service`）；全仓 > 1000 行非生成源文件至此清零。
>
> 第四批已摘除资产域三大文件：`asset/repository.ts`（906 → 155 行）与 `asset/repository.pg.ts`（769 → 42 行，按 `shared`、`sqlite-shared`/`pg-shared`、`asset-core`、`asset-identifier`、`asset-relation`、`asset-mapping` 对齐拆入 `repositories/`）、`AssetDetails.tsx`（792 → 169 行，已拆出 `asset-details/shared.ts`、`AssetIdentifiersTab`、`AssetRelationshipsTab`、`AssetMappingResolver`）；全仓 > 750 行非生成源文件至此清零。

---

## 二、后端历史 `any` 与全仓 ESLint 告警治理现状（已清零：0 error / 0 warning）

- **第一批**：将 [scripts/any-ratchet-baseline.json](../scripts/any-ratchet-baseline.json) 由 **34 文件 / 118 处** 收敛至 **23 文件 / 39 处**（消除 79 处，下降 67%）。
- **第二批**：将生产源码剩余 **23 文件 / 39 处** 彻底清零至 **0 文件 / 0 处**。
- **第四批**：清空后端剩余全部 **163 条 ESLint warning**（60 个文件中的 **105 条 `@typescript-eslint/no-unused-vars`** + 13 个测试文件中的 **58 条 `@typescript-eslint/no-explicit-any`**）及前端最后 **1 条 warning**（`RelationGraph.tsx` `react-hooks/exhaustive-deps`），前后端 `lint:check` 均达到 **0 errors, 0 warnings**。
- **当前硬门禁**：`server/eslint.config.mjs` 已将 `@typescript-eslint/no-explicit-any`（含全部测试文件）与 `@typescript-eslint/no-unused-vars` 均升级为 `"error"`，配合 `pnpm run check:architecture`（`0` 基线上限），任何新增 `any` 或未使用变量都将直接阻断 CI。

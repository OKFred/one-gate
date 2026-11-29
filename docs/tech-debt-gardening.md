# 技术债与「园丁除草」清单 (Tech Debt Gardening)

本清单用于配合 `pnpm run check:architecture` 推进长期渐进重构，优先治理最容易导致 AI 与工程师继续模仿堆砌的大型文件与历史 `any` 热点。

> 每完成任意文件的减法或类型收紧，请顺手下调 [scripts/any-ratchet-baseline.json](../scripts/any-ratchet-baseline.json) 中的计数阈值并运行 `pnpm run check:architecture` 锁定成果。

---

## 一、超大源文件优先拆分清单（> 700 行，非自动生成数据）

| 行数 | 文件 | 建议拆分方向 |
| --- | --- | --- |
| 906 | `server/packages/enterprise/src/asset/repository.ts` | 按资产主体、测点绑定与租户关联查询拆分子仓储 |
| 792 | `platform/apps/enterprise/src/features/asset-management/AssetDetails.tsx` | 拆出标识列表、分派记录与测点绑定三个独立 Tab 组件 |
| 769 | `server/packages/enterprise/src/asset/repository.pg.ts` | 同 SQLite 仓储同步拆分以保持 PG/D1 映射对齐 |
| 750 | `platform/apps/admin/src/pages/mqtt/console/index.tsx` | 拆出连接管理面板、订阅配置与消息收发日志面板 |
| 725 | `server/packages/admin/src/system/department/service.ts` | 抽离软删除前置校验、权限树组装与纯 CRUD 端点 |
| 714 | `server/packages/personal/src/financial/service.ts` | 按收入、支出与汇总报表拆分子模块 |
| 711 | `platform/apps/enterprise/src/features/asset-management/TenantPage.tsx` | 拆出企业成员列表、API 令牌授权抽屉与新建弹窗 |
| 694 | `server/packages/admin/src/system/role/repository.pg.ts` | 拆出角色-权限关联与软删除恢复查询辅助 |

> 第一批已摘除大文件：`ContractFormRenderer.tsx`（845 → 423 行，已抽离 `remoteOptions`、`useDynamicSubSchemas`、`ContractComplexWidgets`）。
>
> 第二批已摘除大文件：`SchemaCrudPage.tsx`（1005 → 588 行，已抽离 `useCrudSchemas`、`useCrudDelete`、`CrudRowActions`、`useCrudForm`、`useCrudFilters`）。
>
> 第三批已摘除全部超千行大文件：`workflow/index.tsx`（1194 → 372 行，已抽离 `types`、`useWorkflowHistory`、`FlowEditorCanvas`、`WorkflowNodeConfigPanel`、`WorkflowLogsDialog`、`WorkflowListView`）与 `client-deployment/service.ts`（1122 → 16 行，已拆出 `storage-validation`、`upload-ticket`、`release-service`、`environment-service`、`deployment-service`）；全仓 > 1000 行非生成源文件至此清零。

---

## 二、后端历史 `any` 棘轮现状（已清零：0 文件 / 0 处）

- **第一批**：将 [scripts/any-ratchet-baseline.json](../scripts/any-ratchet-baseline.json) 由 **34 文件 / 118 处** 收敛至 **23 文件 / 39 处**（消除 79 处，下降 67%）。
- **第二批**：将剩余 **23 文件 / 39 处** 彻底清零至 **0 文件 / 0 处**。
- **当前硬门禁**：全仓非测试生产源码现已全面受 `server/eslint.config.mjs`（`@typescript-eslint/no-explicit-any: "error"`）与 `pnpm run check:architecture`（`0` 基线上限）双重硬锁定，任何新增 `any` 都将直接阻断 CI。
- **后续可选项**：测试文件（`*.spec.ts` / `*.test.ts` / `__test/`）中尚存的历史 `any` 告警不计入生产代码棘轮，可按需在后续整理中渐进收敛。

# 技术债与「园丁除草」清单 (Tech Debt Gardening)

本清单用于配合 `pnpm run check:architecture` 推进长期渐进重构，优先治理最容易导致 AI 与工程师继续模仿堆砌的大型文件与历史 `any` 热点。

> 每完成任意文件的减法或类型收紧，请顺手下调 [scripts/any-ratchet-baseline.json](../scripts/any-ratchet-baseline.json) 中的计数阈值并运行 `pnpm run check:architecture` 锁定成果。

---

## 一、超大源文件优先拆分清单（> 700 行已清零；以下为 650–700 行长期观察名单）

| 行数 | 文件                                                                       | 建议拆分方向                                |
| ---- | -------------------------------------------------------------------------- | ------------------------------------------- |
| 691  | `server/packages/admin/src/system/role/repository.pg.ts`                   | 拆出角色-权限关联与软删除恢复查询辅助       |
| 687  | `server/packages/admin/src/system/role/repository.ts`                      | 同 PG 仓储同步拆分以保持 SQLite/PG 映射对齐 |
| 670  | `platform/apps/personal/src/pages/asset/threeScene.ts`                     | 按场景初始化、相机交互与模型渲染拆分模块    |
| 660  | `platform/apps/personal/src/pages/health/components/MedicalRecordList.tsx` | 拆出筛选工具栏、详情/编辑弹窗与列表卡片     |

> 第一批已摘除大文件：`ContractFormRenderer.tsx`（845 → 423 行，已抽离 `remoteOptions`、`useDynamicSubSchemas`、`ContractComplexWidgets`）。
>
> 第二批已摘除大文件：`SchemaCrudPage.tsx`（1005 → 588 行，已抽离 `useCrudSchemas`、`useCrudDelete`、`CrudRowActions`、`useCrudForm`、`useCrudFilters`）。
>
> 第三批已摘除全部超千行大文件：`workflow/index.tsx`（1194 → 372 行，已抽离 `types`、`useWorkflowHistory`、`FlowEditorCanvas`、`WorkflowNodeConfigPanel`、`WorkflowLogsDialog`、`WorkflowListView`）与 `client-deployment/service.ts`（1122 → 16 行，已拆出 `storage-validation`、`upload-ticket`、`release-service`、`environment-service`、`deployment-service`）；全仓 > 1000 行非生成源文件至此清零。
>
> 第四批已摘除资产域三大文件：`asset/repository.ts`（906 → 155 行）与 `asset/repository.pg.ts`（769 → 42 行，按 `shared`、`sqlite-shared`/`pg-shared`、`asset-core`、`asset-identifier`、`asset-relation`、`asset-mapping` 对齐拆入 `repositories/`）、`AssetDetails.tsx`（792 → 169 行，已拆出 `asset-details/shared.ts`、`AssetIdentifiersTab`、`AssetRelationshipsTab`、`AssetMappingResolver`）。
>
> 第五批已摘除全仓剩余全部 > 700 行业务源文件：`workflow/engine.ts`（782 → 194 行，已拆出 `engine/types`、`cdp-client`、`cdp-actions`、`docker-task`）、`mqtt/console/index.tsx`（749 → 42 行，已拆出 `types`、`MqttPublishPanel`、`MqttLiveListenerPanel`、`MqttHistoryLogPanel`）、`department/service.ts`（724 → 469 行，已拆出 `hierarchy`、`soft-delete`）、`financial/service.ts`（713 → 39 行，已拆出 `services/shared`、`dashboard`、`income`、`expense`、`data-source`）、`TenantPage.tsx`（710 → 241 行，已拆出 `tenant/types`、`TenantActionDialog`、`TenantMemberDialog`、`TenantMembersPanel`）；全仓 > 700 行非种子/非生成源文件至此清零。

---

## 二、后端历史 `any` 与全仓 ESLint 告警治理现状（已清零并启用 `--max-warnings=0` 硬门禁）

- **第一批**：将 [scripts/any-ratchet-baseline.json](../scripts/any-ratchet-baseline.json) 由 **34 文件 / 118 处** 收敛至 **23 文件 / 39 处**（消除 79 处，下降 67%）。
- **第二批**：将生产源码剩余 **23 文件 / 39 处** 彻底清零至 **0 文件 / 0 处**。
- **第四批**：清空后端剩余全部 **163 条 ESLint warning**（60 个文件中的 **105 条 `@typescript-eslint/no-unused-vars`** + 13 个测试文件中的 **58 条 `@typescript-eslint/no-explicit-any`**）及前端最后 **1 条 warning**（`RelationGraph.tsx` `react-hooks/exhaustive-deps`），前后端 `lint:check` 均达到 **0 errors, 0 warnings**。
- **第五批**：在 `server/package.json` 与 `platform/package.json` 中将 `lint:check` 统一升级为 `eslint . --max-warnings=0`，把“零告警”写入本地 `verify:fast` 与 CI 硬门禁。
- **当前硬门禁**：`server/eslint.config.mjs` 已将 `@typescript-eslint/no-explicit-any`（含全部测试文件）与 `@typescript-eslint/no-unused-vars` 均升级为 `"error"`，配合前后端 `--max-warnings=0` 与 `pnpm run check:architecture`（`0` 基线上限），任何新增 `any`、未使用变量或任意 ESLint warning 都将直接阻断 CI。

## 三、后端设计模式后续清单（本轮仅邮件试点）

| 待评估项        | 当前证据与后续边界                                                                                                                                                                                                |
| --------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Registry 公开面 | `admin/src/register.ts` 的 `mailRegister.account/template/log` 暴露整个 HTTP API 字典，当前源码未找到消费者；后续核实动态／外部调用兼容性，再缩小公开面，本轮保留。                                               |
| 无消费者事件    | `admin/src/mqtt/listener.ts` 发出 `device_presence`／`device_event`，当前源码未找到 `deviceEventBus` 订阅者；后续确认动态消费者后再决定订阅、取消订阅或移除，本轮不改 MQTT。                                      |
| 任务重复回调    | `admin/src/mobile/async-task/application/task-center.ts` 在条件写入终态前执行 `resultHandlers.handle`；终态条件更新不能保证回调仅执行一次。后续补重复／并发结果与回调幂等测试，再决定恢复方案，本轮不改任务执行。 |

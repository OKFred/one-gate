# 后端开发规范指南 (Backend Guidance)

面向 `packages/{admin,enterprise,personal,core}` 与 `apps/api/`（同时遵守 `apps/api/AGENTS.md` 中的 Cloudflare Workers 准则）。

## 1. 数据模型与默认值边界

- **Schema 严禁写业务默认值**：Drizzle `model.ts` / `schema*.ts` 中禁止使用 `.default(...)`（仅允许 `createTimeUtc` 使用 `getCurrentTimestampUtcSql()` 或 `pgTimestampUtcSql()`），由 `pnpm run check:architecture` 自动校验。
- **默认值分层**：交互类默认项放在契约 JSON / 前端表单初始值；系统字段与计数列（如 `status`、`permissionCount: 0`）必须在应用写入逻辑（现有 `service.ts` 或拆分后的 `application.ts`）中显式赋值。
- **双库模型与 DDL**：修改表结构后需同步更新并生成 SQLite（D1）及 PostgreSQL DDL/迁移产物（`pnpm run db:generate` 与对应业务生成器），严禁手改生成后的 SQL 契约产物。

## 2. 路由装配、POST 约定与契约驱动

- **CRUD 优先使用共享契约**：在 `packages/contracts/src/resources/` 定义契约并在 `service.ts` 引入 `@hodor/contracts/resources` 的 `*BackendSchemas`，结合 `createCrudApis` 与 `buildPagedListResult` 自动装配标准端点。
- **全部业务接口只用 `POST`**：`pathInfo.method` 必须为 `"post"`，确保统一经 JSON Body 解析与 OpenAPI/权限校验（由 `pnpm run check:architecture` 自动校验）。
- **禁止在 `service.ts` 硬编码字段 Schema**：非契约定制接口的请求/响应 Schema 定义在 `model.ts` 并在 `service.ts` 引用。
- **导出与挂载解耦**：`service.ts` 默认导出纯 `Record<string, API>` 对象（如 `export default createCrudApis(...)`），在同级 `index.ts` 通过 `encapsulation(service, "...")` 挂载并汇入子包 `index.ts`。

## 3. 跨包解耦 (`ServiceRegistry`)

- `admin` / `enterprise` / `personal` 之间严禁直接 `import` 其它业务包私有源码，必须通过 `@hodor/<domain>/common/registry.js` 注册中心暴露与调用（由 `pnpm run check:architecture` 硬拦截）。
- Registry 由业务包维护，公开面仅暴露消费者需要的窄业务能力，避免把整个 HTTP API 字典作为新能力注册出去。

## 4. 变更同步与测试

- 修改后端路由、权限种子（`permissions.ts` / `initMenu.ts`）或契约后，执行 `pnpm run sync:all` 同步全栈类型与功能地图。仅对新建本地 SQLite 执行 `pnpm run db:init node --env=.dev.vars`，已有数据按[迁移说明](../docs/database-migrations.md)升级。
- 新增接口或保留策略改动应补充对应回归测试。业务用例放到所属模块的 `__tests__/`。在根目录运行 `pnpm test:node`、`pnpm test:workers` 与隔离数据库上的 `pnpm test:postgresql`。

## 5. 按业务复杂度采用领域驱动设计（DDD）

按当前用例的规则和变化点选最简单的结构。同一模块的查询和状态变更可以采用不同层级。下列文件名仅供参考，沿用已有结构，避免空目录、空转发层和批量重构。

| 层级 | 适用条件与示例 | 职责划分 |
| --- | --- | --- |
| 1 · 标准 CRUD | 字典、语言、基础配置等以字段校验和读写为主的功能 | 复用共享契约和 CRUD 工厂。由 `service.ts` 装配接口，`model.ts` 定义模型，`repository.ts` 负责持久化。 |
| 2 · 明确的业务规则 | 部门、角色、资产或回收站涉及引用限制、归属、恢复资格等判断 | 在 `domain/rules.ts` 等处集中表达规则。应用函数编排读取、判断与写入，HTTP 层映射请求和结果，仓储执行条件更新。 |
| 3 · 复杂业务流程 | 身份认证、设备部署、异步任务等涉及多阶段、跨系统协调或并发回调的流程 | 按一致性边界组织用例。按需采用聚合、值对象、领域服务、状态机或领域事件，参考 [SSO](../packages/admin/system/auth/sso)。 |

复杂用例的依赖从接口层（`interfaces`）指向应用层（`application`），再指向领域层（`domain`）。领域规则独立于 HTTP、数据库和供应商 SDK。应用层定义所需端口，基础设施层（`infrastructure`）实现端口，由装配入口注入。跨业务包仍遵循第 3 节的 Registry 边界。

以[设备部署](../packages/admin/mobile/client-deployment/domain/deployment.ts)为例，验收时应覆盖以下规则。

- 事件须匹配部署、设备、发布版本、环境及环境修订。优雅部署允许 `DRAINING`，强制部署允许 `PREEMPTING`，两条分支不能混用。
- MQTT 与 HTTPS 重复上报同一合法阶段时只生效一次。成功后迟到的合法执行中事件不能回退状态，冲突终态必须拒绝。
- 领域层判断迁移是否合法，仓储用数据库条件更新裁决并发。分别验证规则判断和并发写入后的最终状态。

## 6. 新功能的默认选型与边界

先按根目录 [AGENTS.md](../AGENTS.md) 明确业务规格，再用其中的五项选型模板说明设计。以下是默认做法，不要求为每种模式创建类或框架。

| 场景                   | 默认做法                                                                                                   |
| ---------------------- | ---------------------------------------------------------------------------------------------------------- |
| 标准 HTTP／CRUD        | 复用 `encapsulation`、共享契约、`createCrudApis` 等公共请求流程与简单工厂装配；HTTP 层保留接口映射。       |
| 多供应商或多运行时能力 | 小接口加 Adapter 隔离 SDK 与运行时差异，确有多种实现时按需要进行 Strategy 式选择；选择集中在装配／适配层。 |
| 跨业务包调用           | 通过现有 Registry 暴露窄业务能力，公共包不反向依赖业务包。                                                 |
| 多状态业务流程         | 显式列出状态迁移，使用带版本／状态条件的数据库更新裁决并发；内存判断不能代替数据库条件。                   |
| 非关键变化通知         | Observer／发布订阅；说明订阅生命周期、取消订阅与监听失败处理，避免重复监听和无消费者事件。                 |
| 必须完成的业务副作用   | 显式等待，定义幂等、失败恢复及提交后的错误边界，不以事件广播代替可靠执行，也不默认自动重试。               |

- **模板方法思想优先用组合表达**：稳定流程由应用函数编排，可变步骤通过窄接口注入；只有继承能明确降低复杂度时才引入基类，不能为统一 CRUD 批量套模板。
- **其他模式按需使用**：单例、原型、Builder、Proxy、Iterator、Mediator 优先使用语言及现有框架能力；共享实例必须注明生命周期，禁止保存用户、租户或事务等请求上下文。
- **错误与资源归属**：适配器处理供应商协议和错误归一，业务层决定成功／失败、日志及恢复行为；说明连接等资源由谁创建和释放。重构须保留现有异常传播与 SDK 加载边界，避免失败后重复执行已生效的副作用。

### 邮件试点

- `mail/action/model.ts` 维护请求／响应 Schema，`service.ts` 只装配 HTTP，`application.ts` 保留账户选择、模板处理、日志及发送失败判断。
- 内部 `MailTransport` 提供发送与连接验证能力，`transport.ts` 集中选择 Node／Worker、加载 SMTP SDK；每次调用使用自己的账户配置，不缓存凭据，不自动重试或切换供应商。
- `tooling/backend/eslint.config.mjs` 对 `mail/action/` 中除传输适配器外的代码禁止直接导入 SMTP SDK、运行时入口及常见运行时探测；静态／动态导入和 `require` 均受检。允许／拒绝样例由 Node 边界测试验证，门禁按依赖行为判断，不按模式名称判断。
- 自动邮件测试使用模拟传输；真实邮件测试仅在显式设置 `RUN_REAL_MAIL_TESTS=true` 且满足测试凭据条件时启用。本轮验证保持关闭。

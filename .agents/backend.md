# 后端开发规范指南 (Backend Guidance)

面向 `server/packages/` 与 `server/apps/server/`（同时遵守 `server/AGENTS.md` 中的 Cloudflare Workers 准则）。

## 1. 数据模型与默认值边界

- **Schema 严禁写业务默认值**：Drizzle `model.ts` / `schema*.ts` 中禁止使用 `.default(...)`（仅允许 `createTimeUtc` 使用 `getCurrentTimestampUtcSql()` 或 `pgTimestampUtcSql()`），由 `pnpm run check:architecture` 自动校验。
- **默认值分层**：交互类默认项放在契约 JSON / 前端表单初始值；系统字段与计数列（如 `status`、`permissionCount: 0`）必须在应用写入逻辑（现有 `service.ts` 或拆分后的 `application.ts`）中显式赋值。
- **双库模型与 DDL**：修改表结构后需同步更新并生成 SQLite（D1）及 PostgreSQL DDL/迁移产物（`pnpm --dir server run db:generate` 与对应业务生成器），严禁手改生成后的 SQL 契约产物。

## 2. 路由装配、POST 约定与契约驱动

- **CRUD 优先使用共享契约**：在 `packages/contracts/src/resources/` 定义契约并在 `service.ts` 引入 `@hodor/contracts/resources` 的 `*BackendSchemas`，结合 `createCrudApis` 与 `buildPagedListResult` 自动装配标准端点。
- **全部业务接口只用 `POST`**：`pathInfo.method` 必须为 `"post"`，确保统一经 JSON Body 解析与 OpenAPI/权限校验（由 `pnpm run check:architecture` 自动校验）。
- **禁止在 `service.ts` 硬编码字段 Schema**：非契约定制接口的请求/响应 Schema 定义在 `model.ts` 并在 `service.ts` 引用。
- **导出与挂载解耦**：`service.ts` 默认导出纯 `Record<string, API>` 对象（如 `export default createCrudApis(...)`），在同级 `index.ts` 通过 `encapsulation(service, "...")` 挂载并汇入子包 `index.ts`。

## 3. 跨包解耦 (`ServiceRegistry`)

- `admin` / `enterprise` / `personal` 之间严禁直接 `import` 其它业务包私有源码，必须通过 `@hodor/<domain>/common/registry.js` 注册中心暴露与调用（由 `pnpm run check:architecture` 硬拦截）。
- Registry 由业务包维护，公开面仅暴露消费者需要的窄业务能力，避免把整个 HTTP API 字典作为新能力注册出去。

## 4. 变更同步与测试

- 修改后端路由、权限种子（`permissions.ts` / `initMenu.ts`）或契约后，执行 `pnpm run sync:all` 同步全栈类型与功能地图；如需刷新本地 SQLite，执行 `pnpm --dir server run db:init node`。
- 新增接口或保留策略改动应补充对应 Node 单测或 `*.workers.spec.ts` / `*.postgresql.spec.ts` 回归测试。

## 5. 新功能的默认选型与边界

先按根目录 [AGENTS.md](../AGENTS.md) 的五项模板规划，再按实际变化点选择；以下是默认做法，不要求为每种模式创建类或框架。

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
- `server/eslint.config.mjs` 对 `mail/action/` 中除传输适配器外的代码禁止直接导入 SMTP SDK、运行时入口及常见运行时探测；静态／动态导入和 `require` 均受检。允许／拒绝样例由 Node 边界测试验证，门禁按依赖行为判断，不按模式名称判断。
- 自动邮件测试使用模拟传输；真实邮件测试仅在显式设置 `RUN_REAL_MAIL_TESTS=true` 且满足测试凭据条件时启用。本轮验证保持关闭。

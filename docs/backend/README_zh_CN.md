# One Gate 后端

[English](readme.md) · [项目启动](../../README_zh_CN.md) · [部署说明](../deployment.md)

此 pnpm 工作区包含 `apps/api/` 中的 Hono 宿主，以及 `packages/` 下的
`core`、`admin`、`enterprise`、`personal` 包。支持 Node.js/SQLite 和 Workers/D1，两个运行时均支持 PostgreSQL。
在仓库根目录使用 Node.js 26.15.1 及 pnpm 12.29.0 执行以下命令。

按根目录说明创建 `apps/api/.dev.vars`，只对新的本地 SQLite 数据库执行初始化。

```sh
pnpm run db:init node --env=.dev.vars
pnpm dev:api
```

## 根命令

- `pnpm build:api`：构建 Node 宿主。
- `pnpm worker:dev`：Wrangler 开发模式，启用远程绑定前检查目标资源。
- `pnpm worker:types`：根据 `apps/api/wrangler.jsonc` 重新生成类型。
- `pnpm db:migrate:worker:local`：对本地 D1 执行版本化迁移。
- `pnpm db:check:worker:local`：验证本地 D1 结构契约。

使用独立测试环境执行 `pnpm test:node`、`pnpm test:workers`、`pnpm test:postgresql`。
公开 CI 提供完整可复现的测试配置。已有数据库应使用对应迁移流程；生产部署单独管理。

参见[数据库迁移说明](../database-migrations.md)。旧 `db:init node migration`
无账本重放入口已停用；PostgreSQL 使用独立迁移流程。

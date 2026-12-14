# 全局开发规范与架构说明 (Global Guidance)

## 1. 核心架构与 Monorepo 包职责

项目在根目录维护一个 pnpm 工作区和一份 `pnpm-lock.yaml`。Node.js 跟踪 LTS，pnpm 跟踪最新稳定版。当前使用 Node.js 26.15.0 与 pnpm 12.29.0，版本依据 [根清单](../package.json) 和 [.nvmrc](../.nvmrc)。升级时同步 CI、Docker 与 Node 类型，并验证冻结安装。

- **顶层共享契约** (`packages/contracts/`, `@hodor/contracts`)：CRUD 单点真相 JSON 契约，经生成产物向后端导出 `compileBackendSchemas`，向前端导出路由清单（`@hodor/contracts/manifest`）与视图投影（`@hodor/contracts/frontend`）。
- **后端领域包与宿主**：`@hodor/core`（数据库连接、中间件、`createCrudApis`）、`@hodor/admin`、`@hodor/enterprise`、`@hodor/personal`；业务包维护各自的 `ServiceRegistry`，由 `apps/api`（`@hodor/server`）承载 Node.js / Cloudflare Workers（D1 + PostgreSQL）双运行时。
- **前端公共库与应用**：`@hodor/ui`（`packages/ui`，别名 `@/`，含 `ContractCrudPage`、`buildContractRoutes`）、`@hodor/web-admin`、`@hodor/web-enterprise`、`@hodor/web-personal`（后两者通过 Module Federation 挂载进 `admin` 主应用）。

## 2. 常用根命令

初次运行 `pnpm install --frozen-lockfile` 与 `pnpm hooks:install`。已有自定义钩子时请手动整合。VS Code 保存和提交前的暂存文件格式化共用 Prettier 3.10.1，使用单引号、100 列、两空格、分号及 LF。CI 通过 `pnpm format:check` 或同版本 Prettier 只读检查。

- `pnpm run verify:fast`：快速门禁（契约校验 + 功能地图新鲜度 + 架构守卫 + 前后端 Lint + 契约与类型检查）
- `pnpm run verify`：完整本地验证（在 `verify:fast` 之上追加 `contracts` / Node / 服务端与前端构建）
- `pnpm run sync:all`：离线全栈同步（契约生成与构建 + `BusinessKey` + 权限码 + `openapi.d.ts` + 契约校验 + 更新 `docs/feature-map.md`）

## 3. TypeScript 严格类型与注释原则

- **严禁新增 `any` / `as any`**：前端与契约全零容忍；后端新文件与 clean 文件由 ESLint 直接报 `error`，已有例外受 [tooling/scripts/any-ratchet-baseline.json](../tooling/scripts/any-ratchet-baseline.json)「只减不增」棘轮锁定。
- **高信噪比注释原则**：
  - 公共函数/模块契约可使用简洁 JSDoc；行内注释只写非显而易见的**原因**、运行时约束或并发/安全不变量。
  - **禁止**复述代码本身在做什么、保留注释掉的死代码，或用大段注释为临时变通（workaround）开脱；优先通过抽取清晰函数名、类型或测试来表达意图。

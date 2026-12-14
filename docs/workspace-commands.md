# 工作区命令迁移

在仓库根运行。旧前后端的格式化操作已合并为 `pnpm run format`，覆盖整个工作区的受支持源文件。只检查格式可运行 `pnpm run format:check`。旧目录入口已停用，数据库初始化仅由显式命令触发。

| 原命令 | 根命令 |
|---|---|
| `pnpm --dir server run dev` | `pnpm run dev:api` |
| `pnpm --dir server run debug` | `pnpm run debug` |
| `pnpm --dir server run build` | `pnpm run build:api` |
| `pnpm --dir server run start` | `pnpm run start` |
| `pnpm --dir server run worker:dev` | `pnpm run worker:dev` |
| `pnpm --dir server run worker:types` | `pnpm run worker:types` |
| `pnpm --dir server run totp:enroll` | `pnpm run totp:enroll` |
| `pnpm --dir server run db:init` | `pnpm run db:init` |
| `pnpm --dir server run db:migrate:worker:local` | `pnpm run db:migrate:worker:local` |
| `pnpm --dir server run db:migrate:worker:remote` | `pnpm run db:migrate:worker:remote` |
| `pnpm --dir server run db:migrate:department:node` | `pnpm run db:migrate:department:node` |
| `pnpm --dir server run db:migrate:role:node` | `pnpm run db:migrate:role:node` |
| `pnpm --dir server run db:migrate:assets:node` | `pnpm run db:migrate:assets:node` |
| `pnpm --dir server run db:migrate:cloudflare-usage:node` | `pnpm run db:migrate:cloudflare-usage:node` |
| `pnpm --dir server run db:migrate:calendar:node` | `pnpm run db:migrate:calendar:node` |
| `pnpm --dir server run db:migrate:calendar-subscription:node` | `pnpm run db:migrate:calendar-subscription:node` |
| `pnpm --dir server run db:migrate:personal-assets:node` | `pnpm run db:migrate:personal-assets:node` |
| `pnpm --dir server run db:migrate:mobile-task-runtime:node` | `pnpm run db:migrate:mobile-task-runtime:node` |
| `pnpm --dir server run db:preflight:role:worker:local` | `pnpm run db:preflight:role:worker:local` |
| `pnpm --dir server run db:preflight:role:worker:remote` | `pnpm run db:preflight:role:worker:remote` |
| `pnpm --dir server run db:check:worker:local` | `pnpm run db:check:worker:local` |
| `pnpm --dir server run db:check:worker:remote` | `pnpm run db:check:worker:remote` |
| `pnpm --dir server run db:generate` | `pnpm run db:generate` |
| `pnpm --dir server run db:generate:assets` | `pnpm run db:generate:assets` |
| `pnpm --dir server run db:generate:cloudflare-usage` | `pnpm run db:generate:cloudflare-usage` |
| `pnpm --dir server run db:generate:calendar` | `pnpm run db:generate:calendar` |
| `pnpm --dir server run db:generate:calendar-subscription` | `pnpm run db:generate:calendar-subscription` |
| `pnpm --dir server run db:generate:personal-assets` | `pnpm run db:generate:personal-assets` |
| `pnpm --dir server run db:generate:mobile-task-runtime` | `pnpm run db:generate:mobile-task-runtime` |
| `pnpm --dir server run sync:permissions` | `pnpm run sync:business`（同时校正业务键、补齐权限种子并生成前端权限树） |
| `pnpm --dir server run sync:business` | `pnpm run sync:business` |
| `pnpm --dir server run sync:schemas` | `pnpm run sync:schemas` |
| `pnpm --dir server run format` | `pnpm run format` |
| `pnpm --dir server run lint` | `pnpm run lint:backend:fix` |
| `pnpm --dir server run lint:check` | `pnpm run lint:backend` |
| `pnpm --dir server run db:generate:postgresql` | `pnpm run db:generate:postgresql` |
| `pnpm --dir server run db:migrate:postgresql` | `pnpm run db:migrate:postgresql` |
| `pnpm --dir server run db:seed:postgresql` | `pnpm run db:seed:postgresql` |
| `pnpm --dir server run db:import:d1` | `pnpm run db:import:d1` |
| `pnpm --dir server run db:preflight:assets:worker` | `pnpm run db:preflight:assets:worker` |
| `pnpm --dir server run worker:dev:postgresql` | `pnpm run worker:dev:postgresql` |
| `pnpm --dir server run worker:types:postgresql` | `pnpm run worker:types:postgresql` |
| `pnpm --dir platform run dev:admin` | `pnpm run dev:admin` |
| `pnpm --dir platform run dev:enterprise` | `pnpm run dev:enterprise` |
| `pnpm --dir platform run dev:personal` | `pnpm run dev:personal` |
| `pnpm --dir platform run dev:all` | `pnpm run dev:all` |
| `pnpm --dir platform run build:admin` | `pnpm run build:admin` |
| `pnpm --dir platform run build:enterprise` | `pnpm run build:enterprise` |
| `pnpm --dir platform run build:personal` | `pnpm run build:personal` |
| `pnpm --dir platform run build:all` | `pnpm run build:all` |
| `pnpm --dir platform run build:combined` | `pnpm run build:combined` |
| `pnpm --dir platform run test:container-layout` | `pnpm run test:container-layout` |
| `pnpm --dir platform run build` | `pnpm run build:all` |
| `pnpm --dir platform run test:e2e:auth` | `pnpm run test:e2e:auth` |
| `pnpm --dir platform run test:e2e` | `pnpm run test:e2e` |
| `pnpm --dir platform run test:e2e:headed` | `pnpm run test:e2e:headed` |
| `pnpm --dir platform run test:e2e:auth-flow` | `pnpm run test:e2e:auth-flow` |
| `pnpm --dir platform run typecheck:e2e` | `pnpm run typecheck:e2e` |
| `pnpm --dir platform run test:e2e:personal-assets` | `pnpm run test:e2e:personal-assets` |
| `pnpm --dir platform run i18n:scan` | `pnpm run i18n:scan` |
| `pnpm --dir platform run i18n:scan:json` | `pnpm run i18n:scan:json` |
| `pnpm --dir platform run format` | `pnpm run format` |
| `pnpm --dir platform run lint` | `pnpm run lint:frontend:fix` |
| `pnpm --dir platform run lint:check` | `pnpm run lint:frontend` |
| `pnpm --dir platform run check:native-dialogs` | `pnpm run check:native-dialogs` |

## 根目录与包内命令

下面补齐原根目录和各包的 57 个脚本。与前两组工作区入口合计 122 个，保留同名脚本在不同工作目录的对应关系。所有新命令都在仓库根运行。

`pnpm run visualize` 分析 Node、Worker 和 PostgreSQL Worker 三个入口，按 API 的 TypeScript 配置解析包路径。紧凑的 Mermaid 依赖图写入 `dist/api-dependencies.mmd`，同组依赖与形成环的边在图中省略。该图供导航使用，不能用来判定是否存在循环依赖。

| 原命令 | 根命令 |
|---|---|
| `pnpm run cr:status` | `pnpm run cr:status` |
| `pnpm run cr:review` | `pnpm run cr:review` |
| `pnpm run contracts:generate` | `pnpm run contracts:generate` |
| `pnpm run contracts:build` | `pnpm run contracts:build` |
| `pnpm run contracts:check` | `pnpm run contracts:check` |
| `pnpm run check:architecture` | `pnpm run check:architecture` |
| `pnpm run feature-map:generate` | `pnpm run feature-map:generate` |
| `pnpm run feature-map:check` | `pnpm run feature-map:check` |
| `pnpm run verify:fast` | `pnpm run verify:fast` |
| `pnpm run verify` | `pnpm run verify` |
| `pnpm run sync:openapi` | `pnpm run sync:openapi` |
| `pnpm run sync:all` | `pnpm run sync:all` |
| `pnpm --dir packages/contracts run generate` | `pnpm --filter @hodor/contracts run generate` |
| `pnpm --dir packages/contracts run build` | `pnpm --filter @hodor/contracts run build` |
| `pnpm --dir packages/contracts run validate` | `pnpm --filter @hodor/contracts run validate` |
| `pnpm --dir packages/contracts run test` | `pnpm --filter @hodor/contracts run test` |
| `pnpm --dir packages/contracts run typecheck` | `pnpm --filter @hodor/contracts run typecheck` |
| `pnpm --dir platform/apps/admin run dev` | `pnpm --filter @hodor/web-admin run dev` |
| `pnpm --dir platform/apps/admin run build` | `pnpm --filter @hodor/web-admin run build` |
| `pnpm --dir platform/apps/admin run preview` | `pnpm --filter @hodor/web-admin run preview` |
| `pnpm --dir platform/apps/enterprise run dev` | `pnpm --filter @hodor/web-enterprise run dev` |
| `pnpm --dir platform/apps/enterprise run build` | `pnpm --filter @hodor/web-enterprise run build` |
| `pnpm --dir platform/apps/enterprise run preview` | `pnpm --filter @hodor/web-enterprise run preview` |
| `pnpm --dir platform/apps/personal run dev` | `pnpm --filter @hodor/web-personal run dev` |
| `pnpm --dir platform/apps/personal run build` | `pnpm --filter @hodor/web-personal run build` |
| `pnpm --dir platform/apps/personal run preview` | `pnpm --filter @hodor/web-personal run preview` |
| `pnpm --dir server/apps/server run dev` | `pnpm --filter @hodor/server run dev` |
| `pnpm --dir server/apps/server run debug` | `pnpm --filter @hodor/server run debug` |
| `pnpm --dir server/apps/server run build` | `pnpm --filter @hodor/server run build` |
| `pnpm --dir server/apps/server run start` | `pnpm --filter @hodor/server run start` |
| `pnpm --dir server/apps/server run visualize` | `pnpm run visualize` |
| `pnpm --dir server/apps/server run worker:dev` | `pnpm --filter @hodor/server run worker:dev` |
| `pnpm --dir server/apps/server run worker:types` | `pnpm --filter @hodor/server run worker:types` |
| `pnpm --dir server/apps/server run openapi:export` | `pnpm --filter @hodor/server run openapi:export` |
| `pnpm --dir server/apps/server run totp:enroll` | `pnpm --filter @hodor/server run totp:enroll` |
| `pnpm --dir server/apps/server run db:init` | `pnpm --filter @hodor/server run db:init` |
| `pnpm --dir server/apps/server run db:migrate:worker:local` | `pnpm --filter @hodor/server run db:migrate:worker:local` |
| `pnpm --dir server/apps/server run db:migrate:worker:remote` | `pnpm --filter @hodor/server run db:migrate:worker:remote` |
| `pnpm --dir server/apps/server run db:migrate:department:node` | `pnpm --filter @hodor/server run db:migrate:department:node` |
| `pnpm --dir server/apps/server run db:migrate:role:node` | `pnpm --filter @hodor/server run db:migrate:role:node` |
| `pnpm --dir server/apps/server run db:migrate:assets:node` | `pnpm --filter @hodor/server run db:migrate:assets:node` |
| `pnpm --dir server/apps/server run db:migrate:cloudflare-usage:node` | `pnpm --filter @hodor/server run db:migrate:cloudflare-usage:node` |
| `pnpm --dir server/apps/server run db:migrate:calendar:node` | `pnpm --filter @hodor/server run db:migrate:calendar:node` |
| `pnpm --dir server/apps/server run db:migrate:calendar-subscription:node` | `pnpm --filter @hodor/server run db:migrate:calendar-subscription:node` |
| `pnpm --dir server/apps/server run db:migrate:personal-assets:node` | `pnpm --filter @hodor/server run db:migrate:personal-assets:node` |
| `pnpm --dir server/apps/server run db:migrate:mobile-task-runtime:node` | `pnpm --filter @hodor/server run db:migrate:mobile-task-runtime:node` |
| `pnpm --dir server/apps/server run db:preflight:role:worker:local` | `pnpm --filter @hodor/server run db:preflight:role:worker:local` |
| `pnpm --dir server/apps/server run db:preflight:role:worker:remote` | `pnpm --filter @hodor/server run db:preflight:role:worker:remote` |
| `pnpm --dir server/apps/server run db:check:worker:local` | `pnpm --filter @hodor/server run db:check:worker:local` |
| `pnpm --dir server/apps/server run db:check:worker:remote` | `pnpm --filter @hodor/server run db:check:worker:remote` |
| `pnpm --dir server/apps/server run deployment:secrets:check` | `pnpm --filter @hodor/server run deployment:secrets:check` |
| `pnpm --dir server/apps/server run sync:permissions` | `pnpm run sync:business`（同时校正业务键、补齐权限种子并生成前端权限树） |
| `pnpm --dir server/apps/server run format` | `pnpm run format` |
| `pnpm --dir server/apps/server run lint` | `pnpm --filter @hodor/server run lint` |
| `pnpm --dir server/apps/server run db:preflight:assets:worker` | `pnpm --filter @hodor/server run db:preflight:assets:worker` |
| `pnpm --dir server/apps/server run worker:dev:postgresql` | `pnpm --filter @hodor/server run worker:dev:postgresql` |
| `pnpm --dir server/apps/server run worker:types:postgresql` | `pnpm --filter @hodor/server run worker:types:postgresql` |

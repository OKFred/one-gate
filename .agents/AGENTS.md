# 开发规范与工作导航 (Agent Guidance Index)

先查[功能地图](../docs/feature-map.md)，或在根目录运行 `pnpm locate /admin/system/department` 定位前后端和契约。验收时区分本地检查和真实环境证据。

- **功能地图**：[docs/feature-map.md](../docs/feature-map.md)（自动生成全站路由、契约、菜单、源码与 E2E 测试对应关系；增删路由/契约后执行 `pnpm run feature-map:generate`）
- **验证入口**：改动后运行 `pnpm run verify:fast`（或针对改动域运行构建/单测/Playwright E2E）与 `git diff --check`
- **架构与工作流**：
  - [全局规范与注释原则](./global.md) (`./global.md`)
  - [规格驱动协作工作流](./workflow.md) (`./workflow.md`)
  - [后端开发规范](./backend.md) (`./backend.md`)（业务包位于 `packages/{admin,enterprise,personal,core}`，宿主遵守 [apps/api/AGENTS.md](../apps/api/AGENTS.md)）
  - [前端开发规范](./frontend.md) (`./frontend.md`)（`apps/{admin,enterprise,personal}` 与 `packages/ui`）
- **除草清单**：[docs/tech-debt-gardening.md](../docs/tech-debt-gardening.md)

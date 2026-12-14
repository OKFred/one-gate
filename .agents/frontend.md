# 前端开发规范指南 (Frontend Guidance)

面向 `apps/{admin,enterprise,personal}/`（`@hodor/web-admin` / `@hodor/web-enterprise` / `@hodor/web-personal`）与 `packages/ui/`（`@hodor/ui`，别名 `@/`）及 `packages/client/`（`@hodor/client`）。

## 框架边界与现有基线

沿用[根目录的前端边界](../AGENTS.md#前端框架边界)。以 `d1b81c0c` 为基线，三个应用有 48 份手写 `ThePage.tsx`，其中 18 份直接使用 `ContractCrudPage`。37 份资源契约包含嵌入和扩展资源，不能与页面数相加。系统管理有六份手写页面和一个纯契约角色页。

- 依赖方向为页面或 React 适配器 → 业务函数 → 客户端公共能力或共享契约。框架无关模块不返回 JSX、React 类型或 UI 实例，输入输出使用普通数据和窄函数。页面的弹窗开关、焦点和渲染状态可留在组件中。
- 在系统管理试点中，相邻的 `.ts` 用于业务规则，`.tsx` 用于 React 视图与适配。测试放在模块的 `__tests__/`。避免添加仅转发参数的包装层。
- 共享执行逻辑不持有全局用户状态。宿主负责会话隔离、请求取消、错误展示及订阅释放。未知结果的写操作不得自动重放。

## 1. 契约 CRUD 页面与定制开发

- **纯 JSON 声明式 CRUD**：标准 CRUD 只需在 `packages/contracts/src/resources/<app>/.../<resource>.json` 声明契约并运行 `pnpm run sync:all`，各应用 `routes.tsx` 通过 `buildContractRoutes` 自动懒加载挂载，零手写页面与 API 封装。
- **扩展 CRUD（薄壳）**：仅当存在定制工具栏、额外抽屉/弹窗或定制字段交互时，创建 `apps/<app>/<route>/ThePage.tsx` 组合 `<ContractCrudPage>` 与 `extensions`（保留物理页自动覆盖契约路由）。
- **定制请求封装**：非 `ContractCrudPage` 路径禁止在页面内内联底层 HTTP 实例，统一封装于 `packages/ui/api/[domain]/`，响应类型从 `@hodor/client/types/openapi`（`pnpm run sync:openapi` 离线生成）推导。
- **禁止硬编码上下文参数**：租户/用户等上下文由状态、Props、契约 `fixedParams` / `contextParams` 或服务端 Token 解析，避免跨账号串数。
- 组件文件名及组件名采用 PascalCase 与 `The` 前缀，如 `TheForm.tsx` 与 `TheTree.tsx`。业务测试放在相邻 `__tests__/`，避免被页面自动发现。

## 2. 国际化、时间与主题色板

- **严禁给 `t()` 加硬编码兜底文本**：缺失词条必须直接暴露键值并补全双语词典（由 ESLint 与 `contracts:check` 硬拦截）。
- **双层词典位置**：跨应用词条放 `packages/ui/locales/{zh-CN,en-US}/`，App 专属词条放 `apps/<app>/locales/{zh-CN,en-US}/`；禁止把新前端文案塞入后端 `initTranslation` 种子；数据库仅用于线上热修复覆盖。
- **时间戳统一使用 `dayjs`**：数据库毫秒戳直接传入 `dayjs(ts).format(...)`，禁止 `new Date().toLocaleString()`（由 ESLint 硬拦截）。
- **MUI 语义色板**：亮/暗模式适配优先使用 `background.paper`、`background.default`、`divider`、`action.*` 等语义 token，避免硬编码 `rgba` 或手写 `palette.mode` 分支。

## 3. 异常拦截与提示

- 全局拦截器（`@/api/config.ts`）已统一弹窗提示 HTTP 失败；组件内 `try ... catch {}` 直接留空 catch（禁止重复 `console.error` 或 `showSnackbar`），仅需在 `finally` 复位 loading 状态。
- **严禁使用原生弹窗**：`alert`、`confirm`、`prompt` 统一使用 `@/components/Notification` 的 `showConfirm` / `showSnackbar` 与受控 MUI Dialog（由 ESLint 与 `check:native-dialogs` 硬拦截）。

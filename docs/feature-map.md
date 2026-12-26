# One Gate 功能地图 (Feature Map)

> 本文档由 `node tooling/scripts/generate-feature-map.mjs` 从 `@hodor/contracts`、三端 `**/ThePage.tsx`、`initMenu.ts` 与业务、通用、验收测试自动生成；请勿手工修改。更新路由或契约后请执行 `pnpm run feature-map:generate`（或 `pnpm run sync:all`）。

## 全局规模概览

- **可访问页面路由总计**：`64` 个（纯 JSON 契约 `16` + 契约扩展壳 `18` + 自定义业务页 `30`）
- **嵌入式契约总计**：`4` 份（挂载于 `/admin/base/log` 多 Tab，不单独注册路由）
- **Playwright E2E 套件总计**：`28` 个

## 核心用户旅程 (Top Journeys)

| 旅程名称 | 主入口 | 关键路径与模块联动 | E2E 覆盖 |
| --- | --- | --- | --- |
| 登录与 TOTP 二次验证门禁 | `/login` | /login (密码 / SSO /sso/callback) -> TOTP Gate 验证 -> /home | `auth-ui.spec.ts`, `login-limit.spec.ts` |
| 工作台首页与 Cloudflare 状态摘要 | `/home` | /home 快捷入口卡片 & Cloudflare 单行摘要 (仅 >=80% 预警展开) -> /home?view=usage | `home-summary.spec.ts`, `cloudflare-home.spec.ts`, `usage-trend-math.spec.ts` |
| 个人日程与到期提醒 | `/calendar` | /home 日历快捷入口 -> /calendar 新建/编辑/确认提醒 & 订阅链接 | `calendar.spec.ts`, `subscription.spec.ts` |
| 天地图空间工作区 | `/home?view=map` | /home 天地图卡片 -> /home?view=map 底图切换/注记图层加载 | `tianditu.spec.ts` |
| 多模型 AI 对话助手 | `/admin/ai/chat` | /admin/ai/config 配置模型 -> /home AI 卡片或侧边栏 -> /admin/ai/chat 对话与模型切换 | `cloudflare-home.spec.ts` |
| 契约驱动 CRUD（列表/筛选/表单/详情） | `/admin/base/webhook_config` | buildContractRoutes 自动挂载 -> ContractCrudPage -> AJV (含 ajv-formats) 提交或 ContractDetailDialog | `contract-crud.spec.ts`, `crud-resource-switch.spec.ts`, `create-reveal.spec.ts` |
| 软删除与 30 天回收站撤销 | `/admin/system/role` | /admin/system/{role,department} 删除 -> 撤销 Snackbar 或 /admin/recycle-bin 恢复/彻底清除 | `delete-undo.spec.ts`, `role-delete-undo.spec.ts`, `recycle-bin.spec.ts`, `api-failure.spec.ts` |
| 企业多租户与资产台账 (Module Federation) | `/enterprise/asset` | admin Host MicroApp -> gate-enterprise /enterprise/tenant, /enterprise/asset, /enterprise/organization/attendance | `assets.spec.ts` |
| 个人资产空间与偏好设置 (Module Federation) | `/personal/asset` | admin Host MicroApp -> gate-personal /personal/asset, /personal/base/preference & 个人档案 | `personal-assets.spec.ts`, `personal-assets-model.spec.ts` |
| 移动端设备运维与异步任务运行时 | `/admin/mobile/async-task` | /admin/mobile/device (WebSocket Ops) -> /admin/mobile/app -> /admin/mobile/async-task 下发与状态轮询 | `device-tasks.spec.ts`, `hodor-device.spec.ts`, `client-deployment.spec.ts` |

## 管理端与通用路由 (`@hodor/web-admin`)（51 个路由）

| 路由 | 菜单 / 功能名 | 实现形态 | 源码 / 契约位置 | E2E 覆盖 |
| --- | --- | --- | --- | --- |
| `/admin/ai/chat` | 管理后台 / AI / AI 助手对话 | 自定义业务页 | `apps/admin/ai/chat/ThePage.tsx` | `cloudflare-home.spec.ts`, `auth-ui.spec.ts` |
| `/admin/ai/config` | 管理后台 / AI / 模型配置 | 纯 JSON 契约（零 TSX） | `packages/contracts/src/resources/admin/ai/config.json` | `contract-crud.spec.ts` |
| `/admin/ai/search` | 管理后台 / AI / 全局 AI 搜索 | 自定义业务页 | `apps/admin/ai/search/ThePage.tsx` | - |
| `/admin/base/log` | 管理后台 / 底座 / 日志 | 自定义业务页 | `apps/admin/base/log/ThePage.tsx` | `contract-crud.spec.ts` |
| `/admin/base/sys_config` | 管理后台 / 底座 / 系统配置底座 | 纯 JSON 契约（零 TSX） | `packages/contracts/src/resources/admin/base/sys_config.json` | `role-delete-undo.spec.ts` |
| `/admin/base/webhook_config` | 管理后台 / 底座 / Webhook 配置 | 纯 JSON 契约（零 TSX） | `packages/contracts/src/resources/admin/base/webhook_config.json` | `contract-crud.spec.ts` |
| `/admin/data/schema_form` | 管理后台 / 数据库 / 动态表单 | 契约扩展页 (`ContractCrudPage`) | `packages/contracts/src/resources/admin/data/schema_form.json` + `apps/admin/data/schema_form/ThePage.tsx` | - |
| `/admin/data/schema_form_data` | 管理后台 / 数据库 / 表单数据 | 契约扩展页 (`ContractCrudPage`) | `packages/contracts/src/resources/admin/data/schema_form_data.json` + `apps/admin/data/schema_form_data/ThePage.tsx` | - |
| `/admin/i18n/language` | 管理后台 / 国际化 / 语言 | 纯 JSON 契约（零 TSX） | `packages/contracts/src/resources/admin/i18n/language.json` | - |
| `/admin/i18n/region` | 管理后台 / 国际化 / 国家地区 | 契约扩展页 (`ContractCrudPage`) | `packages/contracts/src/resources/admin/i18n/region.json` + `apps/admin/i18n/region/ThePage.tsx` | - |
| `/admin/i18n/translation` | 管理后台 / 国际化 / 翻译 | 契约扩展页 (`ContractCrudPage`) | `packages/contracts/src/resources/admin/i18n/translation.json` + `apps/admin/i18n/translation/ThePage.tsx` | - |
| `/admin/mail` | 邮件模块根重定向 | 自定义业务页 | `apps/admin/mail/ThePage.tsx` | - |
| `/admin/mail/account` | 管理后台 / 邮件管理 / 账户 | 纯 JSON 契约（零 TSX） | `packages/contracts/src/resources/admin/mail/account.json` | - |
| `/admin/mail/log` | 管理后台 / 邮件管理 / 日志 | 纯 JSON 契约（只读） | `packages/contracts/src/resources/admin/mail/log.json` | `contract-crud.spec.ts` |
| `/admin/mail/send` | 管理后台 / 邮件管理 / 发送 | 自定义业务页 | `apps/admin/mail/send/ThePage.tsx` | - |
| `/admin/mail/template` | 管理后台 / 邮件管理 / 模板 | 契约扩展页 (`ContractCrudPage`) | `packages/contracts/src/resources/admin/mail/template.json` + `apps/admin/mail/template/ThePage.tsx` | - |
| `/admin/maintenance/api-docs` | 管理后台 / 运维 / API 文档 | 契约扩展页 (`ContractCrudPage`) | `packages/contracts/src/resources/admin/maintenance/api-docs.json` + `apps/admin/maintenance/api-docs/ThePage.tsx` | - |
| `/admin/maintenance/api-task` | 管理后台 / 运维 / API 采集任务 | 契约扩展页 (`ContractCrudPage`) | `packages/contracts/src/resources/admin/maintenance/api-task.json` + `apps/admin/maintenance/api-task/ThePage.tsx` | - |
| `/admin/maintenance/cache` | 管理后台 / 运维 / 缓存 | 契约扩展页 (`ContractCrudPage`) | `packages/contracts/src/resources/admin/maintenance/cache.json` + `apps/admin/maintenance/cache/ThePage.tsx` | - |
| `/admin/maintenance/cron` | 管理后台 / 运维 / 定时任务 | 契约扩展页 (`ContractCrudPage`) | `packages/contracts/src/resources/admin/maintenance/cron.json` + `apps/admin/maintenance/cron/ThePage.tsx` | - |
| `/admin/maintenance/loginLog` | 管理后台 / 运维 / 登录日志 | 纯 JSON 契约（只读） | `packages/contracts/src/resources/admin/maintenance/loginLog.json` | - |
| `/admin/maintenance/openapi` | 管理后台 / 运维 / 接口文档 | 自定义业务页 | `apps/admin/maintenance/openapi/ThePage.tsx` | - |
| `/admin/mobile/app` | 管理后台 / 移动端管理 / 应用管理 | 契约扩展页 (`ContractCrudPage`) | `packages/contracts/src/resources/admin/mobile/app.json` + `apps/admin/mobile/app/ThePage.tsx` | - |
| `/admin/mobile/app-version` | 管理后台 / 移动端管理 / 版本管理 | 纯 JSON 契约（零 TSX） | `packages/contracts/src/resources/admin/mobile/app-version.json` | - |
| `/admin/mobile/async-task` | 管理后台 / 移动端管理 / 异步任务 | 纯 JSON 契约（只读） | `packages/contracts/src/resources/admin/mobile/async-task.json` | `device-tasks.spec.ts` |
| `/admin/mobile/device` | 管理后台 / 移动端管理 / 设备管理 | 契约扩展页 (`ContractCrudPage`) | `packages/contracts/src/resources/admin/mobile/device.json` + `apps/admin/mobile/device/ThePage.tsx` | `hodor-device.spec.ts`, `client-deployment.spec.ts`, `device-tasks.spec.ts`, `scenario-control.spec.ts` |
| `/admin/mobile/device-app` | 管理后台 / 移动端管理 / 设备应用 | 纯 JSON 契约（只读） | `packages/contracts/src/resources/admin/mobile/device-app.json` | - |
| `/admin/mqtt/config` | 管理后台 / MQTT / 服务配置 | 纯 JSON 契约（零 TSX） | `packages/contracts/src/resources/admin/mqtt/config.json` | - |
| `/admin/mqtt/console` | 管理后台 / MQTT / 消息控制台 | 自定义业务页 | `apps/admin/mqtt/console/ThePage.tsx` | - |
| `/admin/oss/config` | 管理后台 / 对象存储 / 配置管理 | 纯 JSON 契约（零 TSX） | `packages/contracts/src/resources/admin/oss/config.json` | - |
| `/admin/oss/file` | 管理后台 / 对象存储 / 文件中心 | 自定义业务页 | `apps/admin/oss/file/ThePage.tsx` | - |
| `/admin/recycle-bin` | 管理后台 / 运维 / 回收站 | 自定义业务页 | `apps/admin/recycle-bin/ThePage.tsx` | `recycle-bin.spec.ts`, `delete-undo.spec.ts` |
| `/admin/rpa/config` | 管理后台 / RPA / RPA配置 | 纯 JSON 契约（零 TSX） | `packages/contracts/src/resources/admin/rpa/config.json` | - |
| `/admin/swarm/docker` | 管理后台 / Swarm集群 / Docker服务 | 契约扩展页 (`ContractCrudPage`) | `packages/contracts/src/resources/admin/swarm/docker.json` + `apps/admin/swarm/docker/ThePage.tsx` | - |
| `/admin/swarm/docker_config` | 管理后台 / Swarm集群 / Docker配置 | 纯 JSON 契约（零 TSX） | `packages/contracts/src/resources/admin/swarm/docker_config.json` | - |
| `/admin/swarm/nodes` | 管理后台 / Swarm集群 / 节点管理 | 契约只读 + 扩展壳 | `packages/contracts/src/resources/admin/swarm/nodes.json` + `apps/admin/swarm/nodes/ThePage.tsx` | - |
| `/admin/system/api-token` | 管理后台 / 系统管理 / API 令牌 | 契约扩展页 (`ContractCrudPage`) | `packages/contracts/src/resources/admin/system/api-token.json` + `apps/admin/system/api-token/ThePage.tsx` | `create-reveal.spec.ts` |
| `/admin/system/department` | 管理后台 / 系统管理 / 部门 | 自定义业务页 | `apps/admin/system/department/ThePage.tsx` | `api-failure.spec.ts`, `recycle-bin.spec.ts`, `delete-undo.spec.ts`, `department-refine.spec.ts` |
| `/admin/system/menu` | 管理后台 / 系统管理 / 菜单 | 自定义业务页 | `apps/admin/system/menu/ThePage.tsx` | `menu-refine.spec.ts` |
| `/admin/system/permission` | 管理后台 / 系统管理 / 权限 | 契约扩展页 (`ContractCrudPage`) | `packages/contracts/src/resources/admin/system/permission.json` + `apps/admin/system/permission/ThePage.tsx` | - |
| `/admin/system/role` | 管理后台 / 系统管理 / 角色 | 纯 JSON 契约（零 TSX） | `packages/contracts/src/resources/admin/system/role.json` | `role-delete-undo.real.spec.ts`, `api-failure.spec.ts`, `crud-resource-switch.spec.ts`, `role-delete-undo.spec.ts` |
| `/admin/system/role_permission` | 管理后台 / 系统管理 / 角色权限 | 自定义业务页 | `apps/admin/system/role_permission/ThePage.tsx` | `role_permission-refine.spec.ts` |
| `/admin/system/user` | 管理后台 / 系统管理 / 用户 | 契约扩展页 (`ContractCrudPage`) | `packages/contracts/src/resources/admin/system/user.json` + `apps/admin/system/user/ThePage.tsx` | - |
| `/admin/voice` | 实时通话根重定向 | 自定义业务页 | `apps/admin/voice/ThePage.tsx` | - |
| `/admin/voice/config` | 管理后台 / 实时通话 / 服务配置 | 纯 JSON 契约（零 TSX） | `packages/contracts/src/resources/admin/voice/config.json` | - |
| `/admin/voice/session` | 管理后台 / 实时通话 / 通话会话 | 自定义业务页 | `apps/admin/voice/session/ThePage.tsx` | - |
| `/calendar` | 个人日程与提醒 | 自定义业务页 | `apps/admin/calendar/ThePage.tsx` | `calendar.spec.ts`, `subscription.spec.ts` |
| `/home` | 主页 | 自定义业务页 | `apps/admin/home/ThePage.tsx` | `calendar.spec.ts`, `cloudflare-home.spec.ts`, `home-summary.spec.ts`, `usage-trend-math.spec.ts`, `auth-ui.spec.ts`, `tianditu.spec.ts` |
| `/login` | 登录页 | 自定义业务页 | `apps/admin/login/ThePage.tsx` | `auth-ui.spec.ts`, `login-limit.spec.ts` |
| `/me` | 个人资料 | 自定义业务页 | `apps/admin/me/ThePage.tsx` | - |
| `/sso/callback` | 身份中心 SSO 回调 | 自定义业务页 | `apps/admin/sso-callback/ThePage.tsx` | `auth-ui.spec.ts` |

## 企业协作微前端 (`@hodor/web-enterprise`)（6 个路由）

| 路由 | 菜单 / 功能名 | 实现形态 | 源码 / 契约位置 | E2E 覆盖 |
| --- | --- | --- | --- | --- |
| `/enterprise/asset` | 企业管理 / 资产台账 | 自定义业务页 | `apps/enterprise/asset/ThePage.tsx` | `assets.spec.ts` |
| `/enterprise/executive/workflow` | 企业管理 / 事务管理 / 工作流编排 | 自定义业务页 | `apps/enterprise/executive/workflow/ThePage.tsx` | - |
| `/enterprise/home` | 企业端独立首页 | 自定义业务页 | `apps/enterprise/home/ThePage.tsx` | - |
| `/enterprise/mail/edm` | 企业管理 / 企业邮件 / EDM群发 | 自定义业务页 | `apps/enterprise/mail/edm/ThePage.tsx` | - |
| `/enterprise/organization/attendance` | 企业管理 / 组织管理 / 考勤 | 契约扩展页 (`ContractCrudPage`) | `packages/contracts/src/resources/enterprise/organization/attendance.json` + `apps/enterprise/organization/attendance/ThePage.tsx` | - |
| `/enterprise/tenant` | 企业管理 / 企业与成员 | 自定义业务页 | `apps/enterprise/tenant/ThePage.tsx` | `assets.spec.ts` |

## 个人中心微前端 (`@hodor/web-personal`)（7 个路由）

| 路由 | 菜单 / 功能名 | 实现形态 | 源码 / 契约位置 | E2E 覆盖 |
| --- | --- | --- | --- | --- |
| `/personal/asset` | 个人中心 / 个人资产 | 自定义业务页 | `apps/personal/asset/ThePage.tsx` | `personal-assets-model.spec.ts`, `personal-assets.spec.ts` |
| `/personal/base/preference` | 个人中心 / 账号配置 / 邮件偏好 | 自定义业务页 | `apps/personal/base/preference/ThePage.tsx` | - |
| `/personal/family` | 个人中心 / 家庭成员 | 自定义业务页 | `apps/personal/family/ThePage.tsx` | - |
| `/personal/finance` | 个人中心 / 收入状况 | 自定义业务页 | `apps/personal/finance/ThePage.tsx` | - |
| `/personal/health` | 个人中心 / 健康与医疗 | 自定义业务页 | `apps/personal/health/ThePage.tsx` | - |
| `/personal/home` | 个人端独立首页 | 自定义业务页 | `apps/personal/home/ThePage.tsx` | - |
| `/personal/social` | 个人中心 / 社交圈子 | 自定义业务页 | `apps/personal/social/ThePage.tsx` | - |

## 嵌入式子契约 (`mountRoute: false`)

| 资源名 | 宿主页面 | 实现形态 | 契约文件 |
| --- | --- | --- | --- |
| `admin/base/log-audit` | `/admin/base/log` | 只读嵌入 Tab | `packages/contracts/src/resources/admin/base/log-audit.json` |
| `admin/base/log-biz` | `/admin/base/log` | 只读嵌入 Tab | `packages/contracts/src/resources/admin/base/log-biz.json` |
| `admin/base/log-http` | `/admin/base/log` | 只读嵌入 Tab | `packages/contracts/src/resources/admin/base/log-http.json` |
| `admin/base/log-sys` | `/admin/base/log` | 只读嵌入 Tab | `packages/contracts/src/resources/admin/base/log-sys.json` |

## E2E 测试套件索引

| 测试文件 | 运行模式 | 覆盖路由 |
| --- | --- | --- |
| `__tests__/acceptance/browser/hodor-device.spec.ts` | 部署验收 | `/admin/mobile/device` |
| `__tests__/acceptance/browser/role-delete-undo.real.spec.ts` | 本地真实后端 | `/admin/system/role` |
| `__tests__/e2e/contract-crud/contract-crud.spec.ts` | Mock 隔离 | `/admin/ai/config`, `/admin/base/log`, `/admin/base/webhook_config`, `/admin/mail/log` |
| `__tests__/e2e/delete-undo/api-failure.spec.ts` | 逻辑单测 | `/admin/system/department`, `/admin/system/role` |
| `__tests__/e2e/delete-undo/crud-resource-switch.spec.ts` | Mock 隔离 | `/admin/system/role` |
| `__tests__/e2e/platform-errors/platform-errors.spec.ts` | 逻辑单测 | 纯逻辑单测 / API 层 |
| `apps/admin/calendar/__tests__/calendar.spec.ts` | Mock 隔离 | `/calendar`, `/home` |
| `apps/admin/calendar/__tests__/subscription.spec.ts` | Mock 隔离 | `/calendar` |
| `apps/admin/home/__tests__/cloudflare-home.spec.ts` | Mock 隔离 | `/admin/ai/chat`, `/home` |
| `apps/admin/home/__tests__/home-summary.spec.ts` | Mock 隔离 | `/home` |
| `apps/admin/home/__tests__/usage-trend-math.spec.ts` | 逻辑单测 | `/home` |
| `apps/admin/login/__tests__/auth-ui.spec.ts` | Mock 隔离 | `/admin/ai/chat`, `/home`, `/login`, `/sso/callback` |
| `apps/admin/login/__tests__/login-limit.spec.ts` | Mock 隔离 | `/login` |
| `apps/admin/map-workspace/__tests__/tianditu.spec.ts` | Mock 隔离 | `/home` |
| `apps/admin/mobile/device/__tests__/client-deployment.spec.ts` | Mock 隔离 | `/admin/mobile/device` |
| `apps/admin/mobile/device/__tests__/device-tasks.spec.ts` | Mock 隔离 | `/admin/mobile/async-task`, `/admin/mobile/device` |
| `apps/admin/mobile/device/__tests__/scenario-control.spec.ts` | Mock 隔离 | `/admin/mobile/device` |
| `apps/admin/mobile/device/__tests__/task-media.spec.ts` | Mock 隔离 | 纯逻辑单测 / API 层 |
| `apps/admin/recycle-bin/__tests__/recycle-bin.spec.ts` | Mock 隔离 | `/admin/recycle-bin`, `/admin/system/department` |
| `apps/admin/system/api-token/__tests__/create-reveal.spec.ts` | Mock 隔离 | `/admin/system/api-token` |
| `apps/admin/system/department/__tests__/delete-undo.spec.ts` | Mock 隔离 | `/admin/recycle-bin`, `/admin/system/department` |
| `apps/admin/system/department/__tests__/department-refine.spec.ts` | Mock 隔离 | `/admin/system/department` |
| `apps/admin/system/menu/__tests__/menu-refine.spec.ts` | Mock 隔离 | `/admin/system/menu` |
| `apps/admin/system/role/__tests__/role-delete-undo.spec.ts` | Mock 隔离 | `/admin/base/sys_config`, `/admin/system/role` |
| `apps/admin/system/role_permission/__tests__/role_permission-refine.spec.ts` | Mock 隔离 | `/admin/system/role_permission` |
| `apps/enterprise/asset/__tests__/assets.spec.ts` | Mock 隔离 | `/enterprise/asset`, `/enterprise/tenant` |
| `apps/personal/asset/__tests__/personal-assets-model.spec.ts` | 逻辑单测 | `/personal/asset` |
| `apps/personal/asset/__tests__/personal-assets.spec.ts` | Mock 隔离 | `/personal/asset` |

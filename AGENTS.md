# Repository Guidance

Read `.agents/AGENTS.md` and the referenced global, workflow, backend and frontend guidance before changing this repository. Code under `apps/api/` must also follow `apps/api/AGENTS.md`.

## 2.0 工作范围

本仓只维护网关、应用管理和项目装配工具。原业务包、页面、Worker、代码生成和相应专用命令随原应用保留。阅读通用规范后，按[接口地图](docs/feature-map.md)与[命令对照](docs/workspace-commands.md)定位当前入口。API 运行于 Node.js，使用独立 PostgreSQL。客户端 SDK 应能在独立项目运行。禁止在本仓引入客户实现、部署清单和密钥。

## Text and line endings

- All text files must be UTF-8 without BOM and use LF line endings.
- Respect the existing root `.editorconfig` and `.gitattributes`; never introduce CRLF-only diffs.
- Run `git diff --check` before handoff and do not change global Git settings.

## 从业务规格到交付

开发者和 Agent 先用规格驱动开发（SDD）明确用户需要的结果，再按业务复杂度采用领域驱动设计（DDD）。设计模式用来处理具体变化。交付采用极限编程（XP）中的结对审查、小步集成和持续反馈。自动化测试验证规格，测试驱动开发（TDD）可选。

规划时用下面的问题检查是否遗漏关键信息。简单需求在规划对话或 PR 中合并回答即可。复杂且长期有效的规则维护在对应模块的规格文档中，PR 引用原文并说明本次变化。

| 规划项 | 需要说清的问题 |
| --- | --- |
| 动机与目标（Why / What） | 谁遇到什么问题？希望获得什么能力？ |
| 范围（Scope） | 本次交付什么？哪些需求留待以后？ |
| 领域与规则（Domain / Rules） | 业务术语如何定义？谁负责决策？哪些条件始终要成立？ |
| 行为（Behavior） | 正常和异常时，用户看到什么、状态如何变化？ |
| 约束（Constraints） | 权限、数据一致性、安全、性能和兼容性有哪些限制？ |
| 验收（Acceptance） | 在什么条件下做什么操作，观察到什么结果才算完成？ |
| 设计（Design） | 复用什么、如何划分职责、选择了哪种方案？按下节说明取舍。 |

验收以已确认的业务规格为准。现有测试与规则冲突时，先核对业务意图，再决定修正测试、实现或规格。具体分工和交付要求见[协作工作流](.agents/workflow.md)。

## 新功能规划与设计模式选型

开发者与 Agent 规划新功能时，先完成以下步骤，再确定实现：

1. **明确职责与变化点**：区分稳定流程与可能变化的供应商、运行时、业务规则和状态。
2. **查找已有实现**：先查 [功能地图](docs/feature-map.md)、公共接口与相似模块，优先复用。
3. **考虑适用模式**：说明候选模式解决的具体问题，以及引入的复杂度；后端场景约定统一见 [.agents/backend.md](.agents/backend.md)。
4. **选择最小方案**：优先函数、对象组合与小接口；简单功能可以不引入额外模式，并说明理由。
5. **确定边界与验证**：明确依赖方向、错误处理、并发、资源生命周期与测试。

规划采用以下简短模板：

```text
职责与变化点：
已有实现与复用入口：
候选模式及取舍：
采用方案：
失败边界与验证：
```

五项选型记录可以直接写在上述规划中，无需另写设计文档。PR 保留最终方案与关键取舍。验收关注模式解决的具体问题，避免按模式数量、类名或文件名打分。

参考 [Fireship 视频](https://www.youtube.com/watch?v=tv-_1er1mWI)及[作者配套讲义](https://github.com/fireship-io/fireship.io/blob/master/content/lessons/typescript-design-patterns/index.md)中的适用原则，不照搬简化示例；策略与模板方法思想是本仓库结合实际场景补充的约定。

## 前端框架边界

- 先复用资源契约和 OpenAPI 类型。跨页面复用的请求执行、权限判断和 CRUD 行为放在 `packages/client/`，业务专属规则与页面相邻。简单页面按需提取，避免空层。
- 客户端核心及系统管理的业务 `.ts` 使用纯 TypeScript。视图、Hook、导航、会话存取和提示由宿主负责，通过参数传入必要能力。公共代码不能反向导入组件或框架类型。后端始终负责最终授权和数据一致性。
- `pnpm check:architecture` 检查依赖方向。规则测试直接运行于 Node，关键交互使用 Playwright 按用户可观察的结果验收。

## 运行版本

开发机、CI 与容器使用根 .nvmrc 的 Node.js LTS 和根 package.json 的精确 packageManager 版本。跟踪最新 LTS 与 pnpm 稳定版，升级通过独立 PR 验证冻结安装、原生依赖和 Docker 镜像摘要。保留 v9 锁文件及已审核的构建白名单。

## 格式化

打开仓库根目录，使用推荐的 Prettier 和 ESLint 扩展。首次安装运行 pnpm hooks:install 启用本仓库钩子。保存格式化当前文件，提交前格式化暂存内容。CI 只读校验。外部审查须单独授权。

## 工作区定位

使用[功能地图](docs/feature-map.md)查找接口与实现。页面使用 `ThePage.tsx`，页面专属组件保留 `The` 前缀。参阅[根命令对照](docs/workspace-commands.md)。后端包及 API 宿主遵循 [API 规范](apps/api/AGENTS.md)。

## 测试与发布门禁

模块内测试放在所属模块的 `__tests__/`，跨模块和全局检查放在根 `__tests__/`。参阅[测试迁移对照](docs/test-migration.md)。生产发布要求远端 main 同一提交全部 CI 通过，Actions 不可用时须另行确认本地等价验证。模拟和生产证据分开记录。

发布、登录验收和凭据要求见[受控发布手册](docs/controlled-release.md)。线上验收须显式指定受信任的目标，使用已有会话或正常登录并完成 TOTP。不得记录生产凭据或认证状态。

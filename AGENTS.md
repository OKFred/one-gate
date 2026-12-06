# Repository Guidance

Read `.agents/AGENTS.md` and the referenced global, workflow, backend and frontend guidance before changing this repository. Code under `server/` must also follow `server/AGENTS.md`.

## Text and line endings

- All text files must be UTF-8 without BOM and use LF line endings.
- Respect the existing root `.editorconfig` and `.gitattributes`; never introduce CRLF-only diffs.
- Run `git diff --check` before handoff and do not change global Git settings.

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

选型记录放在已有方案或规划对话中，不额外要求每个功能生成设计文档；PR 保留最终采用方案与关键取舍。模式是解决变化与协作问题的工具，不按模式数量、类名或文件名验收。

参考 [Fireship 视频](https://www.youtube.com/watch?v=tv-_1er1mWI)及[作者配套讲义](https://github.com/fireship-io/fireship.io/blob/master/content/lessons/typescript-design-patterns/index.md)中的适用原则，不照搬简化示例；策略与模板方法思想是本仓库结合实际场景补充的约定。

# 个人 Gate AI 诊断调度 · 离线联调 v1

本模块用于个人版 Gate 与监控端的合成任务联调。监控端合并告警、判断升级条件、生成候选名单、按目标复核权限、脱敏并通知。Gate 负责选择、预留、结算与去重。执行端模拟任务完成和资源释放。所有金额与次数均为测试数据。

## 运行与示例

Node 26 运行 `node <绝对路径>/tooling/personal-ai-diagnostics/gate.mjs`，cwd 为独立空临时目录，重启复用目录。无依赖，无网络，不读取环境配置。UTF-8 JSON Lines，一行一请求一响应。时间 now 为 Unix 毫秒整数，由调用方提供。金额统一为人民币分的非负安全整数。

每个请求必填 `id`、`op`、`now`，同一请求重发时保留原 ID、时间和字段。不同请求使用不同 ID。标识符用 1 至 96 位 ASCII 字母、数字或 `_.:/-`，首位为字母或数字，排除 Object 原型成员名。模型与 allowed 列表各限 128 个唯一 ID。每行最多 65536 字节，超长返回 `LINE_TOO_LONG` 并从下一行继续。输入错误返回 `INVALID_REQUEST`，无法识别请求时 id 为 null。

```jsonl
{"id":"1","op":"configure","now":1800000000000,"project":"demo","profile":"personal","mode":"auto","projectLimit":100,"taskLimit":20,"models":[{"id":"gpu","tier":"local","device":"gpu","waitMs":20,"busy":false},{"id":"mac","tier":"local","device":"mac","waitMs":5,"busy":true},{"id":"cf","tier":"free","provider":"cloudflare","guaranteedFree":true},{"id":"sub","tier":"subscription"},{"id":"pay","tier":"paid","limit":50,"reserve":10}]}
{"id":"2","op":"submit","now":1800000000000,"taskId":"t1","allowed":["gpu","mac","cf","sub","pay"],"allowExternal":true,"reroute":true}
{"id":"3","op":"receipt","now":1800000000001,"taskId":"t1","attempt":1,"outcome":"success","actual":0}
{"id":"4","op":"status","now":1800000000002,"taskId":"t1"}
{"id":"5","op":"ledger","now":1800000000003}
```

## 项目标识

- 在 `configure` 中传入匿名的 `project` 标识符，例如 `demo`。每个工作目录绑定一个项目，重启后沿用同一个账本和去重记录。后续请求省略 `project` 时沿用该绑定。显式传入其他项目会返回 `PROJECT_MISMATCH`，不会读取或更改该项目的业务数据。
- 如果配置时未指定项目，可在首次 `submit` 时指定。两处都省略时绑定 `default`。已有任务且没有项目字段的旧账本也归入 `default`，原有预留和已结金额保持不变。
- 不同项目使用独立工作目录。标识符只用于检查账本归属，调用方负责身份认证和目录访问权限。`ledger` 返回的 `project` 仍是项目预算汇总对象。

## 任务与账本

- 成功返回 `{"id":"2","ok":true,"result":{"taskId":"t1","state":"assigned","modelId":"gpu","attempt":1,"reserved":0,"deadline":1800000300000}}`。错误返回 `{"id":"2","ok":false,"error":"INVALID_REQUEST"}`。id 可用字符串或整数。业务结果看 state。
- configure 返回 {profile,mode}，mode 为 auto/local/off，profile 为 personal/enterprise/business。首次配置固定该目录的 profile，切换需另用空目录。仅 personal 可派。enterprise 和 business 强制 off，提交返回 disabled，账本和运维操作返回 PROFILE_DISABLED。local 只用本地，auto 的外部需逐任务 allowExternal=true。所有免费候选必须 guaranteedFree=true，Cloudflare 仅允许 free。付费 reserve 是单次费用上界，limit 为模型月限额。非付费为零。模型默认 enabled=true、busy=false、waitMs=0。busy 与 waitMs 由模拟执行端提供，Gate 不推算并发容量。模型或项目或任务限额缺省均为 0，付费预留必须为正。
- submit 返回任务，allowed 必填，allowExternal、reroute 默认 false。可选 taskLimit 只能收紧。任务 ID 幂等，重复提交返回原任务当前状态并带 duplicate=true。排序为可用本地按 waitMs、保证免费、订阅、付费。并列按配置顺序。仅有符合权限和预算的候选且全部繁忙时排队，满 300000 ms 终结。每次分配及转派仍由调用方重新检查权限，Gate 不接触正文。
- status 需 taskId，返回当前任务。state 枚举 assigned、queued、succeeded、failed、cancelled、stopped、unknown、budget_exhausted、timed_out、disabled、unavailable。排队或从未分配时 modelId=null，其余返回最近一次分配，attempt 从 0 开始，每次分配加 1。budget_exhausted 立即终结。
- receipt 需 taskId、attempt、outcome（success/failed/unknown），已知结果带 actual，未知保留预留，不自动重发。同一 attempt 的确定回执重复提交只结算一次，冲突返回 RECEIPT_CONFLICT。超出预留上界的 actual 返回 OVER_RESERVATION，保留原预留。失败时仅在 reroute=true 时重选。返回任务。cancel 需 taskId，可选 reason="recovered"，取消后不再转派。stop 需 taskId，模拟确认强停，可选 actual（默认 0），按任务 reroute 转派到未尝试的允许候选。已分配任务调用 cancel 或 stop 表示模拟执行端已确认停止，费用未知用 receipt unknown。重复确认同一轮 stop 或 cancel 不再扣款，金额不同则返回 RECEIPT_CONFLICT。未指定尝试编号与金额的恢复取消只确认任务已取消。关闭调度时已满 300000 ms 的排队任务保持 timed_out，未到期的变为 disabled。
- model 需 modelId，局部更新 busy、waitMs、enabled，返回 {model,tasks}。enabled=false 停接新任务，已有分配继续。tick 无额外参数，返回 {tasks}。任务推进由请求驱动，无异步推送。tick、model 和 station 只在 tasks 中返回本轮从排队转为其他状态的任务。status 只查询指定任务和检查超时。调用方按 (taskId, attempt) 去重，不能把重复响应或状态查询当成新派单。
- ledger 返回 {month,project,models,tasks}，month 为北京时间 YYYY-MM，可显式传 month 查询。project 为 {limit,reserved,spent}，models 与 tasks 按 ID 映射同结构。费用归入预留月，跨月回执结算原账。月账显示该月发生额及当前限额，每个任务跨月转派仍累计此前全部费用，任务创建时确定的上限不能调高。未结费用计入预留，实际费用结算后释放差额。

## 同一任务的权限重算

- `stop`、`retry` 接受可选的 `allowed`、`allowExternal`。允许列表整体替换，升级许可由监控端按最新授权决定，未传的字段保持原值。监控端判断内部等待是否达到 60 秒。stop 明确确认当前执行端已停，结算本次 actual 后按原 reroute 策略重新分配。建议始终传 attempt，第二次及后续分配必传，遗漏返回 ATTEMPT_REQUIRED。重放原强停不影响替补。retry 只能更新 queued，立即重选，原 deadline、taskId、累计预算和已尝试记录不变。status 和 tick 不重派已分配任务。
- `{"id":"6","op":"stop","now":1800000060000,"taskId":"t2","attempt":1,"actual":0,"allowed":["cf","pay"],"allowExternal":true}`
- `{"id":"7","op":"retry","now":1800000060000,"taskId":"t3","allowed":["pay"],"allowExternal":true}`
- 未登记字段、正文、凭据和非匿名数据禁止输入。未知任务或尝试返回错误，错误不回显原始内容。未知执行结果用 outcome=unknown，不传 actual，原额度保留，后续同一 attempt 的确定回执可结算一次。此时恢复取消会标记 cancelRequested=true，待回执后完成取消，期间不转派。
- 同一目录用当前已见最大时间推进超时和计费。权限更新按该任务原始 now 排序，早于最近更新返回 STALE_PERMISSION，同毫秒的 retry 以请求 ID 去重。
- 配置类请求（configure、model、station）按原始 now 排序，过期返回 STALE_CONFIGURATION。旧账本若仅有 configuredAt、没有 configuredCommands，无法确认同一毫秒内的命令是否已执行，此时等于 configuredAt 的配置也返回 STALE_CONFIGURATION。升级后请用更晚的时间重申可信配置。旧任务仍可查询、结算。新目录允许从 now=0 开始。
- 同毫秒仅记录当前 configuredAt 成功写入的命令 ID（严格区分数字与字符串）与字段顺序无关的稳定请求指纹。重放同一请求（含重启后与字段换序）返回当前状态视图并带 duplicate=true（model 和 station 的 tasks 为空数组，已移除的模型返回 model=null），不会再次变更配置、恢复已禁用模型、误确认工作站切换或重复发出 tasks。同毫秒同一 ID 对应不同请求内容返回 CONFIGURATION_CONFLICT。

## 独立工作站

`{"id":"8","op":"station","now":1800000060000,"device":"gpu","mode":"game","action":"wait"}`

- 每台 device（gpu/mac）独立，mode 为 normal、small、game、image 或 paused。small 仅接本地 small=true 模型。game、image 停接本地模型。挂靠工作站的外部模型只有 independent=true 才可在让出本地资源时继续，paused 则整机停接。
- wait 和 force 须传目标 mode，先停接不相容模型。结果含 {device,mode,target,phase,occupants,tasks}，occupants 列出相关任务及运行时长。wait 等待自然完成，force 仅请求终止。由模拟执行端逐一确认后用 stop（带 attempt）处理，未知结果保留占用。未开始释放时 action=cancel 撤销切换。无不兼容占用后 action=confirm 传 released=true 才确认资源释放，false 表示未确认。确认和取消不传 mode。phase 依次可见 draining（等待）或 stopping（强停中）、unconfirmed（未确认释放）、ready（切换完毕或取消）。明确 released=false 后禁止撤销，返回 RELEASE_UNCONFIRMED。
- model 可单独更新 guaranteedFree，免费模型可指定模拟剩余次数 freeRemaining，每次分配占用 1 次。重复 configure、重启、同一周期内更改 freeRemaining 都不会增加剩余次数。新周期用递增的 quotaEpoch 和 freeRemaining 一起更新，过期周期返回 STALE_QUOTA。没有显式保证或次数耗尽时跳过，不转成付费。subscription 代表已核实可自动化且不产生额外费用的订阅。

## 隔离与验收

- `gate.mjs` 用 Node 内置 SQLite 在当前临时目录创建 `gate-p3.sqlite`。每次事务先取得写锁，再处理状态变更，提交后才回包。多进程共用同一目录时只会预留一次。停止全部测试进程后可移除该轮临时目录。不要在仓库根目录、生产目录或真实数据目录启动。
- `protocol.mjs` 只接受列出的匿名元数据，`scheduler.mjs` 从同一份尝试记录汇总三层账本，`stations.mjs` 控制两台工作站的接单条件。采用独立函数和单事务快照，便于小规模故障重放。每轮会读入完整历史，未设计为生产存储、真实授权或计费接口。保留既有聊天和模型配置逻辑，不引入新的提供商连接。
- 在仓库根运行 `node --test "tooling/personal-ai-diagnostics/__tests__/*.test.mjs"`。策略测试用内存，进程测试自行创建并清理临时目录，覆盖重启、并发、超时、恢复取消、工作站释放、权限重算与账本结算。

# AutoJS6 短期设备运维 WSS V1 落地说明

## 边界

- MQTT v2 继续承担日常可信脚本任务，部署仍使用独立 deploy/v1 主题。
- ops/v1 MQTT 主题只唤醒设备建立短期 WSS，不携带票据或设备 Token。
- 一台设备同时最多一个运维会话。业务实例使用 `MobileOpsSession` Durable Object，个人实例由 OpenMind 的单个 Node 进程管理连接。
- V1 不提供 Shell、JavaScript、PTY、ttyd、文件内容读取或下载。
- `device.screen.capture` 是唯一允许返回二进制制品的固定只读操作；它不进入 AutoJS 业务队列。

## 连接流程

1. 管理员调用 `POST /api/v1/admin/mobile/device-ops/session/open`。
2. API 在本实例的数据库创建会话，初始化会话服务，生成有效期为 60 秒的一次性操作员票据。
3. 专用 MQTT 发布器只记录会话元数据，发送不含凭据的 `OPEN_SESSION`。
4. 手机以现有设备上报 Token 作为 `Authorization: Device ...` 主动连接 WSS。
5. 浏览器以 `autojs6-ops-v1` 和 `ticket.<base64url>` 子协议连接。票据验证后立即失效。
6. 会话服务只转发固定 RPC 帧，并将结构化请求和响应用各实例独立的 `MOBILE_SENSITIVE_DATA_KEY`
   加密后写入对应数据库。截图二进制仅转发给当前操作员，不进入加密审计正文。

## 个人实例的连接和隔离

个人实例使用 `ONE_GATE_PROFILE=personal`、独立的 PostgreSQL 和明确列出私人设备的
`ONE_GATE_DEVICE_IDS`。平台只允许操作清单中的设备，空清单禁止全部设备。业务实例与其协调
Worker 都须配置 `ONE_GATE_PROFILE=business` 与对应的业务设备清单。切换前撤销公网旧会话、
上报凭据和旧 MQTT 账号对私人主题的权限，验证业务设备仍能收发。

个人实例只运行一个 Node 副本。连接和一次性票据摘要仅在该进程内存中保留，生命周期与加密审计
写入个人库。重启后清理遗留会话，须重新授权。手机断线或浏览器刷新时使用“重新连接”取得新票据。
会话已结束或到期时需重新开启，迟到的 MQTT 事件不能将其改回已连接。

个人会话绑定开启时的设备上报令牌摘要。服务在连接、续票、收到帧和转发前复核设备、会话创建人和当前
操作员，空闲时每 5 秒复核一次。停用或删除设备、重置上报令牌、停用创建人或当前操作员后，
复核会关闭两端连接并废止旧票据。恢复权限后需重新开启会话。

- 将 `APP_PUBLIC_ORIGIN` 和 `HODOR_ALLOWED_WEB_ORIGINS` 设为内网精确 HTTPS 源。例如，管理端为
  `https://gate.example.test` 时，手机 `ops.allowedWsOrigins` 使用 `wss://gate.example.test`。
- 内网浏览器直连 NPM，手机经受限 frp 通道访问同一主机。两条路径都要支持
  `/api/v1/admin/mobile/device-ops/ws/<sessionId>` 升级，保留 Host、Origin、Authorization 和
  WebSocket 子协议并校验证书。frp 设备入口只允许设备身份和所需设备路径，禁止转发管理后台。
  不要在代理日志中记录令牌或子协议票据。
- 云端 EMQX 负责通知手机建立会话。无法联网时不能唤起外出手机，个人实例的本地登录、Swarm 和
  RustFS 不依赖此连接。浏览器先连接时等待手机上报能力列表，断线期间的操作不会留到重连后执行。

### 验收与恢复

1. 分别验证浏览器和手机先连接的情况。在网页核对设备返回的能力、前台应用、网络、存储和目录，
   在测试设备上读取、设置音量，静音并取消静音，恢复原值。使用无敏感信息的测试页面验证截图预览和下载。
2. 核对审计、旧票据重用被拒、主动关闭、会话到期、服务重启和迟到事件。公网账号和旧客户端不得读取私人审计或恢复会话。
3. 业务和私人设备分别验证。若失败，暂停受影响设备的派单，撤销其新票据和连接，保留原家庭 SSH 和个人审计，不恢复公网对私人设备的控制。

## 屏幕截图

- 手机使用固定的低优先级 `su -c "nice -n 10 screencap -p"`，不启动 AutoJS、不暂停或抢占前台任务。
- 同一设备最多一个截图请求。捕获限时 10 秒，请求限时 15 秒，PNG 最大 16 MiB。
- 单个二进制帧格式为 `uint32be(headerLength) | UTF-8 JSON header | PNG bytes`，JSON 控制帧仍限制 64 KiB。
- 手机、会话服务和浏览器分别校验边界。浏览器还会复核 SHA-256 后才创建 Blob URL。
- 关闭会话、切换设备或用新截图替换旧截图时撤销 Blob URL。原图下载只读取浏览器内存。
- 活动 VPN、日常 MQTT 任务与截图相互独立；Android `FLAG_SECURE` 页面按系统规则可能是黑屏。

业务实例按 `MOBILE_OPS_ALLOWED_ORIGINS` 验证浏览器来源。WSS Upgrade 是唯一 GET 例外，其他管理接口全部采用
POST 和既有统一响应信封。

## 数据与保留

- `admin_mobile_device_ops_session` 保存会话生命周期，不保存明文票据。
- `admin_mobile_device_ops_audit` 保存非敏感索引和 AES-GCM 密文。
- 截图审计只保存请求、终态、尺寸、摘要、耗时和总响应字节数，不保存 PNG 正文。
- AAD 为 `mobile-ops:{sessionId}:{requestId}:{request|response}`。
- 本实例的后台任务每分钟只处理设备清单内的过期会话和超过 30 天的加密审计。空清单不修改任何记录，独立的历史任务归档不受影响。
- 历史完整内容只允许超级管理员 Reveal，Reveal 本身进入业务审计。

## 业务 Worker 的本地开发与上线

- 未启用个人模式时，本地联调实时会话使用 `pnpm worker:dev` 或配置独立协调服务。
- 修改 `wrangler.jsonc` 后运行 `pnpm worker:types`。
- 本地先执行 D1 migration 和 schema contract，再运行 Worker Vitest、服务端构建和管理端构建。
- 使用 D1 的部署先应用远端 D1 migration，再部署包含 Durable Object migration 的 Worker。手机端通过
  `ops.enabled` 金丝雀开启。

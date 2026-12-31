# 开发与环境配置

| 环境变量 | 含义 |
| --- | --- |
| GATEWAY_PROJECT_FILE | 组合工具生成的私有清单路径 |
| GATEWAY_PROJECT 与 GATEWAY_ROUTES | 可选的内联方式，分别传入项目 ID 和 JSON 数组。与清单文件互斥 |
| GATEWAY_DATABASE_URL | 独立 PostgreSQL 连接串。首次启动需有建 schema 和表的权限。请勿使用原业务库 |
| GATEWAY_ADMIN_KEY | 用安全随机数生成 32 字节后编码为无填充 Base64URL，保存在密钥管理器 |
| GATEWAY_TOTP_SECRET | 为管理员生成独立的 20 字节随机值，编码为 32 字符大写 Base32，在验证器设置 SHA1、6 位、30 秒 |
| HOST 与 PORT | 开发使用 127.0.0.1 和 0。PORT 必填，记录实际地址、端口、PID。遇到占用立即退出，只停止本轮启动的进程 |
| GATEWAY_ORIGIN | 访问管理台的精确来源，不带路径和结尾斜杠。固定端口必填。仅回环允许 HTTP。动态端口本地开发时省略 |

由私有环境注入配置。不要在命令行参数、源码、截图、工单或日志中写入密钥或会话。管理员会话有效期 30 分钟，动态验证码只能使用一次。多次验证码错误后等待一分钟再试。

## 模块接入

已有业务服务只需编写声明。以下为 `assembly.json` 和 `modules/orders.json` 两个文件的最小示例。

```json
{"project":"north","modules":[{"module":"orders","origin":"https://orders.example.test"}]}
```

```json
{"id":"orders","name":"订单","actions":[{"id":"list","name":"查订单","method":"GET","path":"/orders/list"}]}
```

项目、模块、动作标识使用小写字母开头，最多 24 位，其余字符可使用小写字母、数字和连字符。一个项目最多 512 个动作。只安装声明的模块。拒绝重复模块、重复目标、含参数的路径和指向其他文件的模块链接。上游地址由维护者审核，调用方无权指定目标。

## 本地命令

| 命令 | 结果 |
| --- | --- |
| `pnpm create-system <新目录> <项目> <模块...>` | 在独立目录生成演示服务、模块清单、SDK 和接入示例 |
| `pnpm compose <assembly.json> <新的项目文件> [新的OpenAPI文件]` | 校验并生成部署清单，可选导出 OpenAPI |
| `pnpm run sync:all` | 生成接口地图，清单或路由变更后检查内容 |
| `pnpm run verify:fast` | 格式、静态分析、类型、架构、地图、单元与发布规则测试 |
| `pnpm run build` 和 `pnpm start` | 构建管理台，随后运行网关 |
| `pnpm run verify` | 在快速检查之外构建并运行 PostgreSQL 和浏览器测试 |
| `node tooling/scripts/measure.mjs [基线提交] [目标提交]` | 用 Git 对象计算主仓应用源码行数，默认以拆分前集成提交为基线，需要完整历史 |

行数按 `apps` 和 `packages` 下 TS、JS、HTML、CSS 的物理行统计，排除测试、夹具、声明文件、生成目录、内置 Swagger 资源、地区种子和权限代码表。拆出的业务仍由独立项目维护。该指标只能衡量主仓的维护范围。

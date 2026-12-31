# One Gate

用同一套网关给不同公司装配独立的管理系统。每家公司选择自己的业务模块、服务地址与数据库。通过管理台创建应用、分配可调用的接口、停用应用和轮换密钥。

| 位置 | 职责 | 变更时机 |
| --- | --- | --- |
| `packages/foundation` | 组合模块声明，提供服务端调用 SDK | 接入方式变更 |
| `packages/contracts` | 校验接口清单，生成 OpenAPI | 契约变更 |
| `apps/api` | 管理应用、签发令牌、校验授权、转发 | 网关策略变更 |
| `apps/admin` 与 `packages/client` | 管理台和浏览器客户端 | 操作流程变更 |
| 公司项目 | 业务处理、数据库、模块声明与私有部署配置 | 客户需求变更 |

底座在装配阶段工作，运行时网关只读编译后的清单。管理台与 API 由同一个 Node.js 服务提供。每个项目使用独立网关、独立 PostgreSQL 和独立域名。应用是代表调用服务的一组凭据和权限。用户登录、菜单、业务角色、字段权限和业务数据由各管理系统负责。

## 试装一个项目

开发机使用根目录 `.nvmrc` 与 `package.json` 指定的 Node.js 和 pnpm。下面在仓库根运行，目标使用仓库外全新目录的绝对路径。Windows 将示例路径换成本地路径。

```sh
pnpm install --frozen-lockfile
pnpm run hooks:install
pnpm run build
pnpm create-system /tmp/north-demo north orders inventory
node /tmp/north-demo/server.mjs
```

模板仅用于开发，使用合成数据和本地 SQLite。进程绑定回环动态端口，输出实际地址和 PID，生成 `assembly.json`。保留该进程，在另一个终端运行以下命令。

```sh
pnpm compose /tmp/north-demo/assembly.json /tmp/north-demo/project.json /tmp/north-demo/openapi.json
```

- `assembly.json` 的 `project` 标识公司项目，`modules` 列出选择的模块及其来源地址。模块声明在相邻的 `modules/<id>.json`，每个动作提供 `id`、`name`、`method` 和固定 `path`。
- `project.json` 含内网地址，按私有配置管理。可选的 OpenAPI 文件只描述网关操作及权限。输出只写新文件。重新启动临时上游后请按新地址重新生成并核准权限。
- 给另一家公司只装订单模块可用 `pnpm create-system /tmp/south-demo south orders`。在对应的 `handlers.mjs` 中登记业务处理函数，或让模块声明指向已有服务。新增模块无需修改网关源码。

按[环境配置](docs/workspace-commands.md)提供专用数据库、管理员密钥和 TOTP，设置 `GATEWAY_PROJECT_FILE` 为刚生成的项目文件，`HOST=127.0.0.1`、`PORT=0`，再执行 `pnpm start`。在浏览器打开启动日志中的实际地址，用管理员密钥和动态验证码登录。创建一个应用，只授予 `orders.list`，将一次性显示的密钥保存到调用方的私有配置。

## 从其他服务调用

首期支持 [OAuth 2.0 客户端凭据模式](https://www.rfc-editor.org/rfc/rfc6749#section-4.4)。生成的项目可直接在服务端使用下列代码。凭据由运行环境注入。

```js
import { moduleClient } from './gateway.mjs';

const orders = moduleClient({
  origin: process.env.ONE_GATE_ORIGIN,
  id: process.env.ONE_GATE_ID,
  secret: process.env.ONE_GATE_SECRET,
}, 'orders');
const result = await orders.list();
```

任意语言均可通过 HTTP 接入。对 `POST /oauth/token` 使用 HTTP Basic 应用凭据和 `application/x-www-form-urlencoded` 表单 `grant_type=client_credentials&scope=orders.list`。成功响应包括 `access_token`、`token_type`、`scope` 与 `expires_in`。用 `Authorization: Bearer <access_token>` 调用 `GET /gateway/orders.list`。

- 一个授权范围对应一个具体动作。多个范围用空格分隔。省略范围时申请该应用全部已授权动作。空授权和越权申请被拒绝。令牌有效期 300 秒，过期后重新申请。
- 已获查询权限的应用不能创建订单。更新应用、停用或轮换密钥使旧令牌失效。移除动作、修改目标地址或方法会撤回对应授权，回滚清单也需要再次授权。已送达上游的请求无法撤回。
- 禁止透传查询参数和重定向。POST 只收 JSON，最大 1 MiB。成功响应只接受最多 2 MiB 的 JSON 或 204。上游超时 5 秒，写操作不自动重试。调用方的 Authorization 和 Cookie 不传给上游。
- 示例上游没有独立认证。正式业务服务必须限制访问来源，只有可信网关可以设置 `X-One-Gate-Client`。不可仅凭此请求头信任公网请求。

[接口地图](docs/feature-map.md) · [开发与验证](docs/workspace-commands.md) · [测试范围](docs/test-migration.md) · [受控发布](docs/controlled-release.md)

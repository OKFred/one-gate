# 受控发布与生产验收

这组命令用于已完成 PostgreSQL 切换的 Docker 和 Worker。初始化新库、数据库升级和协调服务迁移分别遵循[迁移手册](database-migrations.md)与[混合部署说明](hybrid-ha.md)。发布命令不会初始化数据库、轮换密钥、迁移 Durable Objects、创建数据库文件或写回环境配置。

## 发布前

在可信本机从仓库根目录执行。使用干净检出的目标提交、已登录且具备仓库和 Actions 读取权限的 GitHub CLI 以及项目指定的 Node.js 和 pnpm。先运行 `pnpm install --frozen-lockfile`。

`pnpm verify:release` 仅读取 Git 与 GitHub 状态。HEAD 必须等于当前远端 `main`，同一 SHA 最新的 `test.yml` 主分支 push 工作流必须成功。逐项核对 `secrets`、`frontend`、`backend`、`containers`、`postgresql` 及 `release-gate`。PR 的选择性成功、缺项、跳过、取消或其他提交的检查均不满足要求。Actions 不可用时停止，需另行确认本地等价验证和发布方式。脚本没有自行批准或跳过检查的参数。

创建仓库外、仅本机操作者可读写的发布配置文件。用当前终端的 `ONEGATE_RELEASE_FILE` 指向其绝对路径。每个运行端使用独立配置，文件按 dotenv 语法解析，所有文件和目录参数都使用仓库外绝对路径。下表只列变量名。不要把真实值写入仓库、命令参数或 CI。

| 配置                    | 用途                                                                                                                             |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `ONEGATE_REPOSITORY`    | 预期 GitHub 所有者和仓库名，形如 `owner/repo`，必须与 origin 一致                                                                |
| `ONEGATE_ORIGIN`        | 受信任的精确 HTTPS 源，省略路径、尾斜杠和端口                                                                                    |
| `ONEGATE_RUNTIME`       | Docker 填 `node`，公网 Worker 填 `worker`                                                                                        |
| `ONEGATE_RELEASE`       | 可选。默认为当前提交 UTC 时间加短 SHA，格式为 `YYYYMMDDHHmmss-xxxxxxxx`。覆盖时仍须对应同一提交，构建和发布必须共用同一值        |
| `ONEGATE_ACCESS_STATE`  | 可选。指向已有的 Playwright 授权状态，仅复用精确主机的有效安全 Access Cookie。出现 Access 重定向时先通过已有受控入口完成身份验证 |
| `ONEGATE_SESSION_STATE` | 可选。指向仓库外已有的 Playwright storageState 或 One Gate 会话文件。首次只提取目标源与账号的认证数据，后续优先使用专用会话目录  |

## 独立操作

下表按需选用。推送、两端部署和登录验收都要显式确认，各自重新核验门禁。构建本地镜像只要求工作区干净。

| 根命令                                  | 操作与附加配置                                                                                                                                                                                                                                         |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `pnpm release:build`                    | 用完整提交 SHA 为前后端镜像打标签，检查两个镜像的 OCI revision                                                                                                                                                                                         |
| `pnpm release:push --confirm-push`      | 推送已核对的本地镜像。设置 `ONEGATE_REGISTRY` 为已登录 Registry 的主机和可选命名空间。默认镜像名为 `onegate-backend` 和 `onegate-frontend`。设置 `ONEGATE_IMAGE_PREFIX` 可沿用原有的 `<prefix>-server` 与 `<prefix>-platform` 命名，均使用完整提交标签 |
| `pnpm deploy:compose --confirm-compose` | 在已有 Docker 上下文中，按 `ONEGATE_COMPOSE_PROJECT` 仅启动或更新本项目的前后端服务。要求两份本地镜像均已就绪，禁止自动拉取、构建或清理其他容器                                                                                                        |
| `pnpm deploy:worker --confirm-worker`   | 使用已有 Wrangler 授权和 `ONEGATE_WORKER_FILE` 指定的私有 JSONC，构建 `dist/web`，先 dry-run，再次核验 CI 后部署                                                                                                                                       |

Compose 另需 `ONEGATE_ENV_FILE`、`ONEGATE_PG_CA_FILE`、`ONEGATE_PRIVATE_BIND`、`ONEGATE_HTTP_PORT`、`ONEGATE_TRUSTED_PROXY_CIDR`。运行配置和 CA 以只读方式挂载。检查 Docker 上下文、项目名与目标反代均属于同一环境。只接受私网或环回 IPv4 绑定及指定代理地址或 /24 至 /32 范围。若在另一台机器启动，请先经受控渠道传送按 SHA 标记的两个镜像并恢复本地标签。

Worker 的私有配置基于 [PostgreSQL 模板](../apps/api/wrangler.postgresql.jsonc)。显式填写账号、已有 Worker 名、生产变量、Hyperdrive、KV、R2、AI 和已有协调服务绑定。核对 Hyperdrive 禁用缓存、后台任务归属、现有路由与外部命名空间，密钥按项目单独托管。入口、别名、静态资源和必需密钥名单由受检模板提供。拒绝 D1 绑定、迁移、构建钩子和环境选择，发布时保留现有变量。不要在发布配置中存储运行时密钥。

在私有 Worker JSONC 顶层可选配 [Placement](https://developers.cloudflare.com/workers/configuration/placement/)。主库区域已知时，按云厂商公布的区域代码设置，例如 `"placement": { "region": "aws:us-east-1" }`。需要 Cloudflare 根据流量自动选择时，改用 `"placement": { "mode": "smart" }`。省略该字段沿用默认调度。发布工具只接受上述两种格式，拒绝混用、探测地址和其他属性。区域提示由 Cloudflare 映射到邻近机房，仅影响 Worker 的 fetch 处理。

部署后按配置的网络访问 `/readyz`、`/healthCheck` 和 `/version.json`，检查 HTTP、运行端和版本。配置了 Placement 时，回读部署设置，并按实际执行节点比较同一路径的请求耗时。探针失败或命令中断时，远端可能已经更新。先核对运行状态、发布记录及两端版本，再决定恢复动作。禁止自动重放发布或回切旧数据库。

## 登录与只读验收

仅在已授权本机执行。运行 `pnpm exec playwright install --no-shell chromium`，再将 `ONEGATE_SECRET_FILE` 指向受保护的独立凭据文件。仅使用其中的 `SU_ACC`、`SU_PASS` 与 `FAA`，分别对应登录账号、密码和 TOTP 验证器种子。不要导出为进程全局变量。需要复用会话时，将 `ONEGATE_SESSION_DIR` 指向受当前用户权限保护的独立目录。默认不落盘。

- `pnpm acceptance:auth --confirm-auth` 先验证运行端及版本，优先复用已有会话。失效时通过正常网页表单完成登录及 TOTP，核对服务端身份、验证状态及菜单。失败后停止，不自动重试密码和动态验证码。
- `pnpm acceptance:production --confirm-accept` 包含上述检查，默认再验证首页和系统管理七页的读取结果。账号必须拥有这些页面的读取权限。如果只验首页，显式配置 `ONEGATE_SCOPE=home`，报告会保留验收范围。
- 分别从目标内网和公网执行，核对返回的 `runtime`、`version`、`sha` 和 `runId`。探针成功只说明运行端与版本通过检查，真实页面结论以已完成的验收范围为准。

浏览器使用独立上下文，不访问个人浏览器配置，不生成截图、视频、追踪或完整响应报告。除登录和二次验证产生的会话及正常审计外，仅放行指定的同源读取请求。验收浏览器从仓库已安装的 Material Symbols 包读取图标，在本地响应 Iconify 查询，不向站外发送请求。缺失图标仍会导致验收失败。此项验证不涵盖公网图标 CDN 的可用性。可选会话文件按源和账号隔离，含认证数据，须与密码同等保护。调试模式与公共 CI 禁止执行真实发布或验收。

## 离线验证

`node --test tooling/deploy/__tests__/*.test.mjs` 以模拟数据检查门禁和配置。安装 Chromium 后运行 `node --test __tests__/acceptance/production.browser.test.mjs` 验证模拟登录、会话复用、错误处理和七个页面。两项均不读取生产凭据。将代码检查、真实部署和线上验收分开记录。

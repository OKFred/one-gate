import { readFile, writeFile } from 'node:fs/promises';
import { adminActions } from '../../packages/contracts/catalog.ts';
const file = new URL('../../docs/feature-map.md', import.meta.url);
const methods = {
  login: '管理员密钥和 TOTP 建立会话',
  logout: '注销当前会话',
  state: '读取项目、应用与接口清单',
  create: '创建应用并返回一次性凭据',
  update: '按版本更新应用与授权',
  rotate: '轮换密钥并撤销旧令牌',
};
const rows = adminActions.map((a) => '| POST /admin/' + a + ' | ' + methods[a] + ' |').join('\n');
const result = `# 接口与模块地图

由 pnpm run sync:all 生成。管理面只挂载一个项目，不允许运行时传入公司标识切换数据源。

| 路由 | 职责 |
| --- | --- |
${rows}
| POST /oauth/token | 客户端凭据换取 300 秒的访问令牌 |
| GET 或 POST /gateway/{scope} | 只调用清单中约定的方法、服务和路径 |
| GET /.well-known/oauth-authorization-server | 授权服务元数据 |
| GET /healthCheck | 进程存活 |
| GET /readyz | 数据库与当前配置可用 |

- 管理面在 apps/admin，浏览器客户端在 packages/client。管理接口由 apps/api/src/admin.ts 校验。
- 契约在 packages/contracts/catalog.ts，组合工具在 packages/foundation/compose.ts，服务端 SDK 在 packages/foundation/client.ts。
- 发证、授权、转发分别由 apps/api/src/oauth.ts、store.ts、forward.ts 实现。HTTP 入口在 gateway.ts。
- 客户接口由各自的 assembly.json 与模块声明生成。使用 pnpm compose 指定 OpenAPI 输出，避免将上游地址放入客户端文档。
`;
if (process.argv[2] === '--check') {
  if ((await readFile(file, 'utf8')) !== result) throw Error('Run pnpm run sync:all');
} else await writeFile(file, result);

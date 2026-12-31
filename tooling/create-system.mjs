import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { identifier } from '../packages/contracts/catalog.ts';

const server = String.raw`import { readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { overrides } from './handlers.mjs';

const project = __PROJECT__;
const ids = __MODULES__;
const file = (name) => new URL(name, import.meta.url);
const db = new DatabaseSync(file('records.sqlite'));
db.exec('CREATE TABLE IF NOT EXISTS records (module TEXT NOT NULL, name TEXT NOT NULL)');
const insert = db.prepare('INSERT INTO records (module, name) VALUES (?, ?)');
const list = db.prepare('SELECT name FROM records WHERE module = ? ORDER BY rowid');
const defaults = new Map([
  ['list', (records) => ({ items: records.list() })],
  ['create', (records, name) => { records.add(name); return { name }; }],
]);

const routes = new Map();
for (const id of ids) {
  const descriptor = JSON.parse(readFileSync(file('modules/' + id + '.json'), 'utf8'));
  if (descriptor.id !== id) throw new Error('Unexpected module ID');
  const records = { list: () => list.all(id), add: (name) => insert.run(id, name) };
  for (const { id: action, path, method } of descriptor.actions) {
    const handler = overrides.get(id + '.' + action) ?? defaults.get(action);
    if (!handler || !['GET', 'POST'].includes(method) || routes.has(path)) {
      throw new Error('Invalid or duplicate action: ' + id + '.' + action);
    }
    routes.set(path, { method, run: (name) => handler(records, name) });
  }
}

async function readName(req) {
  if (!/^application\/json(?:;|$)/i.test(req.headers['content-type'] ?? '')) return;
  const chunks = [];
  let bytes = 0;
  for await (const chunk of req) {
    bytes += chunk.length;
    if (bytes > 8192) return;
    chunks.push(chunk);
  }
  const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  if (typeof body?.name !== 'string' || Object.keys(body).length !== 1) return;
  const name = body.name.trim();
  if (name.length <= 120) return name;
}

const server = createServer(async (req, res) => {
  function send(status, data) {
    const json = JSON.stringify(data);
    res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
    res.end(json);
  }
  const route = routes.get(req.url);
  if (!route) return send(404, { error: 'unknown_action' });
  if (req.method !== route.method) return send(405, { error: 'wrong_method' });
  const create = req.method === 'POST';
  const name = create ? await readName(req).catch(() => undefined) : undefined;
  if (create && !name) return send(400, { error: 'invalid_name' });
  try {
    send(create ? 201 : 200, await route.run(name));
  } catch {
    send(500, { error: 'operation_failed' });
  }
});

server.listen(0, '127.0.0.1', () => {
  const origin = 'http://127.0.0.1:' + server.address().port;
  const modules = ids.map((module) => ({ module, origin }));
  writeFileSync(file('assembly.json'), JSON.stringify({ project, modules }, null, 2) + '\n');
  console.log(JSON.stringify({ origin, pid: process.pid }));
});
server.once('close', () => db.close());
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => server.close());
`;

const sdkExample = `import { createClient } from './sdk/client.ts';

export function moduleClient({ origin, id, secret }, module) {
  const list = module + '.list';
  const create = module + '.create';
  const reader = createClient({ origin, id, secret, scopes: [list] });
  const writer = createClient({ origin, id, secret, scopes: [create] });
  return {
    list: () => reader.call(list, 'GET'),
    create: (name) => writer.call(create, 'POST', { name }),
  };
}
`;

function readme(project, example) {
  return `# ${project} 内网开发模板

使用 Node.js 26，在项目根目录运行 \`node server.mjs\`。无需安装额外依赖。
服务仅绑定同机回环地址，启动时输出实际地址和 PID。在 One Gate 仓库根目录运行
\`pnpm compose <assembly.json> <新的project.json> [openapi.json]\`。
首个参数指向本目录生成的 \`assembly.json\`，保留其相邻的 \`modules/\` 目录。
最后一个参数可选，用于同时导出 OpenAPI。每次重启都要按新端口重新组合并核对授权。

## 示例业务

- GET /${example}/list 读取当前模块记录。
- POST /${example}/create 接收 JSON \`{"name":"示例"}\`。
- 编辑 \`modules/\` 中对应模块的动作描述。共享数据库操作按模块绑定，
  在 \`handlers.mjs\` 中可单独替换行为。以下写法将列表倒序返回。

\`\`\`js
overrides.set('${example}.list', (records) => ({ items: records.list().reverse() }));
\`\`\`

## 服务端接入

\`gateway.mjs\` 使用随附的 \`sdk/client.ts\`。只读调用方仅需授予
\`${example}.list\`，创建记录时才申请 \`${example}.create\`。
从私有配置获取网关地址、应用 ID 和密钥，
在服务端调用 \`moduleClient({ origin, id, secret }, '${example}')\` 后使用
\`list()\` 或 \`create(name)\`。不要将应用密钥放入浏览器。

本模板只用于内网开发，示例上游本身没有鉴权。仅可使用合成数据。
正式部署须隔离各公司及模块的业务数据，限制上游只接受已授权网关的访问。
模板不创建管理员、凭据或外部网络入口。
`;
}

function generate([destination, project, ...ids]) {
  if (
    !destination ||
    /^[\\/]{2}/.test(destination) ||
    destination.split(/[\\/]/).includes('..') ||
    !project ||
    !ids.length ||
    ![project, ...ids].every((id) => identifier.test(id)) ||
    new Set(ids).size !== ids.length
  )
    throw new Error('Expected a new directory, a project ID and distinct module IDs');

  const sdk = readFileSync(new URL('../packages/foundation/client.ts', import.meta.url), 'utf8');
  const root = resolve(destination);
  mkdirSync(root);
  const write = (name, source) => writeFileSync(join(root, name), source, { flag: 'wx' });
  const json = (name, value) => write(name, JSON.stringify(value, null, 2) + '\n');
  mkdirSync(join(root, 'modules'));
  mkdirSync(join(root, 'sdk'));
  for (const id of ids) {
    json('modules/' + id + '.json', {
      id,
      name: id,
      actions: [
        { id: 'list', name: 'List ' + id, method: 'GET', path: '/' + id + '/list' },
        { id: 'create', name: 'Create ' + id, method: 'POST', path: '/' + id + '/create' },
      ],
    });
  }
  json('package.json', {
    name: project,
    private: true,
    type: 'module',
    engines: { node: '26.x' },
    scripts: { start: 'node server.mjs' },
  });
  write('.gitignore', 'records.sqlite*\nassembly.json\nproject.json\n.env*\n');
  write(
    'server.mjs',
    server
      .replace('__PROJECT__', JSON.stringify(project))
      .replace('__MODULES__', JSON.stringify(ids)),
  );
  write('handlers.mjs', 'export const overrides = new Map();\n');
  write('gateway.mjs', sdkExample);
  write('sdk/client.ts', sdk);
  write('README.md', readme(project, ids[0]));
}

try {
  generate(process.argv.slice(2));
} catch (error) {
  console.error(error.code === 'EEXIST' ? 'Output already exists' : error.message);
  process.exitCode = 1;
}
